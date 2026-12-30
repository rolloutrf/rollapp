import { IDENTITY_QUESTION_TITLES } from "../shared/modules/identity/identity-questions.js";
import { spherePageUrl } from "../shared/modules/shell/sphere-page-urls.js";
import assert from "node:assert/strict";
import { stat } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright-core";
import { internalPageUrl, localizedPageUrl } from "../shared/modules/shell/page-urls.js";
import { PLATFORM_HOST, SPHERE_APPLICATIONS } from "../shared/modules/shell/applications.js";
import { businessMarketplacePath } from "../shared/modules/catalog-marketplace/business-marketplace.js";
import { sphereBusinessCatalogPath } from "../shared/modules/catalog-marketplace/business-accounts.js";
import { IDENTITY_MENU_TABS } from "../shared/modules/shell/sphere-tabs.js";
import { browserLaunchOptions } from "./browser-runtime.mjs";

const dist = path.resolve(import.meta.dirname, "../dist");
const hostApplications = new Map(Object.entries(SPHERE_APPLICATIONS).map(([id, def]) => [def.host, id]));
const routes = {
  identity: { tab: "values", display: "/ценности", api: "/api/identity/content/values" },
  health: { tab: "sleep", display: "/сон", api: "/api/health/trackers/sleep" },
  career: { tab: "about", display: "/", api: "/api/career/content/about" },
  education: { tab: "courses", display: "/", api: "/api/education/courses" },
  wishlist: { tab: "products", display: "/", api: "/api/dashboard" },
};
const account = { id: "sphere-smoke", name: "Проверка сфер", username: "sphere-smoke", canDiscoverSpheres: true, accountType: "personal" };
const browser = await chromium.launch(browserLaunchOptions());

async function assertCollectionWidth(page, content) {
  await content.waitFor();
  const sizes = await content.evaluate((element) => {
    const page = document.querySelector(".app-main > .app-page");
    const main = page.parentElement;
    const inset = parseFloat(getComputedStyle(page).paddingInlineStart);
    const mainStyle = getComputedStyle(main);
    const available = main.clientWidth - parseFloat(mainStyle.paddingInlineStart) - parseFloat(mainStyle.paddingInlineEnd) - 2 * inset;
    const bounds = element.getBoundingClientRect();
    return { width: bounds.width, expected: Math.min(1024, available), center: bounds.left + bounds.width / 2, screenCenter: document.documentElement.clientWidth / 2 };
  });
  assert(Math.abs(sizes.width - sizes.expected) <= 1, `${page.url()} width: ${JSON.stringify(sizes)}`);
  assert(Math.abs(sizes.center - sizes.screenCenter) <= 1, `${page.url()} center: ${JSON.stringify(sizes)}`);
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), page.url());
}

try {
  const viewports = [320, 390, 768, 820, 1024, 1440, 1920].map(width => ({ width, height: 844 }));
  viewports.push({ width: 390, height: 400 });
  for (const viewport of viewports) {
    const page = await browser.newPage({ viewport });
    const errors = [];
    const requests = [];
    let authenticated = true;
    const identityContent = {
      "four-questions": { questions: IDENTITY_QUESTION_TITLES.map(title => ({ title, paragraphs: [] })) },
      values: { selected: ["accuracy"], custom: [] },
      character: ["Собственная черта"],
      "life-strategy": "Цели на год",
      mission: "Моё призвание",
      "ideal-state": "Желаемый образ жизни",
      "personal-development-plan": "Освоить новый навык",
      theses: "> Хороший вопрос помогает увидеть больше одного решения.\n\nНовую идею проще проверить на маленьком примере.",
      principles: "> Держать слово.\n\nЕсли планы меняются, **предупреждать заранее**.",
    };
    let collectionState = null;
    let pendingLabResults;
    const legacyProvider = { id: "legacy-provider", username: "legacy-provider", name: "Ранее подключённый коуч" };
    let identityGrants = ["theses", "four-questions"].map(grantSection => ({ ...legacyProvider, grantSection }));
    const revokedGrants = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.route("**/*", async route => {
      const target = new URL(route.request().url());
      const application = hostApplications.get(target.hostname);
      if (!application && target.hostname !== PLATFORM_HOST) return route.abort();
      const { pathname } = target;
      if (pathname.startsWith("/api/")) {
        requests.push([target.hostname, pathname]);
        if (pathname === "/api/me") return route.fulfill({ json: { user: authenticated ? account : null } });
        if (pathname === "/api/auth/sphere-session") {
          assert.equal(target.hostname, PLATFORM_HOST);
          assert.equal(authenticated, false);
          const next = target.searchParams.get("next");
          const destination = JSON.stringify(localizedPageUrl(`/login?next=${encodeURIComponent(next)}`));
          return route.fulfill({ contentType: "text/html", body: `<script>location.replace(${destination})</script>` });
        }
        if (pathname === "/api/auth/yandex/config") return route.fulfill({ json: { enabled: true, legacySignInEnabled: false } });
        if (pathname === "/api/sphere-shares/context") {
          if (target.searchParams.get("owner") === "guest-source") {
            return route.fulfill({ json: { owner: { id: "other", username: "guest-source" }, isOwner: false, people: [] } });
          }
          const people = target.searchParams.get("sphere") === "identity"
            ? identityGrants.filter(grant => grant.grantSection === target.searchParams.get("section"))
            : [];
          return route.fulfill({ json: { owner: account, isOwner: true, people } });
        }
        if (pathname.startsWith("/api/identity/content/")) {
          const key = pathname.split("/").at(-1);
          if (Object.hasOwn(identityContent, key)) {
            assert.equal(route.request().method(), "GET");
            return route.fulfill({ json: { content: identityContent[key] } });
          }
        }
        if (pathname === "/api/planning/spaces") return route.fulfill({ json: { spaces: [] } });
        if (pathname === "/api/dashboard") return route.fulfill({ json: { wishes: [], lists: [], groups: [] } });
        if (pathname === "/api/wishes/backfill-previews") return route.fulfill({ json: { updated: 0 } });
        if (collectionState) {
          if (pathname === "/api/business-catalog/identity") {
            return route.fulfill({ json: {
              accounts: [{ username: "identity-coach", name: "Коуч Rollapp", offerConsent: false }],
              grants: identityGrants,
            } });
          }
          if (pathname === "/api/sphere-shares" && route.request().method() === "POST") {
            const body = route.request().postDataJSON();
            revokedGrants.push(body);
            identityGrants = identityGrants.filter(grant => grant.id !== body.viewerId || grant.grantSection !== body.section);
            return route.fulfill({ json: { granted: false } });
          }
          if (pathname.startsWith("/api/business-catalog/") || pathname === "/api/wishlist-business/media/accounts") {
            return route.fulfill({ json: { accounts: [] } });
          }
          if (pathname === "/api/personal-offers") return route.fulfill({ json: { offers: [] } });
          if (pathname === "/api/catalog" || /^\/api\/wishlist-business\/media\/(offers|sales|store)$/.test(pathname)) {
            return route.fulfill({ json: { items: [], total: 0 } });
          }
          if (pathname === "/api/profile/sphere-smoke/announcements") {
            return route.fulfill({ json: { profile: account, isOwner: true, announcements: [] } });
          }
          if (pathname === "/api/health/lab-results" && collectionState === "empty") {
            await pendingLabResults;
            return route.fulfill({ json: { reports: [] } });
          }
          if (/^\/api\/business-marketplace\/\w+\/store$/.test(pathname) && collectionState !== "error") {
            const items = collectionState === "filled" ? [{
              id: "test-item", itemType: "service", title: "Предложение магазина", priceRolls: 100,
              business: { id: "provider", name: "Бизнес", username: "provider" },
            }] : [];
            return route.fulfill({ json: { items } });
          }
        }
        return route.fulfill({ status: 503, json: { error: "Проверка ошибки загрузки" } });
      }
      const asset = path.join(dist, pathname);
      if (asset.startsWith(`${dist}/`) && await stat(asset).then(file => file.isFile(), () => false)) {
        return route.fulfill({ path: asset });
      }
      if (!route.request().isNavigationRequest()) return route.abort();
      return route.fulfill({ path: path.join(dist, `${application || "index"}.html`) });
    });
    try {
      const identityOrigin = `https://${SPHERE_APPLICATIONS.identity.host}`;
      const lists = page.locator(".sphere-tabs__content [data-list-tile]");
      const checklist = page.locator(".identity-checklist");
      const ready = async name => {
        await checklist.getByRole("checkbox", { name, exact: true, checked: true }).waitFor();
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
        assert(await checklist.locator("li").evaluateAll(rows => rows.every(row => row.scrollWidth <= row.clientWidth + 1)));
      };
      await page.goto(identityOrigin + "/ценности");
      await ready("Точность");
      assert.equal(await lists.count(), 3);
      assert.equal(await lists.nth(1).getAttribute("aria-pressed"), "true");
      const menu = page.getByRole("combobox", { name: "Раздел сервиса Идентичность" });
      assert.equal(await menu.innerText(), "Личность");
      await menu.click();
      await page.getByRole("option", { name: "Личность", exact: true }).waitFor();
      assert.equal(await page.getByRole("option", { name: /^(4 вопроса|Ценности|Характер)$/ }).count(), 0);
      await page.keyboard.press("Escape");
      await menu.and(page.locator(":focus")).waitFor();
      await page.getByRole("listbox").waitFor({ state: "hidden" });
      for (const tile of await lists.all()) {
        const box = await tile.boundingBox();
        assert.deepEqual([box.width, box.height], [130, 100]);
      }
      await lists.last().press("Space");
      await ready("Собственная черта");
      assert.equal(decodeURI(new URL(page.url()).pathname), "/характер");
      assert.equal(await menu.innerText(), "Личность");
      assert.equal(await lists.last().getAttribute("aria-pressed"), "true");
      assert(await lists.last().evaluate(node => document.activeElement === node));
      await page.reload();
      await ready("Собственная черта");
      for (const dark of [true, false]) {
        await page.evaluate(value => document.documentElement.classList.toggle("dark", value), dark);
        await lists.first().press("Enter");
        await page.locator(".four-questions").getByText("Каков этот мир?", { exact: true }).waitFor();
        assert.equal(new URL(page.url()).pathname, "/");
        assert.equal(await menu.innerText(), "Личность");
        assert(await lists.first().evaluate(node => document.activeElement === node));
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
        await lists.nth(1).click();
        await ready("Точность");
        assert.equal(decodeURI(new URL(page.url()).pathname), "/ценности");
      }
      const start = requests.length;
      await page.goto(identityOrigin + spherePageUrl("/app/spheres/identity?tab=character&owner=guest-source", "identity"));
      await ready("Собственная черта");
      assert.equal(await lists.count(), 0);
      assert.equal(await checklist.getByRole("checkbox", { disabled: false }).count(), 0);
      assert(!requests.slice(start).some(([, url]) => ["/api/identity/content/values", "/api/identity/content/four-questions"].includes(url)));

      const statement = name => page.getByRole("textbox", { name, exact: true });
      for (const { group, first, second, oldLabels } of [
        {
          group: "Стратегия и миссия",
          first: { id: "life-strategy", path: "/жизненная-стратегия", label: "Жизненная стратегия" },
          second: { id: "mission", path: "/миссия", label: "Миссия" },
          oldLabels: /^(Жизненная стратегия|Миссия)$/,
        },
        {
          group: "Развитие",
          first: { id: "ideal-state", path: "/идеальное-состояние", label: "Идеальное состояние" },
          second: { id: "personal-development-plan", path: "/личный-план-развития", label: "Персональный План Развития" },
          oldLabels: /^(Идеальное состояние|Персональный план развития)$/i,
        },
      ]) {
        for (const dark of [true, false]) {
          await page.goto(identityOrigin + first.path);
          await statement(first.label).getByText(identityContent[first.id]).waitFor();
          await page.evaluate(value => document.documentElement.classList.toggle("dark", value), dark);
          assert.equal(await menu.innerText(), group);
          await menu.click();
          await page.getByRole("option", { name: group, exact: true }).waitFor();
          assert.equal(await page.getByRole("option", { name: oldLabels }).count(), 0);
          await page.keyboard.press("Escape");
          await menu.and(page.locator(":focus")).waitFor();
          assert.equal(await lists.count(), 2);
          for (const tile of await lists.all()) {
            const box = await tile.boundingBox();
            assert.deepEqual([box.width, box.height], [130, 100]);
          }
          await lists.last().press("Space");
          await statement(second.label).getByText(identityContent[second.id]).waitFor();
          assert.equal(decodeURI(new URL(page.url()).pathname), second.path);
          assert.equal(await menu.innerText(), group);
          assert(await lists.last().evaluate(node => document.activeElement === node));
          assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
          await lists.first().press("Enter");
          await statement(first.label).getByText(identityContent[first.id]).waitFor();
        }
        const guestStart = requests.length;
        await page.goto(identityOrigin + spherePageUrl(`/app/spheres/identity?tab=${second.id}&owner=guest-source`, "identity"));
        await page.getByText(identityContent[second.id], { exact: true }).waitFor();
        assert.equal(await lists.count(), 0);
        assert(!requests.slice(guestStart).some(([, url]) => url === `/api/identity/content/${first.id}`));
      }

      await page.goto(identityOrigin + "/тезисы");
      await statement("Тезисы").getByText("Новую идею", { exact: false }).waitFor();
      assert.equal(await menu.innerText(), "Тезисы и принципы");
      assert.equal(await lists.count(), 2);
      await lists.last().press("Space");
      const principles = statement("Принципы");
      await principles.locator("strong").waitFor();
      assert.equal(decodeURI(new URL(page.url()).pathname), "/принципы");
      assert.equal(await menu.innerText(), "Тезисы и принципы");
      assert.equal(await lists.last().getAttribute("aria-pressed"), "true");
      assert.deepEqual(await principles.locator(":scope > :is(p, blockquote)").evaluateAll(rows =>
        rows.map(row => getComputedStyle(row).display)), ["list-item", "list-item"]);
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      await page.reload();
      await principles.locator("strong").waitFor();
      assert.equal(await lists.last().getAttribute("aria-pressed"), "true");
      const sharedStart = requests.length;
      await page.goto(identityOrigin + spherePageUrl("/app/spheres/identity?tab=principles&owner=guest-source", "identity"));
      await principles.locator("strong").waitFor();
      assert.equal(await lists.count(), 0);
      assert.equal(await principles.getAttribute("contenteditable"), "false");
      assert(!requests.slice(sharedStart).some(([, url]) => url === "/api/identity/content/theses"));

      for (const [id, { host, home }] of Object.entries(SPHERE_APPLICATIONS)) {
        const { tab, display, api } = routes[id];
        const query = `?tab=${tab}&owner=${account.username}#focus`;
        const roleRequest = page.waitForRequest(request => {
          const url = new URL(request.url());
          if (url.hostname !== host || url.pathname !== api) return false;
          if (id !== "wishlist") assert.equal(url.searchParams.get("owner"), account.username);
          return true;
        });
        await page.goto(`https://${host}${home}${query}`);
        const localized = spherePageUrl(home + query, id);
        await page.waitForURL(`https://${host}${localized}`);
        const current = new URL(page.url());
        assert.equal(decodeURI(current.pathname), display);
        assert.equal(current.searchParams.has("раздел"), false);
        assert.equal(current.searchParams.get("владелец"), account.username);
        assert.equal(current.hash, "#focus");
        await roleRequest;
        assert.equal(await page.locator('meta[name="rollapp-application"]').getAttribute("content"), id);
        const controls = page.getByRole("button", { name: "Открыть переключатель сфер", exact: true });
        await controls.waitFor();
        assert.equal(await controls.count(), 1);
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      }

      const feed = page.getByRole("link", { name: "Открыть ленту", exact: true });
      assert.equal(decodeURI(await feed.getAttribute("href")), "/каталог");
      await feed.click();
      await page.waitForURL(url => decodeURI(url.pathname) === "/каталог" && !url.search);
      const brands = page.getByRole("link", { name: "Открыть каталог брендов", exact: true });
      assert.equal(decodeURI(await brands.getAttribute("href")), "/каталог-брендов");
      await brands.click();
      await page.waitForURL(url => decodeURI(url.pathname) === "/каталог-брендов" && !url.search);
      await page.reload();
      await brands.waitFor();
      assert.equal(await brands.getAttribute("aria-current"), "page");
      await page.goBack();
      await page.waitForURL(url => decodeURI(url.pathname) === "/каталог");
      await page.goBack();
      await page.waitForURL(url => url.pathname === "/");

      await page.getByRole("button", { name: "Открыть переключатель сфер", exact: true }).click();
      const link = page.getByRole("link", { name: "Здоровье", exact: true });
      const { host, home } = SPHERE_APPLICATIONS.health;
      assert.equal(await link.getAttribute("href"), `https://${host}${spherePageUrl(home, "health")}`);
      await link.click();
      await page.waitForURL(`https://${host}${spherePageUrl(home, "health")}`);
      await page.goBack();
      await page.waitForURL((url) => url.hostname === SPHERE_APPLICATIONS.wishlist.host);
      await page.goto(`https://${PLATFORM_HOST}/app/spheres/health?tab=sleep#focus`);
      await page.waitForURL(`https://${host}${spherePageUrl(`${home}?tab=sleep#focus`, "health")}`);
      const sleepTab = page.getByRole("combobox", { name: "Раздел сервиса Здоровье" });
      await sleepTab.waitFor();
      assert.match(await sleepTab.innerText(), /Сон/);
      await page.reload();
      await sleepTab.waitFor();
      assert.match(await sleepTab.innerText(), /Сон/);

      async function openCollection(id, path, selector = "[data-empty-state]") {
        await page.goto(`https://${SPHERE_APPLICATIONS[id].host}${spherePageUrl(path, id)}`);
        await assertCollectionWidth(page, page.locator(selector));
      }
      collectionState = "empty";
      const talentCoach = page.getByRole("link", { name: "Открыть сайт TalentCoach", exact: true });
      const thesesCatalog = sphereBusinessCatalogPath("identity", "theses");
      const brandGrid = 'ul[aria-label="Каталог брендов"]';
      const careerLab = page.getByRole("link", { name: "Открыть сайт Лаборатория карьеры", exact: true });
      const healthSites = [
        { title: "DOC.FOR.DERM", href: "https://docforderm.ru/", summary: "Клиника косметологии" },
        { title: "ЛЯГ", href: "https://lyag.ru/", summary: "Мастерские массажа" },
      ].map(site => ({
        ...site,
        link: page.getByRole("link", { name: `Открыть сайт ${site.title}`, exact: true }),
      }));
      await openCollection("identity", thesesCatalog, brandGrid);
      assert.equal(await careerLab.count(), 0);
      for (const { link } of healthSites) assert.equal(await link.count(), 0);
      assert.equal(await talentCoach.getAttribute("href"), "https://talentcoach.ru/uslugi-dlya-chastnyh-lic/");
      assert.match(await talentCoach.innerText(), /Алексей Баранов.*CliftonStrengths/);
      assert.equal(await page.locator(".business-catalog-card").filter({ has: talentCoach }).getByRole("button").count(), 0);
      assert.equal(await page.locator("[data-empty-state]").count(), 0);
      const identityCatalogLinks = page.locator(brandGrid).getByRole("link");
      const expectedLinks = ["/identity-coach", "/legacy-provider", "https://talentcoach.ru/uslugi-dlya-chastnyh-lic/"];
      const readCount = () => requests.filter(([, api]) => api === "/api/business-catalog/identity").length;
      const catalogReads = readCount();
      for (const { id: tab, label } of IDENTITY_MENU_TABS.filter(({ id }) => id !== "theses")) {
        const select = page.getByRole("combobox", { name: "Раздел сервиса Идентичность" });
        await select.click();
        await page.getByRole("option", { name: label, exact: true }).click();
        const expectedUrl = spherePageUrl(sphereBusinessCatalogPath("identity", tab), "identity");
        await page.waitForURL(url => decodeURI(url.pathname + url.search) === decodeURI(expectedUrl));
        await talentCoach.waitFor();
        assert.deepEqual(await identityCatalogLinks.evaluateAll(links => links.map(link => link.getAttribute("href"))), expectedLinks);
        assert.equal(readCount(), catalogReads, `${tab}: changing the tab must reuse the same catalog`);
      }
      const legacyMenu = page.getByRole("button", { name: "Ранее выданные права бренда «Ранее подключённый коуч»", exact: true });
      await legacyMenu.click();
      const revoke = page.getByRole("menuitem", { name: "Закрыть доступ к «Тезисы»", exact: true });
      const revoked = page.waitForResponse(response => new URL(response.url()).pathname === "/api/sphere-shares" && response.ok());
      await revoke.click();
      await revoked;
      assert.deepEqual(revokedGrants, [{ viewerId: "legacy-provider", sphere: "identity", section: "theses", granted: false }]);
      await revoke.waitFor({ state: "hidden" });
      await legacyMenu.click();
      await page.getByRole("menuitem", { name: "Закрыть доступ к «4 вопроса»", exact: true }).waitFor();
      assert.equal(await revoke.count(), 0);
      await page.keyboard.press("Escape");
      await openCollection("career", sphereBusinessCatalogPath("career", "about"), brandGrid);
      assert.equal(await careerLab.getAttribute("href"), "https://careerlaboratory.ru/consult-by-all?utm_source=fromconsultalenaold");
      assert.equal(await talentCoach.count(), 0);
      for (const { link } of healthSites) assert.equal(await link.count(), 0);
      await openCollection("health", sphereBusinessCatalogPath("health", "sleep"), brandGrid);
      for (const { link, href } of healthSites) assert.equal(await link.getAttribute("href"), href);
      for (const [id, tab] of [["identity", "mission"], ["health", "lab-results"], ["career", "contacts"], ["education", "courses"]]) {
        const catalog = sphereBusinessCatalogPath(id, tab);
        if (id !== "identity") {
          await openCollection(id, catalog, id === "education" ? undefined : brandGrid);
          assert.equal(await talentCoach.count(), 0);
          assert.equal(await careerLab.count(), id === "career" ? 1 : 0);
          for (const { link, href, summary } of healthSites) {
            assert.equal(await link.count(), id === "health" ? 1 : 0);
            if (id === "health") {
              assert.equal(await link.getAttribute("href"), href);
              assert((await link.innerText()).includes(summary));
              assert.equal(await page.locator(".business-catalog-card").filter({ has: link }).getByRole("button").count(), 0);
            }
          }
          if (id === "health") assert.equal(await page.locator("[data-empty-state]").count(), 0);
        }
        await openCollection(id, `${catalog}&view=offers`);
        const store = businessMarketplacePath(id);
        if (store) await openCollection(id, `${store}?tab=${tab}`);
      }
      for (const path of [
        "/app/wishes/catalog?tab=media", "/app/wishes/catalog?source=brands&tab=media", "/app/store?tab=media",
        "/app/wishes/offers?tab=media", "/app/wishes/sales?tab=media", "/app/wishes?publication=announcements&tab=media",
        "/app/wishes/listings?tab=media",
      ]) await openCollection("wishlist", path);

      const labs = `${home}?tab=lab-results`;
      const labsResponse = Promise.withResolvers();
      pendingLabResults = labsResponse.promise;
      try {
        await openCollection("health", labs, ".app-page [data-slot='card']");
      } finally {
        labsResponse.resolve();
        pendingLabResults = undefined;
      }
      await openCollection("health", labs);
      collectionState = "error";
      await openCollection("health", labs, ".app-page [role='alert']");
      collectionState = null;

      authenticated = false;
      await page.goto(`https://${PLATFORM_HOST}${home}?tab=sleep#focus`);
      await page.waitForURL(url => url.hostname === PLATFORM_HOST && decodeURI(url.pathname) === "/вход");
      assert.equal(internalPageUrl(new URL(page.url()).searchParams.get("далее")), `${home}?tab=sleep#focus`);
      await page.getByRole("link", { name: /Яндекс ID/ }).waitFor();
      assert(requests.some(([host, api]) => host === PLATFORM_HOST && api === "/api/auth/sphere-session"));
      assert.deepEqual(errors, []);
      console.log(`PASS ${viewport.width}×${viewport.height}: sphere routes, collection widths, external catalog link, owner scope, Back, reload, auth handoff`);
    } catch (error) {
      console.error(page.url(), requests, errors);
      throw error;
    } finally {
      await page.close();
    }
  }
} finally {
  await browser.close();
}
