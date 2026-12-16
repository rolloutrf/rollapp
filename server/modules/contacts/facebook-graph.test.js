import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import express from "express";
import { canViewFacebookContactGraph, excludeFacebookGroups, excludeNonPersonFacebookAccounts, facebookOwnerFriendshipsKey, includeFacebookGraphContacts, isOriginalGraphContact, originalGraphContactsKey, projectFacebookGraphContacts, readFacebookContactGraph, registerFacebookContactGraph, reuseSavedFacebookGraphPhotos, unifiedGraphContactsKey } from "./facebook-graph.js";

test("the original contact marker is limited to the reviewed roster and its owner", async () => {
  const owner = "bbd4e87d-520b-44c7-8091-d453c771bdbb";
  let graphPresent = true;
  let reads = 0;
  const query = async (sql, args) => {
    reads += 1;
    if (sql.includes("to_regclass")) return { rows: [{ meta: graphPresent ? "fb_graph_meta" : null }] };
    assert.equal(args[1], originalGraphContactsKey);
    return { rows: [{ marked: args[0] === "reviewed" }] };
  };
  assert.equal(await isOriginalGraphContact(query, "other", "reviewed"), false);
  assert.equal(reads, 0);
  assert.equal(await isOriginalGraphContact(query, owner, "reviewed"), true);
  assert.equal(await isOriginalGraphContact(query, owner, "new-contact"), false);
  graphPresent = false;
  assert.equal(await isOriginalGraphContact(query, owner, "reviewed"), false);
  assert.equal(reads, 5);
});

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
    { id: "museum", name: "City Museum", url: "https://www.facebook.com/profile.php?id=456", degree: 1 },
  ];
  const links = [{ source: "first", target: "second" }];
  const meta = { nodes: "4", edges: "3", imported_at: "example" };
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
        if (sql.includes("FROM fb_graph_nodes")) {
          if (!parameters) return { rows: nodes };
          const [id, includeHidden, hiddenKey] = parameters;
          return { rows: nodes.filter(node => node.id === id && (includeHidden || !Object.hasOwn(meta, hiddenKey))) };
        }
        if (sql.includes("FROM fb_graph_edges")) return { rows: [...links, { source: "club", target: "first" }, { source: "museum", target: "first" }] };
        if (sql.includes("FROM contact_overrides")) {
          assert.deepEqual(parameters, [accounts.owner.id]);
          assert.match(sql, /image.user_id = contact.user_id/u);
          return { rows: [{
            contact_id: "contact",
            links_json: '[{"url":"https://m.facebook.com/example/"}]',
            avatar_url: "/api/media/example-avatar",
          }] };
        }
        if (sql.includes("INSERT INTO fb_graph_meta")) {
          assert.match(sql, /ON CONFLICT \(key\) DO NOTHING/u);
          meta[parameters[0]] = "1";
        }
        return { rows: [
          ...Object.entries(meta).map(([key, value]) => ({ key, value })),
          { key: originalGraphContactsKey, value: '["contact"]' },
          { key: facebookOwnerFriendshipsKey, value: '{"ownerProfiles":["u:example"],"friends":["u:pat"]}' },
        ] };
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
  assert.match(queries[4], /FROM fb_graph_meta/u);
  assert.doesNotMatch(queries[2], /\bcommunity\b/u);
  assert.equal(queries.length, 6);

  assert.equal((await fetch(`${endpoint}/first/avatar`)).status, 401);
  assert.equal((await fetch(`${endpoint}/first/avatar`, { headers: { Authorization: "other" } })).status, 403);
  assert.equal((await fetch(`${endpoint}/club/avatar`, { headers: { Authorization: "owner" } })).status, 404);
  assert.equal((await fetch(`${endpoint}/museum/avatar`, { headers: { Authorization: "owner" } })).status, 404);
  assert.equal(avatarLoads, 0);
  const avatar = await fetch(`${endpoint}/first/avatar`, { headers: { Authorization: "owner" } });
  assert.equal(avatar.status, 200);
  assert.equal(avatar.headers.get("cache-control"), "private, no-store");
  assert.equal(avatar.headers.get("content-type"), "image/jpeg");
  assert.deepEqual(Buffer.from(await avatar.arrayBuffer()), samplePhoto);
  assert.equal(avatarLoads, 1);

  const remove = (id, authorization) => fetch(`${endpoint}/${id}`, {
    method: "DELETE",
    headers: authorization ? { Authorization: authorization } : {},
  });
  assert.equal((await remove("first")).status, 401);
  assert.equal((await remove("first", "other")).status, 403);
  assert.equal((await remove("club", "owner")).status, 404);
  assert.equal((await remove("absent", "owner")).status, 404);
  assert(!Object.hasOwn(meta, "hidden:first"));
  const removed = await remove("first", "owner");
  assert.equal(removed.status, 200);
  assert.equal(removed.headers.get("cache-control"), "private, no-store");
  assert.equal((await remove("first", "owner")).status, 200);
  const remaining = await fetch(endpoint, { headers: { Authorization: "owner" } }).then((res) => res.json());
  assert.deepEqual(remaining.nodes.map(({ id, degree }) => [id, degree]), [["second", 0]]);
  assert.deepEqual(remaining.links, []);
  assert.deepEqual(remaining.meta, { nodes: "1", edges: "0", imported_at: "example" });
  for (const resource of ["contact", "avatar"]) {
    assert.equal((await fetch(`${endpoint}/first/${resource}`, { headers: { Authorization: "owner" } })).status, 404);
  }
  assert.equal(avatarLoads, 1);
  assert.equal(nodes.length, 4);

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
    ["company", { id: "company", name: "Sample", url: "https://facebook.com/pages/Sample/456" }],
  ]);
  const contacts = new Map([
    ["same-name", { contact_id: "same-name", name: "Imported", links_json: '[]' }],
    ["matched", { contact_id: "matched", name: "Personal name", links_json: '[{"url":"https://m.facebook.com/people/sample/123/"}]' }],
  ]);
  const associations = new Map();
  const hidden = new Set();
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
        if (sql.includes("FROM contact_overrides") && sql.includes("contact_id=$2 AND deleted_at IS NULL")) {
          assert.equal(args[0], owner.id);
          return { rows: args[2] || !hidden.has(args[3]) ? [contacts.get(args[1])].filter(Boolean) : [] };
        }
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
        if (sql.includes("INSERT INTO fb_graph_meta")) {
          if (args[0].startsWith("hidden:")) hidden.add(args[0]);
          else associations.set(args[0], args[1]);
        }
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
  assert.equal((await get("company")).status, 404);
  assert.equal((await save("company", null, "Company")).status, 404);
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
  const contactNodeId = encodeURIComponent("contact-card:same-name");
  assert.equal((await get(contactNodeId, "other")).status, 403);
  assert.equal((await get(contactNodeId).then((res) => res.json())).contact.id, "same-name");
  assert.equal((await save(contactNodeId, "matched", "Wrong record")).status, 409);
  assert.equal((await save(contactNodeId, "same-name", "Existing updated")).status, 200);
  assert.equal(contacts.get("same-name").name, "Existing updated");
  assert.equal(associations.has("contact:contact-card:same-name"), false);
  assert.equal((await fetch(`${endpoint}/${contactNodeId}`, { method: "DELETE", headers: { Authorization: "owner" } })).status, 200);
  assert.equal((await get(contactNodeId)).status, 404);
  assert(contacts.has("same-name"));
  assert(routeQueries.some((sql) => sql.includes("pg_advisory_xact_lock")));
});

test("contacts join the graph without duplicating imported, hidden or ambiguous people", () => {
  const profile = (name) => `https://www.facebook.com/${name}`;
  const imported = [
    { id: "1", sourceKey: "existing", name: "Imported Name", url: profile("example"), degree: 2 },
    { id: "2", sourceKey: "hidden", name: "Previously Hidden", url: profile("hidden"), degree: 1 },
    { id: "3", sourceKey: "bound", name: "Алексей Иванов", url: profile("ivanov"), degree: 1 },
  ];
  const edges = [{ source: "1", target: "2" }, { source: "1", target: "3" }];
  const row = (contact_id, name, url, avatar_url) => ({ contact_id, name, links_json: url ? [{ url }] : [], avatar_url });
  const contacts = [
    { ...row("exact", "Real Name", "https://m.facebook.com/example/"), company: "Studio", favorite: true },
    row("old-hidden", "Former Alias", profile("hidden")),
    { ...row("linked", "Edited Name", profile("alternate-username")), category: "Design" },
    row("possible", "Иванов  Алексей", profile("other-ivanov")),
    { ...row("new", "Saved Contact", null, "/api/media/existing"), category: "Product", favorite: true },
    row("handle", "Another Contact", profile("yet-unimported")),
    row("removed", "Manually Removed", null),
    row("page", "Клуб примера", null),
    row("duplicate-a", "Duplicate One", profile("shared")),
    row("duplicate-b", "Duplicate Two", profile("shared")),
    row("same-name", "Saved Contact", null),
    { ...row("deleted", "Deleted Card", null), deleted_at: "2026-12-01T00:00:00Z" },
  ];
  const exclusions = new Set(["hidden", "contact-card:removed"]);
  const result = includeFacebookGraphContacts(
    { nodes: imported, links: edges, meta: { nodes: "3", edges: "2" } },
    contacts, exclusions, [{ key: "bound", contactId: "linked" }],
  );
  assert.equal(result.addedContacts, 3);
  assert.deepEqual(result.pendingContacts, ["duplicate-b", "possible", "same-name"]);
  assert.deepEqual(result.graph.nodes.map(({ id, degree }) => [id, degree]), [
    ["1", 1], ["3", 1], ["contact-card:duplicate-a", 0], ["contact-card:handle", 0], ["contact-card:new", 0],
  ]);
  assert.equal(result.graph.nodes[4].photoUrl, "/api/contacts/new/avatar");
  assert.equal(result.graph.nodes[4].url, null);
  assert.equal(result.graph.nodes[3].url, profile("yet-unimported"));
  assert.deepEqual(result.graph.nodes.map((node) => node.contactFilters), [
    { company: "Studio", category: "", favorite: true },
    { company: "", category: "Design", favorite: false },
    undefined,
    undefined,
    { company: "", category: "Product", favorite: true },
  ]);
  assert.deepEqual(result.graph.links, [edges[1]]);
  assert.deepEqual(result.graph.meta, { nodes: "5", edges: "1" });
});

test("verified owner friendships join both rosters without duplicating, guessing, or exposing hidden participants", () => {
  const node = (id, name, profile) => ({ id, name, url: `https://www.facebook.com/${profile}`, degree: 0 });
  const nodes = [
    node("owner", "Graph Owner", "owner"),
    node("edit", "Редактировать профиль", "profile.php?id=123"),
    node("existing", "Existing Friend", "existing"),
    node("added", "Added Friend", "added"),
    node("hidden", "Hidden Friend", "hidden"),
    node("ambiguous-one", "Ambiguous One", "shared"),
    node("ambiguous-two", "Ambiguous Two", "shared"),
  ];
  const existing = { source: "existing", target: "owner" };
  const snapshot = {
    nodes,
    links: [existing, { source: "edit", target: "existing" }],
    meta: { nodes: "7", edges: "2" },
  };
  const contacts = [
    { contact_id: "only", name: "Contact Only", links_json: [{ url: "https://m.facebook.com/contactcard" }] },
    { contact_id: "other", name: "Unconfirmed Contact", links_json: [{ url: "https://facebook.com/unconfirmed" }] },
  ];
  const { graph } = includeFacebookGraphContacts(snapshot, contacts, new Set(["hidden"]), [], {
    ownerProfiles: ["id:123", "u:owner"],
    friends: ["u:owner", "u:existing", "u:added", "u:added", "u:hidden", "u:shared", "u:contactcard", "u:absent"],
  });
  assert.deepEqual(graph.links, [
    existing,
    { source: "owner", target: "added" },
    { source: "owner", target: "contact-card:only" },
  ]);
  assert.deepEqual(Object.fromEntries(graph.nodes.map(({ id, degree }) => [id, degree])), {
    owner: 3, existing: 1, added: 1, "ambiguous-one": 0, "ambiguous-two": 0,
    "contact-card:only": 1, "contact-card:other": 0,
  });
  assert.deepEqual(graph.meta, { nodes: "7", edges: "3" });
});

test("the owner can project verified local friendships onto cards without writing the graph", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "rollapp-owner-friends-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const ownerFriendshipsFile = join(directory, "roster.json");
  const ownerId = "bbd4e87d-520b-44c7-8091-d453c771bdbb";
  await writeFile(ownerFriendshipsFile, JSON.stringify({
    ownerProfiles: ["u:owner"], friends: ["id:123", "id:123", "u:shared", "u:missing"],
  }));
  const contact = (id, name, path) => ({
    contact_id: id, name, links_json: [{ url: `https://www.facebook.com/${path}` }],
  });
  const contactRows = [
    contact("owner", "Graph Owner", "owner"),
    contact("friend", "Direct Friend", "people/Direct-Friend/123"),
    contact("shared-a", "Shared One", "shared"),
    contact("shared-b", "Shared Two", "shared"),
    contact("other", "Other Person", "other"),
  ];
  const meta = [{ key: unifiedGraphContactsKey, value: ownerId }];
  const client = {
    query(sql) {
      if (sql.includes("to_regclass")) return { rows: [{ nodes: "nodes", edges: "edges", meta: "meta" }] };
      if (sql.includes("FROM fb_graph_nodes")) return { rows: [
        { id: "owner-node", name: "Graph Owner", url: "https://www.facebook.com/owner" },
      ] };
      if (sql.includes("FROM fb_graph_edges")) return { rows: [] };
      assert.match(sql, /^SELECT key, value FROM fb_graph_meta$/u);
      return { rows: meta };
    },
  };

  const options = { contactRows, ownerFriendshipsFile };
  const graph = await readFacebookContactGraph(client, ownerId, options);
  assert.equal(graph.ownerId, "owner-node");
  assert.deepEqual(graph.links, [{ source: "owner-node", target: "contact-card:friend" }]);
  assert.equal(graph.nodes.find(node => node.contactId === "friend").degree, 1);
  assert.deepEqual(graph.meta, { nodes: "5", edges: "1" });
  assert.deepEqual((await readFacebookContactGraph(client, "other-account", options)).links, []);
  meta.push({
    key: facebookOwnerFriendshipsKey,
    value: JSON.stringify({ ownerProfiles: ["u:owner"], friends: ["u:other"] }),
  });
  assert.deepEqual((await readFacebookContactGraph(client, ownerId, options)).links, [
    { source: "owner-node", target: "contact-card:other" },
  ]);
});

test("the owner can create an undirected manual link once between visible participants", async (t) => {
  const ownerId = "bbd4e87d-520b-44c7-8091-d453c771bdbb";
  const nodes = [
    { id: "one", name: "Первый участник", url: "https://facebook.com/first" },
    { id: "three", name: "Третий участник", url: "https://facebook.com/third" },
  ];
  const contactRows = [
    { contact_id: "a", name: "Первый участник", links_json: [{ url: nodes[0].url }] },
    { contact_id: "b", name: "Второй участник", links_json: [] },
    { contact_id: "c", name: "Третий участник", links_json: [{ url: nodes[1].url }] },
  ];
  const meta = new Map([[unifiedGraphContactsKey, ownerId]]);
  let reads = 0;
  let insertions = 0;
  const app = express();
  app.use(express.json());
  registerFacebookContactGraph(app, {
    requireAuth(req, res, next) {
      const account = req.get("Authorization");
      if (!account) return res.sendStatus(401);
      req.user = { id: account === "owner" ? ownerId : "other" };
      next();
    },
    requirePrivateSphereOwner(req, res, next) {
      if (req.query.owner) return res.sendStatus(403);
      next();
    },
    asyncRoute: handler => (req, res, next) => handler(req, res).catch(next),
    transaction: callback => callback({
      async query(sql, args) {
        reads += 1;
        if (sql.startsWith("SET TRANSACTION")) return { rows: [] };
        if (sql.includes("to_regclass")) return { rows: [{ nodes: true, edges: true, meta: true }] };
        if (sql.includes("FROM fb_graph_nodes")) return { rows: nodes };
        if (sql.includes("FROM fb_graph_edges")) return { rows: [{ source: "one", target: "three" }] };
        if (sql.includes("FROM contact_overrides")) {
          assert.deepEqual(args, [ownerId]);
          return { rows: contactRows };
        }
        if (sql.startsWith("SELECT key, value")) return { rows: [...meta].map(([key, value]) => ({ key, value })) };
        assert.match(sql, /^INSERT INTO fb_graph_meta .*ON CONFLICT \(key\) DO NOTHING$/u);
        assert.match(args[0], new RegExp(`^manual-link:${ownerId}:[a-f0-9]{64}$`, "u"));
        assert.deepEqual(JSON.parse(args[1]), ["contact-card:a", "contact-card:b"]);
        if (!meta.has(args[0])) {
          meta.set(args[0], args[1]);
          insertions += 1;
        }
        return { rows: [] };
      },
    }),
  });
  const server = app.listen(0, "127.0.0.1");
  t.after(() => server.close());
  await new Promise(resolve => server.once("listening", resolve));
  const endpoint = `http://127.0.0.1:${server.address().port}/api/contacts/fb-graph`;
  const post = (source, target, account, suffix = "") => fetch(`${endpoint}/links${suffix}`, {
    method: "POST", headers: { "Content-Type": "application/json", ...(account && { Authorization: account }) },
    body: JSON.stringify({ source, target }),
  });
  const getGraph = async () => (await fetch(endpoint, { headers: { Authorization: "owner" } })).json();

  assert.equal((await post("one", "contact-card:b")).status, 401);
  assert.equal((await post("one", "contact-card:b", "other")).status, 403);
  assert.equal((await post("one", "contact-card:b", "owner", "?owner=other")).status, 403);
  assert.equal((await post("one", "one", "owner")).status, 400);
  assert.equal(reads, 0);
  assert.equal((await post("one", "unknown", "owner")).status, 404);
  assert.equal((await post("one", "three", "owner")).status, 200);
  assert.equal(insertions, 0);
  const requests = await Promise.all([
    post("one", "contact-card:b", "owner"),
    post("contact-card:b", "one", "owner"),
  ]);
  assert(requests.every(response => response.ok));
  assert.equal(insertions, 1);
  const graph = await getGraph();
  assert.deepEqual(graph.links, [
    { source: "one", target: "three" }, { source: "one", target: "contact-card:b", kind: "manual" },
  ]);
  assert.deepEqual(graph.nodes.map(node => node.degree), [2, 1, 1]);
  assert.deepEqual(graph.meta, { nodes: "3", edges: "2" });
  contactRows.splice(1, 1);
  assert.deepEqual((await getGraph()).links, [{ source: "one", target: "three" }]);
});

test("a unified graph projects every saved card and only saved cards", () => {
  const profile = (name) => `https://www.facebook.com/${name}`;
  const raw = [
    { id: "one", name: "Imported Name", url: profile("first") },
    { id: "alias", name: "Old Alias", url: profile("former") },
    { id: "two", name: "Other Profile", url: profile("second") },
    { id: "removed", name: "Deleted Profile", url: profile("removed") },
    { id: "missing", name: "Draft Profile", url: profile("missing") },
    { id: "hidden", name: "Hidden Link", url: profile("hidden") },
  ];
  const snapshot = {
    nodes: raw,
    links: [
      { source: "one", target: "two" }, { source: "two", target: "alias" },
      { source: "alias", target: "one" }, { source: "one", target: "removed" },
      { source: "one", target: "missing" }, { source: "one", target: "hidden" },
    ],
    meta: { nodes: "6", edges: "6" },
  };
  const row = (id, name, url) => ({ contact_id: id, name, links_json: url ? [{ url }] : [] });
  const contacts = [
    row("first", "Edited Name", profile("former")),
    row("second", "Other Profile", profile("second")),
    { ...row("deleted", "Deleted Profile", profile("removed")), deleted_at: "2026-12-14T00:00:00Z" },
    row("hidden-card", "Hidden Link", profile("hidden")),
    row("namesake", "Edited Name", null),
    row("organization", "Клуб примера", null),
    row("reviewed-card", "Example Studio", null),
    row("page", "Think with Google", profile("thinkwithgoogleru")),
    row("reviewed-page", "Renamed Page", profile("reviewed-page")),
    row("personal-name", "Think with Google", profile("personal-name")),
  ];
  const graph = projectFacebookGraphContacts(snapshot, contacts, new Set(["hidden", "contact-card:namesake"]), [
    { key: "one", contactId: "first" }, { key: "removed", contactId: "deleted" },
  ], undefined, new Set(["u:reviewed-page", "contact-card:reviewed-card"]));
  assert.deepEqual(graph.nodes.map(({ id, contactId, name, degree }) => [id, contactId, name, degree]), [
    ["one", "first", "Edited Name", 1],
    ["two", "second", "Other Profile", 1],
    ["contact-card:hidden-card", "hidden-card", "Hidden Link", 0],
    ["contact-card:namesake", "namesake", "Edited Name", 0],
    ["contact-card:organization", "organization", "Клуб примера", 0],
    ["contact-card:personal-name", "personal-name", "Think with Google", 0],
  ]);
  assert.deepEqual(graph.links, [{ source: "one", target: "two" }]);
  assert.deepEqual(graph.meta, { nodes: "6", edges: "1" });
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

test("only reviewed profiles, organizations and explicit Facebook page routes are omitted", () => {
  const nodes = [
    { id: "1", name: "Alex Official", url: "https://www.facebook.com/alex.official", degree: 4 },
    { id: "2", name: "Наталия", url: "https://www.facebook.com/profile.php?id=456", degree: 1 },
    { id: "3", name: "Acme", sourceKey: "reviewed-brand", url: "https://www.facebook.com/acme", degree: 1 },
    { id: "4", name: "Acme", sourceKey: "unconfirmed", url: "https://www.facebook.com/other", degree: 1 },
    { id: "5", name: "City Choir", url: "https://www.facebook.com/pg/choir", degree: 1 },
    { id: "6", name: "City University", url: "https://www.facebook.com/university", degree: 1 },
  ];
  const links = [
    { source: "1", target: "2" }, { source: "1", target: "3" },
    { source: "1", target: "5" }, { source: "1", target: "6" },
  ];
  const result = excludeNonPersonFacebookAccounts({ nodes, links }, new Set(["reviewed-brand"]));
  assert.deepEqual(result.nodes, [{ ...nodes[0], degree: 1 }, nodes[1], { ...nodes[3], degree: 0 }]);
  assert.deepEqual(result.links, [links[0]]);
  assert.deepEqual(nodes.map(({ degree }) => degree), [4, 1, 1, 1, 1, 1]);
});
