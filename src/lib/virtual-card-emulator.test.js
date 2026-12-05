import test from "node:test";
import assert from "node:assert/strict";
import { issueVirtualCard, purchaseWithVirtualCard, readVirtualCard } from "./virtual-card-emulator.js";
function setup() {
  const values = new Map();
  const storage = {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
  };
  const input = { ownerId: "owner", isOwner: true, groupTitle: "Машинка", fundraiser: {
    id: "fund", raised: 1000, target: 1000, accepting: false, status: "completed",
    account: { id: "fund", status: "funded", balance: 1000, card: { id: "TEST-fund", provider: "emulator" } },
  } };
  return { storage, input };
}
test("sandbox issues once, isolates owners/funds, preserves purchase balance on reload and repeat", () => {
  const { storage, input } = setup();
  const card = issueVirtualCard(storage, input);
  assert.equal(card.id, "TEST-fund");
  const purchase = { ownerId: "owner", fundraiserId: "fund", merchant: "Магазин", amount: 300, idempotencyKey: "purchase" };
  assert.equal(purchaseWithVirtualCard(storage, purchase).balance, 700);
  assert.equal(purchaseWithVirtualCard(storage, purchase).balance, 700);
  assert.equal(issueVirtualCard(storage, input).id, card.id);
  assert.equal(issueVirtualCard(storage, input).balance, 700);
  assert.equal(readVirtualCard(storage, "other", "fund"), null);
  assert.equal(readVirtualCard(storage, "owner", "other"), null);
  assert.throws(() => purchaseWithVirtualCard(storage, { ...purchase, amount: 301 }), /другой покупки/);
  assert.throws(() => purchaseWithVirtualCard(storage, { ...purchase, amount: 701, idempotencyKey: "two" }), /Недостаточно/);
  assert.equal(readVirtualCard(storage, "owner", "fund").balance, 700);
});
test("sandbox refuses missing/invalid fundraiser or non-owner issue, invalid purchases, corrupt or unavailable storage", () => {
  const { storage, input } = setup();
  assert.throws(() => issueVirtualCard(storage, { ...input, isOwner: false }));
  assert.throws(() => issueVirtualCard(storage, { ...input, fundraiser: null }));
  assert.throws(() => issueVirtualCard(storage, { ...input, fundraiser: { ...input.fundraiser, raised: -1 } }));
  issueVirtualCard(storage, input);
  for (const amount of [0, -1, 1.5, NaN, Infinity]) assert.throws(() => purchaseWithVirtualCard(storage, { ownerId: "owner", fundraiserId: "fund", merchant: "shop", amount, idempotencyKey: "bad" }));
  const broken = { getItem: () => "{}", setItem() { throw new Error("unavailable"); } };
  assert.throws(() => issueVirtualCard(broken, input));
  assert.throws(() => issueVirtualCard({ getItem: () => null, setItem: broken.setItem }, input));
});

test("open and unfunded accounts cannot produce cards; legacy test purchases survive binding to the funded account", () => {
  const { storage, input } = setup();
  const active = { ...input, groupTitle: "Машинка", fundraiser: { ...input.fundraiser, status: "active", raised: 0 } };
  assert.throws(() => issueVirtualCard(storage, active), /зачисления/);
  assert.throws(() => issueVirtualCard(storage, { ...input, fundraiser: { ...input.fundraiser, accepting: true } }), /зачисления/);
  assert.throws(() => issueVirtualCard(storage, { ...input, fundraiser: { ...input.fundraiser, account: undefined } }), /зачисления/);
  assert.equal(readVirtualCard(storage, "owner", "fund"), null);

  storage.setItem("rollapp:virtual-card-sandbox:owner:fund", JSON.stringify({
    version: 1, id: "DEMO-legacy", ownerId: "owner", fundraiserId: "fund", initialBalance: 250, balance: 150,
    purchases: [{ id: "buy", merchant: "shop", amount: 100 }],
  }));
  const updated = issueVirtualCard(storage, input);
  assert.equal(updated.id, "TEST-fund");
  assert.equal(updated.balance, 900);
  assert.deepEqual(issueVirtualCard(storage, input), updated);
});

test("a rejected sandbox storage write leaves the original balance and history intact", () => {
  const { storage, input } = setup();
  issueVirtualCard(storage, input);
  assert.throws(() => purchaseWithVirtualCard({ getItem: storage.getItem, setItem() { throw new Error("quota"); } },
    { ownerId: "owner", fundraiserId: "fund", merchant: "shop", amount: 100, idempotencyKey: "buy" }), /quota/);
  assert.equal(readVirtualCard(storage, "owner", "fund").balance, 1000);
  assert.deepEqual(readVirtualCard(storage, "owner", "fund").purchases, []);
  const corrupt = { getItem: () => JSON.stringify({ ...readVirtualCard(storage, "owner", "fund"), balance: 999 }) };
  assert.throws(() => readVirtualCard(corrupt, "owner", "fund"), /не совпадает/);
});
