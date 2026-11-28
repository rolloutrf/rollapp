// Applied only by an explicitly authorized schema operation, never by verify startup.
export const giftCardsSchema = `
  CREATE TABLE IF NOT EXISTS business_gift_cards (
    id TEXT PRIMARY KEY,
    business_id TEXT NOT NULL REFERENCES users(id),
    creator_id TEXT NOT NULL REFERENCES users(id),
    owner_id TEXT NOT NULL REFERENCES users(id),
    balance BIGINT NOT NULL DEFAULT 0 CHECK (balance BETWEEN 0 AND 1000000000),
    issue_key UUID NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (creator_id, issue_key)
  );
  CREATE INDEX IF NOT EXISTS idx_gift_cards_owner ON business_gift_cards(owner_id, created_at DESC);
  CREATE TABLE IF NOT EXISTS business_gift_card_events (
    id TEXT PRIMARY KEY,
    card_id TEXT NOT NULL REFERENCES business_gift_cards(id),
    actor_id TEXT NOT NULL REFERENCES users(id),
    kind TEXT NOT NULL CHECK (kind IN ('topup','send','spend','refund')),
    amount BIGINT NOT NULL DEFAULT 0 CHECK (amount BETWEEN 0 AND 1000000000),
    recipient_id TEXT REFERENCES users(id),
    request_key UUID NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (actor_id, request_key)
  );
  ALTER TABLE business_gift_card_events ADD COLUMN IF NOT EXISTS purchase JSONB;
  ALTER TABLE business_gift_card_events ADD COLUMN IF NOT EXISTS purchase_id TEXT REFERENCES business_gift_card_events(id);
  CREATE UNIQUE INDEX IF NOT EXISTS idx_gift_card_refund_once
    ON business_gift_card_events(purchase_id) WHERE kind='refund';
  CREATE INDEX IF NOT EXISTS idx_gift_card_events_card ON business_gift_card_events(card_id, created_at, id);
`;

const relations = ["business_gift_cards", "business_gift_card_events"];

const requiredColumns = [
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
];

const requiredIndexes = [
  { relation: "business_gift_cards", columns: ["id"], primary: true, label: "card identity" },
  { relation: "business_gift_cards", columns: ["creator_id", "issue_key"], label: "issue idempotency" },
  { relation: "business_gift_card_events", columns: ["id"], primary: true, label: "event identity" },
  { relation: "business_gift_card_events", columns: ["actor_id", "request_key"], label: "operation idempotency" },
  { relation: "business_gift_card_events", columns: ["purchase_id"], refund: true, label: "single refund" },
];

const requiredReferences = [
  ["business_gift_cards", ["business_id"], "users", ["id"]],
  ["business_gift_cards", ["creator_id"], "users", ["id"]],
  ["business_gift_cards", ["owner_id"], "users", ["id"]],
  ["business_gift_card_events", ["card_id"], "business_gift_cards", ["id"]],
  ["business_gift_card_events", ["actor_id"], "users", ["id"]],
  ["business_gift_card_events", ["recipient_id"], "users", ["id"]],
  ["business_gift_card_events", ["purchase_id"], "business_gift_card_events", ["id"]],
];

export async function hasGiftCardSchema(client) {
  const { rows: [schema] } = await client.query(`
    SELECT to_regclass('business_gift_cards') IS NOT NULL AS cards,
           to_regclass('business_gift_card_events') IS NOT NULL AS events
  `);
  if (schema.cards !== schema.events) throw new Error("Incomplete gift-card schema");
  return schema.cards;
}

export async function readGiftCardColumns(client) {
  const { rows } = await client.query(`
    SELECT relation.relname AS relation,attribute.attname AS column,
      format_type(attribute.atttypid,attribute.atttypmod) AS type,
      attribute.attnotnull AS "notNull"
    FROM pg_attribute attribute
    JOIN pg_class relation ON relation.oid=attribute.attrelid
    WHERE attribute.attrelid IN (to_regclass($1),to_regclass($2))
      AND attribute.attnum>0 AND NOT attribute.attisdropped
  `, relations);
  return rows;
}

export async function readGiftCardIndexes(client) {
  const { rows } = await client.query(`
    SELECT relation.relname AS relation,i.indisprimary AS "primary",
      pg_get_expr(i.indpred,i.indrelid) AS predicate,
      ARRAY(SELECT attribute.attname::text
        FROM unnest(i.indkey) WITH ORDINALITY AS key(attnum,position)
        JOIN pg_attribute attribute ON attribute.attrelid=i.indrelid AND attribute.attnum=key.attnum
        WHERE key.position<=i.indnkeyatts ORDER BY key.position
      ) AS columns
    FROM pg_index i
    JOIN pg_class relation ON relation.oid=i.indrelid
    WHERE i.indrelid IN (to_regclass($1),to_regclass($2)) AND i.indisunique
      AND i.indimmediate AND i.indisvalid AND i.indisready AND i.indislive
      AND i.indexprs IS NULL
  `, relations);
  return rows;
}

export async function readGiftCardReferences(client) {
  const { rows } = await client.query(`
    SELECT source.relname AS relation,target.relname AS "targetRelation",
      ARRAY_AGG(source_attribute.attname::text ORDER BY key.position) AS columns,
      ARRAY_AGG(target_attribute.attname::text ORDER BY key.position) AS "targetColumns"
    FROM pg_constraint c
    JOIN pg_class source ON source.oid=c.conrelid
    JOIN pg_class target ON target.oid=c.confrelid
    JOIN unnest(c.conkey,c.confkey) WITH ORDINALITY AS key(source_num,target_num,position) ON TRUE
    JOIN pg_attribute source_attribute ON source_attribute.attrelid=source.oid AND source_attribute.attnum=key.source_num
    JOIN pg_attribute target_attribute ON target_attribute.attrelid=target.oid AND target_attribute.attnum=key.target_num
    WHERE c.contype='f' AND c.convalidated
      AND c.conrelid IN (to_regclass($1),to_regclass($2))
    GROUP BY c.oid,source.relname,target.relname
  `, relations);
  return rows;
}

export async function readGiftCardChecks(client) {
  const { rows } = await client.query(`
    SELECT relation.relname AS relation,pg_get_constraintdef(c.oid,TRUE) AS definition
    FROM pg_constraint c JOIN pg_class relation ON relation.oid=c.conrelid
    WHERE c.contype='c' AND c.convalidated
      AND c.conrelid IN (to_regclass($1),to_regclass($2))
  `, relations);
  return rows;
}

function sameColumns(actual, expected) {
  return actual.length === expected.length && actual.every((column, index) => column === expected[index]);
}

function refundPredicate(predicate) {
  return predicate?.replace(/[()\s]/g, "") === "kind='refund'::text";
}

function boundedCheck(definition, column) {
  const normalized = definition.toLowerCase().replace(/\s/g, "");
  return normalized.includes(column) && normalized.includes("1000000000") &&
    (normalized.includes("between0and1000000000") || (normalized.includes(`${column}>=0`) && normalized.includes(`${column}<=1000000000`)));
}

function eventKindCheck(definition) {
  const allowed = ["refund", "send", "spend", "topup"];
  const values = [...definition.matchAll(/'([^']+)'/g)].map((match) => match[1]).sort();
  return values.length === allowed.length && values.every((value, index) => value === allowed[index]);
}

export async function verifyGiftCardSchema(client, { required = false } = {}) {
  if (!await hasGiftCardSchema(client)) {
    if (required) throw new Error("Gift-card schema is not installed");
    return false;
  }

  const columns = await readGiftCardColumns(client);
  const invalidColumns = requiredColumns.filter(([relation, column, type, notNull]) => !columns.some((actual) =>
    actual.relation === relation && actual.column === column && actual.type === type && actual.notNull === notNull));
  if (invalidColumns.length) {
    throw new Error(`Unsafe gift-card schema. Missing or invalid columns: ${invalidColumns.map(([relation, column]) => `${relation}.${column}`).join(", ")}`);
  }

  const indexes = await readGiftCardIndexes(client);
  const missingIndexes = requiredIndexes.filter((expected) => !indexes.some((actual) =>
    actual.relation === expected.relation && sameColumns(actual.columns, expected.columns) &&
    (!expected.primary || actual.primary) && (expected.refund ? refundPredicate(actual.predicate) : actual.predicate === null)));
  if (missingIndexes.length) {
    throw new Error(`Unsafe gift-card schema. Missing index guarantees: ${missingIndexes.map(({ label }) => label).join(", ")}`);
  }

  const references = await readGiftCardReferences(client);
  const missingReferences = requiredReferences.filter(([relation, columnsExpected, targetRelation, targetColumns]) => !references.some((actual) =>
    actual.relation === relation && actual.targetRelation === targetRelation &&
    sameColumns(actual.columns, columnsExpected) && sameColumns(actual.targetColumns, targetColumns)));
  if (missingReferences.length) {
    throw new Error(`Unsafe gift-card schema. Missing references: ${missingReferences.map(([relation, columns]) => `${relation}.${columns.join("+")}`).join(", ")}`);
  }

  const checks = await readGiftCardChecks(client);
  const cardChecks = checks.filter(({ relation }) => relation === "business_gift_cards").map(({ definition }) => definition);
  const eventChecks = checks.filter(({ relation }) => relation === "business_gift_card_events").map(({ definition }) => definition);
  const kindCheck = eventChecks.some(eventKindCheck);
  if (!cardChecks.some((definition) => boundedCheck(definition, "balance")) ||
      !eventChecks.some((definition) => boundedCheck(definition, "amount")) || !kindCheck) {
    throw new Error("Unsafe gift-card schema. Missing balance, amount or event-kind checks");
  }
  return true;
}
