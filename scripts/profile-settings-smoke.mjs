import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { createServer } from "vite";
import { browserLaunchOptions } from "./browser-runtime.mjs";
import { listenSmokeServer, smokePort, smokeOrigin } from "./smoke-server.mjs";
import { smokeBaseUiDependencies } from "./smoke-dependencies.mjs";
import { mcpSetupBundle, rollappMcpUrl } from "../shared/modules/profile/mcp-setup.js";
import { PLATFORM_HOST } from "../shared/modules/shell/applications.js";
const server = await createServer({
  cacheDir: "node_modules/.vite-profile-settings",
  optimizeDeps: { include: smokeBaseUiDependencies },
  server: { host: "127.0.0.1", port: smokePort(process.env.PROFILE_SETTINGS_PORT), strictPort: true, hmr: false, watch: null },
  plugins: [{ name: "profile-settings-fixture", transform(source, id) {
    if (id.endsWith("/src/App.jsx?profile-settings-fixture")) return `${source}\nexport { ProfileSettingsModal } from \"./modules/profile/profile-settings.jsx\";\nexport { SessionContext } from \"./modules/auth/session.jsx\";\nexport { ToastContext } from \"./modules/shell/toast.jsx\";`;
  }, configureServer(vite) { vite.middlewares.use(async (req, res, next) => {
    const url = new URL(req.url, "http://localhost");
    const commerceRoute = ["/app/rolls", "/app/store", "/app/orders"].includes(url.pathname) && url.searchParams.get("state") === "commerce-route";
    if (!req.url.startsWith("/__profile-settings") && !req.url.startsWith("/login?state=backup-result") && !commerceRoute) return next();
    res.setHeader("Content-Type", "text/html");
    res.end(await vite.transformIndexHtml(req.url, '<!doctype html><html class="dark"><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/scripts/fixtures/profile-settings.jsx"></script></body></html>'));
  }); } }],
});
await listenSmokeServer(server);
const origin = smokeOrigin(server);
const browser = await chromium.launch(browserLaunchOptions());
const errors = [];

async function measureProfileIdentity(scope, name) {
  const image = scope.locator(".avatar img");
  await image.waitFor();
  await image.evaluate(async node => { await node.decode(); await document.fonts.ready; });
  const photo = await image.boundingBox();
  const label = scope.getByText(name, { exact: true });
  const text = await label.evaluate(node => {
    const range = document.createRange();
    range.selectNodeContents(node);
    const { x, y, width, height } = range.getBoundingClientRect();
    const { fontFamily, fontSize, fontWeight, lineHeight, letterSpacing, color } = getComputedStyle(node);
    return { x, y, width, height, fontFamily, fontSize, fontWeight, lineHeight, letterSpacing, color };
  });
  const crop = await image.evaluate(node => {
    const { objectFit, objectPosition, borderRadius } = getComputedStyle(node);
    const avatar = node.closest(".avatar");
    return [node.currentSrc, objectFit, objectPosition, borderRadius, getComputedStyle(avatar).borderTopWidth,
      getComputedStyle(avatar, "::after").display];
  });
  return { photo, text, crop };
}
const viewports = [[320,568],[390,844],[768,900],[820,900],[1024,768],[1440,900],[1920,1080],[390,400],[1440,400]];

async function assertAvatarHover(page, button) {
  const paint = () => button.evaluate(node => {
    const { backgroundColor, backgroundImage, borderColor, boxShadow, outlineWidth } = getComputedStyle(node);
    return { backgroundColor, backgroundImage, borderColor, boxShadow, outlineWidth };
  });
  for (const dark of [true, false]) {
    await page.mouse.move(0, 0);
    await page.evaluate(dark => document.documentElement.classList.toggle("dark", dark), dark);
    const rest = await paint();
    assert.equal(rest.backgroundColor, "rgba(0, 0, 0, 0)");
    await button.hover();
    assert.deepEqual(await paint(), rest, `Avatar changes on hover in the ${dark ? "dark" : "light"} theme`);
  }
  await page.mouse.move(0, 0);
  await page.evaluate(() => document.documentElement.classList.add("dark"));
}

async function checkStorefrontAvatar() {
  for (const [width, height] of [[390, 400], [1440, 400]]) {
    const page = await browser.newPage({ viewport: { width, height }, reducedMotion: "reduce" });
    page.on("pageerror", error => errors.push(error.message));
    await page.route("**/api/**", route => { errors.push("Unexpected API request"); return route.abort(); });
    await page.goto(`${origin}/__profile-settings?state=storefront-avatar`, { timeout: 90000 });
    const avatar = page.getByRole("button", { name: /Редактировать профиль/ });
    await assertAvatarHover(page, avatar);
    await page.keyboard.press("Tab");
    assert(await avatar.evaluate(node => node.matches(":focus-visible") && parseFloat(getComputedStyle(node).outlineWidth) > 0));
    await page.keyboard.press("Enter");
    await page.getByRole("group", { name: "Фото профиля" }).waitFor();
    await page.close();
    console.log(`PASS storefront avatar ${width}×${height}: unchanged on hover in both themes, keyboard focus and opening settings`);
  }
}

async function checkCommerceSettings() {
  for (const [width, height] of viewports) {
    const page = await browser.newPage({ viewport: { width, height }, reducedMotion: "reduce" });
    page.on("pageerror", error => errors.push(error.message));
    await page.route("**/api/**", route => { errors.push("Unexpected API request"); return route.abort(); });
    await page.goto(`${origin}/__profile-settings?state=commerce${width === 768 ? "&business" : ""}`);
    const button = (name) => page.getByRole("button", { name, exact: true });
    const menu = page.getByRole("navigation", { name: "Разделы профиля" });
    const back = button("Назад");
    await menu.waitFor();
    await assertAvatarHover(page, page.getByRole("button", { name: /Изменить фото профиля/ }));
    for (const label of ["Финансы", "Подарочные карты", "Заказы"]) assert.equal(await button(label).count(), 0);
    const commerceForm = page.getByRole("region", { name: "Финансы и маркетплейс" });
    const commerceSettings = ["Финансы", "Переводы", "Сборы", "Сертификаты", "Маркетплейс"];
    const toggle = (label) => commerceForm.getByRole("switch", { name: label, exact: true });
    const openCommerce = async () => {
      await button("Разделы").click();
      await commerceForm.waitFor();
    };
    await openCommerce();
    const sections = page.getByRole("form", { name: "Разделы", exact: true });
    for (const introduction of [
      "Выберите сферы, которые хотите видеть в переключателе приложений.",
      "По умолчанию эти функции выключены. Включите те, которыми хотите пользоваться.",
    ]) {
      assert.equal(await sections.getByText(introduction, { exact: true }).count(), 0);
    }
    if (width === 768) assert.equal(await page.getByRole("switch", { name: "Вишлист", exact: true }).count(), 0);
    else {
      const enabled = page.getByRole("switch", { checked: true });
      assert.equal(await enabled.count(), 1);
      assert.equal(await page.getByRole("switch", { name: "Вишлист", exact: true, checked: true }).count(), 1);
    }
    assert(await button("Сохранить").isDisabled());
    for (const dark of [true, false]) {
      await page.evaluate((dark) => document.documentElement.classList.toggle("dark", dark), dark);
      for (const label of commerceSettings) {
        const control = toggle(label);
        assert(!(await control.isChecked()), `${label} defaults to disabled`);
        await control.scrollIntoViewIfNeeded();
        await control.focus();
        await page.keyboard.press("Space");
        assert(await control.isChecked(), `${label} responds to the keyboard`);
        const layout = await control.evaluate(node => {
          const label = node.closest('[data-slot="field"]').querySelector('[data-slot="field-label"]');
          const bounds = node.getBoundingClientRect();
          return {
            focused: document.activeElement === node,
            described: Boolean(document.getElementById(node.getAttribute("aria-describedby"))),
            overlap: label.getBoundingClientRect().right - bounds.left,
            controlOverflow: Math.max(0, -bounds.left, bounds.right - innerWidth),
          };
        });
        assert(layout.focused && layout.described && layout.overlap <= 0 && layout.controlOverflow <= 1,
          `${label} focus and geometry at ${width}×${height} in ${dark ? "dark" : "light"} mode: ${JSON.stringify(layout)}`);
        await page.keyboard.press("Space");
      }
    }
    await page.evaluate(() => document.documentElement.classList.add("dark"));
    await toggle("Финансы").click();
    await page.evaluate(() => { window.rejectCommerceSave = true; });
    await button("Сохранить").click();
    await page.waitForFunction(() => window.profileCommerceSaves?.length === 1);
    assert(await toggle("Финансы").isChecked());
    assert(await button("Сохранить").isEnabled());
    await page.evaluate(() => { window.rejectCommerceSave = false; });
    await button("Сохранить").click();
    await page.waitForFunction(() => window.profileCommerceSaves?.length === 2);
    assert.deepEqual(await page.evaluate(() => window.profileCommerceSaves[1]), { finance: true });
    await back.click();
    await menu.waitFor();
    await button("Финансы").click();
    await page.getByText("Начисление роллов", { exact: true }).waitFor();
    assert.equal(await button("Отправить роллы").count(), 0);
    assert.equal(await page.getByRole("region", { name: "Счета сборов", exact: true }).count(), 0);
    assert.equal(await page.getByText("Подарочные карты", { exact: true }).count(), 0);
    await back.click();
    await menu.waitFor();
    await openCommerce();
    assert(await toggle("Финансы").isChecked());
    for (const label of commerceSettings.slice(1)) {
      assert(!(await toggle(label).isChecked()), `${label} stays off when settings are reopened`);
      await toggle(label).click();
    }
    await button("Сохранить").click();
    await page.waitForFunction(() => window.profileCommerceSaves?.length === 3);
    await back.click();
    await menu.waitFor();
    for (const label of ["Финансы", "Подарочные карты", "Заказы"]) assert(await button(label).isVisible());

    await page.close();
    console.log(`PASS ${width}×${height}: commerce switches, keyboard, themes, save/retry and restoration`);
  }
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.on("pageerror", error => errors.push(error.message));
  await page.route("**/api/**", route => { errors.push("Unexpected API request"); return route.abort(); });
  for (const route of ["rolls", "store", "orders"]) {
    await page.goto(`${origin}/app/${route}?state=commerce-route&tab=products`);
    await page.waitForURL(url => url.pathname === "/app/wishes");
    if (route !== "rolls") assert.equal(new URL(page.url()).searchParams.get("tab"), "products");
    await page.getByRole("navigation", { name: "Разделы Вишлиста" }).waitFor();
    assert.equal(await page.getByRole("link", { name: "Открыть магазин" }).count(), 0);
  }
  await page.close();
  assert.deepEqual(errors, []);
}

async function checkDeviceApproval(page, width, height) {
  const mobile = width < 768;
  await page.getByRole("button", { name: "Приложение iPhone", exact: true }).press("Enter");
  const heading = page.getByRole("heading", { name: "Приложение iPhone", exact: true });
  await heading.waitFor();
  assert.deepEqual(await heading.evaluate(node => ({
    divider: getComputedStyle(node.closest(".app-drawer-section-header")).borderBlockEndWidth,
    outline: getComputedStyle(node).outlineStyle,
  })), { divider: "0px", outline: "none" });
  if (!mobile) assert(await heading.evaluate(node => document.activeElement === node));

  const code = page.getByRole("textbox", { name: "Код с iPhone" });
  const submit = page.getByRole("button", { name: "Подтвердить iPhone", exact: true });
  await code.waitFor();
  assert(await submit.isDisabled());
  await code.fill("abcd efgh jkmn");
  assert.equal(await code.inputValue(), "ABCD-EFGH-JKMN");
  const geometry = () => submit.evaluate(node => {
    const footer = node.closest("[data-control-bar]");
    const scroller = node.form?.querySelector('[data-slot="scroll-area-viewport"]');
    const rect = node.getBoundingClientRect();
    const back = footer?.querySelector('[aria-label="Назад"]')?.getBoundingClientRect();
    return {
      x: rect.x, y: rect.y, right: rect.right, bottom: rect.bottom, height: rect.height,
      radius: getComputedStyle(node).borderRadius,
      labelFits: node.scrollWidth <= node.clientWidth + 1,
      position: footer && getComputedStyle(footer).position,
      formFooter: footer?.closest("form") === node.form && Boolean(node.form),
      card: Boolean(node.form?.querySelector('[data-slot="card"]')),
      desktopScroller: Boolean(scroller),
      scrollerContainsFooter: scroller?.contains(footer) ?? false,
      back: back && { y: back.y, right: back.right },
      viewportBottom: visualViewport.offsetTop + visualViewport.height,
    };
  });
  const initial = await geometry();
  assert(initial.formFooter && !initial.card && !initial.scrollerContainsFooter);
  assert.equal(initial.desktopScroller, !mobile);
  assert.deepEqual([initial.height, initial.radius], [48, "24px"]);
  assert(initial.labelFits && initial.x >= 0 && initial.right <= width && initial.bottom <= height);
  if (mobile) {
    assert.equal(initial.position, "fixed");
    assert.equal(initial.y, initial.back.y);
    assert(Math.abs(initial.x - initial.back.right - 8) < 1);
  } else assert.equal(initial.back, undefined);

  if (height === 400) {
    const frame = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await page.setViewportSize({ width, height: 280 });
    await frame();
    const short = await geometry();
    const scroll = top => code.evaluate((input, top) => {
      const owner = input.closest('[data-slot="scroll-area-viewport"]') || document.scrollingElement;
      owner.scrollTo({ top, behavior: "instant" });
      return owner.scrollTop;
    }, top);
    assert(await scroll(10_000) > 0, "The pairing fields must be reachable in a short window");
    assert.deepEqual(await geometry(), short, "The pairing footer must stay fixed while the fields scroll");
    const input = await code.boundingBox();
    assert(input.y >= 0 && input.y + input.height <= short.y + 1, "The code must scroll above the footer");
    await scroll(0);
    assert.deepEqual(await geometry(), short);
    await page.setViewportSize({ width, height });
    await frame();
    if (mobile) {
      await code.focus();
      await page.evaluate(() => {
        Object.defineProperties(visualViewport, {
          height: { configurable: true, value: 280 },
          offsetTop: { configurable: true, value: 40 },
        });
        visualViewport.dispatchEvent(new Event("resize"));
      });
      await page.waitForFunction(() => document.documentElement.hasAttribute("data-overlay-keyboard"));
      await code.evaluate(input => input.scrollIntoView({ block: "center", behavior: "instant" }));
      await frame();
      const keyboard = await geometry();
      const keyboardInput = await code.boundingBox();
      assert(keyboard.y >= 40 && keyboard.bottom <= keyboard.viewportBottom + 1);
      assert.equal(keyboard.y, keyboard.back.y);
      assert(keyboardInput.y >= 39 && keyboardInput.y + keyboardInput.height <= keyboard.y + 1,
        "The focused code field must scroll above the footer with the keyboard open");
      await page.evaluate(() => {
        delete visualViewport.height;
        delete visualViewport.offsetTop;
        visualViewport.dispatchEvent(new Event("resize"));
      });
      await page.waitForFunction(() => !document.documentElement.hasAttribute("data-overlay-keyboard"));
      await frame();
    }
    await page.screenshot({ path: `/tmp/rollapp-device-approval-${width}x${height}.png` });
  }

  if (mobile) await code.press("Enter");
  else await submit.click();
  await page.getByText("iPhone подтверждён. Приложение завершит вход автоматически.", { exact: true }).waitFor();
  assert.deepEqual(await page.evaluate(() => window.nativePhoneApprovals), [{ code: "ABCD-EFGH-JKMN" }]);
  assert.equal(await code.inputValue(), "");
  await page.getByRole("button", { name: "Назад", exact: true }).click();
  await page.getByRole("navigation", { name: "Разделы профиля" }).waitFor();
}

async function checkDeviceApprovalLayouts() {
  for (const [width, height] of viewports) {
    const page = await browser.newPage({ viewport: { width, height }, reducedMotion: "reduce" });
    page.on("pageerror", error => errors.push(error.message));
    await page.route("**/api/**", route => { errors.push("Unexpected API request"); return route.abort(); });
    await page.goto(`${origin}/__profile-settings`);
    await checkDeviceApproval(page, width, height);
    assert.deepEqual(errors, []);
    await page.close();
    console.log(`PASS device approval ${width}×${height}: flat form, fixed footer, scroll, keyboard and submission`);
  }
}

async function checkProfileSettings() {
  for (const [width, safeTop] of [[320, 0], [393, 59], [700, 0], [1440, 0]]) {
    const page = await browser.newPage({ viewport: { width, height: 852 }, reducedMotion: "reduce" });
    page.setDefaultNavigationTimeout(90000);
    page.on("pageerror", error => errors.push(error.message));
    await page.route("**/api/**", route => { errors.push("Unexpected API request"); return route.abort(); });
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets: { top: safeTop } });
    const name = [320, 700].includes(width) ? "Александра Константинопольская Константинопольская" : "Имя профиля";
    await page.route("**/api/media/*", route => route.fulfill({
      contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="90" height="60"><rect width="90" height="60" fill="teal"/></svg>',
    }));
    await page.goto(`${origin}/__profile-settings?state=hero&name=${encodeURIComponent(name)}`);
    const hero = page.locator("[data-persistent-profile]");
    await hero.waitFor();
    if (width === 700) {
      await page.evaluate(() => window.scrollTo({ top: 36, behavior: "instant" }));
      assert.equal(await page.evaluate(() => window.scrollY), 36);
    }
    const original = await measureProfileIdentity(hero, name);
    const avatar = hero.getByRole("button", { name: /Редактировать профиль/ });
    await assertAvatarHover(page, avatar);
    await avatar.click();
    const editor = page.getByRole("group", { name: "Фото профиля", exact: true });
    const opened = await measureProfileIdentity(editor, name);
    assert.deepEqual(opened.crop, original.crop, `Portrait crop and framing at ${width}px`);
    assert.deepEqual([opened.photo.width, opened.photo.height], [original.photo.width, original.photo.height]);
    if (width < 768) {
      assert(Math.abs(opened.photo.x - original.photo.x) < 0.1 && Math.abs(opened.photo.y - original.photo.y) < 0.1,
        `Portrait position at ${width}px, safe top ${safeTop}px: ${JSON.stringify(opened.photo)} vs ${JSON.stringify(original.photo)}`);
      assert.deepEqual(opened.text, original.text, `Name style and position at ${width}px`);
      await page.getByRole("button", { name: "Назад", exact: true }).click();
      await editor.waitFor({ state: "hidden" });
      if (width === 700) await page.waitForFunction(() => window.scrollY === 36);
      assert.deepEqual(await measureProfileIdentity(hero, name), original, "Back restores the original header");
    } else {
      const { x: heroX, y: heroY, ...heroStyleAndSize } = original.text;
      const { x: drawerX, y: drawerY, ...drawerStyleAndSize } = opened.text;
      assert.deepEqual(drawerStyleAndSize, heroStyleAndSize, "Desktop drawer uses the same typography");
      assert(Math.abs((drawerX - opened.photo.x) - (heroX - original.photo.x)) < 1, "Desktop name alignment");
      assert(Math.abs((drawerY - opened.photo.y) - (heroY - original.photo.y)) < 1, "Desktop name spacing");
    }
    await page.close();
  }
  for (const [width, height] of viewports) {
    const page = await browser.newPage({ viewport: { width, height }, reducedMotion: "reduce" });
    page.setDefaultTimeout(10000);
    // Cold App imports share the calendar runner navigation budget.
    page.setDefaultNavigationTimeout(90000);
    page.on("pageerror", error => errors.push(error.message));
    await page.route("**/api/**", route => { errors.push("Unexpected API request"); return route.abort(); });
    const pixel = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2i8AAAAASUVORK5CYII=", "base64");
    await page.route("**/api/media/01234567-89ab-4cde-8fab-0123456789ab", route => route.fulfill({ contentType: "image/png", body: pixel }));
    await page.goto(`${origin}/__profile-settings`);
    const button = (name) => page.getByRole("button", { name, exact: true });
    const menu = page.getByRole("navigation", { name: "Разделы профиля" });
    const personal = button("Персональная информация");
    const back = button("Назад");
    const name = page.getByRole("textbox", { name: "Имя", exact: true });
    const photo = page.getByRole("group", { name: "Фото профиля", exact: true });
    const upload = photo.getByRole("button", { name: "Изменить фото профиля", exact: false });
    const savePhoto = button("Сохранить фото");
    const mobile = width < 768;
    await menu.waitFor();
    assert.deepEqual((await menu.getByRole("button").allTextContents()).map(text => text.trim()), [
      "Аккаунты", "Приложение iPhone", "Персональная информация", "Разделы", "Настроение", "Визитка и QR-код", "Внешние вишлисты", "Инвайты", "OpenRouter", "Подключения MCP", "Yandex ID", "Финансы", "Подарочные карты", "Заказы",
    ]);
    assert.equal(await menu.locator("[aria-expanded]").count(), 0);
    const photoBox = await photo.boundingBox();
    const avatarBox = await photo.locator(".avatar").boundingBox();
    const displayName = photo.getByText("Имя профиля", { exact: true });
    const nameBox = await displayName.boundingBox();
    const personalBox = await personal.boundingBox();
    const uploadBox = await upload.boundingBox();
    assert(photoBox.y + photoBox.height <= personalBox.y && photoBox.x === personalBox.x);
    assert(avatarBox.x >= uploadBox.x && avatarBox.y >= uploadBox.y &&
      avatarBox.x + avatarBox.width <= uploadBox.x + uploadBox.width &&
      avatarBox.y + avatarBox.height <= uploadBox.y + uploadBox.height, "The entire portrait opens the photo picker");
    assert(Math.abs(uploadBox.x + uploadBox.width / 2 - (photoBox.x + photoBox.width / 2)) <= 1);
    assert.equal(await photo.getByRole("button").count(), 1);
    assert.equal(await photo.locator('input[type="file"]').isVisible(), false);
    assert.equal(await button("Загрузить фото").count(), 0);
    assert(nameBox.y >= avatarBox.y + avatarBox.height && nameBox.y >= uploadBox.y + uploadBox.height);
    assert(Math.abs(nameBox.x + nameBox.width / 2 - (avatarBox.x + avatarBox.width / 2)) < 1);
    assert.equal(await displayName.evaluate(node => getComputedStyle(node).textAlign), "center");
    assert.equal(await savePhoto.count(), 0);
    await page.screenshot({ path: `/tmp/rollapp-profile-menu-${width}x${height}.png` });
    if (mobile) {
      await page.evaluate(() => window.scrollTo({ top: document.scrollingElement.scrollHeight, behavior: "instant" }));
      assert((await button("Заказы").boundingBox()).y + (await button("Заказы").boundingBox()).height <= (await back.boundingBox()).y);
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
    }
    if (width === 1440 && height === 900) {
      const rowColors = (row) => row.evaluate(async (el) => {
        el.getBoundingClientRect();
        await Promise.allSettled(el.getAnimations().map(animation => animation.finished));
        const { backgroundColor, color } = getComputedStyle(el);
        return [backgroundColor, color];
      });
      for (const dark of [false, true]) {
        await menu.evaluate(async (element, dark) => {
          document.documentElement.classList.toggle("dark", dark);
          getComputedStyle(element).color;
          const transitions = [];
          for (let owner = element; owner; owner = owner.parentElement) {
            transitions.push(...owner.getAnimations().map(animation => animation.finished));
          }
          await Promise.allSettled(transitions);
        }, dark);
        for (const row of await menu.getByRole("button").all()) {
          await page.mouse.move(0, 0);
          const rest = await rowColors(row);
          await row.hover();
          assert.deepEqual(await rowColors(row), rest, `Profile row hover changed colors in ${dark ? "dark" : "light"} theme`);
        }
      }
      await upload.focus();
      await page.keyboard.press("Tab");
      assert(await button("Аккаунты").evaluate(el => el.matches(":focus-visible")));
      await page.keyboard.press("Tab");
      assert(await button("Приложение iPhone").evaluate(el => el.matches(":focus-visible")));
      await page.keyboard.press("Tab");
      assert(await personal.evaluate(el => el.matches(":focus-visible") && getComputedStyle(el).boxShadow !== "none"));
    }
    await button("Разделы").click();
    const sphereForm = page.getByRole("form", { name: "Разделы" });
    const wishlistSphere = sphereForm.getByRole("switch", { name: "Вишлист", exact: true });
    const healthSphere = sphereForm.getByRole("switch", { name: "Здоровье", exact: true });
    await sphereForm.waitFor();
    await page.getByRole("heading", { name: "Разделы", exact: true }).waitFor();
    await sphereForm.getByRole("region", { name: "Сферы", exact: true }).waitFor();
    await sphereForm.getByRole("region", { name: "Планирование", exact: true }).waitFor();
    assert.equal(await sphereForm.getByText(/^Включите нужные инструменты/).count(), 0);
    assert(await wishlistSphere.isChecked());
    assert(await wishlistSphere.isDisabled());
    for (const sphere of ["Идентичность", "Здоровье", "Образование", "Карьера"]) {
      assert.equal(await sphereForm.getByRole("switch", { name: sphere, exact: true }).isChecked(), false);
    }
    await healthSphere.click();
    assert(await healthSphere.isChecked());
    const planningLabels = ["Цели", "Проекты", "Холст", "Заметки", "Kanban-доска", "Календарь", "To Do на каждый день"];
    for (const planningSection of planningLabels) {
      const toggle = sphereForm.getByRole("switch", { name: planningSection, exact: true });
      assert.equal(await toggle.isChecked(), false, `${planningSection} must be opt-in`);
      await toggle.click();
      assert.equal(await toggle.isChecked(), true, `${planningSection} can be enabled independently`);
    }
    await button("Сохранить").click();
    await page.waitForFunction(() => window.profileSphereSaves?.length === 1 && window.profilePlanningSaves?.length === 1);
    assert.deepEqual(await page.evaluate(() => window.profileSphereSaves[0]), ["health", "wishlist"]);
    assert.deepEqual(await page.evaluate(() => window.profilePlanningSaves[0]), ["notes", "kanban", "calendar", "todo", "canvas", "goals", "projects"]);
    assert.equal(await button("Сохранить").isDisabled(), true);
    await back.click();
    await menu.waitFor();
    await personal.press("Enter");
    await name.fill("Черновик имени");
    const addressTypography = await page.locator("#settings-profile-address").evaluate(input => {
      const prefix = input.closest('[data-slot="input-group"]').querySelector('[data-slot="input-group-addon"] span');
      return [prefix, input].map(el => {
        const { fontSize, lineHeight } = getComputedStyle(el);
        return [fontSize, lineHeight];
      });
    });
    assert.deepEqual(addressTypography, [["18px", "28px"], ["18px", "28px"]]);
    await menu.waitFor({ state: "hidden" });
    assert.equal(await photo.count(), 0);
    assert.equal(await button("Сохранить").isEnabled(), true);
    const logout = button("Выйти на этом устройстве");
    const saveBox = await button("Сохранить").boundingBox();
    const logoutBox = await logout.boundingBox();
    assert.equal(logoutBox.width, 48);
    assert.equal(logoutBox.height, 48);
    assert.equal(logoutBox.y, saveBox.y);
    assert.equal(logoutBox.x - saveBox.x - saveBox.width, 8);
    const style = await logout.evaluate(el => {
      const style = getComputedStyle(el);
      const glyph = el.querySelector("svg").getBoundingClientRect();
      const warning = document.createElement("span");
      warning.style.color = "var(--destructive)";
      el.append(warning);
      const warningColor = getComputedStyle(warning).color;
      warning.remove();
      return {
        radii: [style.borderTopLeftRadius, style.borderTopRightRadius, style.borderBottomRightRadius, style.borderBottomLeftRadius],
        color: style.color,
        warningColor,
        glyph: [glyph.width, glyph.height],
        inControlBar: Boolean(el.closest("[data-control-bar]")),
      };
    });
    assert.deepEqual(style.radii, Array(4).fill("24px"));
    assert.deepEqual(style.glyph, [20, 20]);
    assert.equal(style.color, style.warningColor);
    assert.equal(style.inControlBar, true);
    if (mobile) {
      const backBox = await back.boundingBox();
      assert.equal(backBox.y, saveBox.y);
      assert.equal(saveBox.x - backBox.x - backBox.width, 8);
    }
    await page.screenshot({ path: `/tmp/rollapp-profile-inner-${width}x${height}.png` });
    if (mobile) await page.goBack();
    else await back.click();
    await menu.waitFor();
    await page.waitForFunction(() => document.activeElement?.textContent.trim() === "Персональная информация", undefined, { polling: 50 });
    assert.equal(await button("Заказы").isDisabled(), true);
    assert.equal(await button("Финансы").isDisabled(), true);
    await button("Визитка и QR-код").click();
    await page.getByRole("img", { name: "QR-код профиля Имя профиля", exact: true }).waitFor();
    const cardHeading = page.getByRole("heading", { name: "Визитка и QR-код", exact: true });
    assert.deepEqual(await cardHeading.evaluate((node) => {
      const title = getComputedStyle(node);
      const header = getComputedStyle(node.parentElement);
      return [title.fontSize, title.fontWeight, header.paddingInlineStart, header.borderBottomWidth, header.backgroundColor];
    }), ["24px", "600", "16px", "0px", "rgba(0, 0, 0, 0)"]);
    if (!mobile) assert((await back.boundingBox()).x < (await cardHeading.boundingBox()).x);
    if (width === 390 || width === 1440) await page.screenshot({ path: `/tmp/rollapp-profile-card-header-${width}x${height}.png` });
    await back.click();
    await menu.waitFor();
    const invites = button("Инвайты");
    await invites.click();
    await page.getByRole("heading", { name: "Инвайты", exact: true }).waitFor();
    const inviteEmail = page.getByRole("textbox", { name: "Email получателя" });
    const sendInvite = button("Отправить приглашение");
    const inviteHistory = page.getByRole("region", { name: "История приглашений" });
    const inviteList = inviteHistory.getByRole("list", { name: "Приглашения", exact: true });
    const supersededAttempts = inviteHistory.getByText("Предыдущие попытки", { exact: true });
    await page.getByText("previous-19@example.com", { exact: true }).waitFor();
    assert.equal(await inviteHistory.getByText("previous-0@example.com", { exact: true }).count(), 1);
    assert.equal(await supersededAttempts.count(), 0);
    const sentRow = inviteList.getByRole("listitem").filter({ hasText: "previous-0@example.com" })
      .filter({ has: page.getByText("Отправлено", { exact: true }) });
    const acceptedRow = inviteList.getByRole("listitem").filter({ hasText: "previous-1@example.com" });
    assert.match(await sentRow.locator("time").textContent(), /^до \d{2}\.\d{2}\.\d{4}$/);
    assert.match(await acceptedRow.locator("time").textContent(), /^создано /);
    const captionGeometry = (node) => {
      const { fontSize, lineHeight } = getComputedStyle(node);
      return [fontSize, lineHeight];
    };
    assert.deepEqual(await sentRow.locator("time").evaluate(captionGeometry), ["13px", "16px"]);
    assert.deepEqual(await page.locator("#account-invite-hint").evaluate(captionGeometry), ["13px", "16px"]);
    const longInvite = inviteList.getByRole("listitem").filter({ hasText: "subdomain.subdomain" });
    assert(await longInvite.evaluate((row) => {
      const rail = row.querySelector("[data-control-bar]").getBoundingClientRect();
      const email = row.querySelector("span");
      const owner = row.closest('[data-slot="scroll-area-viewport"]');
      return email.scrollWidth <= email.clientWidth + 1 && email.getBoundingClientRect().right < rail.left
        && row.scrollWidth <= row.clientWidth + 1 && owner.scrollWidth <= owner.clientWidth + 1
        && document.documentElement.scrollWidth <= innerWidth;
    }));
    const inviteFooter = sendInvite.locator("xpath=ancestor::*[@data-control-bar][1]");
    assert.equal(await inviteFooter.getAttribute("data-native-form-actions") !== null, mobile);
    const inviteAction = () => sendInvite.evaluate((element) => {
      const { x, y, width, height, bottom } = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      const email = element.form?.querySelector("#account-invite-email");
      return {
        x, y, width, height, bottom, radii: [style.borderTopLeftRadius, style.borderTopRightRadius, style.borderBottomLeftRadius, style.borderBottomRightRadius],
        ownsField: Boolean(email), card: Boolean(email?.closest('[data-slot="card"]')),
        insideScroll: Boolean(element.closest('[data-slot="scroll-area-viewport"]')),
        reachable: element.contains(document.elementFromPoint(x + width / 2, y + height / 2)),
      };
    });
    assert(await sendInvite.isDisabled());
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: `/tmp/rollapp-profile-invites-${width}x${height}.png` });
    if ((width === 390 && height === 844) || (width === 1440 && height === 900)) {
      await page.evaluate(() => document.documentElement.classList.remove("dark"));
      await page.screenshot({ path: `/tmp/rollapp-profile-invites-light-${width}x${height}.png` });
      await page.evaluate(() => document.documentElement.classList.add("dark"));
    }
    await inviteEmail.fill("invalid");
    const initialInviteAction = await inviteAction();
    assert.equal(initialInviteAction.height, 48);
    assert.deepEqual(initialInviteAction.radii, Array(4).fill("24px"));
    assert(initialInviteAction.ownsField && !initialInviteAction.card && !initialInviteAction.insideScroll && initialInviteAction.reachable);
    assert(initialInviteAction.bottom <= height && height - initialInviteAction.bottom <= 40);
    if (mobile) assert.equal(initialInviteAction.y, (await back.boundingBox()).y);
    await inviteEmail.press("Enter");
    assert.equal(await page.evaluate(() => window.inviteRequests || 0), 0);
    await inviteEmail.fill("alice@example.com");
    await inviteEmail.press("Enter");
    await page.getByRole("alert").filter({ hasText: "Отправка временно недоступна" }).waitFor();
    assert.equal(await inviteEmail.inputValue(), "alice@example.com");
    await sendInvite.click();
    await page.getByText("alice@example.com", { exact: true }).waitFor();
    assert.equal(await inviteEmail.inputValue(), "");
    await inviteEmail.fill("bob@example.com");
    await sendInvite.click();
    await page.getByText("bob@example.com", { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => window.inviteRequests), 3);
    const sentInviteActions = button("Действия с приглашением — previous-0@example.com, Отправлено");
    const failedInviteActions = button("Действия с приглашением — previous-0@example.com, Ошибка отправки");
    const inviteMenu = page.getByRole("menu");
    const copyInvite = inviteMenu.getByRole("menuitem", { name: "Скопировать ссылку" });
    const resendInvite = inviteMenu.getByRole("menuitem", { name: "Отправить снова" });
    for (const index of [1, 2, 3]) {
      assert.equal(await inviteList.getByRole("listitem").filter({ hasText: `previous-${index}@example.com` }).getByRole("button").count(), 0);
    }
    await inviteEmail.fill("draft@example.com");
    assert.deepEqual(await sentInviteActions.evaluate(node => {
      const { borderTopLeftRadius, borderTopRightRadius, borderBottomRightRadius, borderBottomLeftRadius } = getComputedStyle(node);
      const glyph = node.querySelector("svg").getBoundingClientRect();
      return [node.offsetWidth, node.offsetHeight, glyph.width, glyph.height,
        borderTopLeftRadius, borderTopRightRadius, borderBottomRightRadius, borderBottomLeftRadius];
    }), [48, 48, 20, 20, "24px", "24px", "24px", "24px"]);
    await page.evaluate(() => {
      Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (text) => {
        if (window.blockInviteClipboard) throw new Error("Clipboard fixture denied");
        window.copiedInvite = text;
      } } });
    });
    await sentInviteActions.press("Enter");
    await resendInvite.waitFor();
    const menuItemGeometry = await copyInvite.evaluate(async node => {
      const popup = node.closest('[data-slot="dropdown-menu-content"]');
      await Promise.allSettled(popup.getAnimations().map(animation => animation.finished));
      const { x, y, width, height } = node.getBoundingClientRect();
      const hit = document.elementFromPoint(x + width / 2, y + height / 2);
      return { x, y, width, height: node.offsetHeight, reachable: node.contains(hit) };
    });
    assert(menuItemGeometry.height >= 48 && menuItemGeometry.reachable, JSON.stringify(menuItemGeometry));
    await page.keyboard.press("Escape");
    await inviteMenu.waitFor({ state: "hidden" });
    assert(await sentInviteActions.evaluate(node => node === document.activeElement));
    await sentInviteActions.press("Enter");
    await copyInvite.press("Enter");
    await sentRow.getByRole("status").filter({ hasText: "Ссылка скопирована" }).waitFor();
    assert.equal(await page.evaluate(() => window.copiedInvite), "https://example.com/register#invite=fixture");
    await page.evaluate(() => { window.blockInviteClipboard = true; });
    await sentInviteActions.press("Enter");
    await copyInvite.press("Enter");
    const fallbackLink = sentRow.getByRole("textbox", { name: "Ссылка на приглашение — previous-0@example.com" });
    await fallbackLink.focus();
    assert(await fallbackLink.evaluate(node => node.readOnly && node.selectionStart === 0 && node.selectionEnd === node.value.length));
    await fallbackLink.press("Enter");
    assert.equal(await page.evaluate(() => window.inviteRequests), 3);
    await sentInviteActions.press("Enter");
    await resendInvite.press("Enter");
    await page.waitForFunction(() => Boolean(window.finishInviteResend));
    assert(await sentInviteActions.isDisabled());
    assert(await sendInvite.isDisabled());
    assert.equal(await sentInviteActions.getAttribute("aria-busy"), "true");
    await page.evaluate(() => window.finishInviteResend());
    await page.getByRole("alert").filter({ hasText: "Не удалось отправить приглашение" }).waitFor();
    await failedInviteActions.waitFor();
    await sentInviteActions.press("Enter");
    await copyInvite.waitFor(); // A failed resend leaves the previous working link available.
    assert.equal(await resendInvite.count(), 0);
    await page.keyboard.press("Escape");
    await inviteMenu.waitFor({ state: "hidden" });
    await failedInviteActions.press("Enter");
    await resendInvite.click();
    await page.getByRole("status").filter({ hasText: "Новое приглашение отправлено" }).waitFor();
    await sentInviteActions.waitFor();
    assert.deepEqual(await page.evaluate(() => window.inviteResendIds), ["old-0", "resend-failed"]);
    assert.equal(await page.evaluate(() => window.inviteRequests), 3);
    assert.equal(await inviteEmail.inputValue(), "draft@example.com");
    assert.deepEqual(await inviteAction(), initialInviteAction);
    assert.equal(await inviteHistory.getByText("previous-0@example.com", { exact: true }).count(), 1);
    assert.equal(await supersededAttempts.count(), 0);
    if (height < 500) {
      const lastInvite = inviteList.getByRole("listitem").last();
      const scroll = (top) => lastInvite.evaluate((node, top) => {
        const scroller = node.closest('[data-slot="drawer-popup"] [data-slot="scroll-area-viewport"]') || document.scrollingElement;
        scroller.scrollTo({ top, behavior: "instant" });
        return scroller.scrollTop;
      }, top);
      assert(await scroll(10_000) > 0);
      assert.deepEqual(await inviteAction(), initialInviteAction);
      const row = await lastInvite.boundingBox();
      assert(row.y + row.height <= initialInviteAction.y + 1,
        `Last invitation ends at ${row.y + row.height}, footer starts at ${initialInviteAction.y}`);
      await scroll(0);
      assert.deepEqual(await inviteAction(), initialInviteAction);
      if (mobile) {
        await inviteEmail.focus();
        await page.evaluate(() => {
          Object.defineProperties(visualViewport, { height: { configurable: true, value: 280 }, offsetTop: { configurable: true, value: 40 } });
          visualViewport.dispatchEvent(new Event("resize"));
        });
        await page.waitForFunction(() => document.documentElement.hasAttribute("data-overlay-keyboard"));
        const keyboardAction = await inviteAction();
        assert(keyboardAction.y >= 40 && keyboardAction.bottom <= 320 && keyboardAction.reachable);
        assert.equal(keyboardAction.y, (await back.boundingBox()).y);
        await page.evaluate(() => {
          delete visualViewport.height;
          delete visualViewport.offsetTop;
          visualViewport.dispatchEvent(new Event("resize"));
        });
        await page.waitForFunction(() => !document.documentElement.hasAttribute("data-overlay-keyboard"));
        assert.deepEqual(await inviteAction(), initialInviteAction);
      }
    }
    if ((width === 390 && height === 844) || (width === 1440 && height === 900)) {
      await inviteList.getByRole("listitem").last().scrollIntoViewIfNeeded();
      await page.screenshot({ path: `/tmp/rollapp-profile-invite-history-end-${width}x${height}.png` });
    }
    await back.click();
    await menu.waitFor();
    await page.waitForFunction(() => document.activeElement?.textContent.trim() === "Инвайты", undefined, { polling: 50 });
    if ((width === 390 && height === 400) || (width === 1440 && height === 900)) {
      await page.evaluate(() => { window.holdInviteHistory = true; window.emptyInviteHistory = true; });
      await invites.click();
      await inviteHistory.getByRole("status").filter({ hasText: "Загружаем историю" }).waitFor();
      await inviteEmail.fill("still-a-draft@example.com");
      await page.evaluate(() => window.finishInviteHistory());
      await inviteHistory.getByRole("alert").filter({ hasText: "История приглашений временно недоступна" }).waitFor();
      const retryHistory = inviteFooter.getByRole("button", { name: "Обновить историю" });
      assert.deepEqual(await retryHistory.evaluate(node => [node.offsetWidth, node.offsetHeight]), [48, 48]);
      await retryHistory.click();
      await inviteHistory.getByText("Приглашений пока нет.").waitFor();
      assert.equal(await inviteEmail.inputValue(), "still-a-draft@example.com");
      await back.click();
      await menu.waitFor();
    }
    await button("OpenRouter").click();
    const apiKey = page.locator("#settings-openrouter-key");
    await apiKey.fill("fixture-draft");
    const saveOpenRouter = button("Сохранить изменения");
    const disconnectOpenRouter = button("Отключить личный ключ");
    const openRouterForm = page.locator("#settings-openrouter-form");
    const saveOpenRouterBox = await saveOpenRouter.boundingBox();
    const disconnectOpenRouterBox = await disconnectOpenRouter.boundingBox();
    assert.equal(saveOpenRouterBox.height, 48);
    assert.equal(disconnectOpenRouterBox.height, 48);
    assert.equal(disconnectOpenRouterBox.width, 48);
    assert.equal(disconnectOpenRouterBox.y, saveOpenRouterBox.y);
    assert.equal(disconnectOpenRouterBox.x - saveOpenRouterBox.x - saveOpenRouterBox.width, 8);
    const openRouterFooter = page.locator("[data-control-bar]").filter({ has: disconnectOpenRouter });
    const openRouterActions = await openRouterFooter.evaluate(footer => {
      const save = footer.querySelector("button[form]");
      const disconnect = footer.querySelector('button[aria-label="Отключить личный ключ"]');
      const radii = (button) => {
        const style = getComputedStyle(button);
        return [style.borderTopLeftRadius, style.borderTopRightRadius, style.borderBottomLeftRadius, style.borderBottomRightRadius];
      };
      const glyph = disconnect.querySelector("svg").getBoundingClientRect();
      const warning = document.createElement("span");
      warning.style.color = "var(--destructive)";
      disconnect.append(warning);
      const warningColor = getComputedStyle(warning).color;
      warning.remove();
      const footerStyle = getComputedStyle(footer);
      return {
        radii: [radii(save), radii(disconnect)],
        glyph: [glyph.width, glyph.height],
        form: save.form?.id,
        saveFits: save.scrollWidth <= save.clientWidth,
        outsideScrollArea: !footer.closest('[data-slot="scroll-area"]'),
        transparent: footerStyle.backgroundColor === "rgba(0, 0, 0, 0)" && footerStyle.backgroundImage === "none" && footerStyle.boxShadow === "none",
        warning: getComputedStyle(disconnect).color === warningColor,
      };
    });
    assert.deepEqual(openRouterActions, {
      radii: [Array(4).fill("24px"), Array(4).fill("24px")],
      glyph: [20, 20],
      form: "settings-openrouter-form",
      saveFits: true,
      outsideScrollArea: true,
      transparent: true,
      warning: true,
    });
    if (mobile) {
      const backBox = await back.boundingBox();
      assert.equal(backBox.y, saveOpenRouterBox.y);
      assert.equal(saveOpenRouterBox.x - backBox.x - backBox.width, 8);
      await page.evaluate(() => window.scrollTo({ top: document.scrollingElement.scrollHeight, behavior: "instant" }));
      assert.deepEqual(await saveOpenRouter.boundingBox(), saveOpenRouterBox);
      const formBox = await openRouterForm.boundingBox();
      assert(formBox.y + formBox.height <= saveOpenRouterBox.y);
    } else {
      const formBox = await openRouterForm.boundingBox();
      assert.equal(saveOpenRouterBox.x, formBox.x + 16);
      assert.equal(disconnectOpenRouterBox.x + disconnectOpenRouterBox.width, formBox.x + formBox.width - 16);
      const scrolled = await openRouterForm.evaluate(form => {
        const viewport = form.closest('[data-slot="scroll-area-viewport"]');
        viewport.scrollTo({ top: viewport.scrollHeight, behavior: "instant" });
        return viewport.scrollTop;
      });
      if (height < 500) assert(scrolled > 0);
    }
    assert.deepEqual(await disconnectOpenRouter.boundingBox(), disconnectOpenRouterBox, "OpenRouter actions moved with the fields");
    await page.screenshot({ path: `/tmp/rollapp-openrouter-actions-${width}x${height}.png` });
    await menu.waitFor({ state: "hidden" });
    await back.click();
    await button("OpenRouter").click();
    await apiKey.waitFor();
    assert.equal(await apiKey.inputValue(), "fixture-draft");
    await back.click();
    await button("Yandex ID").click();
    await page.getByText("Подключён", { exact: true }).waitFor();
    const copy = page.getByRole("link", { name: "Создать резервную копию на Яндекс Диске", exact: true });
    await page.getByText("Сохраните или отмените изменения профиля перед копированием.", { exact: true }).waitFor();
    assert.equal(await copy.count(), 0, "A profile draft must not be discarded by the OAuth redirect");
    await back.click();
    await personal.click();
    assert.equal(await name.inputValue(), "Черновик имени");
    await name.fill("");
    await button("Сохранить").click();
    assert.equal(await name.evaluate(el => !el.validity.valid && el === document.activeElement), true);
    await name.fill("Имя профиля");
    await back.click();
    await menu.waitFor();
    const geometry = await menu.getByRole("button").evaluateAll(elements => elements.map(el => {
      const r = el.getBoundingClientRect();
      return { height: r.height, overflow: el.scrollWidth > el.clientWidth, x: r.x, right: r.right };
    }));
    for (const item of geometry) {
      assert(item.height >= 48 && !item.overflow && item.x >= 0 && item.right <= width, `${width}: section control geometry`);
    }
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    assert.equal(await button("Выйти на этом устройстве").count(), 0);
    const finance = button("Финансы");
    const source = new URL(page.url());
    await finance.click();
    const financeTitle = page.getByRole("heading", { name: "Финансы", exact: true });
    await financeTitle.waitFor();
    await menu.waitFor({ state: "hidden" });
    assert.equal(new URL(page.url()).pathname, source.pathname);
    if (!mobile) assert.equal(page.url(), source.href);
    await page.getByText("Загружаем баланс…", { exact: true }).waitFor();
    await page.evaluate(() => window.finishWalletLoad());
    await page.getByRole("alert").filter({ hasText: "Кошелёк временно недоступен" }).waitFor();
    await button("Повторить").click();
    const balance = page.getByRole("region", { name: "Баланс роллов" });
    await balance.getByText(/23\s999\s870/).waitFor();
    const fundraiserCards = page.getByRole("region", { name: "Счета сборов" });
    await fundraiserCards.getByRole("button", { name: "Следующий счёт" }).click();
    const fundedAccount = fundraiserCards.getByRole("group", { name: "Карта сбора" });
    await fundedAccount.getByText(/150 роллов на счёте из 150 роллов/).waitFor();
    const fundraiserHistory = page.getByRole("region", { name: "История операций" });
    await fundraiserHistory.getByText("+100", { exact: true }).waitFor();
    assert.equal(await fundraiserHistory.getByText("Начисление роллов", { exact: true }).count(), 0);
    await fundraiserHistory.getByRole("button", { name: "Показать ещё" }).click();
    await fundraiserHistory.getByText("+50", { exact: true }).waitFor();
    assert.equal(await fundraiserHistory.getByText("+100", { exact: true }).count(), 1);
    await fundraiserCards.getByRole("button", { name: "Предыдущий счёт" }).click();
    await balance.getByText(/23\s999\s870/).waitFor();
    assert.equal(await page.getByRole("region", { name: "Персональные офферы" }).count(), 0);
    assert.equal(await page.evaluate(() => window.personalOfferReads || 0), 0);
    assert.equal(await page.getByRole("region", { name: "Подарочные карты" }).count(), 0);
    assert.equal(await page.evaluate(() => window.giftCardReads || 0), 0);
    const wallet = page.locator(".rolls-page--embedded:visible");
    assert.equal(await page.getByRole("tablist", { name: "Разделы финансов" }).count(), 0);
    assert.equal(await wallet.getByRole("region", { name: "Покупки", exact: true }).count(), 0);
    assert.equal(await wallet.getByRole("button", { name: "Импорт покупок", exact: true }).count(), 0);
    await wallet.getByRole("heading", { name: "Операции с роллами", exact: true }).waitFor();

    const backBox = await back.boundingBox();
    assert.equal(backBox.width, 48);
    assert.equal(backBox.height, 48);
    const walletOverflow = await wallet.evaluate(element => [...element.querySelectorAll("*")].filter(child => {
      // Tailwind's screen-reader-only text is intentionally clipped to 1px.
      // Exempt only that verified geometry, never ordinary clipped content.
      const style = getComputedStyle(child);
      const screenReaderOnly = child.classList.contains("sr-only") && style.position === "absolute"
        && (style.clip === "rect(0px, 0px, 0px, 0px)" || style.clipPath === "inset(50%)")
        && child.clientWidth <= 1 && child.clientHeight <= 1;
      const carouselViewport = child.matches('[data-slot="carousel-content"]')
        ? child : child.parentElement?.closest('[data-slot="carousel-content"]');
      const carouselOverflow = carouselViewport && getComputedStyle(carouselViewport).overflowX === "hidden"
        && (child === carouselViewport || child.parentElement === carouselViewport)
        && carouselViewport.clientWidth <= element.clientWidth;
      return !screenReaderOnly && !carouselOverflow && child.clientWidth > 0 && child.scrollWidth > child.clientWidth + 1;
    }).map(child => ({ tag: child.tagName, className: child.className, text: child.textContent?.slice(0, 160), width: child.clientWidth, height: child.clientHeight, scroll: child.scrollWidth, position: getComputedStyle(child).position, clip: getComputedStyle(child).clip, clipPath: getComputedStyle(child).clipPath })));
    if (walletOverflow.length) await page.screenshot({ path: `/tmp/rollapp-profile-finances-overflow-${width}x${height}.png` });
    assert.deepEqual(walletOverflow, [], `${width}×${height}: wallet content overflows horizontally`);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    await page.screenshot({ path: `/tmp/rollapp-profile-finances-${width}x${height}.png` });
    const lastTransaction = page.locator("[data-rolls-transaction]").last();
    const transactionTitle = await lastTransaction.getByText("Начисление роллов", { exact: true }).boundingBox();
    const transactionAmount = await lastTransaction.getByText("+1 000 000 000", { exact: true }).boundingBox();
    assert(transactionTitle.height <= 56, "A wide amount must leave room for a readable operation title");
    if (width <= 390) assert(transactionAmount.y >= transactionTitle.y + transactionTitle.height, "Amount follows the title in the narrow journal");
    const scrolled = await wallet.evaluate((element, mobile) => {
      const viewport = mobile ? document.scrollingElement : element.closest('[data-slot="scroll-area-viewport"]');
      viewport.scrollTo({ top: viewport.scrollHeight, behavior: "instant" });
      return viewport.scrollTop;
    }, mobile);
    assert(scrolled > 0);
    const lastBox = await lastTransaction.boundingBox();
    assert(lastBox.y + lastBox.height <= (mobile ? backBox.y : height));
    assert.deepEqual(await back.boundingBox(), backBox);
    await page.screenshot({ path: `/tmp/rollapp-profile-operations-${width}x${height}.png` });
    await wallet.evaluate((element, mobile) => {
      const viewport = mobile ? document.scrollingElement : element.closest('[data-slot="scroll-area-viewport"]');
      viewport.scrollTo({ top: 0, behavior: "instant" });
    }, mobile);
    await balance.getByText(/23\s999\s870/).waitFor();
    await page.screenshot({ path: `/tmp/rollapp-profile-wallet-${width}x${height}.png` });
    const sendRolls = button("Отправить роллы");
    await sendRolls.click();
    await page.getByRole("heading", { name: "Перевод" }).waitFor();
    const continueTransfer = button("Продолжить");
    assert.equal(await continueTransfer.isDisabled(), true);
    assert(await continueTransfer.evaluate(element => element.form?.closest("[data-slot=scroll-area-viewport]")
      && !element.closest("[data-slot=scroll-area-viewport]") && element.closest("[data-control-bar]")));
    const returnToWallet = button("К кошельку");
    const returnBox = await returnToWallet.boundingBox();
    assert.equal(returnBox.width, 48);
    assert.equal(returnBox.height, 48);
    await returnToWallet.focus();
    await page.keyboard.press("Enter");
    await balance.getByText(/23\s999\s870/).waitFor();
    assert(await sendRolls.evaluate(element => document.activeElement === element), "Returning to the wallet must restore focus to the transfer opener");
    if (mobile && width === 320) await page.goBack();
    else if (width === 1440) await page.keyboard.press("Escape");
    else await back.click();
    await menu.waitFor();
    await page.waitForFunction(() => document.activeElement?.textContent.trim() === "Финансы", undefined, { polling: 50 });
    assert.equal(page.url(), source.href);
    const gifts = button("Подарочные карты");
    const giftList = page.getByRole("region", { name: "Подарочные карты" });
    const openCard = giftList.getByRole("button", { name: "Подарочный сертификат Магазин Остаток 100 роллов Номер заканчивается на 67A100", exact: true });
    const openEmptyCard = giftList.getByRole("button", { name: "Подарочный сертификат Магазин Остаток 0 роллов Номер заканчивается на 67F000", exact: true });
    const detail = (suffix) => page.getByRole("article", { name: `Сертификат: Магазин, номер заканчивается на ${suffix}`, exact: true });
    await gifts.click();
    await giftList.waitFor();
    await openCard.waitFor();
    assert.equal(await page.getByRole("heading", { name: "Подарочные карты", exact: true }).count(), 1);
    assert.equal(await balance.count(), 0);
    assert.equal(new URL(page.url()).pathname, source.pathname);
    if (!mobile) assert.equal(page.url(), source.href);
    await page.evaluate(() => document.fonts.ready);
    const giftBox = await openCard.boundingBox();
    const giftBackBox = await back.boundingBox();
    assert(Math.abs(giftBox.width / giftBox.height - 1.7) < 0.05);
    assert(giftBox.x >= 0 && giftBox.x + giftBox.width <= width);
    assert(giftBox.y + giftBox.height <= (mobile ? giftBackBox.y : height));
    assert.equal(await openCard.locator("button, a").count(), 0);
    assert.deepEqual([giftBackBox.width, giftBackBox.height], [48, 48]);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    await page.screenshot({ path: `/tmp/rollapp-profile-gift-cards-${width}x${height}.png` });
    await openCard.press("Enter");
    const card = page.getByRole("heading", { name: "Подарочная карта", exact: true });
    await card.waitFor();
    await detail("67A100").getByText("100 роллов", { exact: true }).waitFor();
    assert.equal(await page.getByRole("group", { name: "Мои карты этого бизнеса" }).count(), 0);
    assert.equal(await page.getByLabel("Сколько роллов добавить").isVisible(), false);
    assert.equal(await page.getByLabel("Кому подарить", { exact: true }).isVisible(), false);
    const shopLink = page.getByRole("link", { name: "Перейти в магазин", exact: true });
    const usage = page.getByText("Действует только в этом магазине. При оплате роллами выберите подарочную карту.", { exact: true });
    await shopLink.waitFor();
    assert.equal(await usage.evaluate((element) => getComputedStyle(element).textAlign), "center");
    const usageBox = await usage.boundingBox();
    const shopBox = await shopLink.boundingBox();
    assert(shopBox.y >= usageBox.y + usageBox.height, "Store action belongs below the certificate instructions");
    assert(Math.abs(shopBox.x + shopBox.width / 2 - usageBox.x - usageBox.width / 2) < 1, "Store action and instructions share a center");
    assert.deepEqual(await shopLink.evaluate((element) => {
      const style = getComputedStyle(element);
      return [element.offsetHeight, style.paddingInlineStart, style.paddingInlineEnd];
    }), [48, "24px", "24px"]);
    await page.screenshot({ path: `/tmp/rollapp-profile-certificate-detail-${width}x${height}.png` });
    await back.click();
    await card.waitFor({ state: "hidden" });
    await giftList.waitFor();
    await openCard.and(page.locator(":focus")).waitFor();
    await openEmptyCard.click();
    await detail("67F000").getByText("0 роллов", { exact: true }).waitFor();
    assert(await page.getByRole("button", { name: "Подарить", exact: true }).isDisabled());
    if (mobile) await page.goBack();
    else await back.click();
    await card.waitFor({ state: "hidden" });
    await giftList.waitFor();
    await openEmptyCard.and(page.locator(":focus")).waitFor();
    if (mobile && width === 320) await page.goBack();
    else await back.click();
    await menu.waitFor();
    await page.waitForFunction(() => document.activeElement?.textContent.trim() === "Подарочные карты");
    assert.equal(page.url(), source.href);
    const giftExit = width === 320 || width === 1440;
    const destination = giftExit ? "/fixture-shop" : "/app/orders";
    if (giftExit) {
      await gifts.click();
      await openCard.click();
      await page.getByRole("link", { name: "Перейти в магазин", exact: true }).click();
    } else await button("Заказы").click();
    await page.waitForURL(url => url.pathname === destination && !url.searchParams.has("formScreen"));
    await menu.waitFor({ state: "hidden" });
    await page.goBack();
    await page.waitForURL(url => url.pathname === "/__profile-settings" && !url.searchParams.has("formScreen"));
    if (giftExit) {
      await page.goto(`${origin}/__profile-settings?state=gifts-empty`);
      await gifts.click();
      await giftList.getByText("Полученные и выпущенные карты появятся здесь.").waitFor();
      await page.goto(`${origin}/__profile-settings?state=gifts-error`);
      await gifts.click();
      await giftList.getByRole("status").filter({ hasText: "Загружаем карты…" }).waitFor();
      await page.evaluate(() => window.finishGiftLoad());
      await giftList.getByText("Подарочные карты временно недоступны").waitFor();
      await giftList.getByRole("button", { name: "Повторить", exact: true }).click();
      await openCard.waitFor();
      await page.goto(`${origin}/__profile-settings?state=gifts-recovery`);
      await gifts.click();
      const operation = giftList.getByRole("button", { name: "Проверить операцию · Выпуск карты", exact: true });
      await operation.click();
      const recoveryPage = page.getByRole("heading", { name: "Операция с подарочной картой", exact: true });
      await recoveryPage.waitFor();
      assert.deepEqual(await page.evaluate(() => [window.giftRecoveryChecks.length, window.giftRecoveryPosts.length]), [0, 0]);
      const checkGift = button("Проверить результат");
      await checkGift.click();
      await page.getByText("Операция пока не записана.", { exact: true }).waitFor();
      assert.deepEqual(await page.evaluate(() => [window.giftRecoveryChecks.length, window.giftRecoveryPosts.length]), [1, 0]);
      const retryGift = button("Повторить операцию");
      assert.equal((await retryGift.boundingBox()).height, 48);
      await retryGift.click();
      await page.getByText("Карта выпущена. Теперь её можно пополнить.", { exact: true }).waitFor();
      assert.deepEqual(await page.evaluate(() => window.giftRecoveryPosts), [{ businessId: "fixture-shop", idempotencyKey: "01234567-89ab-4cde-8fab-0123456789aa" }]);
      if (mobile) await page.goBack();
      else await back.click();
      await recoveryPage.waitFor({ state: "hidden" });
      await openCard.waitFor();
      assert.equal(await operation.count(), 0);
      await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Подарочные карты");
    }
    await page.goto(`${origin}/__profile-settings?state=error`);
    await button("OpenRouter").click();
    await page.getByRole("alert").filter({ hasText: "Fixture settings unavailable" }).waitFor();
    await back.click();
    await button("Yandex ID").click();
    await page.getByText("Подключение Yandex ID сейчас недоступно.", { exact: true }).waitFor();
    await page.goto(`${origin}/__profile-settings?state=backup`);
    await button("Yandex ID").click();
    await copy.waitFor();
    const backupHref = new URL(await copy.getAttribute("href"), origin);
    assert.equal(backupHref.pathname, "/api/auth/yandex/start");
    assert.equal(backupHref.searchParams.get("link"), "1");
    assert.equal(backupHref.searchParams.get("next"), "/__profile-settings?state=backup");
    const copyGeometry = await copy.evaluate((element) => {
      const rect = element.getBoundingClientRect();
      return {
        height: rect.height,
        onScreen: rect.left >= 0 && rect.right <= innerWidth && rect.top >= 0 && rect.bottom <= innerHeight,
        fits: element.scrollWidth <= element.clientWidth,
        footer: Boolean(element.closest("[data-control-bar]")),
      };
    });
    assert.deepEqual(copyGeometry, { height: 48, onScreen: true, fits: true, footer: true });
    if (height === 400 || width === 1440) await page.screenshot({ path: `/tmp/rollapp-yandex-settings-${width}x${height}.png` });
    await page.goto(`${origin}/__profile-settings?state=disk-profile`);
    await button("Yandex ID").click();
    const activateDisk = button("Хранить профиль на Диске");
    await activateDisk.waitFor();
    assert(await activateDisk.evaluate((element) => {
      const box = element.getBoundingClientRect();
      return box.width >= 48 && box.height >= 48 && box.left >= 0 && box.right <= innerWidth;
    }));
    assert.equal(await page.evaluate(() => window.diskProfileAttempts), undefined);
    await activateDisk.click();
    await page.getByRole("alert").filter({ hasText: "Диск временно недоступен" }).waitFor();
    await activateDisk.click();
    await page.getByText("Профиль хранится на Яндекс Диске.", { exact: true }).waitFor();
    assert.equal(await activateDisk.count(), 0);
    if (width === 390 && height === 844 || width === 1440 && height === 900) {
      await page.screenshot({ path: `/tmp/rollapp-disk-profile-${width}.png` });
    }
    await page.goto(`${origin}/__profile-settings?state=disk-sync`);
    await button("Yandex ID").click();
    await page.getByRole("heading", { name: "Синхронизация копии", exact: true }).waitFor();
    assert.equal(await copy.count(), 0);
    assert.equal(await activateDisk.count(), 0);
    await page.getByRole("link", { name: "Открыть личные заметки" }).waitFor();
    const enableSync = button("Включить синхронизацию");
    await enableSync.waitFor();
    assert.equal(await page.evaluate(() => window.diskSyncActions), undefined);
    await enableSync.click();
    await page.getByText("Обновляем копию…", { exact: true }).waitFor();
    const stopSync = button("Выключить синхронизацию");
    assert.equal(await stopSync.isDisabled(), true);
    await page.evaluate(() => window.completeDiskSync());
    const refreshSync = button("Обновить сейчас");
    await page.getByText(/^Последняя копия /).waitFor();
    const notes = page.getByRole("link", { name: "Открыть личные заметки" });
    if (height < 500) {
      await notes.evaluate((element) => {
        const viewport = element.closest('[data-slot="scroll-area-viewport"]') || document.scrollingElement;
        viewport.scrollTo({ top: viewport.scrollHeight, behavior: "instant" });
      });
      assert((await notes.boundingBox()).y + (await notes.boundingBox()).height <= (await refreshSync.boundingBox()).y,
        `${width}x${height}: the notes link must scroll above the fixed footer`);
    }
    for (const control of [refreshSync, stopSync]) {
      assert(await control.evaluate(element => {
        const rect = element.getBoundingClientRect();
        return element.closest("[data-control-bar]") && rect.height === 48 && rect.x >= 0 && rect.right <= innerWidth &&
          rect.top >= 0 && rect.bottom <= innerHeight && element.scrollWidth <= element.clientWidth;
      }), `${width}x${height}: sync action geometry`);
    }
    if (height === 400 || width === 1440) await page.screenshot({ path: `/tmp/rollapp-disk-sync-${width}x${height}.png` });
    await refreshSync.click();
    await page.getByText("Обновляем копию…", { exact: true }).waitFor();
    await page.evaluate(() => window.completeDiskSync());
    await page.getByText("Автоматическое обновление включено.", { exact: true }).waitFor();
    await stopSync.click();
    await page.getByText("Автоматическое обновление выключено.", { exact: true }).waitFor();
    assert.deepEqual(await page.evaluate(() => window.diskSyncActions), ["enable", "refresh", "disable"]);
    await page.goto(`${origin}/__profile-settings?state=save`);
    await personal.click();
    await name.fill("Сохранённое имя");
    await button("Сохранить").click();
    await page.getByRole("status").filter({ hasText: "Сохранённое имя" }).waitFor();
    assert.equal(new URL(page.url()).searchParams.has("formScreen"), false);
    await page.goto(`${origin}/__profile-settings?state=avatar`);
    await personal.click();
    await name.fill("");
    await back.click();
    const fileInput = photo.locator('input[type="file"]');
    await fileInput.setInputFiles({ name: "photo.txt", mimeType: "text/plain", buffer: Buffer.from("invalid") });
    await photo.getByText("Подойдёт изображение JPG, PNG или WEBP.").waitFor();
    const avatarFile = { name: "avatar.png", mimeType: "image/png", buffer: pixel };
    if (width === 320) {
      await page.evaluate(() => { window.rejectAvatarSave = true; });
      await fileInput.setInputFiles(avatarFile);
      await photo.getByText("Fixture rejected photo").waitFor();
      await page.waitForFunction(() => window.rejectedAvatarReleased === true);
      assert.equal(await photo.locator("img").count(), 0);
      await page.evaluate(() => { window.rejectAvatarSave = false; });
    }
    const chooserPromise = page.waitForEvent("filechooser");
    if (width === 1440) await upload.press("Space");
    else await upload.locator('[data-slot="avatar"]').click();
    const chooser = await chooserPromise;
    await chooser.setFiles(avatarFile);
    await page.locator("output").filter({ hasText: "Фото сохранено" }).waitFor({ state: "attached" });
    assert.equal(await savePhoto.count(), 0);
    await menu.waitFor();
    await photo.locator("img").waitFor();
    assert.equal(await photo.getByRole("alert").count(), 0);
    await personal.click();
    assert.equal(await name.inputValue(), "");
    if (width === 320 || (width === 1440 && height === 900)) {
      await page.goto(`${origin}/__profile-settings?state=openrouter`);
      await button("OpenRouter").click();
      await saveOpenRouter.waitFor();
      assert.equal(await saveOpenRouter.isDisabled(), true);
      await apiKey.fill("sk-or-v1-fixture_test_key");
      await page.getByRole("combobox", { name: "Модель", exact: true }).press("Enter");
      assert.equal(await apiKey.inputValue(), "sk-or-v1-fixture_test_key");
      await apiKey.press("Enter");
      await page.getByText(/Сохранён ключ …fixture-saved\./).waitFor();
      assert.equal(await apiKey.inputValue(), "");
      assert.equal(await saveOpenRouter.isDisabled(), true);
      await disconnectOpenRouter.click();
      await button("Подключить OpenRouter").waitFor();
      assert.equal(await disconnectOpenRouter.count(), 0);
      assert.equal(await page.getByRole("alert").count(), 0);
    }
    await page.goto(`${origin}/__profile-settings?state=mcp`);
    const shortMobile = width === 390 && height === 400;
    if (shortMobile) await page.evaluate(() => { window.rejectMcpKeyList = true; });
    await button("Подключения MCP").click();
    const keys = page.getByRole("region", { name: "Подключения MCP" });
    const writeScope = keys.getByRole("switch", { name: "Разрешить запись" });
    const copyLink = button("Скопировать ссылку");
    const createKey = button("Создать ключ");
    const secret = keys.getByLabel("2. Ключ для поля Bearer token");
    if (shortMobile) {
      await keys.getByRole("alert").getByText("Ключи временно недоступны").waitFor();
      assert(await copyLink.isDisabled());
      await button("Повторить").click();
    }
    await keys.getByText("Активных подключений пока нет.").waitFor();
    assert.equal(await keys.getByRole("tab", { name: "По ссылке" }).getAttribute("aria-selected"), "true");
    assert.equal(await keys.getByLabel("Ссылка для ChatGPT и других клиентов").inputValue(), rollappMcpUrl);
    await page.evaluate(() => {
      Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async text => { window.copiedMcpKey = text; } } });
    });
    await copyLink.press("Enter");
    await keys.getByText("Ссылка скопирована").waitFor();
    assert.equal(await page.evaluate(() => window.copiedMcpKey), rollappMcpUrl);
    assert.deepEqual(await page.evaluate(() => window.mcpKeyRequests), []);
    await page.screenshot({ path: `/tmp/rollapp-profile-oauth-${width}x${height}.png` });
    await keys.getByRole("tab", { name: "По ключу" }).press("Space");
    await createKey.waitFor();
    assert.equal(await writeScope.getAttribute("aria-checked"), "false");
    const footer = createKey.locator("xpath=ancestor::*[@data-control-bar][1]");
    assert.equal(await footer.getAttribute("data-native-form-actions") !== null, mobile);
    const footerGeometry = () => page.getByRole("button", { name: /^(Создать ключ|Готово)$/ }).evaluate((control) => {
      const { x, y, width, height, bottom } = control.getBoundingClientRect();
      const parent = control.closest('[data-control-bar]');
      const drawer = parent.closest('[data-slot="drawer-content"]');
      const style = getComputedStyle(control);
      return {
        x, y, width, height, bottom,
        radii: [style.borderTopLeftRadius, style.borderTopRightRadius, style.borderBottomLeftRadius, style.borderBottomRightRadius],
        drawerGap: drawer ? drawer.getBoundingClientRect().bottom - parent.getBoundingClientRect().bottom : null,
        ownsSubmit: Boolean(control.form?.contains(control) && control.form.querySelector("#mcp-allow-write, #mcp-issued-key")),
        outsideScroll: !control.closest('[data-slot="scroll-area-viewport"]'),
        hit: control.contains(document.elementFromPoint(x + width / 2, y + height / 2)),
      };
    });
    const initialFooter = await footerGeometry();
    assert(initialFooter.x >= 0 && initialFooter.x + initialFooter.width <= width);
    assert(initialFooter.y >= 0 && initialFooter.bottom <= height && height - initialFooter.bottom < 40);
    assert.equal(initialFooter.height, 48);
    assert.deepEqual(initialFooter.radii, Array(4).fill("24px"));
    assert(initialFooter.ownsSubmit && initialFooter.outsideScroll && initialFooter.hit);
    if (mobile) assert.equal((await back.boundingBox()).y, initialFooter.y);
    else assert(Math.abs(initialFooter.drawerGap) < 1);
    const allSections = keys.getByRole("switch", { name: "Все разделы" });
    assert.equal(await allSections.getAttribute("aria-checked"), "false");
    assert.equal(await secret.count(), 0);
    assert.equal(await keys.locator("pre").count(), 0);
    await createKey.click();
    await secret.waitFor();
    const readToken = `rwmcp_read_${"x".repeat(43)}`;
    assert.equal(await secret.inputValue(), readToken);
    assert.equal(await secret.getAttribute("type"), "password");
    assert.equal(await keys.getByLabel("1. Адрес сервера").inputValue(), rollappMcpUrl);
    assert.deepEqual(await page.evaluate(() => window.mcpKeyRequests), [{ scope: "read", access: "workspace" }]);
    assert(await keys.getByRole("heading", { name: /Ключ готов/ }).evaluate(node => node === document.activeElement));
    for (const dark of [true, false]) {
      await page.evaluate(value => document.documentElement.classList.toggle("dark", value), dark);
      for (const name of ["Скопировать адрес", "Показать ключ", "Скопировать ключ"]) {
        const control = button(name);
        const box = await control.boundingBox();
        assert.equal(box.width, 48);
        assert.equal(box.height, 48);
        assert(box.x >= 0 && box.x + box.width <= width);
        assert.equal((await control.locator("svg").boundingBox()).width, 20);
      }
      const showBox = await button("Показать ключ").boundingBox();
      const copyBox = await button("Скопировать ключ").boundingBox();
      assert.equal(showBox.y, copyBox.y);
      assert.equal(copyBox.x - showBox.x - showBox.width, 8);
      await button("Показать ключ").press("Enter");
      assert.equal(await secret.getAttribute("type"), "text");
      await button("Скрыть ключ").press("Enter");
      assert.equal(await secret.getAttribute("type"), "password");
      assert(await keys.evaluate(node => node.scrollWidth <= node.clientWidth + 1));
      await page.screenshot({ path: `/tmp/rollapp-mcp-${dark ? "dark" : "light"}-${width}x${height}.png` });
    }
    await page.evaluate(() => document.documentElement.classList.add("dark"));
    const keyMetadata = keys.getByText(/Только чтение · до/);
    assert.deepEqual(await keyMetadata.evaluate((element) => {
      const { fontSize, lineHeight } = getComputedStyle(element);
      return [fontSize, lineHeight];
    }), ["13px", "16px"]);
    await page.evaluate(() => {
      Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (text) => { window.copiedMcpKey = text; } } });
    });
    await button("Скопировать адрес").press("Enter");
    await keys.getByText("Адрес скопирован").waitFor();
    assert.equal(await page.evaluate(() => window.copiedMcpKey), rollappMcpUrl);
    await button("Скопировать ключ").click();
    await keys.getByText("Ключ скопирован").waitFor();
    assert.equal(await page.evaluate(() => window.copiedMcpKey), readToken);
    await button("Настроить через ассистента").press("Enter");
    await button("Скопировать ключ и инструкцию").click();
    await keys.getByText("Ключ и инструкция скопированы").waitFor();
    assert.equal(await page.evaluate(() => window.copiedMcpKey), mcpSetupBundle(readToken));
    if (shortMobile) {
      await page.evaluate(() => { navigator.clipboard.writeText = async () => { throw new Error("blocked"); }; });
      await button("Скопировать адрес").click();
      await keys.getByText(/Выделите адрес и скопируйте вручную/).waitFor();
      assert.equal(await secret.getAttribute("type"), "password");
      await button("Скопировать ключ").click();
      await keys.getByText(/Нажмите «Показать ключ»/).waitFor();
      assert.equal(await secret.getAttribute("type"), "password");
      await button("Показать ключ").press("Enter");
      assert.equal(await secret.getAttribute("type"), "text");
      await button("Скрыть ключ").press("Enter");
    }
    if (width === 1440 && height === 900) {
      await button("Готово").click();
      assert.equal(await secret.count(), 0);
      await writeScope.press("Space");
      await allSections.press("Space");
      await createKey.click();
      await keys.getByRole("heading", { name: /Чтение и запись/ }).waitFor();
      assert.deepEqual(await page.evaluate(() => window.mcpKeyRequests[1]), { scope: "write", access: "all" });
      await button("Готово").click();
      assert.equal(await writeScope.getAttribute("aria-checked"), "false");
      assert.equal(await allSections.getAttribute("aria-checked"), "false");
    }
    await page.screenshot({ path: `/tmp/rollapp-profile-mcp-${width}x${height}.png` });
    if (height < 500) {
      const lastKey = keys.getByRole("listitem").last();
      const scroll = (top) => lastKey.evaluate((element, top) => {
        const owner = element.closest('[data-slot="drawer-popup"] [data-slot="scroll-area-viewport"]') || document.scrollingElement;
        owner.scrollTo({ top, behavior: "instant" });
        return owner.scrollTop;
      }, top);
      assert(await scroll(10_000) > 0);
      assert.deepEqual(await footerGeometry(), initialFooter);
      const lastBox = await lastKey.boundingBox();
      assert(lastBox.y + lastBox.height <= initialFooter.y + 1);
      assert.equal(await scroll(0), 0);
      assert.deepEqual(await footerGeometry(), initialFooter);
    }
    await back.click();
    await menu.waitFor();
    await page.evaluate(() => { window.addMcpOAuthConnection(); });
    await button("Подключения MCP").click();
    const disconnect = button("Отключить chatgpt.com");
    await disconnect.click();
    await page.getByRole("alertdialog", { name: "Отключить приложение?" }).getByRole("button", { name: "Отключить chatgpt.com" }).click();
    await disconnect.waitFor({ state: "detached" });
    const revoke = button("Отозвать ключ …00000001");
    await revoke.waitFor();
    assert.equal(await secret.count(), 0);
    await revoke.click();
    const confirmRevoke = page.getByRole("alertdialog", { name: "Отозвать ключ MCP?" });
    await confirmRevoke.getByRole("button", { name: "Отозвать ключ …00000001" }).click();
    await revoke.waitFor({ state: "detached" });
    await back.click();
    await menu.waitFor();
    if (width === 320 || width === 390 || width === 1440) {
      await page.goto(`${origin}/__profile-settings?state=business-card`);
      await menu.getByRole("button", { name: "Визитка и QR-код", exact: true }).click();
      const cardBody = page.locator("[data-contact-card-body]");
      const address = cardBody.getByRole("link", { name: "https://роллапп.рф/пример-бизнеса", exact: true });
      await address.waitFor();
      assert.equal(await address.getAttribute("href"), new URL("/пример-бизнеса", `https://${PLATFORM_HOST}`).href);
      await cardBody.getByRole("img", { name: "QR-код профиля Пример бизнеса", exact: true }).waitFor();
      assert(await cardBody.evaluate(node => node.scrollWidth <= node.clientWidth + 1));
      await page.screenshot({ path: `/tmp/rollapp-business-card-address-${width}x${height}.png` });
      await back.click();
      await menu.waitFor();
    }
    await page.goto(`${origin}/__profile-settings?state=telegram-waitlist`);
    const waitlist = button("Заявки из Telegram");
    await waitlist.click();
    await page.getByRole("heading", { name: "Заявки из Telegram", exact: true }).waitFor();
    await page.getByRole("status").filter({ hasText: "Загружаем заявки…" }).waitFor();
    await page.waitForFunction(() => typeof window.finishWaitlistRead === "function");
    await page.evaluate(() => window.finishWaitlistRead());
    await page.getByRole("alert").filter({ hasText: "Заявки временно недоступны" }).waitFor();
    const retryWaitlist = button("Повторить");
    assert(await retryWaitlist.evaluate(element => (
      element.offsetHeight === 48 && Boolean(element.closest("[data-control-bar]")) &&
      !element.closest('[data-slot="scroll-area-viewport"]')
    )));
    await retryWaitlist.click();
    await page.getByText("Пока никто не оставил Telegram.", { exact: true }).waitFor();
    await back.click();
    await menu.waitFor();
    await waitlist.click();
    const entries = page.getByRole("list", { name: "Заявки с главной страницы" });
    const telegramLink = entries.getByRole("link").first();
    await telegramLink.waitFor();
    assert.equal(await entries.getByRole("listitem").count(), 24);
    assert.equal(await telegramLink.getAttribute("href"), `https://t.me/${"a".repeat(32)}`);
    assert.equal(await telegramLink.getAttribute("rel"), "noopener noreferrer");
    assert.equal(await telegramLink.locator("time").getAttribute("datetime"), "2026-11-24T12:00:00.000Z");
    assert.deepEqual(await telegramLink.locator("time").evaluate(captionGeometry), ["13px", "16px"]);
    assert(await telegramLink.evaluate(element => {
      const label = element.querySelector("span");
      return label.scrollWidth <= label.clientWidth + 1 && document.documentElement.scrollWidth <= innerWidth;
    }));
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: `/tmp/rollapp-profile-telegram-waitlist-${width}x${height}.png` });
    const lastEntry = entries.getByRole("link").last();
    await lastEntry.scrollIntoViewIfNeeded();
    assert(await lastEntry.evaluate(element => {
      const { left, top, width, height } = element.getBoundingClientRect();
      return element.contains(document.elementFromPoint(left + width / 2, top + height / 2));
    }));
    if (mobile) await page.goBack();
    else await back.click();
    await menu.waitFor();
    await page.waitForFunction(() => document.activeElement?.textContent.trim() === "Заявки из Telegram");

    await checkDeviceApproval(page, width, height);

    const result = mobile ? "permission" : "complete";
    await page.clock.install();
    await page.goto(`${origin}/login?state=backup-result&auth_success=YANDEX_LINKED&backup=f589bf34-5586-4456-aea6-83223dbbd052&result=${result}`);
    await page.getByRole("status").filter({ hasText: "Готовим резервную копию." }).waitFor();
    await page.waitForFunction(() => window.backupStatusRequested === true);
    await page.evaluate(() => { window.backupReady = true; });
    await page.clock.runFor(2_500);
    const nextAction = page.getByRole("link", { name: mobile ? "Повторить копирование" : "Открыть папку ROLLAPP", exact: true });
    await nextAction.waitFor();
    assert.equal(await page.locator(".mobile-app-navigation, .planning-fab-controls").count(), 0);
    const returnLink = page.getByRole("link", { name: "Вернуться в Rollapp", exact: true });
    for (const link of [nextAction, returnLink]) {
      await link.scrollIntoViewIfNeeded();
      assert(await link.evaluate((element) => {
        const rect = element.getBoundingClientRect();
        return element.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
      }), "Authentication result actions must remain reachable in a short viewport");
    }
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    if (height === 400) await page.screenshot({ path: `/tmp/rollapp-yandex-result-${width}x${height}.png` });
    assert.deepEqual(errors, []);
    console.log(`PASS profile sections ${width}x${height}: photo, Back, drafts, finance, MCP keys, Telegram waitlist, backup result (${result}) and Disk sync`);
    await page.close();
  }
}

try {
  if (process.argv.includes("--pairing-only")) {
    await checkDeviceApprovalLayouts();
  } else {
    await checkStorefrontAvatar();
    await checkCommerceSettings();
    if (!process.argv.includes("--commerce-only")) await checkProfileSettings();
  }
} finally { await browser.close(); await server.close(); }
