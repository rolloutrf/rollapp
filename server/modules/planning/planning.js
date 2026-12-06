import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import { noteTasksApply } from "../../../shared/modules/assistant/assistant-note-tasks.js";
import { readAssistantNote } from "../assistant/assistant-note-tasks.js";
import { defaultPlanningColumns, isPlanningDate, movePlanningTask, orderPlanningTasks, PLANNING_STATUSES } from "../../../shared/modules/planning/planning.js";
import { scheduleError, timeMinutes } from "../../../shared/modules/calendar/planning-calendar.js";
import { BIRTHDAY_CALENDAR_COLUMNS, BIRTHDAY_CALENDAR_ID, BIRTHDAY_RECURRENCE, birthdayCalendarTaskError } from "../../../shared/modules/calendar/birthday-calendar.js";
import { SUBSCRIPTION_CALENDAR_COLUMNS, SUBSCRIPTION_CALENDAR_ID, SUBSCRIPTION_CURRENCIES, SUBSCRIPTION_MAX_MINOR, SUBSCRIPTION_REMINDER_KIND, SUBSCRIPTION_REMINDER_MAX_DAYS, subscriptionCalendarTaskError } from "../../../shared/modules/calendar/subscription-calendar.js";
import { planningContacts, withPlanningContacts } from "./planning-contacts.js";
import { planningEventSharingSchema, replacePlanningAttendees, validatePlanningAttendees, withPlanningAttendees } from "./planning-attendees.js";
import { occursOn, recurrenceError } from "../../../shared/modules/planning/planning-recurrence.js";
import { maxPlanningAttendees } from "../../../shared/modules/planning/planning-attendees.js";

import { nextReplenishmentDate, openPurchaseItem, plannedPurchaseItem, purchaseTaskId } from "../../../shared/modules/planning/purchase-plan.js";
import { preserveLegacyPurchaseHistory, recordPurchase } from "./purchase-history.js";
import { subscriptionItem, subscriptionReminderOn, subscriptionTaskId } from "../../../shared/modules/planning/subscription-renewal.js";
import { PURCHASE_CARE_LABELS, PURCHASE_CARE_TYPES, purchaseCareItem, purchaseCareTaskId } from "../../../shared/modules/planning/purchase-care.js";

export const planningSchema = `
  CREATE TABLE IF NOT EXISTS planning_tasks (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'todo' CHECK (status IN ('todo', 'doing', 'done')),
    due_on DATE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE INDEX IF NOT EXISTS idx_planning_tasks_user ON planning_tasks(user_id);
  ALTER TABLE planning_tasks ADD COLUMN IF NOT EXISTS column_id TEXT;
  ALTER TABLE planning_tasks ADD COLUMN IF NOT EXISTS completed BOOLEAN;
  ALTER TABLE planning_tasks ADD COLUMN IF NOT EXISTS archived BOOLEAN NOT NULL DEFAULT FALSE;
  ALTER TABLE planning_tasks ADD COLUMN IF NOT EXISTS start_time TIME;
  ALTER TABLE planning_tasks ADD COLUMN IF NOT EXISTS duration_minutes INTEGER NOT NULL DEFAULT 60;
  ALTER TABLE planning_tasks ADD COLUMN IF NOT EXISTS space_id TEXT NOT NULL DEFAULT 'main';
  ALTER TABLE planning_tasks ADD COLUMN IF NOT EXISTS recurrence JSONB;
  ALTER TABLE planning_tasks ADD COLUMN IF NOT EXISTS recurrence_completed_dates JSONB NOT NULL DEFAULT '[]';
  ALTER TABLE planning_tasks ADD COLUMN IF NOT EXISTS related_items JSONB NOT NULL DEFAULT '[]';
  ALTER TABLE planning_tasks ADD COLUMN IF NOT EXISTS contact_ids JSONB NOT NULL DEFAULT '[]';
  ALTER TABLE planning_tasks ADD COLUMN IF NOT EXISTS expected_result TEXT NOT NULL DEFAULT '';
  ALTER TABLE planning_tasks ADD COLUMN IF NOT EXISTS actual_result TEXT NOT NULL DEFAULT '';
  ${planningEventSharingSchema}
  CREATE TABLE IF NOT EXISTS planning_spaces (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('kanban', 'calendar', 'todo')),
    title TEXT NOT NULL,
    columns_json JSONB NOT NULL,
    task_order JSONB NOT NULL DEFAULT '[]',
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE INDEX IF NOT EXISTS idx_planning_spaces_user ON planning_spaces(user_id);
  ALTER TABLE planning_spaces DROP CONSTRAINT IF EXISTS planning_spaces_kind_check;
  ALTER TABLE planning_spaces ADD CONSTRAINT planning_spaces_kind_check CHECK (kind IN ('kanban', 'calendar', 'todo'));
  CREATE TABLE IF NOT EXISTS planning_boards (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    columns_json JSONB NOT NULL,
    task_order JSONB NOT NULL DEFAULT '[]',
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
`;
const subscriptionPriceSchema = z.object({
  currency: z.enum(SUBSCRIPTION_CURRENCIES),
  amountMinor: z.number().int().min(0).max(SUBSCRIPTION_MAX_MINOR),
}).strict().nullable();
const subscriptionPriceKind = "calendar-subscription-price";
const subscriptionReminderSchema = z.object({
  daysBefore: z.number().int().min(0).max(SUBSCRIPTION_REMINDER_MAX_DAYS),
  timeZone: z.string().min(1).max(100).refine((zone) => {
    try { new Intl.DateTimeFormat("ru-RU", { timeZone: zone }); return true; }
    catch { return false; }
  }),
}).strict().nullable();
const taskFields = z.object({
  title: z.string().trim().min(1).max(200),
  contactIds: z.array(z.string().trim().min(1).max(100)).max(50).transform((ids) => [...new Set(ids)]),
  attendeeUserIds: z.array(z.string().trim().min(1).max(150)).max(maxPlanningAttendees).transform((ids) => [...new Set(ids)]),
  location: z.string().trim().max(500),
  description: z.string().trim().max(5000),
  expectedResult: z.string().trim().max(5000),
  actualResult: z.string().trim().max(5000),
  status: z.enum(PLANNING_STATUSES.map(({ id }) => id)),
  dueOn: z.string().refine((value) => value === "" || isPlanningDate(value)),
  columnId: z.string().min(1).max(100),
  completed: z.boolean(),
  archived: z.boolean(),
  startTime: z.string().refine((value) => value === "" || timeMinutes(value) !== null),
  durationMinutes: z.number().int().min(15).max(1440),
  subscriptionPrice: subscriptionPriceSchema,
  subscriptionReminder: subscriptionReminderSchema,
  recurrence: z.object({
    frequency: z.enum(["daily", "weekdays", "weekly", "monthly", "yearly"]),
    until: z.string().refine((value) => value === "" || isPlanningDate(value)).default(""),
  }).strict().nullable(),
  relatedItems: z.array(z.object({
    kind: z.enum(["wishlist", "workout", "medication", "lab-result", "course", "conference", "coaching", "contact", "note"]),
    id: z.string().min(1).max(200),
    title: z.string().trim().min(1).max(200),
  }).strict()).max(30).refine((items) => new Set(items.map(({ kind, id }) => `${kind}:${id}`)).size === items.length),
});
export const planningTaskSchema = taskFields.omit({ archived: true }).extend({
  contactIds: taskFields.shape.contactIds.default([]),
  attendeeUserIds: taskFields.shape.attendeeUserIds.default([]),
  location: taskFields.shape.location.default(""),
  description: taskFields.shape.description.default(""),
  expectedResult: taskFields.shape.expectedResult.default(""),
  actualResult: taskFields.shape.actualResult.default(""),
  status: taskFields.shape.status.default("todo"),
  dueOn: taskFields.shape.dueOn.default(""),
  columnId: taskFields.shape.columnId.optional(),
  completed: taskFields.shape.completed.optional(),
  startTime: taskFields.shape.startTime.optional(),
  durationMinutes: taskFields.shape.durationMinutes.optional(),
  subscriptionPrice: subscriptionPriceSchema.optional(),
  subscriptionReminder: subscriptionReminderSchema.optional(),
  recurrence: taskFields.shape.recurrence.optional(),
  relatedItems: taskFields.shape.relatedItems.default([]),
});
export const planningPatchSchema = taskFields.partial().extend({ occurrenceDate: taskFields.shape.dueOn.optional() }).strict()
  .refine((value) => Object.keys(value).length > 0)
  .refine((value) => !("occurrenceDate" in value) || (isPlanningDate(value.occurrenceDate) && typeof value.completed === "boolean" && Object.keys(value).length === 2));
const columnFields = z.object({ title: z.string().trim().min(1).max(100), complete: z.boolean(), collapsed: z.boolean() });
const moveSchema = z.object({ beforeId: z.string().min(1).max(100).nullable().default(null) });
const taskColumns = `id, title, description, expected_result AS "expectedResult", actual_result AS "actualResult", status, to_char(due_on, 'YYYY-MM-DD') AS "dueOn",
  COALESCE(column_id,status) AS "columnId", COALESCE(completed,status='done') AS completed, archived,
  to_char(start_time, 'HH24:MI') AS "startTime", duration_minutes AS "durationMinutes",
  recurrence, recurrence_completed_dates AS "recurrenceCompletedDates", related_items AS "relatedItems", contact_ids AS "contactIds", location`;
const revisionColumn = `to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US') AS revision`;
const fail = (status, message) => Object.assign(new Error(message), { planningStatus: status });
export const planningSpaceSchema = z.object({ kind: z.enum(["kanban", "calendar", "todo"]), title: z.string().trim().min(1).max(100) });

function storedSubscriptionPrice(items) {
  return items.find(({ kind }) => kind === subscriptionPriceKind)?.price ?? null;
}

function storedSubscriptionReminder(items) {
  return items.find(({ kind }) => kind === SUBSCRIPTION_REMINDER_KIND)?.reminder ?? null;
}

const publicSubscriptionItems = (items) => items.filter(({ kind }) => kind !== subscriptionPriceKind && kind !== SUBSCRIPTION_REMINDER_KIND);

async function validateSubscriptionReminderZone(query, reminder) {
  if (!reminder) return;
  const result = await query("SELECT 1 FROM pg_timezone_names WHERE name=$1", [reminder.timeZone]);
  if (!result.rowCount) throw fail(400, "Этот часовой пояс не поддерживается");
}

function subscriptionStorageFields(spaceId, fields, existingItems = []) {
  if (spaceId !== SUBSCRIPTION_CALENDAR_ID) {
    if ("subscriptionPrice" in fields) throw fail(400, "Сумма доступна только в календаре подписок");
    if ("subscriptionReminder" in fields) throw fail(400, "Это напоминание доступно только в календаре подписок");
    return fields;
  }
  if (fields.attendeeUserIds?.length) throw fail(400, "Календарь подписок доступен только владельцу");
  if (!("subscriptionPrice" in fields) && !("subscriptionReminder" in fields) && !fields.relatedItems) return fields;
  const {
    subscriptionPrice = storedSubscriptionPrice(existingItems),
    subscriptionReminder = storedSubscriptionReminder(existingItems),
    relatedItems = existingItems,
    ...rest
  } = fields;
  const items = publicSubscriptionItems(relatedItems);
  if (subscriptionPrice) items.push({ kind: subscriptionPriceKind, price: subscriptionPrice });
  if (subscriptionReminder) items.push({ kind: SUBSCRIPTION_REMINDER_KIND, reminder: subscriptionReminder });
  return { ...rest, relatedItems: items };
}

function projectSubscriptionTask(task) {
  return {
    ...task,
    relatedItems: publicSubscriptionItems(task.relatedItems),
    subscriptionPrice: storedSubscriptionPrice(task.relatedItems),
    subscriptionReminder: storedSubscriptionReminder(task.relatedItems),
  };
}

export function birthdayStorageFields(spaceId, fields, { create = false } = {}) {
  if (spaceId !== BIRTHDAY_CALENDAR_ID) return fields;
  if (fields.contactIds?.length > 1) throw fail(400, "Для дня рождения можно выбрать только одного человека");
  if (fields.attendeeUserIds?.length) throw fail(400, "Дни рождения доступны только владельцу календаря");
  if (!create) {
    const allowed = new Set(["title", "dueOn", "contactIds"]);
    if (Object.keys(fields).some((key) => !allowed.has(key))) throw fail(400, "Измените имя, дату рождения или выбранный контакт в карточке дня рождения");
    return fields;
  }
  return {
    ...fields,
    attendeeUserIds: [],
    location: "",
    description: "",
    expectedResult: "",
    actualResult: "",
    status: "todo",
    columnId: BIRTHDAY_CALENDAR_COLUMNS[0].id,
    completed: false,
    startTime: "",
    durationMinutes: 30,
    recurrence: { ...BIRTHDAY_RECURRENCE },
    relatedItems: [],
  };
}

export async function readBoard(q, userId, spaceId = "main") {
  if (typeof spaceId !== "string" || !spaceId || spaceId.length > 100) throw fail(400, "Некорректный вариант планирования");
  if (spaceId === SUBSCRIPTION_CALENDAR_ID) return { spaceId, columns: SUBSCRIPTION_CALENDAR_COLUMNS.map((column) => ({ ...column })), order: [] };
  if (spaceId === BIRTHDAY_CALENDAR_ID) return { spaceId, columns: BIRTHDAY_CALENDAR_COLUMNS.map((column) => ({ ...column })), order: [] };
  if (spaceId !== "main") {
    const result = await q("SELECT columns_json,task_order FROM planning_spaces WHERE id=$1 AND user_id=$2", [spaceId, userId]);
    if (!result.rowCount) throw fail(404, "Доска или календарь не найдены");
    return { spaceId, columns: result.rows[0].columns_json, order: result.rows[0].task_order };
  }
  const result = await q("SELECT columns_json,task_order FROM planning_boards WHERE user_id=$1", [userId]);
  return result.rowCount ? { spaceId, columns: result.rows[0].columns_json, order: result.rows[0].task_order } : { spaceId, columns: defaultPlanningColumns(), order: [] };
}

export function lockPlanningOwner(q, userId) {
  // Serialize changes to this user's board, including its initially implicit lists.
  return q("SELECT id FROM users WHERE id=$1 FOR UPDATE", [userId]);
}

const columnStatus = (column) => column.complete ? "done" : column.id === "doing" ? "doing" : "todo";

async function insertTask(q, userId, board, column, task, id = randomUUID()) {
  const result = await q(`INSERT INTO planning_tasks (id,user_id,title,description,status,due_on,column_id,completed,start_time,duration_minutes,space_id,recurrence,related_items,contact_ids,expected_result,actual_result,location)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) RETURNING ${taskColumns}`,
  [id, userId, task.title, task.description, columnStatus(column), task.dueOn || null, column.id, task.completed ?? column.complete, task.startTime || null, task.durationMinutes ?? 60, board.spaceId, task.recurrence ? JSON.stringify(task.recurrence) : null, JSON.stringify(task.relatedItems), JSON.stringify(task.contactIds), task.expectedResult ?? "", task.actualResult ?? "", task.location ?? ""]);
  return result.rows[0];
}

export async function listOpenPurchasePlans(q, userId) {
  const { rows } = await q(`SELECT id, to_char(due_on, 'YYYY-MM-DD') AS "dueOn", related_items AS "relatedItems",
      to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US') AS revision
    FROM planning_tasks
    WHERE user_id=$1 AND space_id='main' AND id LIKE 'purchase-plan:%' AND due_on IS NOT NULL
      AND NOT archived AND NOT COALESCE(completed, status='done')`, [userId]);
  return rows.flatMap((task) => {
    const purchase = openPurchaseItem(task);
    if (!purchase) return [];
    return [{ id: purchase.id, dueOn: task.dueOn, purchaseBudget: purchase.purchaseBudget,
      ...(purchase.need && { title: purchase.title, need: purchase.need, revision: task.revision }),
      ...(purchase.replenishment && { replenishment: { wishId: purchase.replenishment.wishId, intervalDays: purchase.replenishment.intervalDays } }),
      ...(purchase.priceWatch && { priceWatch: purchase.priceWatch }) }];
  });
}

export async function lockOpenPurchaseNeed(q, userId, needId) {
  const { rows: [task] } = await q(`SELECT id,related_items AS "relatedItems"
    FROM planning_tasks
    WHERE user_id=$1 AND id=$2 AND space_id='main' AND due_on IS NOT NULL
      AND NOT archived AND NOT COALESCE(completed, status='done')
    FOR SHARE`, [userId, purchaseTaskId(needId)]);
  return Boolean(task && openPurchaseItem(task)?.need);
}

async function readDatedTask(q, userId, id) {
  const result = await q(`SELECT ${taskColumns}, ${revisionColumn}
    FROM planning_tasks WHERE id=$1 AND user_id=$2 AND space_id='main'`, [id, userId]);
  return result.rows[0];
}

export const readPurchaseTask = (q, userId, id) => readDatedTask(q, userId, purchaseTaskId(id));
export const readSubscriptionTask = (q, userId, id) => readDatedTask(q, userId, subscriptionTaskId(userId, id));
export const readPurchaseCareTask = (q, userId, id, type) => readDatedTask(q, userId, purchaseCareTaskId(id, type));

export async function readPurchaseCareTasks(q, userId, id) {
  const taskIds = PURCHASE_CARE_TYPES.map((type) => purchaseCareTaskId(id, type));
  const { rows } = await q(`SELECT ${taskColumns}, ${revisionColumn} FROM planning_tasks
    WHERE user_id=$1 AND space_id='main' AND id=ANY($2::text[]) ORDER BY due_on,id`, [userId, taskIds]);
  return rows;
}

async function updateDatedTask(q, userId, task, { dueOn, item, completed, title = task.title }) {
  const relatedItems = [item, ...task.relatedItems.filter(({ kind, id }) => kind !== item.kind || id !== item.id)];
  const board = await readBoard(q, userId);
  const currentColumn = board.columns.find(({ id }) => id === task.columnId);
  const column = currentColumn?.complete === completed
    ? currentColumn
    : board.columns.find(({ complete }) => complete === completed) || currentColumn || board.columns[0];
  const result = await q(`UPDATE planning_tasks SET due_on=$3, related_items=$4, completed=$5,
    column_id=$6, status=$7, archived=false, title=$8, updated_at=clock_timestamp()
    WHERE id=$1 AND user_id=$2 RETURNING ${taskColumns}`,
  [task.id, userId, dueOn, JSON.stringify(relatedItems), completed, column.id, completed ? "done" : columnStatus(column), title]);
  return result.rows[0];
}

export async function applyPurchaseReview(q, userId, task, decision, wish) {
  const { action, dueOn, amountMinor, intervalDays, purchasedOn, skippedOn } = decision;
  const purchase = { ...plannedPurchaseItem(task) };
  if (!purchase.historyRecorded && await preserveLegacyPurchaseHistory(q, userId, task)) purchase.historyRecorded = true;
  if (action === "bought") {
    await recordPurchase(q, userId, task, purchase, wish, decision);
    purchase.historyRecorded = true;
    if (purchase.need) {
      const savedVariant = purchase.need.variantIds.includes(wish.id) ? wish.id : null;
      purchase.need = { ...purchase.need, savedMinor: 0, lastWishId: savedVariant, lastDecision: decision,
        ...(purchase.need.demand && { demand: {
          ...purchase.need.demand,
          intervalDays: intervalDays === undefined ? purchase.need.demand.intervalDays : intervalDays,
          consent: null,
        } }) };
      if (decision.suited && savedVariant) purchase.need.preferredWishId = savedVariant;
      else if (savedVariant === purchase.need.preferredWishId && decision.suited === false) delete purchase.need.preferredWishId;
    }
  }
  if (action === "postpone") return updateDatedTask(q, userId, task, { dueOn, item: purchase, completed: false });
  const previous = purchase.replenishment;
  if (intervalDays || action === "skip" || action === "replace") {
    const replenishment = { ...previous, lastDecision: decision };
    let title = purchase.title;
    let nextDue = task.dueOn;
    if (action === "bought") {
      Object.assign(replenishment, { intervalDays, wishId: wish.id, lastPurchaseOn: purchasedOn, lastAmountMinor: amountMinor });
      nextDue = nextReplenishmentDate(purchasedOn, intervalDays);
      if (!purchase.need) title = wish.title;
    } else if (action === "skip") {
      nextDue = nextReplenishmentDate(task.dueOn, previous.intervalDays, skippedOn);
    } else {
      replenishment.wishId = wish.id;
      title = wish.title;
    }
    if (purchase.need?.demand && (action === "bought" || action === "skip")) {
      const neededBy = purchase.need.neededBy && nextReplenishmentDate(purchase.need.neededBy, replenishment.intervalDays, nextDue);
      purchase.need = { ...purchase.need, neededBy, demand: { ...purchase.need.demand, consent: null } };
    }
    const item = { ...purchase, title, replenishment };
    if (action === "replace" && item.priceWatch) item.priceWatch = { id: randomUUID(), country: item.priceWatch.country };
    return updateDatedTask(q, userId, task, { dueOn: nextDue, item, completed: false, title: `Пополнить запас: ${title}`.slice(0, 200) });
  }
  const purchaseReview = action === "bought" ? { outcome: action, amountMinor } : { outcome: action };
  const item = { ...purchase, purchaseReview };
  return updateDatedTask(q, userId, task, { dueOn: task.dueOn, item, completed: true });
}

// Call inside the same transaction as the owner lock and the wish check.
export async function savePurchaseTask(q, userId, wish, { dueOn, budgetMinor, currency, priceWatchCountry }, existing) {
  const purchase = plannedPurchaseItem(existing);
  if (currency !== (purchase?.purchaseBudget.currency || wish.currency)) return null;
  const item = { kind: "wishlist", id: wish.id, title: wish.title, purchaseBudget: { minor: budgetMinor, currency } };
  if (purchase?.replenishment && !purchase.purchaseReview) {
    item.replenishment = purchase.replenishment;
    item.title = purchase.title;
    if (purchase.historyRecorded) item.historyRecorded = true;
  }
  if (purchase?.purchaseReview) await preserveLegacyPurchaseHistory(q, userId, existing);
  const previous = purchase?.priceWatch;
  const country = priceWatchCountry === undefined ? previous?.country : priceWatchCountry;
  if (country) {
    const sameWatch = country === previous?.country && budgetMinor === purchase.purchaseBudget.minor
      && !existing.completed && !existing.archived && !purchase.purchaseReview;
    item.priceWatch = sameWatch ? previous : { id: randomUUID(), country };
  }
  if (existing) return updateDatedTask(q, userId, existing, { dueOn, item, completed: false });
  return insertPurchaseTask(q, userId, dueOn, item);
}

async function insertPurchaseTask(q, userId, dueOn, item) {
  return insertDatedTask(q, userId, { dueOn, item, id: purchaseTaskId(item.id), title: `Пересмотреть покупку: ${item.title}` });
}

async function insertDatedTask(q, userId, { dueOn, item, id, title }) {
  const board = await readBoard(q, userId);
  const column = board.columns.find(({ complete }) => !complete) || board.columns[0];
  return insertTask(q, userId, board, column, {
    title: title.slice(0, 200),
    description: "",
    dueOn,
    completed: false,
    durationMinutes: 30,
    relatedItems: [item],
    contactIds: [],
  }, id);
}

export function writeSubscriptionTask(q, userId, item, existing) {
  const title = `Пересмотреть подписку: ${item.title}`;
  const dueOn = subscriptionReminderOn(item);
  if (existing) return updateDatedTask(q, userId, existing, { dueOn, item, completed: Boolean(item.stopped), title });
  return insertDatedTask(q, userId, { dueOn, item, id: subscriptionTaskId(userId, item.id), title });
}

export async function writePurchaseCareTask(q, userId, purchase, type, dueOn, existing, completed = false) {
  const id = purchaseCareTaskId(purchase.id, type);
  if (!dueOn) {
    if (existing) await q("DELETE FROM planning_tasks WHERE id=$1 AND user_id=$2 AND space_id='main'", [id, userId]);
    return null;
  }
  const item = { kind: "purchase-care", id: purchase.id, title: purchase.title, type };
  const title = `${PURCHASE_CARE_LABELS[type]}: ${purchase.title}`.slice(0, 200);
  if (existing) return updateDatedTask(q, userId, existing, { dueOn, item, completed, title });
  return insertDatedTask(q, userId, { dueOn, item, title, id });
}

export function savePurchaseNeed(q, userId, id, { title, budgetMinor, currency, dueOn, ...need }, existing) {
  const purchase = plannedPurchaseItem(existing);
  const item = { ...purchase, kind: "wishlist", id, title, purchaseBudget: { minor: budgetMinor, currency },
    need: { ...purchase?.need, ...need } };
  for (const key of ["preferredWishId", "lastWishId"]) {
    if (!need.variantIds.includes(item.need[key])) delete item.need[key];
  }
  if (existing) {
    const prefix = purchase.replenishment ? "Пополнить запас" : "Пересмотреть покупку";
    return updateDatedTask(q, userId, existing, { dueOn, item, completed: false, title: `${prefix}: ${title}`.slice(0, 200) });
  }
  return insertPurchaseTask(q, userId, dueOn, item);
}

export async function writePurchasePriceWatch(q, userId, task, priceWatch) {
  const purchase = plannedPurchaseItem(task);
  const relatedItems = task.relatedItems.map((item) => item === purchase ? { ...item, priceWatch } : item);
  await q("UPDATE planning_tasks SET related_items=$3 WHERE id=$1 AND user_id=$2", [task.id, userId, JSON.stringify(relatedItems)]);
}

export function registerPlanningRoutes(app, { requireAuth, query, transaction, asyncRoute }) {
  const writeBoard = (q, userId, board) => [BIRTHDAY_CALENDAR_ID, SUBSCRIPTION_CALENDAR_ID].includes(board.spaceId) ? null : board.spaceId !== "main"
    ? q("UPDATE planning_spaces SET columns_json=$3,task_order=$4 WHERE id=$1 AND user_id=$2", [board.spaceId, userId, JSON.stringify(board.columns), JSON.stringify(board.order)])
    : q(`INSERT INTO planning_boards (user_id,columns_json,task_order) VALUES ($1,$2,$3)
    ON CONFLICT (user_id) DO UPDATE SET columns_json=EXCLUDED.columns_json,task_order=EXCLUDED.task_order,updated_at=CURRENT_TIMESTAMP`, [userId, JSON.stringify(board.columns), JSON.stringify(board.order)]);
  const withTaskPeople = async (q, userId, tasks, spaceId) => {
    const enriched = await withPlanningAttendees(q, await withPlanningContacts(q, userId, tasks));
    return spaceId === SUBSCRIPTION_CALENDAR_ID ? enriched.map(projectSubscriptionTask) : enriched;
  };
  const readTasks = async (q, userId, board, { includeInvitations = false } = {}) => {
    const result = await q(`SELECT ${taskColumns} FROM planning_tasks WHERE user_id=$1 AND space_id=$2 AND id NOT LIKE 'apple-device:%' ORDER BY created_at,id`, [userId, board.spaceId]);
    const owned = orderPlanningTasks(result.rows, board.order);
    if (!includeInvitations || board.spaceId !== "main") return withTaskPeople(q, userId, owned, board.spaceId);
    const invited = await q(`SELECT shared_task.*,
        jsonb_build_object('id',organizer.id,'username',organizer.username,'name',organizer.name,'avatarUrl',organizer.avatar_url) AS organizer
      FROM (SELECT ${taskColumns},user_id AS "organizerId" FROM planning_tasks
        WHERE archived=false AND due_on IS NOT NULL
          AND space_id<>$2 AND id IN (SELECT task_id FROM planning_task_attendees WHERE user_id=$1)) shared_task
      JOIN users organizer ON organizer.id=shared_task."organizerId"
      ORDER BY shared_task."dueOn",shared_task."startTime",shared_task.id`, [userId, SUBSCRIPTION_CALENDAR_ID]);
    const defaultColumn = board.columns.find(({ complete }) => !complete)?.id || board.columns[0]?.id || "";
    const shared = invited.rows.map((task) => ({
      ...task,
      shared: true,
      columnId: defaultColumn,
      contactIds: [],
      contacts: [],
      relatedItems: [],
      expectedResult: "",
      actualResult: "",
    }));
    return withTaskPeople(q, userId, [...owned, ...shared]);
  };
  const responseBoard = async (q, userId, board) => ({ columns: board.columns, tasks: await readTasks(q, userId, board) });
  const ownedColumn = (board, id) => {
    const column = board.columns.find((item) => item.id === id);
    if (!column) throw fail(404, "Список не найден. Обновите доску.");
    return column;
  };
  const mutate = (handler) => asyncRoute(async (req, res) => {
    if (req.params?.id?.startsWith("apple-device:")) return res.status(409).json({ error: "Это событие из календаря устройства. Измените его в Apple Calendar." });
    try {
      const result = await transaction(async (client) => {
        const q = (sql, params) => client.query(sql, params);
        await lockPlanningOwner(q, req.user.id);
        return handler(req, q, await readBoard(q, req.user.id, req.query.space));
      });
      res.status(req.method === "POST" ? 201 : 200).json(result);
    } catch (error) {
      if (error.planningStatus) return res.status(error.planningStatus).json({ error: error.message });
      throw error;
    }
  });
  const spaceFields = planningSpaceSchema;
  app.get("/api/planning/spaces", requireAuth, asyncRoute(async (req, res) => {
    const kind = spaceFields.shape.kind.parse(req.query.kind);
    const result = await query("SELECT id,kind,title FROM planning_spaces WHERE user_id=$1 AND kind=$2 ORDER BY created_at,id", [req.user.id, kind]);
    res.set("Cache-Control", "no-store").json({ spaces: [{ id: "main", kind, title: kind === "kanban" ? "Основная доска" : kind === "todo" ? "Основной To Do-лист" : "Основной календарь" }, ...result.rows] });
  }));
  app.post("/api/planning/spaces", requireAuth, asyncRoute(async (req, res) => {
    const { kind, title } = spaceFields.parse(req.body);
    const result = await query("INSERT INTO planning_spaces (id,user_id,kind,title,columns_json) VALUES ($1,$2,$3,$4,$5) RETURNING id,kind,title", [randomUUID(), req.user.id, kind, title, JSON.stringify(defaultPlanningColumns())]);
    res.status(201).json({ space: result.rows[0] });
  }));
  app.get("/api/planning/tasks", requireAuth, asyncRoute(async (req, res) => {
    try {
      const board = await readBoard(query, req.user.id, req.query.space);
      res.set("Cache-Control", "no-store").json({
        columns: board.columns,
        tasks: await readTasks(query, req.user.id, board, { includeInvitations: req.query.view === "calendar" }),
      });
    } catch (error) {
      if (error.planningStatus) return res.status(error.planningStatus).json({ error: error.message });
      throw error;
    }
  }));
  app.post("/api/planning/tasks/from-note", requireAuth, mutate(async (req, q, board) => {
    const parsed = noteTasksApply.safeParse(req.body);
    if (!parsed.success) throw fail(400, "Проверьте выбранные задачи.");
    if (board.spaceId !== "main") throw fail(400, "Выберите основной To Do-лист.");
    const { noteId, revision, batchId, tasks } = parsed.data;
    const note = await readAssistantNote(q, req.user.id, noteId, true);
    if (!note) throw fail(404, "Заметка не найдена.");
    const rows = tasks.map(({ row, ...fields }) => ({
      id: "note-task:" + createHash("sha256").update(JSON.stringify([req.user.id, noteId, batchId, row])).digest("hex"),
      fields,
    }));
    const { rows: existing } = await q("SELECT id FROM planning_tasks WHERE user_id=$1 AND id=ANY($2::text[])", [req.user.id, rows.map(({ id }) => id)]);
    const saved = new Set(existing.map(({ id }) => id));
    const missing = rows.filter(({ id }) => !saved.has(id));
    if (missing.length && note.revision !== revision) throw fail(409, "Заметка изменилась. Подготовьте задачи заново.");
    const column = board.columns.find(item => !item.complete);
    if (missing.length && !column) throw fail(409, "В основном To Do-листе нет списка для открытых задач.");
    const source = { kind: "note", id: noteId, title: note.title };
    for (const { id, fields } of missing) {
      await insertTask(q, req.user.id, board, column, {
        ...fields, expectedResult: "", actualResult: "", relatedItems: [source], contactIds: [],
      }, id);
    }
    return { saved: rows.length };
  }));
  app.post("/api/planning/tasks", requireAuth, mutate(async (req, q, board) => {
    const fields = planningTaskSchema.parse(req.body);
    const task = birthdayStorageFields(board.spaceId, subscriptionStorageFields(board.spaceId, fields), { create: true });
    const error = (board.spaceId === SUBSCRIPTION_CALENDAR_ID && subscriptionCalendarTaskError(task))
      || (board.spaceId === BIRTHDAY_CALENDAR_ID && birthdayCalendarTaskError(task)) || scheduleError(task) || recurrenceError(task);
    if (error) throw fail(400, error);
    await validateSubscriptionReminderZone(q, fields.subscriptionReminder);
    if (task.attendeeUserIds.length && !task.dueOn) throw fail(400, "Укажите дату встречи с участниками");
    await planningContacts(q, req.user.id, task.contactIds, { validate: true });
    await validatePlanningAttendees(q, req.user.id, task.attendeeUserIds);
    const column = ownedColumn(board, task.columnId || ([BIRTHDAY_CALENDAR_ID, SUBSCRIPTION_CALENDAR_ID].includes(board.spaceId) ? board.columns[0].id : task.status));
    const created = await insertTask(q, req.user.id, board, column, task);
    await replacePlanningAttendees(q, created.id, task.attendeeUserIds);
    return { task: (await withTaskPeople(q, req.user.id, [created], board.spaceId))[0] };
  }));
  app.patch("/api/planning/tasks/:id/move", requireAuth, mutate(async (req, q, board) => {
    const { columnId, beforeId } = moveSchema.extend({ columnId: taskFields.shape.columnId }).parse(req.body);
    const column = ownedColumn(board, columnId);
    const tasks = await readTasks(q, req.user.id, board);
    const task = tasks.find((item) => item.id === req.params.id && !item.archived);
    if (!task) throw fail(404, "Задача не найдена");
    if (subscriptionItem(task)) throw fail(409, "Измените напоминание через карточку подписки");
    if (purchaseCareItem(task)) throw fail(409, "Измените напоминание через карточку покупки");
    if (beforeId === task.id) return responseBoard(q, req.user.id, board);
    if (beforeId && !tasks.some((item) => item.id === beforeId && item.columnId === columnId && !item.archived)) throw fail(409, "Положение карточки изменилось. Обновите доску.");
    if (task.columnId !== columnId) await q("UPDATE planning_tasks SET column_id=$3,status=$4,completed=$5,updated_at=CURRENT_TIMESTAMP WHERE id=$1 AND user_id=$2", [task.id, req.user.id, columnId, columnStatus(column), column.complete]);
    board.order = movePlanningTask(tasks, task.id, columnId, beforeId).map((item) => item.id);
    await writeBoard(q, req.user.id, board);
    return responseBoard(q, req.user.id, board);
  }));
  app.patch("/api/planning/tasks/:id", requireAuth, mutate(async (req, q, board) => {
    const fieldsIn = planningPatchSchema.parse(req.body);
    const existing = await q(`SELECT ${taskColumns} FROM planning_tasks WHERE id=$1 AND user_id=$2 AND space_id=$3`, [req.params.id, req.user.id, board.spaceId]);
    if (!existing.rowCount) throw fail(404, "Задача не найдена");
    const patch = birthdayStorageFields(board.spaceId, subscriptionStorageFields(board.spaceId, fieldsIn, existing.rows[0].relatedItems));
    await validateSubscriptionReminderZone(q, fieldsIn.subscriptionReminder);
    existing.rows = await withPlanningAttendees(q, existing.rows);
    if (subscriptionItem(existing.rows[0])) throw fail(409, "Измените напоминание через карточку подписки");
    if (purchaseCareItem(existing.rows[0])) throw fail(409, "Измените напоминание через карточку покупки");
    const purchase = plannedPurchaseItem(existing.rows[0]);
    if (purchase) {
      if (patch.dueOn === "" || patch.recurrence) throw fail(400, "Для покупки нужна одна дата пересмотра");
      if (patch.relatedItems) {
        const otherItems = patch.relatedItems.filter(({ kind, id }) => kind !== purchase.kind || id !== purchase.id);
        if (otherItems.length >= 30) throw fail(400, "К задаче можно прикрепить до 30 объектов");
        patch.relatedItems = [purchase, ...otherItems];
      }
    }
    if (patch.occurrenceDate) {
      const task = existing.rows[0];
      if (!task.recurrence || !occursOn(task, patch.occurrenceDate)) throw fail(400, "На эту дату нет повторяющегося события");
      const dates = new Set(task.recurrenceCompletedDates);
      if (patch.completed) dates.add(patch.occurrenceDate); else dates.delete(patch.occurrenceDate);
      const result = await q(`UPDATE planning_tasks SET recurrence_completed_dates=$4,updated_at=CURRENT_TIMESTAMP
        WHERE id=$1 AND user_id=$2 AND space_id=$3 RETURNING ${taskColumns}`,
      [req.params.id, req.user.id, board.spaceId, JSON.stringify([...dates].sort())]);
      return { task: (await withTaskPeople(q, req.user.id, result.rows, board.spaceId))[0] };
    }
    const updated = { ...existing.rows[0], ...patch };
    const subscriptionError = board.spaceId === SUBSCRIPTION_CALENDAR_ID && subscriptionCalendarTaskError(updated);
    if (subscriptionError) throw fail(400, subscriptionError);
    const birthdayError = board.spaceId === BIRTHDAY_CALENDAR_ID && birthdayCalendarTaskError(updated);
    if (birthdayError) throw fail(400, birthdayError);
    if (["dueOn", "startTime", "durationMinutes", "recurrence"].some((key) => key in patch)) {
      const error = scheduleError(updated) || recurrenceError(updated);
      if (error) throw fail(400, error);
    }
    const attendeeUserIds = patch.attendeeUserIds ?? existing.rows[0].attendeeUserIds;
    const nextDueOn = "dueOn" in patch ? patch.dueOn : existing.rows[0].dueOn;
    if (attendeeUserIds.length && !nextDueOn) throw fail(400, "Укажите дату встречи с участниками");
    if (patch.columnId || patch.status) {
      const column = ownedColumn(board, patch.columnId || patch.status);
      patch.columnId = column.id;
      patch.status = columnStatus(column);
      if (patch.completed === undefined) patch.completed = column.complete;
    }
    if (patch.contactIds) await planningContacts(q, req.user.id, patch.contactIds, { validate: true });
    if (patch.attendeeUserIds) await validatePlanningAttendees(q, req.user.id, patch.attendeeUserIds);
    const fields = { contactIds: "contact_ids", location: "location", title: "title", description: "description", expectedResult: "expected_result", actualResult: "actual_result", status: "status", dueOn: "due_on", columnId: "column_id", completed: "completed", archived: "archived", startTime: "start_time", durationMinutes: "duration_minutes", recurrence: "recurrence", relatedItems: "related_items" };
    const entries = Object.entries(patch).filter(([key]) => key !== "attendeeUserIds");
    const result = entries.length ? await q(`UPDATE planning_tasks SET ${entries.map(([key], index) => `${fields[key]}=$${index + 3}`).join(",")}, updated_at=CURRENT_TIMESTAMP
      WHERE id=$1 AND user_id=$2 RETURNING ${taskColumns}`,
    [req.params.id, req.user.id, ...entries.map(([key, value]) => key === "recurrence" ? value && JSON.stringify(value) : ["relatedItems", "contactIds"].includes(key) ? JSON.stringify(value) : ["dueOn", "startTime"].includes(key) ? value || null : value)]) : existing;
    if (!result.rowCount) throw fail(404, "Задача не найдена");
    if (patch.attendeeUserIds) await replacePlanningAttendees(q, req.params.id, patch.attendeeUserIds);
    return { task: (await withTaskPeople(q, req.user.id, result.rows, board.spaceId))[0] };
  }));
  app.delete("/api/planning/tasks/:id", requireAuth, mutate(async (req, q, board) => {
    if (board.spaceId === "main" && /^(subscription-renewal|purchase-care):/.test(req.params.id)) {
      const task = await readDatedTask(q, req.user.id, req.params.id);
      if (subscriptionItem(task)) throw fail(409, "Остановите напоминания через карточку подписки");
      if (purchaseCareItem(task)) throw fail(409, "Удалите напоминание через карточку покупки");
    }
    const result = await q(`DELETE FROM planning_tasks WHERE id=$1 AND user_id=$2 AND space_id=$3
      RETURNING id, related_items AS "relatedItems",
        to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US') AS revision`, [req.params.id, req.user.id, board.spaceId]);
    if (!result.rowCount) throw fail(404, "Задача не найдена");
    if (board.spaceId === "main") await preserveLegacyPurchaseHistory(q, req.user.id, result.rows[0]);
    board.order = board.order.filter((id) => id !== req.params.id);
    await writeBoard(q, req.user.id, board);
    return { ok: true };
  }));
  app.post("/api/planning/columns", requireAuth, mutate(async (req, q, board) => {
    const fields = columnFields.extend({ complete: z.boolean().default(false), collapsed: z.boolean().default(false) }).parse(req.body);
    if (board.columns.length >= 50) throw fail(400, "На доске может быть до 50 списков");
    board.columns.push({ id: randomUUID(), ...fields });
    await writeBoard(q, req.user.id, board);
    return { columns: board.columns };
  }));
  app.patch("/api/planning/columns/:id/move", requireAuth, mutate(async (req, q, board) => {
    const { beforeId } = moveSchema.parse(req.body);
    const column = ownedColumn(board, req.params.id);
    if (beforeId) ownedColumn(board, beforeId);
    if (beforeId !== column.id) {
      board.columns = board.columns.filter((item) => item.id !== column.id);
      const index = beforeId ? board.columns.findIndex((item) => item.id === beforeId) : board.columns.length;
      board.columns.splice(index, 0, column);
      await writeBoard(q, req.user.id, board);
    }
    return { columns: board.columns };
  }));
  app.patch("/api/planning/columns/:id", requireAuth, mutate(async (req, q, board) => {
    const patch = columnFields.partial().strict().refine((value) => Object.keys(value).length > 0).parse(req.body);
    Object.assign(ownedColumn(board, req.params.id), patch);
    await writeBoard(q, req.user.id, board);
    return { columns: board.columns };
  }));
  app.delete("/api/planning/columns/:id", requireAuth, mutate(async (req, q, board) => {
    ownedColumn(board, req.params.id);
    if (board.columns.length === 1) throw fail(409, "Оставьте хотя бы один список");
    const occupied = await q("SELECT id FROM planning_tasks WHERE user_id=$1 AND COALESCE(column_id,status)=$2 AND space_id=$3 AND id NOT LIKE 'apple-device:%' LIMIT 1", [req.user.id, req.params.id, board.spaceId]);
    if (occupied.rowCount) throw fail(409, "Сначала переместите карточки из списка, включая архивные");
    board.columns = board.columns.filter((item) => item.id !== req.params.id);
    await writeBoard(q, req.user.id, board);
    return { columns: board.columns };
  }));
}
