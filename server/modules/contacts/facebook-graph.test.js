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
  assert.match(queries[4], /key NOT LIKE 'contact:%'/u);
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

test("graph cards resolve a contact exactly and keep the association across edits", async (t) => {
  const app = express();
  app.use(express.json());
  const owner = { id: "bbd4e87d-520b-44c7-8091-d453c771bdbb" };
  const nodes = new Map([
    ["existing", { id: "existing", name: "Imported", url: "https://facebook.com/profile.php?id=123" }],
    ["new", { id: "new", name: "Yet unsaved", url: "https://facebook.com/example" }],
    ["group", { id: "group", name: "Photo Club", url: "https://facebook.com/groups/photo" }],
  ]);
  const contacts = new Map([
    ["same-name", { contact_id: "same-name", name: "Imported", links_json: '[]' }],
    ["matched", { contact_id: "matched", name: "Personal name", links_json: '[{"url":"https://m.facebook.com/people/sample/123/"}]' }],
  ]);
  const associations = new Map();
  const routeQueries = [];
  registerFacebookContactGraph(app, {
    requireAuth(req, res, next) {
      if (!req.get("Authorization")) return res.sendStatus(401);
      req.user = req.get("Authorization") === "owner" ? owner : { id: "other" };
      next();
    },
    requirePrivateSphereOwner: (_req, _res, next) => next(),
    asyncRoute: (handler) => handler,
    loadContact: async (_ownerId, id) => {
      const contact = contacts.get(id);
      return contact && { id, name: contact.name, links: JSON.parse(contact.links_json) };
    },
    transaction: (work) => work({
      async query(sql, args) {
        routeQueries.push(sql);
        if (sql.includes("to_regclass")) return { rows: [{ nodes: "fb_graph_nodes" }] };
        if (sql.includes("FROM fb_graph_nodes")) return { rows: [nodes.get(args[0])].filter(Boolean) };
        if (sql.includes("FROM fb_graph_meta")) {
          assert.equal(args[0], owner.id);
          const linked = contacts.get(associations.get(args[1]));
          return { rows: linked ? [linked] : [] };
        }
        if (sql.includes("FROM contact_overrides")) {
          assert.deepEqual(args, [owner.id]);
          return { rows: [...contacts.values()] };
        }
        if (sql.includes("INSERT INTO contact_overrides")) {
          assert.equal(args[0], owner.id);
          const contact = { contact_id: args[1], name: args[2], links_json: args[8] };
          contacts.set(args[1], contact);
          return { rowCount: 1, rows: [contact] };
        }
        if (sql.includes("INSERT INTO fb_graph_meta")) associations.set(args[0], args[1]);
        return { rows: [] };
      },
    }),
  });
  const server = app.listen(0, "127.0.0.1");
  t.after(() => server.close());
  await new Promise((resolve) => server.once("listening", resolve));
  const endpoint = `http://127.0.0.1:${server.address().port}/api/contacts/fb-graph`;
  const get = (id, account = "owner") => fetch(`${endpoint}/${id}/contact`, { headers: { Authorization: account } });
  const save = (id, contactId, name, account = "owner") => fetch(`${endpoint}/${id}/contact`, {
    method: "POST",
    headers: { Authorization: account, "Content-Type": "application/json" },
    body: JSON.stringify({ contactId, name, avatarUrl: "", company: "", role: "", category: "", status: "", links: [], notes: "" }),
  });

  assert.equal((await get("existing", "other")).status, 403);
  assert.equal((await save("new", null, "Forbidden", "other")).status, 403);
  assert.equal(routeQueries.length, 0);
  assert.equal((await get("group")).status, 404);
  assert.equal((await get("absent")).status, 404);
  assert.equal((await get("existing").then((res) => res.json())).contact.id, "matched");
  contacts.set("duplicate", { contact_id: "duplicate", links_json: '[{"url":"https://facebook.com/profile.php?id=123"}]' });
  assert.equal((await get("existing")).status, 409);
  contacts.delete("duplicate");
  assert.equal((await save("existing", "same-name", "Wrong record")).status, 409);
  assert.equal((await save("existing", "matched", "Changed")).status, 200);
  assert.equal((await get("existing").then((res) => res.json())).contact.name, "Changed");
  assert.equal(contacts.get("same-name").name, "Imported");
  const before = await get("new");
  assert.equal(before.headers.get("cache-control"), "private, no-store");
  assert.deepEqual(await before.json(), { contact: null, draft: { name: "Yet unsaved", links: [{ label: "Facebook", url: "https://facebook.com/example" }] } });
  const created = await save("new", null, "Saved new");
  assert.equal(created.status, 201);
  const { id } = (await created.json()).contact;
  assert.equal((await get("new").then((res) => res.json())).contact.id, id);
  assert.equal((await save("new", null, "Stale create")).status, 409);
  assert.equal(contacts.size, 3);
  assert.equal((await save("new", id, "Updated new")).status, 200);
  assert.equal((await get("new").then((res) => res.json())).contact.name, "Updated new");
  assert(routeQueries.some((sql) => sql.includes("pg_advisory_xact_lock")));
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
