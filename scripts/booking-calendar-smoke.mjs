import assert from "node:assert/strict";
import { createServer } from "vite";
import { chromium } from "playwright-core";
import { browserLaunchOptions } from "./browser-runtime.mjs";
import { listenSmokeServer, smokeOrigin, smokePort } from "./smoke-server.mjs";

const server = await createServer({
  cacheDir: "node_modules/.vite-booking-calendar-smoke",
  server: { host: "127.0.0.1", port: smokePort(), strictPort: true, hmr: false, watch: null },
  plugins: [{
    name: "booking-calendar-fixture",
    configureServer(vite) {
      vite.middlewares.use(async (req, res, next) => {
        if (!req.url.startsWith("/app/planning")) return next();
        res.setHeader("Content-Type", "text/html");
        res.end(await vite.transformIndexHtml(req.url, '<!doctype html><html class="dark"><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/scripts/fixtures/booking-calendar.jsx"></script></body></html>'));
      });
    },
  }],
});
await listenSmokeServer(server);
const origin = smokeOrigin(server);
const browser = await chromium.launch(browserLaunchOptions());
try {
  const widths = (process.env.BOOKING_CALENDAR_WIDTHS || "390,1024").split(",").map(Number);
  for (const width of widths) {
    const page = await browser.newPage({ viewport: { width, height: 844 }, locale: "ru-RU", timezoneId: "Europe/Moscow" });
    page.setDefaultTimeout(60_000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.route("**/api/**", (route) => { errors.push(`Unexpected API ${route.request().url()}`); return route.abort(); });
    // The UTC runner and the Moscow calendar can be on different days.
    await page.clock.setFixedTime(new Date("2026-11-28T23:30:00.000Z"));
    const { day, dateLabel } = await page.evaluate(() => {
      const slotDate = new Date();
      slotDate.setDate(slotDate.getDate() + 7);
      const month = String(slotDate.getMonth() + 1).padStart(2, "0");
      const date = String(slotDate.getDate()).padStart(2, "0");
      return {
        day: `${slotDate.getFullYear()}-${month}-${date}`,
        dateLabel: new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "long" }).format(slotDate),
      };
    });
    await page.goto(`${origin}/app/planning?tab=calendar&space=booking&date=${day}&view=day&booking=request`);
    const requestDialog = page.getByRole("alertdialog");
    await requestDialog.getByRole("heading", { name: "Запрос на запись", exact: true }).waitFor();
    await requestDialog.getByText("Алексей хочет забронировать это время. Подтвердите или отклоните запрос.", { exact: true }).waitFor();
    await requestDialog.getByRole("button", { name: "Подтвердить", exact: true }).click();
    await page.getByLabel("Notifications alt+T").getByText("Запись подтверждена", { exact: true }).waitFor();
    await page.locator('[data-calendar-event="requested"][data-booking-status="confirmed"]').waitFor();
    await requestDialog.waitFor({ state: "hidden" });
    assert.equal(new URL(page.url()).searchParams.has("booking"), false, "Handled notification intent stayed in the URL");

    try {
      await page.getByRole("button", { name: "Выбрать календарь: Календарь для бронирования", exact: true }).waitFor();
    } catch (cause) {
      cause.message += `\nPage errors: ${JSON.stringify(errors)}\nDialog count: ${await page.getByRole("alertdialog").count()}\nBody: ${(await page.locator("body").innerText()).slice(0, 2000)}`;
      throw cause;
    }
    await page.locator('[data-calendar-mode="booking"]').waitFor();
    await page.getByRole("button", { name: "Выбрать календарь: Календарь для бронирования", exact: true }).click();
    await page.getByRole("menuitem", { name: "Подписки", exact: true }).waitFor();
    await page.keyboard.press("Escape");
    await page.locator('[data-calendar-event="booked"][data-booked]').waitFor();
    await page.locator('[data-calendar-event="booked"][data-booking-status="confirmed"]').getByRole("img", { name: "Светлана" }).waitFor();
    assert.match(await page.locator('[data-calendar-event="booked"]').innerText(), /Светлана.*Запись подтверждена/s);
    assert.match(await page.locator('[data-calendar-event="paid"]').innerText(), /Ярик.*Ожидает подтверждения/s);
    const shortBooking = page.locator('[data-calendar-event="short"][data-compact][data-booking-status="confirmed"]');
    await shortBooking.getByRole("img", { name: "Елена" }).waitFor();
    assert(await shortBooking.locator("[data-compact-guest] strong").evaluate(node => {
      const name = node.getBoundingClientRect();
      const slot = node.closest("[data-calendar-event]").getBoundingClientRect();
      return name.height > 0 && name.top >= slot.top && name.bottom <= slot.bottom;
    }), "The guest name must be readable inside a 15-minute booking");
    assert.equal(await page.getByRole("button", { name: "Копировать ссылку на бронирование" }).count(), 1);
    assert.equal(await page.getByRole("link", { name: "Открыть страницу бронирования" }).getAttribute("href"), "/host/calendar/book");

    await page.locator('[data-calendar-event="booked"] .schedule-event').click();
    await page.getByRole("alertdialog").getByText("Светлана: после отмены это время снова смогут забронировать.", { exact: true }).waitFor();
    await page.getByRole("alertdialog").getByRole("button", { name: "Отменить запись", exact: true }).click();
    await page.locator('[data-calendar-event="booked"][data-booked]').waitFor({ state: "hidden" });
    assert.equal(await page.locator('[data-calendar-event="booked"]').count(), 1, "Cancelling a booking removed its slot");

    await page.locator('[data-calendar-event="paid"] .schedule-event').click();
    await requestDialog.getByText(/Ярик.*Разбор проекта.*перевод на 900/).waitFor();
    assert.equal(await requestDialog.getByRole("button", { name: "Подтвердить", exact: true }).count(), 0);
    await requestDialog.getByRole("button", { name: "Перевод получен", exact: true }).click();
    await page.locator('[data-calendar-event="paid"][data-booking-status="confirmed"]').waitFor();

    await page.getByRole("button", { name: `Добавить слот ${dateLabel}, 14:00`, exact: true }).click();
    const editor = page.locator("[data-booking-slot-editor]");
    const newSlotTitle = editor.getByRole("heading", { name: "Новый слот", exact: true });
    await newSlotTitle.waitFor();
    const editorBack = editor.getByRole("button", { name: "Назад", exact: true });
    if (width >= 768) {
      assert((await editorBack.boundingBox()).x < (await newSlotTitle.boundingBox()).x);
      assert.equal(await editorBack.locator('xpath=ancestor::*[@data-slot="drawer-header"]').count(), 1);
    } else assert.equal(await editorBack.locator('xpath=ancestor::*[@data-native-form-actions]').count(), 1);
    await editor.getByLabel("Название сессии").fill("Консультация");
    await editor.getByRole("switch", { name: "Платная консультация" }).click();
    await editor.getByLabel("Стоимость, ₽").fill("900");
    const paymentUrl = "https://pay.vtb.ru/?order-id=fixture%2Fconsultation";
    await editor.getByLabel("Платёжная ссылка").fill(paymentUrl);
    await editor.getByRole("img", { name: "QR-код для перевода эксперту" }).waitFor();
    const paymentTabs = editor.getByRole("tablist", { name: "Реквизиты для перевода" });
    const linkTab = paymentTabs.getByRole("tab", { name: "Ссылка из банка" });
    const qrTab = paymentTabs.getByRole("tab", { name: "Готовый QR-код" });
    await linkTab.press("ArrowRight");
    await qrTab.and(page.locator(":focus")).press("Enter");
    await paymentTabs.getByRole("tab", { name: "Готовый QR-код", selected: true }).waitFor();
    assert.equal(await editor.getByLabel("Платёжная ссылка").count(), 0);
    const chooseFile = page.waitForEvent("filechooser");
    await editor.getByRole("button", { name: "Прикрепить QR-код" }).press("Enter");
    await (await chooseFile).setFiles({ name: "bank.png", mimeType: "image/png", buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2i8AAAAASUVORK5CYII=", "base64") });
    await editor.locator('[data-slot="attachment"]').getByText("bank.png", { exact: true }).waitFor();
    await linkTab.click();
    assert.equal(await editor.getByLabel("Платёжная ссылка").inputValue(), paymentUrl);
    await editor.getByRole("button", { name: "Опубликовать слот" }).click();
    await editor.waitFor({ state: "hidden" });
    await page.getByText("Слот доступен для бронирования", { exact: true }).waitFor();
    const calls = await page.evaluate(() => window.bookingCalendarTransport.calls);
    const creation = calls.find(([method]) => method === "POST");
    assert.deepEqual(creation.slice(0, 2), ["POST", "/profile/host/calendar"]);
    assert.equal(creation[2].slots[0].title, "Консультация");
    assert.equal(creation[2].slots[0].priceRub, 900);
    assert.equal(creation[2].slots[0].paymentUrl, paymentUrl);
    assert.equal(creation[2].slots[0].duration, 60);
    const createdId = creation[2].slots[0].id;
    await page.locator(`[data-calendar-event="${createdId}"] .schedule-event`).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Убрать слот", exact: true }).click();
    await page.locator(`[data-calendar-event="${createdId}"]`).waitFor({ state: "hidden" });

    const past = await page.evaluate(() => {
      const date = new Date();
      date.setDate(date.getDate() - 1);
      return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
    });
    await page.goto(`${origin}/app/planning?tab=calendar&space=booking&date=${past}&view=day`);
    await page.getByRole("button", { name: /^Добавить слот/ }).first().waitFor();
    assert.equal(await page.getByText(/Этот день уже прошёл/).count(), 0);
    assert.equal(await page.getByRole("button", { name: /^Добавить слот/ }).count(), 48);
    assert.equal(await page.getByRole("button", { name: /^Добавить слот/, disabled: true }).count(), 48);
    assert.equal(await page.locator("[data-calendar-preview]").count(), 0);

    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
    assert.deepEqual(errors, []);
    await page.close();
  }
  console.log("PASS booking-calendar");
} finally {
  await browser.close();
  await server.close();
}
