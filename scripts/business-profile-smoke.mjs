import assert from "node:assert/strict";
import { createServer } from "vite";
import { chromium } from "playwright-core";
import { browserLaunchOptions } from "./browser-runtime.mjs";
import { listenSmokeServer, smokeOrigin } from "./smoke-server.mjs";
import { APP_BUSINESS_ACCESS_PATH, APP_ORDERS_PATH } from "../src/modules/shell/app-routing.js";
import { BOOKING_CALENDAR_PATH } from "../shared/modules/calendar/booking-calendar.js";

const salesOnly = process.argv.includes("--sales-only");
const announcementsOnly = process.argv.includes("--announcements-only");
const storefrontOnly = process.argv.includes("--storefront-only");
const rolloutStoreOnly = process.argv.includes("--rollout-store-only");
const profileSectionsOnly = process.argv.includes("--profile-sections-only");
const cover = { name: "cover.png", mimeType: "image/png", buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAgAAAAGCAIAAABxZ0isAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAEUlEQVQImWOo6D6IFTEMpAQAyI5UwfdZU4cAAAAASUVORK5CYII=", "base64") };
const cacheDir = announcementsOnly ? "node_modules/.vite-announcements-entry" : salesOnly ? "node_modules/.vite-wish-sales" : "node_modules/.vite-business-profile";
const server = await createServer({ cacheDir, server: { host: "127.0.0.1", port: 0, hmr: false, watch: null }, plugins: [{
  name: "business-profile-fixture", configureServer(vite) {
    vite.middlewares.use(async (req, res, next) => {
      if (!req.url.startsWith("/__business-profile")) return next();
      res.setHeader("Content-Type", "text/html");
      res.end(await vite.transformIndexHtml(req.url, '<!doctype html><html class="dark"><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/scripts/fixtures/gift-cards.jsx"></script></body></html>'));
    });
  },
}] });
await listenSmokeServer(server);
const browser = await chromium.launch(browserLaunchOptions());
async function revealInPageScroll(control) {
  await control.evaluate(node => {
    node.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
    const box = node.getBoundingClientRect();
    const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    if (node.contains(hit)) return;
    const fixedControls = [...document.querySelectorAll(
      ".global-app-chrome button, .global-app-chrome a, .planning-fab-controls button, [data-add-fab] button",
    )].map(item => item.getBoundingClientRect())
      .filter(item => item.height && item.left < box.right && item.right > box.left)
      .sort((a, b) => a.top - b.top);
    const gaps = [];
    let top = 0;
    for (const fixed of fixedControls) {
      if (fixed.top - top >= box.height) gaps.push([top, fixed.top]);
      top = Math.max(top, fixed.bottom);
    }
    if (innerHeight - top >= box.height) gaps.push([top, innerHeight]);
    const [start, end] = gaps.sort(([a, b], [c, d]) => (d - c) - (b - a))[0];
    window.scrollBy({ top: box.top + box.height / 2 - (start + end) / 2, behavior: "instant" });
  });
}

async function snippetAppearance(card) {
  await card.waitFor();
  await card.page().evaluate(() => document.fonts.ready);
  return card.evaluate((node) => {
    const styles = (selector, properties) => {
      const style = getComputedStyle(selector ? node.querySelector(selector) : node);
      return properties.map((property) => style.getPropertyValue(property));
    };
    return {
      card: styles(null, ["background-color", "border-top-width", "border-radius", "box-shadow"]),
      cover: styles(".wish-card__image", ["aspect-ratio", "border-radius", "background-color"]),
      body: styles(".wish-card__body", ["padding", "min-height"]),
      title: styles(".wish-card__title", ["font-family", "font-size", "line-height", "font-weight", "margin", "text-overflow"]),
      price: styles(".wish-card__top > span", ["font-family", "font-size", "line-height", "color"]),
    };
  });
}

async function assertStorefrontIdentityCentered(page, label) {
  const hero = page.locator("[data-storefront-profile]").first();
  await hero.waitFor();
  const geometry = await hero.evaluate((node) => {
    const rect = (element) => {
      const value = element?.getBoundingClientRect();
      return value && { left: value.left, right: value.right, centerX: value.left + value.width / 2 };
    };
    const identity = node.querySelector(":scope > .wishes-page__identity");
    const avatar = identity?.querySelector('[data-slot="avatar"]');
    const image = avatar?.querySelector('[data-slot="avatar-image"], [data-company-logo]');
    return {
      hero: rect(node),
      identity: rect(identity),
      avatar: rect(avatar),
      imagePosition: image ? getComputedStyle(image).objectPosition : null,
    };
  });
  assert(geometry.hero && geometry.identity && geometry.avatar, `${label} is missing its storefront identity`);
  assert(Math.abs(geometry.avatar.centerX - geometry.hero.centerX) <= 1, `${label} avatar or company logo is not centered in the storefront header`);
  assert(Math.abs(geometry.identity.centerX - geometry.hero.centerX) <= 1, `${label} storefront identity is not centered in its header`);
  if (geometry.imagePosition !== null) assert.equal(geometry.imagePosition, "50% 50%", `${label} image content is not centered inside the avatar or logo frame`);
}

async function checkRolloutStore(width, height, centeringOnly = false) {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: width < 768 ? 3 : 1 });
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.route("**/api/**", route => { errors.push("Real API request forbidden"); return route.abort(); });
  const fixture = `${smokeOrigin(server)}/__business-profile?store-only`;
  const cats = page.locator(".cat-store-card");
  const orders = page.getByRole("button", { name: "Заказы", exact: true });
  const checkLayoutAndSource = async () => {
    await assertStorefrontIdentityCentered(page, `Rollapp store ${width}x${height}`);
    assert.equal(await orders.count(), 0);
    assert(await page.locator(".cat-store-page").evaluate(node => node.scrollWidth <= node.clientWidth + 1));
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    assert.equal(await page.getByText(/Товар участника|Товар мастерской|Витрина продавца|Айтемов продавцов/).count(), 0);
    assert.deepEqual(await page.evaluate(() => giftHarness.reads.filter(path => path.startsWith("/wishlist-business/"))), []);
    assert.deepEqual(await page.evaluate(() => giftHarness.calls), []);
  };
  try {
    await page.goto(fixture, { waitUntil: "domcontentloaded", timeout: 90_000 });
    await cats.first().waitFor();
    if (centeringOnly) {
      await assertStorefrontIdentityCentered(page, `Rollapp store ${width}x${height}`);
      await page.goto(`${fixture}&business=studio`, { waitUntil: "domcontentloaded", timeout: 90_000 });
      await cats.first().waitFor();
      await assertStorefrontIdentityCentered(page, `Rollapp business store ${width}x${height}`);
      await page.goto(`${fixture}=food`, { waitUntil: "domcontentloaded", timeout: 90_000 });
      await page.getByText("В этом разделе магазина пока пусто", { exact: true }).waitFor();
      await assertStorefrontIdentityCentered(page, `empty Rollapp store ${width}x${height}`);
      assert.deepEqual(errors, []);
      console.log(`PASS Rollout store centering ${width}x${height}`);
      return;
    }
    assert.equal(await cats.count(), 6);
    const buy = page.getByRole("button", { name: /Купить «Красный кот»/ });
    await buy.click();
    const checkout = page.getByRole("dialog");
    await checkout.getByRole("button", { name: "Закрыть оформление покупки", exact: true }).click();
    await checkout.waitFor({ state: "hidden" });
    const storeUrl = page.url();
    const ordersDrawer = page.getByRole("dialog", { name: "Заказы", exact: true });
    await page.getByRole("button", { name: /^Редактировать профиль/ }).click();
    await page.getByRole("navigation", { name: "Разделы профиля" }).getByRole("button", { name: "Заказы", exact: true }).click();
    const ordersUrl = new URL(APP_ORDERS_PATH, smokeOrigin(server));
    const storeTab = new URL(storeUrl).searchParams.get("tab");
    if (storeTab) ordersUrl.searchParams.set("tab", storeTab);
    await page.waitForURL(ordersUrl.href);
    await ordersDrawer.getByText("Заказов пока нет", { exact: true }).waitFor();
    await page.goBack();
    await page.waitForURL(storeUrl);
    await ordersDrawer.waitFor({ state: "hidden" });
    await cats.first().waitFor();
    await checkLayoutAndSource();
    await page.screenshot({ path: `/tmp/rollapp-rollout-store-${width}-${height}.png` });

    await page.goto(`${fixture}&business=studio`, { waitUntil: "domcontentloaded", timeout: 90_000 });
    await cats.first().waitFor();
    assert.equal(await cats.count(), 6);
    await checkLayoutAndSource();

    await page.goto(`${fixture}=food`, { waitUntil: "domcontentloaded", timeout: 90_000 });
    await page.getByText("В этом разделе магазина пока пусто", { exact: true }).waitFor();
    assert.equal(await cats.count(), 0);
    await checkLayoutAndSource();
    assert.deepEqual(errors, []);
    console.log(`PASS Rollout store ${width}x${height}`);
  } finally {
    await page.close();
  }
}

async function checkWishSale(width, height) {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: width < 768 ? 3 : 1 });
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.route("**/api/**", route => { errors.push("Real API request forbidden"); return route.abort(); });
  try {
    await page.goto(`${smokeOrigin(server)}/__business-profile?sales`, { waitUntil: "domcontentloaded", timeout: 90_000 });
    const reference = await snippetAppearance(page.locator('[data-group-wish-id="active"]'));
    assert.equal(reference.card[0], "rgba(0, 0, 0, 0)");
    assert.equal(reference.cover[0], "236 / 286");
    const sale = width < 768 ? page.locator("[data-wish-actions] a").filter({ hasText: "Выставить на продажу" }) : page.getByRole("menuitem", { name: "Выставить на продажу" });
    const wishOptions = async (name) => {
      const control = page.getByRole("button", { name: `Опции желания «${name}»` });
      await revealInPageScroll(control);
      await control.click();
    };
    await wishOptions("Кофеварка");
    await page.getByRole(width < 768 ? "button" : "menuitem", { name: "Исполнено", exact: true }).waitFor();
    assert.equal(await sale.count(), 0);
    await page.keyboard.press("Escape");
    await wishOptions("Кофемолка");
    await sale.click();

    const editor = page.locator("[data-wishlist-item-editor]");
    const title = editor.getByRole("combobox", { name: "Название" });
    const description = editor.getByRole("textbox", { name: "Описание" });
    await title.waitFor();
    assert.equal(await title.inputValue(), "Кофемолка");
    assert.equal(await description.inputValue(), "Ручная кофемолка");
    const submit = editor.locator("button[type=submit]");
    assert.equal(await submit.textContent(), "Сохранить скрытым");
    assert.deepEqual(await submit.evaluate(node => [node.offsetHeight, getComputedStyle(node).borderRadius]), [48, "24px"]);
    assert(await editor.locator(".app-drawer-body").evaluate(node => node.scrollWidth <= node.clientWidth + 1));
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    await page.screenshot({ path: `/tmp/rollapp-wish-sale-${width}-${height}.png` });
    if (width < 768) await page.goBack();
    else await editor.getByRole("button", { name: "Закрыть редактор", exact: true }).click();
    await page.waitForFunction(() => !new URLSearchParams(location.search).has("wish") && !new URLSearchParams(location.search).has("formScreen"));
    await page.getByText("Объявлений пока нет").waitFor();
    const salesPage = page.getByRole("region", { name: "Мои продажи · Товары" });
    assert.equal(await salesPage.getByRole("heading", { name: "Мои продажи · Товары" }).count(), 0);
    assert.equal(await salesPage.getByRole("link", { name: /^(Вернуться в Вишлист|Магазин|Объявления)$/ }).count(), 0);
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
    await page.screenshot({ path: `/tmp/rollapp-wish-sales-page-${width}-${height}.png` });
    assert.deepEqual(await page.evaluate(() => giftHarness.calls), []);

    await page.goBack();
    await page.getByRole("button", { name: "Открыть желание «Кофемолка»" }).click();
    const wishActions = page.locator("[data-slot=wish-actions]");
    await wishActions.waitFor();
    assert.equal(await page.getByRole("dialog", { name: "Редактирование желания «Кофемолка»", exact: true }).count(), 0, "Authored wish opened its editor before details");
    await wishActions.getByRole("button", { name: "Опции желания «Кофемолка»" }).click();
    await page.getByRole(width < 768 ? "button" : "menuitem", { name: "Редактировать", exact: true }).click();
    const wishEditor = page.getByRole("dialog", { name: "Редактирование желания «Кофемолка»", exact: true });
    await wishEditor.waitFor();
    await wishEditor.getByRole("button", { name: "Закрыть", exact: true }).click();
    await wishEditor.waitFor({ state: "hidden" });
    await page.evaluate(() => {
      history.pushState({}, "", "/owner/wishes/fulfilled");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    await page.locator("[data-slot=wish-actions]").waitFor();
    await page.locator("[data-slot=wish-actions]").getByRole("button", { name: "Опции желания «Кофемолка»" }).click();
    await sale.click();
    await title.waitFor();
    const price = editor.getByRole("textbox", { name: "Цена с валютой" });
    await price.fill("3 500 ₽");
    await submit.click();
    await editor.getByText(/Ответ сервера потерян/).waitFor();
    assert.equal(await price.inputValue(), "3 500 ₽");
    await submit.click();
    await editor.waitFor({ state: "hidden" });
    const card = page.getByRole("button", { name: "Открыть «Кофемолка»", exact: true });
    await card.waitFor();
    assert.equal(await card.count(), 1);
    assert.deepEqual(await page.evaluate(() => giftHarness.calls.map(call => call.payload.wishId)), ["fulfilled", "fulfilled"]);
    const saleSnippet = card.locator("..");
    assert.deepEqual(await snippetAppearance(saleSnippet), reference, "Sales must use the Wishlist appearance");
    await card.click();
    await editor.getByRole("switch", { name: "Опубликовать объявление" }).click();
    await submit.click();
    await editor.waitFor({ state: "hidden" });
    await card.waitFor();
    assert.equal(await page.evaluate(() => giftHarness.sales[0].active), true);
    await card.click();
    await editor.getByRole("button", { name: "Отметить как продано", exact: true }).click();
    const soldDialog = page.getByRole("alertdialog", { name: "Отметить карточку как проданную?" });
    await soldDialog.getByRole("button", { name: "Отметить как продано", exact: true }).click();
    await editor.waitFor({ state: "hidden" });
    await salesPage.getByText("Продано", { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => giftHarness.sales[0].active), false);
    assert.equal(await page.evaluate(() => giftHarness.sales[0].sold), true);
    assert.equal(await card.count(), 0);
    await salesPage.getByRole("button", { name: "Добавить товар", exact: true }).waitFor();
    await page.goBack();
    await page.getByText("Продано", { exact: true }).first().waitFor();
    await page.locator("[data-slot=wish-actions]").getByRole("button", { name: "Опции желания «Кофемолка»" }).click();
    assert.equal(await page.getByText("Изменить объявление", { exact: true }).count(), 0);
    await page.getByRole(width < 768 ? "button" : "menuitem", { name: "Загадать ещё раз", exact: true }).waitFor();
    await page.keyboard.press("Escape");
    await page.goto(`${smokeOrigin(server)}/__business-profile?sale-buyer=owner`);
    await page.getByRole("button", { name: "Открыть «Товар участника»" }).click();
    await page.getByRole("link", { name: "Страница продавца · Владелец" }).waitFor();
    assert.equal(await page.getByRole("button", { name: "Написать продавцу" }).count(), 0);
    await page.goto(`${smokeOrigin(server)}/__business-profile?sale-buyer`);
    await page.getByRole("button", { name: "Открыть «Товар участника»" }).click();
    await page.getByRole("button", { name: "Написать продавцу" }).click();
    await page.getByRole("region", { name: "Переписка с Получатель подарочной карты" }).waitFor();
    assert.equal(new URL(page.url()).pathname, "/app/wishes/listings");
    assert.equal(new URL(page.url()).searchParams.has("formScreen"), width < 768);
    if (width < 768) await page.goBack();
    else await page.getByRole("button", { name: "Закрыть сообщения" }).click();
    await page.getByRole("button", { name: "Открыть «Товар участника»" }).waitFor();
    assert.deepEqual(await page.evaluate(() => giftHarness.calls), [
      { path: "/messenger/conversations", payload: { participantId: "friend" } },
    ]);
    assert.deepEqual(errors, []);
    console.log(`PASS wish sale ${width}x${height}`);
  } finally {
    await page.close();
  }
}
async function checkDirectSale(width, height) {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: width < 768 ? 3 : 1 });
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.route("**/api/**", route => { errors.push("Real API request forbidden"); return route.abort(); });
  try {
    await page.goto(`${smokeOrigin(server)}/__business-profile?sales=direct`, { waitUntil: "domcontentloaded", timeout: 90_000 });
    const add = page.getByRole("button", { name: "Добавить товар", exact: true });
    await add.waitFor();
    assert.deepEqual(await add.evaluate(node => {
      const css = getComputedStyle(node);
      return [node.offsetWidth, node.offsetHeight, parseFloat(css.borderRadius), Boolean(node.closest("[data-add-fab]"))];
    }), [48, 48, 24, true]);
    if (width < 768) {
      assert(await add.evaluate(node => {
        const bounds = node.getBoundingClientRect();
        const selector = document.querySelector(".mobile-app-navigation .space-select")?.getBoundingClientRect();
        return !selector || bounds.left - selector.right >= 8;
      }), "The floating Add action must have its own slot even with Planning disabled");
    }
    const editor = page.locator("[data-wishlist-item-editor]");
    const title = editor.getByRole("combobox", { name: "Название", exact: true });
    const submit = editor.locator("button[type=submit]");
    const publish = editor.getByRole("switch", { name: "Опубликовать объявление" });
    await add.click();
    await title.waitFor();
    assert.equal(await title.inputValue(), "");
    assert.equal(await publish.getAttribute("aria-checked"), "false");
    assert.equal(await submit.textContent(), "Сохранить скрытым");
    assert.equal(new URL(page.url()).searchParams.has("formScreen"), width < 768);
    assert(await editor.locator(".app-drawer-body").evaluate(node => node.scrollWidth <= node.clientWidth + 1));
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    await page.screenshot({ path: `/tmp/rollapp-direct-sale-${width}-${height}.png` });
    if (width < 768) await page.goBack();
    else await editor.getByRole("button", { name: "Закрыть редактор", exact: true }).click();
    await editor.waitFor({ state: "hidden" });
    await add.click();
    await title.fill("Кофемашина Dedica");
    await title.press("Tab");
    await editor.getByRole("textbox", { name: "Цена с валютой" }).fill("12 900 ₽");
    await editor.getByRole("textbox", { name: "Описание", exact: true }).fill("Готовит эспрессо.");
    await editor.locator("input[type=file]").setInputFiles(cover);
    await editor.getByRole("img", { name: "Предпросмотр обложки" }).waitFor();
    assert.deepEqual(await page.evaluate(() => giftHarness.calls), []);
    await submit.click();
    await editor.getByText(/Фото временно недоступно/).waitFor();
    await submit.click();
    await editor.getByText(/Ответ сервера потерян/).waitFor();
    assert.equal(await title.inputValue(), "Кофемашина Dedica");
    await submit.click();
    await editor.waitFor({ state: "hidden" });
    const card = page.getByRole("button", { name: "Открыть «Кофемашина Dedica»", exact: true });
    const snippet = card.locator("..");
    await snippet.getByText("Скрыт", { exact: true }).waitFor();
    assert.equal(await card.count(), 1);
    const calls = await page.evaluate(() => giftHarness.calls);
    assert.deepEqual(calls.map(call => call.path), ["/uploads/images", "/uploads/images", "/wishlist-business/products/sales", "/wishlist-business/products/sales"]);
    assert.deepEqual(calls[2].payload, calls[3].payload);
    assert.match(calls[2].payload.requestId, /^[0-9a-f-]{36}$/i);
    assert.equal(Object.hasOwn(calls[2].payload, "wishId"), false);
    await card.click();
    await publish.click();
    await submit.click();
    await editor.waitFor({ state: "hidden" });
    await page.waitForURL(url => url.search === "?tab=products");
    // Reload temporarily removes the whole grid. Wait for the published card itself.
    await snippet.getByText("Скрыт", { exact: true }).waitFor({ state: "hidden" });
    assert.equal(await card.count(), 1);
    const publicationCalls = await page.evaluate(() => giftHarness.calls.slice(4));
    const saleId = `wish-sale:manual:${calls[2].payload.requestId}`;
    assert.equal(publicationCalls.length, 1);
    assert.equal(publicationCalls[0].path, `/wishlist-business/products/sales/${encodeURIComponent(saleId)}`);
    assert.equal(publicationCalls[0].payload.active, true);
    assert.deepEqual(errors, []);
    console.log(`PASS direct sale ${width}x${height}`);
  } finally { await page.close(); }
}
async function checkAnnouncementsEntry(width, height) {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: width < 768 ? 3 : 1 });
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.route("**/api/**", route => { errors.push("Real API request forbidden"); return route.abort(); });
  const fixture = `${smokeOrigin(server)}/__business-profile`;
  const board = page.getByRole("article", { name: "Доска объявлений", exact: true });
  const introHeading = page.getByRole("heading", { name: "Доска объявлений", exact: true });
  const backToWishlist = page.getByRole("link", { name: "К Вишлисту", exact: true });
  const announcement = page.getByRole("heading", { name: "Объявление профиля", exact: true });
  try {
    for (const account of ["personal", "seller"]) {
      const owner = account === "seller" ? "&seller&owner" : "";
      await page.goto(`${fixture}?classifieds=home${owner}`);
      const entry = page.getByRole("link", { name: "Доска объявлений", exact: true });
      await entry.waitFor();
      const switcher = page.getByRole("button", { name: "Открыть переключатель сфер" });
      if (await switcher.count()) {
        await switcher.click();
        const services = page.getByRole("navigation", { name: "Сервисы и сферы Rollapp" });
        await services.getByRole("link", { name: "Вишлист", exact: true }).waitFor();
        assert.equal(await services.locator('a[href="/app/classifieds"]').count(), 0);
        await page.keyboard.press("Escape");
        await services.waitFor({ state: "hidden" });
      }
      await revealInPageScroll(entry);
      await entry.click();
      await announcement.waitFor();
      const destination = new URL(page.url());
      assert.equal(await entry.getAttribute("aria-current"), "page");
      assert.equal(await page.getByRole("button", { name: "Добавить объявление" }).count(), 1);

      await page.goto(`${fixture}?classifieds=legacy${owner}`);
      await board.waitFor();
      await announcement.waitFor();
      assert.equal(await introHeading.count(), 0);
      assert.equal(await backToWishlist.count(), 0);
      const legacyDestination = new URL(page.url());
      assert.equal(legacyDestination.pathname, destination.pathname);
      assert.equal(legacyDestination.searchParams.get("publication"), destination.searchParams.get("publication"));
      assert.equal(legacyDestination.searchParams.get("tab") ?? "products", destination.searchParams.get("tab") ?? "products");
      assert.equal(await page.evaluate(() => giftHarness.reads.includes("/wishlist-business/classifieds")), false);
      assert.deepEqual(await page.evaluate(() => giftHarness.calls), []);
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    }
    await page.goto(`${fixture}?classifieds=legacy&guest`);
    await page.waitForURL(url => url.pathname === "/login");
    assert.equal(new URL(page.url()).searchParams.get("next"), "/app/wishes?publication=announcements");
    await page.goto(`${fixture}?classifieds=legacy&space=media`);
    await announcement.waitFor();
    assert.equal(new URL(page.url()).searchParams.get("tab"), "media");
    assert.deepEqual(errors, []);
    console.log(`PASS announcements entry ${width}x${height}: home links, legacy routes, login return`);
  } finally { await page.close(); }
}


async function checkBusinessCategory(page, label) {
  const chrome = page.getByRole("banner", { name: "Панель приложения" });
  const category = chrome.locator(".global-business-category");
  await category.getByText(label, { exact: true }).waitFor();
  assert.equal(await page.locator(".global-service-select").count(), 0);
  assert.equal(await chrome.getByRole("combobox").count(), 0);
  assert.equal(await category.evaluate((element) => element.tabIndex), -1);
  assert.equal(await category.locator("a, button, [aria-haspopup], [tabindex]").count(), 0);
  const geometry = await category.evaluate((element) => {
    const { left, right, width, height } = element.getBoundingClientRect();
    const header = element.parentElement.getBoundingClientRect();
    const brand = element.previousElementSibling.getBoundingClientRect();
    const share = element.parentElement.querySelector(".global-app-chrome__actions")?.getBoundingClientRect();
    const name = element.lastElementChild;
    const icon = element.querySelector("svg").getBoundingClientRect();
    return { left, right, width, height, headerLeft: header.left, headerRight: header.right,
      brandRight: brand.right, shareLeft: share?.left, nameFits: name.scrollWidth <= name.clientWidth + 1,
      iconWidth: icon.width, iconHeight: icon.height };
  });
  assert.equal(geometry.height, 48);
  assert.equal(geometry.iconWidth, 20);
  assert.equal(geometry.iconHeight, 20);
  assert(geometry.nameFits && geometry.width > 0);
  assert(geometry.left >= geometry.brandRight && geometry.right <= (geometry.shareLeft ?? geometry.headerRight));
  assert(Math.abs(geometry.left + geometry.right - geometry.headerLeft - geometry.headerRight) < 2);
}

async function checkPersistentBusinessProfile(width, height) {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: width < 768 ? 3 : 1 });
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.route("**/api/**", route => { errors.push("Real API request forbidden"); return route.abort(); });
  const fixture = `${smokeOrigin(server)}/__business-profile?profile-sections&public&offers&seller`;
  const hero = page.getByRole("region", { name: "Мастерская подарков и хорошего настроения" });
  const links = hero.getByRole("group", { name: "Действия с бизнес-профилем" });
  const clients = page.getByRole("heading", { name: "Клиенты", exact: true });
  const announcement = page.getByRole("heading", { name: "Объявление профиля", exact: true });
  const item = page.getByRole("button", { name: "Открыть «Товар мастерской»", exact: true });

  try {
    const slowSession = width === 320;
    await page.goto(`${fixture}&owner${slowSession ? "&hold-profile-session" : ""}`);
    if (slowSession) {
      await page.waitForFunction(() => Boolean(giftHarness.releaseSession));
      assert.equal(await page.locator(".global-service-select").count(), 0);
      await page.evaluate(() => giftHarness.releaseSession());
    }
    await item.waitFor();
    await page.evaluate(() => document.fonts.ready);
    await hero.getByRole("button", { name: /^Редактировать профиль/ }).click();
    const profileSections = page.getByRole("navigation", { name: "Разделы профиля" });
    await profileSections.waitFor();
    assert.equal(await profileSections.getByRole("button", { name: "Внешние вишлисты", exact: true }).count(), 0);
    assert.equal(await profileSections.getByRole("button", { name: "Настроение", exact: true }).count(), 0);
    if (width === 320 || width === 1440) {
      await page.screenshot({ path: `/tmp/rollapp-business-settings-no-mood-${width}.png` });
    }
    await profileSections.getByRole("button", { name: "Персональная информация", exact: true }).click();
    const profileForm = page.locator("#profile-editor-form");
    await profileForm.getByRole("textbox", { name: "Название бизнеса" }).waitFor();
    assert.equal(await profileForm.getByRole("heading", { name: "Номер участника", exact: true }).count(), 0);
    assert.equal(await profileForm.getByRole("button", { name: "Получить номер", exact: true }).count(), 0);
    assert.equal(await profileForm.locator(".member-flip-board").count(), 0);
    if (width === 320 || width === 1440) {
      await page.screenshot({ path: `/tmp/rollapp-business-personal-information-${width}.png` });
    }
    await page.getByRole("button", { name: "Назад", exact: true }).click();
    await profileSections.waitFor();
    await page.getByRole("button", { name: width < 768 ? "Назад" : "Закрыть", exact: true }).click();
    await profileSections.waitFor({ state: "hidden" });
    let original = await hero.elementHandle();
    const verify = async (active) => {
      assert(await hero.evaluate((element, initial) => element === initial, original), "The same profile hero stays mounted");
      assert(await hero.getByRole("button", { name: /^Редактировать профиль/ }).isVisible());
      assert(await hero.getByText("Делаем подарки для особых случаев.", { exact: true }).isVisible());
      assert.equal(await hero.getByText("Бизнес-аккаунт", { exact: true }).count(), 0);
      assert.equal(await links.getByRole("button", { name: "Визитка", exact: true }).count(), 0);
      await checkBusinessCategory(page, "Товары");
      assert.deepEqual(await links.getByRole("link").evaluateAll(items => items.map(item => item.getAttribute("aria-label") || item.textContent)), [
        "Клиенты", "Витрина", "Календарь", "Доска объявлений",
      ]);
      assert.equal(await links.getByRole("link", { name: active, exact: true }).getAttribute("aria-current"), "page");
      assert.equal(await links.locator('[aria-current="page"]').count(), 1);
      const row = await links.evaluate(element => [...element.children].map(child => {
        const { top, height } = child.getBoundingClientRect();
        return [top, height];
      }));
      assert(row.every(([top, height]) => top === row[0][0] && height === 48));
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    };
    const open = async (label) => {
      const link = links.getByRole("link", { name: label, exact: true });
      await revealInPageScroll(link);
      await link.click();
    };

    await verify("Витрина");
    await open("Клиенты");
    assert.equal(new URL(page.url()).pathname, APP_BUSINESS_ACCESS_PATH);
    await clients.waitFor();
    await page.getByText("Загружаем ранее открытые разделы…", { exact: true }).waitFor();
    await verify("Клиенты");
    assert.equal(await page.getByRole("link", { name: "Моя страница", exact: true }).count(), 0);
    await page.evaluate(() => giftHarness.releaseAccess());
    await page.getByText("Загружаем ранее открытые разделы…", { exact: true }).waitFor({ state: "hidden" });
    assert.equal(await page.getByRole("region", { name: "Ранее открытые разделы" }).count(), 0);
    if (width === 390 && height > 400 || width === 1440) {
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
      await page.screenshot({ path: `/tmp/rollapp-business-profile-clients-${width}.png` });
    }
    await open("Календарь");
    await page.waitForURL((url) => `${url.pathname}${url.search}` === BOOKING_CALENDAR_PATH);
    await page.locator('[data-calendar-mode="booking"]').waitFor();
    await page.goBack();
    await clients.waitFor();
    await original.dispose();
    original = await hero.elementHandle();
    await verify("Клиенты");
    await open("Доска объявлений");
    await announcement.waitFor();
    await verify("Доска объявлений");
    await open("Витрина");
    await item.waitFor();
    await verify("Витрина");
    await page.goBack();
    await announcement.waitFor();
    await verify("Доска объявлений");
    await page.goForward();
    await item.waitFor();
    await verify("Витрина");
    await open("Календарь");
    await page.locator('[data-calendar-mode="booking"]').waitFor();
    const calendarUrl = new URL(page.url());
    assert.equal(calendarUrl.pathname, "/app/planning");
    assert.equal(calendarUrl.searchParams.get("tab"), "calendar");
    assert.equal(calendarUrl.searchParams.get("space"), "booking");
    assert.deepEqual(await page.evaluate(() => giftHarness.calls), []);
    assert.deepEqual(errors, []);
    await original.dispose();

    if (width === 390 && height > 400) {
      await page.goto(`${fixture}&owner&direct`);
      await clients.waitFor();
      assert.equal(await links.getByRole("link", { name: "Витрина", exact: true }).getAttribute("href"), "/studio/places");
      await checkBusinessCategory(page, "Товары");
      await page.goto(`${fixture}&guest&direct`);
      await page.waitForURL(url => url.pathname === "/login");
      assert.equal(new URL(page.url()).searchParams.get("next"), `${APP_BUSINESS_ACCESS_PATH}?tab=places`);
      await page.goto(`${fixture}&direct`);
      await page.waitForURL(url => url.pathname === "/app/wishes");
      assert.equal(await clients.count(), 0);
    }
    if (width === 320 || width === 1440) {
      await page.goto(`${fixture}&owner&member-number`);
      await page.waitForURL(url => url.pathname === "/studio/products");
      await item.waitFor();
      assert.equal(await page.getByRole("main", { name: "Получение номера участника" }).count(), 0);
      assert(await page.evaluate(() => !giftHarness.reads.some(path => path.startsWith("/me/member-number"))));
      await page.goto(`${fixture}&owner&business-category=career-consultant`);
      await checkBusinessCategory(page, "Карьерный консультант");
      await page.screenshot({ path: `/tmp/rollapp-business-category-${width}.png` });
      await page.goto(`${fixture}&owner&seller-space=transport`);
      await checkBusinessCategory(page, "Транспорт");
      await page.goto(fixture.replace("&seller", "") + "&owner");
      await hero.waitFor();
      assert.equal(await page.locator(".global-business-category, .global-service-select").count(), 0);
      await page.goto(fixture);
      await hero.waitFor();
      await page.getByRole("combobox", { name: "Раздел сервиса Вишлист" }).waitFor();
      assert.equal(await page.locator(".global-business-category").count(), 0);
    }
    console.log(`PASS business profile sections ${width}x${height}`);
  } finally { await page.close(); }
}


try {
  for (const [width, height] of [[320,844],[390,844],[768,900],[820,450],[1024,900],[1440,900],[1920,900],[390,400]]) {
    if (rolloutStoreOnly) {
      await checkRolloutStore(width, height, true);
      continue;
    }
    if (profileSectionsOnly) {
      await checkPersistentBusinessProfile(width, height);
      continue;
    }
    if (announcementsOnly) {
      await checkAnnouncementsEntry(width, height);
      continue;
    }
    if (!storefrontOnly) {
      await checkRolloutStore(width, height);
      await checkWishSale(width, height);
      await checkDirectSale(width, height);
      if (salesOnly) continue;
      await checkAnnouncementsEntry(width, height);
      await checkPersistentBusinessProfile(width, height);
    }
    for (const mode of ["owner", "dashboard", "guest", "buyer", "empty", "owner-empty", "listing-error", "personal", "other-space", "legacy-storefront"]) {
      const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: width < 768 ? 3 : 1 });
      const errors = [];
      page.on("pageerror", error => errors.push(error.message));
      await page.route("**/api/**", route => { errors.push("Real API request forbidden"); return route.abort(); });
      const query = `public&offers&seller&${mode}${mode === "empty" || mode === "listing-error" ? "&guest" : ""}${["other-space", "legacy-storefront", "owner-empty"].includes(mode) ? "&owner" : ""}`;
      await page.goto(`${smokeOrigin(server)}/__business-profile?${query}`);
      await page.getByRole("heading", { level: 1 }).waitFor();
      if (mode === "dashboard" || mode === "legacy-storefront") {
        await page.waitForURL(url => url.pathname === "/studio/products");
      }
      const ownerStorefront = ["owner", "dashboard", "legacy-storefront", "owner-empty"].includes(mode);
      const add = page.getByRole("button", { name: "Добавить товар", exact: true });
      const settings = page.getByRole("button", { name: "Настройки витрины", exact: true });
      await page.evaluate(() => document.fonts.ready);
      if (mode === "personal") {
        await page.getByText("Добавьте то, что действительно порадует.").or(page.getByText("Загляните чуть позже — новая мечта наверняка появится.")).waitFor();
        assert.equal(await page.getByText("Бизнес-аккаунт", { exact: true }).count(), 0);
      } else {
        const profileHeading = page.getByRole("heading", { level: 1 });
        assert.equal(await profileHeading.textContent(), "Мастерская подарков и хорошего настроения");
        const hero = page.locator(".public-collection-page__hero");
        const bio = hero.getByText("Делаем подарки для особых случаев.", { exact: true });
        await bio.waitFor();
        await assertStorefrontIdentityCentered(page, `business storefront ${mode} ${width}x${height}`);
        assert.equal(await hero.getByText("Бизнес-аккаунт", { exact: true }).count(), 0);
        assert.equal(await bio.count(), 1);
        assert.equal(await page.getByText("Делаем подарки для особых случаев.", { exact: true }).count(), 1);
        assert.equal(await page.getByText(/Старое (название|описание) витрины/).count(), 0);
        assert.equal(await page.getByText("В этом списке пока пусто", { exact: true }).count(), 0);
        assert.equal(await page.getByRole("button", { name: "Новый список", exact: true }).count(), 0);
        assert.equal(await page.getByRole("button", { name: "Добавить", exact: true }).count(), 0);
        if (mode === "empty" || mode === "other-space") {
          await page.getByText("Товаров пока нет", { exact: true }).waitFor();
          assert.equal(await page.getByText("В магазине пока пусто", { exact: true }).count(), 0);
        } else if (mode === "owner-empty") {
          await page.getByText("Добавьте первый товар", { exact: true }).waitFor();
        } else if (mode === "listing-error") {
          await page.getByText("Товары временно недоступны", { exact: true }).waitFor();
          await page.getByRole("button", { name: "Повторить", exact: true }).click();
          await page.getByText("Товары временно недоступны", { exact: true }).waitFor();
        } else {
          await page.getByRole("button", { name: "Открыть «Товар мастерской»", exact: true }).waitFor();
        }
        assert.equal(await page.getByRole("link", { name: "Управлять товарами", exact: true }).count(), 0);
        if (ownerStorefront) {
          await add.waitFor();
          assert.equal(await page.locator("[data-add-fab]").count(), 1);
          assert.equal(await add.evaluate(button => button.offsetWidth), 48);
          assert.equal(await settings.count(), 0);
          if (mode === "owner-empty") {
            await add.click();
            const editor = page.locator("[data-wishlist-item-editor]");
            await editor.getByRole("heading", { name: "Добавить товар", exact: true }).waitFor();
            await editor.getByRole("button", { name: width < 768 ? "Назад" : "Закрыть редактор", exact: true }).click();
            await editor.waitFor({ state: "hidden" });
          }
          assert(await page.evaluate(() => giftHarness.reads.includes("/wishlist-business/products/page")));
        } else {
          assert.equal(await add.count(), 0);
          assert.equal(await settings.count(), 0);
          assert.equal(await page.evaluate(() => giftHarness.reads.includes("/wishlist-business/products/page")), false);
        }
      }
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `${mode} ${width}: root overflow`);
      await page.screenshot({ path: `/tmp/rollapp-business-profile-${mode}-${width}-${height}.png`, fullPage: true });
      if (mode === "owner" || mode === "dashboard") {
        assert.equal(new URL(page.url()).pathname, "/studio/products");
        const editor = page.locator("[data-wishlist-item-editor]");
        const title = editor.getByRole("combobox", { name: "Название", exact: true });
        const footer = editor.locator("[data-native-form-actions], .app-form-actions");
        const back = editor.getByRole("button", { name: width < 768 ? "Назад" : "Закрыть редактор", exact: true });
        const submit = footer.locator("button[type=submit]");
        const publication = editor.getByRole("switch", { name: "Опубликовать объявление" });
        if (width < 768) {
          await page.evaluate(() => window.scrollTo({ top: 260, behavior: "instant" }));
        }
        const sourceScroll = await page.evaluate(() => window.scrollY);
        await add.click();
        await title.waitFor();
        assert.equal(new URL(page.url()).pathname, "/studio/products");
        assert.equal(await editor.getByRole("heading", { name: "Добавить товар", exact: true }).count(), 1);
        assert.equal(await editor.getByRole("button", { name: /Добавить фото/ }).count(), 1);
        assert.equal(await submit.textContent(), "Опубликовать");
        assert.equal(await footer.getByRole("button").count(), width < 768 ? 2 : 1);
        assert.equal(await footer.getByRole("button", { name: "Отмена", exact: true }).count(), 0);
        if (width >= 768) {
          assert.deepEqual(await back.evaluate(node => {
            const glyph = node.querySelector("svg").getBoundingClientRect();
            return [Boolean(node.closest('[data-slot="drawer-header"]')), node.offsetWidth, glyph.width, glyph.height];
          }), [true, 48, 20, 20]);
          assert(await submit.evaluate(node => {
            const footer = node.parentElement;
            const style = getComputedStyle(footer);
            return Math.abs(node.offsetWidth + parseFloat(style.paddingLeft) + parseFloat(style.paddingRight) - footer.clientWidth) <= 1;
          }));
        } else {
          assert.equal(await editor.getByRole("button", { name: "Закрыть редактор", exact: true }).count(), 0);
        }
        for (const button of [back, submit]) {
          const geometry = await button.evaluate((element) => {
            const css = getComputedStyle(element);
            return [element.offsetHeight, css.borderTopLeftRadius, css.borderTopRightRadius, css.borderBottomLeftRadius, css.borderBottomRightRadius];
          });
          assert.deepEqual(geometry, [48, "24px", "24px", "24px", "24px"]);
        }
        const body = editor.locator(".app-drawer-body");
        assert(await body.evaluate((node) => node.scrollWidth <= node.clientWidth + 1), "Editor content must fit inside its scroll rail");
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), "Editor must not cause page overflow");
        if (mode === "owner") {
          await page.screenshot({ path: `/tmp/rollapp-item-editor-${width}-${height}.png` });
          await submit.click();
          await editor.getByText("Введите название.", { exact: true }).waitFor();
          assert(await title.evaluate((node) => node === document.activeElement));
          await title.fill("Несохранённый товар");
          await title.press("Tab");
          if (width < 768) await page.goBack();
          else await back.click();
          const discard = page.getByRole("alertdialog", { name: "Выйти без сохранения?" });
          await discard.getByRole("button", { name: "Продолжить редактирование" }).click();
          assert.equal(await title.inputValue(), "Несохранённый товар");
          await back.click();
          await discard.getByRole("button", { name: "Выйти", exact: true }).click();
          await editor.waitFor({ state: "hidden" });
          await page.waitForFunction(() => !new URLSearchParams(location.search).has("formScreen"));
          assert.deepEqual(await page.evaluate(() => giftHarness.calls), [], "Invalid submit and cancel must not write");
          if (width < 768) {
            assert(sourceScroll > 0);
            await page.waitForFunction(scroll => Math.abs(window.scrollY - scroll) < 2, sourceScroll);
          }
        } else {
          await back.click();
          await editor.waitFor({ state: "hidden" });
          await page.waitForFunction(() => !new URLSearchParams(location.search).has("formScreen"));
          await add.click();
          await title.fill("Кофемашина Dedica");
          await title.press("Tab");
          const description = editor.getByRole("textbox", { name: "Описание", exact: true });
          await description.fill("Готовит эспрессо.");
          await editor.getByText("17 / 4000", { exact: true }).waitFor();
          await editor.getByRole("textbox", { name: "Цена с валютой" }).fill("12 900 ₽");
          const link = editor.getByRole("textbox", { name: "Ссылка на товар", exact: true });
          await link.fill("javascript:alert(1)");
          await submit.click();
          await editor.getByText("Введите ссылку, которая начинается с https:// или http://.").waitFor();
          await link.fill("https://example.com/coffee");
          const picker = editor.locator("input[type=file]");
          const [chooser] = await Promise.all([
            page.waitForEvent("filechooser"),
            editor.getByRole("button", { name: /Добавить фото/ }).click(),
          ]);
          await chooser.setFiles({ name: "cover.txt", mimeType: "text/plain", buffer: Buffer.from("cover") });
          await editor.getByText("Выберите фото в формате JPG, PNG или WebP.").waitFor();
          await picker.setInputFiles({ ...cover, buffer: Buffer.from("broken image") });
          await editor.getByText("Фото не открывается", { exact: true }).waitFor();
          assert(await submit.isDisabled());
          await picker.setInputFiles(cover);
          const coverImage = editor.getByRole("img", { name: "Предпросмотр обложки" });
          await coverImage.waitFor();
          await coverImage.evaluate((node) => node.decode());
          await editor.getByRole("button", { name: "Убрать фото" }).click();
          await editor.getByRole("button", { name: /Добавить фото/ }).waitFor();
          if (width >= 768) {
            const transfer = await page.evaluateHandle(({ name, bytes }) => {
              const data = new DataTransfer();
              data.items.add(new File([new Uint8Array(bytes)], name, { type: "image/png" }));
              return data;
            }, { name: cover.name, bytes: [...cover.buffer] });
            const zone = editor.locator("[data-dragging]");
            await zone.dispatchEvent("dragover", { dataTransfer: transfer });
            await editor.locator('[data-dragging="true"]').waitFor();
            await zone.dispatchEvent("drop", { dataTransfer: transfer });
            await transfer.dispose();
          } else {
            await picker.setInputFiles(cover);
          }
          await coverImage.waitFor();
          await coverImage.evaluate((node) => node.decode());
          await editor.getByRole("heading", { name: "Видимость", exact: true }).waitFor();
          assert.equal(await publication.isChecked(), true);
          assert.equal(await submit.textContent(), "Опубликовать");
          await editor.getByRole("button", { name: "Предпросмотр", exact: true }).click();
          const preview = editor.locator('[aria-label="Предпросмотр карточки"]');
          await preview.getByRole("heading", { name: "Кофемашина Dedica" }).waitFor();
          await preview.getByText("12 900 ₽", { exact: true }).waitFor();
          const previewAppearance = await snippetAppearance(preview.locator("[data-wishlist-snippet]"));
          if (width === 390 || width === 1440) {
            await page.screenshot({ path: `/tmp/rollapp-storefront-preview-${width}-${height}.png` });
          }
          assert.deepEqual(await page.evaluate(() => giftHarness.calls), [], "Previews must remain local");
          await submit.click();
          await editor.getByText(/Фото временно недоступно/).waitFor();
          assert.equal(await title.inputValue(), "Кофемашина Dedica");
          await submit.click();
          await page.waitForFunction(() => typeof giftHarness.completeItemSave === "function");
          assert(await submit.isDisabled());
          assert.equal(await submit.evaluate((node) => getComputedStyle(node).opacity), "1");
          await page.evaluate(() => document.querySelector("[data-wishlist-item-editor] form").requestSubmit());
          await page.evaluate(() => giftHarness.completeItemSave());
          await editor.getByText(/Ответ сервера потерян/).waitFor();
          await editor.getByRole("img", { name: "Предпросмотр обложки" }).waitFor();
          await submit.click();
          await editor.waitFor({ state: "hidden" });
          await page.waitForFunction(() => !new URLSearchParams(location.search).has("formScreen"));
          assert.equal(new URL(page.url()).pathname, "/studio/products");
          const sellerCard = page.getByRole("button", { name: "Открыть «Кофемашина Dedica»", exact: true }).locator("..");
          await sellerCard.waitFor();
          assert.equal(await sellerCard.getByText("Скрыт", { exact: true }).count(), 0);
          await page.getByRole("button", { name: "Открыть «Товар мастерской»", exact: true })
            .locator("..").getByText("Скрыт", { exact: true }).waitFor();
          assert.deepEqual(await snippetAppearance(sellerCard), previewAppearance, "Preview and seller page must use the same appearance");
          assert(await sellerCard.evaluate(node => node.scrollWidth <= node.clientWidth + 1));
          const calls = await page.evaluate(() => giftHarness.calls);
          assert.deepEqual(calls.map((call) => call.path), ["/uploads/images", "/uploads/images", "/wishlist-business/products/items", "/wishlist-business/products/items"]);
          assert.deepEqual(calls[2].payload, calls[3].payload);
          assert.equal(calls[2].payload.active, true);
          assert.match(calls[2].payload.requestId, /^[0-9a-f-]{36}$/);
          assert.equal(await page.evaluate(() => giftHarness.sellerItems.filter((item) => item.title === "Кофемашина Dedica").length), 1);
          await page.getByRole("button", { name: "Открыть «Кофемашина Dedica»", exact: true }).click();
          await page.getByRole("button", { name: "Редактировать товар", exact: true }).click();
          await editor.getByRole("heading", { name: "Редактировать товар", exact: true }).waitFor();
          assert.equal(await submit.textContent(), "Сохранить");
          assert.equal(await title.inputValue(), "Кофемашина Dedica");
          await title.fill("Кофемашина Dedica EC685");
          await title.press("Tab");
          await submit.click();
          await editor.waitFor({ state: "hidden" });
          await page.waitForFunction(() => !new URLSearchParams(location.search).has("formScreen"));
          await page.getByRole("button", { name: "Открыть «Кофемашина Dedica EC685»", exact: true }).waitFor();
          assert.equal(await page.evaluate(() => giftHarness.calls.at(-1).payload.title), "Кофемашина Dedica EC685");
          assert.equal(await settings.count(), 0);
          const olderItem = page.getByRole("button", { name: "Открыть «Товар мастерской»", exact: true });
          await olderItem.click();
          await page.getByRole("button", { name: "Редактировать товар", exact: true }).click();
          await editor.getByRole("heading", { name: "Редактировать товар", exact: true }).waitFor();
          assert.equal(await publication.isChecked(), false);
          assert.equal(await submit.textContent(), "Сохранить");
          await publication.press("Space");
          assert.equal(await submit.textContent(), "Опубликовать");
          const callsBeforePublish = await page.evaluate(() => giftHarness.calls.length);
          assert.equal(await page.evaluate(() => giftHarness.sellerItems.find((item) => item.id === "seller-item").active), false);
          await submit.click();
          await editor.waitFor({ state: "hidden" });
          await page.waitForFunction(() => !new URLSearchParams(location.search).has("formScreen"));
          await olderItem.waitFor();
          assert.equal(await olderItem.locator("..").getByText("Скрыт", { exact: true }).count(), 0);
          const publicationCalls = await page.evaluate((from) => giftHarness.calls.slice(from), callsBeforePublish);
          assert.deepEqual(publicationCalls.map((call) => call.path), ["/wishlist-business/products/items/seller-item"]);
          assert.equal(publicationCalls[0].payload.active, true);
          assert.equal(publicationCalls[0].payload.republish, true);
          await page.getByRole("button", { name: "Редактировать профиль Мастерская подарков и хорошего настроения", exact: false }).click();
          await page.getByRole("button", { name: "Персональная информация", exact: true }).click();
          const name = page.getByLabel("Название бизнеса", { exact: true });
          const bio = page.getByLabel("Описание бизнеса", { exact: true });
          assert.equal(await name.inputValue(), "Мастерская подарков и хорошего настроения");
          assert.equal(await bio.inputValue(), "Делаем подарки для особых случаев.");
          await name.fill("Студия подарков");
          await bio.fill("Собираем подарки на заказ.");
          await page.getByRole("button", { name: "Сохранить", exact: true }).click();
          await page.getByRole("heading", { name: "Студия подарков", exact: true }).waitFor();
          await page.locator(".public-collection-page__hero").getByText("Собираем подарки на заказ.", { exact: true }).waitFor();
          assert.equal(await page.getByText("Собираем подарки на заказ.", { exact: true }).count(), 1);
          assert.deepEqual(await page.evaluate(() => giftHarness.calls.at(-1)), {
            path: "/me", payload: { name: "Студия подарков", bio: "Собираем подарки на заказ." },
          });


        }
      } else {
        assert.deepEqual(await page.evaluate(() => giftHarness.calls), [], "Read-only profile must not write");
      }
      assert.deepEqual(errors, []);
      await page.close();
      console.log(`PASS business profile ${mode} ${width}x${height}`);
    }
  }
} finally { await browser.close(); await server.close(); }
