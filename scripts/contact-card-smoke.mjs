import { PLATFORM_HOST } from "../shared/modules/shell/applications.js";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright-core";
import { createServer } from "vite";
import { browserLaunchOptions } from "./browser-runtime.mjs";
import { listenSmokeServer, smokeOrigin, smokePort } from "./smoke-server.mjs";

const route = "/__contact-card";
const server = await createServer({
  cacheDir: "node_modules/.vite-contact-card-smoke",
  server: { host: "127.0.0.1", port: smokePort(), strictPort: true, hmr: false, watch: null },
  plugins: [{
    name: "public-contact-card-fixture",
    configureServer(vite) {
      vite.middlewares.use(async (request, response, next) => {
        if (request.url !== route) return next();
        response.setHeader("Content-Type", "text/html");
        response.end(await vite.transformIndexHtml(route, '<!doctype html><html class="dark"><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/scripts/fixtures/contact-card.jsx"></script></body></html>'));
      });
    },
  }],
});
await listenSmokeServer(server);
const origin = smokeOrigin(server);
const browser = await chromium.launch(browserLaunchOptions());
try {
  for (const [width, height] of [[320, 844], [390, 844], [768, 844], [820, 844], [1024, 844], [1440, 844], [1920, 844], [1440, 400], [390, 400]]) {
    const page = await browser.newPage({ viewport: { width, height }, hasTouch: width < 768 });
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.route("**/*", route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin || url.pathname.startsWith("/api/")) {
        errors.push("Unexpected request: " + url.pathname);
        return route.abort();
      }
      return route.continue();
    });
    await page.goto(origin + route);
    await page.getByRole("button", { name: "Визитка", exact: true }).click();
    const mobile = width < 768;
    const dialog = mobile ? page.locator("[data-mobile-form-page]:visible") : page.getByRole("dialog");
    await dialog.getByRole("heading", { name: "Цифровая визитка" }).waitFor();
    if (mobile) {
      assert.equal(await page.locator('[data-slot="drawer-popup"], [role="dialog"]').count(), 0);
      assert.equal((await dialog.boundingBox()).width, width);
      assert.equal(await dialog.locator("[data-native-form-actions] button").count(), 3);
    }
    const address = dialog.getByRole("link", { name: "https://роллапп.рф/тестовый-профиль", exact: true });
    await address.waitFor();
    assert.equal(await address.getAttribute("href"), new URL("/тестовый-профиль", `https://${PLATFORM_HOST}`).href);
    await dialog.getByRole("img", { name: /QR-код профиля/ }).waitFor();
    await page.evaluate(() => document.fonts.ready);

    for (const button of await dialog.locator("[data-control-bar] button").all()) {
      assert.equal(Math.round((await button.boundingBox()).height), 48);
      assert(await button.evaluate(element => element.scrollWidth <= element.clientWidth + 1));
      assert.deepEqual(await button.evaluate(element => {
        const style = getComputedStyle(element);
        return [style.borderTopLeftRadius, style.borderTopRightRadius, style.borderBottomRightRadius, style.borderBottomLeftRadius];
      }), ["24px", "24px", "24px", "24px"]);
    }
    assert(await dialog.locator("[data-contact-card-body]").evaluate(element => element.scrollWidth <= element.clientWidth));
    const bounds = await dialog.boundingBox();
    if (!mobile) assert(bounds.x >= 0 && bounds.y >= 0 && bounds.x + bounds.width <= width + 1 && bounds.y + bounds.height <= height + 1);

    await page.screenshot({ path: `/tmp/rollapp-qr-${width}-${height}.png`, animations: "disabled" });
    await address.scrollIntoViewIfNeeded();
    if (mobile) assert((await address.boundingBox()).y + (await address.boundingBox()).height <= (await dialog.locator("[data-native-form-actions]").boundingBox()).y);
    const more = dialog.getByRole("button", { name: "Ещё действия с визиткой" });
    await more.press("Enter");
    const menu = page.getByRole("menu");
    await menu.waitFor();
    const labels = await menu.getByRole("menuitem").allTextContents();
    assert(labels.includes("Сохранить контакт"));
    assert(labels.includes("Скачать данные профиля (JSON)"));
    await page.keyboard.press("Escape");
    await more.and(page.locator(":focus")).waitFor();
    if (mobile) await more.tap();
    else await more.click();
    const vcardDownload = page.waitForEvent("download");
    await menu.getByRole("menuitem", { name: "Сохранить контакт" }).click();
    assert.match(await readFile(await (await vcardDownload).path(), "utf8"), /^BEGIN:VCARD/);
    await menu.waitFor({ state: "hidden" });
    if (mobile) await more.tap();
    else await more.click();
    const dataDownload = page.waitForEvent("download");
    await menu.getByRole("menuitem", { name: "Скачать данные профиля (JSON)" }).click();
    const card = JSON.parse(await readFile(await (await dataDownload).path(), "utf8"));
    assert.equal(card.username, "synthetic-user");
    await menu.waitFor({ state: "hidden" });
    await dialog.getByRole("button", { name: mobile ? "Назад" : "Закрыть визитку", exact: true }).click();
    await dialog.waitFor({ state: "detached" });
    if (mobile) {
      await page.getByRole("button", { name: "Визитка", exact: true }).click();
      await dialog.getByRole("img").waitFor();
      await page.goBack();
      await dialog.waitFor({ state: "detached" });
      await page.getByRole("button", { name: "Визитка", exact: true }).waitFor();
    }
    assert.deepEqual(errors, []);
    await page.close();
    console.log("PASS " + width + "×" + height + " public profile link, QR, vCard, JSON, focus and geometry");
  }
} finally {
  await browser.close();
  await server.close();
}
