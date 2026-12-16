import assert from "node:assert/strict";
import test from "node:test";
import { contactMarkingsFromMeta, originalGraphContactsKey, saveContactMarking } from "./contact-markings.js";

test("the original roster supplies gold unless the contact has an explicit marking", () => {
  const markings = contactMarkingsFromMeta([
    { key: originalGraphContactsKey, value: '["original","cleared","changed"]' },
    { key: "contact-marking:cleared", value: "none" },
    { key: "contact-marking:changed", value: "bronze" },
    { key: "contact-marking:new", value: "silver" },
  ]);
  assert.equal(markings.get("original"), "gold");
  assert.equal(markings.get("cleared"), null);
  assert.equal(markings.get("changed"), "bronze");
  assert.equal(markings.get("new"), "silver");
  assert.equal(markings.get("unknown"), null);
  assert(markings.original.has("cleared"));
});

test("setting and clearing a marking use the same private key", async () => {
  const calls = [];
  const client = { query: async (sql, args) => calls.push({ sql, args }) };
  await saveContactMarking(client, "person", "silver");
  await saveContactMarking(client, "person", null);
  assert.deepEqual(calls.map(call => call.args), [
    ["contact-marking:person", "silver"],
    ["contact-marking:person", "none"],
  ]);
  assert(calls.every(({ sql }) => sql.includes("ON CONFLICT (key) DO UPDATE")));
});
