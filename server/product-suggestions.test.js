import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { normalizeProductQuery, registerProductSuggestionRoutes } from "./product-suggestions.js";
import { catalogConnection, createProductSuggestions } from "./modules/catalog-marketplace/master-suggestions.js";

test("queries are bounded, normalized and reject controls/non-text", () => {
  for (const value of [null, {}, [], "ab", " ", "a".repeat(161), "abc\n"]) assert.equal(normalizeProductQuery(value), null);
  assert.equal(normalizeProductQuery("  iPhone   16 "), "iPhone 16");
  assert.equal(normalizeProductQuery("чайник"), "чайник");
});

test("catalog connection uses the production socket and a read-only session", () => {
  const config = catalogConnection({ DATABASE_URL: "postgresql:///rollapp?host=%2Fsrv%2Frollapp-postgres%2Fsocket&sslmode=disable" });
  assert.equal(new URL(config.connectionString).pathname, "/rollout_catalog");
  assert.equal(config.max, 1);
  assert.match(config.options, /default_transaction_read_only=on/);
  assert.throws(() => catalogConnection({}));
});

test("catalog binds the literal query, shares concurrent lookups and expires results", async () => {
  let calls = 0, time = 0;
  const service = createProductSuggestions({ now: () => time, read: async (sql, params) => {
    calls++;
    assert.match(sql, /FROM catalog.model/);
    assert.deepEqual(params, ["еж%_"]);
    assert(!sql.includes(params[0]));
    return { rows: [{ title: "Ёж%_" }] };
  } });
  const [a,b] = await Promise.all([service.search("Ёж%_"), service.search("еж%_")]);
  assert.deepEqual(a, [{ id: "Ёж%_", title: "Ёж%_", description: "" }]);
  assert.deepEqual(a,b);
  await service.search("еж%_");
  assert.equal(calls, 1);
  time += 61_000;
  await service.search("еж%_");
  assert.equal(calls, 2);
});

test("failed reads are not cached or sent to another provider", async () => {
  let calls = 0;
  const service = createProductSuggestions({ read: async () => {
    if (!calls++) throw new Error("offline");
    return { rows: [] };
  } });
  await assert.rejects(service.search("телефон"), /offline/);
  assert.deepEqual(await service.search("телефон"), []);
});

const response = (value, status = 200) => new Response(JSON.stringify(value), { status });

test("endpoint requires authentication and valid query; read-only result has no-store", async (t) => {
  const app = express(); app.use(express.json());
  let calls = 0;
  registerProductSuggestionRoutes(app, {
    requireAuth: (req, res, next) => req.get("authorization") === "test" ? (req.user = { id: "test-user" }, next()) : res.sendStatus(401),
    rollout: async query => [{id:"test",title:query,source:"Rollout"}],
    service: { search: async () => { calls += 1; return []; } },
  });
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => server.close());
  const url = `http://127.0.0.1:${server.address().port}/api/catalog/product-suggestions`;
  const send = (query, authorization = "test", source) => fetch(url, { method: "POST", headers: { "Content-Type": "application/json", authorization }, body: JSON.stringify({ query, source }) });
  assert.equal((await send("phone", "")).status, 401);
  assert.equal((await send("ab")).status, 400); assert.equal(calls, 0);
  const ok = await send("phone"); assert.equal(ok.status, 200); assert.equal(ok.headers.get("cache-control"), "no-store");
  assert.deepEqual(await ok.json(), { items: [], source: "rollout_catalog" });
  const catalog = await send("  Apple   iPhone ", "test", "rollout");
  assert.deepEqual(await catalog.json(), {items:[{id:"test",title:"Apple iPhone",source:"Rollout"}],source:"Rollout"});
  assert.equal(calls, 1);
});

test("Rollout title search uses the master, deduplicates names and coalesces requests", async () => {
  const {createRolloutSuggestions} = await import("./rollout-suggestions.js");
  let calls = 0;
  const search = createRolloutSuggestions(async (url, options) => {
    calls++;
    assert.equal(new URL(url).pathname, "/api/master");
    assert.deepEqual(JSON.parse(options.body), {q:"iPhone",filters:{},limit:48});
    assert.equal(options.headers.Cookie, undefined);
    return response({rows:["Чехол для iPhone","Apple iPhone","APPLE IPHONE","iPhone","", "x".repeat(161)]
      .map((title,i) => ({id:String(i),values:{title,price:500}}))});
  });
  const [items, concurrent] = await Promise.all([search("iPhone"),search("iphone")]);
  assert.deepEqual(items.map(x=>x.title), ["iPhone","Apple iPhone","Чехол для iPhone"]);
  assert.deepEqual(items, concurrent);
  assert.deepEqual(items, await search("IPHONE"));
  assert.equal(calls,1);
});

test("Rollout errors are retriable and never fall back to another service", async () => {
  const {createRolloutSuggestions} = await import("./rollout-suggestions.js");
  let failed = false;
  const search = createRolloutSuggestions(async () => {
    if (failed) return response({rows:[]});
    failed = true;
    return response({},503);
  });
  await assert.rejects(search("apple"));
  assert.deepEqual(await search("apple"),[]);
});
