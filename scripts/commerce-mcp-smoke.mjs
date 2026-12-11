import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import express from "express";
import { chromium } from "playwright-core";
import { browserLaunchOptions } from "./browser-runtime.mjs";
import { checkoutSmokeServer } from "./checkout-smoke-server.mjs";
import { registerCommerceMetrika } from "../server/modules/runtime/commerce-metrika.js";

const app = express();
registerCommerceMetrika(app, 123456);
const screenshots = await mkdtemp(join(tmpdir(), "rollapp-commerce-screens-"));
console.log("Commerce screenshots", screenshots);
const server = await checkoutSmokeServer("commerce", app);
const { origin } = server;
const id = "b".repeat(64);
const url = origin + "/app/store?tab=products&checkout=" + id;
let browser;
try {
  browser = await chromium.launch(browserLaunchOptions());
  for (const [width, height] of [[320, 568], [390, 844], [390, 400], [768, 900], [820, 900], [1024, 768], [1440, 900], [1920, 1080]]) {
    for (const colorScheme of ["light", "dark"]) {
      const page = await browser.newPage({ viewport: { width, height }, hasTouch: width < 768, reducedMotion: "reduce", colorScheme });
      const errors = [];
      const capture = step => page.screenshot({ path: join(screenshots, step + "-" + width + "x" + height + "-" + colorScheme + ".png") });
      const events = [];
      page.on("pageerror", error => errors.push(error.message));
      page.on("console", message => {
        if (message.text().startsWith("metrics:")) events.push(JSON.parse(message.text().slice(8)));
      });
      await page.route("**/*", route => {
        const path = route.request().url();
        if (path === "https://mc.yandex.ru/metrika/tag.js") {
          return route.fulfill({ contentType: "application/javascript", body: `
            window.addEventListener("message", () => console.log("metrics:" + JSON.stringify({
              goals: ym.a.map(args => Array.from(args)), ecommerce: window.dataLayer
            })));
          ` });
        }
        if (path.startsWith(origin + "/api/") && path !== origin + "/api/commerce/metrika") {
          errors.push(path);
          return route.abort();
        }
        return path.startsWith(origin + "/") ? route.continue() : route.abort();
      });
      await page.addInitScript(({ id, colorScheme }) => {
        if (window.parent !== window) return;
        document.addEventListener("DOMContentLoaded", () => document.documentElement.classList.toggle("dark", colorScheme === "dark"));
        const user = { id: "buyer", name: "Покупатель", username: "buyer", accountType: "personal", commercePreferences: { marketplace: true } };
        const point = { code: "TEST-1", city: "Москва", cityCode: "44", region: "Москва", address: "Пункт проверки, 1" };
        const items = [{ offer_id: "cat:red", name: "Красный кот — Злой", quantity: 2, unit_price: 1000 },
          { offer_id: "cat:gold", name: "Золотой кот", quantity: 1, unit_price: 1000 }];
        window.commerce = { api: {
          async get(path) {
            if (path === "/me") return { user };
            if (path === "/auth/yandex/config") return { enabled: false };
            if (path === "/sphere-shares/incoming") return { shares: [] };
            if (path === "/friend-map/status") return { preferences: { shareLocation: false } };
            if (path === "/delivery/cdek/cities") return { cities: [{ code: "44", label: "Москва" }] };
            if (path.startsWith("/delivery/cdek/points?")) return { points: [point], total: 1, nextOffset: null };
            if (path === "/commerce/checkout/expired") {
              await new Promise(resolve => { window.commerce.expire = resolve; });
              throw new Error("Срок оформления истёк. Запросите новую ссылку в Алисе.");
            }
            if (path === "/commerce/checkout/" + id) return { items, total: 3000, counterId: 123456,
              returnUrl: "/?returned=1", purchase: JSON.parse(sessionStorage.getItem("test-order")) };
            window.commerce.errors.push(path);
            throw new Error(path);
          },
          async post(path, body) {
            if (path === "/commerce/authorize") {
              window.commerce.consent = body;
              throw new Error("Проверка разрешения");
            }
            if (path === "/wishes/backfill-previews") return { updated: 0 };
            if (path === "/commerce/purchases") {
              if (sessionStorage.getItem("test-order")) throw new Error("Unexpected duplicate");
              const purchase = { delivery: { point, source: "alice", items }, id: "order-1", amount: 3000, status: "placed", productId: "cat:bundle" };
              sessionStorage.setItem("test-order", JSON.stringify(purchase));
              sessionStorage.setItem("submission", JSON.stringify(body));
              return { purchase };
            }
            window.commerce.errors.push(path);
            throw new Error(path);
          },
        }, errors: [] };
      }, { id, colorScheme });
      try {
        await page.goto(origin + "/oauth/commerce/authorize?client_id=client&code_challenge=test&scope=commerce%3Aorders");
        const allow = page.getByRole("button", { name: "Разрешить", exact: true });
        await allow.waitFor();
        const deny = page.getByRole("button", { name: "Отказать", exact: true });
        for (const action of [allow, deny]) {
          await action.scrollIntoViewIfNeeded();
          assert(await action.evaluate(node => {
            const box = node.getBoundingClientRect();
            return box.height === 48 && [0.1, 0.5, 0.9].every(fraction =>
              node.contains(document.elementFromPoint(box.x + fraction * box.width, box.y + box.height / 2)));
          }));
        }
        assert.equal(await page.getByText("Отменять такие заказы", { exact: false }).count(), 0);
        await capture("consent");
        await allow.focus();
        await page.keyboard.press("Tab");
        assert(await deny.evaluate(node => document.activeElement === node));
        await page.keyboard.press("Shift+Tab");
        assert(await allow.evaluate(node => document.activeElement === node));
        await page.keyboard.press("Enter");
        await page.getByText("Проверка разрешения").waitFor();
        assert.equal(await page.evaluate(() => window.commerce.consent.allow), true);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
        if (width === 320 || width === 1440) {
          await page.goto(url.replace(id, "expired"));
          await page.getByText("Проверяем корзину из Алисы…").waitFor();
          await page.evaluate(() => window.commerce.expire());
          await page.getByText(/Срок оформления истёк/).waitFor();
          await page.getByRole("button", { name: "В магазин", exact: true }).click();
          await page.getByRole("button", { name: /Купить «Красный кот»/ }).waitFor();
          assert.equal(await page.getByRole("dialog").count(), 0);
          assert.equal(await page.evaluate(() => sessionStorage.getItem("submission")), null);
        }
        await page.goto(url);
        const dialog = page.getByRole("dialog");
        await dialog.getByRole("region", { name: "Корзина из Алисы" }).getByText("Золотой кот").waitFor();
        assert.equal(await page.evaluate(() => document.documentElement.classList.contains("dark")), colorScheme === "dark");
        assert.equal(await page.evaluate(() => sessionStorage.getItem("submission")), null);
        const city = dialog.getByRole("combobox", { name: "Город" });
        await city.waitFor();
        await capture("pickup");
        await city.fill("Мос");
        await page.getByRole("option", { name: "Москва", exact: true }).click();
        await dialog.getByRole("radio", { name: /TEST-1/ }).click();
        await dialog.getByRole("button", { name: "Продолжить" }).click();
        const buy = dialog.getByRole("button", { name: /Купить за 3.000 роллов/ });
        await buy.waitFor();
        assert(await dialog.getByText(/Итого 3.000 роллов/).isVisible());
        assert(await dialog.locator("[data-cdek-checkout-body]").evaluate(node => node.scrollWidth <= node.clientWidth + 1));
        assert.equal((await buy.boundingBox()).height, 48);
        const change = dialog.getByRole("button", { name: "Изменить пункт" });
        assert.equal(await change.evaluate(node => node.closest("[data-slot=drawer-header], [data-slot=drawer-footer]")?.dataset.slot),
          width < 768 ? "drawer-footer" : "drawer-header");
        assert(await dialog.evaluate(node => {
          const header = node.querySelector("[data-slot=drawer-header]").getBoundingClientRect();
          const footer = node.querySelector("[data-slot=drawer-footer]").getBoundingClientRect();
          const body = node.querySelector("[data-cdek-checkout-body]").getBoundingClientRect();
          return header.bottom <= body.top + 1 && body.bottom <= footer.top + 1 && body.height > 0
            && footer.bottom <= innerHeight + 1 && document.documentElement.scrollWidth <= innerWidth + 1;
        }));
        await capture("review");
        await buy.focus();
        await page.keyboard.press("Enter");
        const back = dialog.getByRole("button", { name: "Вернуться в Алису" });
        await back.waitFor();
        await capture("complete");
        assert.deepEqual(await page.evaluate(() => JSON.parse(sessionStorage.getItem("submission"))),
          { idempotencyKey: id, pickupPointCode: "TEST-1", expectedPrice: 3000 });
        const frame = page.frames().find(frame => frame.url().endsWith("/api/commerce/metrika"));
        await frame.waitForFunction(() => window.dataLayer?.length === 1);
        assert.deepEqual(await page.evaluate(() => window.commerce.errors), []);
        await page.reload();
        await back.waitFor();
        await dialog.getByText("Заказ № order-1").waitFor();
        assert.equal(await page.getByRole("button", { name: /Купить за/ }).count(), 0);
        await back.click();
        await page.waitForURL(/returned=1/);
        const purchases = events.filter(event => event.ecommerce.length > 0);
        assert.equal(purchases.length, 1);
        assert.deepEqual(purchases[0].goals.filter(goal => goal[1] === "reachGoal").map(goal => goal[2]),
          ["alice_pickup", "alice_review", "alice_complete", "alice_purchase"]);
        assert.equal(purchases[0].ecommerce[0].ecommerce.purchase.actionField.id, "order-1");
        assert.deepEqual(purchases[0].goals.at(-1).at(-1), { order_id: "order-1", amount: 3000, currency: "ROLL" });
        assert.ok(!JSON.stringify(events).includes("TEST-1"));
        assert.deepEqual(errors, []);
        console.log("PASS Commerce consent, basket, checkout, metrics and return", width, height, colorScheme);
      } catch (error) {
        console.error(errors, await page.locator("body").innerText().catch(() => ""));
        throw error;
      } finally { await page.close(); }
    }
  }
} finally { await browser?.close(); await server.close(); }
