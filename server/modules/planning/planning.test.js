import assert from "node:assert/strict";
import { test } from "node:test";
import { calendarDays, isPlanningDate, localDateKey } from "../../../shared/modules/planning/planning.js";
import { BIRTHDAY_CALENDAR_COLUMNS, BIRTHDAY_CALENDAR_ID, BIRTHDAY_RECURRENCE, birthdayCalendarTaskError } from "../../../shared/modules/calendar/birthday-calendar.js";
import { SUBSCRIPTION_CALENDAR_COLUMNS, SUBSCRIPTION_CALENDAR_ID, subscriptionCalendarTaskError } from "../../../shared/modules/calendar/subscription-calendar.js";
import { birthdayStorageFields, planningTaskSchema, planningPatchSchema, readBoard } from "./planning.js";

test("calendar starts on Monday and covers month boundaries without UTC date shifts", () => {
  const days = calendarDays(new Date(2026, 2, 1, 12));
  assert.equal(days.length, 42);
  assert.equal(days[0].getDay(), 1);
  assert.equal(localDateKey(days[0]), "2026-02-23");
  assert.equal(localDateKey(days[41]), "2026-04-05");
  assert.equal(days.filter((date) => date.getMonth() === 2).length, 31);
});

test("planning dates validate leap days and reject normalized invalid dates", () => {
  assert.equal(isPlanningDate("2024-02-29"), true);
  for (const value of ["2026-02-29", "2026-04-31", "2026-13-01", "2026-00-01", "invalid"]) assert.equal(isPlanningDate(value), false);
});

test("task input validates titles, status, description limits and optional date", () => {
  assert.deepEqual(planningTaskSchema.parse({ title: "  План  " }), { title: "План", description: "", expectedResult: "", actualResult: "", status: "todo", dueOn: "", relatedItems: [], contactIds: [], attendeeUserIds: [], location: "" });
  for (const value of [{ title: " " }, { title: "x", status: "unknown" }, { title: "x", dueOn: "2026-02-30" }, { title: "x", description: "x".repeat(5001) }]) assert.equal(planningTaskSchema.safeParse(value).success, false);
});

test("calendar events accept a bounded location and unique account attendees", () => {
  const event = planningTaskSchema.parse({ title: "Встреча", location: "  Невский проспект, 1  ", attendeeUserIds: ["guest", "guest"] });
  assert.equal(event.location, "Невский проспект, 1");
  assert.deepEqual(event.attendeeUserIds, ["guest"]);
  assert.deepEqual(planningPatchSchema.parse({ location: "Переговорная" }), { location: "Переговорная" });
  assert.deepEqual(planningPatchSchema.parse({ attendeeUserIds: [] }), { attendeeUserIds: [] });
  assert.equal(planningTaskSchema.safeParse({ title: "Встреча", location: "x".repeat(501) }).success, false);
});

test("the subscription calendar keeps a focused synthetic space and validates service links", async () => {
  assert.equal(SUBSCRIPTION_CALENDAR_ID, "subscriptions");
  assert.deepEqual(SUBSCRIPTION_CALENDAR_COLUMNS, [{ id: "active", title: "Активна", complete: false, collapsed: false }]);
  assert.equal(subscriptionCalendarTaskError({ dueOn: "", location: "" }), "Укажите дату следующего списания");
  assert.equal(subscriptionCalendarTaskError({ dueOn: "2026-12-01", location: "" }), "");
  assert.equal(subscriptionCalendarTaskError({ dueOn: "2026-12-01", location: "https://example.com/account" }), "");
  assert.equal(subscriptionCalendarTaskError({ dueOn: "2026-12-01", location: "example.com" }), "Укажите полную ссылку на сервис");
  assert.equal(subscriptionCalendarTaskError({ dueOn: "2026-12-01", location: "javascript:alert(1)" }), "Ссылка на сервис должна начинаться с http:// или https://");
  let queried = false;
  const board = await readBoard(() => { queried = true; }, "owner", SUBSCRIPTION_CALENDAR_ID);
  assert.deepEqual(board, { spaceId: SUBSCRIPTION_CALENDAR_ID, columns: SUBSCRIPTION_CALENDAR_COLUMNS, order: [] });
  assert.equal(queried, false, "Synthetic subscription space must not depend on a planning_spaces row");
});

test("the birthday calendar is synthetic, yearly and accepts one optional contact", async () => {
  assert.equal(BIRTHDAY_CALENDAR_ID, "birthdays");
  assert.deepEqual(BIRTHDAY_CALENDAR_COLUMNS, [{ id: "birthdays", title: "Дни рождения", complete: false, collapsed: false }]);
  assert.deepEqual(BIRTHDAY_RECURRENCE, { frequency: "yearly", until: "" });
  assert.equal(birthdayCalendarTaskError({ dueOn: "", recurrence: BIRTHDAY_RECURRENCE, contactIds: [] }), "Укажите дату рождения");
  assert.equal(birthdayCalendarTaskError({ dueOn: "1990-12-03", recurrence: BIRTHDAY_RECURRENCE, contactIds: [] }), "");
  assert.equal(birthdayCalendarTaskError({ dueOn: "1990-12-03", recurrence: BIRTHDAY_RECURRENCE, contactIds: ["anna"] }), "");
  assert.equal(birthdayCalendarTaskError({ dueOn: "1990-12-03", recurrence: BIRTHDAY_RECURRENCE, contactIds: ["anna", "boris"] }), "Для дня рождения можно выбрать только одного человека");
  assert.equal(birthdayCalendarTaskError({ dueOn: "1990-12-03", recurrence: null, contactIds: [] }), "День рождения должен повторяться каждый год");
  let queried = false;
  const board = await readBoard(() => { queried = true; }, "owner", BIRTHDAY_CALENDAR_ID);
  assert.deepEqual(board, { spaceId: BIRTHDAY_CALENDAR_ID, columns: BIRTHDAY_CALENDAR_COLUMNS, order: [] });
  assert.equal(queried, false, "Synthetic birthday space must not depend on a planning_spaces row");
  const stored = birthdayStorageFields(BIRTHDAY_CALENDAR_ID, planningTaskSchema.parse({
    title: "Анна", dueOn: "1990-12-03", contactIds: ["anna"], description: "Не сохранять",
  }), { create: true });
  assert.deepEqual({ title: stored.title, dueOn: stored.dueOn, contactIds: stored.contactIds, recurrence: stored.recurrence }, {
    title: "Анна", dueOn: "1990-12-03", contactIds: ["anna"], recurrence: BIRTHDAY_RECURRENCE,
  });
  assert.equal(stored.description, "");
  assert.equal(stored.startTime, "");
  assert.equal(stored.durationMinutes, 30);
  assert.throws(() => birthdayStorageFields(BIRTHDAY_CALENDAR_ID, { title: "Анна", description: "Лишнее" }), (cause) => cause.planningStatus === 400);
  assert.throws(() => birthdayStorageFields(BIRTHDAY_CALENDAR_ID, { contactIds: ["anna", "boris"] }), (cause) => cause.planningStatus === 400);
});

test("task outcomes are independent optional text fields with bounded create and patch values", () => {
  const outcomes = { expectedResult: "  План\n🎯  ", actualResult: "  Сделано\n✅  " };
  const parsed = planningTaskSchema.parse({ title: "Задача", ...outcomes });
  assert.equal(parsed.expectedResult, "План\n🎯");
  assert.equal(parsed.actualResult, "Сделано\n✅");
  assert.deepEqual(planningPatchSchema.parse({ actualResult: "  " }), { actualResult: "" });
  assert.deepEqual(planningPatchSchema.parse({ completed: true }), { completed: true });
  for (const field of ["expectedResult", "actualResult"]) {
    for (const value of [null, 1, "x".repeat(5001)]) {
      assert.equal(planningTaskSchema.safeParse({ title: "x", [field]: value }).success, false);
      assert.equal(planningPatchSchema.safeParse({ [field]: value }).success, false);
    }
    assert.equal(planningPatchSchema.parse({ [field]: "x".repeat(5000) })[field].length, 5000);
  }
});

test("task links accept distinct typed objects and reject duplicates", () => {
  const relatedItems = [{ kind: "wishlist", id: "wish-1", title: "Книга" }, { kind: "contact", id: "contact-1", title: "Анна" }];
  assert.deepEqual(planningTaskSchema.parse({ title: "План", relatedItems }).relatedItems, relatedItems);
  assert.equal(planningPatchSchema.safeParse({ relatedItems: [relatedItems[0], relatedItems[0]] }).success, false);
  assert.equal(planningPatchSchema.safeParse({ relatedItems: [{ kind: "unknown", id: "1", title: "Тест" }] }).success, false);
});

test("moving a task does not reset its description or date", () => {
  assert.deepEqual(planningPatchSchema.parse({ status: "doing" }), { status: "doing" });
  assert.deepEqual(planningPatchSchema.parse({ dueOn: "" }), { dueOn: "" });
  assert.equal(planningPatchSchema.safeParse({}).success, false);
});

test("board moves preserve unmentioned cards and support insertion within the same list", async () => {
  const { movePlanningTask, orderPlanningTasks, planningMarkdown, defaultPlanningColumns } = await import("../../../shared/modules/planning/planning.js");
  const tasks = [
    { id: "a", title: "First", columnId: "todo" },
    { id: "b", title: "Second", columnId: "todo", completed: true, dueOn: "2026-10-07" },
    { id: "c", title: "Third", columnId: "doing", description: "- [ ] Step one\n- [x] Step two", expectedResult: "План\n🎯", actualResult: "Факт\n✅" },
  ];
  assert.deepEqual(movePlanningTask(tasks, "b", "todo", "a").map((task) => task.id), ["b", "a", "c"]);
  assert.deepEqual(movePlanningTask(tasks, "a", "doing", null).map((task) => task.id), ["b", "c", "a"]);
  assert.deepEqual(orderPlanningTasks(tasks, ["c"]).map((task) => task.id), ["c", "a", "b"]);
  const markdown = planningMarkdown(defaultPlanningColumns(), tasks);
  assert.match(markdown, /kanban-plugin: board/);
  assert.match(markdown, /\[x\] Second @\{2026-10-07\}/);
  assert.match(markdown, /Step one<br>- \[x\] Step two/);
  assert.match(markdown, /Ожидаемый результат: План<br>🎯<br>Факт: Факт<br>✅/);
  assert.deepEqual(movePlanningTask(tasks, "c", "done").find(task => task.id === "c"), { ...tasks[2], columnId: "done" });
});

test("calendar navigation clamps month ends and keeps Monday weeks across year boundaries", async () => {
  const { calendarWeek, shiftCalendarDate } = await import("../../../shared/modules/calendar/planning-calendar.js");
  assert.equal(shiftCalendarDate("2024-01-31", "month", 1), "2024-02-29");
  assert.equal(shiftCalendarDate("2026-03-31", "month", -1), "2026-02-28");
  assert.equal(shiftCalendarDate("2026-12-31", "day", 1), "2027-01-01");
  assert.deepEqual(calendarWeek("2027-01-01"), ["2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02", "2027-01-03"]);
});

test("scheduling validates clock times and end of day", async () => {
  const { scheduleError, taskTimeLabel } = await import("../../../shared/modules/calendar/planning-calendar.js");
  for (const startTime of ["24:00", "9:00", "09:60"]) assert.equal(planningPatchSchema.safeParse({ startTime }).success, false);
  assert.equal(planningPatchSchema.safeParse({ durationMinutes: 0 }).success, false);
  assert.notEqual(scheduleError({ startTime: "09:00" }), "");
  assert.notEqual(scheduleError({ dueOn: "2026-10-07", startTime: "23:30", durationMinutes: 60 }), "");
  assert.equal(scheduleError({ dueOn: "2026-10-07", startTime: "23:30", durationMinutes: 30 }), "");
  assert.equal(taskTimeLabel({ startTime: "23:30", durationMinutes: 30 }), "23:30–24:00");
});

test("overlapping appointments share lanes, adjacent appointments reuse full width", async () => {
  const { layoutCalendarEvents } = await import("../../../shared/modules/calendar/planning-calendar.js");
  const tasks = [{ id: "a", startTime: "09:00", durationMinutes: 60 }, { id: "b", startTime: "09:30", durationMinutes: 60 }, { id: "c", startTime: "10:00", durationMinutes: 30 }, { id: "d", startTime: "10:30", durationMinutes: 60 }, { id: "all-day" }];
  assert.deepEqual(layoutCalendarEvents(tasks).map(({ task, lane, lanes }) => [task.id, lane, lanes]), [["a", 0, 2], ["b", 1, 2], ["c", 0, 2], ["d", 0, 1]]);
});

test("year navigation keeps leap-day selection within the destination year", async () => {
  const { shiftCalendarDate } = await import("../../../shared/modules/calendar/planning-calendar.js");
  assert.equal(shiftCalendarDate("2024-02-29", "year", 1), "2025-02-28");
  assert.equal(shiftCalendarDate("2024-02-29", "year", -4), "2020-02-29");
});

test("calendar gestures snap both directions and preserve valid day boundaries", async () => {
  const { calendarRange, calendarMove, calendarResize } = await import("../../../shared/modules/calendar/planning-calendar.js");
  assert.deepEqual(calendarRange(600, 540), { startTime: "09:00", durationMinutes: 60 });
  assert.deepEqual(calendarRange(-10, 8), { startTime: "00:00", durationMinutes: 15 });
  assert.deepEqual(calendarRange(1435, 1500), { startTime: "23:45", durationMinutes: 15 });
  const task = { startTime: "09:00", durationMinutes: 90 };
  assert.deepEqual(calendarMove(task, "2026-10-15", 1430), { dueOn: "2026-10-15", startTime: "22:30", durationMinutes: 90 });
  assert.deepEqual(calendarMove(task, "2026-10-15", null), { dueOn: "2026-10-15", startTime: "" });
  assert.deepEqual(calendarResize(task, 500), { durationMinutes: 15 });
  assert.deepEqual(calendarResize(task, 1500), { durationMinutes: 900 });
});

test("calendar pointer deltas preserve authored minutes and duration at every grab point", async () => {
  const { calendarMoveBy, calendarResizeBy } = await import("../../../shared/modules/calendar/planning-calendar.js");
  const task = { startTime: "09:07", durationMinutes: 137 };
  assert.deepEqual(calendarMoveBy(task, "2026-10-16", 0), { dueOn: "2026-10-16", startTime: "09:07", durationMinutes: 137 });
  assert.deepEqual(calendarMoveBy(task, "2026-10-17", 15), { dueOn: "2026-10-17", startTime: "09:22", durationMinutes: 137 });
  assert.deepEqual(calendarMoveBy(task, "2026-10-17", -15), { dueOn: "2026-10-17", startTime: "08:52", durationMinutes: 137 });
  assert.deepEqual(calendarResizeBy(task, 0), { durationMinutes: 137 });
  assert.deepEqual(calendarResizeBy(task, 15), { durationMinutes: 152 });
  assert.deepEqual(calendarMoveBy(task, "2026-10-17", 2000), { dueOn: "2026-10-17", startTime: "21:43", durationMinutes: 137 });
  assert.deepEqual(calendarResizeBy(task, 2000), { durationMinutes: 893 });
  assert.deepEqual(calendarResizeBy(task, -2000), { durationMinutes: 15 });
  assert.deepEqual(task, { startTime: "09:07", durationMinutes: 137 });
});

test("dated tasks without a time use a half-hour display slot and can be resized", async () => {
  const { calendarTaskSchedule, layoutCalendarEvents, calendarResize, taskTimeLabel } = await import("../../../shared/modules/calendar/planning-calendar.js");
  const original = { id: "untimed", dueOn: "2026-10-16", startTime: "", durationMinutes: 60 };
  const timed = calendarTaskSchedule(original);
  const [event] = layoutCalendarEvents([timed]);
  assert.equal(event.start, 600);
  assert.equal(event.end, 630);
  assert.equal(taskTimeLabel(timed), "10:00–10:30");
  assert.deepEqual(calendarResize(timed, 720), { durationMinutes: 120 });
  assert.equal(original.startTime, "");
  assert.equal(original.durationMinutes, 60);
});


test("untimed calendar tasks fill free half-hour slots per day without changing stored schedules", async () => {
  const { calendarTaskSchedules } = await import("../../../shared/modules/calendar/planning-calendar.js");
  const day = "2026-10-17";
  const original = [
    { id: "a", dueOn: day, startTime: "", durationMinutes: 60 },
    { id: "fixed", dueOn: day, startTime: "10:15", durationMinutes: 45 },
    { id: "b", dueOn: day },
    { id: "other", dueOn: "2026-10-18" },
    { id: "undated" },
  ];
  const result = calendarTaskSchedules(original);
  assert.deepEqual(result.map(t => t.startTime), ["11:00", "10:15", "11:30", "10:00", undefined]);
  assert.equal(result[0].durationMinutes, 30);
  assert.equal(result[2].durationMinutes, 30);
  assert.equal(result[1], original[1]);
  assert.equal(original[0].startTime, "");
  assert.equal(original[0].durationMinutes, 60);
  const full = calendarTaskSchedules([{ id: "busy", dueOn: day, startTime: "00:00", durationMinutes: 1440 }, original[0]]);
  assert.equal(full[1], original[0]);
  const many = calendarTaskSchedules(Array.from({ length: 29 }, (_, i) => ({ id: String(i), dueOn: day })));
  assert.equal(many[27].startTime, "23:30");
  assert.equal(many[28].startTime, undefined);
});

test("new To Do tasks take consecutive free slots after 10:00", async () => {
  const { nextCalendarTaskStart } = await import("../../../shared/modules/calendar/planning-calendar.js");
  const date = "2026-10-17";
  const tasks = [
    { dueOn: date, startTime: "09:00", durationMinutes: 60 },
    { dueOn: date, startTime: "11:00", durationMinutes: 30 },
    { dueOn: "2026-10-18", startTime: "10:00", durationMinutes: 60 },
  ];
  assert.equal(nextCalendarTaskStart(tasks, date), "10:00");
  tasks.push({ dueOn: date, startTime: "10:00", durationMinutes: 60 });
  assert.equal(nextCalendarTaskStart(tasks, date), "11:30");
  tasks.push({ dueOn: date, startTime: "11:30", durationMinutes: 30 });
  assert.equal(nextCalendarTaskStart(tasks, date), "12:00");
  assert.equal(nextCalendarTaskStart(tasks, "2026-10-18"), "11:00");
  assert.equal(nextCalendarTaskStart([{ dueOn: date, startTime: "09:00", durationMinutes: 30 }], date), "10:00");
  assert.equal(nextCalendarTaskStart([{ dueOn: date, startTime: "09:00", durationMinutes: 900 }], date), null);
  assert.equal(nextCalendarTaskStart([{ dueOn: date, startTime: "00:00", durationMinutes: 1440 }], date), null);
  assert.equal(nextCalendarTaskStart([{ dueOn: date }, { dueOn: date }], date), "11:00", "New tasks must reserve the existing untimed display slots");
  assert.equal(nextCalendarTaskStart([], date), "10:00");
});


test("quarter-hour appointments retain their duration and do not create false overlaps", async () => {
  const { layoutCalendarEvents } = await import("../../../shared/modules/calendar/planning-calendar.js");
  const result = layoutCalendarEvents([
    { id: "first", startTime: "09:00", durationMinutes: 15 },
    { id: "second", startTime: "09:15", durationMinutes: 15 },
  ]);
  assert.deepEqual(result.map(({ start, end, lanes }) => [start, end, lanes]), [[540, 555, 1], [555, 570, 1]]);
});
