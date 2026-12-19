import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { createServer } from "vite";
import { browserLaunchOptions } from "./browser-runtime.mjs";
import { listenSmokeServer, smokeOrigin } from "./smoke-server.mjs";

const server = await createServer({
  cacheDir: "node_modules/.vite-presence",
  server: { host: "127.0.0.1", port: 0, watch: null, hmr: false },
});
await listenSmokeServer(server);
const browser = await chromium.launch(browserLaunchOptions());
try {
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  let online = true;
  await page.route("**/api/**", route => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === "/api/me") return route.fulfill({ json: { user: { id: "one" } } });
    assert.equal(request.headers()["x-rollapp-account"], "one");
    if (path === "/api/presence") {
      assert.equal(request.method(), "POST");
      return route.fulfill({ json: { online: true } });
    }
    if (path === "/api/presence/three") return route.fulfill({ json: { online: false } });
    assert.equal(path, "/api/presence/two");
    return route.fulfill({ json: { online } });
  });
  await page.route("**/presence-demo", route => route.fulfill({ contentType: "text/html", body:
    '<html class="dark"><div id="root"></div><script type="module" src="/scripts/fixtures/profile-presence.jsx"></script></html>' }));
  await page.goto(smokeOrigin(server) + "/presence-demo");
  const indicators = page.getByRole("img", { name: "В сети" });
  await indicators.nth(1).waitFor({ timeout: 15000 });
  await page.locator(".profile-portrait img").waitFor({timeout:5000});
  for (const width of [320,390,768,820,1024,1440,1920]) {
    await page.setViewportSize({width,height:width===390?400:844});
    for (const dot of await indicators.all()) {
      assert(await dot.evaluate(el => {
        const rect = el.getBoundingClientRect(), avatar = el.parentElement.getBoundingClientRect();
        const color = getComputedStyle(el).backgroundColor;
        return rect.width > 8 && rect.right <= avatar.right && rect.bottom <= avatar.bottom &&
          rect.x > avatar.x + avatar.width / 2 && color !== "rgba(0, 0, 0, 0)";
      }));
    }
    if ([390,1440].includes(width)) await page.screenshot({path:`/tmp/profile-presence-${width}.png`,clip:{x:0,y:0,width:Math.min(width,370),height:190}});
  }
  const change = page.getByText("Сменить");
  await change.click();
  assert.equal(await indicators.count(), 1);
  await change.click();
  await indicators.nth(1).waitFor();
  online = false;
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await page.waitForFunction(() => document.querySelectorAll(".profile-online").length === 1);
  assert.equal(await page.locator(".profile-portrait").last().locator(".profile-online").count(),0);
  await page.evaluate(() => window.dispatchEvent(new Event("offline")));
  await indicators.first().waitFor({state:"detached"});
  assert.deepEqual(errors, []);
  console.log("PASS presence, 7 widths, initials, image, expiry and disconnect");
} finally {
  await browser.close();
  await server.close();
}
