import assert from "node:assert/strict";
import express from "express";
import { once } from "node:events";
import test from "node:test";
import { WISHLIST_SPACE_IDS } from "../../../shared/modules/wishlist/wishlist-business.js";
import { placeListingsSchema, placeListingsSpaceConstraints, projectPlaceListing, registerPlaceListingRoutes, spaceSchema, waitBodySchema } from "./place-listings.js";

test("wait body requires a strict boolean", () => {
  assert.deepEqual(waitBodySchema.parse({ waiting: true }), { waiting: true });
  assert.deepEqual(waitBodySchema.parse({ waiting: false }), { waiting: false });
  for (const value of [undefined, null, "", "true", 1, { waiting: "yes" }, ["waiting"]]) {
    assert.equal(waitBodySchema.safeParse(value).success, false);
  }
  assert.equal(waitBodySchema.safeParse({ waiting: true, extra: 1 }).success, false);
});

test("space schema accepts only Wishlist spaces", () => {
  for (const space of WISHLIST_SPACE_IDS) assert.equal(spaceSchema.parse(space), space);
  for (const space of [undefined, "", "place", "places ", ["places"], null]) {
    assert.equal(spaceSchema.safeParse(space).success, false);
  }
});

test("place listings schema constrains space and keys the waitlist per place and user", () => {
  assert.match(placeListingsSchema, /CREATE TABLE IF NOT EXISTS place_listings/);
  assert.match(placeListingsSchema, /CREATE TABLE IF NOT EXISTS place_waitlist/);
  assert.match(placeListingsSchema, /UNIQUE\(space, slug\)/);
  assert.match(placeListingsSchema, /PRIMARY KEY\(place_id, user_id\)/);
  assert.match(placeListingsSchema, /REFERENCES place_listings\(id\) ON DELETE CASCADE/);
  assert.match(placeListingsSchema, /REFERENCES users\(id\) ON DELETE CASCADE/);
  for (const space of WISHLIST_SPACE_IDS) {
    assert.ok(placeListingsSchema.includes(`'${space}'`), `schema CHECK misses space ${space}`);
    assert.ok(placeListingsSpaceConstraints.includes(`'${space}'`), `constraint migration misses space ${space}`);
  }
});

test("place listing projection exposes safe Yandex Maps metadata and the card image", () => {
  const projected = projectPlaceListing({
    slug: "aurora",
    category_label: "Кино",
    subcategory: "кинотеатр",
    addresses: ["Невский просп., 60"],
    links: [
      { type: "site", url: "https://example.test" },
      {
        type: "yandex-maps",
        url: "https://yandex.ru/maps/org/avrora/1089479202/",
        id: "1089479202",
        title: "Аврора",
        address: "Санкт-Петербург, Невский проспект, 60",
        coordinates: [30.335, 59.934],
        categories: ["Кинотеатр"],
        rating: 4.9,
        ratingCount: 10743,
        reviewCount: 3722,
        workingTimeText: "ежедневно, 10:00–23:00",
        phones: ["+7 (812) 942-80-20"],
        urls: ["https://avrora.spb.ru/"],
        socialLinks: [{ type: "telegram", href: "https://t.me/avrora_cinema_spb", readableHref: "ignored" }],
        imageUrl: "https://avatars.mds.yandex.net/place.jpg",
        photoUrls: [
          "https://avatars.mds.yandex.net/place.jpg",
          "https://avatars.mds.yandex.net/gallery-2.jpg",
          "javascript:alert(1)",
        ],
        internal: "not public",
      },
    ],
  });
  assert.equal(projected.description, "Кинотеатр в Санкт-Петербурге. Адрес: Невский просп., 60.");
  assert.equal(projected.imageUrl, "https://avatars.mds.yandex.net/place.jpg");
  assert.deepEqual(projected.links, [
    { type: "site", url: "https://example.test" },
    { type: "yandex-maps", url: "https://yandex.ru/maps/org/avrora/1089479202/" },
  ]);
  assert.deepEqual(projected.yandex, {
    id: "1089479202",
    url: "https://yandex.ru/maps/org/avrora/1089479202/",
    galleryUrl: "https://yandex.ru/maps/org/avrora/1089479202/gallery/",
    title: "Аврора",
    address: "Санкт-Петербург, Невский проспект, 60",
    coordinates: [30.335, 59.934],
    categories: ["Кинотеатр"],
    rating: 4.9,
    ratingCount: 10743,
    reviewCount: 3722,
    workingTimeText: "ежедневно, 10:00–23:00",
    phones: ["+7 (812) 942-80-20"],
    urls: ["https://avrora.spb.ru/"],
    socialLinks: [{ type: "telegram", href: "https://t.me/avrora_cinema_spb" }],
    photos: [
      "https://avatars.mds.yandex.net/place.jpg",
      "https://avatars.mds.yandex.net/gallery-2.jpg",
    ],
  });
  assert.equal(projectPlaceListing({ links: [{ type: "yandex-maps", url: "https://yandex.ru/maps/", rating: null }] }).yandex.rating, null);
  assert.equal(projectPlaceListing({ categoryLabel: "Театр", links: [] }).description, "Театр в подборке мест Санкт-Петербурга.");
});

test("place listing projection exposes allowlisted The Scouts metadata and photos", () => {
  const projected = projectPlaceListing({
    name: "Кофейня",
    links: [{
      type: "the-scouts",
      url: "https://thescouts.ru/place/coffee/",
      title: "Кофейня",
      address: "Невский просп., 1",
      coordinates: [30.32, 59.93],
      tags: ["Кофейня", "Завтраки"],
      workingTimeText: "ежедневно 09:00–21:00",
      imageUrl: "https://scouts.storage.yandexcloud.net/production/coffee.jpg",
      photoUrls: [
        "https://scouts.storage.yandexcloud.net/production/coffee.jpg",
        "https://cdn.thescouts.ru/places/inside.webp",
        "https://33a50f66-scouts.s3.twcstorage.ru/places/legacy.jpg",
        "https://s3.twcstorage.ru/33a50f66-scouts/places/old.jpg",
        "https://s3.twcstorage.ru/foreign-bucket/ignored.jpg",
        "https://scouts.storage.yandexcloud.net/production/unsupported.HEIC",
        "https://example.test/foreign.jpg",
      ],
    }, {
      type: "the-scouts",
      url: "javascript:alert(1)",
      photoUrls: ["https://scouts.storage.yandexcloud.net/production/ignored.jpg"],
    }],
  });
  assert.equal(projected.imageUrl, "https://scouts.storage.yandexcloud.net/production/coffee.jpg");
  assert.deepEqual(projected.scout, {
    url: "https://thescouts.ru/place/coffee/",
    title: "Кофейня",
    address: "Невский просп., 1",
    addresses: ["Невский просп., 1"],
    coordinates: [30.32, 59.93],
    tags: ["Кофейня", "Завтраки"],
    workingTimeText: "ежедневно 09:00–21:00",
    photos: [
      "https://scouts.storage.yandexcloud.net/production/coffee.jpg",
      "https://cdn.thescouts.ru/places/inside.webp",
      "https://33a50f66-scouts.s3.twcstorage.ru/places/legacy.jpg",
      "https://s3.twcstorage.ru/33a50f66-scouts/places/old.jpg",
    ],
  });
});

test("places list types the optional user parameter inside the CASE/EXISTS guard", async () => {
  // PostgreSQL cannot infer $2's type when it only occurs inside EXISTS within a
  // CASE expression (42P08 could not determine data type of parameter $2), so the
  // query must carry an explicit ::text cast on every $2 occurrence.
  const queries = [];
  const query = async (text, params) => { queries.push({ text, params }); return { rows: [] }; };
  const app = express();
  registerPlaceListingRoutes(app, {
    requireAuth: (req, _res, next) => { req.user = { id: "u1", account_type: "personal" }; next(); },
    query,
    transaction: async () => ({}),
  });
  const listener = app.listen(0);
  await once(listener, "listening");
  try {
    const address = `http://127.0.0.1:${listener.address().port}`;
    const response = await fetch(`${address}/api/wishlist-business/places/places`);
    assert.equal(response.status, 200);
    const list = queries.find(({ text }) => text.includes("FROM place_listings"));
    assert.ok(list, "places list query was not issued");
    assert.ok(!/\$2(?!::)/.test(list.text), "places list query leaves $2 without an explicit ::text cast");
    assert.deepEqual(list.params, ["places", "u1"]);
  } finally { await new Promise(resolve => listener.close(resolve)); }
});
