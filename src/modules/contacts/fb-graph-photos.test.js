import assert from "node:assert/strict";
import test from "node:test";
import { filteredPhoto, graphPhotoLoader } from "./fb-graph-photos.js";

test("filters use cached photos without changing the full graph or requesting live lookups", () => {
  const node = { contactId: "a:b", avatarPath: "/api/contacts/a%3Ab/avatar" };
  assert.equal(filteredPhoto(node).photoUrl, node.avatarPath);
  assert.equal(node.photoUrl, undefined);
  assert.equal(filteredPhoto({ ...node, photoUrl: "/saved" }).photoUrl, "/saved");
  assert.equal(filteredPhoto({ ...node, avatarPath: "/api/contacts/fb-graph/a/avatar" }).photoUrl, undefined);
});

test("graph starts immediately, deduplicates and drops pending work on filter change", t => {
  const original = globalThis.Image;
  t.after(() => { if (original) globalThis.Image = original; else delete globalThis.Image; });
  globalThis.Image = class { removeAttribute() { this.src = undefined; } };
  let paints = 0;
  const loader = graphPhotoLoader(() => paints++, 1);
  const first = loader.get("a");
  assert.equal(first.src, "a");
  assert.equal(loader.get("a"), first);
  const second = loader.get("b");
  const third = loader.get("c");
  const last = loader.get("d");
  assert.equal(second.src, undefined);
  first.onerror();
  assert.equal(second.src, "b");
  second.onload();
  assert.equal(paints, 2);
  assert.equal(third.src, "c");
  loader.dispose();
  assert.equal(third.src, undefined);
  assert.equal(last.src, undefined);
  assert.equal(third.onload, null);
});
