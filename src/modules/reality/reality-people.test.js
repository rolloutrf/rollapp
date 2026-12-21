import assert from "node:assert/strict";
import { test } from "node:test";
import { loadRealityPeople } from "./reality-people.js";

const person = (id) => ({ id, username: id, name: "Участник", avatarUrl: "" });
const viewer = person("viewer");
const guest = { viewer: null, friends: [], next: null };
const first = { viewer, friends: [person("first")], next: "first" };

test("the public scene distinguishes a guest from a viewer without friends", async () => {
  for (const owner of [null, viewer]) {
    const result = await loadRealityPeople(async () => ({ ...guest, viewer: owner }), new AbortController().signal);
    assert.deepEqual(result, { viewer: owner, friends: [] });
  }
});

test("reality uses owner-bound cursors, preserves friend order and strips self and extra fields", async () => {
  const { signal } = new AbortController();
  const requests = [];
  const owners = [];
  const pages = [
    { ...first, viewer: { ...viewer, email: "private@example.test" } },
    { viewer, friends: [person("first"), viewer, person("second_2")], next: "second_2" },
    { viewer, friends: [{ ...person("third-3"), birthday: "2001-02-03" }], next: null },
  ];
  const result = await loadRealityPeople(
    async (path, options) => {
      assert.equal(options.signal, signal);
      requests.push([path, options.accountId]);
      return pages.shift();
    },
    signal,
    (id) => owners.push(id),
  );
  assert.deepEqual(requests, [
    ["/reality", undefined],
    ["/reality?after=first", viewer.id],
    ["/reality?after=second_2", viewer.id],
  ]);
  assert.deepEqual(owners, [viewer.id]);
  assert.deepEqual(result, { viewer, friends: ["first", "second_2", "third-3"].map(person) });
});

test("invalid, looping or mixed-owner pages never return a partial friend list", async () => {
  const other = { viewer: person("other"), friends: [], next: null };
  for (const pages of [
    [null],
    [{}],
    [{ ...guest, viewer: {} }],
    [{ ...guest, friends: [person("stranger")] }],
    [{ ...first, friends: null }],
    [{ ...first, next: undefined }],
    [{ ...first, next: "wrong" }],
    [{ ...first, friends: [person("x&owner=other")], next: "x&owner=other" }],
    [{ ...first, friends: [{ ...person("first"), avatarUrl: 12 }] }],
    [first, guest],
    [first, other],
    [first, first],
    [first, { viewer, friends: [person("second")], next: "second" }, first],
  ]) {
    const responses = [...pages];
    await assert.rejects(loadRealityPeople(async () => responses.shift(), new AbortController().signal));
    assert.equal(responses.length, 0);
  }
});

test("an aborted request cannot publish a late page or start the next one", async () => {
  const controller = new AbortController();
  let calls = 0;
  const result = loadRealityPeople(
    async () => {
      calls++;
      controller.abort();
      return first;
    },
    controller.signal,
    () => assert.fail("obsolete owner"),
  );
  await assert.rejects(result, { name: "AbortError" });
  await assert.rejects(
    loadRealityPeople(async () => {
      calls++;
    }, controller.signal),
    { name: "AbortError" },
  );
  assert.equal(calls, 1);
});

test("failures after the first page propagate and the next load starts clean", async () => {
  const { signal } = new AbortController();
  await assert.rejects(
    loadRealityPeople(async (path) => {
      if (path === "/reality") return first;
      throw new Error("offline");
    }, signal),
    /offline/,
  );
  assert.deepEqual(await loadRealityPeople(async () => guest, signal), { viewer: null, friends: [] });
});
