import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { createServer } from "vite";
import { chromium } from "playwright-core";
import { browserLaunchOptions } from "./browser-runtime.mjs";
import { listenSmokeServer, smokeOrigin, smokePort } from "./smoke-server.mjs";
const output = "/tmp/rollapp-personal-offers-ui";
await fs.mkdir(output, { recursive: true });
const server = await createServer({ cacheDir: "node_modules/.vite-personal-offers-smoke", server: { host: "127.0.0.1", port: smokePort(), strictPort: true, hmr: false, watch: null }, plugins: [{ name: "personal-offers-fixture", enforce: "pre", transform(source, id) { if (id.includes("/src/App.jsx?personal-offers-test-export")) return `${source}\nexport { BusinessAccessPage } from \"./modules/access/sphere-access.jsx\";\nexport { SessionContext } from \"./modules/auth/session.jsx\";\nexport { ToastContext } from \"./modules/shell/toast.jsx\";`; }, configureServer(vite) { vite.middlewares.use(async (req, res, next) => { if (!req.url.startsWith("/__offers-smoke")) return next(); res.setHeader("Content-Type", "text/html"); res.end(await vite.transformIndexHtml(req.url, '<!doctype html><html class="dark"><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/scripts/fixtures/personal-offers.jsx"></script></body></html>')); }); } }] });
await listenSmokeServer(server);
const browser = await chromium.launch(browserLaunchOptions());
async function checkSphereCatalog(page, sphere, section) {
  await page.goto(`${smokeOrigin(server)}/__offers-smoke?case=sphere-catalog&sphere=${sphere}`);
  const rail = page.getByRole("navigation", { name: /^Разделы сферы/ });
  const catalog = rail.getByRole("link", { name: "Открыть каталог брендов", exact: true });
  await catalog.waitFor();
  assert.equal(await rail.locator("xpath=ancestor::section[@data-persistent-profile]").count(), 1);
  assert.deepEqual(await catalog.evaluate(link => [link.offsetWidth, link.offsetHeight]), [48, 48]);
  if (sphere === "career" && section === "contacts") {
    const store = rail.getByRole("link", { name: "Открыть магазин за роллы", exact: true });
    const offers = rail.getByRole("link", { name: "Предложения", exact: true });
    assert.equal(await catalog.count(), 1);
    assert.equal(await store.count(), 0);
    assert.deepEqual(await rail.getByRole("link").evaluateAll(links => links.map(link => link.getAttribute("aria-label"))), [
      "Карьера", "Открыть каталог брендов", "Предложения",
    ]);
    assert.equal(await catalog.getAttribute("href"), "/app/spheres/career/business/catalog?tab=contacts");
    const [catalogBox, offersBox] = await Promise.all([catalog.boundingBox(), offers.boundingBox()]);
    assert.deepEqual([offersBox.width, offersBox.height], [48, 48]);
    assert.equal(catalogBox.y, offersBox.y);
    assert.equal(offersBox.x - (catalogBox.x + catalogBox.width), 8);
    const [first, last] = await Promise.all([rail.getByRole("link").first().boundingBox(), rail.getByRole("link").last().boundingBox()]);
    assert.equal((first.x + last.x + last.width) / 2, (await page.viewportSize()).width / 2);
    const { width, height } = page.viewportSize();
    if ((width === 390 && height === 844) || width === 1440) {
      await rail.screenshot({
        path: `${output}/contacts-catalog-offers-${width}.png`,
        animations: "disabled",
      });
    }
  }
  await catalog.click();
  await page.waitForURL(url => url.pathname.endsWith("/business/catalog") && url.searchParams.get("tab") === section);
  await rail.locator('a[aria-current="page"][title="Каталог брендов"]').waitFor();
  const allow = page.getByRole("button", { name: "Открыть потребности · Партнёр сферы", exact: true });
  const block = page.getByRole("button", { name: "Закрыть потребности · Партнёр сферы", exact: true });
  await allow.click();
  await page.getByText("Повторите подписку").waitFor();
  await allow.click();
  await block.waitFor();
  await page.getByRole("link", { name: "Предложения", exact: true }).click();
  await page.getByRole("heading", { name: "Предложение партнёра" }).waitFor();
  assert.equal(await rail.getByRole("link", { name: "Предложения", exact: true }).getAttribute("aria-current"), "page");
  await catalog.click();
  await block.click();
  await allow.waitFor();
  assert.deepEqual(await page.evaluate(() => window.offerCalls), [true, true, false].map(granted => ({ path: "/brand-offer-consents/brand", body: { granted } })));
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.getByRole("link", { name: /^К сфере/ }).click();
  await page.waitForURL(url => url.pathname.endsWith(`/${sphere}`) && url.searchParams.get("tab") === section);
}
const viewports = [[320,844],[390,844],[768,844],[820,844],[1024,844],[1440,900],[1920,1080],[390,400]];
async function checkRecordedOperations() {
  for (const [width, height] of viewports) {
    const page = await browser.newPage({ viewport: { width, height } });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.route("**/api/**", (route) => { errors.push("Unexpected API request"); return route.abort(); });
    const orderType = width === 768 || width === 1440 ? "seller-recorded" : width === 1024 || height === 400 ? "wishlist-recorded" : width === 1920 ? "payment-archived" : "payment-recorded";
    const refunding = orderType === "seller-recorded";
    const wishlist = orderType === "wishlist-recorded";
    const operationUrl = `${smokeOrigin(server)}/__offers-smoke?case=${orderType}${wishlist ? "" : "&surface=offers&view=invoices"}`;
    const action = refunding ? "refund" : "pay";
    const offerId = refunding ? "paid" : wishlist ? "wishlist-invoice" : "active";
    const posted = [{ path: `/personal-offers/${offerId}/${action}`, body: { expectedPriceRolls: wishlist ? 75 : 50 } }];
    const popup = page.getByRole("alertdialog");
    await page.goto(operationUrl);
    await page.getByRole("button", { name: refunding ? "Вернуть роллы" : "К оформлению", exact: true }).click();
    await popup.getByRole("button", { name: refunding ? "Подтвердить возврат" : "Подтвердить оплату" }).click();
    await popup.getByText(/Ответ потерян/).waitFor();
    assert.deepEqual(await page.evaluate(() => window.offerCalls), posted);
    if (height < 500 || width === 1440) await page.screenshot({ path: `${output}/operation-recovery-${width}-${height}.png`, animations: "disabled" });
    await popup.getByRole("button", { name: "Позже", exact: true }).click();
    await popup.waitFor({ state: "hidden" });
    await page.goto(operationUrl);
    const resume = page.getByRole("button", { name: "Открыть проверку", exact: true });
    await resume.click();
    const check = popup.getByRole("button", { name: "Проверить результат", exact: true });
    await page.waitForFunction(() => [...document.querySelectorAll('[role="alertdialog"] button')].some(button =>
      button.textContent === "Проверить результат" && button.getBoundingClientRect().height === 48));
    assert.equal((await check.boundingBox()).height, 48);
    assert.deepEqual(await page.evaluate(() => window.offerCalls), posted);
    assert.deepEqual(await page.evaluate(() => window.offerChecks), []);
    await check.click();
    await popup.waitFor({ state: "hidden" });
    const result = page.getByRole("article").filter({ has: page.getByRole("heading", {
      name: refunding ? "Оплаченный оффер" : wishlist ? "Wishlist товар" : "Активный оффер", exact: true,
    }) });
    if (orderType === "payment-archived") {
      await page.getByRole("status").filter({ hasText: "Счёт «Активный оффер» оплачен." }).waitFor();
      assert.equal(await result.count(), 0);
    } else await result.getByRole("status").filter({ hasText: refunding ? "Роллы возвращены" : /^Оплачен$/ }).first().waitFor();
    assert.equal(await resume.count(), 0);
    assert.deepEqual(await page.evaluate(() => window.offerCalls), posted);
    assert.deepEqual(await page.evaluate(() => window.offerChecks), [`/personal-offers/${offerId}/${action}/status`]);
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert.deepEqual(errors, []);
    await page.close();
    console.log(`PASS invoice recovery ${width}×${height} ${orderType}: exact GET after reload without another POST`);
  }
}
async function checkWishlistOffers(page, width, height) {
  await page.goto(`${smokeOrigin(server)}/__offers-smoke?surface=offers`);
  const product = page.getByRole("article").filter({ has: page.getByRole("heading", { name: "Wishlist товар" }) });
  const service = page.getByRole("article").filter({ has: page.getByRole("heading", { name: "Активный оффер" }) });
  await product.getByText(/75/).waitFor();
  await product.getByText("Срок доставки: В течение 3 дней после оплаты").waitFor();
  await service.getByText("Срок оказания услуги: На следующей неделе").waitFor();
  await product.getByRole("listitem").filter({ hasText: "Настройка приставки" }).waitFor();
  await page.getByRole("heading", { name: "Рекомендация продавца" }).waitFor();
  assert.equal(await product.count(), 1, "Wishlist payment record appears only once");
  assert.equal(await page.getByRole("tab", { name: "Счета", exact: true }).count(), 0);
  const checkout = page.getByRole("alertdialog", { name: "Оформление покупки" });
  const action = product.getByRole("button", { name: "К оформлению", exact: true });
  assert.equal((await action.boundingBox()).height, 48, "Checkout action height");
  // Click away from the CTA to exercise the card's larger hit region.
  const heading = product.getByRole("heading");
  await heading.scrollIntoViewIfNeeded();
  const box = await heading.boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await checkout.getByText(/Wishlist товар.*75/).waitFor();
  await checkout.getByText("Срок доставки: В течение 3 дней после оплаты").waitFor();
  await checkout.getByRole("listitem").filter({ hasText: "Настройка приставки" }).waitFor();
  assert.deepEqual(await page.evaluate(() => window.offerCalls), []);
  await page.getByRole("button", { name: "Отмена", exact: true }).click();
  await checkout.waitFor({ state: "hidden" });
  await action.press("Enter");
  await checkout.getByRole("button", { name: "Отмена" }).click();
  await checkout.waitFor({ state: "hidden" });
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "Offers page overflow");
  await page.screenshot({ path: `${output}/unified-offers-${width}-${height}.png`, fullPage: true });
  await page.goto(`${smokeOrigin(server)}/__offers-smoke?case=wishlist-buyer`);
  await page.getByRole("button", {name:"К оформлению",exact:true}).click();
  await page.getByRole("button", {name:"Подтвердить оплату"}).click();
  await page.getByText("Недостаточно роллов").waitFor();
  await page.getByRole("button", {name:"Подтвердить оплату"}).click();
  await page.getByRole("alertdialog").waitFor({state:"hidden"});
  await page.getByRole("status").filter({hasText:"Оплачен"}).waitFor();
  assert.equal(await page.getByRole("button", {name:"К оформлению",exact:true}).count(),0);
  assert.deepEqual(await page.evaluate(() => window.offerCalls), Array(2).fill({
    path: "/personal-offers/wishlist-invoice/pay", body: { expectedPriceRolls: 75 },
  }));
  await page.screenshot({path:`${output}/wishlist-paid-${width}-${height}.png`});
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),"Wishlist offer root overflow");
}
async function checkListingPublication(page, theme) {
  await page.goto(`${smokeOrigin(server)}/__offers-smoke?case=wishlist-manager&theme=${theme}`);
  const activeListing = page.getByRole("button", { name: "Открыть «Wishlist товар»" });
  await activeListing.press("Enter");
  await page.getByText("Опубликовано до", { exact: false }).waitFor();
  await page.getByRole("button", { name: "Предложить офер", exact: true }).press("Enter");
  await page.getByRole("checkbox", { name: "Получатель · @buyer", exact: true }).click();
  const need = page.getByLabel("Потребность покупателя", { exact: true });
  await need.press("ArrowDown");
  await page.getByRole("option", { name: "Нужна настольная лампа" }).click();
  await page.getByText("Тёплый свет", { exact: true }).waitFor();
  await page.getByLabel("Итоговая цена в роллах", { exact: true }).fill("75");
  await page.getByLabel("Срок доставки", { exact: true }).fill("За 3 дня");
  await page.getByLabel("Срок действия офера", { exact: true }).click();
  await page.getByRole("option", { name: "3 дня", exact: true }).click();
  const send = page.getByRole("button", { name: "Отправить офер", exact: true });
  assert.equal((await send.boundingBox()).height, 48);
  assert.equal((await need.boundingBox()).height, 48);
  await send.click();
  await page.getByText("Повторите рекомендацию").waitFor();
  await send.click();
  await send.waitFor({ state: "hidden" });
  const recommendations = await page.evaluate(() => window.offerCalls);
  assert.equal(recommendations.length, 2);
  assert.deepEqual(recommendations[0], recommendations[1]);
  assert.equal(recommendations[0].body.needId, "open-need");
  assert.deepEqual(recommendations[0].body.recipientIds, ["buyer"]);
  assert.deepEqual(recommendations[0].body.addonIds, ["addon"]);
  assert.equal(recommendations[0].body.priceRolls, 75);
  assert.equal(recommendations[0].body.durationHours, 72);
  assert.equal(recommendations[0].body.fulfillmentTerms, "За 3 дня");
  await page.getByRole("button", { name: page.viewportSize().width < 768 ? "Назад" : "Закрыть", exact: true }).click();

  const expiredListing = page.getByRole("button", { name: "Открыть «Объявление с истёкшим сроком»" });
  await page.getByText("Срок истёк", { exact: true }).waitFor();
  await expiredListing.press("Enter");
  await page.getByText("Срок объявления истёк", { exact: false }).waitFor();
  assert.equal(await page.getByRole("button", { name: "Предложить офер", exact: true }).count(), 0);
  await page.getByRole("button", { name: "Редактировать товар" }).press("Enter");
  const toggle = page.getByRole("switch", { name: "Опубликовать объявление" });
  await toggle.waitFor();
  await page.getByText(/Публикация действует 24 дня/).waitFor();
  assert.equal(await toggle.isChecked(), false);
  await toggle.press("Space");
  const publish = page.getByRole("button", { name: "Опубликовать снова" });
  assert.equal((await publish.boundingBox()).height, 48);
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await publish.press("Enter");
  await page.getByText(/Не удалось подтвердить сохранение/).waitFor();
  assert.equal(await toggle.isChecked(), true);
  await publish.click();
  await publish.waitFor({ state: "hidden" });
  await page.getByText("Срок истёк", { exact: true }).waitFor({ state: "hidden" });
  await page.waitForURL(url => !url.searchParams.has("formScreen"));
  const [, , firstPublication, retryPublication] = await page.evaluate(() => window.offerCalls);
  assert.equal(firstPublication.body.republish, true);
  assert.deepEqual(firstPublication, retryPublication);
}
async function checkTargetedOfferEntries(page, theme) {
  const origin = smokeOrigin(server);
  const suffix = `&theme=${theme}`;
  await page.goto(`${origin}/__offers-smoke?case=wishlist-manager${suffix}`);
  const menu = page.getByRole("button", { name: "Действия с товаром «Wishlist товар»" });
  await menu.press("Enter");
  await page.getByRole("menuitem", { name: "Предложить офер" }).press("Enter");
  const back = page.getByRole("button", { name: "Назад", exact: true });
  const title = page.getByRole("heading", { name: "Предложить офер", exact: true });
  await title.waitFor();
  assert.equal((await back.boundingBox()).height, 48);
  if (page.viewportSize().width >= 768) {
    const [backBox, titleBox] = await Promise.all([back.boundingBox(), title.boundingBox()]);
    assert(backBox.x < titleBox.x);
    await page.keyboard.press("Escape");
  } else await back.click();
  await title.waitFor({ state: "hidden" });
  await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Действия с товаром «Wishlist товар»");
  await menu.click();
  await page.getByRole("menuitem", { name: "Предложить офер" }).click();
  await page.getByRole("checkbox", { name: "Получатель · @buyer", exact: true }).click();
  await page.getByRole("checkbox", { name: "Второй покупатель · @second", exact: true }).click();
  assert.equal(await page.getByLabel("Потребность покупателя").count(), 0);
  await page.getByRole("checkbox", { name: /Настройка приставки/ }).click();
  await page.getByLabel("Итоговая цена в роллах").fill("42");
  await page.getByLabel("Срок доставки").fill("Через 2 дня после оплаты");
  const sendGroup = page.getByRole("button", { name: "Отправить (2)", exact: true });
  await sendGroup.click();
  await page.getByText("Повторите рекомендацию").waitFor();
  await sendGroup.click();
  await title.waitFor({ state: "hidden" });
  await page.waitForURL(url => !url.searchParams.has("formScreen"));
  const group = await page.evaluate(() => window.offerCalls);
  assert.equal(group.length, 2);
  assert.deepEqual(group[0], group[1]);
  assert.deepEqual(group[0].body.recipientIds, ["buyer", "second"]);
  assert.deepEqual(group[0].body.addonIds, []);

  await page.getByRole("button", { name: "Открыть «Wishlist товар»" }).click();
  await page.getByRole("button", { name: "Редактировать товар" }).click();
  const addOn = page.getByRole("checkbox", { name: /Настройка приставки/ });
  assert(await addOn.isChecked());
  await addOn.press("Space");
  await page.getByRole("button", { name: "Сохранить", exact: true }).click();
  await addOn.waitFor({ state: "hidden" });
  await page.waitForURL(url => !url.searchParams.has("formScreen"));
  const configuration = await page.evaluate(() => window.offerCalls.at(-1).body.offerConfiguration);
  assert.deepEqual(configuration, { itemType: "product", addonIds: [] });

  await page.goto(`${origin}/__offers-smoke?case=target-sales${suffix}`);
  await page.getByRole("button", { name: "Открыть «Wishlist товар»" }).click();
  await page.getByRole("button", { name: "Предложить офер", exact: true }).click();
  await page.getByRole("checkbox", { name: /Настройка приставки/ }).waitFor();
  assert.equal(await page.getByRole("checkbox", { name: /Настройка приставки/ }).isChecked(), true);
  await page.getByRole("button", { name: "Назад", exact: true }).click();
  await title.waitFor({ state: "hidden" });
  if (page.viewportSize().width < 768) await page.getByRole("button", { name: "Назад", exact: true }).click();
  await page.waitForURL(url => !url.searchParams.has("formScreen"));

  await page.goto(`${origin}/__offers-smoke?case=target-wish-without-consent${suffix}`);
  await page.getByRole("heading", { name: /Sony PlayStation/ }).waitFor();
  assert.equal(await page.getByRole("button", { name: "Предложить офер", exact: true }).count(), 0);
  await page.goto(`${origin}/__offers-smoke?case=target-wish${suffix}`);
  const wishAction = page.getByRole("button", { name: "Предложить офер", exact: true });
  await wishAction.click();
  await page.getByText(/Получатель · Михаил/).waitFor();
  assert.equal(await page.getByLabel("Поиск покупателей").count(), 0);
  await page.getByLabel("Позиция с вашей витрины").click();
  assert.equal(await page.getByRole("option", { name: "Объявление с истёкшим сроком" }).count(), 0);
  await page.getByRole("option", { name: "Wishlist товар", exact: true }).click();
  await page.getByLabel("Итоговая цена в роллах").fill("48");
  await page.getByLabel("Срок доставки").fill("Завтра");
  const sendWish = page.getByRole("button", { name: "Отправить офер", exact: true });
  assert.equal(await sendWish.isEnabled(), true);
  const width = page.viewportSize().width;
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "Targeted offer root overflow");
  if ([390, 1440].includes(width)) await page.screenshot({ path: `${output}/targeted-wish-${width}-${page.viewportSize().height}-${theme}.png`, animations: "disabled" });
  await sendWish.click();
  await page.getByText("Повторите рекомендацию").waitFor();
  await sendWish.click();
  await sendWish.waitFor({ state: "hidden" });
  await page.waitForURL(url => !url.searchParams.has("formScreen"));
  const requests = (await page.evaluate(() => window.offerCalls)).filter(({ path }) => path.endsWith("/targeted-offers"));
  assert.equal(requests.length, 2);
  assert.deepEqual(requests[0], requests[1]);
  assert.deepEqual(requests[0].body.addonIds, ["addon"]);
  assert.deepEqual(requests[0].body.recipientIds, ["buyer"]);
  assert.equal(requests[0].body.wishId, "target-wish");
  assert.equal(await wishAction.isVisible(), true);
}
async function checkOfferCardSwipe(width, height, theme) {
  const page = await browser.newPage({ viewport: { width, height }, hasTouch: true, isMobile: true });
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.route("**/api/**", route => { errors.push("Unexpected API request"); return route.abort(); });
  const cdp = await page.context().newCDPSession(page);
  try {
    await page.goto(`${smokeOrigin(server)}/__offers-smoke?case=wishlist-manager&theme=${theme}`);
    const card = page.getByRole("button", { name: "Открыть «Wishlist товар»", exact: true });
    const menu = page.getByRole("button", { name: "Действия с товаром «Wishlist товар»", exact: true });
    const action = page.getByRole("menuitem", { name: "Предложить офер", exact: true });
    const details = page.getByText("Опубликовано до", { exact: false });
    await card.scrollIntoViewIfNeeded();
    const swipe = async (direction, finish = "touchEnd") => {
      const box = await card.boundingBox();
      const y = box.y + box.height * 0.6;
      const x = box.x + box.width * (direction < 0 ? 0.85 : 0.15);
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
      for (const fraction of [0.2, 0.45, 0.7]) {
        await cdp.send("Input.dispatchTouchEvent", {
          type: "touchMove", touchPoints: [{ x: x + direction * box.width * fraction, y }],
        });
      }
      await cdp.send("Input.dispatchTouchEvent", { type: finish, touchPoints: [] });
    };
    await swipe(-1, "touchCancel");
    assert.equal(await menu.getAttribute("aria-expanded"), "false");
    await swipe(1);
    assert.equal(await menu.getAttribute("aria-expanded"), "false");
    assert.equal(await details.count(), 0);

    if (height === 400) {
      const box = await card.boundingBox();
      const start = { x: box.x + box.width / 2, y: Math.min(height - 35, box.y + box.height * 0.75) };
      const scroll = await page.evaluate(() => window.scrollY);
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [start] });
      for (const distance of [25, 55, 85]) {
        await cdp.send("Input.dispatchTouchEvent", {
          type: "touchMove", touchPoints: [{ x: start.x, y: start.y - distance }],
        });
      }
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      await page.waitForFunction(before => window.scrollY > before, scroll);
      assert.equal(await menu.getAttribute("aria-expanded"), "false");
      await card.scrollIntoViewIfNeeded();
    }

    await swipe(-1);
    await action.waitFor();
    assert.equal(await details.count(), 0, "Opening the menu must not also tap the item");
    assert.deepEqual(await page.evaluate(() => window.offerCalls), [], "Swiping must not send an offer");
    const trace = [];
    await page.exposeFunction("recordOfferInput", event => trace.push(event));
    await page.evaluate(() => {
      for (const type of ["pointerdown", "pointerup", "pointercancel", "touchstart", "touchend", "touchcancel", "mousedown", "mouseup", "click"]) {
        document.addEventListener(type, event => {
          queueMicrotask(() => window.recordOfferInput({
            type,
            time: Math.round(performance.now()),
            target: event.target.closest("[data-slot]")?.getAttribute("data-slot"),
            detail: event.detail,
            pointerType: event.pointerType,
            trusted: event.isTrusted,
            prevented: event.defaultPrevented,
          }));
        }, { capture: true });
      }
    });
    try {
      if (process.env.ROLLAPP_DEBUG_SEPARATE_OFFER_INPUTS) await action.click();
      else await action.tap();
      await action.waitFor({ state: "hidden", timeout: 2500 });
    } catch (error) {
      console.log("TOUCH TRACE", JSON.stringify({ width, height, theme, trace, menu: await menu.getAttribute("aria-expanded") }));
      await action.tap();
      await action.waitFor({ state: "hidden", timeout: 2500 });
      console.log("SECOND TAP TRACE", JSON.stringify(trace));
      throw error;
    }
    console.log("SUCCESS TRACE", JSON.stringify({ width, height, theme, trace }));
    const formTitle = page.getByRole("heading", { name: "Предложить офер", exact: true });
    await formTitle.waitFor();
    await page.getByRole("button", { name: "Назад", exact: true }).tap();
    await formTitle.waitFor({ state: "hidden" });
    await page.waitForURL(url => !url.searchParams.has("formScreen"));
    if (process.env.ROLLAPP_DEBUG_SEPARATE_OFFER_INPUTS) {
      await page.reload();
      await menu.tap();
      await action.tap();
      await action.waitFor({ state: "hidden", timeout: 2500 });
      await formTitle.waitFor();
      console.log("ORDINARY TOUCH MENU PASS", width, height, theme);
      await page.getByRole("button", { name: "Назад", exact: true }).tap();
      await formTitle.waitFor({ state: "hidden" });
    }
    await card.tap({ position: { x: 30, y: 80 } });
    await details.waitFor();
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
}

try {
  const swipeOnly = process.argv.includes("--swipe-only");
  const targetedOnly = swipeOnly || process.argv.includes("--targeted-only");
  if (!targetedOnly) await checkRecordedOperations();
  if (!process.argv.includes("--recovery-only")) {
    for (const [width, height] of [[320, 844], [390, 400]]) {
      for (const theme of ["dark", "light"]) await checkOfferCardSwipe(width, height, theme);
      console.log(`PASS ${width}x${height}: touch swipe opens offer menu in both themes`);
    }
  }
  for (const [width, height] of (swipeOnly || process.argv.includes("--recovery-only") ? [] : viewports)) {
    const page = await browser.newPage({ viewport: { width, height } });
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    await page.route("**/api/**", route => { errors.push("Unexpected API request"); return route.abort(); });
    for (const theme of ["dark", "light"]) {
      await checkListingPublication(page, theme);
      await checkTargetedOfferEntries(page, theme);
    }
    console.log(`PASS ${width}x${height}: storefront, group and client wish offer entry in both themes`);
    if (targetedOnly) {
      assert.deepEqual(errors, []);
      await page.close();
      continue;
    }
    await checkWishlistOffers(page, width, height);
    console.log(`PASS ${width}x${height}: one Wishlist feed, exact terms and checkout, retry and overflow`);
    if (process.argv.includes("--wishlist-only")) {
      assert.deepEqual(errors, []);
      await page.close();
      continue;
    }
    for (const [sphere, section] of [["health", "sport"], ["education", "courses"], ["career", "contacts"]]) {
      try {
        await checkSphereCatalog(page, sphere, section);
      } catch (error) {
        console.error(`Sphere ${sphere}/${section}: ${page.url()}`, errors, (await page.locator("body").innerText()).slice(0, 1200));
        throw error;
      }
    }
    console.log(`PASS ${width}x${height}: sphere catalogs, subscriptions, offers and return to section`);
    await page.goto(`${smokeOrigin(server)}/__offers-smoke`);
    await page.getByRole("heading", { name: "Активный оффер" }).waitFor();
    await page.evaluate(() => document.fonts.ready);
    assert.equal(await page.getByRole("button", { name: "Оплатить", exact: true }).count(), 1);
    await page.getByRole("button", { name: "Рекомендовать с оффером" }).click();
    await page.getByRole("button", { name: "Получатель · @buyer" }).click();
    await page.getByRole("list", { name: "Активные потребности покупателя" }).getByText("Нужна настольная лампа").waitFor();
    await page.getByLabel("Цена в роллах").fill("75");
    assert.equal(await page.getByLabel("Срок действия цены").locator('[data-slot="select-value"]').textContent(), "24 часа");
    assert.equal(await page.getByRole("button", { name: "Отправить предложение" }).isDisabled(), true);
    await page.getByLabel("Срок исполнения").fill("В течение недели");
    await page.screenshot({ path: `${output}/form-${width}-${height}.png`, fullPage: true });
    assert(await page.evaluate(() => [...document.querySelectorAll('[data-control-bar] button')].every(button => {
      const rect = button.getBoundingClientRect(), style = getComputedStyle(button);
      return rect.height >= 48 && [style.borderTopLeftRadius,style.borderTopRightRadius,style.borderBottomLeftRadius,style.borderBottomRightRadius].every(radius => parseFloat(radius) >= 24);
    })), "Composer control geometry");
    await page.getByRole("button", { name: "Отправить предложение" }).click();
    await page.getByText("Повторите создание").waitFor();
    await page.getByRole("button", { name: "Отправить предложение" }).click();
    await page.getByRole("status").filter({ hasText: "Предложение отправлено" }).waitFor();
    const calls = await page.evaluate(() => window.offerCalls);
    assert.equal(calls.length, 2); assert.deepEqual(calls[0], calls[1]); assert.equal(calls[0].body.priceRolls, 75);
    assert.equal(calls[0].body.fulfillmentTerms, "В течение недели");
    await page.getByRole("button", { name: "Оплатить", exact: true }).click();
    await page.getByRole("button", { name: "Отмена", exact: true }).click();
    assert.equal((await page.evaluate(() => window.offerCalls)).length, 2);
    await page.getByRole("button", { name: "Оплатить", exact: true }).click();
    await page.getByRole("button", { name: "Подтвердить оплату" }).click();
    await page.getByText("Недостаточно роллов").waitFor();
    const popup = await page.getByRole("alertdialog").boundingBox();
    assert(popup.y >= 0 && popup.y + popup.height <= height + 1, "Payment confirmation stays in the viewport");
    await page.screenshot({ path: `${output}/payment-${width}-${height}.png` });
    await page.getByRole("button", { name: "Подтвердить оплату" }).click();
    await page.getByRole("alertdialog").waitFor({ state: "hidden" });
    assert.equal(await page.getByRole("button", { name: "Оплатить", exact: true }).count(), 0);
    await page.screenshot({ path: `${output}/${width}-${height}.png`, fullPage: true });
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "Root overflow");
    for (const scenario of ["empty", "error", "loading", "unavailable", "payment-conflict", "seller"]) {
      await page.goto(`${smokeOrigin(server)}/__offers-smoke?case=${scenario}`);
      if (scenario === "empty") await page.getByText("Здесь появятся персональные счета от бизнеса.").waitFor();
      if (scenario === "error") { await page.getByText("Не удалось загрузить счета").waitFor(); await page.getByRole("button", { name: "Повторить" }).click(); }
      if (scenario === "loading") await page.getByText("Загружаем счета…").waitFor();
      if (scenario === "unavailable") {
        await page.getByRole("status").filter({ hasText: "Оплата сейчас недоступна" }).waitFor();
        assert.equal(await page.getByRole("button", { name: "Оплатить", exact: true }).count(), 0);
        assert.deepEqual(await page.evaluate(() => window.offerCalls), []);
        if (width === 390 || width === 1440) await page.screenshot({ path: `${output}/unavailable-${width}-${height}.png`, fullPage: true });
      }
      if (scenario === "payment-conflict") {
        await page.getByRole("button", { name: "Оплатить", exact: true }).click();
        const confirmation = page.getByRole("alertdialog");
        await confirmation.getByRole("button", { name: "Подтвердить оплату" }).click();
        await confirmation.getByRole("status").filter({ hasText: "Реквизиты операции расходятся" }).waitFor();
        assert.equal(await confirmation.getByText("Операция ожидает проверки.").count(), 0);
        assert.equal(await confirmation.getByRole("button", { name: "Повторить оплату" }).count(), 0);
        const bounds = await confirmation.boundingBox();
        assert(bounds.x >= 0 && bounds.y >= 0 && bounds.x + bounds.width <= width + 1 && bounds.y + bounds.height <= height + 1);
        if (width === 390 || width === 1440) await page.screenshot({ path: `${output}/conflict-${width}-${height}.png` });
        await confirmation.getByRole("button", { name: "Закрыть запрос" }).click();
        await confirmation.waitFor({ state: "hidden" });
        assert.deepEqual(await page.evaluate(() => window.offerCalls), [{ path: "/personal-offers/active/pay", body: { expectedPriceRolls: 50 } }]);
        assert.equal(await page.getByRole("button", { name: "Открыть проверку" }).count(), 0);
      }
      if (scenario === "seller") {
        await page.getByText("Ожидает оплаты").waitFor();
        assert.equal(await page.getByRole("button", { name: "Оплатить", exact: true }).count(), 0);
        const refund = page.getByRole("button", { name: "Вернуть роллы", exact: true });
        await refund.click();
        await page.getByRole("button", { name: "Отмена" }).click();
        assert.equal((await page.evaluate(() => window.offerCalls)).length, 0);
        await refund.click();
        const confirmation = page.getByRole("alertdialog");
        const confirm = confirmation.getByRole("button", { name: "Подтвердить возврат" });
        await confirm.click();
        await confirmation.getByText(/Ответ потерян/).waitFor();
        const check = confirmation.getByRole("button", { name: "Проверить результат" });
        await check.click();
        await confirmation.getByText("Операция пока не записана.", { exact: true }).waitFor();
        assert.deepEqual(await page.evaluate(() => window.offerCalls), [{ path: "/personal-offers/paid/refund", body: { expectedPriceRolls: 50 } }]);
        const popup = await confirmation.boundingBox();
        assert(popup.x >= 0 && popup.y >= 0 && popup.x + popup.width <= width + 1 && popup.y + popup.height <= height + 1);
        if ([390, 1440].includes(width) && height > 400) await page.screenshot({ path: `${output}/refund-${width}.png` });
        await confirmation.getByRole("button", { name: "Повторить возврат", exact: true }).click();
        await confirmation.waitFor({ state: "hidden" });
        await page.getByRole("status").filter({ hasText: "Роллы возвращены" }).waitFor();
        assert.equal(await refund.count(), 0);
        assert.deepEqual(await page.evaluate(() => window.offerCalls), Array.from({length: 2}, () => ({ path: "/personal-offers/paid/refund", body: { expectedPriceRolls: 50 } })));
      }
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${scenario} overflow`);
    }
    await page.goto(`${smokeOrigin(server)}/__offers-smoke?case=wallet-page`);
    await page.getByText("В резерве для наград", { exact: true }).waitFor();
    assert.equal(await page.getByRole("region", { name: "Персональные офферы" }).count(), 0);
    assert.deepEqual(await page.evaluate(() => window.offerReads), []);
    assert.equal(await page.getByRole("region", { name: "Действия по заказам" }).count(), 0);
    assert.equal(await page.getByRole("link", { name: "Заказы и продажи" }).count(), 0);
    await page.locator('[data-rolls-transaction="purchase"]').getByText("Покупка · Товар магазина").waitFor();
    await page.locator('[data-rolls-transaction="refund"]').getByText("Возврат · Товар магазина").waitFor();
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "Wallet breakdown overflow");
    if ([390, 1440].includes(width) && height > 400) await page.screenshot({ path: `${output}/accounting-${width}.png`, fullPage: true });
    await page.goto(`${smokeOrigin(server)}/__offers-smoke?case=business`);
    await page.getByText("У вашего бизнеса пока нет активных товаров или услуг.").waitFor();
    assert.deepEqual(await page.getByRole("button", { name: "Добавить товар" }).evaluate(button => [button.offsetWidth, button.offsetHeight]), [48, 48]);
    await page.getByRole("button", { name: "Добавить товар" }).click();
    await page.getByLabel("Название", { exact: true }).fill("Моя услуга");
    await page.getByLabel("Цена магазина в роллах").fill("70");
    await page.getByLabel("Описание", { exact: true }).fill("Описание предложения бизнеса");
    assert.equal(await page.getByLabel("Тип", { exact: true }).locator('[data-slot="select-value"]').textContent(), "Товар");
    assert.equal(await page.getByLabel("Сфера", { exact: true }).locator('[data-slot="select-value"]').textContent(), "Образование");
    await page.screenshot({ path: `${output}/item-${width}-${height}.png`, fullPage: true });
    await page.getByRole("button", { name: "Сохранить товар" }).click();
    await page.getByText("Повторите сохранение").waitFor();
    await page.getByRole("button", { name: "Сохранить товар" }).click();
    await page.getByRole("button", { name: "Рекомендовать с оффером" }).waitFor();
    const itemCalls = await page.evaluate(() => window.offerCalls);
    assert.equal(itemCalls.length, 2); assert.deepEqual(itemCalls[0], itemCalls[1]);
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "Business form overflow");
    await page.goto(`${smokeOrigin(server)}/__offers-smoke?case=business-page`);
    await page.getByRole("heading", { name: "Клиенты", exact: true }).waitFor();
    assert.equal(await page.locator('section[aria-labelledby="business-offers-title"]').evaluate(node => getComputedStyle(node).gap), "24px");
    await page.getByLabel("Товар или услуга", { exact: true }).click();
    await page.getByRole("option", { name: "Персональная консультация по развитию бизнеса" }).click();
    await page.getByRole("button", { name: "Рекомендовать с оффером" }).click();
    await page.getByRole("button", { name: "Получатель · @buyer", exact: true }).click();
    await page.getByLabel("Цена в роллах").fill("75");
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "Real clients page overflow");
    await page.screenshot({ path: `${output}/clients-page-${width}-${height}.png`, fullPage: true });
    await page.goto(`${smokeOrigin(server)}/__offers-smoke?case=pagination`);
    await page.getByRole("button", { name: "Показать ещё счета" }).click();
    const older = page.locator("article").filter({ has: page.getByRole("heading", { name: "Ранний счёт", exact: true }) });
    await older.getByRole("button", { name: "Оплатить", exact: true }).click();
    await page.getByRole("button", { name: "Подтвердить оплату" }).click();
    await page.getByText("Недостаточно роллов").waitFor();
    await page.getByRole("button", { name: "Подтвердить оплату" }).click();
    await page.getByRole("alertdialog").waitFor({ state: "hidden" });
    await older.getByText("Оплачен", { exact: true }).waitFor();
    assert.equal(await page.getByRole("heading", { name: "Первый счёт", exact: true }).count(), 1, "Overlapping pages deduplicate invoices");
    assert.equal(await older.getByRole("button", { name: "Оплатить", exact: true }).count(), 0);
    assert.equal((await page.evaluate(() => window.offerCalls)).every(call => call.path === "/personal-offers/older-offer/pay"), true);
    await page.screenshot({ path: `${output}/pagination-${width}-${height}.png`, fullPage: true });
    await page.getByRole("button", { name: "Обновить счета" }).click();
    await page.getByRole("button", { name: "Показать ещё счета" }).waitFor();
    assert.equal(await page.getByRole("heading", { name: "Ранний счёт", exact: true }).count(), 0);
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "Paginated invoices overflow");
    await page.goto(`${smokeOrigin(server)}/__offers-smoke?case=long-recipient`);
    await page.getByRole("button", { name: "Рекомендовать с оффером" }).click();
    const longName = "И".repeat(80), longUsername = "w".repeat(32);
    const person = page.getByRole("button", { name: `${longName} · @${longUsername}`, exact: true });
    await person.waitFor();
    assert(await person.evaluate(node => node.scrollWidth <= node.clientWidth + 1), "Search result text stays inside its button");
    await person.click();
    const name = page.locator("form span").filter({ hasText: longName });
    assert(await name.evaluate(node => node.scrollWidth <= node.clientWidth + 1), "Selected recipient wraps inside the form");
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "Long recipient root overflow");
    await page.screenshot({ path: `${output}/long-recipient-${width}-${height}.png`, fullPage: true });
    assert.deepEqual(errors, []);
    console.log(`PASS ${width}x${height}: terms, retry key, cancellation, insufficient balance, paid/expired, overflow`);
    await page.close();
  }
} finally { await browser.close(); await server.close(); }
