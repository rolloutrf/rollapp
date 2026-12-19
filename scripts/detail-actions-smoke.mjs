import { listenSmokeServer, smokePort, smokeOrigin } from "./smoke-server.mjs";
import { browserLaunchOptions } from "./browser-runtime.mjs";
import assert from "node:assert/strict";
import { access } from "node:fs/promises";
import { createServer } from "vite";
import { chromium } from "playwright-core";

let executablePath;
for (const candidate of [process.env.CHROME_PATH, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/chromium"].filter(Boolean)) {
  try { await access(candidate); executablePath = candidate; break; } catch {}
}
assert(executablePath, "Install Chrome or set CHROME_PATH");
const server = await createServer({ cacheDir: "node_modules/.vite-detail-actions", server: { host: "127.0.0.1", port: smokePort(process.env.DETAIL_ACTION_PORT), strictPort: true, hmr: false, watch: null }, plugins: [{
  name: "detail-actions-fixture", enforce: "pre",
  configureServer(vite) { vite.middlewares.use(async (req, res, next) => {
    if (!req.url.startsWith("/__detail-actions")) return next();
    res.setHeader("Content-Type", "text/html");
    res.end(await vite.transformIndexHtml(req.url, '<!doctype html><html class="dark"><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/scripts/fixtures/detail-actions.jsx"></script></body></html>'));
  }); },
}] });
await listenSmokeServer(server);
const origin = smokeOrigin(server);
const browser = await chromium.launch({ ...browserLaunchOptions(), executablePath });
const variants = ["kind=product", "kind=product&marketplaceOff", "kind=media", "kind=owner", "kind=owner&fulfilled=1", "kind=guest", "kind=guest&fulfilled=1", "kind=guest&reserved=1", "kind=guest&reserved=1&mine=1", "kind=shared", "kind=catalog", "kind=catalog&added=1", "kind=catalog&pending=1"];
async function mobileGeometry(page, count) {
  const nav = page.getByRole("navigation", { name: "Навигация страницы" });
  const row = await nav.locator('[class~="group/button"]').evaluateAll(elements => elements.map(element => {
    const box = element.getBoundingClientRect(), style = getComputedStyle(element);
    return { name: element.ariaLabel || element.textContent.trim(), x: box.x, y: box.y, width: box.width, height: box.height, clipped: element.scrollWidth > element.clientWidth + 1, disabled: element.disabled, font: style.fontSize, background: style.backgroundColor, hit: element.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)) };
  }));
  assert.equal(row.length, count, `Expected Back, primary${count === 3 ? ", overflow" : ""}; got ${JSON.stringify(row)}`);
  for (const [index, control] of row.entries()) {
    assert.equal(control.height, 48, `${control.name}: height`);
    assert.equal(control.font, "18px");
    assert(!control.clipped, `${control.name}: clipped text`);
    assert(control.hit || control.disabled, `${control.name}: covered`);
    assert(Math.abs(control.y - row[0].y) < 0.1, "Controls must share one line");
    if (index > 0) assert(Math.abs(control.x - row[index - 1].x - row[index - 1].width - 8) < 0.1, "Controls must have 8px gaps");
    if (index === 0 || index === 2) assert.equal(control.width, 48, "Icon control must be a 48px circle");
  }
  assert.notEqual(row[1].background, row[0].background, "Main action must be visually distinct from Back");
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), "Document overflow");
  assert(await page.evaluate(() => getComputedStyle(document.documentElement).overflow !== "hidden"), "Document scroll locked");
  return row;
}
async function checkOwnerRow(page, label, { busy = false } = {}) {
  const row = page.locator('[data-slot="wish-actions"]');
  const primary = row.getByRole("button", { name: label, exact: true });
  const more = row.getByRole("button", { name: /^Опции желания/ });
  await primary.waitFor();
  assert.equal(await row.getByRole("button").count(), 2, "Only the main action and overflow belong in the owner row");
  assert.equal(await primary.isDisabled(), busy);
  await page.mouse.move(0, 0);
  const paint = await primary.evaluate(async button => {
    await Promise.all(button.getAnimations().map(animation => animation.finished));
    const sample = document.createElement("span");
    sample.style.backgroundColor = "var(--primary)";
    sample.style.color = "var(--primary-foreground)";
    button.append(sample);
    const colors = element => [getComputedStyle(element).backgroundColor, getComputedStyle(element).color];
    const result = { actual: colors(button), expected: colors(sample), clipped: button.scrollWidth > button.clientWidth + 1 };
    sample.remove();
    return result;
  });
  if (!busy) assert.deepEqual(paint.actual, paint.expected, `${label} must use the primary surface and text`);
  assert(!paint.clipped, `${label} is clipped`);
  const [main, menu] = await Promise.all([primary.boundingBox(), more.boundingBox()]);
  assert.equal(main.height, 48);
  assert.equal(menu.width, 48);
  assert.equal(menu.height, 48);
  assert.equal(menu.y, main.y, "Overflow must never wrap below the main action");
  assert.equal(menu.x - main.x - main.width, 8);
  assert(await row.evaluate(element => {
    const rect = element.getBoundingClientRect(), style = getComputedStyle(element);
    const buttons = element.querySelectorAll("button");
    return style.flexWrap === "nowrap"
      && Math.abs(buttons[0].getBoundingClientRect().left - rect.left - parseFloat(style.paddingLeft)) < 1
      && Math.abs(rect.right - parseFloat(style.paddingRight) - buttons[1].getBoundingClientRect().right) < 1;
  }), "The main action must fill the remaining row width");
}

async function checkDeleteMenu(page) {
  const more = page.getByRole("button", { name: /^Опции желания/ });
  await more.press("Enter");
  const mobile = page.viewportSize().width < 768;
  const remove = page.getByRole(mobile ? "button" : "menuitem", { name: "Удалить", exact: true });
  await remove.waitFor();
  assert.equal(await remove.getAttribute("data-variant"), "destructive");
  if (mobile) {
    const count = await page.getByRole("dialog").getByRole("button").count();
    for (let i = 0; i < count && !await remove.evaluate(item => item === document.activeElement); i++) {
      await page.keyboard.press("Tab");
    }
  } else await page.keyboard.press("End");
  assert(await remove.evaluate(item => item === document.activeElement), "Delete must be reachable by keyboard");
  await page.keyboard.press("Enter");
  const alert = page.getByRole("alertdialog");
  await alert.getByRole("button", { name: "Отмена" }).click();
  await alert.waitFor({ state: "hidden" });
  await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label")?.startsWith("Опции желания"));
}

try {
  for (const width of (process.env.DETAIL_WIDTHS || "320,390,768,820,1024,1440,1920").split(",").map(Number)) {
    for (const height of [390, 820].includes(width) ? [844, 400] : [844]) {
      const page = await browser.newPage({ viewport: { width, height } }), errors = [];
      page.setDefaultNavigationTimeout(90_000);
      let unexpectedMarketplaceReads = 0;
      page.on("pageerror", error => errors.push(error.message));
      // Owner marketplace metadata is a read effect. Abort it, with no replacement
      // response/database; any mutation from this layout check is a test failure.
      await page.route("**/api/**", route => {
        if (route.request().method() !== "GET") errors.push("Unexpected API mutation");
        if (page.url().includes("marketplaceOff") && route.request().url().includes("/marketplace-offers")) unexpectedMarketplaceReads++;
        if (route.request().method() === "GET" && route.request().url().endsWith("/api/wishes/fixture/media-note")) {
          return route.fulfill({ json: { note: { content: "Единый текст конспекта", updatedAt: "2026-11-26T16:00:00.000Z" } } });
        }
        return route.abort();
      });
      // Reuse the loaded modules while mounting fresh detail components through the router.
      await page.goto(`${origin}/__detail-actions`);
      await page.waitForFunction(() => typeof window.showBoard === "function");
      const showBoard = async query => {
        await page.evaluate(query => window.showBoard(query), query);
        if (!query.includes("board")) await page.locator(`a[href="/__detail-actions/item?${query}"]`).waitFor();
      };
      for (const variant of variants) {
        const shared = variant === "kind=shared";
        await showBoard(`${variant}${shared ? "&board" : ""}`);
        const opener = shared
          ? page.getByRole("region", { name: "Совместные со мной" }).getByRole("button", { name: /^Открыть желание/ })
          : page.getByRole("link", { name: "Открыть карточку" });
        if (shared) {
          await page.getByText("Автор желания", { exact: true }).waitFor();
          assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), "Shared wish board overflow");
          await page.screenshot({ path: `/tmp/rollapp-shared-wish-board-${width}-${height}.png` });
        }
        await opener.click();
        await page.locator('[data-slot="wish-actions"]').waitFor();
        await page.evaluate(() => document.fonts.ready);
        const catalog = variant.includes("catalog");
        const marketplaceSearch = variant === "kind=product";
        if (variant === "kind=media") {
          const noteRow = page.getByRole("button", { name: /Конспект/ });
          assert.equal(await page.getByRole("textbox", { name: "Текст конспекта" }).count(), 0, "The note field must not expand inline");
          await noteRow.click();
          const noteField = page.getByRole("textbox", { name: "Текст конспекта" });
          await noteField.waitFor();
          assert.equal(await noteField.inputValue(), "Единый текст конспекта");
          assert.equal(await page.getByRole("textbox").count(), 1, "Media notes must use one text field");
          assert.equal(await page.getByText(/Краткое резюме|Ключевые идеи|Цитаты и фрагменты|Как применить/).count(), 0, "Legacy note sections must not remain visible");
          await page.getByRole("button", { name: "Назад" }).last().click();
          await noteRow.waitFor();
        }
        if (marketplaceSearch) await checkOwnerRow(page, "Найти лучшие");
        if (variant.includes("marketplaceOff")) {
          assert.equal(await page.getByRole("button", { name: /Найти лучшие|Найти в магазинах/ }).count(), 0);
          assert.equal(await page.getByRole("link", { name: "Где купить" }).getAttribute("href"), "https://ozon.ru/product/123/");
          assert.equal(await page.locator('[data-slot="wish-actions"]').getByRole("link", { name: "Где купить" }).count(), 1);
          assert.equal(await page.getByRole("button", { name: /исполненным/i }).count(), 0);
          assert.equal(unexpectedMarketplaceReads, 0);
        }
        if (shared) {
          await page.getByText("Совместное желание · Автор желания").waitFor();
          const leave = page.getByRole("button", { name: "Убрать с доски" });
          assert.equal((await leave.boundingBox()).height, 48);
          assert.equal(await page.getByRole("button", { name: /Забронировать|Опции желания|Исполнить/ }).count(), 0);
          await page.screenshot({ path: `/tmp/rollapp-shared-wish-${width}-${height}.png` });
        } else if (!catalog) {
          const radii = await page.locator('[data-slot="wish-actions"] [class~="group/button"]').evaluateAll(buttons => buttons.map(button => {
            const style = getComputedStyle(button);
            return [style.borderTopLeftRadius, style.borderTopRightRadius, style.borderBottomRightRadius, style.borderBottomLeftRadius].map(parseFloat);
          }));
          assert(radii.length >= 2, "Wish primary and overflow actions missing");
          assert(radii.every(corners => corners.every(radius => radius === 24)), "Wish actions must retain the shared pill/circle corners on desktop and mobile");
        }
        if (variant === "kind=guest&fulfilled=1") {
          const fulfilledAction = page.getByRole("button", { name: "Исполнено", exact: true });
          assert.equal(await fulfilledAction.count(), 1, "A public fulfilled wish must retain its marked primary action");
          assert.equal(await fulfilledAction.isDisabled(), true, "A public fulfilled wish must not remain reservable");
          assert.equal(await page.getByText(/обязательно забронируйте/).count(), 0, "A public fulfilled wish still asks the visitor to reserve it");
        }
        if (width < 768) {
          const before = await mobileGeometry(page, catalog || shared ? 2 : 3);
          await page.evaluate(() => scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" }));
          assert(await page.evaluate(() => scrollY > 0), "The scroll check did not move the document");
          const after = await mobileGeometry(page, catalog || shared ? 2 : 3);
          assert.equal(after[0].y, before[0].y, "Footer moved with document scroll");
          const body = await page.locator('.app-drawer-body').boundingBox();
          assert(body.y + body.height <= after[0].y + 1, "Final content cannot scroll above footer");
          if (!catalog && !shared) {
            await page.getByRole("button", { name: /^Опции желания/ }).click();
            const sheet = page.locator('[data-slot="drawer-popup"][data-swipe-direction="down"]');
            await sheet.waitFor();
            await sheet.getByRole("button", { name: variant === "kind=guest&fulfilled=1" ? "Поделиться" : variant.includes("guest") ? /Лайкнуть и добавить к себе/ : variant.includes("fulfilled") ? /Не исполнено/ : variant.includes("marketplaceOff") ? "Исполнить" : /^Исполнено$/ }).waitFor();
            assert.equal(await sheet.getByRole("button", { name: "Удалить", exact: true }).count(), variant.includes("guest") ? 0 : 1);
            if (variant === "kind=guest&fulfilled=1") {
              assert.equal(await sheet.getByRole("button", { name: /Забронировать|Лайкнуть и добавить к себе/ }).count(), 0, "A public fulfilled wish exposes active-only actions");
            }
            await page.keyboard.press("Escape");
            await sheet.waitFor({ state: "hidden" });
            await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label")?.startsWith("Опции желания"));
            assert(await page.getByRole("button", { name: /^Опции желания/ }).evaluate(element => document.activeElement === element), "Menu did not return focus to overflow");
          }
          if (marketplaceSearch) {
            assert.equal(await page.getByRole("button", { name: /Отметить исполненным/ }).count(), 0, "Duplicate primary action remains outside overflow");
            await page.evaluate(() => { Object.defineProperty(visualViewport, "height", { configurable: true, value: 280 }); visualViewport.dispatchEvent(new Event("resize")); });
            await page.waitForFunction(() => document.documentElement.hasAttribute("data-overlay-keyboard"));
            const keyboard = await mobileGeometry(page, 3);
            assert(keyboard[0].y + 48 <= 280, "Footer is below keyboard");
            await page.evaluate(() => { delete visualViewport.height; visualViewport.dispatchEvent(new Event("resize")); });
          }
        } else {
          assert.equal(await page.locator('.mobile-content-page__nav [data-slot="wish-actions"]').count(), 0, "Desktop actions moved into mobile footer");
          assert.equal(await page.locator('.app-drawer-body [data-slot="wish-actions"]').count(), 1);
        }
        await page.getByRole("button", { name: catalog ? "Назад: Каталог" : "Назад: Желание" }).click();
        await opener.waitFor();
        console.log(`PASS ${width}x${height} ${variant}: detail actions, scroll, Back`);
      }
      if (width >= 768) {
        for (const kind of ["catalog", "media", "owner", "owner&buy", "guest"]) {
          await showBoard(`kind=${kind}&drawer=1`);
          await page.getByRole("link", { name: "Открыть карточку" }).click();
          const drawer = page.locator('[data-slot="drawer-popup"]');
          const footer = drawer.locator('.app-form-actions[data-slot="wish-actions"]');
          const body = drawer.locator(".app-drawer-body");
          await footer.waitFor();
          await page.waitForFunction(() => document.querySelector('[data-slot="drawer-popup"]')?.getAnimations().every(animation => animation.playState !== "running"));
          const before = await footer.boundingBox();
          assert(await body.evaluate(element => { element.scrollTop = element.scrollHeight; return element.scrollTop > 0; }));
          assert.deepEqual(await footer.boundingBox(), before, "Drawer actions moved with the content");
          const bodyBox = await body.boundingBox();
          assert(bodyBox.y + bodyBox.height <= before.y + 1, "Drawer footer overlaps the content");
          assert(before.y + before.height <= height + 1, "Drawer footer is outside the visible viewport");
          if (kind === "media") {
            await page.getByRole("button", { name: /Конспект/ }).click();
            await page.getByRole("textbox", { name: "Текст конспекта" }).waitFor();
            assert.equal(await page.locator('[data-slot="drawer-popup"]').count(), 2, "The note must open as the next nested drawer level");
            assert.notEqual(await page.locator('[data-slot="drawer-popup"]').first().getAttribute("data-nested-drawer-open"), null, "The wish drawer must become the parent of the note drawer");
            assert.equal(await page.getByRole("textbox").count(), 1, "The nested note drawer must contain one text field");
            await page.locator('[data-slot="drawer-popup"]').last().getByRole("button", { name: "Назад" }).click();
            await page.waitForFunction(() => document.querySelectorAll('[data-slot="drawer-popup"]').length === 1);
          }
          if (kind === "owner&buy") {
            const buy = footer.getByRole("link", { name: "Где купить" });
            assert.equal(await buy.getAttribute("href"), "https://example.org/golf");
            assert.equal(await buy.getAttribute("target"), "_blank");
            assert.equal(await body.getByRole("link", { name: "Где купить" }).count(), 0);
            assert.equal(await footer.getByRole("button", { name: /исполненным/i }).count(), 0);
            await footer.getByRole("button", { name: /^Опции желания/ }).click();
            await page.getByRole("menuitem", { name: "Исполнить", exact: true }).waitFor();
            await page.keyboard.press("Escape");
          }
          if (kind === "owner") {
            await checkOwnerRow(page, "Отметить исполненным");
            await checkDeleteMenu(page);
          }
          if (kind === "guest") {
            await footer.getByRole("button", { name: /^Опции желания/ }).click();
            await page.getByRole("menuitem", { name: "Поделиться" }).waitFor();
            assert.equal(await page.getByRole("menuitem", { name: "Удалить", exact: true }).count(), 0);
            await page.keyboard.press("Escape");
          }
        }
        console.log(`PASS ${width}x${height}: desktop drawer footers, independent scroll and owner-only delete menu`);
      }
      await page.goto(`${origin}/__detail-actions?kind=product&marketplaceSearch=1${width >= 768 ? "&drawer=1" : ""}`);
      await page.getByRole("link", { name: "Открыть карточку" }).click();
      const section = page.getByRole("region", { name: "Предложения" });
      const savedOffer = section.getByRole("listitem", { name: "Открыть предложение на Ozon" });
      await savedOffer.waitFor();
      assert.equal(await savedOffer.getAttribute("href"), "https://ozon.ru/product/123/");
      assert.equal(await savedOffer.getByText("Сохранённая карточка", { exact: true }).count(), 0);
      if (width >= 768) await page.waitForFunction(() => document.querySelector('[data-slot="drawer-popup"]')?.getAnimations().every(animation => animation.playState !== "running"));
      await checkOwnerRow(page, "Найти лучшие");
      await page.getByRole("button", { name: "Найти лучшие", exact: true }).click();
      await section.getByText("Ищем товар на маркетплейсах…", { exact: true }).waitFor();
      await checkOwnerRow(page, "Ищем", { busy: true });
      await page.evaluate(() => window.previewMarketplaceOffer());
      const offer = section.getByRole("listitem", { name: "Открыть предложение на Яндекс Маркет" });
      await offer.waitFor();
      assert.equal(await offer.getAttribute("href"), "https://market.yandex.ru/card/ulanzi-l024/123");
      assert(await section.getByText("Осветитель Ulanzi L024 40W RGB", { exact: true }).isVisible());
      const geometry = await offer.evaluate(element => {
        const box = element.getBoundingClientRect();
        const boundary = element.closest(".app-drawer-body")?.getBoundingClientRect();
        const footer = document.querySelector(".mobile-content-page__nav")?.getBoundingClientRect();
        return {
          offerTop: box.top, offerBottom: box.bottom, bodyTop: boundary?.top, bodyBottom: boundary?.bottom, footerTop: footer?.top, scrollY,
          visible: box.y >= Math.max(0, boundary?.top || 0) && box.bottom <= Math.min(innerHeight, boundary?.bottom || innerHeight, footer?.top || innerHeight),
          overflow: document.documentElement.scrollWidth > innerWidth + 1 || element.scrollWidth > element.clientWidth + 1,
        };
      });
      assert(geometry.visible && !geometry.overflow, `The search result is visible after the click: ${JSON.stringify(geometry)}`);
      if (width === 390 || width === 1440) await page.screenshot({ path: `/tmp/rollapp-marketplace-results-${width}x${height}.png` });
      await page.evaluate(() => window.finishMarketplaceSearch());
      await section.getByText("Предложения обновлены", { exact: true }).waitFor();
      await section.getByText("Нейропоиск не ответил вовремя; показаны предложения с прямыми ссылками на магазины.", { exact: true }).waitFor();
      assert.equal(await savedOffer.count(), 1);
      assert.equal(await section.getByText("Исходная ссылка", { exact: true }).count(), 0);
      assert(await offer.getByText("Лучшее", { exact: true }).isVisible());
      await page.evaluate(() => window.finishMarketplaceRead());
      for (const dark of [false, true]) {
        await page.evaluate(dark => document.documentElement.classList.toggle("dark", dark), dark);
        await checkOwnerRow(page, "Обновить");
        if (width === 390 || width === 1440) await page.screenshot({ path: `/tmp/rollapp-wish-update-${width}x${height}-${dark ? "dark" : "light"}.png` });
        await checkDeleteMenu(page);
      }
      await page.getByRole("button", { name: "Обновить", exact: true }).click();
      await section.getByText("Ищем товар на маркетплейсах…", { exact: true }).waitFor();
      await page.evaluate(() => window.finishMarketplaceSearch(true));
      await section.getByText("Новые карточки товара не найдены", { exact: true }).waitFor();
      assert.equal(await offer.count(), 1, "An unsuccessful retry preserves the last usable result");
      await checkOwnerRow(page, "Обновить");
      console.log(`PASS ${width}x${height}: marketplace streaming, visible result after AI timeout, delayed read and retry`);
      if (width >= 768) {
        await page.goto(`${origin}/__detail-actions?kind=product&marketplaceSearch=1&marketplaceDirect=1&drawer=1`);
        await page.getByRole("link", { name: "Открыть карточку" }).click();
        await page.waitForFunction(() => document.querySelector('[data-slot="drawer-popup"]')?.getAnimations().every(animation => animation.playState !== "running"));
        for (const dark of [false, true]) {
          await page.evaluate(dark => document.documentElement.classList.toggle("dark", dark), dark);
          await checkOwnerRow(page, "Обновить из магазинов");
          assert.deepEqual(await section.getByRole("listitem").evaluateAll(rows => rows.map(row => row.href)),
            ["https://market.yandex.ru/cc/original?size=8#black", "https://market.yandex.ru/card/ulanzi-l024/123"]);
          if (width === 1440) await page.screenshot({ path: `/tmp/rollapp-wish-store-refresh-${dark ? "dark" : "light"}.png` });
        }
        console.log(`PASS ${width}x${height}: direct store refresh in both themes`);
      }
      await checkQwenCase(page, width, height);
      assert.deepEqual(errors, []); await page.close();
    }
  }
} finally { await browser.close(); await server.close(); }


async function checkQwenCase(page, width, height) {
  let starts = 0;
  await page.route("**/qwen-worker.js*", route => route.fulfill({
    contentType: "text/javascript",
    body: ++starts === 1
      ? 'self.onmessage = () => postMessage({progress: 35})'
      : 'self.onmessage = ({data}) => postMessage({reply: JSON.stringify({query: data.title})})',
  }));
  await page.goto(`${origin}/__detail-actions?kind=product&marketplaceSearch=1&qwenCase=1${width >= 768 ? "&drawer=1" : ""}`);
  await page.getByRole("link", { name: "Открыть карточку" }).click();
  const section = page.getByRole("region", { name: "Предложения" });
  const find = page.getByRole("button", { name: "Найти лучшие", exact: true });
  await find.click();
  await section.getByText(/Загрузка Qwen.*35%/).waitFor();
  await checkOwnerRow(page, "Отменить подбор");
  await page.getByRole("button", { name: "Отменить подбор" }).press("Enter");
  await section.getByText("Подбор остановлен.").waitFor();
  assert.equal(await page.evaluate(() => window.catalogRetry), undefined);
  await find.click();
  await section.getByText("Предложения найдены по запросу Qwen.").waitFor();
  assert.equal(await page.evaluate(() => window.catalogRetry), "чехол для iPhone 15 Pro Max");
  assert.equal(await section.getByRole("alert").count(), 0);
  assert.equal(await section.getByRole("listitem").count(), 2);
  const original = section.getByRole("listitem").first();
  assert.equal(await original.getAttribute("href"), "https://market.yandex.ru/cc/original?size=8#black");
  const alternative = section.getByRole("listitem").nth(1);
  assert.equal(await alternative.getAttribute("href"), "https://market.yandex.ru/card/case/123");
  assert(await alternative.getByText("Лучшее", { exact: true }).isVisible());
  for (const dark of [false, true]) {
    await page.evaluate(dark => document.documentElement.classList.toggle("dark", dark), dark);
    await checkOwnerRow(page, "Обновить");
    if ([390,1440].includes(width)) await page.screenshot({path: `/tmp/rollapp-qwen-case-${width}x${height}-${dark}.png`});
  }
  await page.evaluate(() => { window.emptyRetry = true; });
  await page.getByRole("button", { name: "Обновить", exact: true }).click();
  await section.getByText(/Новых предложений по запросу «чехол для iPhone 15 Pro Max» не найдено/).waitFor();
  assert.equal(await section.getByRole("listitem").count(), 2);
  assert.equal(await original.getAttribute("href"), "https://market.yandex.ru/cc/original?size=8#black");
  assert.equal(await section.getByRole("alert").count(), 0);
  await checkOwnerRow(page, "Обновить");
  console.log(`PASS ${width}x${height}: Qwen cancellation and catalog retry after OpenRouter failure`);
}
