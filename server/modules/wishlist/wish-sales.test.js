import assert from "node:assert/strict";
import test from "node:test";
import { wishSaleIdForWish, wishSaleSourceByItemId, wishSaleStateByWishId } from "./wish-sales.js";

test("wish sale state is derived from the published listing without replacing fulfilled status", () => {
  const firstId = wishSaleIdForWish("wish-1");
  assert.equal(firstId, wishSaleIdForWish("wish-1"));
  assert.notEqual(firstId, wishSaleIdForWish("wish-2"));
  assert.match(firstId, /^wish-sale:[0-9a-f]{64}$/);

  const states = wishSaleStateByWishId(["wish-1", "wish-2"], [
    { id: firstId, space: "products", active: true, page_published: true },
    { id: wishSaleIdForWish("wish-2"), space: "products", active: true, page_published: false },
    { id: "wish-sale:manual:unrelated", space: "products", active: true, page_published: true },
  ]);

  assert.deepEqual(states.get("wish-1"), { id: firstId, space: "products", active: true });
  assert.deepEqual(states.get("wish-2"), { id: wishSaleIdForWish("wish-2"), space: "products", active: false });
  assert.equal(states.size, 2);
});

test("linked sale items expose their source wish and durable sold state", () => {
  const fulfilled = { id: "wish-fulfilled", status: "fulfilled" };
  const sold = { id: "wish-sold", status: "sold" };
  const sources = wishSaleSourceByItemId([fulfilled, sold, { id: "unrelated", status: "sold" }], [
    { id: wishSaleIdForWish(fulfilled.id) },
    { id: wishSaleIdForWish(sold.id) },
    { id: "wish-sale:manual:unrelated" },
  ]);

  assert.deepEqual(sources.get(wishSaleIdForWish(fulfilled.id)), { wishId: fulfilled.id, sold: false });
  assert.deepEqual(sources.get(wishSaleIdForWish(sold.id)), { wishId: sold.id, sold: true });
  assert.equal(sources.size, 2);
});
