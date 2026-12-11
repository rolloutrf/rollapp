import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { once } from "node:events";
import test from "node:test";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import express from "express";
import { registerCommerceMcp } from "./modules/runtime/commerce-mcp.js";
import { commerceConfig } from "./modules/auth/commerce-oauth.js";
import { ensureRollWallet } from "./modules/payments/rolls.js";
import { readRollOrders } from "./modules/history/order-history.js";
import { CAT_STORE_PRICE } from "../shared/modules/checkout/cat-store-price.js";

test("Commerce OAuth, checkout, recovery, isolation and cancellation in one production rollback", {
  skip: process.env.ROLLAPP_TEST_COMMERCE !== "1", timeout: 150_000,
}, async () => {
  const { productionRollsDatabase } = await import("../scripts/rolls-database.mjs");
  const db = await productionRollsDatabase();
  const client = await db.pool.connect();
  const query = (...args) => client.query(...args);
  const clients = [];
  let server;
  try {
    await query("BEGIN");
    await query("SET LOCAL lock_timeout='3s'");
    await query("SET LOCAL statement_timeout='15s'");
    await query("SET LOCAL idle_in_transaction_session_timeout='60s'");
    const [buyer, other] = [randomUUID(), randomUUID()];
    const enabled = ["commerce:enabled:marketplace"];
    for (const id of [buyer, other]) {
      await query(`INSERT INTO users (id,email,username,name,password_hash,enabled_spheres)
        VALUES($1,$2,$3,'Проверка магазина','unusable',$4)`, [id, id + "@test.invalid", "mc-" + id, enabled]);
      await ensureRollWallet(client, id);
    }
    const balance = async () => Number((await query("SELECT balance FROM roll_wallets WHERE user_id=$1", [buyer])).rows[0].balance);
    const total = 3 * CAT_STORE_PRICE;
    await query("UPDATE roll_wallets SET balance=$2 WHERE user_id=$1", [buyer, total]);
    const transaction = async callback => {
      await query("SAVEPOINT commerce_request");
      try { return await callback(client); }
      catch (error) { await query("ROLLBACK TO SAVEPOINT commerce_request"); throw error; }
      finally { await query("RELEASE SAVEPOINT commerce_request"); }
    };
    const app = express();
    app.use(express.json());
    const config = commerceConfig({ PUBLIC_HOST: "merchant.test", ROLLAPP_ALICE_CLIENT_ID: "alice-test",
      ROLLAPP_ALICE_REDIRECT_URI: "https://assistant.test/auth", ROLLAPP_ALICE_RETURN_URL: "https://assistant.test/return" });
    registerCommerceMcp(app, { config, query, transaction, asyncRoute: route => route,
      requireAuth: (req, res, next) => {
        if (![buyer, other].includes(req.get("X-Test-Buyer"))) return res.sendStatus(401);
        req.user = { id: req.get("X-Test-Buyer"), enabled_spheres: enabled };
        next();
      } });
    server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    const origin = "http://127.0.0.1:" + server.address().port;
    const api = (path, id, data) => fetch(origin + "/api/commerce/" + path, {
      method: data ? "POST" : "GET", headers: { "Content-Type": "application/json", "X-Test-Buyer": id },
      body: JSON.stringify(data),
    });
    const form = (path, data) => fetch(origin + "/oauth/commerce/" + path, { method: "POST", body: new URLSearchParams(data) });
    async function connect(id, scope = "commerce:orders commerce:checkout commerce:cancel") {
      const verifier = "v".repeat(64);
      const common = { client_id: config.clientId, redirect_uri: config.redirectUri, resource: config.resource };
      const request = { ...common, code_challenge_method: "S256", code_challenge: createHash("sha256").update(verifier).digest("base64url"),
        state: randomUUID(), response_type: "code", scope };
      assert.equal((await api("authorize", id, { request: { ...request, redirect_uri: "https://other.invalid" }, allow: true })).status, 400);
      assert.equal((await api("authorize", id, { request: { ...request, resource: config.origin + "/mcp" }, allow: true })).status, 400);
      const refusal = new URL((await (await api("authorize", id, { request, allow: false })).json()).redirect);
      assert.equal(refusal.searchParams.get("error"), "access_denied");
      assert.equal(refusal.searchParams.get("state"), request.state);
      assert.equal(refusal.searchParams.has("code"), false);
      const { redirect } = await (await api("authorize", id, { request, allow: true })).json();
      const params = new URL(redirect).searchParams;
      assert.equal(params.get("state"), request.state);
      const grant = { ...common, grant_type: "authorization_code", code: params.get("code"), code_verifier: verifier };
      assert.equal((await form("token", { ...grant, resource: config.origin + "/mcp" })).status, 400);
      assert.equal((await form("token", { ...grant, code_verifier: "a".repeat(64) })).status, 400);
      const { access_token } = await (await form("token", grant)).json();
      assert.ok(access_token);
      assert.equal((await form("token", grant)).status, 400);
      const mcp = new Client({ name: "test-commerce", version: "1.0" });
      clients.push(mcp);
      const headers = { "Agent-Intent": "user-delegated", Authorization: "Bearer " + access_token };
      const url = new URL("/mcp/commerce", origin);
      await mcp.connect(new StreamableHTTPClientTransport(url, { requestInit: { headers } }));
      return {
        call: (name, args) => mcp.callTool({ name, arguments: args }, undefined, { timeout: 60_000 }),
        payWithoutBrowser: data => fetch(origin + "/api/commerce/purchases", { method: "POST",
          headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify(data) }),
        status: async name => (await fetch(url, { method: "POST", headers: { ...headers, "Content-Type": "application/json" },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: {} } }) })).status,
        revoke: () => form("revoke", { token: access_token, client_id: config.clientId }),
      };
    }
    const { call, payWithoutBrowser } = await connect(buyer);
    const stranger = await connect(other);
    const readOnly = await connect(buyer, "commerce:orders");
    assert.equal(await readOnly.status("cancel_order"), 403);
    await readOnly.revoke();
    assert.equal(await readOnly.status("get_order"), 401);
    const items = [{ offer_id: "cat:red", quantity: 2 }, { offer_id: "cat:gold", quantity: 1 }];
    const input = { items, expected_total: total, currency: "ROLL", attempt_id: randomUUID(), return_url: config.returnUrl + "?a=12" };
    const checkout = args => call("get_checkout_url", { ...input, ...args });
    assert.ok((await checkout({ return_url: "https://other.invalid" })).isError);
    assert.ok(!(await checkout({ expected_total: 1 })).structuredContent.url);
    await query("UPDATE users SET enabled_spheres=$2 WHERE id=$1", [buyer, []]);
    assert.match((await checkout()).content[0].text, /Включите «Маркетплейс»/);
    await query("UPDATE users SET enabled_spheres=$2 WHERE id=$1", [buyer, enabled]);
    const expired = { attempt_id: randomUUID() };
    const previous = (await checkout(expired)).structuredContent;
    assert.ok(previous.checkout_id);
    await query("UPDATE sessions SET expires_at=CURRENT_TIMESTAMP WHERE user_id=$1 AND token_hash LIKE 'commerce:checkout:%'", [buyer]);
    const replacement = (await checkout({ ...expired, items: [{ offer_id: "cat:white", quantity: 3 }] })).structuredContent;
    assert.notEqual(replacement.checkout_id, previous.checkout_id);
    assert.equal((await api("checkout/" + previous.checkout_id, buyer)).status, 404);
    const response = await checkout();
    assert.ok(response.structuredContent, response.content[0].text);
    const link = response.structuredContent;
    assert.equal(link.kind, "merchant_checkout");
    assert.deepEqual((await checkout()).structuredContent, link);
    assert.ok((await checkout({ items: items.slice(1) })).isError);
    const id = link.checkout_id;
    const lookup = { checkout_id: id };
    assert.equal(new URL(link.url).searchParams.get("checkout"), id);
    assert.ok((await stranger.call("get_order", lookup)).isError);
    assert.equal((await call("get_order", lookup)).structuredContent.payment_status, "Не оплачено");
    const checkoutPath = "checkout/" + id;
    assert.equal((await api(checkoutPath, other)).status, 404);
    assert.equal((await (await api(checkoutPath, buyer)).json()).items.length, 2);
    const code = (await query("SELECT points->0->>'code' AS code FROM cdek_catalog WHERE id='ru'")).rows[0].code;
    const submit = { expectedPrice: total, idempotencyKey: id, pickupPointCode: code };
    assert.equal((await payWithoutBrowser(submit)).status, 401);
    assert.equal((await api("purchases", other, submit)).status, 404);
    assert.equal((await api("purchases", buyer, { ...submit, expectedPrice: 1 })).status, 409);
    assert.equal((await api("purchases", buyer, { ...submit, pickupPointCode: "invalid" })).status, 409);
    assert.equal(await balance(), total);
    const first = await (await api("purchases", buyer, submit)).json();
    assert.ok(first.purchase?.id, first.error);
    assert.equal(await balance(), 0);
    const retry = await (await api("purchases", buyer, submit)).json();
    assert.equal(retry.purchase.id, first.purchase.id);
    assert.ok(retry.purchase.replayed);
    const history = (await readRollOrders(client, buyer)).orders;
    assert.equal(history.length, 1);
    assert.equal(history[0].delivery.items.length, 2);
    const order_id = first.purchase.id;
    assert.equal((await checkout()).structuredContent.order_id, order_id);
    const status = (await call("get_order", lookup)).structuredContent;
    assert.equal(status.order_id, order_id);
    assert.equal(status.payment_status, "Оплачено");
    assert.equal(status.delivery, undefined);
    assert.equal(status.point, undefined);
    const cancel = { order_id, request_id: randomUUID(), expected_fee: 0, currency: "ROLL", confirmed: true };
    assert.ok((await stranger.call("cancel_order", cancel)).isError);
    assert.ok((await call("cancel_order", { ...cancel, confirmed: false })).isError);
    assert.equal((await call("cancel_order", { ...cancel, expected_fee: 1 })).structuredContent.cancellation, "confirmation_required");
    assert.equal(await balance(), 0);
    const refund = (await call("cancel_order", cancel)).structuredContent;
    assert.equal(refund.refund.amount, total);
    assert.deepEqual((await call("cancel_order", cancel)).structuredContent, refund);
    assert.equal(await balance(), total);
    await query("DELETE FROM sessions WHERE user_id=$1 AND token_hash LIKE 'commerce:checkout:%'", [buyer]);
    assert.equal((await call("get_order", { order_id })).structuredContent.cancellation_terms.available, false);
    assert.equal((await call("get_order", lookup)).structuredContent.payment_status, "Возвращено");
    assert.equal((await (await api(checkoutPath, buyer)).json()).purchase.status, "refunded");
  } finally {
    for (const mcp of clients) await mcp.close().catch(() => {});
    server?.close();
    server?.closeAllConnections();
    try { await query("ROLLBACK"); } finally { client.release(); await db.pool.end(); }
  }
});
