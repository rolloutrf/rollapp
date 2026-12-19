import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { createServer } from "vite";
import { chromium } from "playwright-core";
import { browserLaunchOptions } from "./browser-runtime.mjs";
import { listenSmokeServer, smokeOrigin } from "./smoke-server.mjs";
import { smokeBaseUiDependencies } from "./smoke-dependencies.mjs";
const output = "/tmp/rollapp-health-trackers";
await mkdir(output, { recursive: true });
// Prebundle the transformed fixture and shared app chrome dependencies on cold startup.
const server = await createServer({ cacheDir: "node_modules/.vite-health-smoke", optimizeDeps: { entries: ["scripts/fixtures/health-trackers.jsx"], include: [...smokeBaseUiDependencies, "next-themes", "qrcode", "sonner"] }, server: { host: "127.0.0.1", port: 0, strictPort: true, hmr: false, watch: null }, plugins: [{ name: "health-fixture", enforce: "pre", transform(source, id) {
  if (id.endsWith("/src/modules/access/sphere-sharing.jsx")) return `${source}\nexport { SphereSharingContext };`;
  if (id.endsWith("/src/App.jsx?health-smoke")) return `${source}\nexport { GlobalAppChrome } from \"./modules/shell/app-chrome.jsx\";\nexport { SessionContext } from \"./modules/auth/session.jsx\";\nexport { ToastContext } from \"./modules/shell/toast.jsx\";\nexport { CollectionNavigationContext } from \"./modules/categories/collection-navigation.jsx\";`;
}, configureServer(vite) { vite.middlewares.use(async (req, res, next) => {
  if (!req.url.startsWith("/app/")) return next();
  res.setHeader("Content-Type", "text/html");
  res.end(await vite.transformIndexHtml(req.url, '<!doctype html><html class="dark"><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/scripts/fixtures/health-trackers.jsx"></script></body></html>'));
}); } }] });
await listenSmokeServer(server);
const browser = await chromium.launch(browserLaunchOptions());
let apiRequests = 0;
try {
 for (const [width, height] of [[320,900],[390,900],[768,900],[820,900],[1024,900],[1440,900],[1920,900],[390,400],[1024,400]]) {
  for (const dark of [true, false]) await checkWorkoutJournal(width, height, dark);
  for (const tracker of ["sleep", "nutrition"]) {
   const page = await browser.newPage({ viewport: { width, height }, timezoneId: "Europe/Moscow" });
   await page.clock.setFixedTime(new Date("2026-11-06T12:00:00+03:00"));
   const errors = []; page.on("pageerror", error => errors.push(error.message));
   await page.route("**/api/**", route => { apiRequests++; return route.abort(); });
   await page.goto(`${smokeOrigin(server)}/app/spheres/health?tab=${tracker}`);
   const article = page.getByRole("article", { name: `Трекер: ${tracker === "sleep" ? "Сон" : "Питание"}` });
   await article.waitFor(); await page.evaluate(() => document.fonts.ready);
   if (tracker === 'sleep') {
    await checkSleepCalendar(page, article, width, height);
    assert.deepEqual(errors, []);
    await page.close();
    continue;
   }
   await checkNutritionTodo(page, article, width, height);
   assert.deepEqual(errors, []);
   await page.close();
  }
 }
 for (const startupDelay of [0, 2200]) {
 const morning = await browser.newPage({ viewport: { width: 390, height: 844 }, timezoneId: 'Europe/Moscow' });
 await morning.route('**/api/**', route => { apiRequests++; return route.abort(); });
 // Installing a ticking clock one second before midnight races cold CI loading.
 // Own time before navigation; only the explicit advance may cross midnight.
 await morning.clock.install({ time: new Date('2026-10-20T23:59:00+03:00') });
 await morning.clock.pauseAt(new Date('2026-10-20T23:59:59+03:00'));
 await delay(startupDelay);
 await morning.goto(`${smokeOrigin(server)}/app/spheres/health?tab=sleep&empty=1`);
 await morning.locator('[data-sleep-day="2026-10-20"]').waitFor();
 await morning.clock.fastForward(2100);
 await morning.locator('[data-sleep-day="2026-10-21"]').waitFor();
 assert.equal(await morning.locator('[data-sleep-day="2026-10-20"]').count(), 0, 'Only the selected day is shown after midnight');
 assert.equal(await morning.getByRole('dialog').count(), 0);
 await morning.close();
 console.log(`PASS sleep midnight (${startupDelay}ms startup delay): selection follows today automatically without API writes`);
 }
 assert.equal(apiRequests, 0, "UI presentation fixtures must not call API");
} finally { await browser.close(); await server.close(); }
async function assertGeometry(page, label) {
 const result = await page.evaluate(() => ({ overflow: document.documentElement.scrollWidth > innerWidth + 1, clipped: [...document.querySelectorAll('article input, article button, article p, article [data-slot="card-content"]')].filter(node => node.getBoundingClientRect().width > 0 && node.closest('[aria-hidden="true"], .sr-only') == null).filter(node => node.scrollWidth > node.clientWidth + 1 && !/auto|scroll/.test(getComputedStyle(node).overflowX)).map(node => node.getAttribute("aria-label") || node.textContent.slice(0, 50)), body: [...document.querySelectorAll('[data-slot="card-content"].rollapp-body, [data-slot="card-content"].rollapp-body p')].map(node => ({ size: getComputedStyle(node).fontSize, line: getComputedStyle(node).lineHeight, margin: getComputedStyle(node).marginBottom })), controls: [...document.querySelectorAll('[data-control-bar] button')].filter(node => node.getBoundingClientRect().width).map(node => ({ height: node.getBoundingClientRect().height, radius: parseFloat(getComputedStyle(node).borderTopLeftRadius), tab: node.dataset.slot === "tabs-trigger" })) }));
 assert(result.body.every(body => body.size === "18px" && body.line === "28px" && body.margin === "0px"), `${label}: body typography`);
 assert.deepEqual(result.clipped, [], `${label}: clipped content`);
 assert(!result.overflow, `${label}: root overflow`);
 assert(result.controls.every(control => Math.abs(control.height - 48) < 0.1 && (control.tab || control.radius >= 24)), `${label}: shared control geometry`);
}

// A native form unmounts before its queued history Back completes. Do not open
// another form or navigate away until the owning tracker URL has returned.
function waitForTrackerReturn(page) { return page.waitForURL(url => !url.searchParams.has("formScreen")); }

async function checkWorkoutJournal(width, height, dark) {
 const context = await browser.newContext({ viewport: { width, height }, timezoneId: "Europe/Moscow", hasTouch: width < 768, reducedMotion: "reduce" });
 const page = await context.newPage();
 const mobile = width < 768;
 const errors = [];
 page.on("pageerror", error => errors.push(error.message));
 await page.clock.setFixedTime(new Date("2026-11-06T12:00:00+03:00"));
 await page.addInitScript(value => document.addEventListener("DOMContentLoaded", () => document.documentElement.classList.toggle("dark", value)), dark);
 const earlier = { id: "swim", title: "Тренировка в бассейне", workoutOn: "2026-11-05", workoutType: "swimming", startTime: "08:00", status: "completed", listId: "pool" };
 const workouts = [earlier, { id: "run", title: "Вечерняя пробежка", workoutOn: earlier.workoutOn, startTime: "18:00", status: "planned", listId: "pool" }];
 const requests = [];
 const edits = [];
 await page.route("**/api/**", async route => {
  const request = route.request();
  const path = new URL(request.url()).pathname;
  const method = request.method();
  if (path === "/api/health/workouts" && method === "GET") return route.fulfill({ json: { workouts, lists: [{ id: "pool", title: "Мой список" }] } });
  if (path === "/api/health/workouts" && method === "POST") {
   const draft = request.postDataJSON();
   requests.push(draft);
   if (requests.length === 1) return route.fulfill({ status: 422, json: { error: "Повторите сохранение тренировки" } });
   const workout = { ...draft, id: "new" };
   workouts.push(workout);
   return route.fulfill({ status: 201, json: { workout } });
  }
  if (path === "/api/health/workouts/swim" && method === "PATCH") {
   const draft = request.postDataJSON();
   edits.push(draft);
   Object.assign(earlier, draft);
   return route.fulfill({ json: { workout: earlier } });
  }
  errors.push(`Unexpected request: ${method} ${path}`);
  return route.abort();
 });
 try {
  const path = `${smokeOrigin(server)}/app/spheres/health?tab=sport`;
  await page.goto(`${path}&sportView=lists`);
  const article = page.getByRole("article", { name: "Спорт", exact: true });
  const empty = article.getByRole("button", { name: "Записать тренировку: 2026-11-06", exact: true });
  const active = article.locator('[data-list-tile][aria-pressed="true"]');
  const rail = article.locator(".daily-todo__ribbon");
  await empty.waitFor();
  assert.equal(await article.getByRole("tablist").count(), 0);
  await page.evaluate(() => document.fonts.ready);
  await assertGeometry(page, `sport ${width}×${height}`);
  if (mobile) {
   assert.equal(await rail.count(), 0);
   const row = article.getByRole("group", { name: "День тренировки", exact: true });
   assert.equal(await row.getByRole("button").count(), 4);
   const controls = await row.getByRole("button").evaluateAll(nodes => nodes.map(node => {
    const { top, width, height } = node.getBoundingClientRect();
    return { top, width, height };
   }));
   assert(controls.every(({ top, height }) => top === controls[0].top && height === 48));
   assert([0, 2, 3].every(index => controls[index].width === 48));
   await row.getByRole("button", { name: /^День тренировки:/ }).click();
   await page.getByRole("heading", { name: "День тренировки", exact: true }).waitFor();
   await page.goBack();
   await waitForTrackerReturn(page);
  } else {
   const [tile, ribbon] = await Promise.all([active.boundingBox(), rail.boundingBox()]);
   assert.deepEqual([tile.width, tile.height], [130, 100]);
   assert(Math.abs(ribbon.width - width) < 1 && Math.abs(ribbon.x) < 1);
   await active.press("ArrowLeft");
   await article.getByRole("heading", { name: "Вечерняя пробежка", exact: true }).waitFor();
   assert.match(await active.getAttribute("aria-description"), /Есть тренировки/);
   assert.equal(await active.evaluate(node => node === document.activeElement), true);
   await active.press("Home");
   await empty.waitFor();
  }
  if ([390, 1440].includes(width)) await page.screenshot({ path: `${output}/sport-${width}x${height}-${dark ? "dark" : "light"}.png`, fullPage: true });
  if (mobile) await article.getByRole("button", { name: "Предыдущий день" }).click(); else await active.press("ArrowLeft");
  await article.getByRole("heading", { name: "Вечерняя пробежка", exact: true }).waitFor();
  assert.deepEqual(await article.locator(".wish-card h3").allTextContents(), ["Тренировка в бассейне", "Вечерняя пробежка"]);
  const add = article.getByRole("button", { name: "Записать тренировку", exact: true });
  await add.press("Enter");
  const title = page.getByRole("textbox", { name: "Название", exact: true });
  await title.fill("Черновик");
  assert.equal(await page.getByRole("heading", { name: "Записать тренировку" }).count(), 1);
  assert.equal(await page.getByRole("button", { name: /^Дата:/ }).count(), 0);
  assert.equal(await page.getByRole("combobox", { name: "Список", exact: true }).count(), 0);
  const formGeometry = await title.evaluate(node => {
   const form = node.form;
   const actions = form.querySelector("[data-slot='drawer-footer'], [data-native-form-actions]");
   const scrollport = node.closest('[data-slot="scroll-area-viewport"]');
   return {
    native: Boolean(form.closest("[data-mobile-form-page]")),
    separateActions: scrollport ? !scrollport.contains(actions) : Boolean(actions),
    height: form.querySelector('button[type="submit"]').getBoundingClientRect().height,
    actionPaint: getComputedStyle(actions).backgroundColor,
   };
  });
  assert.deepEqual(formGeometry, { native: mobile, separateActions: true, height: 48, actionPaint: "rgba(0, 0, 0, 0)" });
  if (mobile) await page.goBack(); else await page.keyboard.press("Escape");
  await title.waitFor({ state: "hidden" });
  await waitForTrackerReturn(page);
  assert.equal(requests.length, 0);
  await add.click();
  assert.equal(await title.inputValue(), "");
  await title.fill("Йога вечером");
  const save = page.getByRole("button", { name: "Сохранить", exact: true });
  await save.click();
  await page.getByText("Повторите сохранение тренировки", { exact: true }).waitFor();
  assert.equal(await title.inputValue(), "Йога вечером");
  await save.click();
  await waitForTrackerReturn(page);
  await article.getByRole("heading", { name: "Йога вечером" }).waitFor();
  assert.deepEqual(requests.map(({ workoutOn }) => workoutOn), ["2026-11-05", "2026-11-05"]);
  assert.equal(new URL(page.url()).searchParams.get("date"), "2026-11-05");
  await page.reload();
  await article.getByRole("heading", { name: "Йога вечером" }).waitFor();
  await article.getByRole("button", { name: "Открыть тренировку «Тренировка в бассейне»", exact: true }).click();
  assert.equal(await title.inputValue(), "Тренировка в бассейне");
  await page.getByRole("button", { name: /^Дата:/ }).waitFor();
  assert.equal(await page.getByRole("combobox", { name: "Список", exact: true }).count(), 0);
  await title.fill("Утренняя тренировка в бассейне");
  await page.getByRole("button", { name: "Сохранить изменения", exact: true }).click();
  await title.waitFor({ state: "hidden" });
  await waitForTrackerReturn(page);
  await article.getByRole("heading", { name: "Утренняя тренировка в бассейне", exact: true }).waitFor();
  assert.deepEqual(edits.map(({ listId, workoutOn }) => ({ listId, workoutOn })), [{ listId: "pool", workoutOn: "2026-11-05" }]);
  await article.getByRole("button", { name: "Действия: Утренняя тренировка в бассейне", exact: true }).click();
  const menu = page.getByRole("menu");
  const remove = menu.getByRole("menuitem", { name: "Удалить", exact: true });
  await remove.waitFor();
  assert.deepEqual(await menu.getByRole("menuitem").allTextContents(), ["Удалить"]);
  await remove.click();
  const confirmation = page.getByRole("alertdialog");
  await confirmation.getByRole("button", { name: "Отмена", exact: true }).click();
  await confirmation.waitFor({ state: "hidden" });
  await page.goto(`${path}&readonly&date=2026-11-05`);
  await article.getByRole("heading", { name: "Йога вечером" }).waitFor();
  assert.equal(await article.getByRole("button", { name: /^(Записать|Открыть) тренировку/ }).count(), 0);
  assert.equal(await article.getByRole("button", { name: /^Действия:/ }).count(), 0);
  assert.equal(await article.locator("[data-card-drag-trigger]").count(), 0);
  if (mobile) assert.equal(await article.getByRole("group", { name: "День тренировки", exact: true }).getByRole("button").count(), 3);
  assert.deepEqual(errors, []);
  console.log(`PASS sport ${width}×${height} ${dark ? "dark" : "light"}: day selection, legacy URL, draft, edit, retry, reload and read-only`);
 } finally { await context.close(); }
}

async function checkSleepQualitySelect(page, width, height) {
 const trigger = page.getByRole("combobox", { name: "Качество сна", exact: true });
 const popup = page.locator('[data-slot="select-content"][data-open]');
 for (const dark of [true, false]) {
  await page.evaluate(dark => document.documentElement.classList.toggle("dark", dark), dark);
  await trigger.click();
  await popup.getByRole("option", { name: "Хорошо", exact: true }).waitFor();
  const geometry = await popup.evaluate(async element => {
   await Promise.allSettled(element.getAnimations().map(animation => animation.finished));
   const box = element.getBoundingClientRect();
   const field = document.querySelector('[data-slot="select-trigger"][aria-expanded="true"]');
   const fieldBox = field.getBoundingClientRect();
   const labelStart = field.querySelector('[data-slot="select-value"]').getBoundingClientRect().left;
   const chevronEnd = field.querySelector("svg").getBoundingClientRect().right;
   const check = element.querySelector('[aria-selected="true"] svg').getBoundingClientRect();
   const rows = [...element.querySelectorAll('[role="option"]')].map(row => {
    const bounds = row.getBoundingClientRect();
    return { inset: bounds.left - box.left, height: bounds.height, labelStart: row.firstElementChild.getBoundingClientRect().left };
   });
   return { rows, labelStart, chevronEnd, checkEnd: check.right, checkWidth: check.width,
    widthDiff: box.width - fieldBox.width, visible: box.left >= 0 && box.right <= innerWidth + 1 && box.top >= 0 && box.bottom <= innerHeight + 1 };
  });
  assert.equal(geometry.rows.length, 5);
  assert(geometry.rows.every(row => Math.abs(row.inset - 5) < 1 && Math.abs(row.labelStart - geometry.labelStart) < 1 && row.height === 48),
   `Sleep select options must match the field inset: ${JSON.stringify(geometry)}`);
  assert.equal(geometry.checkWidth, 20);
  assert(Math.abs(geometry.checkEnd - geometry.chevronEnd) < 1, `Check and chevron must share the same trailing inset: ${JSON.stringify(geometry)}`);
  assert(Math.abs(geometry.widthDiff) < 1 && geometry.visible, `Sleep select must match the field and stay inside the viewport: ${JSON.stringify(geometry)}`);
  if ([390, 1440].includes(width)) {
   await page.screenshot({ path: `${output}/sleep-quality-${width}x${height}-${dark ? "dark" : "light"}.png` });
  }
  await page.keyboard.press("Escape");
  await popup.waitFor({ state: "hidden" });
  assert.equal((await trigger.locator('[data-slot="select-value"]').textContent()).trim(), "Хорошо");
 }
 await page.evaluate(() => document.documentElement.classList.add("dark"));
}

async function checkSleepCalendar(page, article, width, height) {
 const mobile = width < 768;
 const day = article.locator('[data-sleep-day]');
 const activeTile = article.locator('[data-list-tile][aria-pressed="true"]');
 const dateButton = article.getByRole('button', { name: /^День сна:/ });
 const closeForm = page.getByRole('button', { name: mobile ? 'Назад' : 'Закрыть запись', exact: true });
 const save = page.getByRole('button', { name: 'Сохранить', exact: true });
 const notes = page.getByLabel('Заметки', { exact: true });
 const previous = () => mobile ? article.getByRole('button', { name: 'Предыдущий день', exact: true }).click() : activeTile.press('ArrowLeft');
 const next = () => mobile ? article.getByRole('button', { name: 'Следующий день', exact: true }).click() : activeTile.press('ArrowRight');
 const currentDate = () => day.getAttribute('data-sleep-day');
 const today = await currentDate();
 const readUrlDate = () => new URL(page.url()).searchParams.get('date');
 await article.getByText('7 ч 45 мин', { exact: true }).waitFor();
 assert.equal(await article.getByText('Прошлая ночь', { exact: true }).count(), 0);
 await assertGeometry(page, `${width} sleep calendar`);
 if (mobile) {
  assert.equal(await article.locator('.daily-todo__ribbon').count(), 0);
  const toolbar = article.getByRole('group', { name: 'День сна', exact: true });
  await toolbar.getByRole('button', { name: 'Записать сон', exact: true }).waitFor();
  assert.equal(await toolbar.getByRole('button').count(), 4);
 } else {
  const tile = await activeTile.boundingBox();
  const ribbon = await article.locator('.daily-todo__ribbon').boundingBox();
  assert.equal(tile.width, 130); assert.equal(tile.height, 100);
  assert(Math.abs(tile.x + tile.width / 2 - ribbon.x - ribbon.width / 2) < 1, 'Selected tile is centered');
  if (width <= 820) {
   assert(Math.abs(ribbon.x) < 1 && Math.abs(ribbon.width - width) < 1, 'Ribbon reaches both screen edges');
  }
  assert.match(await activeTile.getAttribute('aria-description'), /Есть запись сна/);
  const add = article.getByRole('button', { name: 'Записать сон', exact: true });
  const button = await add.evaluate(node => { const css = getComputedStyle(node); return [css.paddingLeft, css.paddingRight, node.offsetHeight]; });
  assert.deepEqual(button, ['24px', '24px', 48]);
 }
 await page.screenshot({ path: `${output}/sleep-calendar-${width}x${height}.png`, fullPage: true });
 await previous();
 await article.getByText('Прошлая ночь', { exact: true }).waitFor();
 const yesterday = await currentDate();
 assert(yesterday < today);
 assert.equal(readUrlDate(), yesterday);
 assert.equal(await article.getByText('Спокойный сон', { exact: true }).count(), 0);
 await page.reload();
 await article.getByText('Прошлая ночь', { exact: true }).waitFor();
 assert.equal(await currentDate(), yesterday, 'A selected past day survives reload');
 await article.getByRole('button', { name: 'Открыть запись сна: 14:00 — 14:45', exact: true }).click();
 assert.equal(await notes.inputValue(), 'Дневной сон');
 assert.equal(await page.getByRole('button', { name: /^Дата пробуждения:/ }).count(), 0);
 await checkSleepQualitySelect(page, width, height);
 await notes.fill('Обновлённый сон');
 await save.click();
 await page.getByText('Проверка ошибки: черновик сохранён', { exact: true }).waitFor();
 assert.equal(await notes.inputValue(), 'Обновлённый сон');
 await save.click();
 await waitForTrackerReturn(page);
 await article.getByText('Обновлённый сон', { exact: true }).waitFor();
 await article.getByText('Прошлая ночь', { exact: true }).waitFor();
 assert.equal(readUrlDate(), yesterday);
 await previous();
 await article.getByText('Как вы спали?', { exact: true }).waitFor();
 const emptyDay = await currentDate();
 const emptyAction = article.getByRole('button', { name: `Записать сон: ${emptyDay}`, exact: true });
 await emptyAction.hover();
 assert(await emptyAction.evaluate(button => {
  const frame = button.parentElement.querySelector('[data-empty-state]');
  const shape = node => {
   const box = node.getBoundingClientRect();
   const style = getComputedStyle(node);
   return [box.x, box.y, box.width, box.height, style.borderTopLeftRadius, style.borderTopRightRadius, style.borderBottomLeftRadius, style.borderBottomRightRadius];
  };
  const bounds = shape(frame);
  return shape(button).every((value, index) => value === bounds[index]);
 }), 'Sleep hover surface must follow the dashed frame at all four corners');
 assert(emptyDay < yesterday);
 if (mobile) {
  await dateButton.click();
  await page.getByRole('heading', { name: 'День сна', exact: true }).waitFor();
  await page.goBack();
  await waitForTrackerReturn(page);
  assert.equal(readUrlDate(), emptyDay, 'Back cancels the date picker');
  await article.getByRole('group', { name: 'День сна', exact: true }).getByRole('button', { name: 'Записать сон', exact: true }).click();
 } else {
  assert.doesNotMatch(await activeTile.getAttribute('aria-description'), /Есть запись сна/);
  await article.getByRole('button', { name: `Записать сон: ${emptyDay}`, exact: true }).click();
 }
 await notes.fill('Не сохранено');
 if (mobile) await page.goBack(); else await closeForm.click();
 await notes.waitFor({ state: 'hidden' });
 await waitForTrackerReturn(page);
 assert.equal(readUrlDate(), emptyDay, 'Cancelling the entry preserves its selected day');
 await article.getByRole('button', { name: `Записать сон: ${emptyDay}`, exact: true }).click();
 assert.equal(await notes.inputValue(), '');
 await notes.fill('Запись за выбранный день');
 await save.click();
 await waitForTrackerReturn(page);
 await article.getByText('Запись за выбранный день', { exact: true }).waitFor();
 assert.equal(readUrlDate(), emptyDay);
 if (!mobile) assert.match(await activeTile.getAttribute('aria-description'), /Есть запись сна/);
 await next();
 await article.getByText('Обновлённый сон', { exact: true }).waitFor();
 assert.equal(await article.getByText('Запись за выбранный день', { exact: true }).count(), 0);
 if (mobile) {
  await dateButton.click();
  const calendar = page.getByRole('region', { name: 'День сна', exact: true });
  const [year, month, date] = emptyDay.split('-');
  await calendar.locator(`button[data-day="${date}.${month}.${year}"]`).click();
  await waitForTrackerReturn(page);
  await article.getByText('Запись за выбранный день', { exact: true }).waitFor();
  assert.equal(readUrlDate(), emptyDay);
 } else {
  await activeTile.press('Home');
  await article.getByText('Спокойный сон', { exact: true }).waitFor();
  assert.equal(readUrlDate(), null, 'Home restores today');
 }
 await page.goto(`${smokeOrigin(server)}/app/spheres/health?tab=sleep&readonly=1&date=${yesterday}`);
 await article.getByText('Прошлая ночь', { exact: true }).waitFor();
 assert.equal(await article.getByRole('button', { name: /^(Записать сон|Открыть запись сна)/ }).count(), 0);
 await previous();
 await article.getByText('Нет записей о сне', { exact: true }).waitFor();
 if (mobile) {
  const readonlyRow = article.getByRole('group', { name: 'День сна', exact: true });
  const row = await readonlyRow.boundingBox();
  const nextDay = await readonlyRow.getByRole('button', { name: 'Следующий день', exact: true }).boundingBox();
  assert(Math.abs(nextDay.x + nextDay.width - row.x - row.width) < 1, 'Read-only navigation uses the full width without an empty add slot');
 }
 await assertGeometry(page, `${width} read-only sleep`);
 console.log(`PASS sleep calendar ${width}x${height}: shared navigation, date URL and reload, multi-entry edit/retry, historical creation, cancel/Back, read-only and geometry`);
}

async function checkNutritionTodo(page, article, width, height) {
 const footer = article.locator('.daily-todo__footer');
 const composer = article.getByRole('textbox', { name: 'Новый приём пищи на этот день', exact: true });
 const assertPinned = () => footer.evaluate(node => {
  const rect = node.getBoundingClientRect();
  const { backgroundColor, boxShadow, backdropFilter } = getComputedStyle(node);
  const input = node.querySelector('.daily-todo__composer-input');
  const end = (visualViewport?.offsetTop ?? 0) + (visualViewport?.height ?? innerHeight);
  return { pinned: Math.abs(rect.bottom - end) <= 1 && rect.top >= 0, backgroundColor, boxShadow, backdropFilter, input: getComputedStyle(input).backgroundColor };
 }).then(({ pinned, backgroundColor, boxShadow, backdropFilter, input }) => {
  assert(pinned, `${width}×${height}: footer must reach the viewport bottom`);
  assert.equal(backgroundColor, 'rgba(0, 0, 0, 0)');
  assert.equal(boxShadow, 'none');
  assert.equal(backdropFilter, 'none');
  assert.notEqual(input, backgroundColor, 'Only the input group paints over the rows');
 });
 await assertGeometry(page, `${width} nutrition checklist`);
 if (width < 768) {
  assert.equal(await article.locator('.daily-todo__ribbon').count(), 0);
  await article.getByRole('button', { name: 'Добавить приём пищи', exact: true }).waitFor();
  assert.equal(await composer.count(), 0);
 } else {
  const day = await article.locator('[data-list-tile][aria-pressed="true"]').boundingBox();
  assert.equal(day.width, 130); assert.equal(day.height, 100);
  await assertPinned();
 }
 await article.getByRole('checkbox', { name: 'Съедено: Омлет и овощи', exact: true }).waitFor();
 assert.equal(await article.locator('.daily-todo__overview').count(),0,'Removed nutrition overview must not reserve space');
 assert.equal(await article.locator('[aria-label="Итоги питания"]').count(), 0, 'Nutrition has no daily totals summary');
 assert.equal(await article.getByText('Итоги по отмеченным приёмам пищи', { exact: true }).count(), 0);
 const checkbox = article.getByRole('checkbox', { name: 'Съедено: Омлет и овощи', exact: true });
 assert(await checkbox.isChecked(), 'Legacy logged meals count as eaten');
 await checkbox.click();
 await article.getByText('Проверка ошибки: черновик сохранён', { exact: true }).waitFor();
 assert(await checkbox.isChecked(), 'Failed completion writes retain the previous checkbox');
 await checkbox.click();
 await article.locator('section[aria-label="Запланировано"]').getByRole('checkbox', { name: 'Съедено: Омлет и овощи', exact: true }).waitFor();
 assert(!(await checkbox.isChecked()));
 await checkbox.click();
 await article.locator('section[aria-label="Съедено"]').getByRole('checkbox', { name: 'Съедено: Омлет и овощи', exact: true }).waitFor();
 assert(await checkbox.isChecked());
 await page.screenshot({ path: `${output}/nutrition-todo-${width}x${height}.png` });
 if (width < 768) {
  await article.getByRole('button', { name: 'Предыдущий день', exact: true }).click();
  await article.getByText('Нет записей о питании', { exact: true }).waitFor();
  assert(new URL(page.url()).searchParams.has('date'));
  await article.getByRole('button', { name: 'Следующий день', exact: true }).click();
 } else {
  await article.locator('[data-list-tile][aria-pressed="true"]').press('ArrowLeft');
  await article.getByText('Нет записей о питании', { exact: true }).waitFor();
  await assertPinned();
  assert(new URL(page.url()).searchParams.has('date'));
  await article.locator('[data-list-tile][aria-pressed="true"]').press('ArrowRight');
 }
 await checkbox.waitFor();
 await page.reload();
 await article.getByRole('button', { name: /^Редактировать приём пищи:/ }).click();
 await page.getByLabel('Заметки', { exact: true }).fill('Черновик питания');
 if (width < 768) {
  await page.getByRole('button', { name: /^Дата приёма пищи:/ }).click();
  await page.getByRole('heading', { name: 'Дата приёма пищи', exact: true }).waitFor();
  await page.goBack();
  await page.getByLabel('Заметки', { exact: true }).waitFor();
 }
 await page.getByRole('button', { name: 'Сохранить', exact: true }).click();
 await page.getByText('Проверка ошибки: черновик сохранён', { exact: true }).waitFor();
 assert.equal(await page.getByLabel('Заметки', { exact: true }).inputValue(), 'Черновик питания');
 await page.getByRole('button', { name: 'Сохранить', exact: true }).click();
 await article.getByText('Черновик питания', { exact: true }).waitFor();
 await waitForTrackerReturn(page);
 await article.getByRole('button', { name: /^Удалить:/ }).click();
 await page.getByRole('button', { name: 'Отмена', exact: true }).click();
 await article.getByRole('button', { name: /^Удалить:/ }).click();
 await page.getByRole('alertdialog').getByRole('button', { name: 'Удалить', exact: true }).click();
 await article.getByText('Нет записей о питании', { exact: true }).waitFor();
 await page.goto(`${smokeOrigin(server)}/app/spheres/health?tab=nutrition&readonly=1`);
 await article.waitFor();
 assert(await checkbox.isDisabled());
 assert.equal(await article.getByRole('button', { name: /^Удалить:|^Добавить/ }).count(), 0);
 await page.goto(`${smokeOrigin(server)}/app/spheres/health?tab=nutrition&empty=1`);
 await article.getByRole('button', { name: 'Добавить приём пищи', exact: true }).click();
 await page.getByLabel('Блюдо или продукты', { exact: true }).fill('Новый приём пищи');
 assert(!(await page.getByRole('checkbox', { name: 'Приём пищи состоялся', exact: true }).isChecked()));
 await page.getByRole('button', { name: 'Сохранить', exact: true }).click();
 await page.getByText('Проверка ошибки: черновик сохранён', { exact: true }).waitFor();
 await page.getByRole('button', { name: 'Сохранить', exact: true }).click();
 await article.getByRole('checkbox', { name: 'Съедено: Новый приём пищи', exact: true }).waitFor();
 await waitForTrackerReturn(page);
 assert(!(await article.locator('section[aria-label="Запланировано"]').getByRole('checkbox', { name: 'Съедено: Новый приём пищи', exact: true }).isChecked()));
 if (width >= 768) {
  await composer.fill('Быстрый перекус'); await composer.press('Enter');
  await article.getByRole('checkbox', { name: 'Съедено: Быстрый перекус', exact: true }).waitFor();
  assert.equal(await composer.inputValue(), '');
 }
 await assertGeometry(page, `${width} nutrition final`);
 if (width >= 768) {
  await page.goto(`${smokeOrigin(server)}/app/spheres/health?tab=nutrition&many=1`);
  const last = article.locator('[data-meal-id="meal-25"]');
  await last.waitFor();
  await assertPinned();
  await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }));
  assert(await page.evaluate(() => scrollY > 0), 'Long meal list scrolls the document');
  await assertPinned();
  const lastBox = await last.boundingBox();
  assert(lastBox.y + lastBox.height <= (await footer.boundingBox()).y, 'Last meal scrolls fully above the footer');
  await composer.fill('Черновик перекуса'); await composer.press('Enter');
  await article.getByText('Проверка ошибки: черновик сохранён', { exact: true }).waitFor();
  assert.equal(await composer.inputValue(), 'Черновик перекуса');
  await assertPinned();
  await composer.press('Enter');
  await article.getByRole('checkbox', { name: 'Съедено: Черновик перекуса', exact: true }).waitFor();
  await assertPinned();
  if (width === 820) {
   await composer.focus();
   await page.evaluate(() => {
    Object.defineProperty(visualViewport, 'height', { configurable: true, value: 460 });
    Object.defineProperty(visualViewport, 'offsetTop', { configurable: true, value: 24 });
    visualViewport.dispatchEvent(new Event('resize'));
   });
   await page.waitForFunction(() => document.documentElement.hasAttribute('data-overlay-keyboard'));
   await assertPinned();
  }
 }
 console.log(`PASS nutrition To Do ${width}x${height}: shared ribbon/mobile row, checkbox failure/retry and planned/eaten grouping, no daily summary, date URL, edit/draft/date Back, delete, read-only, planned creation and quick composer`);
}
