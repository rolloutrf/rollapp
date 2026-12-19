import { canonicalCatalogUrl } from "../catalog-marketplace/catalog-url.js";

function compareOffers(left, right) {
  return Number(right.available === true) - Number(left.available === true)
    || Number(right.score || 0) - Number(left.score || 0)
    || (left.price ?? Infinity) - (right.price ?? Infinity);
}

function serviceKey(offer) {
  if (offer.marketplaceId) return offer.marketplaceId;
  try {
    return new URL(offer.url).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return String(offer.marketplace || "source").toLowerCase();
  }
}

// Only the current wish owns the link. A cached or resolved card may refresh
// its details, but must never replace the merchant URL or take its slot.
export function rankMarketplaceOffers(offers, source) {
  const sourceKey = source?.url && (canonicalCatalogUrl(source.url) || source.url);
  let original = sourceKey ? { ...source, source: true } : null;
  const alternatives = new Map();
  for (const offer of offers) {
    if (!offer?.url) continue;
    const key = canonicalCatalogUrl(offer.url) || offer.url;
    if (key === sourceKey) {
      if (!original.sourceUpdated && (!offer.source || offer.sourceUpdated)) {
        original = { ...original, ...offer, url: source.url, source: true, sourceUpdated: true };
      }
    } else if (!offer.source && !alternatives.has(key)) {
      alternatives.set(key, offer);
    }
  }
  const bestByService = new Map();
  for (const offer of alternatives.values()) {
    const key = serviceKey(offer);
    const current = bestByService.get(key);
    if (!current || compareOffers(offer, current) < 0) bestByService.set(key, offer);
  }
  const ranked = [...bestByService.values()].sort(compareOffers);
  return original ? [original, ...ranked] : ranked;
}
