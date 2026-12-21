import assert from "node:assert/strict";
import { test } from "node:test";
import { registerRealityRoute } from "./reality.js";

const owner = {
  id: "owner", username: "owner", name: "Владелец", avatar_url: "/api/media/avatar",
  disk_profile_head: "private-revision", email: "owner@example.test", mood_level: 4,
};
const viewer = { id: "owner", username: "owner", name: "Владелец", avatarUrl: "/api/media/avatar" };

async function request(user, params = {}, rows = []) {
  const result = { status: 200, headers: {}, calls: [] };
  let get;
  registerRealityRoute({
    get(path, handler) { assert.equal(path, "/api/reality"); get = handler; },
  }, {
    asyncRoute: handler => handler,
    query: async (sql, args) => { result.calls.push({ sql, args }); return { rows }; },
  });
  await get({ user, query: params }, {
    set(name, value) { result.headers[name] = value; },
    vary(value) { result.headers.Vary = value; },
    status(code) { result.status = code; return this; },
    json(value) { result.body = value; },
  });
  assert.deepEqual(result.headers, { "Cache-Control": "private, no-store", Vary: "Cookie" });
  return result;
}

test("the public scene returns no identity or social data for a guest", async () => {
  for (const user of [null, undefined]) {
    const guest = await request(user);
    assert.equal(guest.status, 200);
    assert.deepEqual(guest.body, { viewer: null, friends: [], next: null });
    assert.equal(guest.calls.length, 0);
  }
});

test("reality rejects owner overrides, custom limits and malformed cursors before any query", async () => {
  for (const params of [
    { owner: "other" }, { userId: "other" }, { limit: "500" },
    { after: "" }, { after: ["a", "b"] }, { after: "a b" }, { after: "a".repeat(101) },
  ]) {
    const result = await request(owner, params);
    assert.equal(result.status, 400);
    assert.equal(result.calls.length, 0);
  }
});

test("only reciprocal follows of the active viewer qualify, excluding the viewer before paging", async () => {
  const result = await request(owner);
  assert.deepEqual(result.body, { viewer, friends: [], next: null });
  assert.equal(result.calls.length, 1);
  const [{ sql, args }] = result.calls;
  assert.deepEqual(args, [owner.id, null, 49]);
  assert.match(sql, /^SELECT u\.id,u\.name,u\.username,u\.avatar_url\s+FROM follows outgoing/);
  assert.match(sql, /JOIN follows incoming ON incoming\.follower_id=outgoing\.following_id AND incoming\.following_id=\$1/);
  assert.match(sql, /JOIN users u ON u\.id=outgoing\.following_id/);
  assert.match(sql, /WHERE outgoing\.follower_id=\$1 AND outgoing\.following_id<>\$1/);
  assert.match(sql, /\(\$2::text IS NULL OR outgoing\.following_id>\$2\)\s+ORDER BY outgoing\.following_id LIMIT \$3$/);
});

test("pages expose only four profile fields and resume after the last returned friend", async () => {
  const rows = Array.from({ length: 49 }, (_, index) => {
    const id = "friend-" + String(index + 1).padStart(2, "0");
    return { id, username: id, name: "Друг", avatar_url: "", birthday: "1990-01-01", email: "private@example.test" };
  });
  const first = await request(owner, {}, rows);
  assert.equal(first.status, 200);
  assert.deepEqual(first.body.viewer, viewer);
  assert.deepEqual(first.body.friends, rows.slice(0, 48).map(({ id, username, name }) => ({ id, username, name, avatarUrl: "" })));
  assert.equal(first.body.next, "friend-48");
  const last = await request(owner, { after: first.body.next }, rows.slice(48));
  assert.deepEqual(last.calls[0].args, [owner.id, "friend-48", 49]);
  assert.deepEqual(last.body, {
    viewer, friends: [{ id: "friend-49", name: "Друг", username: "friend-49", avatarUrl: "" }], next: null,
  });
  assert.equal((await request(owner, {}, rows.slice(0, 48))).body.next, null);
});
