import { productionRollsDatabase } from "./rolls-database.mjs";
import { verifyAccountBackupSchema } from "../server/account-backup.js";
import { planningCanvasMigration, verifyPlanningCanvasSchema } from "../server/modules/planning/planning-canvas.js";

const args = process.argv.slice(2);
const apply = args.includes("--apply");
if (apply ? args.length !== 2 || !args.some(arg => arg.startsWith("--database=")) : args.length) {
  throw new Error("Проверка: без аргументов. Применение: --apply --database=<точное имя>.");
}
process.env.PG_POOL_SIZE = "1";
const db = await productionRollsDatabase();
try {
  console.log(JSON.stringify({ migration: "planning-canvas-library-v2", target: db.target }));
  if (apply && !args.includes(`--database=${db.target.database}`)) {
    throw new Error("Имя production-базы не совпадает с --database.");
  }
  if (apply) {
    await db.transaction(async client => {
      await client.query("SET LOCAL lock_timeout='5s'");
      await client.query("SET LOCAL statement_timeout='30s'");
      await client.query(planningCanvasMigration);
      await verifyPlanningCanvasSchema(client);
      await verifyAccountBackupSchema(client);
    });
  }
  await db.transaction(async client => {
    await client.query("SET TRANSACTION READ ONLY");
    await client.query("SET LOCAL statement_timeout='30s'");
    const present = await verifyPlanningCanvasSchema(client);
    await verifyAccountBackupSchema(client);
    console.log(JSON.stringify({ readOnly: true, canvasSchemaPresent: present, backupProjectionsVerified: true }));
  });
} finally {
  await db.pool.end();
}
