import assert from "node:assert/strict";
import test from "node:test";
import { BUSINESS_CATEGORIES } from "../../../shared/modules/catalog-marketplace/business-accounts.js";
import { WISHLIST_SPACE_IDS } from "../../../shared/modules/wishlist/wishlist-business.js";
import { registrationAccountSchema as schema } from "./business-accounts.js";

test("new business registration requires exactly one recognized category", () => {
  for (const category of BUSINESS_CATEGORIES) {
    const value = { accountType: "business", businessCategory: category.id, ...(category.id === "seller" ? { sellerSpace: "products" } : {}) };
    assert.deepEqual(schema.parse(value), value);
  }
  for (const category of [undefined, null, "", "admin", ["doctor", "seller"]]) {
    const result = schema.safeParse({ accountType: "business", businessCategory: category });
    assert.equal(result.success, false);
    assert(result.error.issues.some(({ path }) => path[0] === "businessCategory"));
  }
});

test("personal registration stays category-free and rejects submitted business categories", () => {
  assert.equal(schema.parse({}).accountType, "personal");
  assert(schema.safeParse({ accountType: "personal", businessCategory: null }).success);
  assert.equal(schema.safeParse({ accountType: "personal", businessCategory: "doctor" }).success, false);
  assert.equal(schema.safeParse({ accountType: "admin", businessCategory: "doctor" }).success, false);
});

test("seller registration requires a Wishlist space and other accounts cannot carry it", () => {
  assert.equal(schema.safeParse({ accountType: "business", businessCategory: "seller" }).success, false);
  for (const sellerSpace of WISHLIST_SPACE_IDS) {
    assert.equal(schema.parse({ accountType: "business", businessCategory: "seller", sellerSpace }).sellerSpace, sellerSpace);
  }
  for (const value of [{ accountType: "personal" }, { accountType: "business", businessCategory: "doctor" }]) {
    assert.equal(schema.safeParse({ ...value, sellerSpace: "products" }).success, false);
  }
});
