import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import { createPersonalOffer, payPersonalOffer } from "../../personal-offers.js";
import { isPlanningDate } from "../../../shared/modules/planning/planning.js";
import { openPurchaseItem } from "../../../shared/modules/planning/purchase-plan.js";
import { WISH_DEMAND_CATEGORY_IDS, WISH_DEMAND_MAX_QUANTITY, WISH_DEMAND_MIN_ACCOUNTS, wishDemandCycle } from "../../../shared/modules/wishlist/wish-demand.js";
import { canManageWishlistSpace } from "../../../shared/modules/wishlist/wishlist-business.js";
import { lockPlanningOwner, readPurchaseTask } from "../planning/planning.js";
import { RollsError } from "../payments/rolls.js";
import { createRateLimit } from "../runtime/rate-limit.js";

const needId = z.string().regex(/^need-[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i);
const day = z.string().refine(isPlanningDate);
const batchInput = z.object({
  id: z.uuid(),
  itemId: z.string().min(1).max(200),
  category: z.enum(WISH_DEMAND_CATEGORY_IDS),
  pickup: z.string().trim().min(1).max(120),
  deliveryOn: day,
  confirmOn: day,
  payOn: day,
  priceRolls: z.number().int().min(1).max(50000),
  minimum: z.number().int().min(1).max(1000),
  capacity: z.number().int().min(1).max(1000),
}).strict().refine(data => data.minimum <= data.capacity && data.confirmOn < data.payOn && data.payOn < data.deliveryOn);
const buyerAction = z.discriminatedUnion("action", [
  z.object({ action: z.literal("ready"), needId, quantity: z.number().int().min(1).max(WISH_DEMAND_MAX_QUANTITY) }).strict(),
  z.object({ action: z.literal("cancel"), commitmentId: z.uuid() }).strict(),
  z.object({ action: z.literal("pay"), commitmentId: z.uuid(), totalRolls: z.number().int().min(1).max(1000000) }).strict(),
]);
const sellerAction = z.discriminatedUnion("action", [
  z.object({ action: z.literal("open") }).strict(),
  z.object({ action: z.literal("cancel") }).strict(),
  z.object({ action: z.literal("fulfill"), commitmentId: z.uuid() }).strict(),
]);
const path = "/api/wish-demand";
const sellerRequired = () => fail("Нужен аккаунт продавца в разделе «Товары»", "SELLER_REQUIRED", 403);
const missingBatch = () => fail("Партия не найдена", "BATCH_NOT_FOUND", 404);

function fail(message, code, status = 409) {
  throw new RollsError(message, code, status);
}

const batchColumns = `b.*,to_char(b.delivery_on,'YYYY-MM-DD') AS "deliveryOn",
  to_char((b.confirm_by AT TIME ZONE 'Europe/Moscow')::date-1,'YYYY-MM-DD') AS "confirmOn",
  to_char((b.pay_by AT TIME ZONE 'Europe/Moscow')::date-1,'YYYY-MM-DD') AS "payOn"`;
const statusSql = `CASE WHEN b.cancelled_at IS NOT NULL THEN 'cancelled'
  WHEN b.opened_at IS NOT NULL AND b.pay_by > clock_timestamp() THEN 'checkout'
  WHEN b.opened_at IS NOT NULL THEN 'closed'
  WHEN b.confirm_by > clock_timestamp() THEN 'collecting'
  WHEN b.pay_by > clock_timestamp() THEN 'awaiting'
  ELSE 'expired' END`;
const sellerIsEligible = "s.account_type='business' AND s.business_category='seller' AND (s.seller_space IS NULL OR s.seller_space='products')";
const itemIsLive = "i.active AND page.published";
const sellerJoin = alias => `JOIN users s ON s.id=${alias}.seller_id JOIN wishlist_business_items i ON i.id=${alias}.item_id
  AND i.business_user_id=s.id AND i.space='products'
  JOIN wishlist_business_pages page ON page.business_user_id=s.id AND page.space=i.space`;
const cycleOf = purchase => createHash("sha256").update(JSON.stringify(wishDemandCycle(purchase))).digest("hex");

function batchView(row) {
  return {
    id: row.id, itemId: row.item_id, title: row.item_title, category: row.category, pickup: row.pickup,
    deliveryOn: row.deliveryOn, confirmOn: row.confirmOn, payOn: row.payOn, priceRolls: row.price_rolls,
    minimum: row.minimum, capacity: row.capacity, status: row.status,
  };
}

function commitmentView(row) {
  if (!row?.id) return null;
  return {
    id: row.id, needId: row.need_id, quantity: row.quantity,
    status: row.refunded_at ? "refunded" : row.fulfilled_at ? "fulfilled"
      : row.purchase_id ? "paid" : row.cancelled_at ? "cancelled" : "ready",
    orderId: row.purchase_id,
  };
}

async function editionPeriod(client) {
  const { rows: [period] } = await client.query(`SELECT
    to_char(date_trunc('month', local_now), 'YYYY-MM-DD') AS "current",
    to_char(date_trunc('month', local_now)+interval '1 month', 'YYYY-MM-DD') AS "next",
    extract(day from local_now)>=20 AS "canPublish"
    FROM (SELECT clock_timestamp() AT TIME ZONE 'Europe/Moscow' AS local_now) t`);
  return period;
}

async function readEdition(client, period) {
  const { rows: [edition] } = await client.query(`SELECT to_char(period,'YYYY-MM-DD') AS period,cells
    FROM wish_demand_editions WHERE period IN ($1::date,$2::date) ORDER BY period DESC LIMIT 1`, [period.current, period.next]);
  return edition ?? null;
}

async function publishEdition(client) {
  const period = await editionPeriod(client);
  if (!period.canPublish) return readEdition(client, period);
  await materializeWishDemandEdition(client, period.next);
  return readEdition(client, period);
}

export async function materializeWishDemandEdition(client, month) {
  // One fixed partition, one frozen publication per month, and no raw counts,
  // rollups, identity filters, overlapping time windows or per-seller editions.
  await client.query(`WITH signals AS (
    SELECT p.user_id,demand->>'category' AS category,max((demand->>'quantity')::int) AS quantity
    FROM planning_tasks p JOIN users u ON u.id=p.user_id AND u.account_type='personal'
    CROSS JOIN LATERAL (SELECT p.related_items->0->'need' AS need) n
    CROSS JOIN LATERAL (SELECT n.need->'demand' AS demand) d
    WHERE p.space_id='main' AND starts_with(p.id,'purchase-plan:need-') AND NOT p.archived
      AND NOT COALESCE(p.completed,p.status='done') AND need->>'country'='RU'
      AND left(need->>'neededBy',7)=left($1::text,7)
      AND demand->>'category'=ANY($2::text[])
      AND demand->'consent'->>'grantedAt' < to_char(($1::date-interval '1 month'+interval '19 days')::timestamp
        AT TIME ZONE 'Europe/Moscow' AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
    GROUP BY p.user_id,category
  ), public_cells AS (
    SELECT category,(sum(quantity)/10)*10 AS "quantityFrom"
    FROM signals GROUP BY category HAVING count(*) >= $3
  )
  INSERT INTO wish_demand_editions(period,cells)
  SELECT $1::date,COALESCE(jsonb_agg(to_jsonb(public_cells) ORDER BY category),'[]'::jsonb) FROM public_cells
  ON CONFLICT (period) DO NOTHING`, [month, WISH_DEMAND_CATEGORY_IDS, WISH_DEMAND_MIN_ACCOUNTS]);
}

async function readBatch(client, id) {
  const { rows: [batch] } = await client.query(`SELECT ${batchColumns},${statusSql} AS status
    FROM wish_demand_batches b WHERE b.id=$1 FOR UPDATE`, [id]);
  if (!batch) return missingBatch();
  return batch;
}

async function batchAccess(client, batch, buyerId) {
  const { rowCount } = await client.query(`SELECT 1 FROM wish_demand_batches b ${sellerJoin("b")}
    JOIN users buyer ON buyer.id=$2 AND buyer.account_type='personal'
    WHERE b.id=$1 AND ${sellerIsEligible} AND ${itemIsLive} AND i.title=b.item_title FOR SHARE OF i,page`, [batch.id, buyerId]);
  if (!rowCount) return missingBatch();
}

async function readMatchingNeed(client, buyerId, id, batch) {
  const task = await readPurchaseTask(client.query.bind(client), buyerId, id);
  const purchase = openPurchaseItem(task);
  const need = purchase?.need;
  if (!need?.demand || task.completed || task.archived || need.country !== "RU" ||
      need.demand.category !== batch.category || !need.neededBy || need.neededBy < batch.deliveryOn) {
    fail("Проверьте категорию и срок получения в плане покупки", "NEED_MISMATCH");
  }
  return { cycle: cycleOf(purchase), quantity: need.demand.quantity };
}

async function readCommitment(client, batchId, buyerId, commitmentId) {
  const { rows: [row] } = await client.query(`SELECT c.*,p.refunded_at
    FROM wish_demand_commitments c LEFT JOIN roll_store_purchases p ON p.id=c.purchase_id
    WHERE c.id=$1 AND c.batch_id=$2 AND c.buyer_id=$3 FOR UPDATE OF c`, [commitmentId, batchId, buyerId]);
  if (!row) fail("Подтверждение не найдено", "COMMITMENT_NOT_FOUND", 404);
  return row;
}

async function ready(client, batch, buyerId, { needId: need, quantity: expectedQuantity }) {
  await lockPlanningOwner(client.query.bind(client), buyerId);
  await batchAccess(client, batch, buyerId);
  const { cycle, quantity } = await readMatchingNeed(client, buyerId, need, batch);
  if (quantity !== expectedQuantity) fail("Количество в плане изменилось. Откройте партию заново.", "NEED_CHANGED");
  // Retire expired or cancelled batches without touching any paid commitments.
  await client.query(`UPDATE wish_demand_commitments c SET cancelled_at=clock_timestamp()
    FROM wish_demand_batches b WHERE c.batch_id=b.id AND c.buyer_id=$1 AND c.need_id=$2 AND c.cycle=$3
      AND c.purchase_id IS NULL AND c.cancelled_at IS NULL
      AND (b.cancelled_at IS NOT NULL OR b.pay_by<=clock_timestamp())`, [buyerId, need, cycle]);
  const { rows: [previous] } = await client.query(`SELECT * FROM wish_demand_commitments
    WHERE buyer_id=$1 AND need_id=$2 AND cycle=$3 AND cancelled_at IS NULL`, [buyerId, need, cycle]);
  if (previous?.batch_id === batch.id && previous.quantity === quantity) return commitmentView(previous);
  if (previous) fail("У этой потребности уже есть подтверждение. Сначала отмените его.", "ALREADY_READY");
  const { rows: [inserted] } = await client.query(`INSERT INTO wish_demand_commitments
    (id,batch_id,buyer_id,need_id,cycle,quantity) SELECT $1,b.id,$2,$3,$4,$5::integer FROM wish_demand_batches b
    WHERE b.id=$6 AND b.cancelled_at IS NULL AND b.confirm_by>clock_timestamp() AND b.capacity >= $5::integer+COALESCE((
      SELECT sum(quantity) FROM wish_demand_commitments c WHERE c.batch_id=b.id AND c.cancelled_at IS NULL
    ),0) RETURNING *`, [randomUUID(), buyerId, need, cycle, quantity, batch.id]);
  if (!inserted) fail("Приём подтверждений закрыт или в партии недостаточно мест", "BATCH_CAPACITY");
  return commitmentView(inserted);
}

async function buyerCommand(client, buyerId, id, input) {
  const batch = await readBatch(client, id);
  if (input.action === "ready") return ready(client, batch, buyerId, input);
  const entry = await readCommitment(client, id, buyerId, input.commitmentId);
  if (input.action === "cancel") {
    if (entry.purchase_id) fail("Для оплаченного заказа используйте возврат в чекауте", "ORDER_EXISTS");
    if (entry.cancelled_at) return commitmentView(entry);
    const { rows: [updated] } = await client.query(`UPDATE wish_demand_commitments SET cancelled_at=clock_timestamp()
      WHERE id=$1 RETURNING *`, [entry.id]);
    return commitmentView(updated);
  }
  const total = batch.price_rolls * entry.quantity;
  if (input.totalRolls !== total) fail("Сумма изменилась. Откройте партию заново.", "PRICE_CHANGED");
  if (entry.purchase_id) return commitmentView(entry);
  if (batch.status !== "checkout" || entry.cancelled_at) fail("Оплата этой партии закрыта", "CHECKOUT_CLOSED");
  // The actual roll charge and its one-to-one commitment link commit together.
  await client.query("SELECT id FROM users WHERE id=ANY($1::text[]) ORDER BY id FOR UPDATE", [[buyerId, batch.seller_id]]);
  await batchAccess(client, batch, buyerId);
  const live = await readMatchingNeed(client, buyerId, entry.need_id, batch);
  if (live.cycle !== entry.cycle || live.quantity !== entry.quantity) fail("План изменился. Это подтверждение больше недействительно.", "NEED_CHANGED");
  const terms = `Санкт-Петербург, ${batch.pickup}. Получение ${batch.deliveryOn}. Количество: ${entry.quantity}.`;
  const checkout = { buyerId, sellerId: batch.seller_id, itemId: batch.item_id, total, key: entry.id };
  const offer = await createPersonalOffer(client, batch.seller_id, {
    itemId: batch.item_id, itemSource: "wishlist", recipientId: buyerId, priceRolls: total,
    durationHours: 1, idempotencyKey: entry.id, fulfillmentTerms: terms,
  }, { batchCheckout: checkout });
  const purchase = await payPersonalOffer(client, buyerId, offer.id, { expectedPriceRolls: total, batchCheckout: checkout });
  const { rows: [updated] } = await client.query(`UPDATE wish_demand_commitments c SET offer_id=o.id,purchase_id=p.id
    FROM business_personal_offers o JOIN roll_store_purchases p ON p.id=o.purchase_id
    WHERE c.id=$1 AND o.id=$2 AND p.id=$3 AND p.user_id=c.buyer_id AND p.amount=$4 AND p.refunded_at IS NULL
      AND o.recipient_id=c.buyer_id AND o.business_user_id=$5 AND o.wishlist_item_id=$6
      AND o.created_at>=c.confirmed_at AND p.delivery->>'personalOfferId'=o.id::text AND $7::timestamptz>clock_timestamp()
    RETURNING c.*`, [entry.id, offer.id, purchase.id, total, batch.seller_id, batch.item_id, batch.pay_by]);
  if (!updated) fail("Время оплаты истекло или заказ не прошёл сверку", "ORDER_NOT_RECONCILED");
  return commitmentView(updated);
}

async function createBatch(client, sellerId, input) {
  await lockPlanningOwner(client.query.bind(client), sellerId);
  const { rows: [item] } = await client.query(`SELECT i.title FROM wishlist_business_items i
    JOIN users s ON s.id=i.business_user_id
    JOIN wishlist_business_pages page ON page.business_user_id=s.id AND page.space=i.space
    WHERE i.business_user_id=$1 AND i.id=$2 AND i.space='products' AND ${sellerIsEligible} AND ${itemIsLive}
    FOR SHARE OF i,page`, [sellerId, input.itemId]);
  if (!item) fail("Выберите опубликованный товар своей витрины", "ITEM_REQUIRED", 404);
  const { rows: [existing] } = await client.query(`SELECT ${batchColumns},${statusSql} AS status
    FROM wish_demand_batches b WHERE b.id=$1 AND b.seller_id=$2`, [input.id, sellerId]);
  if (existing) {
    const view = batchView(existing);
    if (!Object.entries(input).every(([key, value]) => view[key] === value)) fail("Эта партия уже сохранена с другими условиями", "BATCH_CONFLICT");
    return view;
  }
  const { rowCount } = await client.query(`INSERT INTO wish_demand_batches
    (id,seller_id,item_id,item_title,category,pickup,delivery_on,confirm_by,pay_by,price_rolls,minimum,capacity)
    SELECT $1,$2,$3,$4,$5,$6,$7::date,($8::date+1)::timestamp AT TIME ZONE 'Europe/Moscow',
      ($9::date+1)::timestamp AT TIME ZONE 'Europe/Moscow',$10,$11,$12
    WHERE ($8::date+1)::timestamp AT TIME ZONE 'Europe/Moscow'>clock_timestamp()
      AND $7::date<=(clock_timestamp() AT TIME ZONE 'Europe/Moscow')::date+90
    ON CONFLICT (id) DO NOTHING`, [input.id, sellerId, input.itemId, item.title, input.category, input.pickup,
    input.deliveryOn, input.confirmOn, input.payOn, input.priceRolls, input.minimum, input.capacity]);
  if (!rowCount) fail("Проверьте даты партии, выдача должна быть в ближайшие 90 дней", "BATCH_DATES");
  return batchView(await readBatch(client, input.id));
}

async function sellerCommand(client, sellerId, id, input) {
  const batch = await readBatch(client, id);
  if (batch.seller_id !== sellerId) return missingBatch();
  const { rows: [seller] } = await client.query("SELECT account_type,business_category,seller_space FROM users WHERE id=$1 FOR SHARE", [sellerId]);
  if (!canManageWishlistSpace(seller, "products")) return sellerRequired();
  if (input.action === "fulfill") {
    await client.query(`SELECT p.id FROM roll_store_purchases p JOIN wish_demand_commitments c ON c.purchase_id=p.id
      WHERE c.id=$1 AND c.batch_id=$2 FOR SHARE OF p`, [input.commitmentId, id]);
    const { rows: [entry] } = await client.query(`UPDATE wish_demand_commitments c
      SET fulfilled_at=COALESCE(c.fulfilled_at,clock_timestamp()) FROM roll_store_purchases p
      WHERE c.id=$1 AND c.batch_id=$2 AND p.id=c.purchase_id AND p.refunded_at IS NULL
        AND ($3::date<=(clock_timestamp() AT TIME ZONE 'Europe/Moscow')::date OR c.fulfilled_at IS NOT NULL)
      RETURNING c.*`, [input.commitmentId, id, batch.deliveryOn]);
    if (!entry) fail("Выдачу можно отметить в день получения по действующему оплаченному заказу", "FULFILLMENT_UNAVAILABLE");
    return commitmentView(entry);
  }
  if (input.action === "cancel") {
    if (batch.cancelled_at) return batchView(batch);
    if (batch.opened_at) fail("Оплата открыта. Для оплаченных заказов доступен возврат в чекауте.", "CHECKOUT_OPEN");
    await client.query("UPDATE wish_demand_batches SET cancelled_at=clock_timestamp() WHERE id=$1", [id]);
  } else {
    if (batch.opened_at) return batchView(batch);
    const { rowCount } = await client.query(`UPDATE wish_demand_batches b SET opened_at=clock_timestamp()
      FROM wishlist_business_items i JOIN wishlist_business_pages page
        ON page.business_user_id=i.business_user_id AND page.space=i.space
      WHERE b.id=$1 AND b.item_id=i.id AND b.seller_id=i.business_user_id AND i.space='products' AND ${itemIsLive} AND i.title=b.item_title
        AND b.cancelled_at IS NULL AND b.confirm_by<=clock_timestamp() AND b.pay_by>clock_timestamp()
        AND b.minimum<=COALESCE((SELECT sum(quantity) FROM wish_demand_commitments c WHERE c.batch_id=b.id AND c.cancelled_at IS NULL),0)`, [id]);
    if (!rowCount) fail("Оплату можно открыть после срока подтверждений, если набран минимум и товар доступен", "MINIMUM_NOT_MET");
  }
  return batchView(await readBatch(client, id));
}

export function registerWishDemandRoutes(app, { requireAuth, transaction }) {
  const rate = createRateLimit({ windowMs: 60_000, max: 35, key: req => req.user.id });
  const handle = (role, callback, { readOnly = false } = {}) => async (req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    if (role === "seller" && !canManageWishlistSpace(req.user, "products")) {
      return res.status(403).json({ error: "Нужен аккаунт продавца в разделе «Товары»" });
    }
    if (role === "buyer" && req.user.account_type !== "personal") return res.status(403).json({ error: "Нужен личный аккаунт" });
    try {
      const result = await transaction(async client => {
        if (readOnly) await client.query("SET TRANSACTION READ ONLY");
        return callback(client, req);
      });
      return res.json(result);
    } catch (error) {
      if (error instanceof RollsError) return res.status(error.status).json({ error: error.message, code: error.code });
      if (error.code === "42P01") return res.status(503).json({ error: "Партии ещё недоступны" });
      return next(error);
    }
  };
  const idFrom = req => {
    if (!z.uuid().safeParse(req.params.id).success) return missingBatch();
    return req.params.id;
  };
  const parse = (schema, payload) => {
    const input = schema.safeParse(payload);
    if (!input.success) fail("Проверьте условия и сроки партии", "INVALID_INPUT", 400);
    return input.data;
  };
  app.get(`${path}/seller`, requireAuth, handle("seller", async (client, req) => {
    const { rows: batches } = await client.query(`SELECT ${batchColumns},${statusSql} AS status
      FROM wish_demand_batches b WHERE b.seller_id=$1 ORDER BY b.created_at DESC LIMIT 50`, [req.user.id]);
    const { rows: entries } = await client.query(`SELECT c.*,p.refunded_at,
      b.delivery_on<=(clock_timestamp() AT TIME ZONE 'Europe/Moscow')::date AS "canFulfill"
      FROM wish_demand_commitments c JOIN wish_demand_batches b ON b.id=c.batch_id
      LEFT JOIN roll_store_purchases p ON p.id=c.purchase_id
      WHERE b.seller_id=$1 AND c.batch_id=ANY($2::uuid[]) AND c.cancelled_at IS NULL`, [req.user.id, batches.map(b => b.id)]);
    const period = await editionPeriod(client);
    return {
      edition: await readEdition(client, period), canPublish: period.canPublish,
      batches: batches.map(batch => {
        const joins = entries.filter(c => c.batch_id === batch.id);
        return { ...batchView(batch), readyUnits: joins.reduce((total, c) => total + c.quantity, 0),
          orders: joins.filter(c => c.purchase_id).map(c => {
            const { needId: _needId, ...order } = commitmentView(c);
            return { ...order, canFulfill: c.canFulfill };
          }) };
      }),
    };
  }, { readOnly: true }));
  app.post(`${path}/edition`, requireAuth, rate, handle("seller", async client => ({ edition: await publishEdition(client) })));
  app.post(`${path}/seller`, requireAuth, rate, handle("seller", async (client, req) => ({
    batch: await createBatch(client, req.user.id, parse(batchInput, req.body)),
  })));
  app.post(`${path}/seller/:id`, requireAuth, rate, handle("seller", async (client, req) => ({
    result: await sellerCommand(client, req.user.id, idFrom(req), parse(sellerAction, req.body)),
  })));
  app.get(`${path}/buyer/:id`, requireAuth, handle("buyer", async (client, req) => {
    const id = parse(needId, req.params.id);
    const task = await readPurchaseTask(client.query.bind(client), req.user.id, id);
    const purchase = openPurchaseItem(task);
    const need = purchase?.need;
    if (!need) fail("Потребность не найдена", "NEED_NOT_FOUND", 404);
    const { rows } = await client.query(`SELECT ${batchColumns},${statusSql} AS status,
      batch_seller.name AS seller_name,batch_seller.username AS seller_username,
      c.id AS commitment_id,c.need_id,c.quantity,c.cancelled_at AS commitment_cancelled,c.fulfilled_at,c.purchase_id,p.refunded_at
      FROM wish_demand_batches b JOIN users batch_seller ON batch_seller.id=b.seller_id
      LEFT JOIN LATERAL (SELECT * FROM wish_demand_commitments
        WHERE batch_id=b.id AND buyer_id=$1 AND need_id=$2 AND (cycle=$6 OR purchase_id IS NOT NULL)
        ORDER BY confirmed_at DESC LIMIT 1) c ON TRUE
      LEFT JOIN roll_store_purchases p ON p.id=c.purchase_id
      WHERE c.id IS NOT NULL OR (b.category=$3 AND b.delivery_on<=$4::date AND $5 AND b.confirm_by>clock_timestamp()
        AND b.cancelled_at IS NULL AND b.seller_id<>$1 AND EXISTS(
          SELECT 1 FROM wish_demand_batches eligible ${sellerJoin("eligible")}
          WHERE eligible.id=b.id AND ${sellerIsEligible} AND ${itemIsLive} AND i.title=b.item_title))
      ORDER BY (c.id IS NOT NULL) DESC,b.delivery_on,b.id LIMIT 40`, [req.user.id, id, need.demand?.category ?? null,
      need.neededBy || null, need.country === "RU" && !task.completed && !task.archived,
      cycleOf(purchase)]);
    return { quantity: need.demand?.quantity ?? 1, batches: rows.map(row => ({ ...batchView(row),
      business: { name: row.seller_name, username: row.seller_username },
      commitment: commitmentView({ ...row, id: row.commitment_id, cancelled_at: row.commitment_cancelled }),
    })) };
  }, { readOnly: true }));
  app.post(`${path}/buyer/:id`, requireAuth, rate, handle("buyer", async (client, req) => ({
    commitment: await buyerCommand(client, req.user.id, idFrom(req), parse(buyerAction, req.body)),
  })));
}
