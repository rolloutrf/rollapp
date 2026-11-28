import { productionRollsDatabase } from "./rolls-database.mjs";
import { profileSpheresColumn } from "../server/modules/profile/profile-spheres.js";

if (process.argv.slice(2).some((argument) => argument !== "--apply" && !argument.startsWith("--database="))) {
  throw new Error("Использование: npm run db:migrate-profile-spheres [-- --apply --database=…]");
}

const db = await productionRollsDatabase();
try {
  console.log("Verified production target:", db.target);
  const present = await db.transaction(async (client) => {
    await client.query("SET TRANSACTION READ ONLY");
    const result = await client.query("SELECT column_name FROM information_schema.columns WHERE table_schema=current_schema() AND table_name='users' AND column_name='enabled_spheres'");
    return result.rowCount > 0;
  });
  console.log(`users.enabled_spheres: ${present ? "present" : "missing"}`);
  if (process.argv.includes("--apply")) {
    if (!process.argv.includes(`--database=${db.target.database}`)) {
      throw new Error("Передайте точное имя проверенной БД через --database=…");
    }
    await db.transaction(async (client) => {
      await client.query("SET LOCAL lock_timeout='5s'");
      await client.query("SET LOCAL statement_timeout='15s'");
      await client.query(profileSpheresColumn);
      await client.query("SELECT enabled_spheres FROM users LIMIT 0");
    });
    console.log("Настройки сфер готовы. Существующие аккаунты получили только обязательный Wishlist; пользовательские данные сфер не изменены.");
  } else {
    console.log("Read-only check. Отдельно разрешённый --apply добавляет поле со значением по умолчанию ['wishlist']; данные сфер не удаляются.");
  }
} finally {
  await db.pool.end();
}
