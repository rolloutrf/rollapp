import { ROLLS_MAX_TRANSFER } from "../../../shared/modules/payments/rolls.js";
import { hasMarketplaceSettlementSchema } from "../checkout/marketplace-settlements-schema.js";

// Keep capacity for returning every open marketplace payment even when the
// card goes to a different owner. The card lock precedes the reserve query so
// READ COMMITTED observes debits made by a previous holder of that lock.
export async function giftCardCreditLimit(client, cardId, amount, { cardLocked = false, refundedOrderId = null } = {}) {
  const limit = ROLLS_MAX_TRANSFER - amount;
  const marketplace = await hasMarketplaceSettlementSchema(client);
  if (!cardLocked) await client.query("SELECT id FROM business_gift_cards WHERE id=$1 FOR UPDATE", [cardId]);
  let held = 0;
  if (marketplace) {
    const { rows: [protectedOrders] } = await client.query(`
      SELECT COALESCE(SUM(amount),0) AS held FROM roll_marketplace_orders
      WHERE gift_card_id=$1 AND status IN ('reserved','fulfilled','disputed')
        AND ($2::text IS NULL OR id::text<>$2)`, [cardId, refundedOrderId]);
    held += Number(protectedOrders.held);
  }
  // Older deployments stored refundable card purchases either as an event
  // snapshot or in roll_store_purchases. Reserve their capacity as well, and
  // collapse matching identifiers so a mixed-version row is not counted twice.
  const { rows: [legacyOrders] } = await client.query(`
    SELECT COALESCE(SUM(amount),0) AS held FROM (
      SELECT source_id,MAX(amount) AS amount FROM (
        SELECT e.id::text AS source_id,e.amount
        FROM business_gift_card_events e
        LEFT JOIN business_gift_card_events r ON r.purchase_id=e.id AND r.kind='refund'
        WHERE e.card_id=$1 AND e.kind='spend' AND e.purchase IS NOT NULL AND r.id IS NULL
          AND ($2::text IS NULL OR e.id<>$2)
        UNION ALL
        SELECT p.id::text AS source_id,p.amount
        FROM roll_store_purchases p
        WHERE p.delivery->>'giftCardId'=$1 AND p.refunded_at IS NULL
          AND ($2::text IS NULL OR p.id<>$2)
      ) refundable GROUP BY source_id
    ) unique_refundable`, [cardId, refundedOrderId]);
  held += Number(legacyOrders.held);
  return Math.max(-1, limit - held);
}
