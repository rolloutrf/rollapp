import assert from "node:assert/strict";
import test from "node:test";
import { WISHLIST_SPACES, WISHLIST_SPACE_IDS, WISH_SALE_SPACES } from "./wishlist-business.js";

test("Wishlist spaces expose the shared property section", () => {
  assert.deepEqual(WISHLIST_SPACE_IDS, [
    "products", "places", "events", "media", "food", "transport", "property",
  ]);
  assert.deepEqual(WISHLIST_SPACES.find(({ id }) => id === "property"), {
    id: "property",
    label: "Пространство",
  });
  assert.deepEqual(WISH_SALE_SPACES, ["products", "transport", "property"]);
});
