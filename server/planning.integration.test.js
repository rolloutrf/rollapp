import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import express from "express";
import cookieParser from "cookie-parser";
import { z } from "zod";
import { contactMeetingNotes } from "./modules/planning/planning-contacts.js";
import { registerPlanningRoutes } from "./modules/planning/planning.js";
import { hashToken } from "./modules/auth/security.js";
import { localDateKey } from "../shared/modules/planning/planning.js";

test("planning persists both views and isolates owners on production PostgreSQL", { skip: process.env.ROLLAPP_TEST_PLANNING !== "1" }, async () => {
  const { productionRollsDatabase } = await import("../scripts/rolls-database.mjs");
  const db = await productionRollsDatabase();
  const client = await db.pool.connect();
  let pending = Promise.resolve();
  const query = (sql, params) => {
    const result = pending.then(() => client.query(sql, params));
    pending = result.catch(() => {});
    return result;
  };
  let server;
  let browser;
  try {
    await query("BEGIN");
    await query("SET LOCAL lock_timeout='5s'");
    await query("SET LOCAL statement_timeout='10s'");
    await query("SET LOCAL idle_in_transaction_session_timeout='60s'");
    const ownerId = randomUUID();
    const otherId = randomUUID();
    const tokens = [randomUUID(), randomUUID()];
    for (const [index, id] of [ownerId, otherId].entries()) {
      await query("INSERT INTO users (id,email,username,name,password_hash) VALUES ($1,$2,$3,$4,$5)", [id, `${id}@planning-test.invalid`, `planning-${id}`, "Planning test", "unusable"]);
      await query("UPDATE users SET enabled_spheres=ARRAY['identity','health','wishlist','education','career']::TEXT[] WHERE id=$1", [id]);
      await query("INSERT INTO sessions (token_hash,user_id,expires_at) VALUES ($1,$2,$3)", [hashToken(tokens[index]), id, new Date(Date.now() + 600_000)]);
    }
    const app = express();
    app.use(express.json(), cookieParser());
    const asyncRoute = (handler) => (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
    const requireAuth = asyncRoute(async (req, res, next) => {
      const result = await query("SELECT u.id,u.name,u.username FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=$1 AND s.expires_at>CURRENT_TIMESTAMP", [hashToken(req.cookies.rw_session || "")]);
      if (!result.rowCount) return res.status(401).json({ error: "Требуется вход" });
      req.user = result.rows[0];
      next();
    });
    app.get("/api/me", requireAuth, (req, res) => res.json({ user: req.user }));
    registerPlanningRoutes(app, { query, transaction: (callback) => callback({ query }), requireAuth, asyncRoute });
    app.use((error, _req, res, _next) => res.status(error instanceof z.ZodError ? 400 : 500).json({ error: "Проверьте введённые данные" }));
    server = await new Promise((resolve) => { const instance = app.listen(0, "127.0.0.1", () => resolve(instance)); });
    const origin = `http://127.0.0.1:${server.address().port}`;
    const request = async (method, suffix = "", body, token = tokens[0]) => {
      const response = await fetch(`${origin}/api/planning${(suffix.startsWith("/columns") || suffix.startsWith("/spaces")) ? suffix : `/tasks${suffix}`}`, { method, headers: { "Content-Type": "application/json", Cookie: `rw_session=${token}` }, ...(body ? { body: JSON.stringify(body) } : {}) });
      return { status: response.status, body: await response.json() };
    };
    assert.equal((await request("GET", "", undefined, "invalid")).status, 401);
    const result = await request("POST", "", { title: "Проверить планирование", description: "Проверить оба представления", expectedResult: "  План\n🎯  ", actualResult: "  Сделано\n✅  ", dueOn: localDateKey(new Date()) });
    assert.equal(result.status, 201);
    const id = result.body.task.id;
    assert.equal(result.body.task.expectedResult, "План\n🎯");
    assert.equal(result.body.task.actualResult, "Сделано\n✅");
    const outcomes = task => [task.expectedResult, task.actualResult];
    assert.deepEqual(outcomes((await request("GET")).body.tasks[0]), ["План\n🎯", "Сделано\n✅"]);
    const updatedOutcome = await request("PATCH", `/${id}`, { actualResult: "Факт\nобновлён" });
    assert.deepEqual(outcomes(updatedOutcome.body.task), ["План\n🎯", "Факт\nобновлён"]);
    assert.equal((await request("PATCH", `/${id}`, { expectedResult: "Чужой результат" }, tokens[1])).status, 404);
    for (const field of ["expectedResult", "actualResult"]) {
      assert.equal((await request("PATCH", `/${id}`, { [field]: "x".repeat(5001) })).status, 400);
    }
    const meeting = await request("POST", "", {
      title: "Общая встреча",
      description: "Обсудить план",
      location: "Переговорная 3",
      dueOn: localDateKey(new Date()),
      startTime: "14:00",
      durationMinutes: 45,
      attendeeUserIds: [otherId, otherId],
    });
    assert.equal(meeting.status, 201);
    assert.equal(meeting.body.task.location, "Переговорная 3");
    assert.deepEqual(meeting.body.task.attendeeUserIds, [otherId]);
    assert.equal(meeting.body.task.attendees[0].id, otherId);
    assert.equal((await request("POST", "", { title: "Без даты", attendeeUserIds: [otherId] })).status, 400);
    assert.equal((await request("POST", "", { title: "Сам себе", dueOn: localDateKey(new Date()), attendeeUserIds: [ownerId] })).status, 400);
    assert.deepEqual((await request("GET", "", undefined, tokens[1])).body.tasks, []);
    const invited = (await request("GET", "?view=calendar", undefined, tokens[1])).body.tasks.find((task) => task.id === meeting.body.task.id);
    assert.equal(invited.shared, true);
    assert.equal(invited.organizer.id, ownerId);
    assert.equal(invited.location, "Переговорная 3");
    assert.deepEqual(invited.contactIds, []);
    assert.deepEqual(invited.relatedItems, []);
    assert.equal(invited.expectedResult, "");
    assert.equal((await request("PATCH", `/${meeting.body.task.id}`, { location: "Чужая правка" }, tokens[1])).status, 404);
    await request("PATCH", `/${meeting.body.task.id}`, { location: "Онлайн", attendeeUserIds: [] });
    assert.equal((await request("GET", "?view=calendar", undefined, tokens[1])).body.tasks.some((task) => task.id === meeting.body.task.id), false);
    assert.equal((await request("DELETE", `/${meeting.body.task.id}`)).status, 200);
    const relatedItems = [{ kind: "wishlist", id: "wish-1", title: "Книга" }, { kind: "contact", id: "contact-1", title: "Анна" }];
    assert.deepEqual((await request("PATCH", `/${id}`, { relatedItems })).body.task.relatedItems, relatedItems);
    assert.deepEqual((await request("GET")).body.tasks[0].relatedItems, relatedItems);
    assert.equal((await request("PATCH", `/${id}`, { relatedItems: [relatedItems[0], relatedItems[0]] })).status, 400);
    const contactId = randomUUID();
    await query("INSERT INTO contact_overrides (user_id,contact_id,name) VALUES ($1,$2,$3)", [ownerId, contactId, "Generated participant"]);
    const linked = await request("PATCH", `/${id}`, { contactIds: [contactId, contactId] });
    assert.equal(linked.status, 200);
    assert.deepEqual(linked.body.task.contactIds, [contactId]);
    assert.equal(linked.body.task.contacts[0].name, "Generated participant");
    await query("UPDATE users SET enabled_spheres=ARRAY['wishlist']::TEXT[] WHERE id=$1", [ownerId]);
    assert.deepEqual((await request("GET")).body.tasks[0].contacts, []);
    assert.equal((await request("PATCH", `/${id}`, { contactIds: [contactId] })).status, 403);
    await query("UPDATE users SET enabled_spheres=ARRAY['wishlist','career']::TEXT[] WHERE id=$1", [ownerId]);
    assert.equal((await contactMeetingNotes(query, ownerId, contactId))[0].description, "Проверить оба представления");
    assert.deepEqual(await contactMeetingNotes(query, otherId, contactId), []);
    await request("PATCH", `/${id}`, { description: "Обновлённые договорённости" });
    assert.equal((await contactMeetingNotes(query, ownerId, contactId))[0].description, "Обновлённые договорённости");
    assert.equal((await request("PATCH", `/${id}`, { contactIds: ["nonexistent-contact"] })).status, 400);
    assert.deepEqual((await request("GET")).body.tasks[0].contactIds, [contactId]);
    await request("PATCH", `/${id}`, { contactIds: [] });
    assert.deepEqual(await contactMeetingNotes(query, ownerId, contactId), []);
    await request("PATCH", `/${id}`, { description: "Проверить оба представления" });
    const customContactId = randomUUID();
    await query("INSERT INTO contact_overrides (user_id,contact_id,name,notes) VALUES ($1,$2,$3,$4)", [ownerId, customContactId, "Свой контакт", "Личная заметка"]);
    const contactTask = await request("POST", "", { title: "Встреча с контактом", description: "Итоги встречи", contactIds: [customContactId] });
    assert.equal(contactTask.status, 201);
    assert.equal(contactTask.body.task.contacts[0].name, "Свой контакт");
    assert.equal((await request("POST", "", { title: "Чужой контакт", contactIds: [customContactId] }, tokens[1])).status, 400);
    await request("PATCH", `/${contactTask.body.task.id}`, { archived: true });
    assert.equal((await contactMeetingNotes(query, ownerId, customContactId))[0].description, "Итоги встречи");
    await request("DELETE", `/${contactTask.body.task.id}`);
    assert.deepEqual(await contactMeetingNotes(query, ownerId, customContactId), []);
    assert.equal((await query("SELECT notes FROM contact_overrides WHERE user_id=$1 AND contact_id=$2", [ownerId, customContactId])).rows[0].notes, "Личная заметка");
    await query("UPDATE contact_overrides SET deleted_at=CURRENT_TIMESTAMP WHERE user_id=$1 AND contact_id=$2", [ownerId, customContactId]);
    assert.equal((await request("PATCH", `/${id}`, { contactIds: [customContactId] })).status, 400);


    assert.equal((await request("PATCH", `/${id}`, { status: "doing" })).body.task.title, "Проверить планирование");
    assert.equal((await request("GET")).body.tasks[0].status, "doing");
    assert.deepEqual(outcomes((await request("GET")).body.tasks[0]), ["План\n🎯", "Факт\nобновлён"]);
    assert.deepEqual(outcomes((await request("PATCH", `/${id}`, { expectedResult: "", actualResult: "" })).body.task), ["", ""]);
    assert.equal((await request("GET")).body.tasks[0].description, "Проверить оба представления");
    assert.equal((await request("GET")).body.tasks[0].dueOn, localDateKey(new Date()));
    assert.equal((await request("PATCH", `/${id}`, { title: "Чужая задача" }, tokens[1])).status, 404);
    assert.equal((await request("DELETE", `/${id}`, undefined, tokens[1])).status, 404);
    assert.deepEqual((await request("GET", "", undefined, tokens[1])).body.tasks, []);
    assert.equal((await request("PATCH", `/${id}`, { dueOn: "2026-02-30" })).status, 400);
    assert.equal((await request("PATCH", `/${id}`, {})).status, 400);
    assert.equal((await request("PATCH", `/${id}`, { user_id: otherId })).status, 400);
    assert.equal((await request("PATCH", `/${id}`, { dueOn: "" })).body.task.dueOn, null);
    await request("PATCH", `/${id}`, { dueOn: localDateKey(new Date()) });

    assert.equal((await request("POST", "", { title: "Нет даты", startTime: "10:00" })).status, 400);
    assert.equal((await request("PATCH", `/${id}`, { startTime: "23:30", durationMinutes: 60 })).status, 400);
    assert.equal((await request("PATCH", `/${id}`, { startTime: "09:30", durationMinutes: 90 })).body.task.startTime, "09:30");
    assert.equal((await request("GET")).body.tasks.find((task) => task.id === id).durationMinutes, 90);
    assert.equal((await request("PATCH", `/${id}`, { dueOn: "" })).status, 400);
    assert.equal((await request("PATCH", `/${id}`, { startTime: "12:00" }, tokens[1])).status, 404);
    assert.equal((await request("PATCH", `/${id}`, { startTime: "" })).body.task.startTime, null);

    const custom = await request("POST", "/columns", { title: "На проверке" });
    assert.equal(custom.status, 201);
    const columnId = custom.body.columns.at(-1).id;
    assert.equal((await request("PATCH", `/columns/${columnId}`, { title: "Ревью" })).body.columns.at(-1).title, "Ревью");
    assert.equal((await request("PATCH", `/columns/${columnId}`, { title: "Чужой список" }, tokens[1])).status, 404);
    assert.equal((await request("DELETE", `/columns/${columnId}`, undefined, tokens[1])).status, 404);
    const second = (await request("POST", "", { title: "Вторая карточка", columnId })).body.task;
    assert.equal((await request("DELETE", `/columns/${columnId}`)).status, 409);
    assert.equal((await request("PATCH", `/${id}/move`, { columnId, beforeId: second.id })).status, 200);
    const ordered = (await request("GET")).body.tasks.filter((task) => task.columnId === columnId);
    assert.deepEqual(ordered.map((task) => task.id), [id, second.id]);
    await request("PATCH", `/${id}`, { completed: true });
    await request("PATCH", `/${id}/move`, { columnId, beforeId: null });
    assert.equal((await request("GET")).body.tasks.find((task) => task.id === id).completed, true);
    assert.equal((await request("PATCH", `/${id}/move`, { columnId, beforeId: second.id }, tokens[1])).status, 404);
    assert.equal((await request("PATCH", `/${id}/move`, { columnId, beforeId: "missing" })).status, 409);
    await request("PATCH", `/${id}`, { archived: true });
    assert.equal((await request("GET")).body.tasks.find((task) => task.id === id).archived, true);
    await request("PATCH", `/${id}`, { archived: false });
    await request("PATCH", `/${id}/move`, { columnId: "doing" });
    assert.equal((await request("GET")).body.tasks.find((task) => task.id === id).completed, false);
    await request("DELETE", `/${second.id}`);
    assert.equal((await request("DELETE", `/columns/${columnId}`)).status, 200);
    await request("PATCH", "/columns/done/move", { beforeId: "todo" });
    assert.equal((await request("GET")).body.columns[0].id, "done");
    await request("PATCH", "/columns/done/move", { beforeId: null });
    // Existing rows keep their status-derived list and completion without a data rewrite.
    const legacyId = randomUUID();
    await query("INSERT INTO planning_tasks (id,user_id,title,status) VALUES ($1,$2,$3,$4)", [legacyId, ownerId, "Старая карточка", "done"]);
    const legacy = (await request("GET")).body.tasks.find((task) => task.id === legacyId);
    assert.equal(legacy.columnId, "done");
    assert.equal(legacy.completed, true);
    assert.deepEqual(outcomes(legacy), ["", ""]);
    await request("DELETE", `/${legacyId}`);

    // Named variants isolate content, list configuration, and writes even within one owner.
    const boardSpace = (await request("POST", "/spaces", { kind: "kanban", title: "Рабочие проекты" })).body.space;
    const calendarSpace = (await request("POST", "/spaces", { kind: "calendar", title: "Личный календарь" })).body.space;
    assert.equal((await request("POST", "/spaces", { kind: "kanban", title: "   " })).status, 400);
    const namedBoards = (await request("GET", "/spaces?kind=kanban")).body.spaces;
    assert(namedBoards.some((space) => space.id === boardSpace.id));
    assert(!namedBoards.some((space) => space.id === calendarSpace.id));
    assert.equal((await request("GET", "/spaces?kind=kanban", undefined, tokens[1])).body.spaces.length, 1);
    const scoped = `?space=${boardSpace.id}`;
    assert.deepEqual((await request("GET", scoped)).body.tasks, []);
    const namedTask = (await request("POST", scoped, { title: "Только рабочая доска" })).body.task;
    assert.equal((await request("GET", scoped)).body.tasks[0].id, namedTask.id);
    assert(!(await request("GET")).body.tasks.some((task) => task.id === namedTask.id));
    assert.deepEqual((await request("GET", `?space=${calendarSpace.id}`)).body.tasks, []);
    assert.equal((await request("GET", scoped, undefined, tokens[1])).status, 404);
    assert.equal((await request("POST", scoped, { title: "Чужой вариант" }, tokens[1])).status, 404);
    assert.equal((await request("PATCH", `/${namedTask.id}`, { title: "Неверная доска" })).status, 404);
    assert.equal((await request("PATCH", `/${namedTask.id}/move`, { columnId: "doing" })).status, 404);
    assert.equal((await request("DELETE", `/${namedTask.id}`)).status, 404);
    await request("PATCH", `/columns/todo${scoped}`, { title: "Рабочие задачи" });
    assert.equal((await request("GET", scoped)).body.columns[0].title, "Рабочие задачи");
    assert.notEqual((await request("GET")).body.columns[0].title, "Рабочие задачи");
    assert.equal((await request("PATCH", `/${namedTask.id}${scoped}`, { title: "Сохранено" })).body.task.title, "Сохранено");
    assert.equal((await request("DELETE", `/${namedTask.id}${scoped}`)).status, 200);

    // The subscription calendar is a permanent synthetic space: it persists
    // account-owned tasks without requiring a planning_spaces row.
    const subscriptionScope = "?space=subscriptions&view=calendar";
    assert.deepEqual((await request("GET", subscriptionScope)).body.tasks, []);
    assert.equal((await request("POST", subscriptionScope, { title: "Музыка" })).status, 400);
    assert.equal((await request("POST", subscriptionScope, { title: "Музыка", dueOn: localDateKey(new Date()), location: "ftp://music.example" })).status, 400);
    const subscriptionPrice = { amountMinor: 49950, currency: "RUB" };
    const subscriptionReminder = { daysBefore: 3, timeZone: "Europe/Moscow" };
    assert.equal((await request("POST", "", { title: "Обычная задача", subscriptionPrice })).status, 400);
    const subscriptionResult = await request("POST", subscriptionScope, {
      title: "Музыка",
      description: "Семейный тариф",
      location: "https://music.example/account",
      dueOn: localDateKey(new Date()),
      recurrence: { frequency: "monthly", until: "" },
      columnId: "active",
      startTime: "",
      durationMinutes: 30,
      subscriptionPrice,
      subscriptionReminder,
    });
    assert.equal(subscriptionResult.status, 201);
    const subscription = subscriptionResult.body.task;
    assert.equal(subscription.columnId, "active");
    assert.equal(subscription.location, "https://music.example/account");
    assert.deepEqual(subscription.subscriptionPrice, subscriptionPrice);
    assert.deepEqual(subscription.subscriptionReminder, subscriptionReminder);
    assert.deepEqual(subscription.relatedItems, []);
    assert.deepEqual((await request("GET", subscriptionScope)).body.tasks[0].subscriptionPrice, subscriptionPrice);
    assert.deepEqual((await request("GET", subscriptionScope, undefined, tokens[1])).body.tasks, []);
    assert.equal((await request("PATCH", `/${subscription.id}${subscriptionScope}`, { subscriptionReminder }, tokens[1])).status, 404);
    assert.equal((await request("PATCH", `/${id}`, { subscriptionReminder })).status, 400);
    assert.equal((await request("PATCH", `/${subscription.id}${subscriptionScope}`, { subscriptionReminder: { daysBefore: 31, timeZone: "UTC" } })).status, 400);
    assert.equal((await request("PATCH", `/${subscription.id}${subscriptionScope}`, { subscriptionReminder: { daysBefore: 3, timeZone: "Not/AZone" } })).status, 400);
    assert.equal((await request("PATCH", `/${subscription.id}${subscriptionScope}`, { attendeeUserIds: [otherId] })).status, 400);
    assert.equal((await request("PATCH", `/${subscription.id}${subscriptionScope}`, { subscriptionPrice: { amountMinor: -1, currency: "RUB" } })).status, 400);
    assert.equal((await request("PATCH", `/${subscription.id}${subscriptionScope}`, { dueOn: "" })).status, 400);
    const updatedSubscription = (await request("PATCH", `/${subscription.id}${subscriptionScope}`, { location: "https://music.example/billing", relatedItems: [] })).body.task;
    assert.equal(updatedSubscription.location, "https://music.example/billing");
    assert.deepEqual(updatedSubscription.subscriptionPrice, subscriptionPrice);
    assert.deepEqual(updatedSubscription.subscriptionReminder, subscriptionReminder);
    const sameDay = { daysBefore: 0, timeZone: "Europe/Moscow" };
    assert.deepEqual((await request("PATCH", `/${subscription.id}${subscriptionScope}`, { subscriptionReminder: sameDay })).body.task.subscriptionReminder, sameDay);
    assert.equal((await request("PATCH", `/${subscription.id}${subscriptionScope}`, { subscriptionReminder: null })).body.task.subscriptionReminder, null);
    const euroPrice = { amountMinor: 799, currency: "EUR" };
    assert.deepEqual((await request("PATCH", `/${subscription.id}${subscriptionScope}`, { subscriptionPrice: euroPrice })).body.task.subscriptionPrice, euroPrice);
    assert.equal((await request("PATCH", `/${subscription.id}${subscriptionScope}`, { subscriptionPrice: null })).body.task.subscriptionPrice, null);
    assert.equal((await request("DELETE", `/${subscription.id}${subscriptionScope}`)).status, 200);

    // Birthdays are another permanent synthetic calendar. The server keeps
    // only a name, a date and one optional owner-scoped contact, and always
    // stores the event as an untimed yearly series.
    const birthdayScope = "?space=birthdays&view=calendar";
    assert.deepEqual((await request("GET", birthdayScope)).body.tasks, []);
    assert.equal((await request("POST", birthdayScope, { title: "Без даты" })).status, 400);
    assert.equal((await request("POST", birthdayScope, { title: "Несколько", dueOn: "1990-12-03", contactIds: [contactId, customContactId] })).status, 400);
    assert.equal((await request("POST", birthdayScope, { title: "Встреча", dueOn: "1990-12-03", attendeeUserIds: [otherId] })).status, 400);
    const birthdayResult = await request("POST", birthdayScope, {
      title: "Анна",
      dueOn: "1990-12-03",
      contactIds: [contactId],
      description: "Это поле не относится ко дню рождения",
      recurrence: null,
      startTime: "14:00",
      durationMinutes: 90,
    });
    assert.equal(birthdayResult.status, 201);
    const birthday = birthdayResult.body.task;
    assert.equal(birthday.title, "Анна");
    assert.equal(birthday.dueOn, "1990-12-03");
    assert.equal(birthday.columnId, "birthdays");
    assert.equal(birthday.startTime, null);
    assert.equal(birthday.durationMinutes, 30);
    assert.equal(birthday.description, "");
    assert.deepEqual(birthday.recurrence, { frequency: "yearly", until: "" });
    assert.deepEqual(birthday.contactIds, [contactId]);
    assert.equal(birthday.contacts[0].name, "Generated participant");
    assert.deepEqual((await request("GET", birthdayScope, undefined, tokens[1])).body.tasks, []);
    assert.equal((await request("PATCH", `/${birthday.id}${birthdayScope}`, { title: "Чужая правка" }, tokens[1])).status, 404);
    assert.equal((await request("PATCH", `/${birthday.id}${birthdayScope}`, { description: "Лишнее поле" })).status, 400);
    const renamedBirthday = (await request("PATCH", `/${birthday.id}${birthdayScope}`, { title: "Анна П.", contactIds: [] })).body.task;
    assert.equal(renamedBirthday.title, "Анна П.");
    assert.deepEqual(renamedBirthday.contactIds, []);
    assert.deepEqual(renamedBirthday.recurrence, { frequency: "yearly", until: "" });
    assert.equal((await request("DELETE", `/${birthday.id}${birthdayScope}`)).status, 200);

    // To Do lists use the same persisted space boundary as boards and calendars.
    const todoResult = await request("POST", "/spaces", { kind: "todo", title: "Личный To Do-лист" });
    assert.equal(todoResult.status, 201);
    const todoSpace = todoResult.body.space;
    const todoScope = `?space=${todoSpace.id}`;
    const todoSpaces = (await request("GET", "/spaces?kind=todo")).body.spaces;
    assert.equal(todoSpaces[0].title, "Основной To Do-лист");
    assert(todoSpaces.some((space) => space.id === todoSpace.id && space.kind === "todo"));
    assert(!todoSpaces.some((space) => [boardSpace.id, calendarSpace.id].includes(space.id)));
    assert.equal((await request("GET", "/spaces?kind=todo", undefined, tokens[1])).body.spaces.length, 1);
    const todoTaskResult = await request("POST", todoScope, { title: "Задача отдельного To Do-листа", expectedResult: "Отдельный план", actualResult: "Отдельный факт", dueOn: localDateKey(new Date()) });
    assert.equal(todoTaskResult.status, 201);
    const todoTask = todoTaskResult.body.task;
    assert.equal((await request("GET", todoScope)).body.tasks[0].id, todoTask.id);
    assert(!(await request("GET")).body.tasks.some((task) => task.id === todoTask.id));
    assert.deepEqual((await request("GET", scoped)).body.tasks, []);
    assert.equal((await request("GET", todoScope, undefined, tokens[1])).status, 404);
    assert.equal((await request("PATCH", `/${todoTask.id}${todoScope}`, { completed: true })).body.task.completed, true);
    assert.deepEqual(outcomes((await request("GET", todoScope)).body.tasks[0]), ["Отдельный план", "Отдельный факт"]);
    assert.equal((await request("DELETE", `/${todoTask.id}${todoScope}`)).status, 200);

    if (process.env.PLANNING_RECURRENCE_UI === "1") {
      const { runRecurrenceChecks } = await import("../scripts/planning-recurrence-checks.mjs");
      await runRecurrenceChecks({ origin, token: tokens[0] });
    }
    if (process.env.PLANNING_TEST_UI === "1") {
      const { runPlanningVisualChecks } = await import("../scripts/planning-visual-checks.mjs");
      browser = await runPlanningVisualChecks({ origin, token: tokens[0] });
    }
    if (process.env.PLANNING_TEST_RESPONSIVE === "1") {
      await query(`INSERT INTO planning_tasks (id,user_id,title,description,status,due_on,column_id,completed,archived,start_time)
        SELECT $1 || n, $2, 'Задача ' || n || ' с длинным названием для проверки адаптива', repeat('Подробное описание задачи. ', 8),
          'todo', '2026-10-15'::date, CASE WHEN n > 30 THEN 'doing' ELSE 'todo' END, false, n > 45,
          CASE WHEN n BETWEEN 16 AND 30 THEN ('08:00'::time + ((n - 16) * interval '30 minutes')) ELSE NULL END
        FROM generate_series(1,50) n`, [randomUUID(), ownerId]);
      const { runPlanningResponsiveChecks } = await import("../scripts/planning-responsive-checks.mjs");
      await runPlanningResponsiveChecks({ origin, token: tokens[0] });
    }
    assert.equal((await request("DELETE", `/${id}`)).status, 200);
    assert.equal((await request("PATCH", `/${id}`, { status: "done" })).status, 404);
  } finally {
    await browser?.close();
    if (server) { server.closeAllConnections(); await new Promise((resolve) => server.close(resolve)); }
    await query("ROLLBACK");
    client.release();
    await db.pool.end();
  }
});
