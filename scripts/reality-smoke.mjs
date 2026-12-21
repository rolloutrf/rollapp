import assert from "node:assert/strict";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build, preview } from "vite";
import { chromium } from "playwright-core";
import { browserLaunchOptions } from "./browser-runtime.mjs";
import { smokeOrigin } from "./smoke-server.mjs";

const outDir = await mkdtemp(join(tmpdir(), "rollapp-reality-"));
const sizes = [
  [320, 640],
  [390, 844],
  [768, 1024],
  [820, 900],
  [1024, 768],
  [1440, 900],
  [1920, 1080],
  [844, 390],
];
const failures = [];
let server, browser;

// Check the built module graph. The existing application bundle is shared
// with other pages, so only the additional scene payload has a size budget.
async function checkBudget() {
  const { output } = await build({ logLevel: "error", build: { outDir } });
  const chunks = new Map(output.filter((file) => file.type === "chunk").map((file) => [file.fileName, file]));
  const eager = new Set();
  function visit(name) {
    if (eager.has(name)) return;
    eager.add(name);
    chunks.get(name)?.imports.forEach(visit);
  }
  const files = new Set();
  for (const chunk of chunks.values()) {
    if (chunk.isEntry) visit(chunk.fileName);
    if (!chunk.moduleIds.some((id) => /\/(src\/modules\/reality|node_modules\/three)\//.test(id))) continue;
    files.add(chunk.fileName);
    for (const item of chunk.viteMetadata.importedAssets) files.add(item);
    for (const item of chunk.viteMetadata.importedCss) files.add(item);
  }
  let bytes = 0;
  for (const name of files) {
    assert(!eager.has(name), `${name} loaded on unrelated pages`);
    bytes += (await stat(join(outDir, name))).size;
  }
  assert([...files].filter((name) => name.endsWith(".webp")).length >= 6, "Missing scene textures or guide");
  assert(
    [...files].some((name) => /\/dusk-[^/]+\.webp$/.test(name)),
    "Missing dusk sky texture",
  );
  for (const model of ["palace", "traveller", "ensemble", "female", "male"]) {
    assert(
      [...files].some((name) => name.includes(`/${model}-`) && name.endsWith(".bin")),
      `Missing ${model} from the scene budget`,
    );
  }
  assert(bytes <= 4 * 1024 ** 2, `Scene exceeds 4 MiB (${bytes} bytes)`);
  console.log(
    `PASS lazy scene: ${files.size} files, ${bytes} bytes before compression, including models, sky and guide`,
  );
}

async function openScene(options = {}) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
  page.on("pageerror", (error) => failures.push(error.message));
  const origin = smokeOrigin(server);
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    // Static preview only. Supply presentation data at the transport boundary
    // and prevent any requests reaching a real API or an external host.
    if (url.origin === origin && url.pathname === "/api/reality" && route.request().method() === "GET") {
      const response = options.people?.(url, route.request().headers()) ?? { viewer: null, friends: [], next: null };
      return route.fulfill(response.status ? response : { json: response });
    }
    if (url.pathname.startsWith("/api/")) failures.push(url.pathname);
    if (url.origin !== origin || url.pathname.startsWith("/api/")) return route.abort();
    return route.continue();
  });
  if (options.unsupported)
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "gpu", { value: undefined });
      const getContext = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (type, ...args) {
        if (type === "webgl2") return null;
        return getContext.call(this, type, ...args);
      };
    });
  if (options.stale) {
    await page.route("**/assets/reality-page-*.js", (route) => route.abort());
  }
  await page.goto(origin + (options.compatible ? "/app/reality?renderer=webgl2" : "/реальность"));
  assert.equal(decodeURI(new URL(page.url()).pathname), "/реальность");
  if (options.stale) {
    const reload = page.getByRole("button", { name: "Перезагрузить страницу" });
    await reload.waitFor();
    await page.unroute("**/assets/reality-page-*.js");
    await reload.click();
  }
  if (!options.unsupported) {
    const ready = page.locator(".reality-navigation");
    const failed = page.getByRole("button", { name: "Повторить" });
    await ready.or(failed).waitFor();
    assert(await ready.isVisible(), await page.locator("main").innerText());
  }
  return page;
}

async function checkBounds(page) {
  const issues = await page.evaluate(() => {
    const errors = [];
    if (document.documentElement.scrollWidth > innerWidth) errors.push("root overflow");
    const controls = document.querySelectorAll(".reality-page button, .reality-page [role=combobox]");
    for (const control of controls) {
      const rect = control.getBoundingClientRect();
      if (!rect.width) continue;
      const name = control.getAttribute("aria-label") || control.innerText;
      if (
        rect.left < 0 ||
        rect.top < 0 ||
        rect.right > innerWidth ||
        rect.bottom > innerHeight ||
        rect.height !== 48 ||
        control.scrollWidth > control.clientWidth + 1
      )
        errors.push([name, rect.toJSON()]);
      if (control.hasAttribute("data-control-icon")) {
        const icon = control.querySelector("svg").getBoundingClientRect();
        if (rect.width !== 48 || icon.width !== 20 || icon.height !== 20) errors.push([name, "icon"]);
      }
      const atCenter = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
      if (!control.contains(atCenter)) errors.push([name, "obscured"]);
    }
    for (const [i, first] of controls.entries()) {
      const a = first.getBoundingClientRect();
      if (!a.width) continue;
      for (let j = i + 1; j < controls.length; j++) {
        const second = controls[j];
        const b = second.getBoundingClientRect();
        if (b.width && a.right > b.left && a.bottom > b.top && a.left < b.right && a.top < b.bottom)
          errors.push([first.title || first.innerText, second.title || second.innerText, "overlap"]);
      }
    }
    return errors;
  });
  assert.deepEqual(issues, [], JSON.stringify([page.viewportSize(), issues]));
}

async function resize(page, width, height) {
  await page.setViewportSize({ width, height });
  await page.waitForFunction(() => {
    const canvas = document.querySelector("canvas[data-backend]");
    return canvas?.clientWidth === innerWidth && canvas.clientHeight === innerHeight;
  });
  // Let ResizeObserver and the renderer apply the new camera aspect before sampling markers.
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}

async function screenshot(page, name) {
  await page.screenshot({ path: `exports/reality/${name}.jpg`, quality: 91 });
}

async function checkPalace(page) {
  await resize(page, 1440, 900);
  await page.keyboard.press("5");
  await page.locator('.reality-page[data-mode="woman"]').waitFor();
  await page.getByRole("combobox", { name: "Выбрать ракурс" }).click();
  await page.getByRole("option", { name: "Герои", exact: true }).click();
  const back = page.getByRole("button", { name: "К истории", exact: true });
  await back.waitFor();
  const view = (name) => page.getByRole("button", { name, exact: true });
  const portraits = [
    ["pair", "Вместе"],
    ["man", "Мужчина"],
    ["woman", "Девушка"],
    ["cat", "Ребекка"],
  ];
  const ready = view("Вместе");
  const failed = view("Повторить");
  await ready.or(failed).waitFor();
  assert(await ready.isVisible(), await page.locator("main").innerText());
  const canvas = page.locator("canvas[data-backend]");
  assert(["WebGPU", "WebGL 2"].includes(await canvas.getAttribute("data-backend")));
  for (const [id, name] of portraits) {
    await view(name).click();
    await page.locator(`.reality-page[data-mode="${id}"]`).waitFor();
    assert.equal(await view(name).getAttribute("aria-pressed"), "true");
    await checkBounds(page);
    await screenshot(page, `heroes-${id}`);
  }
  await page.keyboard.press("1");
  await page.locator('.reality-page[data-mode="pair"]').waitFor();
  await view("Приблизить").click();
  await view("Вернуть камеру").click();
  for (const [w, h] of [
    [320, 640],
    [390, 844],
    [844, 390],
    [1440, 900],
  ]) {
    await resize(page, w, h);
    await checkBounds(page);
    await screenshot(page, `heroes-${w}`);
  }
  await back.click();
  await page.locator(".reality-notes").waitFor();
  await page.locator(".reality-navigation").waitFor();
  await checkBounds(page);
  console.log("PASS switch to the detail scene and restore the square");
}

async function checkViews(page) {
  const button = (name) => page.getByRole("button", { name, exact: true });
  const mode = async (id) => page.locator(`.reality-page[data-mode="${id}"]`).waitFor();
  const backend = await page.locator(".reality-scene").getAttribute("data-backend");
  assert(["WebGPU", "WebGL 2"].includes(backend));
  if (await page.evaluate(async () => Boolean(await navigator.gpu?.requestAdapter()))) assert.equal(backend, "WebGPU");
  await button("Смотреть историю").click();
  for (const id of [
    "near",
    "source",
    "spirit",
    "orbs",
    "soul",
    "leftPortrait",
    "woman",
    "rightPortrait",
    "man",
    "lake",
    "all",
  ]) {
    await mode(id);
    await checkBounds(page);
    await button("Следующая глава").click();
  }
  await page.locator(".reality-navigation").waitFor();
  await page.mouse.click(100, 154);
  await mode("spirit");
  await page.keyboard.press("Escape");
  await mode("all");
  await page.locator(".reality-notes").waitFor();
  await page.mouse.click(410, 307);
  await mode("woman");
  await button("Следующий ракурс").click();
  await mode("man");
  await page.keyboard.press("1");
  await button("Приблизить").click();
  await page.locator(".reality-world.free").waitFor();
  await button("Вернуть камеру").click();
  await page.locator(".reality-world:not(.free)").waitFor();
  await button("Продолжить").click();
  await button("Пауза").click();
  await button("Скрыть управление").click();
  await button("Показать управление").click();
  const fullscreen = button("На весь экран");
  if (await fullscreen.isVisible()) {
    await fullscreen.click();
    const exit = button("Выйти из полного экрана");
    const restore = button("Показать управление");
    await exit.or(restore).waitFor();
    if (await exit.isVisible()) await exit.click();
    else await restore.click();
  }
  await button("Включить звук").click();
  await button("Выключить звук").click();
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height });
    await page.mouse.move(0, 0);
    await page.keyboard.press("1");
    await mode("all");
    await page.waitForFunction(() => document.querySelector(".reality-notes")?.width === innerWidth);
    await checkBounds(page);
    await screenshot(page, `scene-${width}`);
    await page.evaluate(() => document.documentElement.classList.remove("dark"));
    await checkBounds(page);
    await page.evaluate(() => document.documentElement.classList.add("dark"));
    await page.keyboard.press("8");
    await button("Перейти к мужчине").click();
    await mode("soulMan");
    await checkBounds(page);
    await page.keyboard.press("5");
    await mode("woman");
    await checkBounds(page);
    if (width === 390) {
      await page.getByRole("combobox").click();
      await page.getByRole("option", { name: "К Дворцовой" }).click();
      await mode("near");
    }
    await button("О модели").click();
    const dialog = page.getByRole("dialog");
    await dialog.waitFor();
    await dialog.evaluate(async (el) => {
      await Promise.all(el.getAnimations().map((a) => a.finished.catch(() => {})));
    });
    const bounds = await dialog.boundingBox();
    assert(bounds.x >= 0 && bounds.y >= 0 && bounds.width + bounds.x <= width && bounds.height + bounds.y <= height);
    const scroll = dialog.locator("article");
    await scroll.evaluate((el) => {
      el.scrollTop = el.scrollHeight;
    });
    assert(
      await scroll.evaluate(
        (el) => el.scrollTop + el.clientHeight >= el.scrollHeight - 1 && el.scrollWidth <= el.clientWidth + 1,
      ),
    );
    if ([320, 844, 1440].includes(width)) await screenshot(page, `guide-${width}`);
    await button("Закрыть").click();
    await page.locator('[data-slot="dialog-content"]').waitFor({ state: "detached" });
    console.log(`PASS ${backend} ${width}×${height}: controls, views, guide`);
  }
  await checkPalace(page);
  await page.close();
}

async function checkParticipants() {
  const names = ["Ира Волкова", "Лев Орлов", "Борис Ким", "Кира Маркова", "Анна Великая", "Даша Глебова"];
  const everyone = Array.from({ length: 52 }, (_, index) => ({
    id: "user-" + index,
    name: names[index] ?? `Участник с очень длинным именем ${index}`,
    username: "nickname" + index,
    avatarUrl: index === 5 ? "/favicon.png" : "",
  }));
  let owner = everyone[0];
  let friends = everyone.slice(1);
  let unavailable = false;
  const page = await openScene({
    people(url, headers) {
      if (unavailable) return { status: 503, json: {} };
      const cursor = url.searchParams.get("after");
      if (cursor && headers["x-rollapp-account"] !== owner.id) failures.push("Missing pagination account scope");
      const offset = cursor ? friends.findIndex((p) => p.id === cursor) + 1 : 0;
      const chunk = friends.slice(offset, offset + 48);
      return { viewer: owner, friends: chunk, next: offset + chunk.length < friends.length ? chunk.at(-1).id : null };
    },
  });
  const button = (name) => page.getByRole("button", { name, exact: true });
  const mode = (id) => page.locator(`.reality-page[data-mode="${id}"]`).waitFor();
  const ready = (count) =>
    page.waitForFunction((count) => document.querySelectorAll(".reality-person").length === count, count);
  const closeDialog = () => page.locator('[data-slot="dialog-content"]').waitFor({ state: "detached" });
  const recheck = () => page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await ready(2);
  await checkBounds(page);
  await button("Люди в сцене").click();
  await page.getByRole("combobox", { name: "Мой образ" }).click();
  await page.getByRole("option", { name: "Мужской", exact: true }).click();
  await button("Вместе на площади").click();
  await closeDialog();
  await mode("together");
  await ready(6);
  const photo = page.locator('[data-person="5"] img');
  await photo.waitFor();
  assert(await photo.evaluate((img) => img.naturalWidth > 0));
  for (const [width, height] of [...sizes, [390, 400], [320, 400]]) {
    await resize(page, width, height);
    await page.waitForTimeout(350);
    await ready(6);
    await checkBounds(page);
    await screenshot(page, `friends-${width}-${height}`);
    console.log(`PASS ${width}×${height}: personal group, avatar buttons, paging`);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await button("Следующая группа").click();
  await button(everyone[6].name).waitFor();
  await page.locator('[data-person="3"]').click();
  await mode("all");
  await ready(2);
  await button(everyone[8].name).waitFor();
  await button("Люди в сцене").click();
  const search = page.getByRole("searchbox");
  await search.fill("@nickname50");
  await button(everyone[50].name).click();
  await closeDialog();
  await button(everyone[50].name).click();
  await mode("man");
  await page.keyboard.press("5");
  await mode("woman");
  await page.keyboard.press("1");
  await ready(2);
  await checkBounds(page);
  const newOwner = everyone[1];
  owner = newOwner;
  friends = [];
  await recheck();
  await button("Вы · " + newOwner.name).waitFor();
  await ready(1);
  await page.keyboard.press("6");
  await mode("all");
  await button("Люди в сцене").click();
  await page.getByText("В сцене пока только вы").waitFor();
  assert.equal(await page.getByRole("combobox", { name: "Мой образ" }).innerText(), "Нейтральный");
  assert.equal(await page.getByText(everyone[50].name).count(), 0);
  await button("Закрыть").click();
  await closeDialog();
  await screenshot(page, "alone");
  unavailable = true;
  await recheck();
  const retry = button("Повторить");
  await retry.waitFor();
  assert.equal(await page.locator("canvas").count(), 0);
  unavailable = false;
  owner = null;
  await retry.click();
  await page.locator(".reality-navigation").waitFor();
  assert.equal(await button("Люди в сцене").count(), 0);
  assert.equal(await page.locator(".reality-person").count(), 0);
  await page.close();
  console.log("PASS all pages, selection, personal appearance, account switch, solo, failure and guest retry");
}

try {
  await checkBudget();
  server = await preview({
    logLevel: "error",
    build: { outDir },
    preview: { host: "127.0.0.1", port: 0, strictPort: false },
  });
  browser = await chromium.launch(browserLaunchOptions());
  await checkParticipants();
  await checkViews(await openScene());
  const gl = await openScene({ compatible: true, stale: true });
  assert.equal(await gl.locator(".reality-scene").getAttribute("data-backend"), "WebGL 2");
  await gl.keyboard.press("4");
  await gl.locator('[data-mode="lake"]').waitFor();
  await screenshot(gl, "webgl");
  await gl.close();
  const unavailable = await openScene({ unsupported: true });
  await unavailable.setViewportSize({ width: 320, height: 480 });
  const retry = unavailable.getByRole("button", { name: "Повторить" });
  await retry.click();
  await retry.waitFor();
  await unavailable.waitForFunction(() => document.querySelector(".reality-status img")?.naturalWidth > 0);
  await checkBounds(unavailable);
  await screenshot(unavailable, "unsupported");
  assert.deepEqual(failures, []);
  console.log("PASS stale chunk recovery, WebGL 2, no GPU, retry, no unexpected API requests or page errors");
} finally {
  await browser?.close();
  await server?.close();
  await rm(outDir, { force: true, recursive: true });
}
