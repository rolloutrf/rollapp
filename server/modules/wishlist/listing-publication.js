import { WISHLIST_LISTING_LIFETIME_DAYS, WISHLIST_LISTING_LIMIT } from "../../../shared/modules/wishlist/wishlist-business.js";

// For business listings updated_at records the current publication's start.
// The seller's other edits deliberately leave that clock alone.
export const listingExpiresAt = (alias) => `${alias}.updated_at + INTERVAL '${WISHLIST_LISTING_LIFETIME_DAYS * 24} hours'`;
export const activeBusinessListing = (alias) => `${alias}.active AND ${listingExpiresAt(alias)} > statement_timestamp()`;
export const activeWishlistListing = (alias, account) => `${alias}.active AND (${account}.account_type='personal' OR ${listingExpiresAt(alias)} > statement_timestamp())`;

export async function hasFreeListingSlot(client, ownerId) {
  const { rows: [usage] } = await client.query(
    `SELECT count(*)::int AS active FROM wishlist_business_items i
     JOIN wishlist_business_pages p ON p.business_user_id=i.business_user_id AND p.space=i.space
     JOIN users u ON u.id=i.business_user_id
     WHERE i.business_user_id=$1 AND ${activeBusinessListing("i")} AND p.published
       AND (u.seller_space IS NULL OR u.seller_space=i.space)`,
    [ownerId],
  );
  return usage.active < WISHLIST_LISTING_LIMIT;
}
