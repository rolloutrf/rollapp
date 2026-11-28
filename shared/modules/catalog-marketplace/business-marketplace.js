export const BUSINESS_MARKETPLACE_SPHERES = ["career", "contacts"];

// Keep legacy marketplace data readable for business profiles and order history,
// while exposing standalone marketplace pages only in explicitly supported
// sphere routes. Career uses its business catalog and personal offers instead.
export const BUSINESS_MARKETPLACE_ROUTE_SPHERES = [];

export const BUSINESS_MARKETPLACE_KINDS = ["store"];

export const BUSINESS_MARKETPLACE_KIND_LABELS = {
  store: "За роллы",
};

export function isBusinessMarketplaceSphere(value) {
  return BUSINESS_MARKETPLACE_SPHERES.includes(value);
}

export function businessMarketplacePath(sphere, kind = "store") {
  if (!BUSINESS_MARKETPLACE_ROUTE_SPHERES.includes(sphere) || kind !== "store") return null;
  return `/app/spheres/${sphere}/business/store`;
}
