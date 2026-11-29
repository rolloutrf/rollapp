import assert from "node:assert/strict";
import test from "node:test";
import { wishSaleIdForWish, wishSaleStateByWishId } from "./wish-sales.js";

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
