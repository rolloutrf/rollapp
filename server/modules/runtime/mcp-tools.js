import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { planningPatchSchema, planningSpaceSchema, planningTaskSchema } from "../planning/planning.js";
import { PROFILE_SPACES } from "../../../shared/modules/profile/profile-links.js";
import { registerWorkspaceTools } from "./mcp-workspace.js";
import { registerAccountTools } from "./mcp-account.js";
import { allowsMcpRequest } from "./mcp-access.js";
import { RollappApiError } from "./mcp-api.js";

const id = z.string().regex(/^[a-z0-9_-]{1,100}$/i);
const pagination = {
  offset: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).default(0),
  limit: z.number().int().min(1).max(50).default(20),
};
const searchText = z.string().trim().min(1).max(200).optional();

function page(items, { offset, limit }) {
  return {
    items: items.slice(offset, offset + limit),
    total: items.length,
    nextOffset: offset + limit < items.length ? offset + limit : null,
  };
}

function matchesSearch(item, search) {
  return !search || [item.title, item.description].some((value) => value?.toLowerCase().includes(search));
}

export function createRollappMcp(api, { allowWrite = false, access = "legacy" } = {}) {
  const server = new McpServer({ name: "rollapp", version: "1.0.0" }, { maxToolInputElements: 1000 });

  function tool(name, description, inputSchema, handler, annotations = { readOnlyHint: true }) {
    server.registerTool(name, { description, inputSchema, annotations }, async (input, { mcpReq: { signal } }) => {
      const call = (endpoint, options = {}) => {
        const method = options.method ?? "GET";
        const scope = allowWrite && !annotations.readOnlyHint ? "write" : "read";
        const health = endpoint === "/api/healthz" && method === "GET" && options.authenticated === false;
        if (!health && (!allowsMcpRequest(method, endpoint, scope, access) || options.query?.owner !== undefined)) {
          throw new RollappApiError("Ключ не разрешает эту операцию.");
        }
        return api.call(endpoint, { ...options, signal });
      };
      try {
        const result = await handler(input, call);
        return { structuredContent: result, content: [{ type: "text", text: JSON.stringify(result) }] };
      } catch (error) {
        const message = error instanceof RollappApiError ? error.message : "Не удалось обработать ответ Rollapp.";
        return { isError: true, content: [{ type: "text", text: message }] };
      }
    });
  }

  tool("get_service_status", "Проверить доступность API Rollapp и его подключение к базе. Через HTTP требуется авторизация.", z.strictObject({}),
    async (_input, call) => {
      const { ok, service, version } = await call("/api/healthz", { authenticated: false });
      if (ok !== true || service !== "rollapp") throw new RollappApiError("Ответ проверки здоровья Rollapp некорректен.");
      return { ok, service, version };
    });

  tool("get_account", "Узнать, к какому аккаунту Rollapp подключён MCP.", z.strictObject({}), async (_input, call) => {
    const { user } = await call("/api/me");
    if (!user) throw new RollappApiError("Сессия Rollapp истекла. Выполните mcp:auth -- logout, войдите снова и перезапустите MCP.");
    return {
      username: user.username, name: user.name, accountType: user.accountType,
      ...(access !== "legacy" && { access, canWrite: allowWrite, enabledSpheres: user.enabledSpheres, planning: user.enabledPlanningSections }),
    };
  });

  tool("list_planning_spaces", "Получить ID To Do-листов, календарей или Kanban-досок своего аккаунта.",
    z.strictObject({ kind: planningSpaceSchema.shape.kind }), ({ kind }, call) => call("/api/planning/spaces", { query: { kind } }));

  tool("list_tasks", "Получить колонки и страницу задач выбранного пространства. Возвращает исходные записи повторяющихся задач. Для следующей страницы используйте nextOffset.",
    z.strictObject({
      spaceId: id.default("main"), search: searchText, completed: z.boolean().optional(),
      includeArchived: z.boolean().default(false), ...pagination,
    }),
    async ({ spaceId, search, completed, includeArchived, ...paging }, call) => {
      const { columns, tasks } = await call("/api/planning/tasks", { query: { space: spaceId } });
      const term = search?.toLowerCase();
      const filtered = tasks.filter((task) => (includeArchived || !task.archived)
        && (completed === undefined || task.completed === completed) && matchesSearch(task, term));
      return { spaceId, columns, ...page(filtered, paging) };
    });

  tool("list_wishlists", "Получить свои вишлисты. ID списка можно передать в list_wishes или create_wish.",
    z.strictObject(pagination), async (paging, call) => {
      const { lists } = await call("/api/dashboard");
      const summaries = lists.map(({ id, title, description, privacy, space, wishCount }) => ({ id, title, description, privacy, space, wishCount }));
      return page(summaries, paging);
    });

  tool("list_wishes", "Получить свои желания, включая приватные. Можно искать по названию или описанию и фильтровать по списку и статусу.",
    z.strictObject({
      listId: id.optional(), search: searchText, status: z.enum(["active", "fulfilled", "sold"]).optional(), ...pagination,
    }),
    async ({ listId, search, status, ...paging }, call) => {
      const { wishes } = await call("/api/dashboard");
      const term = search?.toLowerCase();
      const filtered = wishes.filter((wish) => (!listId || wish.listIds.includes(listId))
        && (!status || wish.status === status) && matchesSearch(wish, term));
      return page(filtered, paging);
    });

  const create = { readOnlyHint: false, destructiveHint: false, idempotentHint: false };
  const update = { readOnlyHint: false, destructiveHint: false, idempotentHint: true };

  const context = { tool, allowWrite, id, pagination, page, searchText, create, update };
  if (access === "workspace" || access === "all") registerWorkspaceTools(context);
  if (access === "all") registerAccountTools(context);
  if (!allowWrite) return server;

  // Sharing a meeting with other accounts is a separate action in Rollapp.
  const taskFields = planningTaskSchema.omit({ status: true, attendeeUserIds: true });
  const changeFields = z.object(planningPatchSchema.shape).omit({ attendeeUserIds: true }).strict()
    .refine(value => planningPatchSchema.safeParse(value).success, "Укажите поля задачи или только occurrenceDate и completed.");
  const taskTarget = access === "legacy" ? { spaceId: id, columnId: id } : { spaceId: id.default("main"), columnId: id.optional() };
  tool("create_task", "Создать задачу. " + (access === "legacy"
    ? "Получите пространство и колонку через list_planning_spaces и list_tasks."
    : "По умолчанию используется основной список и первая незавершённая колонка.")
    + " Для события укажите dueOn (ГГГГ-ММ-ДД) и startTime (ЧЧ:ММ).",
    taskFields.extend(taskTarget).strict(),
    async ({ spaceId, ...body }, call) => {
      const query = { space: spaceId };
      if (!body.columnId) {
        const { columns } = await call("/api/planning/tasks", { query });
        body.columnId = columns.find(column => !column.complete)?.id;
        if (!body.columnId) throw new RollappApiError("Нет колонки для открытых задач. Укажите columnId из list_tasks.");
      }
      return call("/api/planning/tasks", { method: "POST", query, body });
    }, create);

  tool("update_task", "Изменить выбранные поля задачи по ID. Для завершения отдельного повтора передайте в patch только occurrenceDate и completed. Архивирование обратимо.",
    z.strictObject({ spaceId: id, taskId: id, patch: changeFields }),
    ({ spaceId, taskId, patch }, call) => call(`/api/planning/tasks/${taskId}`, { method: "PATCH", query: { space: spaceId }, body: patch }), update);

  tool("create_wish", "Добавить желание. По умолчанию оно приватное. Передавайте privacy=inherit, только если нужна видимость по правилам списка.",
    z.strictObject({
      title: z.string().trim().min(1).max(160), description: z.string().max(1000).optional(),
      listIds: z.array(id).max(50).refine((ids) => new Set(ids).size === ids.length).default([]),
      space: z.enum(PROFILE_SPACES).optional(), url: z.url({ protocol: /^https?$/ }).max(2000).optional(),
      price: z.number().min(0).max(999999999).optional(), currency: z.enum(["RUB", "USD", "EUR", "KZT", "BYN"]).optional(),
      eventDate: z.iso.date().optional(), privacy: z.enum(["private", "inherit"]).default("private"),
    }),
    (body, call) => call("/api/wishes", { method: "POST", body }), create);

  tool("set_wish_fulfilled", "Установить точный статус желания по ID. fulfilled=false возвращает желание в активные.",
    z.strictObject({ wishId: id, fulfilled: z.boolean() }),
    ({ wishId, fulfilled }, call) => call(`/api/wishes/${wishId}/fulfilled`, { method: "POST", body: { fulfilled } }), update);

  return server;
}
