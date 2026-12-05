import { productionRollsDatabase } from "./rolls-database.mjs";
import { verifyWishDemandSchema, wishDemandSchema } from "../server/modules/wishlist/wish-demand-schema.js";

const args = process.argv.slice(2);
const apply = args.includes("--apply");
if ((apply && args.length !== 2) || (!apply && args.length) ||
    args.some(arg => arg !== "--apply" && !arg.startsWith("--database="))) {
  throw new Error("Usage: node scripts/migrate-wish-demand.mjs [--apply --database=<verified database>]");
}
process.env.PG_POOL_SIZE = "1";
const db = await productionRollsDatabase();
try {
  const ready = await db.transaction(async client => {
    await client.query("SET TRANSACTION READ ONLY");
    return verifyWishDemandSchema(client);
  });
  console.log({ target: db.target, readOnlySchemaReady: ready });
  if (apply && !ready) {
    if (!args.includes(`--database=${db.target.database}`)) throw new Error("The requested database and verified database differ");
    await db.transaction(async client => {
      await client.query("SET LOCAL lock_timeout='5s'");
      await client.query("SET LOCAL statement_timeout='20s'");
      await client.query(wishDemandSchema);
      await verifyWishDemandSchema(client, { required: true });
    });
    console.log("Wish demand tables installed. Existing rows were preserved.");
  }
} finally {
  await db.pool.end();
}
