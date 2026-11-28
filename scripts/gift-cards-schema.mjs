import { productionRollsDatabase } from "./rolls-database.mjs";
import { giftCardsSchema, verifyGiftCardSchema } from "../server/modules/loyalty/gift-cards-schema.js";

// Read-only by default. --apply is a separate, explicitly authorized operation.
const args = process.argv.slice(2);
if (args.some((arg) => !(arg === "--apply" || /^--(?:database|role)=[a-zA-Z0-9_-]+$/.test(arg)))) throw new Error("Неизвестный аргумент");
const db = await productionRollsDatabase();
try {
  console.log(`Target: database=${db.target.database}, role=${db.target.role}`);
  if (args.includes("--apply")) {
    if (!args.includes(`--database=${db.target.database}`) || !args.includes(`--role=${db.target.role}`)) {
      throw new Error("Для применения подтвердите точную базу и роль через --database и --role");
    }
    await db.transaction(async (client) => {
      await client.query("SET LOCAL lock_timeout='3s'");
      await client.query("SET LOCAL statement_timeout='15s'");
      await client.query(giftCardsSchema);
    });
    console.log("Gift-card schema applied. No balances or existing data changed.");
  }
  const ready = await db.transaction(async (client) => {
    await client.query("SET TRANSACTION READ ONLY");
    return verifyGiftCardSchema(client);
  });
  console.log(ready ? "Gift-card schema verified." : "Gift-card tables missing; a separately authorized schema operation is required.");
  if (!ready) process.exitCode = 1;
} finally { await db.pool.end(); }
