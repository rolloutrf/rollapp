import { createHash } from "node:crypto";

export const wishSalePrefix = "wish-sale:";

export function wishSaleIdForWish(wishId) {
  return wishSalePrefix + createHash("sha256").update(wishId).digest("hex");
}

export function wishSaleStateByWishId(wishIds, rows) {
  const wishIdBySaleId = new Map(wishIds.map((wishId) => [wishSaleIdForWish(wishId), wishId]));
  return new Map(rows.flatMap((row) => {
    const wishId = wishIdBySaleId.get(row.id);
    if (!wishId) return [];
    return [[wishId, {
      id: row.id,
      space: row.space,
      active: Boolean(row.active && row.page_published),
    }]];
  }));
}
