import { planningEventSharingSchema, verifyPlanningEventSharingSchema } from "../server/modules/planning/planning-attendees.js";
import { productionRollsDatabase } from "./rolls-database.mjs";

const db = await productionRollsDatabase();
try {
  console.log(JSON.stringify({ target: db.target, migration: "planning-events-v1" }));
  if (process.argv.includes("--apply")) {
    if (!process.argv.includes(`--database=${db.target.database}`)) {
      throw new Error("Передайте точное имя проверенной БД через --database=…");
    }
    await db.transaction(async (client) => {
      await client.query("SET LOCAL lock_timeout='5s'");
      await client.query("SET LOCAL statement_timeout='30s'");
      await client.query(planningEventSharingSchema);
      await verifyPlanningEventSharingSchema(client);
    });
    console.log(JSON.stringify({ applied: true }));
  } else {
    await db.transaction(async (client) => {
      await client.query("SET TRANSACTION READ ONLY");
      const { rows: [schema] } = await client.query(`SELECT
        EXISTS (SELECT 1 FROM information_schema.columns
          WHERE table_schema=current_schema() AND table_name='planning_tasks' AND column_name='location') AS location,
        to_regclass('planning_task_attendees') IS NOT NULL AS attendees`);
      if (schema.location !== schema.attendees) throw new Error("Incomplete planning event sharing schema");
      if (schema.location) await verifyPlanningEventSharingSchema(client);
      console.log(JSON.stringify({ schema, applied: false }));
    });
  }
} finally {
  await db.pool.end();
}

