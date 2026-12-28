import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { createServer } from "vite";
import { browserLaunchOptions } from "./browser-runtime.mjs";
import { listenSmokeServer, smokeOrigin } from "./smoke-server.mjs";
import { smokeBaseUiDependencies } from "./smoke-dependencies.mjs";
import { rollappMcpUrl } from "../shared/modules/profile/mcp-setup.js";

const server = await createServer({
  cacheDir: "node_modules/.vite-mcp-oauth",
  optimizeDeps: { include: smokeBaseUiDependencies },
  server: { host: "127.0.0.1", port: 0, strictPort: true, hmr: false, watch: null },
});
await listenSmokeServer(server);
const origin = smokeOrigin(server);
const browser = await chromium.launch(browserLaunchOptions());
const request = new URLSearchParams({
  client_id: "fixture", redirect_uri: "https://chatgpt.com/connector_platform_oauth_redirect",
  response_type: "code", scope: "rollapp offline_access", state: "r+state/=?&", code_challenge_method: "S256",
  resource: rollappMcpUrl, code_challenge: "v".repeat(43),
});
const path = "/oauth/mcp/authorize?" + request;
const user = { id: "oauth-owner", username: "oauth-test", name: "Проверка", accountType: "personal" };

async function check(width, height, theme) {
  const page = await browser.newPage({ viewport: { width, height }, colorScheme: theme });
  const errors = [];
  const decisions = [];
  const signIn = width === 320 || width === 1440;
  let authenticated = !signIn;
  let resumed;
  page.on("pageerror", error => errors.push(error.message));
  await page.route("**/*", route => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === "/__mcp-return") return route.fulfill({ contentType: "text/html", body: "ok" });
    if (!url.pathname.startsWith("/api/")) return route.continue();
    if (authenticated && url.pathname === "/api/presence" && req.method() === "POST") return route.fulfill({ json: { online: true } });
    if (url.pathname === "/api/me") return route.fulfill({ json: { user: authenticated ? user : null } });
    if (url.pathname === "/api/auth/yandex/config") return route.fulfill({ json: { enabled: true } });
    if (url.pathname === "/api/auth/yandex/start") {
      authenticated = true;
      resumed = url.searchParams.get("next");
      return route.fulfill({ status: 303, headers: { Location: path } });
    }
    if (url.pathname === "/api/mcp/oauth/preview") {
      const { search } = req.postDataJSON();
      if (search === "?incomplete=1") return route.fulfill({ status: 400, json: { error: "Неверная ссылка" } });
      if (new URLSearchParams(search).toString() !== request.toString()) errors.push("OAuth parameters changed");
      return route.fulfill({ json: { clientHost: "chatgpt.com" } });
    }
    if (url.pathname === "/api/mcp/oauth/authorize") {
      decisions.push(req.postDataJSON());
      return route.fulfill({ json: { redirect: origin + "/__mcp-return" } });
    }
    if (req.method() !== "GET") errors.push(req.method() + " " + url.pathname);
    return route.fulfill({ json: { spaces: [], lists: [], accounts: [], notifications: [] } });
  });
  try {
    await page.goto(origin + path);
    if (signIn) {
      await page.getByRole("link", { name: "Войти с Яндекс ID" }).click({ timeout: 10000 });
      await page.waitForURL(origin + path);
      assert.equal(resumed, path);
    }
    await page.getByText("chatgpt.com", { exact: true }).waitFor({ timeout: 10000 });
    await page.evaluate(dark => document.documentElement.classList.toggle("dark", dark), theme === "dark");
    const write = page.getByRole("switch", { name: "Разрешить запись" });
    const all = page.getByRole("switch", { name: "Все разделы" });
    for (const control of [write, all]) assert.equal(await control.getAttribute("aria-checked"), "false");
    assert.equal(decisions.length, 0);
    const allow = theme === "dark";
    if (allow) {
      await write.press("Space");
      await all.press("Space");
      await all.press("Tab");
      assert(await page.getByRole("button", { name: "Разрешить доступ" }).evaluate(node => document.activeElement === node));
    }
    for (const name of ["Разрешить доступ", "Отказать"]) {
      const button = page.getByRole("button", { name });
      await button.scrollIntoViewIfNeeded();
      const bounds = await button.boundingBox();
      assert(bounds.height >= 48 && bounds.x >= 0 && bounds.x + bounds.width <= width && bounds.y + bounds.height <= height + 1);
    }
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.screenshot({ fullPage: true, path: `/tmp/rollapp-oauth-consent-${width}x${height}-${theme}.png` });
    await page.getByRole("button", { name: allow ? "Разрешить доступ" : "Отказать" }).press("Enter");
    await page.waitForURL(origin + "/__mcp-return");
    assert.deepEqual(decisions, [{ search: "?" + request, accountId: user.id, allow, write: allow, all: allow }]);
    if (width === 320) {
      await page.goto(origin + "/oauth/mcp/authorize?incomplete=1");
      await page.getByText("Неверная ссылка").waitFor();
      assert.equal(await page.getByRole("button", { name: "Разрешить доступ" }).count(), 0);
    }
    assert.deepEqual(errors, []);
  } catch (error) {
    console.error(width, height, theme, errors, page.url(), (await page.locator("body").innerText()).slice(0, 340));
    throw error;
  } finally { await page.close(); }
}

try {
  for (const [width, height] of [[320, 568], [390, 844], [768, 900], [1440, 900], [390, 400], [1440, 400]]) {
    for (const theme of ["light", "dark"]) await check(width, height, theme);
    console.log(`PASS ${width}x${height}: MCP OAuth login, rights, keyboard, allow and deny in both themes`);
  }
} finally {
  await browser.close();
  await server.close();
}
