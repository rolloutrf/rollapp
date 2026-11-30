import { createHash } from "node:crypto";
import { isWishSaleSpace } from "../../../shared/modules/wishlist/wishlist-business.js";

export const wishSalePrefix = "wish-sale:";
export const wishLinkedSalePattern = `^${wishSalePrefix}[0-9a-f]{64}$`;
const wishLinkedSaleId = new RegExp(wishLinkedSalePattern);
export const isWishLinkedSaleId = (id) => wishLinkedSaleId.test(id);

export function wishSaleIdForWish(wishId) {
  return wishSalePrefix + createHash("sha256").update(wishId).digest("hex");
}

export function wishSaleStateByWishId(wishIds, rows) {
  const wishIdBySaleId = new Map(wishIds.map((wishId) => [wishSaleIdForWish(wishId), wishId]));
  return new Map(rows.flatMap((row) => {
    const wishId = wishIdBySaleId.get(row.id);
    if (!wishId || !isWishSaleSpace(row.space)) return [];
    return [[wishId, {
      id: row.id,
      space: row.space,
      active: Boolean(row.active && row.page_published),
    }]];
  }));
}

export function wishSaleSourceByItemId(wishes, rows) {
  const linkedItemIds = new Set(rows.map(({ id }) => id).filter(isWishLinkedSaleId));
  return new Map(wishes.flatMap((wish) => {
    const itemId = wishSaleIdForWish(wish.id);
    if (!linkedItemIds.has(itemId)) return [];
    return [[itemId, { wishId: wish.id, sold: wish.status === "sold" }]];
  }));
}
