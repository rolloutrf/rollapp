import { productionRollsDatabase } from "./rolls-database.mjs";
import { wishGroupFundraisingSchema } from "../server/wish-group-fundraising-schema.js";
import { fundraiserAccountsSchema, hasFundraiserAccountsSchema } from "../server/modules/wishlist/fundraiser-accounts.js";

const args = process.argv.slice(2);
if (args.length > 1 || args.some(arg => !["--apply", "--apply-accounts"].includes(arg))) throw new Error("Использование: node scripts/wish-group-fundraising-database.mjs [--apply | --apply-accounts]");
const db = await productionRollsDatabase();
try {
  // productionRollsDatabase verifies database, role and users against config.
  console.log(`Проверенная production-база: ${db.target.database}; роль: ${db.target.role}.`);
  if (args.includes("--apply")) {
    await db.transaction(async client => {
      await client.query("SET LOCAL lock_timeout='5s'");
      await client.query(wishGroupFundraisingSchema);
    });
    console.log("Созданы только две таблицы и индекс сборов. Пользовательские данные не изменялись.");
  }
  if (args.includes("--apply-accounts")) {
    await db.transaction(async client => {
      await client.query("SET LOCAL lock_timeout='5s'");
      await client.query(fundraiserAccountsSchema);
    });
    console.log("Создан журнал резервов счетов сборов. Балансы и взносы не менялись.");
  }
  await db.transaction(async client => {
    await client.query("SET TRANSACTION READ ONLY");
    await client.query("SELECT id,group_id,owner_id,title,target,accepting,created_at FROM wish_group_fundraisers LIMIT 0");
    await client.query("SELECT transaction_id,fundraiser_id,sender_id,idempotency_key FROM wish_group_contributions LIMIT 0");
    if (!args.includes("--apply")) {
      if (!await hasFundraiserAccountsSchema(client)) throw new Error("Схема счетов сборов ещё не установлена");
      await client.query("SELECT id,fundraiser_id,contribution_id,kind,amount,created_at FROM wish_group_fundraiser_reserves LIMIT 0");
    }
  });
  console.log("Существующая схема сборов проверена без записи.");
} finally { await db.pool.end(); }
