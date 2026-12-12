import assert from "node:assert/strict";
import test from "node:test";
import express from "express";
import { canViewFacebookContactGraph, registerFacebookContactGraph } from "./facebook-graph.js";

test("the imported snapshot can only be read by its original account", async (t) => {
  const app = express();
  const accounts = {
    owner: { id: "bbd4e87d-520b-44c7-8091-d453c771bdbb", username: "renamed" },
    other: { id: "other-account", username: "koloskof" },
  };
  const queries = [];
  const nodes = [{ id: "first", name: "Test contact", url: "https://www.facebook.com/example", photoUrl: null }];
  const links = [{ source: "first", target: "second" }];
  const meta = { nodes: "2", edges: "1" };
  let snapshotPresent = true;

  registerFacebookContactGraph(app, {
    requireAuth(req, res, next) {
      req.user = accounts[req.get("Authorization")];
      if (req.user) next();
      else res.sendStatus(401);
    },
    requirePrivateSphereOwner(req, res, next) {
      if (!req.query.owner || req.query.owner === req.user.username) next();
      else res.sendStatus(403);
    },
    asyncRoute: (handler) => handler,
    transaction: (read) => read({
      async query(sql) {
        queries.push(sql);
        if (sql.startsWith("SET TRANSACTION")) return { rows: [] };
        if (sql.includes("to_regclass")) return { rows: [{ nodes: "fb_graph_nodes", edges: "fb_graph_edges", meta: snapshotPresent ? "fb_graph_meta" : null }] };
        if (sql.includes("FROM fb_graph_nodes")) return { rows: nodes };
        if (sql.includes("FROM fb_graph_edges")) return { rows: links };
        return { rows: Object.entries(meta).map(([key, value]) => ({ key, value })) };
      },
    }),
  });

  const server = app.listen(0, "127.0.0.1");
  t.after(() => server.close());
  await new Promise((resolve) => server.once("listening", resolve));
  const endpoint = `http://127.0.0.1:${server.address().port}/api/contacts/fb-graph`;

  assert.equal(canViewFacebookContactGraph(null), false);
  assert.equal(canViewFacebookContactGraph(accounts.other), false);
  assert.equal(canViewFacebookContactGraph(accounts.owner), true);
  assert.equal((await fetch(endpoint)).status, 401);
  assert.equal((await fetch(endpoint, { headers: { Authorization: "other" } })).status, 403);
  assert.equal((await fetch(`${endpoint}?owner=koloskof`, { headers: { Authorization: "owner" } })).status, 403);
  assert.equal(queries.length, 0);

  const allowed = await fetch(endpoint, { headers: { Authorization: "owner" } });
  assert.equal(allowed.status, 200);
  assert.equal(allowed.headers.get("cache-control"), "private, no-store");
  assert.deepEqual(await allowed.json(), { nodes, links, meta });
  assert.equal(queries[0], "SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
  assert.match(queries[2], /to_jsonb\(node\)->>'photo_url' AS "photoUrl"/u);
  assert.doesNotMatch(queries[2], /\bcommunity\b/u);
  assert.equal(queries.length, 5);

  snapshotPresent = false;
  queries.length = 0;
  const missing = await fetch(endpoint, { headers: { Authorization: "owner" } });
  assert.equal(missing.status, 404);
  assert.equal(missing.headers.get("cache-control"), "private, no-store");
  assert.equal((await missing.json()).code, "FB_GRAPH_NOT_IMPORTED");
  assert.equal(queries.length, 2);
});
