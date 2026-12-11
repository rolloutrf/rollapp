import { z } from "zod";
import { hashToken } from "../auth/security.js";
import { currency, quoteCart } from "../catalog-marketplace/commerce-catalog.js";
import { RollsError } from "../payments/rolls.js";
import { placeStoreOrder, refundRollPurchase } from "./roll-purchases.js";
import { readCommercePreferences } from "../profile/profile-commerce.js";
import { orderFromRow } from "../history/order-history.js";

export const checkoutId = z.string().regex(/^[a-f0-9]{64}$/);
const purchaseKey = id => `alice:${id}`;
const sessionPrefix = id => `commerce:checkout:${id}:`;
const missing = () => new RollsError("Оформление не найдено или истекло. Запросите новую ссылку в Алисе.", "CHECKOUT_NOT_FOUND", 404);
const conflict = () => new RollsError("Эта попытка относится к другой корзине. Согласуйте изменения и используйте новый attempt_id.", "IDEMPOTENCY_CONFLICT", 409);
const lines = items => items.map(({ offer_id, quantity }) => ({ offer_id, quantity }));

async function draft(client, userId, id) {
  const { rows: [row] } = await client.query(
    "SELECT token_hash,created_at FROM sessions WHERE user_id=$1 AND token_hash LIKE $2 AND expires_at>CURRENT_TIMESTAMP",
    [userId, sessionPrefix(id) + "%"],
  );
  if (!row) return null;
  const state = JSON.parse(Buffer.from(row.token_hash.slice(sessionPrefix(id).length), "base64url").toString());
  return { ...state, createdAt: row.created_at };
}

async function order(client, userId, { order_id, checkout_id }) {
  const { rows: [row] } = await client.query(
    `SELECT * FROM roll_store_purchases WHERE user_id=$1 AND delivery->>'source'='alice'
       AND idempotency_key LIKE 'alice:%' AND ${order_id ? "id" : "idempotency_key"}=$2`,
    [userId, order_id || purchaseKey(checkout_id)],
  );
  return row;
}

async function checkDelivery(client) {
  const result = await client.query(`SELECT 1 FROM cdek_catalog WHERE id='ru'
    AND synced_at >= CURRENT_TIMESTAMP - INTERVAL '7 days' AND jsonb_array_length(points)>0`);
  if (!result.rowCount) throw new RollsError("Пункты CDEK временно недоступны. Повторите оформление позже.", "CDEK_UNAVAILABLE", 503);
}

function acceptedReturnUrl(value, allowed) {
  if (!value) return null;
  const url = URL.parse(value);
  // Only the pre-agreed HTTPS callback path. The query identifies the attempt.
  if (!url || url.protocol !== "https:" || url.username || url.password || url.hash || url.href.length > 512 || url.origin + url.pathname !== allowed) {
    throw new RollsError("Используйте согласованный адрес возврата в Алису.", "INVALID_RETURN_URL");
  }
  return url.href;
}

export async function createCheckout(client, userId, input, config) {
  const attempt = hashToken(JSON.stringify([userId, input.attempt_id])).slice(0, 32);
  const returnUrl = acceptedReturnUrl(input.return_url, config.returnUrl);
  const state = { items: lines(input.items), total: input.expected_total, returnUrl };
  // Bind the browser URL to the quoted contents, even if a caller reuses an expired attempt.
  const snapshot = Buffer.from(JSON.stringify(state)).toString("base64url");
  const id = attempt + hashToken(snapshot).slice(0, 32);
  const url = `${config.origin}/app/store?tab=products&checkout=${id}`;
  const link = { kind: "merchant_checkout", url, checkout_id: id, ...(returnUrl && { return_url: returnUrl }),
    context: "Выберите пункт CDEK и подтвердите списание роллов на сайте. Ссылка сама по себе не создаёт заказ или резерв." };

  // Serialize retries across processes. The checkout is short lived, the purchase key is permanent.
  await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [purchaseKey(attempt)]);
  const { rows: [paid] } = await client.query(
    "SELECT id,idempotency_key FROM roll_store_purchases WHERE user_id=$1 AND idempotency_key LIKE $2",
    [userId, purchaseKey(attempt) + "%"],
  );
  if (paid) {
    if (paid.idempotency_key !== purchaseKey(id)) throw conflict();
    return { ...link, order_id: paid.id, context: "Заказ уже создан. Уточните состояние через get_order." };
  }
  const key = sessionPrefix(id) + snapshot;
  const { rows: [saved] } = await client.query(
    "SELECT token_hash FROM sessions WHERE user_id=$1 AND token_hash LIKE $2 AND expires_at>CURRENT_TIMESTAMP",
    [userId, `commerce:checkout:${attempt}%`],
  );
  if (saved && saved.token_hash !== key) throw conflict();
  const cart = quoteCart(state.items);
  if (cart.changes.length || cart.items_total !== state.total || cart.items.length !== state.items.length) {
    return { ...cart, context: "Состав или сумма изменились. Согласуйте корзину с покупателем и повторите с новым attempt_id." };
  }
  const { rows: [user] } = await client.query("SELECT enabled_spheres FROM users WHERE id=$1", [userId]);
  if (!readCommercePreferences(user?.enabled_spheres).marketplace) {
    throw new RollsError("Включите «Маркетплейс» в настройках разделов Роллапп.", "MARKETPLACE_DISABLED", 403);
  }
  await checkDelivery(client);
  if (!saved) {
    await client.query(`INSERT INTO sessions(token_hash,user_id,expires_at) VALUES($1,$2,CURRENT_TIMESTAMP + INTERVAL '1 hour')
      ON CONFLICT(token_hash) DO UPDATE SET expires_at=EXCLUDED.expires_at,created_at=CURRENT_TIMESTAMP
      WHERE sessions.user_id=$2 AND sessions.expires_at<=CURRENT_TIMESTAMP`, [key, userId]);
  }
  return link;
}

export async function readCheckout(client, userId, id, config) {
  if (!checkoutId.safeParse(id).success) throw missing();
  const saved = await draft(client, userId, id);
  const row = await order(client, userId, { checkout_id: id });
  if (!saved && !row) throw missing();
  const cart = row ? { items: row.delivery.items, items_total: Number(row.amount) } : quoteCart(saved.items);
  if (!row && (cart.changes.length || cart.items_total !== saved.total)) {
    throw new RollsError("Условия покупки изменились. Согласуйте корзину заново в Алисе.", "PRICE_CHANGED", 409);
  }
  return { items: cart.items, total: cart.items_total, purchase: row ? orderFromRow(row) : null,
    returnUrl: saved?.returnUrl ? acceptedReturnUrl(saved.returnUrl, config.returnUrl) : null,
    counterId: config.counterId };
}

const confirmation = z.strictObject({
  idempotencyKey: checkoutId, pickupPointCode: z.string().trim().min(1).max(40), expectedPrice: z.int().positive(),
});

export async function confirmCheckout(client, userId, input, config) {
  const parsed = confirmation.safeParse(input);
  if (!parsed.success) throw new RollsError("Проверьте данные покупки.", "INVALID_PURCHASE");
  const { idempotencyKey, pickupPointCode, expectedPrice } = parsed.data;
  await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [purchaseKey(idempotencyKey.slice(0, 32))]);
  const { items, total, purchase } = await readCheckout(client, userId, idempotencyKey, config);
  if (purchase) {
    if (purchase.delivery.point.code !== pickupPointCode || purchase.amount !== expectedPrice) throw conflict();
    return { ...purchase, replayed: true };
  }
  const single = items.length === 1 && items[0].quantity === 1;
  const productTitle = single ? items[0].name : items.map(item => `${item.name} × ${item.quantity}`).join(", ");
  return placeStoreOrder(client, userId, {
    productId: single ? items[0].offer_id : "cat:bundle", productTitle, amount: total,
    idempotencyKey: purchaseKey(idempotencyKey), pickupPointCode, expectedPrice, items,
  });
}

function describeOrder(row) {
  const refunded = Boolean(row.refunded_at);
  return {
    order_id: row.id, checkout_id: row.idempotency_key.slice("alice:".length),
    status: refunded ? "Отменён" : "Оформлен", payment_status: refunded ? "Возвращено" : "Оплачено",
    updated_at: row.refunded_at || row.created_at, total: Number(row.amount), currency,
    cancellation_terms: refunded ? { available: false, reason: "Заказ уже отменён" }
      : { available: true, fee: 0, currency, until: "Пока заказ в статусе «Оформлен»" },
    ...(refunded ? { refund: { status: "completed", amount: Number(row.amount), currency } }
      : { context: "Самовывоз CDEK. Срок выдачи пока неизвестен." }),
  };
}

export async function getOrder(client, userId, input) {
  const row = await order(client, userId, input);
  if (row) return describeOrder(row);
  const saved = input.checkout_id && await draft(client, userId, input.checkout_id);
  if (!saved) throw missing();
  return { checkout_id: input.checkout_id, status: "Оформление не завершено", payment_status: "Не оплачено",
    updated_at: saved.createdAt, total: saved.total, currency, cancellation_terms: { available: false, reason: "Заказ ещё не создан" } };
}

export async function cancelOrder(client, userId, input) {
  const row = await order(client, userId, input);
  if (!row) throw missing();
  const terms = describeOrder(row).cancellation_terms;
  if (terms.available && input.expected_fee !== terms.fee) {
    return { cancellation: "confirmation_required", cancellation_terms: terms, context: "Заново согласуйте условия отмены." };
  }
  // Existing wallet + order locks and refunded_at make every retry a no-op, even across request IDs.
  const result = await refundRollPurchase(client, userId, row.id);
  return { order_id: row.id, request_id: input.request_id, status: "Отменён", cancellation: "completed",
    refund: { status: "completed", amount: result.order.amount, currency }, context: "Роллы возвращены в кошелёк." };
}
