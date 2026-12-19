import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright-core";
import { createServer } from "vite";
import { browserLaunchOptions } from "./browser-runtime.mjs";
import { listenSmokeServer, smokeOrigin } from "./smoke-server.mjs";

const output = await mkdtemp(join(tmpdir(), "rollapp-business-catalog-"));
const server = await createServer({ cacheDir: "node_modules/.vite-business-catalog", server: { host: "127.0.0.1", port: 0, hmr: false, watch: null }, plugins: [{
  name: "business-catalog-fixture",
  configureServer(vite) {
    vite.middlewares.use(async (request, response, next) => {
      if (!request.url.startsWith("/__business-catalog")) return next();
      response.setHeader("Content-Type", "text/html");
      response.end(await vite.transformIndexHtml(request.url, '<!doctype html><html class="dark"><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/scripts/fixtures/business-catalog.jsx"></script></body></html>'));
    });
  },
}] });
await listenSmokeServer(server);
const origin = `${smokeOrigin(server)}/__business-catalog`;
const browser = await chromium.launch(browserLaunchOptions());
try {
  for (const [width, height] of [[320, 844], [390, 844], [768, 844], [820, 844], [1024, 844], [1440, 900], [1920, 1080], [390, 400]]) {
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: width < 768 ? 3 : 1 });
    page.setDefaultNavigationTimeout(90000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.route("**/api/**", route => { errors.push("Unexpected real API request"); return route.abort(); });
    const sphere = width >= 768 && ![1024, 1440].includes(width);
    const name = sphere ? "Студия" : "Витрина студии";
    await page.goto(`${origin}?${sphere ? "sphere" : "wishlist"}${width === 320 || width === 1920 ? "&light" : ""}`);
    const grid = page.getByRole("list", { name: sphere ? "Каталог брендов" : "Бизнес-аккаунты", exact: true });
    const cards = grid.getByRole("listitem");
    const card = cards.first();
    const profile = card.getByRole("link", { name: `Открыть профиль ${name} (@example-studio)`, exact: true });
    const allow = card.getByRole("button", { name: `Открыть доступ · ${name}`, exact: true });
    const block = card.getByRole("button", { name: `Закрыть доступ · ${name}`, exact: true });
    await profile.waitFor();
    await page.evaluate(() => document.fonts.ready);
    assert.equal(await cards.count(), sphere ? 5 : 4);
    assert.equal(await cards.nth(3).getByRole("button").count(), 0);
    if (sphere) {
      const website = cards.last().getByRole("link", { name: "Открыть сайт Лаборатория карьеры", exact: true });
      assert.equal(await website.getAttribute("href"), "https://careerlaboratory.ru/consult-by-all?utm_source=fromconsultalenaold");
      assert.equal(await cards.last().getByRole("button").count(), 0);
    }
    assert.equal(await profile.getAttribute("href"), sphere ? "/example-studio" : "/example-studio/products");
    const columns = await grid.evaluate(node => getComputedStyle(node).gridTemplateColumns.split(" ").length);
    assert.equal(columns, width < 768 ? 1 : width <= 1080 ? 3 : 4);
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    for (const item of await cards.all()) {
      const bounds = await item.evaluate(node => {
        const avatar = node.querySelector('[data-slot="avatar"]').getBoundingClientRect();
        const identity = node.querySelector(".business-catalog-card__identity");
        const title = identity.querySelector("strong").getBoundingClientRect();
        const handle = identity.querySelector("span").getBoundingClientRect();
        const trigger = node.querySelector("button");
        const button = trigger?.getBoundingClientRect();
        const frame = node.getBoundingClientRect();
        return {
          aligned: [title, handle].every(box => Math.abs((box.left + box.width / 2) - (avatar.left + avatar.width / 2)) <= 1),
          centered: Math.abs((avatar.left + avatar.width / 2) - (frame.left + frame.width / 2)) <= 1,
          textAlign: getComputedStyle(identity).textAlign,
          ordered: avatar.bottom < title.top && title.bottom <= handle.top,
          accent: getComputedStyle(node).getPropertyValue("--contact-accent"),
          background: getComputedStyle(node).backgroundImage,
          fits: node.scrollWidth <= node.clientWidth + 1,
          radius: getComputedStyle(node).borderRadius,
          avatarSize: avatar.width,
          action: button && [button.height, parseFloat(getComputedStyle(trigger).borderRadius) >= 24, trigger.scrollWidth <= trigger.clientWidth + 1],
          actionFits: !button || (button.top >= handle.bottom && button.left >= frame.left && button.right <= frame.right),
        };
      });
      assert(bounds.fits && bounds.aligned && bounds.centered && bounds.ordered, JSON.stringify(bounds));
      assert.equal(bounds.textAlign, "center");
      assert.equal(bounds.accent, "");
      assert.equal(bounds.background, "none");
      assert.equal(bounds.radius, width <= 560 ? "21px" : "24px");
      assert.equal(bounds.avatarSize, width <= 560 ? 54 : 60);
      if (bounds.action) {
        assert(bounds.actionFits, JSON.stringify(bounds));
        assert(bounds.action[0] >= 48 && bounds.action[1] && bounds.action[2], JSON.stringify(bounds));
      }
    }
    const accents = await cards.evaluateAll(nodes => nodes.map(node => getComputedStyle(node).getPropertyValue("--contact-accent")));
    assert(accents.every(accent => accent === ""));
    const initials = cards.nth(1).locator('[data-slot="avatar-fallback"]');
    assert.equal(await initials.textContent(), "НС");
    await grid.screenshot({ path: join(output, `${width}x${height}.png`), animations: "disabled" });
    if (!sphere) {
      const placesGrid = page.getByRole("list", { name: "Места рядом" });
      await placesGrid.waitFor();
      const placeCards = placesGrid.getByRole("listitem");
      assert.equal(await placeCards.count(), 3);
      const placeColumns = await placesGrid.evaluate(node => getComputedStyle(node).gridTemplateColumns.split(" ").length);
      assert.equal(placeColumns, width < 768 ? 1 : width <= 1080 ? 3 : 4);
      const expectedAvatarSize = width <= 560 ? 54 : 60;
      for (const placeCard of await placeCards.all()) {
        assert.equal(Math.round(await placeCard.locator('[data-slot="avatar"]').evaluate(node => node.getBoundingClientRect().width)), expectedAvatarSize);
        assert.equal(await placeCard.evaluate(node => getComputedStyle(node).backgroundImage), "none");
      }
      assert.match(await placeCards.first().locator('[data-slot="avatar"] img').getAttribute("src"), /\/art\/coffee\.svg$/);
      assert.equal(await placeCards.nth(1).locator('[data-slot="avatar-fallback"]').textContent(), "AB");
      assert.equal(await placeCards.first().getByRole("link", { name: "Яндекс Карты: ХОНГ" }).count(), 0);
      assert.equal(await placeCards.nth(1).getByRole("link", { name: /Яндекс Карты/ }).count(), 0);
      if ((width === 390 && height === 844) || [1024, 1440].includes(width)) {
        await page.locator('ul[aria-label="Места рядом"]').screenshot({ path: join(output, `${width}x${height}-place-cards.png`), animations: "disabled" });
      }
      assert.equal(await placeCards.last().getByRole("button", { name: /Роллапп/ }).count(), 0);
      assert.match(await placeCards.first().getByRole("button", { name: "Жду на Роллапп · ХОНГ" }).textContent(), /Жду на Роллапп \(7\)/);
      assert.match(await placeCards.nth(1).getByRole("button", { name: "Ждёте на Роллапп · AF Brew" }).textContent(), /Ждёте на Роллапп/);
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      if (width === 1024) {
        const waitButton = placeCards.first().getByRole("button", { name: /Роллапп · ХОНГ/ });
        const completePlaceWait = () => page.evaluate(() => {
          const complete = window.completePlaceWait;
          window.completePlaceWait = undefined;
          complete();
        });
        await waitButton.click();
        assert.equal(await waitButton.getAttribute("aria-busy"), "true");
        assert(await waitButton.isDisabled());
        await completePlaceWait();
        await placeCards.first().getByRole("alert").waitFor();
        await waitButton.waitFor();
        assert.match(await waitButton.textContent(), /\(7\)/);
        await waitButton.click();
        await completePlaceWait();
        const waitingButton = placeCards.first().getByRole("button", { name: /Ждёте на Роллапп · ХОНГ/ });
        await waitingButton.waitFor();
        assert.match(await waitingButton.textContent(), /\(8\)/);
        await waitingButton.click();
        await completePlaceWait();
        await waitButton.waitFor();
        assert.deepEqual(await page.evaluate(() => window.waitCalls), [true, true, false]);
      }
      if (!sphere) {
        const placeOpener = placeCards.first().getByRole("button", { name: "Открыть карточку места ХОНГ" });
        await placeOpener.evaluate(node => node.scrollIntoView({ block: "center", behavior: "instant" }));
        const sourceY = await page.evaluate(() => scrollY);
        await placeOpener.click();
        const drawer = page.locator(".place-listing-details");
        await drawer.getByText("Лапшичная в контейнере «Третьего кластера».").waitFor();
        await drawer.getByText("Рейтинг 4,9 · 321 отзывов").waitFor();
        const gallery = drawer.getByRole("region", { name: "Галерея ХОНГ" });
        assert.equal(await gallery.getByRole("link").count(), 3);
        assert.equal(await gallery.getByRole("img", { name: "ХОНГ, фото 1" }).getAttribute("src"), "/art/coffee.svg");
        assert.equal(await gallery.getByRole("link", { name: "Открыть фото 1 места ХОНГ в Яндекс Картах" }).getAttribute("href"), "https://yandex.ru/maps/org/hong/1/gallery/");
        const previousPhoto = gallery.getByRole("button", { name: "Предыдущее фото" });
        const nextPhoto = gallery.getByRole("button", { name: "Следующее фото" });
        await nextPhoto.waitFor();
        assert(await previousPhoto.isDisabled());
        assert.equal(await gallery.locator('[data-slot="carousel-content"]').evaluate(node => getComputedStyle(node).overflowX), "hidden");
        await nextPhoto.click();
        await page.waitForFunction(() => !document.querySelector('[data-slot="carousel-previous"]').disabled);
        assert.equal(await previousPhoto.isDisabled(), false);
        assert.equal(await drawer.getByText("ежедневно, 12:00–23:00").count(), 1);
        assert.equal(await drawer.getByRole("link", { name: "+7 (812) 000-00-00" }).getAttribute("href"), "tel:+78120000000");
        assert.equal(await drawer.getByRole("link", { name: "Яндекс Карты: ХОНГ" }).getAttribute("href"), "https://yandex.ru/maps/org/hong/1/");
        if (width < 768) {
          assert.equal(await page.locator('[data-slot="drawer-popup"]').count(), 0);
          assert.equal(await drawer.getAttribute("data-mobile-page"), "true");
          assert.equal(await drawer.getByRole("heading", { name: "ХОНГ" }).count(), 1);
          const back = await drawer.getByRole("button", { name: "Назад: Каталог" }).boundingBox();
          const wait = await drawer.getByRole("button", { name: /Роллапп · ХОНГ/ }).boundingBox();
          assert.equal(back.height, 48);
          assert.equal(wait.height, 48);
          assert.equal(wait.y, back.y);
          assert.equal(wait.x - back.x - back.width, 8);
          assert(wait.x + wait.width <= width - 16);
          assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        } else assert.equal(await drawer.getAttribute("data-swipe-direction"), "right");
        const mountedPlacesGrid = page.locator('ul[aria-label="Места рядом"]');
        assert.equal(await mountedPlacesGrid.count(), 1);
        assert(await mountedPlacesGrid.evaluate(node => node.isConnected));
        assert.equal(new URLSearchParams(await page.locator("[data-search]").textContent()).get("place"), "hong");
        await page.screenshot({ path: join(output, `${width}x${height}-place-details.png`), scale: "css", animations: "disabled" });
        await drawer.getByRole("button", { name: width < 768 ? "Назад: Каталог" : "Закрыть" }).click();
        await drawer.waitFor({ state: "detached" });
        assert.equal(new URLSearchParams(await page.locator("[data-search]").textContent()).has("place"), false);
        await placesGrid.waitFor();
        assert(await placeOpener.evaluate(node => document.activeElement === node));
        if (width < 768) {
          assert.equal(await page.evaluate(() => scrollY), sourceY);
          await placeCards.last().getByRole("button", { name: "Открыть карточку места Место без кнопки" }).click();
          await drawer.getByRole("heading", { name: "Место без кнопки" }).waitFor();
          assert.equal(await drawer.locator("[data-content-page-actions]").count(), 0);
          await page.goBack();
          await drawer.waitFor({ state: "detached" });
          await placesGrid.waitFor();
          assert(!new URL(page.url()).searchParams.has("place"));
        }
        if (width === 1024) {
          await placeCards.nth(1).getByRole("button", { name: "Открыть карточку места AF Brew" }).click();
          await drawer.getByText("Пивоварня и тапрум в Санкт-Петербурге. Адрес: Курляндская ул., 48.").waitFor();
          await drawer.getByRole("button", { name: "Закрыть" }).click();
          await drawer.waitFor({ state: "detached" });
          await placeCards.last().getByRole("button", { name: "Открыть карточку места Место без кнопки" }).click();
          await drawer.getByText("Кино в подборке мест Санкт-Петербурга.").waitFor();
          await drawer.getByRole("button", { name: "Закрыть" }).click();
          await drawer.waitFor({ state: "detached" });
        }
      }
    }
    const completeFollow = () => page.evaluate(() => {
      const complete = window.completeBusinessFollow;
      window.completeBusinessFollow = undefined;
      complete();
    });
    await profile.click({ modifiers: ["Control"] });
    await page.waitForFunction(() => document.activeElement?.textContent === "Открыть доступ");
    assert.deepEqual(await page.evaluate(() => window.followCalls), []);
    assert.equal(await page.locator("[data-location]").textContent(), "/__business-catalog");
    await allow.press("Enter");
    await page.waitForFunction(() => Boolean(window.completeBusinessFollow));
    assert.equal(await allow.getAttribute("aria-busy"), "true");
    assert(await allow.isDisabled());
    await completeFollow();
    await card.getByRole("alert").waitFor();
    await allow.click();
    await page.waitForFunction(() => Boolean(window.completeBusinessFollow));
    await completeFollow();
    await block.waitFor();
    if ([320, 1440].includes(width)) {
      await grid.screenshot({ path: join(output, `${width}x${height}-granted.png`), animations: "disabled" });
    }
    await block.click();
    await page.waitForFunction(() => Boolean(window.completeBusinessFollow));
    await completeFollow();
    await allow.waitFor();
    assert.deepEqual(await page.evaluate(() => window.followCalls), [true, true, false]);
    assert.equal(await page.locator("[data-location]").textContent(), "/__business-catalog");
    await page.keyboard.press("Tab");
    await profile.focus();
    assert.equal(await profile.evaluate(node => getComputedStyle(node, "::after").outlineStyle), "solid");
    await page.keyboard.press("Enter");
    await page.waitForFunction((path) => document.querySelector("[data-location]").textContent === path, sphere ? "/example-studio" : "/example-studio/products");
    const secondCard = cards.nth(1);
    await secondCard.scrollIntoViewIfNeeded();
    const cardBox = await secondCard.boundingBox();
    await page.mouse.click(cardBox.x + 12, cardBox.y + 12);
    await page.waitForFunction(() => document.querySelector("[data-location]").textContent.startsWith("/very-long-business-account"));
    assert.deepEqual(errors, []);
    await page.close();
    console.log(`PASS ${width}x${height}: direct consent, Ctrl-click focus, keyboard, retry and revoke`);
  }
  const page = await browser.newPage();
  await page.route("**/api/**", route => route.abort());
  await page.setViewportSize({ width: 390, height: 400 });
  await page.goto(`${origin}?wishlist&place=hong`);
  const detail = page.locator(".place-listing-details[data-mobile-page]");
  await detail.getByRole("heading", { name: "ХОНГ" }).waitFor();
  await page.evaluate(() => scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" }));
  const map = await detail.getByRole("link", { name: "Яндекс Карты: ХОНГ" }).boundingBox();
  const backToCatalog = detail.getByRole("button", { name: "Назад: Каталог" });
  assert(map.y + map.height <= (await backToCatalog.boundingBox()).y);
  await backToCatalog.click();
  await detail.waitFor({ state: "detached" });
  assert.deepEqual([...new URL(page.url()).searchParams], [["wishlist", ""]]);
  await page.goto(`${origin}?wishlist&place=missing`);
  await detail.getByText("Место не найдено").waitFor();
  await backToCatalog.click();
  await detail.waitFor({ state: "detached" });
  await page.goto(`${origin}?loading`);
  await page.getByRole("status").getByText(/Загружаем/).waitFor();
  await page.goto(`${origin}?empty`);
  await page.getByText("В этом разделе пока нет бизнес-аккаунтов").waitFor();
  await page.goto(`${origin}?error`);
  await page.getByRole("alert").waitFor();
  await page.getByRole("button", { name: "Повторить" }).click();
  await page.getByRole("list", { name: "Бизнес-аккаунты" }).waitFor();
  console.log(`PASS loading, empty and catalog retry. Screenshots: ${output}`);
} finally {
  await browser.close();
  await server.close();
}
