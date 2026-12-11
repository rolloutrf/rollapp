import assert from "node:assert/strict";
import { once } from "node:events";
import test from "node:test";
import express from "express";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { registerCommerceMcp } from "./commerce-mcp.js";
import { quoteCart } from "../catalog-marketplace/commerce-catalog.js";
import { CAT_STORE_PRICE } from "../../../shared/modules/checkout/cat-store-price.js";

test("Commerce guest MCP exposes only the store, enforces delegation and challenges private calls", async t => {
  const app = express();
  app.use(express.json());
  registerCommerceMcp(app, { requireAuth: (_req, res) => res.sendStatus(401), asyncRoute: route => route });
  const server = app.listen(0, "127.0.0.1");
  t.after(() => { server.close(); server.closeAllConnections(); });
  await once(server, "listening");
  const base = "http://127.0.0.1:" + server.address().port;
  const url = new URL("/mcp/commerce", base);
  const headers = { "Agent-Intent": "user-delegated" };
  const rpc = (name, more = {}) => fetch(url, { method: "POST",
    headers: { ...headers, "Content-Type": "application/json", ...more },
    body: JSON.stringify({ jsonrpc: "2.0", method: "tools/call", id: 1, params: { name, arguments: {} } }) });
  assert.equal((await fetch(url)).status, 400);
  assert.equal((await rpc("get_order", { Origin: "https://other.invalid" })).status, 403);
  for (const name of ["get_checkout_url", "get_order", "cancel_order"]) {
    const response = await rpc(name, { Cookie: "rw_session=test" });
    assert.equal(response.status, 401);
    const metadata = new URL(/resource_metadata="([^"]+)"/.exec(response.headers.get("www-authenticate"))[1]);
    const document = await (await fetch(base + metadata.pathname)).json();
    assert.equal(document.resource, metadata.origin + url.pathname);
  }
  assert.equal((await rpc("search_products", { Authorization: "Bearer rwmcp_read_" + "x".repeat(43) })).status, 401);
  const client = new Client({ name: "test-commerce", version: "1.0" });
  t.after(() => client.close());
  await client.connect(new StreamableHTTPClientTransport(url, { requestInit: { headers } }));
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map(tool => tool.name).sort(), ["cancel_order", "get_checkout_url", "get_order", "get_products", "search_products", "update_cart"]);
  assert.ok(tools.every(tool => tool.description && tool.inputSchema.type === "object"));
  assert.equal(tools.find(tool => tool.name === "cancel_order").annotations.destructiveHint, true);
  const call = (name, args) => client.callTool({ name, arguments: args });
  const search = (await call("search_products", { query: "черный" })).structuredContent;
  assert.equal(search.items[0].product_id, "cat:black");
  assert.match(search.items[0].product_url, /^https:.*#cat:black$/);
  assert.equal(search.items[0].price, CAT_STORE_PRICE);
  assert.equal(search.items[0].currency, "ROLL");
  assert.equal((await call("search_products", { query: "кот", limit: 2 })).structuredContent.next_page, 2);
  assert.deepEqual((await call("search_products", { query: "", max_price: CAT_STORE_PRICE - 1 })).structuredContent.items, []);
  const { products } = (await call("get_products", { product_ids: ["cat:blue", "unknown"] })).structuredContent;
  assert.equal(products[0].variants[0].offer_id, "cat:blue");
  assert.equal(products[1].available, false);
  const items = [{ offer_id: "cat:blue", quantity: 2 }, { offer_id: "cat:gold", quantity: 1 }];
  const cart = async items => (await call("update_cart", { items })).structuredContent;
  assert.equal((await cart(items)).items_total, 3 * CAT_STORE_PRICE);
  assert.deepEqual(await cart(items), await cart(items));
  assert.equal((await cart(items.slice(1))).items_total, CAT_STORE_PRICE);
  assert.equal((await cart([])).items_total, 0);
  assert.equal((await cart([{ offer_id: "absent", quantity: 1 }])).changes[0].accepted, 0);
  for (const item of [{ quantity: -1 }, { quantity: 1.5 }, { unit_price: 1 }]) {
    assert.ok((await call("update_cart", { items: [{ ...items[0], ...item }] })).isError);
  }
});

test("rolls cart combines repeated positions before enforcing the per-order limit", () => {
  const item = { offer_id: "cat:red", quantity: 1_000_000 };
  const cart = quoteCart([item, item]);
  assert.equal(cart.items.length, 1);
  assert.equal(cart.changes[0].accepted, cart.items[0].quantity);
  assert.equal(cart.items_total, cart.items[0].quantity * CAT_STORE_PRICE);
});
