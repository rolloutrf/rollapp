import { listenSmokeServer, smokePort, smokeOrigin } from "./smoke-server.mjs";
import { browserLaunchOptions } from "./browser-runtime.mjs";
import assert from "node:assert/strict";
import { access, mkdir } from "node:fs/promises";
import { createServer } from "vite";
import { chromium } from "playwright-core";
import sharp from "sharp";

const candidates = [process.env.CHROME_PATH, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/chromium"].filter(Boolean);
let executablePath;
for (const candidate of candidates) { try { await access(candidate); executablePath = candidate; break; } catch {} }
assert(executablePath, "Install Chrome or set CHROME_PATH to run the required control geometry checks");
await mkdir("/tmp/rollapp-control-sizes", { recursive: true });
const server = await createServer({ cacheDir: "node_modules/.vite-control-sizes", server: { host: "127.0.0.1", port: smokePort(process.env.CONTROL_SIZE_PORT), strictPort: true, hmr: false, watch: null }, plugins: [{
  name: "control-size-fixture", enforce: "pre",
  transform(source, id) {
    if (id.endsWith("/src/App.jsx?controls-smoke")) return `${source}\nexport { GlobalAppChrome } from \"./modules/shell/app-chrome.jsx\";\nexport { PlanningFab } from \"./modules/planning/planning-fab.jsx\";\nexport { SessionContext } from \"./modules/auth/session.jsx\";\nexport { ToastContext } from \"./modules/shell/toast.jsx\";\nexport { CollectionNavigationContext } from \"./modules/categories/collection-navigation.jsx\";\nexport { WishGroupDialog } from \"./modules/wishlist/wish-group.jsx\";`;
    if (id.endsWith("/src/modules/planning/planning-space.jsx?controls-smoke")) return `${source}\nexport { TaskEditor };`;
    if (id.endsWith("/src/modules/planning/planning-related-items.js")) return source.replace("export async function loadRelatedItems() {", "export async function loadRelatedItems() { return { items: [], failedKinds: [] };");
    // Supply presentation state at the hook boundary. API requests are rejected
    // below; no database or API-response fixtures are substituted.
    if (id.endsWith("/src/modules/planning/use-planning-spaces.js")) return `export function usePlanningSpaces(kind) { return {spaces:[{id:'main',kind,title:kind==='calendar'?'Основной календарь с длинным названием':kind==='todo'?'Основной To Do-лист с длинным названием':'Рабочая доска с длинным названием'}],setSpaces(){},loading:false,error:'',reload(){}}; }`;
  },
  configureServer(vite) { vite.middlewares.use(async (req, res, next) => {
    if (!req.url.startsWith("/app/")) return next();
    res.setHeader("Content-Type", "text/html");
    res.end(await vite.transformIndexHtml(req.url, '<!doctype html><html class="dark"><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/scripts/fixtures/control-sizes.jsx"></script></body></html>'));
  }); },
}] });
await listenSmokeServer(server);
const origin = smokeOrigin(server);
const browser = await chromium.launch({ ...browserLaunchOptions(), executablePath });
const routes = [
  "/app/wishes?tab=products", "/app/spheres/career?tab=about", "/app/spheres/identity?tab=principles",
  "/app/spheres/education?tab=courses", "/app/spheres/health?tab=medications", "/app/wishes?guest=1",
  "/app/wishes?tab=products&wishlist-only&no-planning",
  "/app/wishes?tab=products&wishlist-only&no-planning&no-add",
  "/app/wishes?tab=products&two-spheres",
  ...["day", "week", "month", "year", "list"].map(view => `/app/planning?tab=calendar&view=${view}&date=2026-10-15`),
  "/app/planning?tab=todo&date=2026-10-15", "/app/planning?tab=kanban&space=work",
];
async function geometry(page, label) {
  const result = await page.evaluate(() => {
    const controls = [...document.querySelectorAll('[data-control-bar] :is([class~="group/button"], [data-slot="select-trigger"], [data-slot="tabs-trigger"])')]
      .filter(element => element.getBoundingClientRect().width > 0).map(element => {
        const rect = element.getBoundingClientRect();
        const style = getComputedStyle(element);
        return { name: element.getAttribute("aria-label") || element.textContent.trim(), height: rect.height, width: rect.width, fontSize: style.fontSize, lineHeight: style.lineHeight, icon: element.hasAttribute("data-control-icon"), button: element.classList.contains("group/button"), radii: [style.borderTopLeftRadius, style.borderTopRightRadius, style.borderBottomLeftRadius, style.borderBottomRightRadius].map(parseFloat), glyphs: [...element.querySelectorAll("svg")].map(svg => { const glyph = svg.getBoundingClientRect(); return { width: glyph.width, height: glyph.height, offsetX: (glyph.left + glyph.right - rect.left - rect.right) / 2, offsetY: (glyph.top + glyph.bottom - rect.top - rect.bottom) / 2 }; }).filter(glyph => glyph.width > 0) };
      });
    return { controls, overflow: document.documentElement.scrollWidth > innerWidth + 1, tabs: [...document.querySelectorAll('[data-control-bar] [data-slot="tabs-list"]')].map(element => element.getBoundingClientRect().height) };
  });
  assert(!result.overflow, `${label}: document overflow`);
  assert(result.controls.length >= 3, `${label}: controls were not rendered`);
  for (const control of result.controls) {
    assert(Math.abs(control.height - 48) < 0.1, `${label}: ${control.name} is ${control.height}px high; expected 48px`);
    if (control.button) assert(control.radii.every(radius => radius >= control.height / 2), `${label}: ${control.name} must have pill/circular corners`);
    assert.equal(control.fontSize, "18px", `${label}: ${control.name} text must match other controls`);
    assert.equal(control.lineHeight, "28px", `${label}: ${control.name} text leading must match other controls`);
    if (control.icon) assert(Math.abs(control.width - 48) < 0.1, `${label}: ${control.name} is not a 48px circle`);
    for (const glyph of control.glyphs) {
      assert(Math.abs(glyph.width - 20) < 0.1 && Math.abs(glyph.height - 20) < 0.1, `${label}: ${control.name} icon differs from 20px: ${JSON.stringify(glyph)}`);
      if (control.icon) assert(Math.abs(glyph.offsetX) < 0.1 && Math.abs(glyph.offsetY) < 0.1, `${label}: ${control.name} icon is not centered`);
    }
  }
  assert(result.tabs.every(height => Math.abs(height - 48) < 0.1), `${label}: calendar tab rail differs from the controls`);
}
async function transparentChrome(page, label) {
  const rails = page.locator([
    ".global-app-chrome", ".mobile-app-navigation", ".planning-fab-controls", ".add-fab",
    ".daily-todo__header", ".daily-todo__footer",
    ".mobile-form-page__header", "[data-native-form-actions]",
  ].join(", "));
  const painted = await rails.evaluateAll(nodes => nodes.flatMap(node =>
    [null, "::before", "::after"].flatMap(pseudo => {
      const css = getComputedStyle(node, pseudo);
      if (pseudo && ["none", "normal"].includes(css.content)) return [];
      if (css.backgroundColor === "rgba(0, 0, 0, 0)" &&
          css.backgroundImage === "none" && css.backdropFilter === "none" &&
          css.boxShadow === "none") return [];
      return [{ rail: node.className, pseudo, background: css.backgroundColor,
        image: css.backgroundImage, blur: css.backdropFilter, shadow: css.boxShadow }];
    })
  ));
  assert.deepEqual(painted, [], `${label}: shared chrome must be transparent`);
}
async function spaceSelectorStyle(page, label) {
  const selector = page.locator('[data-control-bar] .space-select');
  assert.equal(await selector.count(), 1, `${label}: expected one navigation selector`);
  return selector.evaluate(async node => {
    await Promise.all(node.getAnimations().map(animation => animation.finished.catch(() => {})));
    const style = getComputedStyle(node);
    return {
      background: style.backgroundColor, border: style.borderTopColor,
      borderWidth: style.borderTopWidth, borderStyle: style.borderTopStyle,
      radius: style.borderTopLeftRadius, height: style.height,
      paddingStart: style.paddingInlineStart, paddingEnd: style.paddingInlineEnd,
      fontSize: style.fontSize, lineHeight: style.lineHeight, weight: style.fontWeight,
    };
  });
}
async function floatingControls(page, label) {
  const { controls, headerBottom } = await page.evaluate(() => {
    const measure = button => {
      if (!button) return null;
      const rect = button.getBoundingClientRect(), style = getComputedStyle(button);
      return { right: rect.right, top: rect.top, bottom: rect.bottom, background: style.backgroundColor, border: style.borderTopColor };
    };
    const controls = [".reality-fab", ".wish-graph-fab", ".assistant-fab", ".messenger-fab", ".planning-fab--launcher", "[data-add-fab] button"]
      .map(selector => measure(document.querySelector(selector)));
    return { controls, headerBottom: document.querySelector(".global-app-chrome")?.getBoundingClientRect().bottom ?? 0 };
  });
  const [reality, , assistant, messages, planner, add] = controls;
  assert(reality && assistant && messages, `${label}: floating shortcuts are missing`);
  assert.equal(reality.background, messages.background, `${label}: reality should share the neutral surface`);
  assert.equal(reality.border, messages.border, `${label}: reality should share the neutral outline`);
  assert(reality.top >= headerBottom + 8, `${label}: shortcut overlaps the header`);
  assert.equal(Boolean(planner), !new URL(page.url()).searchParams.has("no-planning"));
  if (planner) {
    assert.equal(planner.background, messages.background, `${label}: planning should share the neutral surface`);
    assert.equal(planner.border, messages.border, `${label}: planning should share the neutral outline`);
  }
  const stack = controls.filter(Boolean);
  if (page.viewportSize().height === 400 && planner && add && controls[1]) {
    assert.equal(stack[1].right - stack[0].right, 56, label);
    assert.equal(stack[0].top, stack[1].top, label);
    stack.shift();
  }
  for (let index = 1; index < stack.length; index++) {
    assert.equal(stack[index].right, stack[0].right, `${label}: floating controls do not share a right edge`);
    assert.equal(stack[index].top - stack[index - 1].bottom, 8, `${label}: floating controls must follow the same order and gap`);
  }
  if (add) assert.notEqual(add.background, messages.background, `${label}: creation should retain the accent`);
}
async function paintedHeight(button, label) {
  // Closing a native form restores the source after its fields unmount.
  await button.waitFor({ state: "visible" });
  const box = await button.boundingBox();
  assert.equal(box.height, 48, `${label}: accent control box differs from 48px`);
  // Fixed navigation is already visible. Locator screenshots scroll it first,
  // which can fight a nested calendar scroller or smooth document scrolling.
  // Capture the visible box directly and still prove both stable DOM bounds
  // and painted outer pixels (including the DPR 3 mobile matrix).
  const viewport = button.page().viewportSize();
  assert(box.x >= 0 && box.y >= 0 && box.x + box.width <= viewport.width + 0.1 && box.y + box.height <= viewport.height + 0.1, `${label}: accent control leaves the viewport`);
  const pixels = await button.page().screenshot({ clip: box, animations: "disabled" });
  const after = await button.boundingBox();
  for (const key of ["x", "y", "width", "height"]) assert(Math.abs(after[key] - box[key]) < 0.1, `${label}: control moved during pixel capture`);
  const { data, info } = await sharp(pixels).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const x = Math.floor(info.width / 2);
  // Dark-theme accent buttons must paint all the way to both outer edges.
  // A transparent border with padding-box clipping gives a 48px DOM box but
  // only a 46px visible button (138 rather than 144 physical pixels at DPR 3).
  for (const y of [0, info.height - 1]) {
    const offset = (y * info.width + x) * info.channels;
    assert(data[offset] > 180 && data[offset + 1] > 180 && data[offset + 2] > 180,
      `${label}: accent paint stops inside its ${box.height}px box at pixel row ${y}/${info.height}; transparent border shrinks the visible control`);
  }
}
try {
  for (const width of (process.env.CONTROL_WIDTHS || "320,390,640,767,768,820,1024,1440,1920").split(",").map(Number)) {
    for (const height of width === 390 || width === 820 ? [844, 400] : [844]) {
      const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: width === 390 ? 3 : 1 }), errors = [];
      // Cold Vite compilation may exceed 30s while other full matrices run.
      page.setDefaultNavigationTimeout(90_000);
      page.setDefaultTimeout(90_000);
      page.on("pageerror", error => errors.push(error.message));
      await page.route("**/api/**", route => { errors.push("Unexpected API request in control fixture"); return route.abort(); });
      let wishlistSelectorStyles;
      for (const route of routes) {
        await page.goto(`${origin}${route}`, { waitUntil: "domcontentloaded" });
        await page.locator("[data-control-bar]").first().waitFor();
        await page.evaluate(() => document.fonts.ready);
        const label = `${width}x${height} ${route}`;
        await geometry(page, label);
        await transparentChrome(page, label);
        const compareSelector = route === "/app/wishes?tab=products" || route.includes("tab=calendar&view=day");
        const darkSelector = compareSelector ? await spaceSelectorStyle(page, label) : null;
        await page.evaluate(() => document.documentElement.classList.remove("dark"));
        await transparentChrome(page, `${label} light`);
        if (compareSelector) {
          const styles = [darkSelector, await spaceSelectorStyle(page, `${label} light`)];
          for (const style of styles) {
            assert(![style.border, style.background].includes("rgba(0, 0, 0, 0)"), `${label}: selector needs a visible surface and border`);
            assert.equal(style.borderWidth, "1px");
            assert.equal(style.borderStyle, "solid");
            assert.equal(style.radius, "24px");
          }
          if (route.includes("view=day")) assert.deepEqual(styles, wishlistSelectorStyles, `${label}: Wishlist and calendar selector styles differ`);
          else {
            wishlistSelectorStyles = styles;
            assert.equal(await page.locator('.space-select [data-slot="select-value"] .lucide-shopping-bag').count(), 1);
          }
        }
        if (!route.includes("guest=1")) await floatingControls(page, `${label} light`);
        await page.evaluate(() => document.documentElement.classList.add("dark"));
        if (!route.includes("guest=1")) await floatingControls(page, label);
        if (route.includes("wishlist-only") || route.includes("two-spheres")) {
          const switcher = page.getByRole("button", { name: "Открыть переключатель сфер", exact: true });
          if (route.includes("wishlist-only")) {
            assert.equal(await switcher.count(), 0, `${label}: a single sphere must not have a switcher`);
            if (width < 768) {
              const selector = await page.locator(".mobile-app-navigation .space-select").boundingBox();
              const rail = await page.locator(".mobile-app-navigation").boundingBox();
              const lowest = await page.locator(route.includes("no-add") ? ".messenger-fab" : "[data-add-fab] button").boundingBox();
              assert.equal(selector.x, rail.x, `${label}: no empty sphere column is reserved`);
              assert.equal(lowest.x - (selector.x + selector.width), 8, `${label}: selector must clear the right-hand control`);
              assert.equal(lowest.y, selector.y);
            }
          } else {
            await switcher.click();
            const menu = page.getByRole("navigation", { name: "Сервисы и сферы Rollapp" });
            await menu.waitFor();
            assert.deepEqual(await menu.getByRole("link").allTextContents(), ["Здоровье", "Вишлист"]);
            await page.keyboard.press("Escape");
            await menu.waitFor({ state: "hidden" });
          }
        }
        if (!route.includes("/planning")) {
          const pair = page.locator('[aria-label="Единый стиль кнопок"] button');
          const styles = await pair.evaluateAll(buttons => buttons.map(button => {
            const style = getComputedStyle(button);
            return { background: style.backgroundColor, border: style.borderTopColor, width: style.borderTopWidth, line: style.borderTopStyle };
          }));
          assert.equal(styles.length, 2, `${label}: menu/close pair missing`);
          assert.deepEqual(styles[0], styles[1], `${label}: menu and close must share filled outlined surfaces`);
          assert.equal(styles[0].width, "1px");
          assert.equal(styles[0].line, "solid");
          assert(![styles[0].border, styles[0].background].includes("rgba(0, 0, 0, 0)"), `${label}: neutral controls must have visible fill and border`);
        }
        if (route.includes("/planning")) {
          const selector = await page.locator(".planning-fab-space").boundingBox();
          assert(selector, `${label}: planning selector is missing`);
          assert(width < 768 ? selector.y > height / 2 : selector.y < 100,
            `${label}: planning selector must be at the top on desktop and at the bottom on mobile`);
          assert.equal(await page.locator(width < 768 ? ".planning-fab-controls .planning-fab-space" : ".global-app-chrome .planning-fab-space").count(), 1,
            `${label}: planning selector must belong to the desktop header or mobile navigation`);
        }
        if (width >= 768 && route.includes("tab=todo")) {
          const scroller = page.locator(".daily-todo__scroll");
          const header = page.locator(".global-app-chrome");
          const ribbon = page.locator(".daily-todo__ribbon");
          await ribbon.waitFor();
          const headerBox = await header.boundingBox();
          const ribbonBox = await ribbon.boundingBox();
          assert(ribbonBox.y >= headerBox.y + headerBox.height, `${label}: ribbon overlaps header at rest`);
          const headerCenter = headerBox.y + headerBox.height / 2;
          const contentVisibleBehindHeader = await scroller.evaluate((element, y) => {
            element.scrollTo({ top: element.querySelector(".daily-todo__ribbon").getBoundingClientRect().top - y + 8, behavior: "instant" });
            const { left, width } = element.getBoundingClientRect();
            const visible = [0.2, 0.3, 0.7, 0.8].some(fraction =>
              document.elementFromPoint(left + width * fraction, y)?.closest(".daily-todo__day")
            );
            element.scrollTo({ top: 0, behavior: "instant" });
            return visible;
          }, headerCenter);
          assert(contentVisibleBehindHeader, `${label}: To Do content is clipped below the transparent header`);
        }
        if (route.includes("view=list")) {
          const event = page.locator('.schedule-agenda__task').first();
          assert((await event.innerText()).includes('Книга'), `${label}: calendar agenda hides the related item`);
          await event.click();
          await page.getByLabel('Название', { exact: true }).waitFor();
          assert.equal(await page.locator('.schedule-preview').count(), 0, `${label}: calendar task must open the editor directly`);
          await page.locator('[aria-label="Выбранные объекты"]').getByText('Книга', { exact: true }).waitFor();
          await page.getByRole('button', { name: width < 768 ? 'Назад' : 'Закрыть задачу', exact: true }).click();
          await page.getByLabel('Название', { exact: true }).waitFor({ state: 'hidden' });
        }
        if (!route.includes("/planning")) await paintedHeight(page.locator(".page-toolbar").getByRole("button", { name: "Добавить", exact: true }), label);
        const addFab = page.locator("[data-add-fab] button");
        if (await addFab.count()) await paintedHeight(addFab, `${label} lower circular control`);
        const scrolled = await page.evaluate(() => {
          window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" });
          const owners = [...document.querySelectorAll('.app-main,.daily-todo,.daily-todo__scroll,.planning-board,.schedule-month-panel,[data-slot="scroll-area-viewport"]')];
          for (const element of owners) element.scrollTo({ top: element.scrollHeight, behavior: "instant" });
          return window.scrollY > 0 || owners.some(element => element.scrollTop > 0);
        });
        if (!["view=month", "view=year", "view=list"].some((view) => route.includes(view))) assert(scrolled, `${label}: scrolling check did not move a scroll owner`);
        await geometry(page, `${label} scrolled`);
        await transparentChrome(page, `${label} scrolled`);
        if (!route.includes("guest=1")) await floatingControls(page, `${label} scrolled`);
        if ((width === 390 || width === 1440) && height === 844 && route === "/app/wishes?tab=products") {
          await page.screenshot({ path: `/tmp/rollapp-control-sizes/floating-${width}.png` });
        }
        if (route.includes("view=day") || route.includes("/career") || route.includes("tab=todo")) await page.screenshot({ path: `/tmp/rollapp-control-sizes/${width}x${height}-${route.includes("view=day") ? "calendar" : route.includes("tab=todo") ? "todo" : "application"}.png` });
        if (width < 768 && route === "/app/wishes?tab=products") {
          const inset = width <= 640 ? 16 : 24;
          const menus = [];
          for (const [trigger, selector, rows] of [[addFab, ".add-fab__menu", '[role="menuitem"]'], [page.locator(".planning-fab--launcher"), ".planning-fab__panel", "nav a"]]) {
            await trigger.click();
            await page.mouse.move(0, 0);
            const popup = page.locator(selector);
            await popup.waitFor();
            await popup.evaluate(node => Promise.all(node.getAnimations().map(animation => animation.finished)));
            const box = await popup.boundingBox();
            const metrics = await popup.evaluate((node, rows) => {
              const style = getComputedStyle(node);
              const items = [...node.querySelectorAll(rows)];
              return { radius: style.borderRadius, padding: style.padding, pitch: items[1].offsetTop - items[0].offsetTop,
                heights: [...new Set(items.map(item => item.offsetHeight))], font: getComputedStyle(items[0]).fontSize };
            }, rows);
            await page.screenshot({ path: `/tmp/rollapp-control-sizes/${width}x${height}${selector}.png`, scale: "css" });
            assert(Math.abs(box.x - inset) < 1 && Math.abs(box.width - width + 2 * inset) < 1, label);
            assert.deepEqual(metrics.heights, [48]);
            menus.push(metrics);
            await page.keyboard.press("Escape");
            await popup.waitFor({ state: "hidden" });
          }
          assert.deepEqual(menus[0], menus[1], label);
        }
        if (width < 768 && route.includes("view=day")) {
          await page.getByRole("button", { name: "Новая задача в календаре", exact: true }).click();
          const screen = page.locator("[data-mobile-form-page]:visible"); await screen.waitFor();
          const back = screen.getByRole("button", { name: "Назад", exact: true });
          assert.equal((await back.boundingBox()).height, 48, "Native form Back differs from navigation");
          await page.evaluate(() => { Object.defineProperty(visualViewport, "height", { configurable: true, value: 280 }); visualViewport.dispatchEvent(new Event("resize")); });
          await page.waitForFunction(() => document.documentElement.hasAttribute("data-overlay-keyboard"));
          await transparentChrome(page, `${label} keyboard`);
          const keyboardBack = await back.boundingBox();
          assert.equal(keyboardBack.height, 48); assert(keyboardBack.y + keyboardBack.height <= 280, "Back is below the keyboard");
          await page.evaluate(() => { delete visualViewport.height; visualViewport.dispatchEvent(new Event("resize")); });
          await back.click(); await screen.waitFor({ state: "hidden" });
          await geometry(page, `${label} returned`);
        }
        console.log(`PASS ${label}: 48px controls and visible paint, 20px icons, 18/28px text, scrolling`);
      }
      for (const busy of [false, true]) {
        await page.goto(`${origin}/app/wishes?group-dialog${busy ? '&busy-group' : ''}`);
        const header = page.locator('.app-group-dialog__header'); await header.waitFor();
        const buttons = header.locator('[data-control-bar] button');
        const appearance = async () => buttons.evaluateAll(nodes => nodes.map(node => {
          const style = getComputedStyle(node);
          return { background: style.backgroundColor, border: style.borderTopColor, width: style.borderTopWidth, line: style.borderTopStyle, opacity: style.opacity };
        }));
        const settle = () => buttons.evaluateAll(async nodes => {
          await Promise.all(nodes.flatMap(node => node.getAnimations()).map(animation => animation.finished.catch(() => {})));
        });
        for (const dark of [true, false]) {
          await page.evaluate(value => document.documentElement.classList.toggle('dark', value), dark);
          await page.mouse.move(0, 0); await settle();
          await geometry(page, `${width}x${height} real wish group ${busy ? 'busy' : 'ready'} ${dark ? 'dark' : 'light'}`);
          const normal = await appearance(); assert.equal(normal.length, 2);
          assert.deepEqual(normal[0], normal[1], 'Real wish-group menu must match Close');
          assert.equal(normal[0].width, '1px'); assert.equal(normal[0].line, 'solid'); assert.equal(normal[0].opacity, '1');
          assert(![normal[0].background, normal[0].border].includes('rgba(0, 0, 0, 0)'), 'Real header controls need a visible surface and border');
          if (busy) { for (const button of await buttons.all()) assert(await button.isDisabled()); }
          else {
            await buttons.nth(0).hover(); await settle(); const menuHover = (await appearance())[0];
            await buttons.nth(1).hover(); await settle(); const closeHover = (await appearance())[1];
            assert.deepEqual(menuHover, closeHover, 'Real wish-group hover surfaces must match');
          }
          if ([390, 1440].includes(width) && !busy) {
            await page.mouse.move(0, 0); await settle();
            await page.screenshot({ path: `/tmp/rollapp-control-sizes/wish-group-${width}x${height}-${dark ? 'dark' : 'light'}.png` });
          }
        }
        if (!busy) {
          await buttons.nth(0).click(); await page.getByRole('menuitem', { name: 'Переименовать', exact: true }).waitFor();
          await page.keyboard.press('Escape'); await buttons.nth(1).click(); await header.waitFor({ state: 'hidden' });
        }
      }
      console.log(`PASS ${width}x${height}: real WishGroupDialog menu/Close share normal, hover and disabled surfaces in both themes; native menu and close`);
      assert.deepEqual(errors, []); await page.close();
    }
  }
} finally { await browser.close(); await server.close(); }
