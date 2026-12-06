export const WISHLIST_SPACES = [
  { id: "products", label: "Товары" }, { id: "places", label: "Места" },
  { id: "events", label: "События" }, { id: "media", label: "Медиа" },
  { id: "food", label: "Еда" }, { id: "transport", label: "Транспорт" },
  { id: "property", label: "Пространство" },
];
export const WISHLIST_SPACE_IDS = WISHLIST_SPACES.map(({ id }) => id);
export const WISH_SALE_SPACES = Object.freeze(["products", "transport", "property"]);
export const isWishSaleSpace = (space) => WISH_SALE_SPACES.includes(space);

export function canManageWishlistSpace(account, space) {
  return (account?.accountType ?? account?.account_type) === "business"
    && (account?.businessCategory ?? account?.business_category) === "seller"
    && WISHLIST_SPACE_IDS.includes(space)
    && (!(account?.sellerSpace ?? account?.seller_space) || (account.sellerSpace ?? account.seller_space) === space);
}

export function canManageWishSales(account, space) {
  return WISHLIST_SPACE_IDS.includes(space)
    && ((account?.accountType ?? account?.account_type) === "personal" || canManageWishlistSpace(account, space));
}
export const WISHLIST_LISTING_LIMIT = 24;
export const WISHLIST_LISTING_LIFETIME_DAYS = 24;
export const WISHLIST_OFFER_RECIPIENT_LIMIT = 20;
export const WISHLIST_OFFER_ADDON_LIMIT = 8;
