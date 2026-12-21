import assert from "node:assert/strict";
import test from "node:test";
import { friendsPerView, sceneCast } from "./participants.js";

test("the guest composition and a signed-in viewer without friends are distinct", () => {
  assert.deepEqual(sceneCast(null, [], null, "auto").members, []);
  assert.deepEqual(sceneCast({ id: "self" }, [], null, "auto").members, [{ id: "self", gender: null }]);
});
test("group pages include every mutual friend exactly once and keep the selection beside the viewer", () => {
  const viewer = { id: "owner" };
  const friends = Array.from({ length: 109 }, (_, i) => ({ id: String(i) }));
  const reached = [];
  for (let offset = 0; offset < friends.length; offset += friendsPerView) {
    const selected = friends[Math.min(offset + 2, friends.length - 1)].id;
    const { members, page, pages } = sceneCast(viewer, friends, selected, "female");
    assert.equal(page, offset / friendsPerView);
    assert.equal(pages, 22);
    assert.equal(members[0].id, viewer.id);
    assert.equal(members[0].gender, "female");
    assert.equal(members[1].id, selected);
    assert(members.length <= 6);
    reached.push(...members.slice(1).map((p) => p.id));
  }
  assert.deepEqual(reached.sort(), friends.map((p) => p.id).sort());
  assert.equal(sceneCast(viewer, friends, "removed", "auto").members[1].id, "0");
});
