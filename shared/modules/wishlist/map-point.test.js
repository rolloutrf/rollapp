import assert from "node:assert/strict";
import test from "node:test";
import { mapPointUrl } from "./map-point.js";
import { mapWish } from "../../../server/modules/wishlist/wish-projection.js";

test("map pins retain latitude and longitude order in the editor and invert for Yandex", () => {
  const wish = mapWish({ map_point: "59.9, 30.3", url: "https://example.org/", space: "property" });
  assert.equal(wish.url, "https://example.org/");
  assert.equal(wish.mapPoint, "59.9, 30.3");
  assert.equal(mapPointUrl(wish.mapPoint), "https://yandex.ru/maps/?pt=30.3,59.9&z=17");
  assert.equal(mapPointUrl("-90; -180"), "https://yandex.ru/maps/?pt=-180,-90&z=17");
  assert.equal(mapWish({ map_point: null }).mapPoint, undefined);
});

test("only map links and valid coordinate pairs are clickable", () => {
  for (const link of ["https://yandex.ru/maps/-/test", "https://2gis.ru/spb/geo/1", "https://maps.app.goo.gl/abc"]) {
    assert.equal(mapPointUrl(link), link);
  }
  for (const value of ["", "91,0", "0,181", "1", "javascript:alert(1)", "https://yandex.ru.example.com/maps", "https://google.com/notmaps", "https://evil.com@ya.ru/maps/"]) {
    assert.equal(mapPointUrl(value), null);
  }
});
