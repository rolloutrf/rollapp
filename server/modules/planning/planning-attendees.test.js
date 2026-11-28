import assert from "node:assert/strict";
import { test } from "node:test";
import { replacePlanningAttendees, validatePlanningAttendees, withPlanningAttendees } from "./planning-attendees.js";

test("calendar attendees are validated as existing users and keep the requested order", async () => {
  const people = await validatePlanningAttendees(async (sql, params) => {
    assert.match(sql, /WHERE id=ANY\(\$1::text\[\]\) FOR KEY SHARE/);
    assert.deepEqual(params, [["second", "first"]]);
    return { rows: [
      { id: "first", name: "Первая", username: "first" },
      { id: "second", name: "Вторая", username: "second" },
    ] };
  }, "owner", ["second", "first"]);
  assert.deepEqual(people.map(({ id }) => id), ["second", "first"]);
  await assert.rejects(validatePlanningAttendees(() => ({ rows: [] }), "owner", ["owner"]), { planningStatus: 400 });
});

test("calendar attendee replacement deletes stale rows before inserting the current set", async () => {
  const calls = [];
  await replacePlanningAttendees(async (sql, params) => { calls.push([sql, params]); return { rows: [] }; }, "task", ["one", "two"]);
  assert.match(calls[0][0], /^DELETE FROM planning_task_attendees/);
  assert.match(calls[1][0], /^INSERT INTO planning_task_attendees/);
  assert.deepEqual(calls[1][1], ["task", ["one", "two"]]);
});

test("calendar tasks expose participant summaries without storing user profiles in the task", async () => {
  const tasks = await withPlanningAttendees(async (_sql, params) => {
    assert.deepEqual(params, [["meeting", "solo"]]);
    return { rows: [{ taskId: "meeting", id: "guest", name: "Гость", username: "guest", avatarUrl: "" }] };
  }, [{ id: "meeting" }, { id: "solo" }]);
  assert.deepEqual(tasks[0].attendeeUserIds, ["guest"]);
  assert.equal(tasks[0].attendees[0].name, "Гость");
  assert.deepEqual(tasks[1].attendees, []);
});

