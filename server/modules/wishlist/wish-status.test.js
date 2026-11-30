import assert from "node:assert/strict";
import test from "node:test";
import { updateOwnedWishStatus } from "./wish-status.js";

test("ordinary fulfillment commands preserve the final sold status", async () => {
  const calls = [];
  const query = async (sql, params) => {
    calls.push({ sql, params });
    return { rows: [{ status: "sold" }], rowCount: 1 };
  };

  assert.equal((await updateOwnedWishStatus(query, "owner", "wish", "fulfilled")).rows[0].status, "sold");
  assert.equal((await updateOwnedWishStatus(query, "owner", "wish")).rows[0].status, "sold");
  assert.match(calls[0].sql, /WHEN status='sold' THEN status ELSE \$3/);
  assert.match(calls[1].sql, /WHEN status='sold' THEN status WHEN status='fulfilled'/);
  assert.deepEqual(calls[0].params, ["wish", "owner", "fulfilled"]);
});
