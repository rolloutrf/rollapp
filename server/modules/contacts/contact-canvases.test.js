import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { once } from "node:events";
import { contactCanvasDocument, registerContactCanvases, visibleDocument } from "./contact-canvases.js";
import { deletePlanningCanvas, listPlanningCanvases, readPlanningCanvas, savePlanningCanvas } from "../planning/planning-canvas.js";

const nodes = [{ id: "a", x: -20, y: 110 }, { id: "b", x: 12, y: 0 }];
const edge = { from: "a", to: "b", label: "Команда", color: "green", direction: "both" };

test("contact canvases store positions and unique, fully resolved links, never profile data", () => {
  const valid = { nodes, links: [edge] };
  assert.deepEqual(contactCanvasDocument.parse(valid), valid);
  assert.deepEqual(visibleDocument(valid, [{ id: "b" }]), { nodes: [nodes[1]], links: [] });
  for (const extra of [nodes[0], { id: "c", x: 0, y: Infinity }, { id: "c", x: 0, y: 0, name: "private" }]) {
    assert.equal(contactCanvasDocument.safeParse({ nodes: [...nodes, extra], links: [] }).success, false);
  }
  for (const links of [[edge, { ...edge, from: "b", to: "a" }], ...[
    { to: "a" }, { to: "missing" }, { direction: "x" }, { color: "x" }, { label: "x".repeat(61) },
  ].map(change => [{ ...edge, ...change }])]) {
    assert.equal(contactCanvasDocument.safeParse({ nodes, links }).success, false);
  }
});

test("all canvas queries constrain both the owner and the document namespace", async () => {
  for (const scope of [undefined, "contacts"]) {
    const inspect = async (sql, params) => {
      assert.match(sql, scope ? /AND id LIKE 'contacts:%'|WHERE id LIKE 'contacts:%'/ : /id NOT LIKE 'contacts:%'/);
      if (!scope) assert.match(sql, /id NOT LIKE 'assistant:%'/);
      assert.match(sql, /user_id=\$[12]/);
      assert.ok(params.includes("owner"));
      if (/^(UPDATE|DELETE)/.test(sql)) assert.match(sql, /revision=\$3/);
      return { rows: [] };
    };
    await listPlanningCanvases(inspect, "owner", scope);
    await readPlanningCanvas(inspect, "owner", "id", scope);
    await readPlanningCanvas(inspect, "owner", null, scope);
    await savePlanningCanvas(inspect, "owner", { revision: 1, title: "Title" }, "id", scope);
    await deletePlanningCanvas(inspect, "owner", "id", 1, scope);
  }
  assert.equal(await savePlanningCanvas(assert.fail, "owner", { revision: 0 }, "assistant:other"), undefined);
  assert.equal(await savePlanningCanvas(assert.fail, "owner", { revision: 0 }, "contacts:other"), undefined);
});

test("canvas HTTP guards reject revoked access, missing storage, unavailable contacts and stale revisions", async t => {
  const app = express();
  app.use(express.json());
  let available = true;
  const calls = [];
  registerContactCanvases(app, {
    requireAuth(req, res, next) {
      if (!req.get("Authorization")) return res.sendStatus(401);
      req.user = { id: "account", enabled_spheres: req.get("Authorization") === "enabled" ? ["career"] : [] };
      next();
    },
    requirePrivateSphereOwner: (req, res, next) => req.query.owner ? res.sendStatus(403) : next(),
    asyncRoute: handler => handler,
    canvasAvailable: () => available,
    query: async (sql, params) => {
      calls.push({ sql, params });
      return { rows: [] };
    },
  });
  const server = app.listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  const root = `http://127.0.0.1:${server.address().port}/api/contacts/canvases`;
  const send = (method, path, body, authorization = "enabled") => fetch(root + path, {
    method, headers: { authorization, "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  const item = "/contacts%3Aexample";
  assert.equal((await send("GET", "", undefined, "")).status, 401);
  assert.equal((await send("GET", "", undefined, "disabled")).status, 403);
  assert.equal((await send("POST", "?owner=another", { title: "Test" })).status, 403);
  available = false;
  assert.equal((await send("GET", "")).status, 503);
  available = true;
  assert.equal((await send("POST", "", { title: "   " })).status, 400);
  assert.equal((await send("PATCH", item, { revision: 0, title: "Title" })).status, 400);
  assert.equal((await send("DELETE", item, {})).status, 400);
  assert.equal(calls.length, 0);
  const inaccessible = await send("PATCH", item, { revision: 1, document: { nodes, links: [edge] } });
  assert.equal(inaccessible.status, 409);
  assert.equal(inaccessible.headers.get("cache-control"), "private, no-store");
  assert.equal(calls.length, 1);
  assert.match(calls[0].sql, /FROM contact_overrides WHERE user_id=\$1 AND deleted_at IS NULL/);
  assert.deepEqual(calls[0].params, ["account", ["a", "b"]]);
  assert.equal((await send("GET", item)).status, 404);
  assert.equal((await send("PATCH", item, { revision: 1, title: "Title" })).status, 409);
  assert.equal((await send("DELETE", item, { revision: 1 })).status, 409);
  assert.deepEqual(calls.at(-1).params, ["contacts:example", "account", 1]);
});
