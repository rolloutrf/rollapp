import assert from "node:assert/strict";
import { test } from "node:test";
import { privateSphereFromRequest, profileSpheresPatchSchema } from "./profile-spheres.js";

test("profile sphere patches accept only the five known sphere identifiers", () => {
  assert.equal(profileSpheresPatchSchema.safeParse(["wishlist", "health"]).success, true);
  assert.equal(profileSpheresPatchSchema.safeParse(["wishlist", "unknown"]).success, false);
  assert.equal(profileSpheresPatchSchema.safeParse("health").success, false);
});

test("private sphere access is inferred from API owners and explicit sharing input", () => {
  assert.equal(privateSphereFromRequest({ path: "/api/health/medications" }), "health");
  assert.equal(privateSphereFromRequest({ path: "/api/contacts" }), "career");
  assert.equal(privateSphereFromRequest({ path: "/api/sphere-shares", body: { sphere: "education" } }), "education");
  assert.equal(privateSphereFromRequest({ path: "/api/wishes" }), null);
});
