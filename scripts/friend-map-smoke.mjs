import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { chromium } from "playwright-core";
import { createServer } from "vite";
import { browserLaunchOptions } from "./browser-runtime.mjs";
import { listenSmokeServer, smokeOrigin, smokePort } from "./smoke-server.mjs";
import { MAX_FRIEND_LOCATION_ACCURACY_METERS } from "../shared/modules/map/friend-location.js";

const server = await createServer({
  cacheDir: "node_modules/.vite-friend-map-smoke",
  server: { host: "127.0.0.1", port: smokePort(), strictPort: true, hmr: false, watch: null },
  plugins: [{
    name: "friend-map-fixture",
    configureServer(vite) {
      vite.middlewares.use(async (request, response, next) => {
        if (request.url !== "/friend-map-smoke/map") return next();
        response.setHeader("Content-Type", "text/html");
        response.end(await vite.transformIndexHtml(request.url,
          '<!doctype html><html lang="ru" class="dark"><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/scripts/fixtures/friend-map.jsx"></script></body></html>'));
      });
    },
  }],
});

await listenSmokeServer(server);
const origin = smokeOrigin(server);
const browser = await chromium.launch(browserLaunchOptions());
const yandexRuntime = `
  window.__friendMapMock = { locations: [], markers: [] };
  class YMap {
    constructor(container, options) {
      this.container = container;
      this.center = options.location.center;
      this.zoom = options.location.zoom;
      window.__friendMapMock.options = options;
    }
    addChild(entity) {
      if (entity.element) {
        // The real YMap projects entities into the viewport; pin mock markers to the
        // container center so pointer-target probes hit the iframe, not the parent page.
        entity.element.style.position = "absolute";
        entity.element.style.insetInlineStart = "50%";
        entity.element.style.insetBlockStart = "50%";
        this.container.append(entity.element);
        window.__friendMapMock.markers.push(entity);
      }
      return entity;
    }
    removeChild(entity) { entity.element?.remove(); }
    setLocation(location) {
      this.center = location.center ?? this.center;
      this.zoom = location.zoom ?? this.zoom;
      window.__friendMapMock.locations.push(location);
    }
    destroy() { this.container.replaceChildren(); }
  }
  class YMapMarker { constructor(properties, element) { this.properties = properties; this.element = element; } }
  class YMapDefaultSchemeLayer {}
  class YMapDefaultFeaturesLayer {}
  window.ymaps3 = { ready: Promise.resolve(), YMap, YMapMarker, YMapDefaultSchemeLayer, YMapDefaultFeaturesLayer };
`;
const mapPayload = {
  configured: true,
  mapsApiKey: "referer-restricted-browser-key",
  notificationsConfigured: true,
  preferences: { shareLocation: true, nearbyNotifications: true },
  selfLocation: { coordinates: [30.31, 59.94], accuracyMeters: 12, observedAt: "2026-11-26T12:00:00Z", expiresAt: "2026-11-26T12:10:00Z" },
  friends: [{ id: "friend", username: "anna", name: "Анна", avatarUrl: "", coordinates: [30.32, 59.945], accuracyMeters: 18, observedAt: "2026-11-26T12:00:00Z", expiresAt: "2026-11-26T12:10:00Z" }],
  favoritePlaces: [{ id: "catalog:place", title: "Аврора", subtitle: "Петроградская набережная, 2", url: "https://yandex.ru/maps/org/avrora/1089479202/", imageUrl: "", coordinates: [30.337, 59.955], source: "catalog" }],
  unmappedFavoriteCount: 1,
  locationTtlMinutes: 10,
};
const emptyMapPayload = {
  ...mapPayload, selfLocation: null, friends: [], favoritePlaces: [], unmappedFavoriteCount: 0,
};

try {
  for (const viewport of [{ width: 390, height: 844 }, { width: 1440, height: 900 }]) {
    const page = await browser.newPage({ viewport });
    const errors = [];
    const patches = [];
    const locations = [];
    let preferences = mapPayload.preferences;
    let mapLoads = 0;
    let resolvePatch;
    const patchReceived = new Promise(resolve => { resolvePatch = resolve; });
    let resolveLocation;
    const locationReceived = new Promise(resolve => { resolveLocation = resolve; });
    let yandexRequest = "";
    page.on("pageerror", error => errors.push(error.message));
    page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
    await page.addInitScript(() => {
      window.locationPermissionChecks = 0;
      Object.defineProperty(navigator, "permissions", { configurable: true, value: {
        async query({ name }) {
          if (name !== "geolocation") return { state: "denied" };
          window.locationPermissionChecks++;
          return { state: sessionStorage.getItem("fixture-location-permission") || "prompt" };
        },
      } });
      Object.defineProperty(navigator, "geolocation", { configurable: true, value: {
        getCurrentPosition(success) {
          if (sessionStorage.getItem("fixture-location-permission") !== "granted") {
            const prompts = Number(sessionStorage.getItem("fixture-location-prompts") || 0);
            sessionStorage.setItem("fixture-location-prompts", String(prompts + 1));
            sessionStorage.setItem("fixture-location-permission", "granted");
          }
          setTimeout(() => success({ coords: { longitude: 30.31, latitude: 59.94, accuracy: 12 } }), 0);
        },
      } });
    });
    await page.route("https://api-maps.yandex.ru/v3/**", route => {
      yandexRequest = route.request().url();
      return route.fulfill({ status: 200, contentType: "application/javascript", body: yandexRuntime });
    });
    await page.route("**/api/friend-map**", async route => {
      const pathname = new URL(route.request().url()).pathname;
      if (pathname === "/api/friend-map/status") return route.fulfill({ json: {
        preferences, notificationsConfigured: true, locationTtlMinutes: 10,
      } });
      if (pathname === "/api/friend-map/location") {
        locations.push(route.request().postDataJSON());
        resolveLocation();
        return route.fulfill({ json: { location: mapPayload.selfLocation, nearby: [] } });
      }
      if (route.request().method() === "GET") {
        mapLoads += 1;
        return route.fulfill({ json: { ...(mapLoads === 1 ? emptyMapPayload : mapPayload), preferences } });
      }
      preferences = route.request().postDataJSON();
      patches.push(preferences);
      resolvePatch();
      return route.fulfill({ json: { preferences } });
    });
    await page.goto(`${origin}/friend-map-smoke/map`);
    await page.getByRole("region", { name: "Карта друзей" }).waitFor();
    await page.waitForFunction(() => window.locationPermissionChecks > 0);
    assert.deepEqual(locations, [], "Opening a service with browser permission set to prompt must not request coordinates");
    const prompts = () => page.evaluate(() => Number(sessionStorage.getItem("fixture-location-prompts") || 0));
    assert.equal(await prompts(), 0);
    await page.getByRole("button", { name: "Определить геопозицию", exact: true }).click();
    const frame = page.frameLocator('iframe[title="Друзья на Яндекс Картах"]');
    await frame.locator(".rollapp-map-marker").first().waitFor();
    await locationReceived;
    assert.equal(await frame.locator(".rollapp-map-marker").count(), 1);
    assert.equal(await frame.locator("body").evaluate(() => window.__friendMapMock.locations
      .some(location => Array.isArray(location.center))), true);
    assert.deepEqual(locations, [{ longitude: 30.31, latitude: 59.94, accuracyMeters: 12 }]);
    assert.match(yandexRequest, /[?&]apikey=referer-restricted-browser-key(?:&|$)/);
    assert.match(yandexRequest, /[?&]lang=ru_RU(?:&|$)/);
    assert.equal(await page.getByRole("list", { name: "Друзья на карте" }).getByRole("listitem").count(), 1);
    assert.equal(await page.getByText(/избранных мест/).count(), 0);
    await frame.getByRole("button", { name: "Анна", exact: true }).click();
    await page.locator('.friend-map-item[data-selected="true"]').getByText("Анна", { exact: true }).waitFor();
    assert.equal(await page.getByRole("link", { name: "Открыть в Яндекс Картах", exact: true }).count(), 0);
    const alertSwitch = page.getByRole("switch", { name: /Оповещать, когда друг ближе километра/ });
    await alertSwitch.click();
    await patchReceived;
    assert.deepEqual(patches, [{ shareLocation: true, nearbyNotifications: false }]);
    await page.waitForFunction(() => [...document.querySelectorAll('[role="switch"]')]
      .some(element => element.getAttribute("aria-checked") === "false"));
    assert.equal(await alertSwitch.isChecked(), false);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);

    const refreshedLocation = page.waitForResponse(response => response.url().endsWith("/api/friend-map/location"));
    await page.reload();
    await refreshedLocation;
    assert.equal(await prompts(), 1, "Reload with granted permission updates silently");
    for (const permission of ["prompt", "denied"]) {
      await page.evaluate(state => sessionStorage.setItem("fixture-location-permission", state), permission);
      await page.reload();
      await page.waitForFunction(() => window.locationPermissionChecks > 0);
      assert.equal(await prompts(), 1, "Background updates cannot request permission again");
      assert.equal(locations.length, 2);
    }

    preferences = { shareLocation: false, nearbyNotifications: false };
    await page.evaluate(() => sessionStorage.setItem("fixture-location-permission", "granted"));
    await page.reload();
    const sharing = page.getByRole("switch", { name: /Показывать меня взаимным друзьям/ });
    await sharing.waitFor();
    assert.equal(await sharing.isChecked(), false);
    const enabledLocation = page.waitForResponse(response => response.url().endsWith("/api/friend-map/location"));
    await sharing.click();
    await enabledLocation;
    assert.equal(await prompts(), 1, "Re-enabling sharing reuses browser permission");

    assert.deepEqual(errors, []);
    console.log(`PASS ${viewport.width}x${viewport.height}: friend markers, proximity settings and no permission prompt on reload`);
    await page.close();
  }

  const screenshotDir = "/tmp/rollapp-friend-map-layout";
  await mkdir(screenshotDir, { recursive: true });
  for (const [width, height] of [[320, 844], [390, 844], [390, 400], [768, 844], [820, 844], [1024, 844], [1440, 844], [1920, 844]]) {
    const page = await browser.newPage({ viewport: { width, height } });
    const errors = [];
    const posts = [];
    const hasFriend = width === 1440;
    let snapshot = hasFriend ? { ...emptyMapPayload, friends: mapPayload.friends } : emptyMapPayload;
    page.on("pageerror", error => errors.push(error.message));
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "permissions", { value: { query: async () => ({ state: "denied" }) } });
      Object.defineProperty(navigator, "geolocation", { value: {
        getCurrentPosition() { throw new Error("The manual picker must not request browser geolocation"); },
      } });
    });
    await page.route("https://api-maps.yandex.ru/v3/**", route => route.fulfill({ contentType: "application/javascript", body: yandexRuntime }));
    await page.route("**/api/friend-map**", route => {
      if (route.request().method() === "POST") {
        const coordinates = route.request().postDataJSON();
        posts.push(coordinates);
        snapshot = { ...snapshot, selfLocation: {
          coordinates: [coordinates.longitude, coordinates.latitude], accuracyMeters: coordinates.accuracyMeters,
        } };
        return route.fulfill({ json: { location: snapshot.selfLocation, nearby: [] } });
      }
      return route.fulfill({ json: snapshot });
    });
    await page.goto(`${origin}/friend-map-smoke/map`);
    const frame = page.frameLocator('iframe[title="Друзья на Яндекс Картах"]');
    const canvas = page.locator(".friend-map-canvas");
    const settings = page.getByRole("region", { name: "Моя геопозиция", exact: true });
    const openPicker = page.getByRole("button", { name: "Указать на карте", exact: true });
    const confirm = page.getByRole("button", { name: "Показать эту точку", exact: true });
    const cancel = page.getByRole("button", { name: "Отмена", exact: true });
    const zoomIn = page.getByRole("button", { name: "Приблизить карту", exact: true });
    const zoomOut = page.getByRole("button", { name: "Отдалить карту", exact: true });
    const empty = page.getByText("На карте пока нет друзей.", { exact: true });
    await frame.locator("#status").waitFor({ state: "hidden" });
    if (hasFriend) await frame.locator(".rollapp-map-marker").waitFor();
    else assert.equal(await empty.count(), 1);
    const mapBox = await canvas.boundingBox();
    const settingsBox = await settings.boundingBox();
    const rail = await page.locator(".friend-map-page").boundingBox();
    assert(mapBox.y + mapBox.height < settingsBox.y, "Settings must follow the map at every width");
    for (const box of [mapBox, settingsBox]) {
      assert(Math.abs(box.x - rail.x) < 1 && Math.abs(box.width - rail.width) < 1,
        `${width}×${height}: map and settings must each fill the page rail`);
    }
    if (width >= 1024) assert(mapBox.width > 576, "The desktop map must use the wide page rail");
    if (height === 400 || hasFriend) await page.screenshot({ path: `${screenshotDir}/view-${width}-${height}.png` });

    await openPicker.press("Enter");
    await confirm.waitFor();
    await settings.waitFor({ state: "hidden" });
    await page.locator(".friends-section-nav").waitFor({ state: "hidden" });
    await empty.waitFor({ state: "hidden" });
    await frame.locator(".rollapp-map-marker").waitFor({ state: "hidden" });
    assert.deepEqual(posts, []);
    const [primary, secondary, map] = await Promise.all([confirm.boundingBox(), cancel.boundingBox(), canvas.boundingBox()]);
    assert.equal(primary.height, 48);
    assert.equal(primary.y, secondary.y);
    assert(Math.abs(secondary.x - primary.x - primary.width - 8) < 1);
    assert(primary.y >= map.y + map.height && primary.y + primary.height <= height + 1,
      `${width}×${height}: confirmation must be visible immediately below the map`);
    assert(await confirm.evaluate(node => node.scrollWidth <= node.clientWidth + 1));
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    if (height === 400 || hasFriend) await page.screenshot({ path: `${screenshotDir}/picker-${width}-${height}.png` });

    if (hasFriend) {
      await zoomOut.click();
      await zoomOut.click();
    }
    await confirm.click();
    await page.getByRole("alert").filter({ hasText: "Приблизьте карту и попробуйте снова." }).waitFor();
    assert.deepEqual(posts, [], "A low zoom must not publish a point");
    for (let i = 0; i < (hasFriend ? 1 : 3); i++) await zoomIn.click();
    await cancel.click();
    assert(await openPicker.evaluate(node => node === document.activeElement));
    assert.deepEqual(posts, [], "Cancel must not publish a point");
    await settings.waitFor();
    if (hasFriend) await frame.locator(".rollapp-map-marker").waitFor();

    await openPicker.press("Enter");
    await confirm.click();
    await settings.waitFor();
    assert.equal(posts.length, 1);
    const [longitude, latitude] = hasFriend ? mapPayload.friends[0].coordinates : [37.6176, 55.7558];
    assert(Math.abs(posts[0].longitude - longitude) < 1e-9);
    assert.equal(posts[0].latitude, latitude);
    assert.equal(posts[0].accuracyMeters, MAX_FRIEND_LOCATION_ACCURACY_METERS);
    assert.deepEqual(errors, []);
    console.log(`PASS ${width}×${height}: map layout, clear picker, reachable actions, zoom guard, cancel/focus and manual confirmation`);
    await page.close();
  }
} finally {
  await browser.close();
  await server.close();
}
