import test from "node:test";
import assert from "node:assert/strict";
import { createPresence } from "./presence.js";

test("only recent foreground heartbeats count, including another device on the same account", () => {
  let time = 0;
  const p = createPresence(() => time);
  assert.equal(p.online("one"), false);
  p.touch("one");
  assert.equal(p.online("one"), true);
  assert.equal(p.online("two"), false);
  time += 30_000;
  p.touch("one");
  time += 15_000;
  p.touch("two");
  assert.equal(p.online("one"), true);
  time += 30_000;
  assert.equal(p.online("one"), false);
  assert.equal(p.online("two"), true);
});
