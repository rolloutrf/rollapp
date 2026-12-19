import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { browserLaunchOptions } from "./browser-runtime.mjs";
import { listenSmokeServer, smokeOrigin, smokePort } from "./smoke-server.mjs";
import { createServer } from "vite";
import { contactsFixture } from "./contacts-smoke-server.mjs";

const server = await createServer({
  cacheDir: "node_modules/.vite-contact-canvases",
  server: { host: "127.0.0.1", port: smokePort(), strictPort: true, hmr: false, watch: null },
  plugins: [contactsFixture],
});
await listenSmokeServer(server);
const origin = smokeOrigin(server);
const browser = await chromium.launch(browserLaunchOptions());
try {
  for (const [width, height] of [[390,844],[1440,844],[320,844],[768,844],[820,844],[1024,844],[1920,844],[1440,400],[390,400]]) {
    const page = await browser.newPage({ viewport: { width, height }, hasTouch: width < 768 });
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on("pageerror", error => { errors.push(error.message); console.error(error.message); });
    await page.route("**/api/**", route => { errors.push(route.request().url()); return route.abort(); });
    const click = name => page.getByRole("button", { name, exact: true }).click();
    const input = name => page.getByRole("textbox", { name, exact: true });
    const state = () => page.evaluate(() => window.feedTest.canvases[0].document);
    const create = async title => {
      await click("Новый холст");
      await input("Название холста").fill(title);
      await click("Создать холст");
      await page.getByRole("button", { name: title, exact: true }).waitFor();
    };
    try {
      await page.goto(origin + "/__contacts-feed?canvases", { timeout: 90000 });
      await page.evaluate(() => window.feedTest.setMoodLevel(5));
      if (width >= 768) await page.evaluate(() => { window.feedTest.setGraphAccess(true); document.documentElement.classList.remove("dark"); });
      await click("Открыть граф контактов");
      await click("Холсты");
      await create("Команда");
      const field = page.getByLabel("Поле холста", { exact: true });
      const place = async (x, y, id) => {
        if (width < 768) await field.tap({ position: { x, y } });
        else await field.click({ position: { x, y } });
        await page.getByRole("searchbox", { name: "Поиск контакта" }).fill("Контакт " + id);
        await page.getByRole("button", { name: new RegExp("^Контакт " + id) }).click();
        await page.locator(`[data-point="${Number(id)}"]`).waitFor();
      };
      await place(Math.round(width * .28), Math.round(height * .36), "001");
      await place(Math.round(width * .72), Math.round(height * .58), "134");
      const edge = field.locator("[data-board-edge]");
      const connect = async () => {
        await click("Контакт 001");
        await click("Добавить связь");
        const second = page.locator('[data-point="2"]');
        if (width < 768) await second.tap();
        else await second.click();
      };
      const originalNodes = (await state()).nodes;
      const revision = () => page.evaluate(() => window.feedTest.canvases[0].revision);
      const client = width < 768 ? await page.context().newCDPSession(page) : null;
      const touch = (type, position) => client.send("Input.dispatchTouchEvent", { type, touchPoints: position ? [position] : [] });
      const center = async id => {
        const { x, y, width, height } = await field.locator(`[data-point="${id}"]`).boundingBox();
        return { x: x + width/2, y: y + height/2 };
      };
      const checkTooltip = async id => {
        const tip = field.locator(".fb-graph__tooltip");
        await tip.getByText("Контакт " + id.padStart(3, "0"), { exact: true }).waitFor();
        const { x, y } = await center(id);
        const label = await tip.boundingBox();
        assert(label.x >= 0 && label.x + label.width <= width && label.y >= 0 && label.y + label.height <= height);
        assert(label.x <= x && label.x + label.width >= x);
        const gap = Math.max(y - label.y - label.height, label.y - y);
        assert(gap >= 12 && gap <= 16, "Keep the name next to its point, outside its ring");
        assert.equal(await tip.evaluate(el => getComputedStyle(el).pointerEvents), "none");
      };
      const preview = field.locator("[data-link-preview]");
      const held = field.locator("[data-touch-source]");
      if (client) await page.evaluate(() => {
        window.feedTest.pulses = [];
        Object.defineProperty(navigator, "vibrate", { value: innerWidth === 320 ? undefined : duration => {
          window.feedTest.pulses.push(duration);
          return true;
        } });
      });
      const holdPoint = async start => {
        const time = await page.evaluate(() => performance.now());
        await touch("touchStart", start);
        await held.waitFor();
        assert(await page.evaluate(() => performance.now()) - time >= 490);
        const ring = await held.locator(".contact-dot").evaluate(el => getComputedStyle(el, "::before").boxShadow);
        assert.match(ring, /rgb\(246, 196, 83\)/);
        assert.equal(await preview.count(), 0);
      };
      const movePoint = async (end, cancel = false) => {
        const start = await center("1");
        if (client) {
          await touch("touchStart", start);
          await touch("touchMove", end);
        } else {
          await page.mouse.move(start.x, start.y);
          await page.mouse.down();
          await page.mouse.move(end.x, end.y, { steps: 4 });
        }
        // Check the live position before release, including on top of another contact.
        await page.waitForFunction(({ x, y }) => {
          const r = document.querySelector('[data-point="1"]').getBoundingClientRect();
          return Math.abs(r.x + r.width / 2 - x) < 1 && Math.abs(r.y + r.height / 2 - y) < 1;
        }, end);
        if (client && cancel) await page.waitForTimeout(550);
        assert.equal(await held.count(), 0);
        assert.equal(await preview.count(), 0);
        if (client) await touch(cancel ? "touchCancel" : "touchEnd");
        else {
          if (cancel) await page.keyboard.press("Escape");
          await page.mouse.up();
        }
        if (cancel) assert.deepEqual(await center("1"), start);
      };
      const startPoint = await center("1");
      const destination = await center("134");
      await movePoint(destination, true);
      if (height === 844 && (width === 390 || width === 1440)) {
        // A normal drop inside another contact's hit area is still a move.
        await movePoint({ x: destination.x + 12, y: destination.y });
        assert.equal((await state()).links.length, 0);
        assert.equal((await state()).nodes[0].x, originalNodes[1].x + 12);
        await movePoint(startPoint);
        assert.deepEqual((await state()).nodes, originalNodes);
      }
      const before = await revision();
      if (client) {
        await page.locator('[data-point="1"]').tap();
        await page.getByRole("button", { name: "Добавить связь" }).waitFor();
        await click("Закрыть");
        await page.locator(".contact-panel").waitFor({ state: "detached" });
        assert.deepEqual(await page.evaluate(() => window.feedTest.pulses), []);
        await holdPoint(startPoint);
        await page.screenshot({ path: `/tmp/cc-hold-${width}-${height}.png` });
        await touch("touchEnd");
        await held.waitFor({ state: "detached" });
        assert.equal(await page.locator(".contact-panel").count(), 0);
        assert.deepEqual(await page.evaluate(() => window.feedTest.pulses), width === 320 ? [] : [15]);
        if (width === 390 && height === 844) {
          // Adding a second finger before or after activation cancels the link.
          for (const armed of [false, true]) {
            if (armed) await holdPoint(startPoint);
            else await touch("touchStart", startPoint);
            const pair = (type, other) => client.send("Input.dispatchTouchEvent", { type, touchPoints: [startPoint, other] });
            await pair("touchStart", destination);
            await pair("touchMove", { x: destination.x + 24, y: destination.y });
            await page.waitForTimeout(550);
            await touch("touchEnd");
            assert.equal(await held.count(), 0);
            assert.equal(await preview.count(), 0);
            assert.equal(await revision(), before);
            await click("Показать весь холст");
          }
          assert.deepEqual(await page.evaluate(() => window.feedTest.pulses), [15, 15]);
        }
      }
      const drawLink = async (from, to, cancel = false) => {
        const start = await center(from), end = await center(to);
        const middle = { x: (start.x + end.x)/2, y: (start.y + end.y)/2 };
        if (client) {
          await holdPoint(start);
          await touch("touchMove", middle);
        } else {
          await page.mouse.move(start.x, start.y);
          await page.keyboard.down("Shift");
          await page.mouse.down();
          await page.mouse.move(middle.x, middle.y, { steps: 3 });
        }
        await preview.waitFor();
        assert.deepEqual(await center(from), start);
        const lineEnd = () => preview.evaluate(line => {
          const p = new DOMPoint(line.x2.baseVal.value, line.y2.baseVal.value).matrixTransform(line.getScreenCTM());
          return { x: p.x, y: p.y };
        });
        const tip = await lineEnd();
        assert(Math.hypot(tip.x - middle.x, tip.y - middle.y) < 1);
        // Release slightly off-centre to check snapping through pointer capture.
        if (client) await touch("touchMove", { x: end.x + 9, y: end.y });
        else await page.mouse.move(end.x + 9, end.y);
        await field.locator(`[data-point="${to}"][data-highlighted]`).waitFor();
        const snapped = await lineEnd();
        assert(Math.hypot(snapped.x - end.x, snapped.y - end.y) < 1);
        if (cancel) await checkTooltip(to);
        if (cancel) await page.screenshot({ path: `/tmp/cc-drag-${width}-${height}.png` });
        if (client) await touch(cancel ? "touchCancel" : "touchEnd");
        else {
          if (cancel) await page.keyboard.press("Escape");
          await page.mouse.up();
          await page.keyboard.up("Shift");
        }
        await held.waitFor({ state: "detached" });
        await preview.waitFor({ state: "detached" });
        assert.equal(await page.locator(".contact-panel").count(), 0);
        assert.deepEqual((await state()).nodes, originalNodes);
      };
      if (width === 1440 && height === 844) {
        const start = await center("1");
        for (const end of [start, { x: start.x + 90, y: start.y }, { x: -5, y: start.y }]) {
          await page.keyboard.down("Shift");
          await page.mouse.move(start.x, start.y);
          await page.mouse.down();
          await page.mouse.move(start.x + 12, start.y);
          // A horizontal SVG line has a zero-height bounding box.
          assert.equal(await preview.evaluate(line => line.getTotalLength()), 12);
          await page.mouse.move(end.x, end.y);
          await page.keyboard.up("Shift");
          await page.mouse.up();
          await preview.waitFor({ state: "detached" });
          assert.equal(await revision(), before);
        }
      }
      await click("Увеличить");
      await drawLink("1", "134", true);
      assert.equal(await revision(), before);
      await page.evaluate(() => { window.feedTest.failPatch = true; });
      await drawLink("1", "134");
      await page.getByText("Не удалось сохранить", { exact: true }).waitFor();
      assert.equal((await state()).links.length, 0);
      assert.equal(await edge.count(), 0);
      await page.evaluate(() => { window.feedTest.failPatch = false; });
      await drawLink("1", "134");
      await edge.waitFor();
      await drawLink("134", "1");
      assert.equal(await revision(), before + 1);
      await click("Уменьшить");
      assert.equal(await page.locator(".contact-panel").count(), 0);
      assert.deepEqual((await state()).links, [{ from: "1", to: "134", label: "", direction: "none", color: "amber" }]);
      assert.equal(await edge.locator("line").first().evaluate(el => getComputedStyle(el).stroke !== "none"), true);
      const point = page.locator('[data-point="1"]');
      const box = await point.boundingBox();
      const old = (await state()).nodes[0];
      await movePoint({ x: box.x + 12, y: box.y + 50 });
      await page.waitForFunction(y => window.feedTest.canvases[0].document.nodes[0].y === y + 26, old.y);
      const moved = await point.boundingBox();
      assert.equal(moved.x, box.x - 12);
      assert.equal(moved.y, box.y + 26);
      assert(await page.evaluate(() => [...document.querySelectorAll(".contact-board-top button,.fb-graph__actions button")].every(b => {
        const r = b.getBoundingClientRect();
        return r.height === 48 && r.left >= 0 && r.right <= innerWidth;
      })));
      await place(Math.round(width * .72), Math.round(height * .28), "003");
      const outsider = page.locator('[data-point="3"]');
      const photo = outsider.locator("img");
      await photo.waitFor();
      assert.equal(await photo.getAttribute("loading"), "lazy");
      assert.equal((await photo.boundingBox()).width, 10);
      assert.equal(await photo.evaluate(el => el.naturalWidth), 2);
      await page.mouse.move(5, height / 2);
      const line = edge.locator("line").first();
      await page.locator(".fb-graph__tooltip").waitFor({ state: "hidden" });
      assert.equal(await field.locator(".contact-dot").count(), 3);
      assert.equal(await field.innerText(), "");
      assert.equal((await point.boundingBox()).width, 48);
      assert.equal((await point.locator(".contact-dot").boundingBox()).width, 7.5);
      assert.equal(await field.evaluate(el => getComputedStyle(el).getPropertyValue("--list-tile-accent").trim()), "#f2b84e");
      const rest = await line.evaluate(el => {
        const css = getComputedStyle(el);
        return [css.stroke, css.strokeOpacity, css.strokeWidth];
      });
      assert.notEqual(rest[0], "none");
      assert.deepEqual(rest.slice(1), ["0.29", "1px"]);
      await point.hover();
      await checkTooltip("1");
      assert.equal(await point.locator(".contact-dot").evaluate(el => getComputedStyle(el, "::before").boxShadow !== "none"), true);
      assert.equal(await outsider.locator(".contact-dot").evaluate(el => getComputedStyle(el).opacity), "0.43");
      assert.equal(await page.locator('[data-point="134"] .contact-dot').evaluate(el => getComputedStyle(el).opacity), "1");
      assert.match(await line.evaluate(el => getComputedStyle(el).stroke), /^url/);
      await page.screenshot({ path: `/tmp/cc-board-${width}-${height}.png` });
      await page.mouse.move(5, height / 2);
      await point.press("Tab");
      await checkTooltip("134");
      assert.equal(await field.locator("[data-highlighted]").getAttribute("data-point"), "134");
      await click("Контакт 003");
      await click("Убрать с холста");
      await click("Удалить");
      await click("Контакт 134");
      await click("Заменить контакт");
      await page.getByRole("searchbox", { name: "Поиск контакта" }).fill("Контакт 002");
      await page.getByRole("button", { name: /^Контакт 002/ }).click();
      await page.locator('[data-point="2"]').waitFor();
      assert.equal((await state()).links[0].to, "2");
      await click("Команда");
      await create("Семья");
      assert.equal(await page.locator("[data-point]").count(), 0);
      await click("Добавить точку");
      await page.getByRole("searchbox", { name: "Поиск контакта" }).waitFor();
      await page.keyboard.press("Escape");
      await page.getByRole("searchbox", { name: "Поиск контакта" }).waitFor({ state: "hidden" });
      assert.equal(await page.locator("[data-point]").count(), 0);
      // A pre-existing styled edge must open as one plain line without rewriting saved data.
      await page.evaluate(() => Object.assign(window.feedTest.canvases[0].document.links[0],
        { label: "Коллеги", direction: "both", color: "blue" }));
      await click("Семья");
      await click("Команда");
      await edge.waitFor();
      assert.equal(await field.getByText("Коллеги").count(), 0);
      assert.equal(await edge.locator("path").count(), 0);
      assert.equal((await state()).links[0].label, "Коллеги");
      await click("Увеличить");
      assert(Math.abs((await point.boundingBox()).width - 48) < 0.1);
      if (width === 320) {
        for (let i = 0; i < 12; i++) await click("Уменьшить");
        // Even when their invisible hit areas overlap, both dots remain selectable.
        const dots = field.locator("[data-point]");
        assert(await dots.evaluateAll(points => points.every(point => {
          const { x, y, width, height } = point.getBoundingClientRect();
          return document.elementFromPoint(x + width / 2, y + height / 2)?.closest("[data-point]") === point;
        })));
      }
      await click("Показать весь холст");
      await edge.click();
      const prompt = page.getByText("Удалить связь между контактами «Контакт 001» и «Контакт 002»?", { exact: true });
      await prompt.waitFor();
      assert.equal(await page.getByRole("textbox", { name: "Подпись связи" }).count(), 0);
      await page.keyboard.press("Escape");
      await prompt.waitFor({ state: "hidden" });
      assert.equal((await state()).links.length, 1);
      await click("Контакт 002");
      assert.equal(await page.getByRole("button", { name: "Добавить связь" }).count(), 0);
      await click("Удалить связь с Контакт 001");
      await prompt.waitFor();
      await click("Удалить");
      assert.equal((await state()).links.length, 0);
      await connect();
      await edge.waitFor();
      await click("Контакт 002");
      await click("Убрать с холста");
      await click("Удалить");
      assert.equal((await state()).nodes.length, 1);
      await click("Настройки холста");
      await input("Название холста").fill("Работа");
      await click("Сохранить");
      await click("Работа");
      await click("Общий граф");
      await click("Холсты");
      await click("Семья");
      await click("Настройки холста");
      await click("Удалить холст");
      await click("Удалить");
      await click("Вернуться к контактам");
      await page.locator(".contact-card").first().waitFor();
      await click("Открыть граф контактов");
      await click("Холсты");
      await click("Работа");
      await point.waitFor();
      // Pan near opposite corners. The label must flip away from the toolbars
      // and shift sideways without moving the hovered point.
      for (const [x, y] of [[16, 92], [width - 16, height - 92]]) {
        const start = await center("1");
        await page.mouse.move(6, height / 2);
        await page.mouse.wheel(start.x - x, start.y - y);
        await page.waitForFunction(({x, y}) => {
          const box = document.querySelector('[data-point="1"]').getBoundingClientRect();
          return Math.abs(box.x + box.width / 2 - x) < 1 && Math.abs(box.y + box.height / 2 - y) < 1;
        }, {x, y});
        await page.mouse.move(x, y);
        await checkTooltip("1");
        const box = await field.locator(".fb-graph__tooltip").boundingBox();
        assert(box.y >= 64 && box.y + box.height <= height - 64);
      }
      await page.evaluate(() => window.feedTest.setGraphAccess(innerWidth < 768));
      await field.waitFor({ state: "hidden" });
      assert.deepEqual(errors, []);
      console.log("PASS", width, height);
    } catch (error) {
      await page.screenshot({ path: "/tmp/cc-fail.png" });
      throw error;
    } finally { await page.close(); }
  }
} finally { await browser.close(); await server.close(); }
