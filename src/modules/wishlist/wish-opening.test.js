import assert from "node:assert/strict";
import test from "node:test";
import { WISH_OPEN_MODE, resolveWishOpenMode, wishOpenAccessibleName } from "./wish-opening.js";

test("an authored wish opens in edit mode", () => {
  const wish = { id: "own", title: "Кофемолка" };
  assert.equal(resolveWishOpenMode({ wish, isAuthor: true }), WISH_OPEN_MODE.EDIT);
  assert.equal(wishOpenAccessibleName(wish, WISH_OPEN_MODE.EDIT), "Редактировать желание «Кофемолка»");
});

test("foreign and shared wishes keep the detail view", () => {
  const foreign = { id: "foreign", title: "Книга" };
  const shared = { id: "shared", title: "Поездка", sharedBy: { id: "author" } };
  assert.equal(resolveWishOpenMode({ wish: foreign, isAuthor: false }), WISH_OPEN_MODE.VIEW);
  assert.equal(resolveWishOpenMode({ wish: shared, isAuthor: true }), WISH_OPEN_MODE.VIEW);
  assert.equal(resolveWishOpenMode({ wish: null, isAuthor: true }), WISH_OPEN_MODE.VIEW);
  assert.equal(wishOpenAccessibleName(foreign), "Открыть желание «Книга»");
});
