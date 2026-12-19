import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { createServer } from "vite";
import { chromium } from "playwright-core";
import { browserLaunchOptions } from "./browser-runtime.mjs";
import { listenSmokeServer, smokePort, smokeOrigin } from "./smoke-server.mjs";
import { smokeBaseUiDependencies } from "./smoke-dependencies.mjs";

const port = smokePort(process.env.PLANNING_CANVAS_PORT);
const server = await createServer({
  cacheDir: "node_modules/.vite-planning-canvas",
  optimizeDeps: { include: smokeBaseUiDependencies },
  server: { host: "127.0.0.1", port, strictPort: true, hmr: false, watch: null },
  plugins: [{
    name: "planning-canvas-fixture",
    configureServer(vite) {
      vite.middlewares.use(async (req, res, next) => {
        if (req.url.split("?")[0] !== "/app/planning") return next();
        res.setHeader("Content-Type", "text/html");
        res.end(await vite.transformIndexHtml(req.url, '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/scripts/fixtures/planning-canvas.jsx"></script></body></html>'));
      });
    },
  }],
});
await listenSmokeServer(server);
const origin = smokeOrigin(server);
const browser = await chromium.launch(browserLaunchOptions());
await mkdir("/tmp/rollapp-planning-canvas", { recursive: true });

function canvasTransport({ withCanvas = false, document = { version: 1, nodes: [], edges: [] } } = {}) {
  let sequence = 0;
  const canvases = new Map();
  if (withCanvas) canvases.set("canvas-smoke-user", {
    id: "canvas-smoke-user", title: "Первый холст", revision: 1,
    document, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
  });
  let offline = false;
  let interruptedResponse = false;
  const summary = ({ document: _document, ...canvas }) => canvas;
  const list = () => [...canvases.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).map(summary);
  return {
    setOffline: value => { offline = value; },
    interruptNextSave: () => { interruptedResponse = true; },
    snapshot: (id = [...canvases.keys()][0]) => canvases.get(id),
    async bind(context) {
      await context.route("**/api/**", async route => {
        const request = route.request();
        const pathname = new URL(request.url()).pathname;
        assert(pathname === "/api/planning/canvas" || pathname.startsWith("/api/planning/canvas/"));
        assert.equal(request.headers()["x-rollapp-account"], "canvas-smoke-user");
        if (offline) return route.abort();
        if (pathname === "/api/planning/canvas" && request.method() === "GET") {
          const first = canvases.values().next().value || { id: null, title: "Без названия", revision: 0, document: { version: 1, nodes: [], edges: [] } };
          return route.fulfill({ json: { canvases: list(), canvas: first } });
        }
        if (pathname === "/api/planning/canvas" && request.method() === "POST") {
          const id = `canvas-${++sequence}`;
          const now = new Date(Date.now() + sequence * 1000).toISOString();
          const saved = { id, title: request.postDataJSON().title, revision: 1, document: { version: 1, nodes: [], edges: [] }, createdAt: now, updatedAt: now };
          canvases.set(id, saved);
          return route.fulfill({ status: 201, json: { canvas: saved } });
        }
        const id = decodeURIComponent(pathname.slice("/api/planning/canvas/".length));
        const saved = canvases.get(id);
        if (request.method() === "GET") return saved
          ? route.fulfill({ json: { canvas: saved } })
          : route.fulfill({ status: 404, json: { error: "Холст не найден" } });
        if (request.method() === "DELETE") {
          const { revision } = request.postDataJSON();
          if (!saved || saved.revision !== revision) return route.fulfill({ status: saved ? 409 : 404, json: saved ? { code: "CANVAS_CONFLICT", canvas: saved } : { error: "Холст не найден" } });
          canvases.delete(id);
          return route.fulfill({ status: 204, body: "" });
        }
        assert.equal(request.method(), "PATCH");
        const { revision, document, title } = request.postDataJSON();
        if (revision !== saved.revision) {
          return route.fulfill({ status: 409, json: { code: "CANVAS_CONFLICT", canvas: saved } });
        }
        const next = { ...saved, revision: revision + 1, document: document ?? saved.document, title: title ?? saved.title, updatedAt: new Date().toISOString() };
        canvases.set(id, next);
        if (interruptedResponse) {
          interruptedResponse = false;
          return route.abort();
        }
        return route.fulfill({ json: { canvas: next } });
      });
    },
  };
}

const canvasUrl = `${origin}/app/planning?tab=canvas`;
const pendingKey = id => `rollapp:planning-canvas:pending:v2:canvas-smoke-user:${id}`;
const legacyKey = "rollapp:planning-canvas:v1:canvas-smoke-user";
const savedStatus = page => page.getByRole("status").filter({ hasText: /^Сохранено в аккаунте$/ }).waitFor({ state: "attached" });
const editIdea = async (page, oldText, text) => {
  await page.locator(".planning-canvas-node").filter({ hasText: oldText }).dblclick();
  await page.getByRole("textbox", { name: "Текст узла" }).fill(text);
  await page.getByRole("button", { name: "Выделение", exact: true }).click();
};

try {
  const viewports = [[320, 568], [390, 844], [390, 420], [768, 840], [820, 414], [1024, 768], [1440, 900], [1920, 1080]];
  const cases = ["light", "dark"].flatMap(colorScheme => viewports.map(([width, height]) => [width, height, colorScheme]));
  for (const [width, height, colorScheme] of cases) {
    const transport = canvasTransport();
    const context = await browser.newContext({ viewport: { width, height }, hasTouch: width < 768, isMobile: width < 768, colorScheme });
    await transport.bind(context);
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(canvasUrl, { waitUntil: "domcontentloaded" });
    await page.getByText("Холстов пока нет").waitFor();
    const chrome = page.getByRole("banner", { name: "Панель приложения" });
    const moreAction = page.getByRole("button", { name: "Другие действия" });
    assert.equal(await moreAction.count(), 0, "The library has its own card menus");
    const create = page.getByRole("button", { name: "Создать холст" });
    assert.equal(await create.evaluate(node => node.getBoundingClientRect().height), 48);
    await create.click();
    await page.getByRole("heading", { name: "Пустой холст" }).waitFor();
    const canvasId = "canvas-1";
    assert(transport.snapshot(canvasId), `${width}x${height}: created canvas opens`);
    assert.equal(await page.locator(".planning-canvas-node").count(), 0);
    const share = chrome.getByRole("button", { name: "Поделиться" });
    await chrome.getByRole("button", { name: "Другие действия" }).waitFor();
    assert.equal(await moreAction.count(), 1);
    const geometry = await page.locator(".planning-canvas").evaluate(canvas => {
      const bounds = node => node.getBoundingClientRect();
      const header = document.querySelector(".global-app-chrome");
      const actions = header.querySelector(".global-app-chrome__actions");
      const share = bounds(actions.querySelector("[aria-label='Поделиться']"));
      const more = bounds(actions.querySelector("[aria-label='Другие действия']"));
      const controls = [...canvas.querySelectorAll("button[data-control-icon]"), ...actions.querySelectorAll("button[data-control-icon]")].filter(button => button.getClientRects().length);
      const modes = bounds(canvas.querySelector(".planning-canvas__modes"));
      const side = bounds(canvas.querySelector(".planning-canvas__side"));
      const dock = bounds(canvas.querySelector(".planning-canvas__create"));
      const view = bounds(canvas.querySelector(".planning-canvas__view"));
      const workspace = bounds(canvas.querySelector(".planning-canvas__workspace"));
      const labels = [...canvas.querySelectorAll("h1, p[role='status']")];
      return {
        dark: document.documentElement.classList.contains("dark"),
        controls: controls.every(control => {
          const box = bounds(control);
          const glyph = bounds(control.querySelector("svg"));
          return box.width === 48 && box.height === 48 && glyph.width === 20 && glyph.height === 20
            && box.left >= 0 && box.top >= 0 && box.right <= innerWidth && box.bottom <= innerHeight;
        }),
        header: getComputedStyle(header).backgroundColor,
        paint: [getComputedStyle(header, "::before").content, getComputedStyle(header, "::after").content],
        adjacent: [more.left - share.right, more.top - share.top],
        workspace: workspace.top === bounds(canvas).top && workspace.top >= more.bottom,
        visuallyHidden: labels.length === 2 && labels.every(node => bounds(node).height === 1),
        layout: modes.right < side.left && modes.bottom < view.top && view.bottom < dock.top,
      };
    });
    assert.deepEqual(geometry, { dark: colorScheme === "dark", controls: true, header: "rgba(0, 0, 0, 0)", paint: ["none", "none"],
      adjacent: [8, 0], workspace: true, visuallyHidden: true, layout: true },
      `${width}x${height} ${colorScheme}: canvas chrome and geometry`);
    await share.press("Tab");
    assert(await moreAction.evaluate(button => button === document.activeElement));
    await page.keyboard.press("Enter");
    await page.getByRole("menuitem", { name: "Экспортировать JSON" }).waitFor();
    const popup = await page.getByRole("menu").boundingBox();
    assert(popup.x >= 0 && popup.y >= 0 && popup.x + popup.width <= width && popup.y + popup.height <= height);
    await page.keyboard.press("Escape");
    await page.getByRole("menu").waitFor({ state: "hidden" });
    await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Другие действия");
    assert.equal(transport.snapshot(canvasId).revision, 1);
    if (width === 320) {
      const clearance = await page.locator(".planning-canvas").evaluate(canvas => {
        const nav = document.createElement("div");
        nav.setAttribute("data-has-back", "");
        nav.className = "planning-fab-controls";
        const extras = document.createElement("div");
        extras.className = "planning-fab-extras";
        const extra = document.createElement("span");
        extra.setAttribute("data-control-icon", "");
        extra.style.width = "var(--layout-control-size)";
        extras.append(extra);
        nav.append(extras);
        document.body.append(nav);
        const root = document.documentElement;
        const dock = canvas.querySelector(".planning-canvas__create");
        const workspace = canvas.querySelector(".planning-canvas__workspace");
        const topBar = document.querySelector(".global-app-chrome");
        const bottomClearance = () => workspace.getBoundingClientRect().bottom - dock.getBoundingClientRect().bottom;
        const topClearance = () => workspace.getBoundingClientRect().top - topBar.getBoundingClientRect().bottom;
        const steady = bottomClearance();
        const steadyTop = topClearance();
        const topBeforePan = topBar.getBoundingClientRect().top;
        root.style.setProperty("--app-visual-top", "24px");
        root.style.setProperty("--app-visual-height", "400px");
        root.style.setProperty("--app-visual-bottom", "144px");
        root.setAttribute("data-overlay-keyboard", "");
        const keyboard = bottomClearance();
        const keyboardTop = topClearance();
        const pan = topBar.getBoundingClientRect().top - topBeforePan;
        const gap = extra.getBoundingClientRect().left - dock.getBoundingClientRect().right;
        root.style.removeProperty("--app-visual-top");
        root.style.removeProperty("--app-visual-height");
        root.style.removeProperty("--app-visual-bottom");
        root.removeAttribute("data-overlay-keyboard");
        nav.remove();
        return { steady, keyboard, steadyTop, keyboardTop, pan, gap };
      });
      assert.equal(clearance.steady, clearance.keyboard, "The canvas counts the visual viewport inset once");
      assert.equal(clearance.steadyTop, clearance.keyboardTop, "Top actions keep their clearance during VisualViewport panning");
      assert.equal(clearance.pan, 24);
      assert(clearance.gap >= 8, "Creation buttons leave room for the planning action stack");
    }
    const start = page.getByRole("button", { name: "Начать с майндмэпа" });
    assert.deepEqual(await start.evaluate(node => {
      const style = getComputedStyle(node);
      return [node.getBoundingClientRect().height, style.paddingLeft, style.paddingRight];
    }), [48, "24px", "24px"]);
    await start.click();
    await page.locator(".planning-canvas-node").first().waitFor();
    const palette = chrome.getByRole("button", { name: "Оформление выделения" });
    const removeSelection = chrome.getByRole("button", { name: "Удалить выделение" });
    for (const control of [palette, removeSelection]) {
      const box = await control.boundingBox();
      assert.deepEqual([box.width, box.height], [48, 48]);
      assert(box.x >= 0 && box.x + box.width <= width);
    }
    assert.equal((await moreAction.boundingBox()).x - (await share.boundingBox()).x, 56);
    assert.equal(await page.locator(".planning-canvas-node").count(), 4, `${width}x${height}: template nodes`);
    assert.equal(await page.locator(".planning-canvas__edge").count(), 3, `${width}x${height}: template edges`);
    assert.equal(await page.locator(".planning-canvas-node[data-selected]").count(), 1);

    const root = page.locator(".planning-canvas-node").filter({ hasText: "Моя идея" });
    await root.dblclick();
    const editor = page.getByRole("textbox", { name: "Текст узла" });
    await editor.fill("Запуск продукта");
    await page.getByRole("button", { name: "Выделение", exact: true }).click();
    const editedRoot = page.locator(".planning-canvas-node").filter({ hasText: "Запуск продукта" });
    await editedRoot.waitFor();
    await editedRoot.click();
    assert.equal(await page.locator(".planning-canvas-node[data-selected]").count(), 1, `${width}x${height}: edited node stays selected`);
    assert.equal(await page.locator(".planning-canvas-node__branch").count(), 4, `${width}x${height}: selected node exposes branch actions`);
    await page.getByRole("button", { name: "Добавить ветвь справа" }).click();
    assert.equal(await page.locator(".planning-canvas-node").count(), 5, `${width}x${height}: one branch action adds one node`);
    await editor.fill("Проверить гипотезу");
    await page.getByRole("button", { name: "Выделение", exact: true }).click();
    await palette.focus();
    await page.keyboard.press("Enter");
    const violet = page.getByRole("button", { name: "Фиолетовый" });
    const swatch = await violet.elementHandle();
    await page.waitForFunction(button => button.getBoundingClientRect().height === 48, swatch);
    await violet.focus();
    await page.keyboard.press("Escape");
    await page.waitForFunction(button => button === document.activeElement, await palette.elementHandle());
    assert.equal(await page.locator(".planning-canvas-node").count(), 5);
    assert.equal(await page.locator(".planning-canvas__edge").count(), 4);

    await page.getByRole("button", { name: "Добавить стикер" }).click();
    await editor.fill("Обсудить с командой");
    await page.getByRole("button", { name: "Выделение", exact: true }).click();
    assert.equal(await page.locator('.planning-canvas-node[data-kind="sticky"]').count(), 1);
    await page.keyboard.press("Control+z");
    assert.equal(await page.locator(".planning-canvas-node").count(), 6, `${width}x${height}: text edit is its own undo step`);
    await page.keyboard.press("Control+z");
    assert.equal(await page.locator(".planning-canvas-node").count(), 5, `${width}x${height}: undo creation`);
    await page.keyboard.press("Control+y");
    await page.keyboard.press("Control+y");
    assert.equal(await page.locator(".planning-canvas-node").count(), 6, `${width}x${height}: redo creation`);

    const beforeZoom = await page.locator(".planning-canvas__world").getAttribute("style");
    await page.locator(".planning-canvas__zoom-value").click();
    const afterZoom = await page.locator(".planning-canvas__world").getAttribute("style");
    assert.notEqual(afterZoom, beforeZoom, `${width}x${height}: zoom changes viewport`);
    await page.getByRole("button", { name: "Показать всё" }).click();
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `${width}x${height}: no horizontal root overflow`);
    assert(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight + 1), `${width}x${height}: no vertical root overflow`);

    await page.waitForFunction(key => localStorage.getItem(key) === null, pendingKey(canvasId));
    await savedStatus(page);
    assert(transport.snapshot(canvasId).document.nodes.some(node => node.text === "Обсудить с командой"));
    await page.screenshot({ path: `/tmp/rollapp-planning-canvas/${width}x${height}-${colorScheme}.png` });
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.locator(".planning-canvas-node").first().waitFor();
    assert.equal(await page.locator(".planning-canvas-node").count(), 6, `${width}x${height}: account persistence`);
    await page.goBack();
    await page.getByRole("link", { name: "Без названия" }).waitFor();
    assert.equal(await moreAction.count(), 0);
    assert.deepEqual(errors, [], `${width}x${height}: browser errors`);
    await context.close();
    console.log(`PASS ${width}x${height} ${colorScheme}: geometry, palette focus, template, editing, branch, sticky, undo/redo, zoom, persistence`);
  }

  {
    const transport = canvasTransport({ withCanvas: true, document: {
      version: 1,
      nodes: [
        { id: "a", kind: "idea", x: 23, y: 41, text: "Начало", color: "mint" },
        { id: "b", kind: "idea", x: 406, y: 77, text: "Продолжение", color: "slate" },
        { id: "c", kind: "sticky", x: 153, y: 320, text: "Заметка", color: "amber" },
      ],
      edges: [{ id: "ab", from: "a", to: "b" }, { id: "bc", from: "b", to: "c" }],
    } });
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await transport.bind(context);
    const page = await context.newPage();
    await page.goto(canvasUrl);
    await page.getByRole("link", { name: "Первый холст" }).click();
    const node = id => page.locator(`[data-node-id="${id}"]`);
    const selected = () => page.locator(".planning-canvas-node[data-selected]").evaluateAll(items => items.map(item => item.dataset.nodeId));
    const positions = () => page.locator(".planning-canvas-node").evaluateAll(items => Object.fromEntries(items.map(item => {
      const transform = new DOMMatrix(item.style.transform);
      return [item.dataset.nodeId, [transform.e, transform.f]];
    })));
    const saved = async action => {
      const patch = page.waitForResponse(response => response.ok() && response.request().method() === "PATCH");
      await action();
      await patch;
      await savedStatus(page);
    };
    const drag = async (id, dx, dy) => {
      const box = await node(id).boundingBox();
      const x = box.x + box.width / 2;
      const y = box.y + box.height / 2;
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + dx, y + dy, { steps: 6 });
    };
    const edgePath = () => page.locator(".planning-canvas__edge").first().getAttribute("d");
    await node("a").click();
    await node("b").click({ modifiers: ["Shift"] });
    assert.deepEqual(await selected(), ["a", "b"]);
    await node("b").click({ modifiers: ["Shift"] });
    assert.deepEqual(await selected(), ["a"]);
    await node("b").click({ modifiers: ["Shift"] });
    await page.locator(".planning-canvas__selection-bounds").waitFor();
    assert.equal(await page.locator(".planning-canvas-node__branch").count(), 0);
    const initialPositions = await positions();
    const initialEdge = await edgePath();
    await drag("a", 51, 32);
    await page.waitForFunction(before => new DOMMatrix(document.querySelector('[data-node-id="a"]').style.transform).e !== before, initialPositions.a[0]);
    const previewPositions = await positions();
    assert.deepEqual(previewPositions.b.map((value, index) => Math.round(value - previewPositions.a[index])), [383, 36]);
    assert.notEqual(await edgePath(), initialEdge);
    assert.equal(transport.snapshot().revision, 1);
    await saved(() => page.mouse.up());
    assert.deepEqual(await selected(), ["a", "b"]);
    assert.equal(transport.snapshot().revision, 2);

    await node("a").evaluate(item => item.addEventListener("gotpointercapture", event => {
      item.dataset.captureId = String(event.pointerId);
    }, { once: true }));
    await drag("a", 98, 44);
    await node("a").evaluate(item => {
      const id = Number(item.dataset.captureId);
      if (!item.hasPointerCapture(id)) throw new Error("Node did not capture its drag pointer");
      item.releasePointerCapture(id);
    });
    await page.mouse.up();
    // lostpointercapture cancels the preview through a React update. The raw
    // pointerup can return before that render commits on a busy browser.
    await page.waitForFunction(expected =>
      new DOMMatrix(document.querySelector('[data-node-id="a"]').style.transform).e === expected, previewPositions.a[0]);
    assert.deepEqual(await positions(), previewPositions);
    assert.equal(transport.snapshot().revision, 2);

    await drag("a", 110, 72);
    await page.keyboard.press("Escape");
    await page.mouse.up();
    assert.deepEqual(await positions(), previewPositions);
    assert.deepEqual(await selected(), ["a", "b"]);
    assert.equal(transport.snapshot().revision, 2);

    await page.keyboard.down("Shift");
    await drag("a", 63, 22);
    await saved(() => page.mouse.up());
    await page.keyboard.up("Shift");
    const shiftPositions = await positions();
    assert.equal(shiftPositions.a[1], previewPositions.a[1]);
    assert.notEqual(shiftPositions.a[0], previewPositions.a[0]);
    assert.equal(transport.snapshot().revision, 3);
    const sourceNodes = transport.snapshot().document.nodes;

    await page.keyboard.down("Alt");
    await drag("a", -60, 105);
    await page.waitForFunction(() => document.querySelectorAll(".planning-canvas-node").length === 5);
    assert.equal(transport.snapshot().document.nodes.length, 3);
    assert.equal(transport.snapshot().revision, 3);
    await saved(() => page.mouse.up());
    await page.keyboard.up("Alt");
    const copied = transport.snapshot().document;
    const copiedIds = await selected();
    assert.equal(copiedIds.length, 2);
    assert.deepEqual(copied.nodes.slice(0, 3), sourceNodes);
    assert.deepEqual(copied.edges.slice(2).map(({ from, to }) => [from, to]), [copiedIds]);
    assert.equal(transport.snapshot().revision, 4);
    await saved(() => page.keyboard.press("Control+z"));
    assert.deepEqual(await positions(), shiftPositions);
    assert.equal(transport.snapshot().document.edges.length, 2);

    const [a, b] = await Promise.all([node("a").boundingBox(), node("b").boundingBox()]);
    await page.mouse.move(Math.min(a.x, b.x) - 16, Math.min(a.y, b.y) - 16);
    await page.mouse.down();
    await page.mouse.move(Math.max(a.x, b.x) + 12, Math.max(a.y, b.y) + 12, { steps: 8 });
    await page.locator(".planning-canvas__selection-bounds").waitFor();
    assert.deepEqual(await selected(), ["a", "b"]);
    await page.mouse.up();
    await page.keyboard.press("Control+a");
    assert.deepEqual(await selected(), ["a", "b", "c"]);
    const revision = transport.snapshot().revision;
    const world = page.locator(".planning-canvas__world");
    const previousViewport = await world.getAttribute("style");
    await page.keyboard.press("h");
    await drag("a", 56, 20);
    await page.mouse.up();
    assert.notEqual(await world.getAttribute("style"), previousViewport);
    assert.deepEqual(await positions(), shiftPositions);
    assert.equal(transport.snapshot().revision, revision);

    await page.keyboard.press("v");
    await node("b").click();
    await saved(() => node("b").press("Control+Shift+Enter"));
    const editor = page.getByRole("textbox", { name: "Текст узла" });
    const [sibling] = await selected();
    assert.equal(transport.snapshot().document.edges.at(-1).from, "a");
    assert.equal(transport.snapshot().document.edges.at(-1).to, sibling);
    assert(await editor.evaluate(input => input === document.activeElement));
    await editor.fill("Новый сосед");
    await saved(() => editor.press("Control+Enter"));
    await page.waitForFunction(id => document.activeElement?.dataset.nodeId === id, sibling);
    await saved(() => page.keyboard.press("Control+z"));
    assert.equal(await node(sibling).textContent(), "Новая ветвь");
    await saved(() => page.keyboard.press("Control+z"));
    assert.equal(await node(sibling).count(), 0);
    await node("a").click();
    await saved(() => node("a").press("Control+Enter"));
    const [child] = await selected();
    assert.equal(transport.snapshot().document.edges.at(-1).to, child);
    assert.equal(transport.snapshot().document.edges.at(-1).from, "a");
    await context.close();
    console.log("PASS desktop nodes: Shift selection, live marquee, rigid drag, Escape, Shift axis, Alt copy, hand on nodes, keyboard branches and separate text undo");
  }

  for (const touch of [false, true]) {
    const transport = canvasTransport({ withCanvas: true, document: {
      version: 1,
      nodes: [
        { id: "question", kind: "idea", x: 0, y: 120, text: "Вопрос", color: "mint" },
        { id: "answer", kind: "idea", x: 420, y: 0, text: "Ответ", color: "slate" },
      ],
      edges: [],
    } });
    const context = await browser.newContext({
      viewport: touch ? { width: 390, height: 844 } : { width: 1440, height: 900 },
      hasTouch: touch, isMobile: touch,
    });
    await transport.bind(context);
    const page = await context.newPage();
    await page.goto(canvasUrl);
    await page.getByRole("link", { name: "Первый холст" }).click();
    const source = page.locator('[data-node-id="question"]');
    const target = page.locator('[data-node-id="answer"]');
    const fit = page.getByRole("button", { name: "Показать всё" });
    const edge = page.locator(".planning-canvas__edges g .planning-canvas__edge");
    const preview = page.locator(".planning-canvas__edge--preview");
    const currentRevision = () => transport.snapshot().revision;
    await fit.click();
    if (touch) await source.tap();
    else await source.click();
    const handle = page.getByRole("button", { name: "Добавить ветвь справа" });
    await handle.evaluate(button => button.addEventListener("gotpointercapture", event => {
      button.dataset.captureId = String(event.pointerId);
    }));
    const cdp = touch ? await context.newCDPSession(page) : null;
    const drag = async (destination = target) => {
      const start = await handle.boundingBox();
      const end = destination ? await destination.boundingBox() : { x: 2, y: 80, width: 0, height: 0 };
      const from = { x: start.x + start.width / 2, y: start.y + start.height / 2 };
      const to = { x: end.x + end.width / 2, y: end.y + end.height / 2 };
      if (cdp) {
        await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [from] });
        await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [to] });
      } else {
        await page.mouse.move(from.x, from.y);
        await page.mouse.down();
        await page.mouse.move(to.x, to.y, { steps: 8 });
      }
      await preview.waitFor({ state: "attached" });
      assert(await handle.evaluate(button => button.hasPointerCapture(Number(button.dataset.captureId))), "The branch retains native pointer capture");
      return () => cdp
        ? cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] })
        : page.mouse.up();
    };

    const release = await drag();
    assert.equal(await edge.count(), 0, "Connection preview does not edit the document");
    assert.equal(await target.getAttribute("data-link-target"), "true");
    const saved = page.waitForResponse(response => response.request().method() === "PATCH");
    await release();
    await saved;
    await savedStatus(page);
    assert.deepEqual(transport.snapshot().document.edges.map(({ from, to }) => [from, to]), [["question", "answer"]]);
    assert.equal(await page.locator(".planning-canvas-node").count(), 2, "Dragging does not add a branch");
    const revision = currentRevision();
    await (await drag())();
    await preview.waitFor({ state: "detached" });
    await (await drag(null))();
    await preview.waitFor({ state: "detached" });
    if (!touch) {
      let end = await drag();
      await handle.evaluate(button => button.releasePointerCapture(Number(button.dataset.captureId)));
      await end();
      await preview.waitFor({ state: "detached" });
      assert.equal(currentRevision(), revision, "Capture loss leaves the saved revision alone");

      end = await drag();
      await page.keyboard.press("Escape");
      await preview.waitFor({ state: "detached" });
      await end();
    }
    assert.equal(currentRevision(), revision, "Duplicate, outside drop and cancellation leave the saved revision alone");
    assert.equal(await edge.count(), 1);
    assert.equal(await page.locator(".planning-canvas-node").count(), 2);

    if (touch) {
      await page.getByRole("button", { name: "Другие действия" }).click();
      await page.getByRole("menuitem", { name: "Отменить" }).click();
    } else await page.keyboard.press("Control+z");
    await edge.waitFor({ state: "detached" });
    await savedStatus(page);
    const link = page.getByRole("button", { name: "Соединить узлы" });
    await link.focus();
    await page.keyboard.press("Enter");
    await source.focus();
    await page.keyboard.press("Space");
    await target.focus();
    await page.keyboard.press("Space");
    await edge.waitFor({ state: "attached" });
    await savedStatus(page);
    await page.reload();
    await edge.waitFor({ state: "attached" });

    if (cdp) {
      const dragNode = async () => {
        const box = await source.boundingBox();
        const from = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
        const to = { x: from.x + 24, y: from.y + 12 };
        await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [from] });
        await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [to] });
        await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      };
      const beforeMove = transport.snapshot();
      const moved = page.waitForResponse(response => response.request().method() === "PATCH");
      await dragNode();
      await moved;
      await savedStatus(page);
      const afterMove = transport.snapshot();
      assert.equal(afterMove.revision, beforeMove.revision + 1);
      assert.notEqual(afterMove.document.nodes[0].x, beforeMove.document.nodes[0].x);
      assert.deepEqual(afterMove.document.nodes[1], beforeMove.document.nodes[1]);
      assert.deepEqual(afterMove.document.edges, beforeMove.document.edges);
      await page.getByRole("button", { name: "Перемещение холста", exact: true }).tap();
      const world = page.locator(".planning-canvas__world");
      const beforePan = await world.getAttribute("style");
      await dragNode();
      assert.notEqual(await world.getAttribute("style"), beforePan);
      assert.deepEqual(transport.snapshot(), afterMove);
      console.log("PASS touch nodes: drag moves one node and its connector, hand pans from the node without saving");
    }

    if (!touch) {
      const board = page.getByRole("application", { name: "Рабочая область холста" });
      await page.getByRole("button", { name: "Другие действия" }).click();
      await page.getByRole("menuitemcheckbox", { name: "Миникарта" }).click();
      await page.getByRole("menu").waitFor({ state: "hidden" });
      const minimap = page.getByRole("button", { name: "Переместиться по миникарте" });
      await minimap.waitFor();
      await minimap.focus();
      await page.keyboard.press("Enter");
      const zoom = page.locator(".planning-canvas__zoom-value");
      const previousZoom = await zoom.textContent();
      await page.mouse.move(260, 440);
      await page.keyboard.down("Control");
      await page.mouse.wheel(0, 100);
      await page.keyboard.up("Control");
      await page.waitForFunction(({ previousZoom }) => document.querySelector(".planning-canvas__zoom-value").textContent !== previousZoom, { previousZoom });
      await board.dblclick({ position: { x: 260, y: 240 } });
      const editor = page.getByRole("textbox", { name: "Текст узла" });
      await editor.fill("Карточка из поля");
      await editor.press("Control+Enter");
      await savedStatus(page);
      assert.equal(transport.snapshot().document.nodes.length, 3);
      assert(transport.snapshot().document.nodes.some(node => node.text === "Карточка из поля"));
    }
    await context.close();
    console.log(`PASS ${touch ? "touch" : "mouse"}: connection capture and preview, save, cancelled and duplicate drops, undo, keyboard flow, reload`);
  }

  {
    const transport = canvasTransport();
    const context = await browser.newContext({ viewport: { width: 1024, height: 768 }, colorScheme: "dark" });
    await transport.bind(context);
    const page = await context.newPage();
    await page.goto(canvasUrl);
    await page.getByRole("button", { name: "Создать холст" }).click();
    await page.getByRole("heading", { name: "Пустой холст" }).waitFor();
    await page.getByRole("button", { name: "Начать с майндмэпа" }).click();
    await savedStatus(page);
    await page.goto(canvasUrl);
    await page.getByRole("button", { name: "Создать холст" }).click();
    await page.getByRole("heading", { name: "Пустой холст" }).waitFor();
    assert.equal(await page.locator(".planning-canvas-node").count(), 0, "new canvas has an independent document");
    await page.goto(canvasUrl);
    await page.screenshot({ path: "/tmp/rollapp-planning-canvas/library-1024x768.png" });
    await page.locator(".document-library-card").nth(0).getByRole("button", { name: /Действия:/ }).click();
    await page.getByRole("menuitem", { name: "Переименовать" }).click();
    await page.getByLabel("Название холста").fill("План запуска");
    await page.getByRole("button", { name: "Сохранить" }).click();
    await page.getByRole("link", { name: "План запуска" }).waitFor();
    assert.equal(await page.locator(".document-library-card").count(), 2, "library keeps multiple canvases");
    await page.locator(".document-library-card").nth(1).getByRole("button", { name: /Действия:/ }).click();
    await page.getByRole("menuitem", { name: "Удалить" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Удалить" }).click();
    await page.waitForFunction(() => document.querySelectorAll(".document-library-card").length === 1);
    assert.equal(await page.locator(".document-library-card").count(), 1, "canvas deletion updates the library");
    await context.close();
    console.log("PASS canvas library: create independent documents, rename and delete");
  }

  const transport = canvasTransport({ withCanvas: true });
  const desktop = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const mobile = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await Promise.all([transport.bind(desktop), transport.bind(mobile)]);
  await desktop.addInitScript(key => {
    if (sessionStorage.getItem("legacy-seeded")) return;
    sessionStorage.setItem("legacy-seeded", "1");
    localStorage.setItem(key, JSON.stringify({ version: 1, nodes: [{ id: "legacy", kind: "idea", x: 20, y: 40, text: "Старый холст", color: "blue" }], edges: [] }));
  }, legacyKey);
  const a = await desktop.newPage();
  const b = await mobile.newPage();
  await a.goto(canvasUrl);
  await a.getByRole("link", { name: "Первый холст" }).click();
  await a.getByText("Старый холст", { exact: true }).waitFor();
  await a.getByRole("button", { name: "Выбрать версию" }).click();
  await a.getByRole("alertdialog").getByRole("button", { name: "Сохранить этот холст" }).click();
  await savedStatus(a);
  assert.equal(await a.evaluate(key => localStorage.getItem(key), legacyKey), null);
  await b.goto(canvasUrl);
  await b.getByRole("link", { name: "Первый холст" }).click();
  await b.getByText("Старый холст", { exact: true }).waitFor();
  await b.locator(".planning-canvas-node").filter({ hasText: "Старый холст" }).dblclick();
  const mobileEditor = b.getByRole("textbox", { name: "Текст узла" });
  const autosave = b.waitForResponse(response => response.request().method() === "PATCH");
  await mobileEditor.fill("Изменено на телефоне");
  await autosave;
  await savedStatus(b);
  assert.equal(await mobileEditor.count(), 1, "Text sync does not require leaving the editor");
  await b.getByRole("button", { name: "Выделение", exact: true }).click();
  const fitControl = a.getByRole("button", { name: "Показать всё", exact: true });
  await fitControl.focus();
  const camera = await a.locator(".planning-canvas__world").getAttribute("style");
  const updated = a.waitForResponse(response => response.url().endsWith("/api/planning/canvas/canvas-smoke-user"));
  await a.evaluate(() => window.dispatchEvent(new Event("focus")));
  await updated;
  await a.getByText("Изменено на телефоне", { exact: true }).waitFor();
  assert(await fitControl.evaluate(node => document.activeElement === node));
  assert.equal(await a.locator(".planning-canvas__world").getAttribute("style"), camera);

  transport.setOffline(true);
  await editIdea(a, "Изменено на телефоне", "Черновик на компьютере");
  await a.getByRole("button", { name: "Повторить синхронизацию" }).waitFor();
  assert.match(await a.evaluate(key => localStorage.getItem(key), pendingKey("canvas-smoke-user")), /Черновик на компьютере/);
  await a.reload();
  await a.getByText("Черновик на компьютере", { exact: true }).waitFor();
  transport.setOffline(false);
  await editIdea(b, "Изменено на телефоне", "Новая версия с телефона");
  await savedStatus(b);
  await a.getByRole("button", { name: "Повторить синхронизацию" }).click();
  await a.getByRole("button", { name: "Выбрать версию" }).click();
  await a.getByRole("alertdialog").waitFor();
  assert.equal(transport.snapshot().document.nodes[0].text, "Новая версия с телефона");
  assert.match(await a.evaluate(key => localStorage.getItem(key), pendingKey("canvas-smoke-user")), /Черновик на компьютере/);
  await a.getByRole("button", { name: "Открыть из аккаунта" }).click();
  await a.getByText("Новая версия с телефона", { exact: true }).waitFor();
  assert.equal(await a.evaluate(key => localStorage.getItem(key), pendingKey("canvas-smoke-user")), null);

  transport.interruptNextSave();
  await editIdea(a, "Новая версия с телефона", "Сохранено при обрыве связи");
  await a.getByRole("button", { name: "Повторить синхронизацию" }).waitFor();
  const revisionAfterInterruption = transport.snapshot().revision;
  await a.getByRole("button", { name: "Повторить синхронизацию" }).click();
  await savedStatus(a);
  assert.equal(transport.snapshot().revision, revisionAfterInterruption);
  assert.equal(await a.evaluate(key => localStorage.getItem(key), pendingKey("canvas-smoke-user")), null);
  await b.reload();
  await b.getByText("Сохранено при обрыве связи", { exact: true }).waitFor();
  await mobile.addInitScript(key => {
    if (sessionStorage.getItem("second-legacy-seeded")) return;
    sessionStorage.setItem("second-legacy-seeded", "1");
    localStorage.setItem(key, JSON.stringify({ version: 1, nodes: [{ id: "old-device", kind: "idea", x: 20, y: 40, text: "Ещё один старый холст", color: "mint" }], edges: [] }));
  }, legacyKey);
  await b.reload();
  await b.getByRole("button", { name: "Выбрать версию" }).click();
  const conflict = b.getByRole("alertdialog");
  await conflict.getByText(/остался предыдущий холст/).waitFor();
  assert.equal(transport.snapshot().document.nodes[0].text, "Сохранено при обрыве связи");
  await conflict.getByRole("button", { name: "Отмена" }).click();
  await b.getByRole("button", { name: "Выбрать версию" }).click();
  await conflict.getByRole("button", { name: "Сохранить этот холст" }).click();
  await savedStatus(b);
  assert.equal(transport.snapshot().document.nodes[0].text, "Ещё один старый холст");
  assert.equal(await b.evaluate(key => localStorage.getItem(key), legacyKey), null);
  console.log("PASS independent mobile/desktop profiles: legacy import, text autosave, live refresh, offline reload/retry, protected conflicts, lost response");
} finally {
  await browser.close();
  await server.close();
}
