import assert from "node:assert/strict";
import test from "node:test";
import { CONTACT_GRAPH_FORMAT, facebookProfileKey, matchFacebookFriends, parseContactGraph, parseFacebookFriends } from "./contact-graph.js";

test("matches profile IDs and usernames across Facebook URL variants", () => {
  assert.equal(facebookProfileKey("https://m.facebook.com/profile.php?id=123&ref=share"), "id:123");
  assert.equal(facebookProfileKey("https://www.facebook.com/people/Name/123/"), "id:123");
  assert.equal(facebookProfileKey("https://facebook.com/Example.Person/?ref=share"), "slug:example.person");
  for (const href of ["https://facebook.com.example.org/Person", "https://fake@facebook.com/Person", "https://facebook.com/friends/", "https://facebook.com/profile.php"]) {
    assert.equal(facebookProfileKey(href), "");
  }
});

test("only unambiguous Facebook identity produces a direct edge", () => {
  const friends = parseFacebookFriends({ friends_v2: [
    { name: "Друг 1", href: "https://m.facebook.com/profile.php?id=123" },
    { name: "Только имя" },
    { name: "Повтор", href: "https://facebook.com/duplicate" },
  ] });
  const contact = (id, name, ...urls) => ({ id, name, links: urls.map(url => ({ url })) });
  const result = matchFacebookFriends(friends, [
    contact("a", "Карточка 1", "https://www.facebook.com/123", "https://www.facebook.com/profile.php?id=123"),
    contact("b", "Только имя", "https://www.facebook.com/unverified"),
    contact("c", "Карточка 3", "https://facebook.com/duplicate"),
    contact("d", "Карточка 4", "https://facebook.com/Duplicate?ref=test"),
    contact("e", "Карточка 5", "https://facebook.com/visible"),
  ], ["slug:visible"]);
  assert.deepEqual(result.contacts, [{ id: "a", name: "Карточка 1" }, { id: "e", name: "Карточка 5" }]);
  assert.equal(result.ambiguousProfiles, 1);
  assert.equal(result.archiveProfilesWithUrls, 2);
  assert.equal(result.archiveNameMatches, 1);
});

test("graph files are bound to the intended account and cannot repeat a node", () => {
  const graph = { format: CONTACT_GRAPH_FORMAT, version: 1, ownerId: "owner", contacts: [{ id: "contact", name: "Имя" }] };
  assert.deepEqual(parseContactGraph(graph, "owner"), graph.contacts);
  assert.throws(() => parseContactGraph(graph, "guest"), /другого аккаунта/u);
  assert.throws(() => parseContactGraph({ ...graph, contacts: [...graph.contacts, ...graph.contacts] }, "owner"), /повторяющиеся/u);
  assert.throws(() => parseFacebookFriends({ received_requests_v2: [] }), /Не найден/u);
});
