import assert from "node:assert/strict";
import test from "node:test";
import {
  groupScoutCoffeePlaces,
  normalizeScoutName,
  parseScoutPlacesHtml,
  planScoutPlaceImport,
  selectScoutCoffeePlaces,
  validScoutImageUrl,
} from "./scout-place-import.mjs";

const record = (overrides = {}) => ({
  id: 10,
  name: "Дринкит",
  discount: "drinkit",
  adress: "Невский просп., 1",
  description: "Кофейня со спешелти-кофе.",
  location: [59.93, 30.32],
  images: ["https://scouts.storage.yandexcloud.net/production/place.jpg"],
  instagram: "drinkit",
  tags: ["Кофейня"],
  working_hours: { mon: { open: "09:00", close: "21:00" } },
  archived: false,
  is_published: true,
  ...overrides,
});

test("Scout page parser and Petersburg coffee filter reject unrelated records", () => {
  const places = parseScoutPlacesHtml(`<script>places = ${JSON.stringify([
    record(),
    record({ id: 11, name: "Москва", location: [55.75, 37.61] }),
    record({ id: 12, name: "Не кофейня", tags: ["Ресторан"] }),
    record({ id: 13, name: "Архив", archived: true }),
  ])};</script>`);
  assert.deepEqual(selectScoutCoffeePlaces(places).map(place => place.id), [10]);
});

test("Scout brands aggregate branches and deliberate aliases", () => {
  const groups = groupScoutCoffeePlaces([
    record({ id: 1, name: "Bolshecoffee" }),
    record({ id: 2, name: "Больше кофе" }),
    record({ id: 3, name: "Дринкит" }),
    record({ id: 4, name: "Дринкит " }),
  ]);
  assert.deepEqual(groups.map(group => group.records.map(place => place.id)).sort((left, right) => left[0] - right[0]), [[1, 2], [3, 4]]);
  assert.equal(normalizeScoutName("«Кофе & Co.»"), "кофеandco");
});

test("Scout image allowlist accepts its HTTPS storage and rejects foreign or HEIC media", () => {
  assert.equal(validScoutImageUrl("https://scouts.storage.yandexcloud.net/production/place.jpg"), "https://scouts.storage.yandexcloud.net/production/place.jpg");
  assert.equal(validScoutImageUrl("https://cdn.thescouts.ru/places/place.webp"), "https://cdn.thescouts.ru/places/place.webp");
  assert.equal(validScoutImageUrl("https://33a50f66-scouts.s3.twcstorage.ru/places/place.jpg"), "https://33a50f66-scouts.s3.twcstorage.ru/places/place.jpg");
  assert.equal(validScoutImageUrl("https://s3.twcstorage.ru/33a50f66-scouts/places/place.jpg"), "https://s3.twcstorage.ru/33a50f66-scouts/places/place.jpg");
  assert.equal(validScoutImageUrl("https://s3.twcstorage.ru/another-bucket/place.jpg"), "");
  assert.equal(validScoutImageUrl("https://scouts.storage.yandexcloud.net/production/place.HEIC"), "");
  assert.equal(validScoutImageUrl("https://example.test/place.jpg"), "");
  assert.equal(validScoutImageUrl("javascript:alert(1)"), "");
});

test("import plan merges a known place and creates one idempotent branch card", () => {
  const records = [
    record({ id: 20, name: "Сцепка", discount: "stsepka", adress: "Набережная, 1" }),
    record({ id: 30, name: "Дринкит", discount: "drinkit-one", adress: "Невский, 1" }),
    record({ id: 31, name: "Дринкит", discount: "drinkit-two", adress: "Литейный, 2" }),
  ];
  const existing = [{
    id: "existing", space: "places", slug: "stsepka", name: "«Сцепка Coffee»", source: "shozhu",
    description: "Кофейня в Санкт-Петербурге. Адрес: Набережная, 1.", addresses: ["Набережная, 1"],
    links: [{ type: "yandex-maps", url: "https://yandex.ru/maps/org/stsepka/1/", coordinates: [30.32, 59.93] }],
  }, {
    id: "product", space: "products", slug: "drinkit", name: "Дринкит", source: "shozhu", description: "Товар",
    addresses: [], links: [],
  }];
  const plan = planScoutPlaceImport({ records, existing });
  assert.equal(plan.updates.length, 1);
  assert.equal(plan.updates[0].id, "existing");
  assert.equal(plan.updates[0].description, "Кофейня со спешелти-кофе.");
  assert.equal(plan.additions.length, 1);
  assert.equal(plan.additions[0].name, "Дринкит");
  assert.deepEqual(plan.additions[0].addresses, ["Невский, 1", "Литейный, 2"]);
  assert(plan.additions[0].links.some(link => link.type === "yandex-maps"));
  assert.equal(plan.additions[0].links.filter(link => link.type === "the-scouts").length, 2);
});
