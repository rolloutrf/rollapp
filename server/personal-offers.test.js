import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { createPersonalOfferSchema, createPersonalOffer, payPersonalOffer, personalOfferFromRow } from "./personal-offers.js";
import { createWishlistTargetedOffers, targetedOfferSchema } from "./modules/wishlist/wishlist-targeted-offers.js";

const input = () => ({ itemId: "item", recipientId: "buyer", priceRolls: 50, durationHours: 24, idempotencyKey: randomUUID() });
function scripted(steps) {
  const calls = [];
  return { calls, async query(sql, params) {
    calls.push({ sql, params });
    const step = steps.shift();
    assert(step, `Unexpected SQL: ${sql}`);
    assert.match(sql, step[0]);
    const rows = step[1] || [];
    return { rows, rowCount: rows.length };
  }, done() { assert.equal(steps.length, 0); } };
}
const reject = (operation, code) => assert.rejects(operation, e => e.code === code);

test("offer terms require integer rolls, bounded duration and a stable request key", () => {
  assert(createPersonalOfferSchema.safeParse(input()).success);
  for (const changes of [{ priceRolls: 0 }, { priceRolls: 1.5 }, { priceRolls: 1000001 }, { durationHours: 0 }, { durationHours: 721 }, { durationHours: 1.2 }, { fulfillmentTerms: "x".repeat(241) }, { idempotencyKey: "bad" }, { purchaseId: "forged" }]) {
    assert.equal(createPersonalOfferSchema.safeParse({ ...input(), ...changes }).success, false);
  }
});
test("creation rejects personal sellers, self offers, unavailable or another business's item", async () => {
  const personal = scripted([[/account_type='business' FOR UPDATE/, []]]);
  await reject(createPersonalOffer(personal, "seller", input()), "BUSINESS_REQUIRED"); personal.done();
  await reject(createPersonalOffer(scripted([]), "buyer", input()), "SELF_OFFER");
  const foreign = scripted([[/account_type='business'/, [{ id: "seller" }]], [/idempotency_key/, []], [/business_user_id=\$2 AND active=TRUE FOR SHARE/, []]]);
  await reject(createPersonalOffer(foreign, "seller", input()), "PRODUCT_NOT_FOUND"); foreign.done();
});
test("creating an offer requires explicit brand consent and freezes the terms", async () => {
  const steps = [[/account_type='business'/, [{ id: "seller", account_type: "business" }]], [/idempotency_key/, []], [/FROM business_marketplace_items/, [{ title: "Original title", sphere: "education" }]], [/account_type='personal'/, [{ id: "buyer" }]]];
  const unsubscribed = scripted([...steps, [/FROM sphere_section_shares.*brand-offers.*FOR SHARE/s, []]]);
  await reject(createPersonalOffer(unsubscribed, "seller", input()), "OFFER_CONSENT_REQUIRED"); unsubscribed.done();
  const client = scripted([...steps, [/FROM sphere_section_shares.*brand-offers.*FOR SHARE/s, [{ one: 1 }]], [/INSERT INTO business_personal_offers/, []]]);
  const data = input(); const result = await createPersonalOffer(client, "seller", data);
  assert.equal(result.replayed, false);
  assert.deepEqual(client.calls.at(-2).params, ["buyer", "seller"]);
  assert.deepEqual(client.calls.at(-1).params.slice(1), ["seller", "buyer", "item", "Original title", 50, 24, data.idempotencyKey, null]);
  assert.match(client.calls.at(-1).sql, /clock_timestamp/); client.done();

  const withTerms = scripted([...steps, [/FROM sphere_section_shares.*brand-offers.*FOR SHARE/s, [{ one: 1 }]], [/INSERT INTO business_personal_offers.*fulfillment_terms/s, []]]);
  await createPersonalOffer(withTerms, "seller", { ...data, fulfillmentTerms: " В течение 3 дней " });
  assert.equal(withTerms.calls.at(-1).params.at(-1), "В течение 3 дней");
  withTerms.done();
});
test("creation retries preserve the original expiry and reject different terms", async () => {
  const data = { ...input(), fulfillmentTerms: "За три дня" };
  const row = { id: randomUUID(), item_id: data.itemId, recipient_id: data.recipientId, price_rolls: "50", duration_hours: "24", fulfillment_terms: data.fulfillmentTerms };
  for (const changes of [{}, { priceRolls: 51 }, { fulfillmentTerms: "За неделю" }]) {
    const client = scripted([[/FOR UPDATE/, [{ id: "seller" }]], [/idempotency_key/, [row]]]);
    if (Object.keys(changes).length) await reject(createPersonalOffer(client, "seller", { ...data, ...changes }), "IDEMPOTENCY_CONFLICT");
    else assert.deepEqual(await createPersonalOffer(client, "seller", data), { id: row.id, replayed: true });
    client.done();
  }
});
test("payment is private and paid retries never touch balances, including after expiry", async () => {
  const id = randomUUID();
  const other = scripted([[/recipient_id=\$2 FOR UPDATE/, []]]);
  await reject(payPersonalOffer(other, "other", id), "OFFER_NOT_FOUND");
  assert.deepEqual(other.calls[0].params, [id, "other"]); other.done();
  const paid = scripted([[/FOR UPDATE/, [{ purchase_id: "purchase" }]], [/payment.id AS payment_id/, [{
    id, purchase_id: "purchase", recipient_id: "buyer", price_rolls: "50", refunded_at: null, evidence_issue: null,
  }]]]);
  assert.deepEqual(await payPersonalOffer(paid, "buyer", id), { id: "purchase", replayed: true }); paid.done();
  await reject(payPersonalOffer(scripted([]), "buyer", "invalid"), "OFFER_NOT_FOUND");
});
test("status keeps paid and expired history when payment access changes", () => {
  const row = { id: randomUUID(), price_rolls: "50", expired: true, purchase_id: "purchase", idempotency_key: "secret" };
  assert.equal(personalOfferFromRow(row).status, "paid");
  assert.equal(personalOfferFromRow({ ...row, refunded_at: "2026-11-16" }).status, "refunded");
  assert.equal(personalOfferFromRow({ ...row, purchase_id: null }).status, "expired");
  const unpaid = { ...row, purchase_id: null, expired: false, current_item_id: "item",
    current_item_live: true, current_sphere: "education", account_type: "business" };
  assert.equal(personalOfferFromRow({ ...unpaid, subscribed: true }).status, "active");
  assert.equal(personalOfferFromRow({ ...unpaid, offer_consent: true }).status, "active");
  assert.equal(personalOfferFromRow({ ...unpaid, subscribed: false }).status, "unavailable");
  assert.equal(personalOfferFromRow({ ...unpaid, subscribed: true, current_item_live: false }).status, "unavailable");
  assert.equal(personalOfferFromRow({ ...unpaid, subscribed: true, business_category: "doctor" }).status, "unavailable");
  assert.equal(personalOfferFromRow(row).idempotencyKey, undefined);
});

test("targeted offers validate a single wish owner, unique recipients and a delivery promise", () => {
  const { itemId, recipientId, ...terms } = input();
  const group = { ...terms, recipientIds: [recipientId, "another"], fulfillmentTerms: "Три дня" };
  assert(targetedOfferSchema.safeParse(group).success);
  for (const invalid of [{ recipientIds: [recipientId, recipientId] }, { recipientIds: [] }, { wishId: "wish" }, { fulfillmentTerms: " " }, { addonIds: ["same", "same"] }]) {
    assert(!targetedOfferSchema.safeParse({ ...group, ...invalid }).success);
  }
  assert(!targetedOfferSchema.safeParse({ ...group, recipientIds: [recipientId], wishId: "wish", needId: "need" }).success);
  assert(targetedOfferSchema.safeParse({ ...group, recipientIds: [recipientId], wishId: "wish" }).success);
});

test("a group creates one private offer per recipient with an identical frozen package and a shared expiry", async () => {
  const seller = { id: "seller", account_type: "business", business_category: "seller", seller_space: "products" };
  const item = { id: "item", space: "products", title: "Console" };
  const steps = (buyer, resolveSteps = []) => [
    [/account_type='business'/, [seller]], [/idempotency_key/, []], [/JOIN wishlist_business_pages/, [item]],
    [/account_type='personal'/, [{ id: buyer }]], [/brand-offers.*FOR SHARE/s, [{ one: 1 }]],
    ...resolveSteps, [/JOIN wishlist_business_pages/, [item]], [/INSERT INTO business_personal_offers.*targeted_terms.*transaction_timestamp/s, []],
  ];
  const client = scripted([...steps("buyer-a", [
    [/SELECT offer_configuration/, [{ offer_configuration: { itemType: "product", addonIds: ["setup"] } }]],
    [/i.id=ANY.*FOR SHARE/s, [{ id: "setup", title: "Setup", offer_configuration: { itemType: "service" } }]],
  ]), ...steps("buyer-b")]);
  const data = targetedOfferSchema.parse({ recipientIds: ["buyer-b", "buyer-a"], addonIds: ["setup"],
    priceRolls: 50, durationHours: 72, fulfillmentTerms: "После оплаты", idempotencyKey: randomUUID() });
  assert.deepEqual(await createWishlistTargetedOffers(client, "seller", "products", item.id, data), { sent: true, count: 2, alreadySent: false });
  const writes = client.calls.filter(({ sql }) => sql.includes("INSERT INTO business_personal_offers")).map(({ params }) => params);
  assert.deepEqual(writes.map(values => values[2]), ["buyer-a", "buyer-b"]);
  assert.notEqual(writes[0][7], writes[1][7]);
  assert.equal(writes[0][10], writes[1][10]);
  const frozen = JSON.parse(writes[0][10]);
  assert.deepEqual(frozen.includedItems, [{ title: "Setup", itemType: "service" }]);
  assert.equal(writes[0][9], "После оплаты");
  client.done();
  const previous = writes.map(params => ({
    id: params[0], recipient_id: params[2], wishlist_item_id: item.id, price_rolls: "50",
    duration_hours: "72", fulfillment_terms: params[9], targeted_terms: frozen,
  }));
  const retry = scripted(previous.flatMap(row => [[/FOR UPDATE/, [seller]], [/idempotency_key/, [row]], [/space=\$3/, [item]]]));
  assert.deepEqual(await createWishlistTargetedOffers(retry, "seller", "products", item.id, data), { sent: true, count: 2, alreadySent: true });
  retry.done();
  const changed = scripted([[/FOR UPDATE/, [seller]], [/idempotency_key/, [previous[0]]]]);
  await reject(createWishlistTargetedOffers(changed, "seller", "products", item.id, { ...data, recipientIds: ["buyer-a"] }), "IDEMPOTENCY_CONFLICT");
  changed.done();
});

test("a new targeted invoice loses payment access on revocation and exposes the wish link only to its owner", () => {
  const row = { id: randomUUID(), price_rolls: 52, wishlist_item_id: "console", recipient_id: "buyer",
    current_item_id: "console", current_item_live: true, current_space: "products", account_type: "business",
    business_category: "seller", subscribed: true, wishlist_consent: true, wish_is_active: true,
    targeted_terms: { itemType: "product", wishId: "wish", fingerprint: "internal", includedItems: [{ title: "Setup", itemType: "service" }] } };
  assert.equal(personalOfferFromRow(row, "buyer").status, "unavailable");
  assert.equal(personalOfferFromRow(row, "seller").wishId, undefined);
  assert.equal(personalOfferFromRow(row, "buyer").wishId, "wish");
  const active = personalOfferFromRow({ ...row, offer_consent: true }, "buyer");
  assert.equal(active.status, "active");
  assert.deepEqual(active.includedItems, row.targeted_terms.includedItems);
  assert(!JSON.stringify(active).includes("fingerprint"));
});

test("expired offers fail before any wallet operation", async () => {
  const id = randomUUID();
  const client = scripted([[/recipient_id=\$2 FOR UPDATE/, [{ id, price_rolls: "50", business_user_id: "seller" }]], [/expires_at > clock_timestamp\(\)/, []]]);
  await reject(payPersonalOffer(client, "buyer", id), "OFFER_EXPIRED"); client.done();
});

test("payment rechecks expiry after wallet locks and stores a single purchase with frozen terms", async () => {
  for (const expiresDuringTransfer of [true, false]) {
    const id = randomUUID();
    const steps = [
      [/recipient_id=\$2 FOR UPDATE/, [{ id, item_id: "item", item_title: "Frozen", price_rolls: "50", business_user_id: "seller", fulfillment_terms: "В течение недели" }]],
      [/expires_at > clock_timestamp/, [{ id }]],
      [/ORDER BY id FOR SHARE/, [{ id: "buyer", account_type: "personal" }, { id: "seller", account_type: "business", business_category: "teacher" }]],
      [/FROM business_marketplace_items.*FOR SHARE/, [{ id: "item", sphere: "education" }]],
      [/FROM sphere_section_shares.*brand-offers.*FOR SHARE/s, [{ one: 1 }]],
      [/SELECT id FROM users/, [{ id: "seller" }]],
      // ensureRollWallet locks in sorted order: buyer, seller.
      ...["buyer", "seller"].flatMap(() => [[/INSERT INTO roll_wallets/, []], [/FOR UPDATE/, []], [/INSERT INTO roll_transactions/, []]]),
      [/SELECT \* FROM roll_transactions/, []],
      [/balance=balance-/, [{ balance: "50" }]], [/balance=balance\+/, [{ balance: "150" }]],
      [/INSERT INTO roll_transactions/, []],
      [/expires_at > clock_timestamp/, expiresDuringTransfer ? [] : [{ id }]],
      ...expiresDuringTransfer ? [] : [[/INSERT INTO roll_store_purchases/, []], [/UPDATE business_personal_offers SET purchase_id/, []]],
    ];
    const client = scripted(steps);
    if (expiresDuringTransfer) await reject(payPersonalOffer(client, "buyer", id), "OFFER_EXPIRED");
    else {
      const purchase = await payPersonalOffer(client, "buyer", id);
      assert.equal(purchase.replayed, false);
      const inserted = client.calls.find(call => call.sql.includes("INSERT INTO roll_store_purchases"));
      assert.deepEqual(inserted.params.slice(1, 6), ["buyer", `offer:${id}`, "Frozen", 50, id]);
      const transfer = client.calls.find(call => call.sql.includes("VALUES ($1,'transfer'"));
      const delivery = JSON.parse(inserted.params[6]);
      assert.equal(delivery.personalOfferId, id);
      assert.equal(delivery.paymentTransactionId, transfer.params[0]);
      assert.equal(delivery.fulfillmentTerms, "В течение недели");
    }
    client.done();
  }
});

test("business item selection uses authenticated account_type and enforces seller ownership", async () => {
  const { default: express } = await import("express");
  const { registerPersonalOfferRoutes } = await import("./personal-offers.js");
  const app = express();
  const calls = [];
  registerPersonalOfferRoutes(app, {
    requireAuth(req, _res, next) { req.user = { id: "seller", account_type: req.headers["x-test-type"] || "personal" }; next(); },
    query: async (sql, params) => { calls.push({ sql, params }); return { rows: [{ id: "own", title: "Own item", price_rolls: "25" }] }; },
    transaction: async () => { throw new Error("GET must never mutate"); },
  });
  app.use((e, _req, res, _next) => res.status(e.status || 500).json({ code: e.code }));
  const server = app.listen(0, "127.0.0.1");
  await new Promise(resolve => server.once("listening", resolve));
  try {
    const url = `http://127.0.0.1:${server.address().port}/api/personal-offers/items`;
    const forbidden = await fetch(url);
    assert.equal(forbidden.status, 403); assert.equal(calls.length, 0);
    const response = await fetch(url, { headers: { "x-test-type": "business" } });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { items: [{ id: "own", title: "Own item", priceRolls: 25 }] });
    assert.deepEqual(calls[0].params, ["seller"]);
    assert.match(calls[0].sql, /business_user_id=\$1 AND active=TRUE/);
    assert.match(response.headers.get("cache-control"), /no-store/);
  } finally { await new Promise(resolve => server.close(resolve)); }
});

test("own item creation accepts no client-supplied seller and retries do not duplicate", async () => {
  const { createPersonalOfferItem, personalOfferItemSchema } = await import("./personal-offers.js");
  const data = { title: "Service", priceRolls: 70, sphere: "education", itemType: "service", idempotencyKey: randomUUID() };
  assert.equal(personalOfferItemSchema.safeParse({ ...data, businessId: "other" }).success, false);
  assert.equal(personalOfferItemSchema.safeParse({ ...data, title: " " }).success, false);
  const personal = scripted([[/account_type='business'/, []]]);
  await reject(createPersonalOfferItem(personal, "buyer", data), "BUSINESS_REQUIRED"); personal.done();
  const first = scripted([[/account_type='business'/, [{ id: "seller" }]], [/SELECT \* FROM business_marketplace_items/, []], [/INSERT INTO business_marketplace_items/, []]]);
  const result = await createPersonalOfferItem(first, "seller", data);
  assert.equal(result.replayed, false); assert.equal(first.calls.at(-1).params[1], "seller"); first.done();
  const row = { business_user_id: "seller", title: "Service", description: "", price_rolls: "70", sphere: "education", item_type: "service" };
  for (const seller of ["seller", "other"]) {
    const retry = scripted([[/account_type='business'/, [{ id: seller }]], [/SELECT \* FROM business_marketplace_items/, [row]]]);
    if (seller === "seller") assert.deepEqual(await createPersonalOfferItem(retry, seller, data), { id: result.id, replayed: true });
    else await reject(createPersonalOfferItem(retry, seller, data), "IDEMPOTENCY_CONFLICT");
    retry.done();
  }
});
