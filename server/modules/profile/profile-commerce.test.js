import assert from "node:assert/strict";
import { test } from "node:test";
import { isCommerceFeatureEnabled, PROFILE_COMMERCE_FEATURES } from "../../../shared/modules/profile/profile-commerce.js";
import { normalizeEnabledSpheres } from "../../../shared/modules/profile/profile-spheres.js";
import { mergeProfileSectionPreferences, profileCommercePatchSchema, readCommercePreferences } from "./profile-commerce.js";

test("commerce preferences default to off for accounts and require known boolean settings", () => {
  for (const id of PROFILE_COMMERCE_FEATURES) {
    assert.equal(isCommerceFeatureEnabled({}, id), false);
    assert.equal(readCommercePreferences(["wishlist"])[id], false);
    assert.equal(isCommerceFeatureEnabled(null, id), true);
    assert.equal(profileCommercePatchSchema.safeParse({ [id]: false }).success, true);
  }
  for (const patch of [{}, { finance: "false" }, { health: false }, { id: "someone-else", finance: false }]) {
    assert.equal(profileCommercePatchSchema.safeParse(patch).success, false);
  }
});

test("changing one preference preserves other choices and pre-existing sphere access", () => {
  const stored = ["health", "wishlist"];
  const enabled = mergeProfileSectionPreferences(stored, null, { finance: true, marketplace: true });
  assert.deepEqual(normalizeEnabledSpheres(enabled), stored);
  const requestedSpheres = ["identity", "wishlist"];
  const revised = mergeProfileSectionPreferences(enabled, requestedSpheres, { fundraisers: true, marketplace: false });
  assert.deepEqual(normalizeEnabledSpheres(revised), requestedSpheres);
  assert.deepEqual(requestedSpheres, ["identity", "wishlist"]);
  const preferences = readCommercePreferences(revised);
  assert.deepEqual(preferences, { finance: true, transfers: false, fundraisers: true, certificates: false, marketplace: false });
  assert.equal(isCommerceFeatureEnabled({ commercePreferences: preferences }, "transfers"), false);
  assert.deepEqual(mergeProfileSectionPreferences(revised, null, { marketplace: false }), revised);
});
