import { readFile } from "node:fs/promises";

const seedUrl = new URL("./seed-data/places-spb.json", import.meta.url);
const policyUrl = new URL("./seed-data/place-listing-space-plan.json", import.meta.url);

export function buildPlaceListingSpacePlan(seed, policy) {
  if (!seed || !Array.isArray(seed.places) || typeof seed.space !== "string" || !seed.space) {
    throw new Error("Place seed must define a source space and places array");
  }
  if (!policy || policy.sourceSpace !== seed.space || typeof policy.targetSpace !== "string" || !policy.targetSpace) {
    throw new Error("Place space policy must match the seed source space and define a target space");
  }
  const bySlug = new Map(seed.places.map(place => [place?.slug, place]));
  if (bySlug.size !== seed.places.length || bySlug.has(undefined)) throw new Error("Place seed slugs must be present and unique");
  const categories = new Set(Array.isArray(policy.sourceCategories) ? policy.sourceCategories : []);
  const additional = Array.isArray(policy.additional) ? policy.additional : [];
  const additionalSlugs = new Set(additional.map(entry => entry?.slug));
  if (additionalSlugs.size !== additional.length || additionalSlugs.has(undefined)) throw new Error("Additional product slugs must be present and unique");
  for (const entry of additional) {
    if (!bySlug.has(entry.slug)) throw new Error(`Unknown additional product place: ${entry.slug}`);
    if (typeof entry.reason !== "string" || !entry.reason || typeof entry.evidence !== "string" || !entry.evidence) {
      throw new Error(`Additional product place ${entry.slug} requires reason and evidence`);
    }
  }
  const candidates = seed.places.filter(place => categories.has(place.category) || additionalSlugs.has(place.slug));
  if (candidates.length !== policy.expectedCount) {
    throw new Error(`Expected ${policy.expectedCount} product places, found ${candidates.length}`);
  }
  const candidateSlugs = new Set(candidates.map(place => place.slug));
  const foodSlugs = new Set();
  for (const { slug, reason, evidence } of policy.food ?? []) {
    if (!candidateSlugs.has(slug) || foodSlugs.has(slug) || !reason || !evidence) {
      throw new Error(`Invalid reviewed food listing: ${slug}`);
    }
    foodSlugs.add(slug);
  }
  for (const entry of Array.isArray(policy.reviewedExclusions) ? policy.reviewedExclusions : []) {
    if (!bySlug.has(entry?.slug)) throw new Error(`Unknown reviewed exclusion: ${entry?.slug}`);
    if (candidateSlugs.has(entry.slug)) throw new Error(`Reviewed exclusion is selected as a product: ${entry.slug}`);
  }
  return {
    seed,
    policy,
    candidates,
    candidateSlugs,
    foodSlugs,
    targetSpaceBySlug: new Map(candidates.map(place => [place.slug, foodSlugs.has(place.slug) ? "food" : policy.targetSpace])),
  };
}

export async function readPlaceListingSpacePlan() {
  const [seed, policy] = await Promise.all([
    readFile(seedUrl, "utf8").then(JSON.parse),
    readFile(policyUrl, "utf8").then(JSON.parse),
  ]);
  return buildPlaceListingSpacePlan(seed, policy);
}
