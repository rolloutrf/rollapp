import assert from "node:assert/strict";
import test from "node:test";
import { verifyGiftCardSchema } from "./gift-cards-schema.js";

const columns = [
  ["business_gift_cards", "id", "text", true],
  ["business_gift_cards", "business_id", "text", true],
  ["business_gift_cards", "creator_id", "text", true],
  ["business_gift_cards", "owner_id", "text", true],
  ["business_gift_cards", "balance", "bigint", true],
  ["business_gift_cards", "issue_key", "uuid", true],
  ["business_gift_cards", "created_at", "timestamp with time zone", true],
  ["business_gift_card_events", "id", "text", true],
  ["business_gift_card_events", "card_id", "text", true],
  ["business_gift_card_events", "actor_id", "text", true],
  ["business_gift_card_events", "kind", "text", true],
  ["business_gift_card_events", "amount", "bigint", true],
  ["business_gift_card_events", "recipient_id", "text", false],
  ["business_gift_card_events", "request_key", "uuid", true],
  ["business_gift_card_events", "purchase", "jsonb", false],
  ["business_gift_card_events", "purchase_id", "text", false],
  ["business_gift_card_events", "created_at", "timestamp with time zone", true],
].map(([relation, column, type, notNull]) => ({ relation, column, type, notNull }));

const indexes = [
  { relation: "business_gift_cards", columns: ["id"], primary: true, predicate: null },
  { relation: "business_gift_cards", columns: ["creator_id", "issue_key"], primary: false, predicate: null },
  { relation: "business_gift_card_events", columns: ["id"], primary: true, predicate: null },
  { relation: "business_gift_card_events", columns: ["actor_id", "request_key"], primary: false, predicate: null },
  { relation: "business_gift_card_events", columns: ["purchase_id"], primary: false, predicate: "(kind = 'refund'::text)" },
];

const references = [
  ["business_gift_cards", ["business_id"], "users", ["id"]],
  ["business_gift_cards", ["creator_id"], "users", ["id"]],
  ["business_gift_cards", ["owner_id"], "users", ["id"]],
  ["business_gift_card_events", ["card_id"], "business_gift_cards", ["id"]],
  ["business_gift_card_events", ["actor_id"], "users", ["id"]],
  ["business_gift_card_events", ["recipient_id"], "users", ["id"]],
  ["business_gift_card_events", ["purchase_id"], "business_gift_card_events", ["id"]],
].map(([relation, columns, targetRelation, targetColumns]) => ({ relation, columns, targetRelation, targetColumns }));

const checks = [
  { relation: "business_gift_cards", definition: "CHECK (((balance >= 0) AND (balance <= 1000000000)))" },
  { relation: "business_gift_card_events", definition: "CHECK ((kind = ANY (ARRAY['topup'::text, 'send'::text, 'spend'::text, 'refund'::text])))" },
  { relation: "business_gift_card_events", definition: "CHECK (((amount >= 0) AND (amount <= 1000000000)))" },
];

function client({ tables = { cards: true, events: true }, currentColumns = columns, currentIndexes = indexes,
  currentReferences = references, currentChecks = checks, calls = [] } = {}) {
  return { async query(sql) {
    calls.push(sql);
    if (sql.includes("to_regclass('business_gift_cards')")) return { rows: [tables] };
    if (sql.includes("FROM pg_attribute")) return { rows: currentColumns };
    if (sql.includes("FROM pg_index")) return { rows: currentIndexes };
    if (sql.includes("JOIN pg_class source")) return { rows: currentReferences };
    if (sql.includes("constraint.contype='c'") || sql.includes("c.contype='c'")) return { rows: currentChecks };
    assert.fail(`Unexpected schema query: ${sql}`);
  } };
}

test("gift-card schema verification accepts every financial guarantee", async () => {
  const calls = [];
  assert.equal(await verifyGiftCardSchema(client({ calls })), true);
  assert(calls.filter((sql) => sql.includes("FROM pg_constraint")).every((sql) => sql.includes("c.convalidated")));
});

test("an absent optional schema stays unavailable while a partial schema fails closed", async () => {
  assert.equal(await verifyGiftCardSchema(client({ tables: { cards: false, events: false } })), false);
  await assert.rejects(verifyGiftCardSchema(client({ tables: { cards: false, events: false } }), { required: true }), /not installed/);
  await assert.rejects(verifyGiftCardSchema(client({ tables: { cards: true, events: false } })), /Incomplete gift-card schema/);
});

test("gift-card schema verification rejects missing columns, indexes, references and checks", async () => {
  await assert.rejects(verifyGiftCardSchema(client({ currentColumns: columns.slice(1) })), /business_gift_cards.id/);
  await assert.rejects(verifyGiftCardSchema(client({ currentIndexes: indexes.slice(0, -1) })), /single refund/);
  await assert.rejects(verifyGiftCardSchema(client({ currentReferences: references.slice(0, -1) })), /business_gift_card_events.purchase_id/);
  await assert.rejects(verifyGiftCardSchema(client({ currentChecks: checks.slice(1) })), /balance, amount or event-kind/);
  const expandedKinds = checks.map((check) => check.definition.includes("'refund'::text")
    ? { ...check, definition: check.definition.replace("'refund'::text", "'refund'::text, 'mint'::text") }
    : check);
  await assert.rejects(verifyGiftCardSchema(client({ currentChecks: expandedKinds })), /balance, amount or event-kind/);
});
