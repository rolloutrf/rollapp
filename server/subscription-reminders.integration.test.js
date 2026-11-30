import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { SUBSCRIPTION_REMINDER_KIND } from "../shared/modules/calendar/subscription-calendar.js";
import { occursOn } from "../shared/modules/planning/planning-recurrence.js";
import { flushNotificationsQuery, flushPreviewSubscriptionNotifications } from "./modules/notifications/notifications.js";
import { createPreviewSubscriptionWorker } from "./modules/notifications/preview-subscription-worker.js";
import { previewSubscriptionReminder } from "./modules/calendar/subscription-reminders.js";

test("subscription reminders follow recurrence, local time and one inbox notice per charge", {
  skip: process.env.ROLLAPP_TEST_PLANNING !== "1",
}, async t => {
  const localSettings = await mkdtemp(join(tmpdir(), "rollapp-subscription-delivery-"));
  t.after(() => rm(localSettings, { recursive: true, force: true }));
  const { productionRollsDatabase } = await import("../scripts/rolls-database.mjs");
  const db = await productionRollsDatabase();
  const client = await db.pool.connect();
  const owners = [randomUUID(), randomUUID()];
  const [owner, other] = owners;
  const charge = "2028-02-29";
  const reminder = { daysBefore: 3, timeZone: "Europe/Moscow" };
  const reminders = (settings) => settings ? [{ kind: SUBSCRIPTION_REMINDER_KIND, reminder: settings }] : [];
  const entries = [
    { title: "One time", dueOn: charge },
    { title: "Daily", dueOn: "2028-02-25", recurrence: { frequency: "daily" } },
    { title: "Weekdays", dueOn: "2028-02-25", recurrence: { frequency: "weekdays" } },
    { title: "Weekly", dueOn: "2028-02-22", recurrence: { frequency: "weekly" } },
    { title: "Monthly", dueOn: "2027-12-29", recurrence: { frequency: "monthly" } },
    { title: "Yearly", dueOn: "2024-02-29", recurrence: { frequency: "yearly" } },
    { title: "Short month", dueOn: "2028-01-31", recurrence: { frequency: "monthly" } },
    { title: "Ended", dueOn: "2028-02-25", recurrence: { frequency: "daily", until: "2028-02-28" } },
    { title: "Disabled", dueOn: charge, settings: null },
    { title: "Archived", dueOn: charge, archived: true },
    { title: "Another space", dueOn: charge, space: "main" },
    { title: "Changed after scheduled time", dueOn: charge, updatedAt: "2028-02-26T06:01:00Z" },
    { title: "Completed charge", dueOn: charge, recurrence: { frequency: "monthly" }, completedDates: [charge] },
    { title: "Already complete", dueOn: charge, completed: true },
    { title: "Tokyo", dueOn: charge, settings: { daysBefore: 0, timeZone: "Asia/Tokyo" }, owner: other },
  ].map((entry) => ({ id: randomUUID(), ...entry }));
  // Exercise the actual worker insert with a fixed clock and only the two
  // rollback accounts as delivery targets.
  const flush = flushNotificationsQuery.replaceAll("statement_timestamp()", "$1::timestamptz")
    .replace("FROM due ORDER BY", "FROM due WHERE user_id=ANY($2::text[]) ORDER BY");
  const run = (clock) => client.query(flush, [clock, owners]);
  const inbox = (id) => client.query(
    `SELECT title, action_path, to_char(local_day,'YYYY-MM-DD') AS day, to_char(local_time,'HH24:MI') AS time
      FROM user_notifications WHERE user_id=$1 ORDER BY title`, [id],
  ).then(({ rows }) => rows);
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL statement_timeout='15s'");
    for (const id of owners) await client.query(
      `INSERT INTO users (id,email,username,name,password_hash) VALUES ($1,$2,$3,'Reminder test','unusable')`,
      [id, `${id}@reminder-test.invalid`, `reminder-${id.slice(0, 16)}`],
    );
    for (const task of entries) await client.query(
      `INSERT INTO planning_tasks (id,user_id,title,due_on,recurrence,space_id,related_items,archived,completed,recurrence_completed_dates,updated_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [task.id, task.owner || owner, task.title, task.dueOn, task.recurrence ? JSON.stringify(task.recurrence) : null,
        task.space || "subscriptions", JSON.stringify(reminders(task.settings === undefined ? reminder : task.settings)),
        task.archived || false, task.completed || false, JSON.stringify(task.completedDates || []),
        task.updatedAt || "2028-02-01T00:00:00Z"],
    );
    const expected = entries.filter((task) => !task.owner && task.settings !== null && !task.archived && !task.space
      && !task.updatedAt && !task.completedDates && !task.completed && occursOn(task, charge));
    assert.equal((await run("2028-02-26T05:59:00Z")).rowCount, 0);
    const testClock = "2028-02-25T12:00:00Z";
    const testDelivery = previewSubscriptionReminder.replaceAll("statement_timestamp()", "$3::timestamptz");
    const once = entries.find(({ title }) => title === "One time");
    assert.equal((await client.query(testDelivery, [other, once.id, testClock])).rowCount, 0);
    assert.equal((await client.query(testDelivery, [owner, once.id, testClock])).rowCount, 1);
    assert.equal((await client.query(testDelivery, [owner, once.id, testClock])).rowCount, 1);
    assert.equal((await inbox(owner)).length, 1);
    assert.match((await inbox(owner))[0].title, /^Проверка · Списание по подписке «One time»/);
    const scoped = flushPreviewSubscriptionNotifications.replaceAll("statement_timestamp()", "$2::timestamptz");
    assert.equal((await client.query(scoped, [[other], "2028-02-26T06:03:00Z"])).rowCount, 0);
    const worker = createPreviewSubscriptionWorker({
      file: join(localSettings, "owners.json"),
      flush: async ids => {
        assert.deepEqual(ids, [owner]);
        assert.equal((await client.query(scoped, [ids, "2028-02-26T06:03:00Z"])).rowCount, expected.length);
      },
      onError: error => { throw error; },
    });
    worker.setEnabled(owner, true);
    worker.start();
    await worker.stop();
    assert.equal((await client.query(scoped, [owners, "2028-02-26T06:04:00Z"])).rowCount, 0);
    assert.equal((await run("2028-02-26T06:04:00Z")).rowCount, 0);
    const notices = (await inbox(owner)).filter(({ title }) => !title.startsWith("Проверка"));
    assert.deepEqual(notices.map(({ title }) => title).sort(), expected.map(({ title }) => `Списание по подписке «${title}» · 29.02.2028`).sort());
    assert(notices.every(({ action_path, day, time }) => day === "2028-02-26" && time === "09:00"
      && action_path === "/app/planning?tab=calendar&space=subscriptions&view=day&date=2028-02-29"));
    assert.deepEqual(await inbox(other), []);

    await client.query("UPDATE planning_tasks SET related_items=$3 WHERE id=$1 AND user_id=$2",
      [once.id, owner, JSON.stringify(reminders({ ...reminder, daysBefore: 2 }))]);
    await run("2028-02-27T06:00:00Z");
    assert.equal((await inbox(owner)).filter(({ title }) => title.startsWith("Списание по подписке «One time»")).length, 1);
    await run("2028-02-29T00:00:00Z");
    assert.equal((await inbox(other))[0].title, "Списание по подписке «Tokyo» · 29.02.2028");
  } finally {
    await client.query("ROLLBACK");
    client.release();
    await db.pool.end();
  }
});
