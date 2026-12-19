import assert from "node:assert/strict";
import { createServer } from "vite";
import { chromium } from "playwright-core";
import { browserLaunchOptions } from "./browser-runtime.mjs";
import { listenSmokeServer, smokeOrigin, smokePort } from "./smoke-server.mjs";

const pending = new Map();
const requests = new Map();
const image = '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="120"><rect width="240" height="120" fill="teal"/></svg>';
const server = await createServer({
  cacheDir: "node_modules/.vite-photo-loading",
  server: { host: "127.0.0.1", port: smokePort(), strictPort: true, hmr: false, watch: null },
  plugins: [{
    name: "photo-loading-fixture",
    configureServer(vite) {
      vite.middlewares.use(async (request, response, next) => {
        if (request.url.startsWith("/api/")) {
          unexpectedApi.push(request.url);
          response.writeHead(500).end();
        } else if (request.url === "/__photo-loading") {
          response.setHeader("Content-Type", "text/html");
          response.end(await vite.transformIndexHtml(request.url, '<!doctype html><html lang="ru"><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><div id="root"></div><script type="module" src="/scripts/fixtures/photo-loading.jsx"></script></body></html>'));
        } else if (request.url.startsWith("/photo-fixture/")) {
          const name = request.url.split("/").at(-1).replace(/\.svg$/, "");
          requests.set(name, (requests.get(name) || 0) + 1);
          if (name.startsWith("missing-")) {
            response.writeHead(404).end();
          } else {
            pending.set(name, () => {
              pending.delete(name);
              response.writeHead(200, { "Content-Type": "image/svg+xml", "Cache-Control": "public, max-age=3600" }).end(image);
            });
          }
        } else {
          next();
        }
      });
    },
  }],
});
const unexpectedApi = [];

async function release(name) {
  const deadline = Date.now() + 5000;
  while (!pending.has(name) && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 20));
  assert(pending.has(name), `Expected a request for ${name}`);
  pending.get(name)();
}

await listenSmokeServer(server);
const browser = await chromium.launch(browserLaunchOptions());
try {
  for (const [width, height] of [[320, 800], [390, 844], [768, 900], [820, 900], [1024, 900], [1440, 900], [1920, 1080], [390, 400]]) {
    requests.clear();
    const reducedMotion = height === 400;
    const page = await browser.newPage({ viewport: { width, height }, reducedMotion: reducedMotion ? "reduce" : "no-preference" });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(`${smokeOrigin(server)}/__photo-loading`);
    const detail = page.locator('[data-slot="wish-media"]');
    const detailPhoto = detail.locator("img");
    const heading = page.getByRole("heading", { name: /Позиция для проверки фото/ });
    const avatar = page.getByTestId("avatar");
    await heading.waitFor();
    assert.equal(await detailPhoto.getAttribute("loading"), "eager");
    assert.equal(await detailPhoto.getAttribute("fetchpriority"), "high");
    assert.equal(await detailPhoto.evaluate((node) => getComputedStyle(node).visibility), "hidden");
    assert.equal(await avatar.locator('[data-slot="avatar-fallback"]').innerText(), "РФ");
    assert.deepEqual(await avatar.boundingBox().then(({ width, height }) => [width, height]), [32, 32]);
    // The editor is a lazy module. Wait for its actual image before checking
    // the network, otherwise the assertion can run before it mounts.
    const documentPhoto = page.getByRole("img", { name: "Фото документа" });
    await documentPhoto.waitFor({ state: "attached" });
    assert.equal(await documentPhoto.getAttribute("loading"), "lazy");
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.equal(requests.has("missing-cover"), false, "Offscreen collection starts without image traffic");
    assert.equal(requests.has("document"), false, "Offscreen document starts without image traffic");

    const before = await detail.boundingBox();
    const headingBefore = await heading.boundingBox();
    assert(Math.abs(before.width / before.height - 4 / 3) < 0.01);
    if (width === 390 && !reducedMotion) await page.screenshot({ path: "/tmp/rollapp-photo-loading-mobile.png" });
    await release("detail");
    await detail.locator('img[data-photo-state="ready"]').waitFor();
    assert.equal(await detailPhoto.evaluate((node) => getComputedStyle(node).animationName), reducedMotion ? "none" : "rollapp-photo-reveal");
    assert.equal(await detailPhoto.evaluate((node) => node.naturalWidth), 240);
    assert.deepEqual(await detail.boundingBox(), before);
    assert.deepEqual(await heading.boundingBox(), headingBefore);

    await page.getByRole("button", { name: "Сменить аватар" }).click();
    await avatar.locator("img").waitFor({ state: "detached" });
    await release("avatar");
    assert.equal(await avatar.locator('[data-slot="avatar-fallback"]').innerText(), "РФ");
    assert.equal(requests.get("missing-avatar"), 1);

    await page.getByRole("button", { name: "Открыть заново" }).click();
    await detail.locator('img:is([data-photo-state="cached"], [data-photo-state="ready"])').waitFor();
    assert.equal(requests.get("detail"), 1, "Reopening reuses the browser image cache");
    if (width === 1440 || (width === 390 && !reducedMotion)) {
      await page.screenshot({ path: `/tmp/rollapp-photo-loaded-${width}.png`, animations: "disabled" });
    }

    const collection = page.getByTestId("collection");
    await collection.scrollIntoViewIfNeeded();
    await release("cover");
    const cover = collection.locator('img[data-photo-state="ready"]');
    await cover.waitFor();
    assert.equal(requests.get("missing-cover"), 1, "A failed candidate is attempted once");
    assert.equal(await cover.getAttribute("loading"), "lazy");
    await release("document");
    await documentPhoto.waitFor();
    await page.waitForFunction(() => document.querySelector('.ProseMirror img[data-photo-state="ready"]'));
    assert.equal(await documentPhoto.getAttribute("decoding"), "async");
    assert(await page.evaluate(() => document.documentElement.scrollWidth === innerWidth));
    assert.deepEqual(errors, []);
    await page.close();
    console.log(`PASS ${width}×${height}: lazy, reveal, stable detail, cache, failed and replaced sources`);
  }
  assert.deepEqual(unexpectedApi, []);
} finally {
  for (const resolve of pending.values()) resolve();
  await browser.close();
  await server.close();
}
