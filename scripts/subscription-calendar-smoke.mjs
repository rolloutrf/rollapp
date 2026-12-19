import assert from "node:assert/strict";
import { createServer } from "vite";
import { chromium } from "playwright-core";
import { browserLaunchOptions } from "./browser-runtime.mjs";
import { listenSmokeServer, smokeOrigin, smokePort } from "./smoke-server.mjs";

const server = await createServer({
  cacheDir: "node_modules/.vite-subscription-calendar-smoke",
  server: { host: "127.0.0.1", port: smokePort(), strictPort: true, hmr: false, watch: null },
  plugins: [{
    name: "subscription-calendar-fixture",
    transform(source, id) {
      if (id.includes("planning-space.jsx?subscription-calendar-export")) return `${source}\nexport { TaskEditor };`;
    },
    configureServer(vite) {
      vite.middlewares.use(async (req, res, next) => {
        if (!req.url.startsWith("/__subscription-calendar")) return next();
        res.setHeader("Content-Type", "text/html");
        res.end(await vite.transformIndexHtml(req.url, '<!doctype html><html class="dark"><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/scripts/fixtures/subscription-calendar.jsx"></script></body></html>'));
      });
    },
  }],
});
await listenSmokeServer(server);
const origin = smokeOrigin(server);
const browser = await chromium.launch(browserLaunchOptions());
try {
  for (const width of [320, 390, 1024]) {
    console.log(`START subscription-calendar ${width}x844`);
    const page = await browser.newPage({ viewport: { width, height: 844 }, locale: "ru-RU", timezoneId: "Europe/Moscow" });
    page.setDefaultTimeout(60_000);
    const errors = [];
    let exchangeRequests = 0;
    let ratesAvailable = true;
    let previewChecks = 0;
    let subscriptionBackground = false;
    let testNotice = null;
    page.on("pageerror", (error) => errors.push(error.message));
    await page.route("**/api/**", (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === "/api/planning/subscriptions/exchange-rates") {
        exchangeRequests += 1;
        const date = "2026-11-29";
        return ratesAvailable
          ? route.fulfill({ json: { quotes: { RUB: { rate: 100, date }, EUR: { rate: 0.8, date } }, stale: false } })
          : route.fulfill({ status: 503, json: { error: "Курсы валют временно недоступны" } });
      }
      if (path === "/api/notifications/preview/subscriptions/check" && route.request().method() === "POST") {
        previewChecks += 1;
        return route.fulfill({ status: 204 });
      }
      if (path === "/api/notifications/preview/subscriptions/background" && route.request().method() === "PATCH") {
        subscriptionBackground = route.request().postDataJSON().enabled;
        return route.fulfill({ json: { previewSubscriptionBackground: subscriptionBackground } });
      }
      if (path === "/api/notifications/preview/subscriptions/subscription-1" && route.request().method() === "POST") {
        testNotice = {
          id: "1", kind: "custom", subscriptionCharge: true, title: "Проверка · Списание по подписке «Музыка»",
          scheduledAt: "2026-12-01T06:00:00Z", localDay: "2026-12-01", localTime: "09:00",
          actionPath: "/app/planning?tab=calendar&space=subscriptions&view=day&date=2026-12-03", read: false,
        };
        return route.fulfill({ status: 204 });
      }
      if (path === "/api/notifications") {
        return route.fulfill({ json: { notifications: testNotice ? [testNotice] : [], reminders: [], previewSubscriptionBackground: subscriptionBackground } });
      }
      errors.push(`Unexpected API ${route.request().url()}`);
      return route.abort();
    });
    await page.goto(`${origin}/__subscription-calendar?date=2026-12-03&view=day`);
    await page.locator('[data-calendar-mode="subscriptions"]').waitFor();
    const subscription = page.locator(".schedule-agenda__row", { hasText: "Музыка" });
    const subscriptionButton = subscription.locator(".schedule-agenda__task");
    await subscriptionButton.waitFor();
    assert.equal(await page.locator(".schedule-timegrid").count(), 0, "Date-only subscriptions must not render hourly slots");
    assert.equal(await page.getByRole("tab", { name: "Неделя", exact: true }).count(), 0);
    assert.equal(await page.getByRole("button", { name: "Синхронизация с Apple Calendar" }).count(), 0);
    assert.match(await subscription.innerText(), /Музыка/);
    assert.match(await subscription.innerText(), /499\s*₽/);
    const summary = page.locator(".schedule-subscription-summary");
    const monthTotal = summary.locator("[data-subscription-month-total]");
    const toolbar = page.locator(".schedule-toolbar");
    const primaryCurrency = toolbar.getByLabel("Основная валюта", { exact: true });
    assert.equal(await toolbar.locator(".schedule-caption").count(), 0);
    const previous = await toolbar.getByRole("button", { name: "Предыдущий период" }).boundingBox();
    assert.equal((await primaryCurrency.boundingBox()).y, previous.y);
    if (width >= 768) assert.equal((await toolbar.getByRole("tab", { name: "День", exact: true }).boundingBox()).y, previous.y);
    const agenda = page.locator(".schedule-agenda");
    const agendaBox = await agenda.boundingBox();
    assert.equal(agendaBox.x, 0);
    assert.equal(agendaBox.width, width);
    assert.equal(await agenda.evaluate(node => getComputedStyle(node).borderBlockStartWidth), "1px");
    const leading = width >= 768 ? await toolbar.getByRole("tablist", { name: "Вид календаря" }).boundingBox() : previous;
    assert.equal((await subscription.boundingBox()).x, leading.x);
    assert.equal(await agenda.getByRole("heading").count(), 0, "The day panel must not duplicate the selected date");
    const choosePrimary = async (code) => {
      await primaryCurrency.click();
      await page.getByRole("option", { name: code, exact: true }).click();
    };
    assert.match(await summary.innerText(), /За месяц.*декабрь/);
    assert.match(await monthTotal.innerText(), /^499\s*₽$/);
    assert.equal(exchangeRequests, 0, "An amount already in the primary currency does not need rates");
    assert.match(await subscriptionButton.getAttribute("aria-description"), /Списание 3 декабря/);
    assert.match(await subscriptionButton.getAttribute("aria-description"), /music\.example\.com/);

    await subscriptionButton.click();
    await page.getByRole("heading", { name: "Редактировать подписку", exact: true }).waitFor();
    assert.equal(await page.getByLabel("Сервис", { exact: true }).inputValue(), "Музыка");
    assert.equal(await page.getByLabel("Ссылка на сервис", { exact: true }).inputValue(), "https://music.example.com/account");
    assert.equal(await page.getByLabel("Заметка", { exact: true }).inputValue(), "Семейный тариф");
    assert.equal(await page.getByLabel("Сумма списания", { exact: true }).inputValue(), "499");
    const reminder = page.getByLabel("Напомнить перед списанием", { exact: true });
    assert.match(await reminder.innerText(), /Не напоминать/);
    await reminder.click();
    await page.getByRole("option", { name: "За 3 дня", exact: true }).click();
    assert.match(await reminder.innerText(), /За 3 дня/);
    assert.match(await page.getByLabel("Период оплаты", { exact: true }).textContent(), /Каждый месяц/);
    assert.equal(await page.getByLabel("Название", { exact: true }).count(), 0);
    assert.equal(await page.getByLabel("Локация", { exact: true }).count(), 0);
    assert.equal(await page.getByLabel("Начало", { exact: true }).count(), 0);
    assert.equal(await page.getByLabel("Длительность, минут", { exact: true }).count(), 0);
    assert.equal(await page.getByRole("link", { name: "Открыть сервис", exact: true }).getAttribute("href"), "https://music.example.com/account");
    await page.getByLabel("Ссылка на сервис", { exact: true }).fill("ftp://music.example.com");
    await page.getByRole("button", { name: "Сохранить", exact: true }).click();
    await page.getByText("Ссылка на сервис должна начинаться с http:// или https://", { exact: true }).waitFor();
    await page.getByLabel("Ссылка на сервис", { exact: true }).fill("https://music.example.com/billing");
    await page.getByLabel("Сумма списания", { exact: true }).fill("499,001");
    await page.getByRole("button", { name: "Сохранить", exact: true }).click();
    await page.getByText("Укажите допустимую сумму в выбранной валюте", { exact: true }).waitFor();
    await page.getByLabel("Сумма списания", { exact: true }).fill("500");
    await page.getByRole("button", { name: "Сохранить", exact: true }).click();
    await page.getByRole("heading", { name: "Редактировать подписку", exact: true }).waitFor({ state: "hidden" });
    let state = JSON.parse(await page.locator("[data-subscription-state]").textContent());
    assert.equal(state.writes.length, 1);
    assert.equal(state.writes[0].patch.location, "https://music.example.com/billing");
    assert.equal(state.writes[0].patch.startTime, "");
    assert.equal(state.writes[0].patch.durationMinutes, 30);
    assert.deepEqual(state.writes[0].patch.recurrence, { frequency: "monthly", until: "" });
    assert.deepEqual(state.writes[0].patch.subscriptionPrice, { amountMinor: 50000, currency: "RUB" });
    assert.deepEqual(state.writes[0].patch.subscriptionReminder, { daysBefore: 3, timeZone: "Europe/Moscow" });

    await page.getByRole("button", { name: "Новая подписка", exact: true }).click();
    await page.getByRole("heading", { name: "Новая подписка", exact: true }).waitFor();
    assert.match(await page.getByLabel("Период оплаты", { exact: true }).textContent(), /Каждый месяц/);
    await page.getByLabel("Сервис", { exact: true }).fill("Видео");
    await page.getByLabel("Ссылка на сервис", { exact: true }).fill("https://video.example.com");
    await page.getByLabel("Сумма списания", { exact: true }).fill("7,99");
    await page.getByLabel("Валюта", { exact: true }).click();
    await page.getByRole("option", { name: "EUR", exact: true }).click();
    await reminder.click();
    await page.getByRole("option", { name: "В день списания", exact: true }).click();
    await page.getByRole("button", { name: "Сохранить", exact: true }).click();
    await page.getByRole("heading", { name: "Новая подписка", exact: true }).waitFor({ state: "hidden" });
    state = JSON.parse(await page.locator("[data-subscription-state]").textContent());
    assert.equal(state.tasks.length, 2);
    assert.equal(state.tasks[1].title, "Видео");
    assert.equal(state.tasks[1].dueOn, "2026-12-03");
    assert.deepEqual(state.tasks[1].subscriptionPrice, { amountMinor: 799, currency: "EUR" });
    assert.equal(state.tasks[1].subscriptionReminder.daysBefore, 0);
    await monthTotal.getByText(/1\s*498,75\s*₽/).waitFor();
    assert.match(await monthTotal.innerText(), /^≈\s*1\s*498,75\s*₽$/);
    await summary.getByText(/Справочный курс 29\.11\.2026/).waitFor();
    await choosePrimary("EUR");
    await monthTotal.getByText(/11,99\s*€/).waitFor();
    await choosePrimary("RUB");
    await monthTotal.getByText(/1\s*498,75\s*₽/).waitFor();
    assert.equal(exchangeRequests, 1, "Recalculating with a different currency reuses the same rates");
    await page.getByRole("tab", { name: "Месяц", exact: true }).click();
    const december = page.locator('.schedule-month__cell[data-date="2026-12-03"] button');
    assert.match(await december.getAttribute("aria-label"), /500\s*₽.*7,99\s*€/);
    assert.match(await december.innerText(), /7,99\s*€/);
    const clipped = await december.locator(".schedule-subscription-cell-amount > span").evaluateAll(
      (amounts) => amounts.some((amount) => amount.scrollWidth > amount.clientWidth),
    );
    assert.equal(clipped, false, "Common amounts must fit in the mobile month grid");
    const monthView = page.locator('.schedule[data-view="month"]');
    await monthView.getByRole("button", { name: "Следующий период", exact: true }).click();
    await page.waitForURL((url) => url.searchParams.get("date") === "2027-01-03");
    await summary.getByText(/За месяц.*январь/).waitFor();
    assert.match(await summary.innerText(), /За месяц.*январь/);
    assert.match(await monthTotal.innerText(), /1\s*498,75\s*₽/);
    await page.locator('.schedule-month__cell[data-date="2027-01-03"] button').click();
    await page.waitForURL((url) => url.searchParams.get("view") === "day" && url.searchParams.get("date") === "2027-01-03");
    const dayView = page.locator('.schedule[data-view="day"]');
    await dayView.getByRole("button", { name: "Следующий период", exact: true }).click();
    await page.waitForURL((url) => url.searchParams.get("date") === "2027-01-04");
    await dayView.getByText("На этот день списаний нет.", { exact: true }).waitFor();
    assert.match(await summary.innerText(), /1\s*498,75\s*₽/);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
    await choosePrimary("EUR");
    ratesAvailable = false;
    await page.reload();
    await summary.getByText("Курсы валют временно недоступны", { exact: true }).waitFor();
    assert.match(await primaryCurrency.innerText(), /EUR/);
    assert.equal(await monthTotal.count(), 0, "Unavailable rates must not present a partial result as the full total");
    assert.match(await summary.innerText(), /499\s*₽/);
    await page.goto(`${origin}/__subscription-calendar?date=2026-12-03&owner=other-account`);
    await monthTotal.getByText(/499\s*₽/).waitFor();
    assert.match(await primaryCurrency.innerText(), /RUB/);
    await page.goto(`${origin}/__subscription-calendar?date=2026-12-03&view=day&preview-notifications=1`);
    await subscriptionButton.click();
    await page.getByRole("button", { name: "Проверить напоминание", exact: true }).click();
    await page.getByText("Проверочное напоминание во «Входящих»", { exact: true }).waitFor();
    await page.getByRole("button", { name: width < 768 ? "Назад" : "Закрыть подписку", exact: true }).click();
    const inboxTrigger = page.getByRole("button", { name: "Оповещения, есть непрочитанные", exact: true });
    const creationTrigger = page.getByRole("button", { name: "Новая подписка", exact: true });
    const [inboxBox, creationBox] = await Promise.all([inboxTrigger.boundingBox(), creationTrigger.boundingBox()]);
    assert(inboxBox && creationBox);
    assert.equal(creationBox.y - inboxBox.y - inboxBox.height, 8, "Subscription creation and inbox occupy consecutive slots");
    await inboxTrigger.click();
    const delivered = page.getByRole(width < 768 ? "main" : "dialog", { name: "Оповещения" }).getByRole("link", { name: /Проверка · Списание по подписке «Музыка»/ });
    assert.equal(await delivered.getAttribute("href"), testNotice.actionPath);
    assert(previewChecks > 0);
    await page.getByRole("tab", { name: "Настройки", exact: true }).click();
    const background = { name: /Подписки при закрытой вкладке/ };
    await page.getByRole("switch", { ...background, checked: false }).click();
    await page.getByRole("switch", { ...background, checked: true }).waitFor();
    assert.equal(subscriptionBackground, true);
    const foregroundChecks = previewChecks;
    await page.reload();
    await page.getByRole("button", { name: "Оповещения, есть непрочитанные", exact: true }).click();
    await page.getByRole("tab", { name: "Настройки", exact: true }).click();
    await page.getByRole("switch", { ...background, checked: true }).waitFor();
    assert.equal(previewChecks, foregroundChecks);
    await page.getByRole("switch", { ...background, checked: true }).click();
    await page.getByRole("switch", { ...background, checked: false }).waitFor();
    assert.equal(subscriptionBackground, false);
    assert.deepEqual(errors, []);
    await page.close();
  }
  console.log("PASS subscription-calendar");
} finally {
  await browser.close();
  await server.close();
}
