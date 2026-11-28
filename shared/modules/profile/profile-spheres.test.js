import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DEFAULT_ENABLED_SPHERES,
  enabledSphereIds,
  hasEnabledOptionalSpheres,
  isSphereEnabled,
  normalizeEnabledSpheres,
  PROFILE_SPHERE_IDS,
} from "./profile-spheres.js";

test("Wishlist is mandatory and the other four profile spheres are independent", () => {
  assert.deepEqual(normalizeEnabledSpheres([]), DEFAULT_ENABLED_SPHERES);
  assert.deepEqual(normalizeEnabledSpheres(["career", "health", "career", "unknown"]), ["health", "wishlist", "career"]);
  assert.deepEqual(normalizeEnabledSpheres(PROFILE_SPHERE_IDS, "business"), ["wishlist"]);
  const account = { enabledSpheres: ["wishlist", "education"] };
  assert.equal(isSphereEnabled(account, "wishlist"), true);
  assert.equal(isSphereEnabled(account, "education"), true);
  assert.equal(isSphereEnabled(account, "health"), false);
  assert.equal(hasEnabledOptionalSpheres(account), true);
});

test("legacy capability fixtures remain readable without changing persisted defaults", () => {
  assert.deepEqual(enabledSphereIds(null), ["wishlist"]);
  assert.deepEqual(enabledSphereIds({ canDiscoverSpheres: true }), PROFILE_SPHERE_IDS);
  assert.deepEqual(enabledSphereIds({ enabled_spheres: ["wishlist"], can_discover_spheres: true }), ["wishlist"]);
});
