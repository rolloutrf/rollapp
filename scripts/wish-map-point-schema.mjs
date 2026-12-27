import { productionRollsDatabase } from "./rolls-database.mjs";

const args = process.argv.slice(2);
if (args.length && (args.length !== 1 || args[0] !== "--apply")) throw Error("Expected --apply or no arguments");
const apply = args.length === 1;
const { pool, target } = await productionRollsDatabase();
try {
  const client = await pool.connect();
  try {
    await client.query(apply ? "BEGIN" : "BEGIN READ ONLY");
    await client.query("SET LOCAL lock_timeout='3s'");
    const { rows: [schema] } = await client.query(`SELECT current_schema() AS schema,
      to_regclass('wishes') = to_regclass('public.wishes') AS wishes,
      EXISTS (SELECT FROM pg_stat_ssl WHERE pid=pg_backend_pid() AND ssl) AS tls`);
    console.log({ ...target, ...schema });
    if (!schema.wishes || schema.schema !== "public" || !schema.tls) throw Error("Unexpected database target");
    if (apply) await client.query("ALTER TABLE public.wishes ADD COLUMN IF NOT EXISTS map_point TEXT");
    const { rows } = await client.query("SELECT data_type FROM information_schema.columns WHERE table_schema='public' AND table_name='wishes' AND column_name='map_point'");
    if (rows[0]?.data_type !== "text") throw Error("wishes.map_point TEXT missing");
    await client.query("SELECT id, user_id, space, map_point FROM public.wishes LIMIT 0");
    await client.query(apply ? "COMMIT" : "ROLLBACK");
    console.log("wishes.map_point OK");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally { client.release(); }
} finally { await pool.end(); }
