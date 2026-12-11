import assert from "node:assert/strict";
import { createServer } from "vite";
import { chromium } from "playwright-core";
import { browserLaunchOptions } from "./browser-runtime.mjs";
import { listenSmokeServer, smokeOrigin, smokePort } from "./smoke-server.mjs";

const server = await createServer({
  cacheDir: "node_modules/.vite-wish-demand",
  server: { host: "127.0.0.1", port: smokePort(), strictPort: true, hmr: false, watch: null },
  plugins: [{ name: "wish-demand-fixture", configureServer(vite) {
    vite.middlewares.use((req, res, next) => {
      if (!req.url.startsWith("/__wish-demand")) return next();
      const dark = new URL(req.url, "http://localhost").searchParams.has("dark");
      res.setHeader("Content-Type", "text/html");
      res.end(`<!doctype html><html class="${dark ? "dark" : ""}"><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/scripts/fixtures/wish-demand.jsx"></script></body></html>`);
    });
  } }],
});
await listenSmokeServer(server);
const browser = await chromium.launch(browserLaunchOptions());
const batch = { id: "fixture", title: "Пачка кофе", pickup: "Пункт выдачи", business: { name: "Витрина" },
  status: "collecting", deliveryOn: "2026-12-19", confirmOn: "2026-12-15", payOn: "2026-12-18", priceRolls: 50 };
const emptySeller = { edition: null, canPublish: false, batches: [] };
try {
  for (const [width, height] of [[320, 640], [390, 400], [390, 844], [768, 480], [1440, 900]]) {
    for (const dark of [false, true]) {
      const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: width < 768 ? 3 : 1 });
      const errors = [];
      const posted = [];
      let commitment = null;
      let showBatch = false;
      page.on("pageerror", error => errors.push(error.message));
      await page.route("**/api/**", async route => {
        const path = new URL(route.request().url()).pathname;
        const method = route.request().method();
        const json = data => route.fulfill({ json: data });
        if (path === "/api/wishlist-business/products/page") return json({ items: [] });
        if (path === "/api/wish-demand/seller") return json(emptySeller);
        if (path.startsWith("/api/dashboard/purchase-month")) return json({ totals: [], limits: [] });
        if (path === "/api/wish-demand/buyer/need-fixture") return json({ quantity: 2, batches: showBatch ? [{ ...batch, commitment }] : [] });
        if (method === "POST" && path === "/api/wish-demand/buyer/fixture") {
          posted.push(route.request().postDataJSON());
          commitment = { id: "commitment", needId: "need-fixture", quantity: 2,
            status: posted.at(-1).action === "cancel" ? "cancelled" : "ready" };
          return json({ commitment });
        }
        if (path === "/api/dashboard/purchase-needs/need-fixture") {
          posted.push(route.request().postDataJSON());
          return json({ task: {} });
        }
        errors.push(`Unexpected ${method} ${path}`);
        return route.abort();
      });
      const base = `${smokeOrigin(server)}/__wish-demand?${dark ? "dark&" : ""}`;
      const checkWidth = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);
      const open = async () => {
        const opener = page.getByRole("button", { name: "Настроить потребность" });
        await opener.focus();
        await page.keyboard.press("Enter");
        await page.getByRole("heading", { name: "Изменить потребность" }).waitFor();
      };
      await page.goto(base);
      await open();
      await page.getByText("Подходящих партий пока нет.").waitFor();
      const share = page.getByRole("switch", { name: "Включить в сводку спроса" });
      await share.focus();
      await page.keyboard.press("Space");
      assert.equal(await share.getAttribute("aria-checked"), "true");
      assert(await checkWidth());
      const save = page.getByRole("button", { name: "Сохранить", exact: true });
      const geometry = await save.evaluate(el => [el.getBoundingClientRect().height, getComputedStyle(el).borderTopLeftRadius]);
      assert.deepEqual(geometry, [48, "24px"]);
      await save.click();
      await page.getByRole("heading", { name: "Изменить потребность" }).waitFor({ state: "hidden" });
      assert.deepEqual(posted.at(-1).demand, { category: "coffee", share: true, quantity: 2, intervalDays: 14 });

      showBatch = true;
      await open();
      await page.getByRole("button", { name: "Подтвердить готовность" }).click();
      await page.getByRole("button", { name: "Подтвердить", exact: true }).click();
      await page.getByText("Готовность подтверждена").waitFor();
      assert.deepEqual(posted.at(-1), { action: "ready", needId: "need-fixture", quantity: 2 });
      await page.getByRole("button", { name: "Отменить готовность" }).click();
      await page.getByRole("button", { name: "Подтвердить", exact: true }).click();
      await page.getByText("Подтверждение отменено").waitFor();
      if (width < 768) await page.goBack();
      else await page.keyboard.press("Escape");
      await page.getByRole("heading", { name: "Изменить потребность" }).waitFor({ state: "hidden" });

      for (const once of [false, true]) {
        await page.goto(`${base}review${once ? "&once" : ""}`);
        await page.getByRole("button", { name: "Настроить потребность" }).click();
        await page.getByRole("button", { name: "Повторить", exact: true }).click();
        const recurring = page.getByRole("switch", { name: "Регулярная покупка" });
        assert.equal(await recurring.getAttribute("aria-checked"), String(!once));
        const interval = page.getByRole("spinbutton", { name: "Интервал пополнения, дней" });
        if (once) assert.equal(await interval.count(), 0);
        else assert.equal(await interval.inputValue(), "14");
      }

      if (width === 390 && height === 400 && !dark) {
        await page.goto(`${base}legacy-country`);
        await open();
        assert.equal(await share.getAttribute("aria-checked"), "false", "consent must be given again when the delivery country changes");
        await save.click();
        await page.getByRole("heading", { name: "Изменить потребность" }).waitFor({ state: "hidden" });
        assert.equal(posted.at(-1).country, "RU");
        assert.equal(posted.at(-1).demand.share, false);
      }

      await page.goto(`${base}seller`);
      const sellerAction = page.getByRole("button", { name: "Спрос и партии", exact: true });
      assert.deepEqual(await sellerAction.evaluate(el => {
        const style = getComputedStyle(el);
        return [el.getBoundingClientRect().height, style.paddingLeft, style.paddingRight];
      }), [48, "24px", "24px"]);
      await sellerAction.focus();
      await page.keyboard.press("Enter");
      await page.getByText("Данных для сводки пока мало.").waitFor();
      await page.getByText("Партий пока нет.").waitFor();
      assert.equal(await page.getByRole("button", { name: "Создать партию" }).count(), 0);
      assert(await checkWidth());
      assert.deepEqual(errors, []);
      await page.screenshot({ path: `/tmp/rollapp-wish-demand-${width}-${height}-${dark ? "dark" : "light"}.png` });
      await page.close();
      console.log(`wish demand UI ${width}×${height}, ${dark ? "dark" : "light"}`);
    }
  }
} finally {
  await browser.close();
  await server.close();
}
