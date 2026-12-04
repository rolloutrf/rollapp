import { productionRollsDatabase } from "./rolls-database.mjs";
import { profilePlanningSectionsColumn, profilePlanningSectionsDefault } from "../server/modules/profile/profile-planning.js";

if (process.argv.slice(2).some((argument) => argument !== "--apply" && !argument.startsWith("--database="))) {
  throw new Error("Использование: npm run db:migrate-profile-planning [-- --apply --database=…]");
}

const db = await productionRollsDatabase();
try {
  console.log("Verified production target:", db.target);
  const column = await db.transaction(async (client) => {
    await client.query("SET TRANSACTION READ ONLY");
    const result = await client.query("SELECT column_name,column_default FROM information_schema.columns WHERE table_schema=current_schema() AND table_name='users' AND column_name='enabled_planning_sections'");
    return result.rows[0] || null;
  });
  console.log(`users.enabled_planning_sections: ${column ? "present" : "missing"}`);
  if (column) console.log(`Default: ${column.column_default}`);
  if (process.argv.includes("--apply")) {
    if (!process.argv.includes(`--database=${db.target.database}`)) {
      throw new Error("Передайте точное имя проверенной БД через --database=…");
    }
    await db.transaction(async (client) => {
      await client.query("SET LOCAL lock_timeout='5s'");
      await client.query("SET LOCAL statement_timeout='15s'");
      await client.query(profilePlanningSectionsColumn);
      await client.query(profilePlanningSectionsDefault);
      await client.query("SELECT enabled_planning_sections FROM users LIMIT 0");
    });
    console.log("Настройки планирования готовы. Новые аккаунты начинают без включённых разделов; сохранённые настройки существующих аккаунтов не изменены.");
  } else {
    console.log("Read-only check. Отдельно разрешённый --apply добавляет поле или меняет его значение по умолчанию на пустой список; существующие значения и данные планирования не изменяются.");
  }
} finally {
  await db.pool.end();
}
