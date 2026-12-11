import { z } from "zod";
import { PROFILE_SPACES } from "../../../shared/modules/profile/profile-links.js";
import { canvasContentSchema } from "../../../shared/modules/planning/planning-canvas-document.js";
import { expandRecurringTasks } from "../../../shared/modules/planning/planning-recurrence.js";
import { planningSpaceSchema } from "../planning/planning.js";
import { RollappApiError } from "./mcp-api.js";

export function registerWorkspaceTools({ tool, allowWrite, id, pagination, page, searchText, create, update }) {
  const title = z.string().trim().min(1).max(200);
  const markdown = z.string().max(200_000);
  const spaceId = id.default("main");
  const space = z.enum(PROFILE_SPACES);
  const canvas = "/api/planning/canvas";
  const notes = "/api/planning/notes";

  tool("list_agenda", "Задачи и встречи на день from или период до to включительно (до 31 дня). Учитывает повторы, отдельные отметки и приглашения. shared=true доступно только для чтения.",
    z.strictObject({ spaceId, from: z.iso.date(), to: z.iso.date().optional(), completed: z.boolean().optional(), ...pagination })
      .refine(({ from, to = from }) => from <= to && Date.parse(to) - Date.parse(from) <= 30 * 86400000,
        "Укажите от 1 до 31 дня в формате ГГГГ-ММ-ДД."),
    async ({ spaceId, from, to = from, completed, ...paging }, call) => {
      const { tasks } = await call("/api/planning/tasks", { query: { space: spaceId, view: "calendar" } });
      const events = expandRecurringTasks(tasks, from, to)
        .filter(task => completed === undefined || task.completed === completed)
        .map(({ id, sourceId, title, dueOn, occurrenceDate, completed, startTime, durationMinutes, location, shared }) =>
          ({ taskId: sourceId ?? id, title, dueOn, occurrenceDate, completed, startTime, durationMinutes, location, shared: Boolean(shared) }))
        .sort((a, b) => a.dueOn.localeCompare(b.dueOn) || (a.startTime ?? "").localeCompare(b.startTime ?? ""));
      return { spaceId, from, to, ...page(events, paging) };
    });

  tool("list_notes", "Мои заметки по названию. Для текста вызовите get_note с noteId из items.",
    z.strictObject({ search: searchText, ...pagination }), async ({ search, ...paging }, call) => {
      const library = await call(notes);
      const term = search?.toLowerCase();
      return page(library.notes.filter(note => !term || note.title.toLowerCase().includes(term)), paging);
    });
  tool("get_note", "Прочитать заметку в Markdown. Для замены сохраните updatedAt.",
    z.strictObject({ noteId: id }), ({ noteId }, call) => call(`${notes}/${noteId}`));

  tool("list_canvases", "Мои холсты с ID и ревизиями.", z.strictObject(pagination),
    async (paging, call) => page((await call(canvas)).canvases, paging));
  tool("get_canvas", "Открыть холст с узлами и связями.", z.strictObject({ canvasId: id }),
    ({ canvasId }, call) => call(`${canvas}/${canvasId}`));

  tool("list_catalog", "Посмотреть доступные позиции каталога по разделу.", z.strictObject({
    space: space.default("products"), limit: pagination.limit, offset: z.int().min(0).max(100_000).default(0),
  }), async (query, call) => {
    const { items, total } = await call("/api/catalog", { query });
    const next = query.offset + items.length;
    return { items, total, nextOffset: items.length && next < total ? next : null };
  });
  tool("list_purchase_plans", "Мои планы покупок или подписки.", z.strictObject({
    kind: z.enum(["purchasePlans", "subscriptions"]).default("purchasePlans"), ...pagination,
  }), async ({ kind, ...paging }, call) => page((await call("/api/dashboard/purchases"))[kind], paging));
  tool("get_media_note", "Прочитать мой конспект книги или другого медиа по wishId из list_wishes.",
    z.strictObject({ wishId: id }), async ({ wishId }, call) => {
      const { note } = await call(`/api/wishes/${wishId}/media-note`);
      return { content: note.content, updatedAt: note.updatedAt };
    });
  tool("get_wish_offers", "Сохранённые варианты покупки желания. Новый поиск не запускается.",
    z.strictObject({ wishId: id }), async ({ wishId }, call) => {
      const { snapshot } = await call(`/api/wishes/${wishId}/marketplace-offers`);
      return { snapshot: snapshot ?? null };
    });

  if (!allowWrite) return;
  tool("create_note", "Создать личную заметку. Текст в Markdown.",
    z.strictObject({ title, content: markdown.default("") }), (body, call) => call(notes, { method: "POST", body }), create);
  tool("append_note", "Дополнить заметку новым абзацем Markdown. Существующий текст сохранится. Перед повтором после таймаута проверьте get_note.",
    z.strictObject({ noteId: id, content: markdown.min(1).refine(value => Boolean(value.trim())) }),
    async ({ noteId, content }, call) => {
      const path = `${notes}/${noteId}`;
      const { note } = await call(path);
      const combined = note.content ? note.content + "\n\n" + content : content;
      if (combined.length > 200_000) throw new RollappApiError("Заметка не может быть длиннее 200 000 символов.");
      const saved = await call(path, { method: "PATCH", body: { title: note.title, content: combined, expectedUpdatedAt: note.updatedAt } });
      return { note: { id: saved.note.id, title: saved.note.title, updatedAt: saved.note.updatedAt } };
    }, create);
  tool("update_note", "Изменить название или заменить текст заметки. Передайте updatedAt из get_note. Остальные поля сохраняются.",
    z.strictObject({ noteId: id, updatedAt: z.iso.datetime(), title: title.optional(), content: markdown.optional() })
      .refine(input => input.title !== undefined || input.content !== undefined),
    async ({ noteId, updatedAt, ...patch }, call) => {
      const path = `${notes}/${noteId}`;
      const { note } = await call(path);
      if (note.updatedAt !== updatedAt) throw new RollappApiError("Заметка изменилась. Вызовите get_note ещё раз.");
      return call(path, { method: "PATCH", body: { title: note.title, content: note.content, ...patch, expectedUpdatedAt: updatedAt } });
    }, update);

  tool("create_planning_space", "Создать список To Do, календарь или доску Kanban.", planningSpaceSchema.strict(),
    (body, call) => call("/api/planning/spaces", { method: "POST", body }), create);
  const column = z.strictObject({ title: title.max(100), complete: z.boolean().optional(), collapsed: z.boolean().optional() });
  tool("create_column", "Добавить колонку на доску. complete=true для выполненных задач.",
    column.extend({ spaceId }), ({ spaceId, ...body }, call) =>
      call("/api/planning/columns", { method: "POST", query: { space: spaceId }, body }), create);
  tool("update_column", "Изменить название или состояние колонки.",
    z.strictObject({ spaceId, columnId: id, patch: column.partial().refine(value => Object.keys(value).length > 0) }),
    ({ spaceId, columnId, patch }, call) => call(`/api/planning/columns/${columnId}`, { method: "PATCH", query: { space: spaceId }, body: patch }), update);
  tool("move_task", "Переместить задачу в колонку перед beforeId или в конец.",
    z.strictObject({ spaceId, taskId: id, columnId: id, beforeId: id.nullable().default(null) }),
    async ({ spaceId, taskId, ...body }, call) => {
      const { tasks } = await call(`/api/planning/tasks/${taskId}/move`, { method: "PATCH", query: { space: spaceId }, body });
      return { task: tasks.find(item => item.id === taskId) };
    }, update);

  tool("create_canvas", "Создать холст. Пустой по умолчанию.", z.strictObject({ title, document: canvasContentSchema.optional() }),
    (body, call) => call(canvas, { method: "POST", body }), create);
  tool("update_canvas", "Переименовать холст или заменить его документ по revision из get_canvas.",
    z.strictObject({ canvasId: id, revision: z.int().positive(), title: title.optional(), document: canvasContentSchema.optional() })
      .refine(value => value.title !== undefined || value.document !== undefined),
    ({ canvasId, ...body }, call) => call(`${canvas}/${canvasId}`, { method: "PATCH", body }), update);

  tool("create_wishlist", "Создать приватный список желаний.",
    z.strictObject({ title: title.max(80), description: z.string().max(300).optional(), space: space.optional(), occasionDate: z.iso.date().optional() }),
    async (input, call) => {
      const { list } = await call("/api/lists", { method: "POST", body: { ...input, privacy: "private" } });
      return { list: { id: list.id, title: list.title, space: list.space, privacy: list.privacy } };
    }, create);
  tool("update_wish", "Изменить поля желания. Список listIds полностью заменяет прежнюю привязку.",
    z.strictObject({ wishId: id, patch: z.strictObject({
      title: title.max(160).optional(), description: z.string().max(1000).optional(), price: z.number().min(0).max(999999999).nullable().optional(),
      currency: z.enum(["RUB", "USD", "EUR", "KZT", "BYN"]).optional(), priority: z.int().min(1).max(3).optional(),
      url: z.union([z.literal(""), z.url({ protocol: /^https?$/ }).max(2000)]).optional(),
      listIds: z.array(id).max(50).optional(), eventDate: z.iso.date().nullable().optional(),
    }).refine(value => Object.keys(value).length > 0) }),
    ({ wishId, patch }, call) => call(`/api/wishes/${wishId}`, { method: "PATCH", body: patch }), update);
  tool("set_catalog_like", "Добавить или убрать отметку «Нравится» в каталоге.",
    z.strictObject({ itemId: z.string().min(1).max(2000), liked: z.boolean() }),
    (body, call) => call("/api/catalog/items/like", { method: "PATCH", body }), update);
}
