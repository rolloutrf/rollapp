import assert from "node:assert/strict";
import test from "node:test";
import { readPlaceListingSpacePlan } from "./place-listing-space-plan.mjs";

test("product place plan selects reviewed sellers and excludes false matches", async () => {
  const plan = await readPlaceListingSpacePlan();
  assert.equal(plan.seed.places.length, 336);
  assert.equal(plan.candidates.length, 63);
  assert.deepEqual(
    Object.fromEntries(["brand", "shop", "market"].map(category => [category, plan.candidates.filter(place => place.category === category).length])),
    { brand: 22, shop: 24, market: 7 },
  );
  assert.equal(plan.policy.additional.length, 10);
  assert.equal(plan.foodSlugs.size, 10);
  assert.equal(plan.targetSpaceBySlug.get("shozhu-0221"), "food");
  assert.equal(plan.targetSpaceBySlug.get("shozhu-0214"), "products");
  for (const slug of ["shozhu-0056", "shozhu-0136", "shozhu-0137", "shozhu-0175", "shozhu-0176", "shozhu-0182", "shozhu-0186", "shozhu-0247", "shozhu-0302", "shozhu-0303"]) {
    assert(plan.candidateSlugs.has(slug), `reviewed seller is missing: ${slug}`);
  }
  for (const slug of ["shozhu-0047", "shozhu-0123", "shozhu-0168", "shozhu-0300", "shozhu-0305", "shozhu-0318", "shozhu-0336"]) {
    assert(!plan.candidateSlugs.has(slug), `reviewed non-seller was selected: ${slug}`);
  }
});
