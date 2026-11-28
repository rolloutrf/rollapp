import { maxPlanningAttendees } from "../../../shared/modules/planning/planning-attendees.js";

export const planningEventSharingSchema = `
  ALTER TABLE planning_tasks ADD COLUMN IF NOT EXISTS location TEXT NOT NULL DEFAULT '';
  CREATE TABLE IF NOT EXISTS planning_task_attendees (
    task_id TEXT NOT NULL REFERENCES planning_tasks(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (task_id, user_id)
  );
  CREATE INDEX IF NOT EXISTS idx_planning_task_attendees_user ON planning_task_attendees(user_id);
`;

const fail = (status, message) => Object.assign(new Error(message), { planningStatus: status });

export async function verifyPlanningEventSharingSchema(client) {
  await client.query("SELECT location FROM planning_tasks LIMIT 0");
  await client.query("SELECT task_id,user_id,created_at FROM planning_task_attendees LIMIT 0");
}

export async function validatePlanningAttendees(query, ownerId, userIds) {
  if (userIds.includes(ownerId)) throw fail(400, "Вы уже организатор этой встречи");
  if (userIds.length > maxPlanningAttendees) throw fail(400, `Можно добавить до ${maxPlanningAttendees} участников`);
  if (!userIds.length) return [];
  const { rows } = await query(
    "SELECT id,username,name,avatar_url AS \"avatarUrl\" FROM users WHERE id=ANY($1::text[]) FOR KEY SHARE",
    [userIds],
  );
  if (rows.length !== userIds.length) throw fail(400, "Один из участников больше не найден. Обновите выбор");
  const byId = new Map(rows.map((person) => [person.id, person]));
  return userIds.map((id) => byId.get(id));
}

export async function replacePlanningAttendees(query, taskId, userIds) {
  await query("DELETE FROM planning_task_attendees WHERE task_id=$1", [taskId]);
  if (userIds.length) {
    await query(
      "INSERT INTO planning_task_attendees (task_id,user_id) SELECT $1,unnest($2::text[])",
      [taskId, userIds],
    );
  }
}

export async function withPlanningAttendees(query, tasks) {
  if (!tasks.length) return tasks;
  const taskIds = [...new Set(tasks.map(({ id }) => id))];
  const { rows } = await query(
    `SELECT a.task_id AS "taskId",u.id,u.username,u.name,u.avatar_url AS "avatarUrl"
     FROM planning_task_attendees a JOIN users u ON u.id=a.user_id
     WHERE a.task_id=ANY($1::text[]) ORDER BY a.created_at,u.name,u.id`,
    [taskIds],
  );
  const byTask = new Map();
  for (const person of rows) {
    if (!byTask.has(person.taskId)) byTask.set(person.taskId, []);
    const { taskId, ...summary } = person;
    byTask.get(taskId).push(summary);
  }
  return tasks.map((task) => {
    const attendees = byTask.get(task.id) || [];
    return { ...task, attendeeUserIds: attendees.map(({ id }) => id), attendees };
  });
}

