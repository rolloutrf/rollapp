import { productionRollsDatabase } from "./rolls-database.mjs";
import { entityLinksSchema } from "../server/modules/planning/entity-links-schema.js";
import { verifyAccountBackupSchema } from "../server/account-backup.js";

const args = process.argv.slice(2);
if (args.length && args.join(" ") !== "--apply") throw Error("Expected --apply or no arguments");
const { pool, target } = await productionRollsDatabase();
const client = await pool.connect();
try {
  await client.query(args.length ? "BEGIN" : "BEGIN READ ONLY");
  const {rows:[row]} = await client.query(`SELECT current_schema() AS schema,
    to_regclass('users')=to_regclass('public.users') AS users,
    EXISTS(SELECT FROM pg_stat_ssl WHERE pid=pg_backend_pid() AND ssl) AS tls`);
  console.log(target, row);
  if (target.database !== "rollapp" || target.role !== "rollapp_app" || row.schema !== "public" || !row.users || !row.tls) throw Error("Unexpected target");
  if (args.length) {
    await client.query("SET LOCAL lock_timeout='3s'");
    await client.query(entityLinksSchema);
  }
  await client.query("SELECT user_id, source, target, relation, reversed, created_at FROM public.entity_links LIMIT 0");
  await verifyAccountBackupSchema(client);
  await client.query(args.length ? "COMMIT" : "ROLLBACK");
  console.log("Entity links and backup schema OK");
} catch (error) {
  await client.query("ROLLBACK");
  throw error;
} finally { client.release(); await pool.end(); }
