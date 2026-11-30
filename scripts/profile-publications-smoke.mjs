import assert from "node:assert/strict";
import { createServer } from "vite";
import { chromium } from "playwright-core";
import { browserLaunchOptions } from "./browser-runtime.mjs";
import { listenSmokeServer, smokePort, smokeOrigin } from "./smoke-server.mjs";

const server = await createServer({
  cacheDir: "node_modules/.vite-profile-publications-smoke",
  optimizeDeps: { entries: ["scripts/fixtures/profile-publications.jsx"] },
  server: { host: "127.0.0.1", port: smokePort(), strictPort: true, hmr: false, watch: null },
  plugins: [{
    name: "profile-publications-fixture", configureServer(vite) {
      vite.middlewares.use(async (req, res, next) => {
        if (!req.url.startsWith("/__profile-publications")) return next();
        res.setHeader("Content-Type", "text/html");
        res.end(await vite.transformIndexHtml(req.url, '<!doctype html><html class="dark"><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/scripts/fixtures/profile-publications.jsx"></script></body></html>'));
      });
    },
  }],
});
await listenSmokeServer(server);
const origin = smokeOrigin(server);
const browser = await chromium.launch(browserLaunchOptions());
const viewports = [[320,844],[390,844],[390,400],[768,844],[820,844],[1024,844],[1440,900],[1920,900]];
const selectedViewport = process.env.ROLLAPP_PUBLICATION_VIEWPORT;
try {
  for (const [width, height] of viewports) {
    if (selectedViewport && selectedViewport !== `${width}x${height}`) continue;
    const page = await browser.newPage({ viewport: { width, height }, hasTouch: width < 768, locale: "ru-RU", timezoneId: "Europe/Moscow" });
    page.setDefaultTimeout(30_000);
    page.setDefaultNavigationTimeout(60_000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.route("**/api/**", route => { errors.push("Unexpected API request"); return route.abort(); });
    async function open(section, mode, query = "") {
      await page.goto(`${origin}/__profile-publications?section=${section}&mode=${mode}${query}`, { waitUntil: "domcontentloaded", timeout: 60_000 });
      await page.getByRole("heading", { name: section === "calendar" ? "Календарь" : "Доска объявлений", exact: true }).waitFor();
    }
    async function geometry() {
      const result = await page.evaluate(() => {
        const main = document.querySelector(".app-page");
        const overflow = [...main.querySelectorAll("button,a,input,textarea,article,h1,h2,h3,p")].filter(element => {
          const rect = element.getBoundingClientRect();
          return rect.width > 0 && (rect.left < -1 || rect.right > innerWidth + 1 || element.scrollWidth > element.clientWidth + 1 && ["ARTICLE", "P", "H1", "H2", "H3"].includes(element.tagName));
        });
        const badControls = [...main.querySelectorAll("[data-page-action], .booking-month-nav [data-control-icon]")].filter(element => {
          const rect = element.getBoundingClientRect(), style = getComputedStyle(element);
          if (element.hasAttribute("data-control-icon")) return rect.width !== 48 || rect.height !== 48;
          return rect.width > 0 && (rect.height < 48 || style.paddingLeft !== "24px" || style.paddingRight !== "24px");
        });
        return { root: document.documentElement.scrollWidth, overflow: overflow.map(el => [el.tagName, el.textContent.trim().slice(0, 60), el.getBoundingClientRect().right]), badControls: badControls.map(el => ({name: el.textContent, height: el.getBoundingClientRect().height, left: getComputedStyle(el).paddingLeft, right: getComputedStyle(el).paddingRight, minHeight: getComputedStyle(el).minHeight, css: el.className})) };
      });
      assert(result.root <= width + 1 && !result.overflow.length && !result.badControls.length, JSON.stringify(result));
    }

    async function assertEmptyState() {
      const empty = page.locator("[data-empty-state]");
      await empty.waitFor();
      const bounds = await empty.evaluate(panel => {
        const box = panel.getBoundingClientRect();
        const header = panel.querySelector('[data-slot="empty-header"]').getBoundingClientRect();
        return {
          height: box.height,
          centered: Math.abs((box.x + box.width / 2) - (header.x + header.width / 2)) <= 1
            && Math.abs((box.y + box.height / 2) - (header.y + header.height / 2)) <= 1,
          dashed: getComputedStyle(panel).borderStyle === "dashed",
          icon: panel.querySelector('[data-slot="empty-icon"]').getBoundingClientRect().width,
          actions: panel.querySelectorAll("a, button").length,
        };
      });
      assert.deepEqual(bounds, { height: 320, centered: true, dashed: true, icon: 32, actions: 0 });
      await geometry();
    }

    const availableDay = page.locator(".booking-day-available button").first();
    const time = label => page.getByRole("button", { name: `Выбрать время ${label}`, exact: true });
    const next = page.getByRole("button", { name: "Далее", exact: true });
    const confirm = page.getByRole("button", { name: "Отправить запрос", exact: true });
    const book = async () => {
      await availableDay.click();
      await time("12:00").click();
      await next.click();
    };
    const screenshot = async stage => {
      if ((width === 390 && height === 844) || width === 1440) {
        await page.screenshot({ path: `/tmp/rollapp-booking-${stage}-${width}.png`, animations: "disabled", fullPage: true });
      }
    };

    await open("calendar", "guest");
    assert.equal(await page.getByText("Встреча по итогам недели").count(), 0);
    assert.equal(await page.getByRole("link", { name: "Войти для записи" }).count(), 0);
    const zone = page.getByRole("combobox", { name: "Часовой пояс" });
    await zone.click();
    await page.getByRole("option", { name: "UTC", exact: true }).click();
    await availableDay.click();
    await time("09:00").waitFor();
    await geometry();
    await screenshot("times");
    await time("09:00").click();
    await next.click();
    assert.equal(await page.getByRole("link", { name: "Войти для записи" }).getAttribute("href"), "/login?next=%2Fhost%2Fcalendar%2Fbook%3Fslot%3Dopen%26zone%3DUTC");
    assert.deepEqual(await page.evaluate(() => window.publicationTransport.calls), []);
    await open("calendar", "visitor", "&slot=open");
    await page.getByRole("heading", { name: "Данные участника" }).waitFor();
    await page.getByText("member@example.test").waitFor();
    await page.getByRole("button", { name: "Вернуться к выбору времени" }).click();
    await time("12:00").waitFor();
    await geometry();

    await open("calendar", "visitor");
    await page.getByText("Запись подтверждена", { exact: true }).waitFor();
    await page.getByRole("button", { name: /Отменить запись: Встреча/ }).click();
    await page.getByRole("alertdialog").getByRole("heading", { name: "Отменить запись?" }).waitFor();
    await page.getByRole("alertdialog").getByRole("button", { name: "Назад" }).click();
    await page.getByRole("alertdialog").waitFor({ state: "hidden" });
    await book();
    assert.deepEqual(await page.evaluate(() => window.publicationTransport.calls), []);
    await screenshot("details");
    await confirm.click();
    await page.getByRole("status").getByText("Запрос отправлен").waitFor();
    await screenshot("confirmed");
    await page.getByRole("button", { name: /Отменить запрос: Первая встреча/ }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Отменить запрос" }).click();
    await page.getByRole("status").getByText("Запрос отменён").waitFor();
    await page.evaluate(() => { window.publicationTransport.conflictNextBooking = true; });
    await book();
    await confirm.click();
    await page.getByRole("alert").getByText("Это время больше недоступно. Выберите другой слот.").waitFor();
    await page.getByText("Сейчас нет доступных слотов.").waitFor();
    assert.deepEqual(await page.evaluate(() => window.publicationTransport.calls), [
      ["POST", "/profile/host/calendar/open/book", {}],
      ["DELETE", "/profile/host/calendar/open/bookings/open-booking"],
      ["POST", "/profile/host/calendar/open/book", {}],
    ]);
    await geometry();

    if ((width === 390 && height === 844) || width === 1440) {
      for (const method of ["link", "qr"]) {
        await open("calendar", "visitor", `&payment=${method}`);
        await book();
        await page.getByText(/2\s?500\s?₽/, { exact: false }).first().waitFor();
        const bank = page.getByRole("link", { name: "Перейти к оплате", exact: true });
        const qr = page.getByRole("img", { name: "QR-код для перевода эксперту", exact: true });
        assert.equal(await bank.count(), 0);
        assert.equal(await qr.count(), 0);
        if (method === "link") await page.evaluate(() => { window.publicationTransport.holdBookingRefresh = true; });
        await confirm.click();
        const receipt = page.locator('[aria-labelledby="booking-complete"]');
        await receipt.getByRole("img", { name: "QR-код для перевода эксперту" }).waitFor();
        assert.deepEqual(await page.evaluate(() => window.publicationTransport.calls), [
          ["POST", "/profile/host/calendar/open/book", { acceptedPriceRub: 2500 }],
        ]);
        const checkInstructions = async () => {
          await qr.waitFor();
          assert.match(await qr.getAttribute("src"), /^data:image\/png;base64,/);
          if (method === "link") {
            assert.equal(await bank.getAttribute("href"), "https://pay.vtb.ru/?order-id=fixture%2Fconsultation");
          } else {
            assert.equal(await bank.count(), 0);
            assert.equal(await page.getByRole("link", { name: "Скачать QR-код" }).getAttribute("href"), await qr.getAttribute("src"));
          }
          await geometry();
        };
        await checkInstructions();
        if (method === "link") {
          await page.evaluate(() => window.publicationTransport.failBookingRefresh());
          await page.waitForFunction(() => {
            const cancel = document.querySelector('[aria-labelledby="booking-complete"] button[aria-label^="Отменить запрос"]');
            return cancel && !cancel.disabled;
          });
          await checkInstructions();
          await receipt.getByRole("button", { name: "К календарю", exact: true }).click();
          await page.locator('[aria-labelledby="booking-complete"]').waitFor({ state: "hidden" });
          await checkInstructions();
        }
        await page.reload({ waitUntil: "domcontentloaded" });
        await checkInstructions();
        await open("calendar", "visitor", `&payment=${method}&slot=open`);
        await page.locator('[aria-labelledby="booking-complete"]').getByRole("img", { name: "QR-код для перевода эксперту" }).waitFor();
        await page.getByRole("button", { name: /Отменить запрос: Первая встреча/ }).click();
        await page.getByRole("alertdialog").getByRole("button", { name: "Отменить запрос" }).click();
        await page.getByRole("status").getByText("Запрос отменён").waitFor();
        assert.equal(await bank.count(), 0);
        assert.equal(await qr.count(), 0);
      }
    }

    await open("calendar", "owner");
    await page.waitForURL(`${origin}/app/planning?tab=calendar&space=booking`);
    assert.equal(await page.locator("[data-host-slot-editor]").count(), 0, "Owner stayed in the retired slot editor");
    assert.deepEqual(await page.evaluate(() => window.publicationTransport.calls), []);

    await open("announcements", "owner");
    await page.getByRole("heading", { name: "Открыта запись на ноябрь" }).waitFor();
    await geometry();
    const mobile = width < 768;
    const editor = page.locator("[data-profile-announcement-editor]");
    const titleInput = editor.getByLabel("Заголовок объявления");
    const bodyInput = editor.getByLabel("Текст объявления");
    const add = page.getByRole("button", { name: "Добавить объявление", exact: true });
    const publish = editor.getByRole("button", { name: "Опубликовать", exact: true });
    const waitForEditor = async name => {
      await editor.getByRole("heading", { name, exact: true }).waitFor();
      if (mobile) {
        await page.waitForFunction(() => new URLSearchParams(location.search).has("formScreen"));
        assert.equal(await editor.locator("xpath=ancestor::main[@data-mobile-form-page]").count(), 1);
        assert.equal(await page.locator("[data-form-page-background]").getAttribute("inert"), "");
      } else {
        assert.equal(await editor.getAttribute("data-swipe-axis"), "x");
        assert.equal(await editor.getAttribute("data-slot"), "drawer-popup");
        assert(!new URL(page.url()).searchParams.has("formScreen"));
      }
    };
    const waitForClose = async () => {
      await editor.waitFor({ state: "hidden" });
      await page.waitForFunction(() => !new URLSearchParams(location.search).has("formScreen"));
    };
    assert.equal(await page.getByLabel("Заголовок объявления").count(), 0);
    await page.getByRole("button", { name: /Редактировать: Открыта запись/ }).click();
    await waitForEditor("Редактировать объявление");
    assert.equal(await titleInput.inputValue(), "Открыта запись на ноябрь");
    await titleInput.fill("Черновик для отмены");
    await editor.getByRole("button", { name: mobile ? "Назад" : "Закрыть форму объявления", exact: true }).click();
    await waitForClose();
    await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label")?.startsWith("Редактировать:"));
    assert.deepEqual(await page.evaluate(() => window.publicationTransport.calls), []);
    await page.getByRole("button", { name: /Редактировать: Открыта запись/ }).click();
    await waitForEditor("Редактировать объявление");
    await titleInput.fill("Обновлённое объявление");
    await bodyInput.fill("Новое время");
    await editor.getByRole("button", { name: "Сохранить", exact: true }).click();
    await waitForClose();
    await page.getByRole("heading", { name: "Обновлённое объявление", exact: true }).waitFor();
    await page.getByRole("button", { name: /Удалить объявление: Обновлённое объявление/ }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Удалить", exact: true }).click();
    await page.getByText("Здесь появятся ваши опубликованные объявления.").waitFor();
    await add.click();
    await waitForEditor("Добавить объявление");
    assert.equal(await publish.isDisabled(), true);
    await titleInput.fill("Черновик для отмены");
    if (mobile) await page.goBack();
    else await page.keyboard.press("Escape");
    await waitForClose();
    await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Добавить объявление");
    assert.equal(await page.evaluate(() => window.publicationTransport.calls.length), 2);

    await add.click();
    await waitForEditor("Добавить объявление");
    assert.equal(await titleInput.inputValue(), "");
    await titleInput.fill("Новая публикация");
    await bodyInput.fill("Даты встреч");
    const actions = await publish.evaluate(node => {
      const footer = node.closest("[data-control-bar]");
      const bounds = node.getBoundingClientRect();
      const style = getComputedStyle(node);
      const background = getComputedStyle(footer).backgroundColor;
      return { owned: node.form?.contains(footer), height: bounds.height, radius: style.borderTopLeftRadius,
        fits: bounds.left >= 0 && bounds.right <= innerWidth && bounds.bottom <= innerHeight,
        native: footer.hasAttribute("data-native-form-actions"), background };
    });
    assert.deepEqual(actions, { owned: true, height: 48, radius: "24px", fits: true, native: mobile, background: "rgba(0, 0, 0, 0)" });
    if (width === 390 && height === 400) {
      await page.evaluate(() => {
        Object.defineProperties(visualViewport, { height: { configurable: true, value: 260 }, offsetTop: { configurable: true, value: 50 } });
        visualViewport.dispatchEvent(new Event("resize"));
      });
      await page.waitForFunction(() => document.documentElement.hasAttribute("data-overlay-keyboard"));
      const back = await editor.getByRole("button", { name: "Назад", exact: true }).boundingBox();
      const submit = await publish.boundingBox();
      assert.equal(back.y, submit.y);
      assert(submit.y >= 50 && submit.y + submit.height <= 310);
      await page.evaluate(() => {
        delete visualViewport.height;
        delete visualViewport.offsetTop;
        visualViewport.dispatchEvent(new Event("resize"));
      });
    }
    if (width === 390 || width === 1440) await page.screenshot({ path: `/tmp/rollapp-profile-announcement-${width}-${height}.png` });
    await page.evaluate(() => { window.publicationTransport.loseNextAnnouncementResponse = true; });
    await titleInput.press("Enter");
    await editor.getByRole("alert").getByText("Ответ сервера потерян").waitFor();
    assert.equal(await titleInput.inputValue(), "Новая публикация");
    assert.equal(await bodyInput.inputValue(), "Даты встреч");
    await publish.click();
    await waitForClose();
    await page.getByRole("heading", { name: "Новая публикация", exact: true }).waitFor();
    assert.equal(await page.getByRole("heading", { name: "Новая публикация", exact: true }).count(), 1);
    const writes = await page.evaluate(() => window.publicationTransport.calls);
    assert.deepEqual(writes.slice(0, 2), [
      ["PATCH", "/profile/host/announcements/announcement", { title: "Обновлённое объявление", body: "Новое время" }],
      ["DELETE", "/profile/host/announcements/announcement"],
    ]);
    assert.deepEqual(writes[2].slice(0, 2), ["POST", "/profile/host/announcements"]);
    assert.equal(writes[2][2].body, "Даты встреч");
    assert.match(writes[2][2].id, /^[0-9a-f-]{36}$/);
    assert.deepEqual(writes[3], writes[2]);
    assert.equal(writes.length, 4);

    await open("announcements", "visitor");
    assert.equal(await page.getByRole("button", { name: /Добавить объявление|Удалить объявление|Редактировать:/ }).count(), 0);
    await geometry();
    await open("announcements", "empty");
    await page.locator("[data-empty-state]").getByRole("heading", { name: "Объявлений пока нет" }).waitFor();
    await assertEmptyState();
    await open("calendar", "empty");
    await page.getByText("Сейчас нет доступных слотов.").waitFor();
    await assertEmptyState();
    await open("calendar", "error");
    await page.getByRole("alert").getByText("Раздел пока недоступен").waitFor();
    assert.equal(await page.locator("[data-empty-state]").count(), 0);
    await open("calendar", "loading");
    await page.getByRole("status").getByText("Загрузка…").waitFor();
    assert.equal(await page.locator("[data-empty-state]").count(), 0);
    await page.goto(`${origin}/__profile-publications?routing=booking&section=calendar&mode=guest`);
    await page.getByRole("heading", { name: "Данные участника" }).waitFor();
    assert.match(await page.getByRole("link", { name: "Войти для записи" }).getAttribute("href"), /zone%3DUTC$/);
    assert.equal(await page.getByRole("group", { name: "Действия со списком желаний" }).count(), 0);
    assert.deepEqual(await page.evaluate(() => window.publicationTransport.calls), []);
    for (const routing of ["wishlist", "public"]) {
      await page.goto(`${origin}/__profile-publications?routing=${routing}`, { waitUntil: "domcontentloaded", timeout: 60_000 });
      const actions = page.getByRole("group", { name: "Действия со списком желаний" });
      const rail = routing === "wishlist" ? page.getByRole("navigation", { name: "Разделы Вишлиста" }) : actions;
      const calendarLink = rail.getByRole("link", { name: "Календарь", exact: true });
      const boardLink = rail.getByRole("link", { name: "Доска объявлений", exact: true });
      const publicationBack = page.getByRole("link", { name: "К Вишлисту", exact: true });
      const profileHeading = page.getByRole("heading", { name: "Участник", exact: true });
      const space = page.getByRole("combobox", { name: "Раздел сервиса Вишлист" });
      const listNavigation = page.locator("[data-wishlist-list-navigation]");
      const list = page.getByRole("button", { name: /^Подборка/ });
      const wish = page.getByRole("button", { name: "Открыть желание «Фильм для вечера»" });
      if (routing === "wishlist") await list.click();
      await wish.waitFor();
      assert.equal(await list.getAttribute("aria-pressed"), "true");
      await wish.click();
      const wishActions = page.locator("[data-slot=wish-actions]");
      await wishActions.waitFor();
      assert.equal(await page.getByRole("dialog", { name: "Редактирование желания «Фильм для вечера»", exact: true }).count(), 0);
      await wishActions.getByRole("button", { name: "Опции желания «Фильм для вечера»" }).click();
      await page.getByRole("menuitem", { name: "Редактировать", exact: true }).click();
      const wishEditor = page.getByRole("dialog", { name: "Редактирование желания «Фильм для вечера»", exact: true });
      await wishEditor.waitFor();
      await wishEditor.getByRole("button", { name: "Закрыть", exact: true }).click();
      await wishEditor.waitFor({ state: "hidden" });
      await wish.waitFor();
      const original = await rail.elementHandle();
      const avatar = await profileHeading.elementHandle();

      const assertShell = async (publication = false) => {
        assert(await original.evaluate(node => node.isConnected), `${routing}: action row was replaced`);
        assert.equal(await profileHeading.count(), 1);
        assert(await avatar.evaluate(node => node.isConnected), `${routing}: profile hero was replaced`);
        assert.equal(await page.locator("[data-add-fab]").getByRole("button", { name: "Добавить", exact: true }).count(), publication ? 0 : 1);
        assert.match(await space.innerText(), /Товары/);
        const rows = await rail.evaluate(node => new Set([...node.children].map(child => child.getBoundingClientRect().top)).size);
        assert.equal(rows, 1);
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      };
      const assertPublication = async () => {
        await assertShell(true);
        assert.equal(await listNavigation.count(), 0, `${routing}: publication must not render Wishlist tiles`);
        assert.equal(await wish.count(), 0);
      };
      await calendarLink.click();
      await page.getByRole("heading", { name: "Первая встреча", exact: true }).waitFor();
      const calendarHeading = page.getByRole("heading", { name: "Календарь", exact: true });
      const introCount = routing === "wishlist" ? 0 : 1;
      assert.equal(await calendarHeading.count(), introCount);
      assert.equal(await publicationBack.count(), introCount);
      assert.equal(await calendarLink.getAttribute("aria-current"), "page");
      await page.waitForFunction(() => {
        const row = [...document.querySelectorAll("[data-control-bar]")].find(node => node.querySelector('[aria-label="Календарь"][aria-current="page"]'));
        const active = row?.querySelector('[aria-current="page"]');
        if (!active) return false;
        const inactive = row.querySelector('[aria-label="Доска объявлений"]');
        return getComputedStyle(active).backgroundColor !== getComputedStyle(inactive).backgroundColor;
      });
      await assertPublication();
      if (routing === "wishlist" && ((width === 390 && height === 844) || width === 1440)) {
        await page.screenshot({ path: `/tmp/rollapp-wishlist-calendar-${width}.png`, animations: "disabled" });
      }
      await boardLink.click();
      await page.getByRole("heading", { name: "Открыта запись на ноябрь", exact: true }).waitFor();
      assert.equal(await boardLink.getAttribute("aria-current"), "page");
      assert.equal(await page.getByRole("heading", { name: "Доска объявлений", exact: true }).count(), 0);
      assert.equal(await publicationBack.count(), 0);
      await assertPublication();
      if ((width === 390 && height === 844) || width === 1440) {
        await page.screenshot({ path: `/tmp/rollapp-publication-shell-${routing}-${width}.png`, animations: "disabled" });
      }
      await page.goBack();
      await page.getByRole("heading", { name: "Первая встреча", exact: true }).waitFor();
      await assertPublication();
      await page.goBack();
      await wish.waitFor();
      await assertShell();
      assert.equal(await list.getAttribute("aria-pressed"), "true");
      await page.goForward();
      await page.getByRole("heading", { name: "Первая встреча", exact: true }).waitFor();
      await assertPublication();
      const wishlistLink = routing === "wishlist" ? rail.getByRole("link", { name: "Вишлист", exact: true }) : publicationBack;
      await wishlistLink.click();
      await wish.waitFor();
      await assertShell();
      assert.equal(await listNavigation.count(), 1);
      assert.equal(await list.getAttribute("aria-pressed"), "true");
      if (routing === "wishlist") {
        const destinations = [
          ["Вишлист", "/app/wishes?tab=products", listNavigation],
          ["Открыть ленту", "/app/wishes/catalog?tab=products", page.getByRole("heading", { name: "В разделе «Товары» пока пусто" })],
          ["Открыть каталог брендов", "/app/wishes/catalog?source=brands&tab=products", page.getByRole("heading", { name: "В этом разделе пока нет бизнес-аккаунтов" })],
          ["Открыть магазин", "/app/store?tab=products", page.getByRole("button", { name: /^Купить «.*» за / }).first()],
          ["Открыть предложения", "/app/wishes/offers?tab=products", page.getByText("Предложений пока нет", { exact: true })],
          ["Мои продажи", "/app/wishes/sales?tab=products", page.getByText("Объявлений пока нет", { exact: true })],
          ["Календарь", "/app/wishes?tab=products&publication=calendar", page.getByRole("heading", { name: "Первая встреча" })],
          ["Доска объявлений", "/app/wishes?tab=products&publication=announcements", page.getByRole("heading", { name: "Открыта запись на ноябрь" })],
        ];
        assert.deepEqual(await rail.getByRole("link").evaluateAll(links => links.map(link => link.getAttribute("aria-label"))), destinations.map(([name]) => name));
        for (const [name, path, content] of [...destinations.slice(1), destinations[0]]) {
          const link = rail.getByRole("link", { name, exact: true });
          assert.equal(await link.getAttribute("href"), path);
          await link.click();
          await page.waitForURL(origin + path);
          await content.waitFor();
          if (["Открыть ленту", "Открыть каталог брендов", "Открыть предложения", "Мои продажи"].includes(name)) {
            await assertEmptyState();
            assert.equal(await page.getByRole("heading", { name: /^(Лента|Бренды|Магазин) · Товары$/ }).count(), 0);
            if (name === "Открыть каталог брендов") await screenshot("empty-brands");
          }
          assert(await original.evaluate(node => node.isConnected), `${name}: navigation was replaced`);
          assert(await avatar.evaluate(node => node.isConnected), `${name}: profile was replaced`);
          assert.deepEqual(await rail.locator('[aria-current="page"]').evaluateAll(links => links.map(link => link.getAttribute("aria-label"))), [name]);
          assert(await rail.evaluate(node => node.closest("[data-persistent-profile]")?.contains(node)));
          assert(await link.evaluate(node => {
            const control = node.getBoundingClientRect();
            const row = node.parentElement.getBoundingClientRect();
            return control.left >= row.left - 1 && control.right <= row.right + 1;
          }), `${name}: selected icon is clipped`);
          assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
        }
        const measureRail = () => rail.evaluate(node => {
          const box = node.getBoundingClientRect();
          const style = getComputedStyle(node);
          const links = [...node.querySelectorAll("a")];
          const icons = links.map(link => {
            const glyph = link.querySelector("svg").getBoundingClientRect();
            return [link.offsetWidth, link.offsetHeight, glyph.width, glyph.height, getComputedStyle(link).borderRadius];
          });
          return { left: box.left, right: box.right, first: links[0].getBoundingClientRect().left,
            last: links.at(-1).getBoundingClientRect().right, offset: node.scrollLeft,
            overflows: node.scrollWidth > node.clientWidth, gutter: parseFloat(style.paddingInlineStart),
            position: style.position, overflowX: style.overflowX, icons };
        });
        const assertRail = async (viewportWidth) => {
          await rail.evaluate(node => node.scrollTo({ left: 0, behavior: "instant" }));
          const start = await measureRail();
          assert(Math.abs(start.left) < 1 && Math.abs(start.right - viewportWidth) < 1);
          assert.equal(start.overflowX, "auto");
          assert.equal(start.overflows, viewportWidth < 472);
          if (start.overflows) {
            assert.equal(start.first, start.gutter);
            await rail.evaluate(node => node.scrollTo({ left: node.scrollWidth, behavior: "instant" }));
            const end = await measureRail();
            assert(end.offset > 0);
            assert(Math.abs(end.last - (viewportWidth - end.gutter)) < 1, "Last icon must be fully reachable");
            await rail.evaluate(node => node.scrollTo({ left: 0, behavior: "instant" }));
          } else {
            assert(Math.abs(start.first + start.last - viewportWidth) < 1, "Fitting icons must be centered");
          }
          return start;
        };
        const metrics = await assertRail(width);
        assert.equal(metrics.position, "static");
        for (const icon of metrics.icons) assert.deepEqual(icon, [48, 48, 20, 20, "24px"]);
        const beforeScroll = await rail.evaluate(async node => {
          await document.fonts.ready;
          scrollTo({ top: 0, behavior: "instant" });
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
          const position = { y: scrollY, railTop: node.getBoundingClientRect().top };
          scrollBy({ top: 180, behavior: "instant" });
          return position;
        });
        await page.waitForFunction(before => {
          const node = document.querySelector('.wishlist-section-navigation');
          const movement = scrollY - before.y;
          return movement > 0 && Math.abs(node.getBoundingClientRect().top - (before.railTop - movement)) <= 1;
        }, beforeScroll);
        const scrolled = await rail.evaluate(node => ({
          y: window.scrollY,
          railTop: node.getBoundingClientRect().top,
        }));
        const scrollDelta = scrolled.y - beforeScroll.y;
        assert(scrollDelta > 0);
        assert(Math.abs(scrolled.railTop - (beforeScroll.railTop - scrollDelta)) <= 1);
        await page.evaluate(() => scrollTo({ top: 0, behavior: "instant" }));
        if ((width === 390 && height === 844) || width === 1440) {
          await page.screenshot({ path: `/tmp/rollapp-wishlist-sections-${width}.png`, animations: "disabled" });
        }
        if (width === 390 && height === 844) {
          const session = await page.context().newCDPSession(page);
          const box = await rail.boundingBox();
          const touch = (type, x) => session.send("Input.dispatchTouchEvent", {
            type, touchPoints: x === undefined ? [] : [{ x, y: box.y + box.height / 2 }],
          });
          await touch("touchStart", 330);
          for (const x of [300, 260, 210, 150, 90]) await touch("touchMove", x);
          await touch("touchEnd");
          await page.waitForFunction(() => document.querySelector(".wishlist-section-navigation").scrollLeft > 0);
          await session.detach();
          for (const boundary of [471, 472]) {
            await page.setViewportSize({ width: boundary, height });
            assert.equal(await rail.getByRole("link").evaluateAll(links => new Set(links.map(link => link.getBoundingClientRect().top)).size), 1);
            await assertRail(boundary);
          }
          await page.setViewportSize({ width, height });
        }
        await page.goBack();
        await page.getByRole("heading", { name: "Открыта запись на ноябрь" }).waitFor();
        assert.equal(await boardLink.getAttribute("aria-current"), "page");
        assert(await original.evaluate(node => node.isConnected));
        const bounds = [];
        for (const tabView of ["brands", "sales", "announcements"]) {
          await page.goto(`${origin}/__profile-publications?routing=wishlist&mode=empty&tabView=${tabView}`);
          const empty = page.locator("[data-empty-state]:visible");
          await empty.waitFor();
          const box = await empty.boundingBox();
          assert(box?.width > 0, tabView);
          bounds.push([Math.round(box.x), Math.round(box.width)]);
        }
        assert.deepEqual(bounds, [bounds[0], bounds[0], bounds[0]], "Границы коллекций Вишлиста");
      }
      // Маркетплейс-разделы (магазин, продажи, объявления) показываем только в «Товарах».
      await page.goto(`${origin}/__profile-publications?routing=${routing}&space=media`, { waitUntil: "domcontentloaded", timeout: 60_000 });
      if (routing === "wishlist") {
        const mediaRail = page.getByRole("navigation", { name: "Разделы Вишлиста" });
        await mediaRail.getByRole("link", { name: "Вишлист", exact: true }).waitFor();
        assert.deepEqual(await mediaRail.getByRole("link").evaluateAll(links => links.map(link => link.getAttribute("aria-label"))),
          ["Вишлист", "Открыть ленту", "Открыть каталог брендов", "Открыть предложения", "Календарь"],
          "Магазин, продажи и доска объявлений скрыты вне «Товаров»");
      } else {
        const mediaActions = page.getByRole("group", { name: "Действия со списком желаний" });
        await mediaActions.getByRole("link", { name: "Календарь", exact: true }).waitFor();
        assert.equal(await mediaActions.getByRole("link", { name: "Доска объявлений", exact: true }).count(), 0,
          "Доска объявлений скрыта вне «Товаров»");
      }
      assert.deepEqual(await page.evaluate(() => window.publicationTransport.calls), []);
    }
    assert.deepEqual(errors, []);
    console.log(`PASS ${width}×${height} · booking, confirmation, conflict, batch retry, preview, announcements, responsive geometry`);
    await page.close();
  }
} finally { await browser.close(); await server.close(); }
