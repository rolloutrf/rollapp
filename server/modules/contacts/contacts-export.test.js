import assert from "node:assert/strict";
import test from "node:test";
import express from "express";
import { registerContactsExport } from "./contacts-export.js";
import { originalGraphContactsKey, unifiedGraphContactsKey } from "./facebook-graph.js";

test("only the owner can download an unpaginated address book with its graph", async t => {
  const owner = { id: "bbd4e87d-520b-44c7-8091-d453c771bdbb", username: "owner" };
  const other = { id: "other-user", username: "other" };
  const notes = "Личная заметка\nВторая строка";
  const contacts = Array.from({ length: 145 }, (_, i) => ({
    contact_id: `contact-${i}`, name: `Контакт ${i}`, company: "Студия",
    favorite: i === 0, links_json: i === 0 ? [{ label: "Facebook", url: "https://facebook.com/koloskof" }] : [],
    notes: i === 0 ? notes : "",
  }));
  contacts.push({
    contact_id: "excluded", name: "Тестовая группа",
    links_json: [{ label: "Facebook", url: "https://facebook.com/groups/123" }],
  });
  let graphAvailable = true;
  const queries = [];
  const app = express();

  registerContactsExport(app, {
    requireAuth(req, res, next) {
      req.user = new Map([["owner", owner], ["other", other]]).get(req.get("Authorization"));
      if (req.user) next();
      else res.sendStatus(401);
    },
    requireSphereReadAccess(sphere, section) {
      assert.deepEqual([sphere, section], ["career", "contacts"]);
      return (req, res, next) => {
        req.sphereViewer = req.user;
        if (req.query.owner === "owner") req.user = owner;
        next();
      };
    },
    asyncRoute: handler => (req, res, next) => handler(req, res).catch(next),
    transaction: callback => callback({
      async query(sql, args) {
        queries.push(sql);
        if (sql.startsWith("SET TRANSACTION")) return { rows: [] };
        if (sql.includes("FROM contact_overrides")) {
          assert.match(sql, /contact\.deleted_at IS NULL/u);
          assert.match(sql, /image\.user_id=contact\.user_id/u);
          assert.doesNotMatch(sql, /LIMIT/u);
          return { rows: args[0] === owner.id ? contacts : [] };
        }
        if (sql.includes("to_regclass")) return { rows: [{ nodes: graphAvailable, edges: true, meta: true }] };
        if (sql.includes("FROM fb_graph_nodes")) return { rows: [
          { id: "first", name: "Graph Owner", url: "https://facebook.com/koloskof" },
          { id: "second", name: "Second Friend", url: "https://facebook.com/secondfriend" },
          { id: "hidden", name: "Hidden Friend", url: "https://facebook.com/hiddenfriend" },
        ] };
        if (sql.includes("FROM fb_graph_edges")) return { rows: [
          { source: "first", target: "second" }, { source: "second", target: "hidden" },
        ] };
        if (sql.includes("FROM fb_graph_meta")) return { rows: [
          { key: unifiedGraphContactsKey, value: owner.id },
          { key: originalGraphContactsKey, value: '["contact-0"]' },
          { key: "contact-marking:contact-1", value: "bronze" },
          { key: "contact:second", value: "contact-1" },
          { key: "contact:hidden", value: "contact-2" },
          { key: "hidden:hidden", value: "1" },
        ] };
        throw new Error("Unexpected export query");
      },
    }),
  });

  const server = app.listen(0, "127.0.0.1");
  t.after(() => server.close());
  await new Promise(resolve => server.once("listening", resolve));
  const endpoint = `http://127.0.0.1:${server.address().port}/api/contacts/export`;

  assert.equal((await fetch(endpoint)).status, 401);
  assert.equal((await fetch(`${endpoint}?owner=owner`, { headers: { Authorization: "other" } })).status, 403);
  assert.deepEqual(queries, []);

  const response = await fetch(`${endpoint}?pageSize=1&search=absent&favorite=true`, { headers: { Authorization: "owner" } });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.match(response.headers.get("content-disposition"), /attachment; filename="rollapp-contacts\.json"/u);
  const snapshot = await response.json();
  assert.equal(snapshot.format, "rollapp-contacts-export");
  assert.equal(snapshot.version, 1);
  assert(Number.isFinite(Date.parse(snapshot.exportedAt)));
  assert.equal(snapshot.contacts.length, 145);
  assert.equal(snapshot.contacts[0].notes, notes);
  assert.equal(snapshot.contacts[0].favorite, true);
  assert.equal(snapshot.contacts[0].marking, "gold");
  assert.equal(snapshot.contacts[1].marking, "bronze");
  assert.equal(snapshot.contacts[2].marking, null);
  assert.equal(snapshot.graph.nodes[0].marking, "gold");
  assert.equal(snapshot.graph.nodes[1].marking, "bronze");
  assert.equal(snapshot.contacts[0].links[0].url, "https://facebook.com/koloskof");
  assert.equal(snapshot.contacts[144].id, "contact-144");
  assert.deepEqual(new Set(snapshot.graph.nodes.map(node => node.contactId)), new Set(snapshot.contacts.map(contact => contact.id)));
  assert.deepEqual(snapshot.graph.nodes.slice(0, 3).map(({ id, degree }) => [id, degree]), [
    ["first", 1], ["second", 1], ["contact-card:contact-2", 0],
  ]);
  assert.deepEqual(snapshot.graph.links, [{ source: "first", target: "second" }]);
  assert.equal(snapshot.graph.ownerId, "first");
  assert.equal(queries[0], "SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
  assert.equal(queries.filter(sql => sql.includes("FROM contact_overrides")).length, 1);
  assert.equal(queries.some(sql => /\b(INSERT|UPDATE|DELETE)\b/u.test(sql)), false);

  queries.length = 0;
  const responseWithoutGraph = await fetch(endpoint, { headers: { Authorization: "other" } });
  assert.equal(responseWithoutGraph.status, 200);
  const own = await responseWithoutGraph.json();
  assert.deepEqual(own.contacts, []);
  assert.equal(own.graph, null);
  assert.equal(queries.length, 2);

  graphAvailable = false;
  const unavailable = await fetch(endpoint, { headers: { Authorization: "owner" } });
  assert.equal(unavailable.status, 404);
  assert.equal((await unavailable.json()).code, "FB_GRAPH_NOT_IMPORTED");
  assert.equal(unavailable.headers.get("content-disposition"), null);
});
