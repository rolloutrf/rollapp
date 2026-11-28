import assert from "node:assert/strict";
import test from "node:test";
import { describePlaceListing } from "./place-listing-description.js";

test("place description preserves authored copy", () => {
  assert.equal(describePlaceListing({ description: "  Авторское описание.  " }), "Авторское описание.");
});

test("place description uses the specific type and source address", () => {
  assert.equal(describePlaceListing({
    categoryLabel: "Бар",
    subcategory: "пивоварня и тапрум",
    addresses: ["Курляндская ул., 48"],
  }), "Пивоварня и тапрум в Санкт-Петербурге. Адрес: Курляндская ул., 48.");
});

test("place description has a neutral fallback without an address", () => {
  assert.equal(describePlaceListing({ categoryLabel: "Театр", addresses: [] }), "Театр в подборке мест Санкт-Петербурга.");
});

test("generic places may use their verified Yandex category", () => {
  assert.equal(describePlaceListing({
    categoryLabel: "Место",
    addresses: ["Александровский парк, 4"],
    links: [{ type: "yandex-maps", categories: ["Планетарий", "Музей"] }],
  }), "Планетарий в Санкт-Петербурге. Адрес: Александровский парк, 4.");
});
