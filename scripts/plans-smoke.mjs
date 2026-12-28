import assert from "node:assert/strict";
import { createServer } from "vite";
import { chromium } from "playwright-core";
import { browserLaunchOptions } from "./browser-runtime.mjs";
import { listenSmokeServer, smokePort, smokeOrigin } from "./smoke-server.mjs";

const server = await createServer({
  cacheDir: "node_modules/.vite-plans",
  server: { host: "127.0.0.1", port: smokePort(), hmr: false, watch: null },
  plugins: [
    {
      name: "plans-fixture",
      configureServer(vite) {
        vite.middlewares.use(async (req, res, next) => {
          if (!req.url.startsWith("/app/wishes")) return next();
          res.setHeader("Content-Type", "text/html");
          res.end(
            await vite.transformIndexHtml(
              req.url,
              '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/scripts/fixtures/plans.jsx"></script></body></html>',
            ),
          );
        });
      },
    },
  ],
});
await listenSmokeServer(server);
const browser = await chromium.launch(browserLaunchOptions());
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(10000);
  page.setDefaultNavigationTimeout(60000);
  const errors = [];
  page.on("pageerror", (error) => {
    errors.push(error.message);
    console.error(error.message);
  });
  await page.emulateMedia({ reducedMotion: "reduce" });
  let response;
  await page.route("**/api/planning/plans**", (route) => {
    const req = route.request();
    if (req.method() === "GET") return route.fulfill({ json: { items: response ? [response] : [] } });
    const { kind, title, archived, ...details } = req.postDataJSON();
    response = { kind, title, archived, details, key: "plan:one", revision: 1, links: [] };
    return route.fulfill({ json: { item: response } });
  });
  const button = (name) => page.getByRole("button", { name, exact: true });
  for (const [width, height] of [
    [320, 568],
    [390, 400],
    [1440, 400],
    [1280, 900],
  ])
    for (const dark of [false, true]) {
      await page.setViewportSize({ width, height });
      for (const goal of [true, false]) {
        response = null;
        await page.goto(smokeOrigin(server) + "/app/wishes?tab=" + (goal ? "goals" : "projects"));
        await page.evaluate((d) => document.documentElement.classList.toggle("dark", d), dark);
        const add = button(goal ? "Добавить цель" : "Добавить проект");
        await add.press("Enter");
        const title = page.getByLabel("Название", { exact: true });
        await title.fill("Новый план");
        if (goal) {
          await page.locator("#plan-deadline").click();
          await page.getByRole("grid").waitFor();
          if (width < 768) await page.goBack();
          else await page.keyboard.press("Escape");
          await page.getByRole("grid").waitFor({ state: "hidden" });
          assert.equal(await title.inputValue(), "Новый план");
          for (const key of ["impact","alignment","effort","urgency"]) {
            await page.locator("#plan-"+key).click();
            await page.getByRole("option",{name:key==="effort"?"1 · Минимум":"5 · Максимум"}).click();
          }
          await page.getByText("Стратегический приоритет · 100/100").waitFor();
          await page.locator("#plan-allocation").fill("20000");
          await page.locator("#plan-progress").fill("42");
        } else {
          await page.locator("#plan-budget").fill("15000");
          await button("Добавить этап").click();
          await page.getByLabel("Этап 1", { exact: true }).fill("Старт");
          await page.getByRole("checkbox").press("Space");
        }
        const save = button("Сохранить");
        assert.equal((await save.boundingBox()).height, 48);
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        await save.click();
        await button("Новый план").waitFor();
        assert(
          goal
            ? response.details.progress === 42 && response.details.allocation===20000
            : response.details.stages[0].done && response.details.budget === 15000,
        );
        await button("Действия с «Новый план»").click();
        await page.getByText("Связать с…", { exact: true }).waitFor();
      }
      console.log("PASS", width, height, dark);
    }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
  await server.close();
}
