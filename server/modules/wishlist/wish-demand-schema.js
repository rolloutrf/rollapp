import { WISH_DEMAND_CATEGORY_IDS, WISH_DEMAND_MAX_QUANTITY } from "../../../shared/modules/wishlist/wish-demand.js";

const categories = WISH_DEMAND_CATEGORY_IDS.map(id => `'${id}'`).join(",");
const relations = ["wish_demand_editions", "wish_demand_batches", "wish_demand_commitments"];

export const wishDemandSchema = `
  CREATE TABLE IF NOT EXISTS wish_demand_editions (
    period DATE PRIMARY KEY CHECK (extract(day FROM period)=1),
    cells JSONB NOT NULL CHECK (jsonb_typeof(cells)='array'),
    published_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
  );
  CREATE TABLE IF NOT EXISTS wish_demand_batches (
    id UUID PRIMARY KEY,
    seller_id TEXT NOT NULL REFERENCES users(id),
    item_id TEXT NOT NULL,
    item_title VARCHAR(160) NOT NULL,
    category TEXT NOT NULL CHECK (category IN (${categories})),
    delivery_on DATE NOT NULL,
    pickup VARCHAR(120) NOT NULL,
    price_rolls INTEGER NOT NULL CHECK (price_rolls BETWEEN 1 AND 50000),
    minimum INTEGER NOT NULL CHECK (minimum BETWEEN 1 AND 1000),
    capacity INTEGER NOT NULL CHECK (capacity BETWEEN minimum AND 1000),
    confirm_by TIMESTAMPTZ NOT NULL,
    pay_by TIMESTAMPTZ NOT NULL CHECK (pay_by>confirm_by),
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    opened_at TIMESTAMPTZ,
    cancelled_at TIMESTAMPTZ,
    CHECK (confirm_by>created_at),
    CHECK (pay_by <= delivery_on::timestamp AT TIME ZONE 'Europe/Moscow'),
    CHECK (cancelled_at IS NULL OR opened_at IS NULL)
  );
  CREATE INDEX IF NOT EXISTS wish_demand_batches_seller_idx ON wish_demand_batches(seller_id, created_at DESC);
  CREATE INDEX IF NOT EXISTS wish_demand_batches_category_idx ON wish_demand_batches(category,delivery_on);
  CREATE TABLE IF NOT EXISTS wish_demand_commitments (
    id UUID PRIMARY KEY,
    batch_id UUID NOT NULL REFERENCES wish_demand_batches(id),
    buyer_id TEXT NOT NULL REFERENCES users(id),
    need_id TEXT NOT NULL,
    cycle TEXT NOT NULL,
    quantity INTEGER NOT NULL CHECK (quantity BETWEEN 1 AND ${WISH_DEMAND_MAX_QUANTITY}),
    confirmed_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    cancelled_at TIMESTAMPTZ,
    offer_id UUID UNIQUE REFERENCES business_personal_offers(id),
    purchase_id TEXT UNIQUE REFERENCES roll_store_purchases(id),
    fulfilled_at TIMESTAMPTZ,
    CHECK ((offer_id IS NULL)=(purchase_id IS NULL)),
    CHECK (cancelled_at IS NULL OR purchase_id IS NULL),
    CHECK (fulfilled_at IS NULL OR purchase_id IS NOT NULL)
  );
  CREATE UNIQUE INDEX IF NOT EXISTS wish_demand_commitments_cycle_unique
    ON wish_demand_commitments(buyer_id,need_id,cycle) WHERE cancelled_at IS NULL;
  CREATE INDEX IF NOT EXISTS wish_demand_commitments_batch_idx ON wish_demand_commitments(batch_id);
`;

export async function verifyWishDemandSchema(client, { required = false } = {}) {
  const { rows } = await client.query("SELECT name,to_regclass(name) IS NOT NULL AS installed FROM unnest($1::text[]) name", [relations]);
  if (rows.every(({ installed }) => !installed) && !required) return false;
  if (!rows.every(({ installed }) => installed)) throw new Error("Missing wish demand pilot tables");
  await client.query("SELECT period,cells,published_at FROM wish_demand_editions LIMIT 0");
  await client.query(`SELECT id,seller_id,item_id,item_title,category,delivery_on,pickup,price_rolls,minimum,
    capacity,confirm_by,pay_by,created_at,opened_at,cancelled_at FROM wish_demand_batches LIMIT 0`);
  await client.query(`SELECT id,batch_id,buyer_id,need_id,cycle,quantity,confirmed_at,cancelled_at,offer_id,
    purchase_id,fulfilled_at FROM wish_demand_commitments LIMIT 0`);
  const { rows: [indexes] } = await client.query(`SELECT
    EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname=current_schema() AND tablename='wish_demand_commitments'
      AND indexdef LIKE '%UNIQUE% (buyer_id, need_id, cycle) WHERE (cancelled_at IS NULL)') AS cycle,
    EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname=current_schema() AND tablename='wish_demand_commitments'
      AND indexdef LIKE '%UNIQUE% (purchase_id)') AS purchase`);
  if (!indexes.cycle || !indexes.purchase) throw new Error("Missing wish demand uniqueness constraints");
  return true;
}
