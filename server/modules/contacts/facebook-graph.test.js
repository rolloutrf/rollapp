import assert from "node:assert/strict";
import test from "node:test";
import express from "express";
import { canViewFacebookContactGraph, excludeFacebookGroups, registerFacebookContactGraph, reuseSavedFacebookGraphPhotos } from "./facebook-graph.js";

test("the imported snapshot can only be read by its original account", async (t) => {
  const app = express();
  const accounts = {
    owner: { id: "bbd4e87d-520b-44c7-8091-d453c771bdbb", username: "renamed" },
    other: { id: "other-account", username: "koloskof" },
  };
  const queries = [];
  const nodes = [
    { id: "first", name: "Test contact", url: "https://www.facebook.com/example", photoUrl: null, degree: 2 },
    { id: "second", name: "Pat Page", url: "https://www.facebook.com/pat", degree: 1 },
    { id: "club", name: "Клуб примера", url: "https://www.facebook.com/profile.php?id=123", degree: 1 },
  ];
  const links = [{ source: "first", target: "second" }];
  const meta = { nodes: "3", edges: "2", imported_at: "example" };
  const samplePhoto = Buffer.from([0xff, 0xd8, 0xff, 0xe0]);
  let avatarLoads = 0;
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
      async query(sql, parameters) {
        queries.push(sql);
        if (sql.startsWith("SET TRANSACTION")) return { rows: [] };
        if (sql.includes("to_regclass")) return { rows: [{ nodes: "fb_graph_nodes", edges: "fb_graph_edges", meta: snapshotPresent ? "fb_graph_meta" : null }] };
        if (sql.includes("FROM fb_graph_nodes")) return { rows: parameters ? nodes.filter(node => node.id === parameters[0]) : nodes };
        if (sql.includes("FROM fb_graph_edges")) return { rows: [...links, { source: "club", target: "first" }] };
        if (sql.includes("FROM contact_overrides")) {
          assert.deepEqual(parameters, [accounts.owner.id]);
          assert.match(sql, /image.user_id = contact.user_id/u);
          return { rows: [{
            contact_id: "contact",
            links_json: '[{"url":"https://m.facebook.com/example/"}]',
            avatar_url: "/api/media/example-avatar",
          }] };
        }
        return { rows: Object.entries(meta).map(([key, value]) => ({ key, value })) };
      },
    }),
    async loadAvatar(node) {
      assert.equal(node.id, "first");
      avatarLoads += 1;
      return { body: samplePhoto, mimeType: "image/jpeg" };
    },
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
  assert.deepEqual(await allowed.json(), {
    nodes: [
      { ...nodes[0], degree: 1, photoUrl: "/api/media/example-avatar", avatarPath: "/api/contacts/fb-graph/first/avatar" },
      { ...nodes[1], avatarPath: "/api/contacts/fb-graph/second/avatar" },
    ],
    links,
    meta: { ...meta, nodes: "2", edges: "1" },
  });
  assert.equal(queries[0], "SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
  assert.match(queries[2], /to_jsonb\(node\)->>'photo_url' AS "photoUrl"/u);
  assert.doesNotMatch(queries[2], /\bcommunity\b/u);
  assert.equal(queries.length, 6);

  assert.equal((await fetch(`${endpoint}/first/avatar`)).status, 401);
  assert.equal((await fetch(`${endpoint}/first/avatar`, { headers: { Authorization: "other" } })).status, 403);
  assert.equal((await fetch(`${endpoint}/club/avatar`, { headers: { Authorization: "owner" } })).status, 404);
  assert.equal(avatarLoads, 0);
  const avatar = await fetch(`${endpoint}/first/avatar`, { headers: { Authorization: "owner" } });
  assert.equal(avatar.status, 200);
  assert.equal(avatar.headers.get("cache-control"), "private, no-store");
  assert.equal(avatar.headers.get("content-type"), "image/jpeg");
  assert.deepEqual(Buffer.from(await avatar.arrayBuffer()), samplePhoto);
  assert.equal(avatarLoads, 1);

  snapshotPresent = false;
  queries.length = 0;
  const missing = await fetch(endpoint, { headers: { Authorization: "owner" } });
  assert.equal(missing.status, 404);
  assert.equal(missing.headers.get("cache-control"), "private, no-store");
  assert.equal((await missing.json()).code, "FB_GRAPH_NOT_IMPORTED");
  assert.equal(queries.length, 2);
});

test("saved contact media matches the Facebook identity rather than the displayed name", () => {
  const photo = "/api/media/saved-contact";
  const links = [];
  const nodes = [
    { id: "first", name: "Same Name", url: "https://facebook.com/profile.php?id=123", photoUrl: null },
    { id: "other", name: "Same Name", url: "https://facebook.com/profile.php?id=456" },
    { id: "existing", url: "https://facebook.com/alias", photoUrl: "/api/media/imported" },
    { id: "stale", url: "https://facebook.com/alternate", photoUrl: "https://example.fbcdn.net/old.jpg" },
    { id: "conflict", url: "https://facebook.com/conflict", photoUrl: null },
  ];
  const rows = [
    { contact_id: "contact", avatar_url: photo, links_json: [
      { url: "https://m.facebook.com/people/same-name/123/" },
      { url: "https://example.org/profile.php?id=456" },
      { url: "https://facebook.com/alias" },
      { url: "https://facebook.com/alternate" },
      { url: "https://facebook.com/conflict" },
    ] },
    { contact_id: "second", avatar_url: "/api/media/another", links_json: [{ url: "https://facebook.com/conflict" }] },
  ];
  const visible = reuseSavedFacebookGraphPhotos({ nodes, links }, rows);
  assert.deepEqual(visible.nodes, [
    { ...nodes[0], photoUrl: photo }, nodes[1], nodes[2], { ...nodes[3], photoUrl: photo }, nodes[4],
  ]);
  assert.equal(visible.links, links);
});

test("group URLs and collective labels are omitted without excluding personal profile names", () => {
  const nodes = [
    { id: "person", name: "Pat Page", url: "https://www.facebook.com/profile.php?id=1", degree: 3 },
    { id: "other", name: "Alex Grouper", url: "https://example.com/groups/123", degree: 1 },
    { id: "url", name: "Photography", url: "https://m.facebook.com/groups/weekend/" },
    { id: "share", name: "Books", url: "https://www.facebook.com/share/g/example/" },
    { id: "imported", name: "Studio GROUP", url: "https://www.facebook.com/profile.php?id=2" },
    { id: "page", name: "Poetry Fan-page" },
  ];
  const links = [
    { source: "url", target: "person" },
    { source: "person", target: "imported" },
    { source: "person", target: "other" },
  ];
  const filtered = excludeFacebookGroups({ nodes, links });
  assert.deepEqual(filtered, {
    nodes: [{ ...nodes[0], degree: 1 }, nodes[1]],
    links: [links[2]],
  });
  assert.equal(excludeFacebookGroups(filtered), filtered);
});
