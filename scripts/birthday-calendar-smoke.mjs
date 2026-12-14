import assert from "node:assert/strict";
import { createServer } from "vite";
import { chromium } from "playwright-core";
import { browserLaunchOptions } from "./browser-runtime.mjs";
import { listenSmokeServer, smokeOrigin, smokePort } from "./smoke-server.mjs";

const server = await createServer({
  cacheDir: "node_modules/.vite-birthday-calendar-smoke",
  server: { host: "127.0.0.1", port: smokePort(), strictPort: true, hmr: false, watch: null },
  plugins: [{
    name: "birthday-calendar-fixture",
    transform(source, id) {
      if (id.includes("planning-space.jsx?birthday-calendar-export")) return `${source}\nexport { TaskEditor };`;
    },
    configureServer(vite) {
      vite.middlewares.use(async (req, res, next) => {
        if (!req.url.startsWith("/__birthday-calendar")) return next();
        res.setHeader("Content-Type", "text/html");
        res.end(await vite.transformIndexHtml(req.url, '<!doctype html><html class="dark"><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/scripts/fixtures/birthday-calendar.jsx"></script></body></html>'));
      });
    },
  }],
});
await listenSmokeServer(server);
const origin = smokeOrigin(server);
const browser = await chromium.launch(browserLaunchOptions());
try {
  for (const width of [320, 1024]) {
    console.log(`START birthday-calendar ${width}x844`);
    const page = await browser.newPage({ viewport: { width, height: 844 }, locale: "ru-RU", timezoneId: "Europe/Moscow" });
    page.setDefaultTimeout(60_000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.route("**/api/**", (route) => { errors.push(`Unexpected API ${route.request().url()}`); return route.abort(); });
    const state = async () => JSON.parse(await page.locator("[data-birthday-state]").textContent());
    const waitForWrites = (count) => page.waitForFunction((expected) => JSON.parse(document.querySelector("[data-birthday-state]").textContent).writes.length === expected, count);

    await page.goto(`${origin}/__birthday-calendar?date=2026-12-03&view=day`);
    await page.locator('[data-calendar-mode="birthdays"]').waitFor();
    const birthday = page.locator(".schedule-agenda__row", { hasText: "Анна" }).locator(".schedule-agenda__task");
    await birthday.waitFor();
    assert.equal(await page.locator(".schedule-timegrid").count(), 0, "Date-only birthdays must not render hourly slots");
    assert.equal(await page.getByRole("tab", { name: "Неделя", exact: true }).count(), 0);
    assert.match(await birthday.innerText(), /Анна/);
    assert.match(await birthday.getAttribute("aria-description"), /День рождения 3 декабря/);
    assert.equal(await page.getByRole("button", { name: "Синхронизация с Apple Calendar" }).count(), 0);

    const agenda = page.locator(".schedule-agenda");
    const previous = page.getByRole("button", { name: "Предыдущий период" });
    const leadingControl = width >= 768 ? page.getByRole("tablist", { name: "Вид календаря" }) : previous;
    await previous.press("Enter");
    const empty = agenda.getByText("На этот день дней рождения нет.", { exact: true });
    await empty.waitFor();
    assert.equal(await agenda.getByRole("heading").count(), 0, "The toolbar already shows the selected date");
    const agendaBox = await agenda.boundingBox();
    assert.equal(agendaBox.x, 0);
    assert.equal(agendaBox.width, width);
    assert.equal(await agenda.evaluate(node => getComputedStyle(node).borderBlockStartWidth), "1px");
    assert.equal((await empty.boundingBox()).x, (await leadingControl.boundingBox()).x);
    await page.getByRole("button", { name: "Следующий период" }).press("Enter");

    await birthday.click();
    await page.getByRole("heading", { name: "Редактировать день рождения", exact: true }).waitFor();
    assert.equal(await page.getByLabel("Имя", { exact: true }).inputValue(), "Анна");
    assert.equal(await page.getByText("Анна", { exact: true }).count() > 0, true);
    assert.equal(await page.getByLabel("Описание", { exact: true }).count(), 0);
    assert.equal(await page.getByLabel("Повторение", { exact: true }).count(), 0);
    assert.equal(await page.getByLabel("Начало", { exact: true }).count(), 0);
    assert.equal(await page.getByLabel("Длительность, минут", { exact: true }).count(), 0);
    await page.getByRole("button", { name: "Убрать контакт Анна", exact: true }).click();
    assert.equal(await page.getByLabel("Имя", { exact: true }).inputValue(), "Анна", "Removing a contact must preserve the manual name");
    await page.getByRole("button", { name: "Сохранить", exact: true }).click();
    await waitForWrites(1);
    let snapshot = await state();
    assert.deepEqual(snapshot.writes[0].patch, { title: "Анна", dueOn: "1990-12-03", contactIds: [] });

    await page.getByRole("button", { name: "Добавить день рождения", exact: true }).click();
    await page.getByRole("heading", { name: "Новый день рождения", exact: true }).waitFor();
    await page.getByLabel("Имя", { exact: true }).fill("Борис");
    await page.getByRole("button", { name: "Сохранить", exact: true }).click();
    await waitForWrites(2);
    snapshot = await state();
    assert.deepEqual(snapshot.writes[1].patch, { title: "Борис", dueOn: "2026-12-03", contactIds: [] });
    assert.deepEqual(snapshot.tasks[1].recurrence, { frequency: "yearly", until: "" });

    await page.getByRole("button", { name: "Добавить день рождения", exact: true }).click();
    const contactSearch = page.getByLabel("Контакт", { exact: true });
    await contactSearch.fill("Мария");
    await page.getByRole("button", { name: "Мария · Пример", exact: true }).click();
    assert.equal(await page.getByLabel("Имя", { exact: true }).inputValue(), "Мария");
    assert.equal(await contactSearch.isDisabled(), true, "Only one contact can be selected");
    await page.getByRole("button", { name: "Сохранить", exact: true }).click();
    await waitForWrites(3);
    snapshot = await state();
    assert.deepEqual(snapshot.writes[2].patch, { title: "Мария", dueOn: "2026-12-03", contactIds: ["maria"] });
    assert.deepEqual(errors, []);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
    await page.close();
  }
  console.log("PASS birthday-calendar");
} finally {
  await browser.close();
  await server.close();
}
