import assert from "node:assert/strict";
import { test } from "node:test";
import { canAccessPrivateSpheres, canAccessSphere, serviceSwitcherItemsForUser } from "./service-navigation.js";

const services = [
  { id: "wishlist" },
  { id: "rolls" },
  { id: "identity" },
  { id: "career" },
];

test("only the private-sphere owner has access to private spheres", () => {
  assert.equal(canAccessPrivateSpheres({ enabledSpheres: ["wishlist", "health"] }), true);
  assert.equal(canAccessPrivateSpheres({ enabledSpheres: ["wishlist"] }), false);
  assert.equal(canAccessPrivateSpheres(null), false);
  assert.equal(canAccessSphere({ enabledSpheres: ["wishlist", "health"] }, "health"), true);
  assert.equal(canAccessSphere({ enabledSpheres: ["wishlist", "health"] }, "identity"), false);
});

test("the sphere switcher includes only the spheres enabled by this account", () => {
  assert.deepEqual(
    serviceSwitcherItemsForUser(services, { enabledSpheres: ["wishlist", "career"] }),
    [{ id: "wishlist" }, { id: "rolls" }, { id: "career" }],
  );
});

test("registered users discover rolls; guests discover only the wishlist", () => {
  assert.deepEqual(
    serviceSwitcherItemsForUser(services, { enabledSpheres: ["wishlist"] }),
    [{ id: "wishlist" }, { id: "rolls" }],
  );
  assert.deepEqual(serviceSwitcherItemsForUser(services, null), [{ id: "wishlist" }]);
});
