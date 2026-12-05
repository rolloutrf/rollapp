import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Writable } from "node:stream";
import test from "node:test";
import { gunzipSync } from "node:zlib";
import express from "express";
import { verifyAccountBackupSchema, writeAccountBackup } from "./account-backup.js";
import { readBrandPurchaseNeeds } from "./modules/access/brand-offer-consent.js";
import { refundPersonalOffer } from "./modules/checkout/personal-offer-refunds.js";
import { readRollOrders } from "./modules/history/order-history.js";
import { ensureRollWallet } from "./modules/payments/rolls.js";
import { readPurchaseTask, savePurchaseNeed } from "./modules/planning/planning.js";
import { registerWishPurchasePlanRoutes } from "./modules/wishlist/wish-purchase-plan-routes.js";
import { materializeWishDemandEdition } from "./modules/wishlist/wish-demand.js";
import { verifyWishDemandSchema } from "./modules/wishlist/wish-demand-schema.js";

test("wish demand on configured production PostgreSQL (all fixture writes roll back)", {
  skip: process.env.ROLLAPP_TEST_WISH_DEMAND !== "1",
}, async () => {
  const { productionRollsDatabase } = await import("../scripts/rolls-database.mjs");
  const db = await productionRollsDatabase();
  const client = await db.pool.connect();
  let listener;
  try {
    await client.query("BEGIN READ ONLY");
    try {
      assert(await verifyWishDemandSchema(client, { required: true }));
      await verifyAccountBackupSchema(client);
    } finally { await client.query("ROLLBACK"); }

    await client.query("BEGIN");
    await client.query("SET LOCAL lock_timeout='5s'");
    const query = client.query.bind(client);
    const fixtureClient = { query: (sql, values) => {
      // Read handlers share the fixture connection. The real schema check
      // above uses a separate READ ONLY transaction.
      if (sql.startsWith("SET TRANSACTION")) return Promise.resolve({ rows: [] });
      return query(sql, values);
    } };
    const transaction = fn => fn(fixtureClient);
    const users = new Map();
    const account = async (type = "personal", category = null) => {
      const id = randomUUID();
      const username = `demand-${id}`;
      const user = { id, username, account_type: type, business_category: category };
      await query(`INSERT INTO users (id,email,username,name,password_hash,account_type,business_category)
        VALUES ($1,$2,$3,'Demand integration fixture','unusable',$4,$5)`, [id, `${username}@demand-test.invalid`, username, type, category]);
      users.set(id, user);
      return id;
    };
    const seller = await account("business", "seller");
    const anotherSeller = await account("business", "seller");
    const coach = await account("business", "teacher");
    const buyer = await account();
    const other = await account();
    const item = randomUUID();
    await query("INSERT INTO wishlist_business_pages(business_user_id,space,title,published) VALUES($1,'products','Fixture storefront',TRUE)", [seller]);
    await query("INSERT INTO wishlist_business_items(id,business_user_id,space,title) VALUES($1,$2,'products','Fixture coffee')", [item, seller]);
    await ensureRollWallet(client, buyer);
    await query("UPDATE roll_wallets SET balance=1000 WHERE user_id=$1", [buyer]);
    const { rows: [dates] } = await query(`SELECT to_char(d,'YYYY-MM-DD') AS today,to_char(d+2,'YYYY-MM-DD') AS confirm,
      to_char(d+3,'YYYY-MM-DD') AS pay,to_char(d+4,'YYYY-MM-DD') AS delivery
      FROM (SELECT (clock_timestamp() AT TIME ZONE 'Europe/Moscow')::date AS d) local`);
    const mainNeed = `need-${randomUUID()}`;
    const otherNeed = `need-${randomUUID()}`;
    const need = {
      title: "Coffee plan", criteria: "Private criteria", neededBy: dates.delivery, dueOn: dates.today,
      country: "RU", budgetMinor: 120000, savedMinor: 50000, currency: "RUB", variantIds: [],
      demand: { quantity: 2, intervalDays: 14, category: "coffee", share: true },
    };
    const app = express();
    app.use(express.json());
    const requireAuth = (req, res, next) => {
      req.user = users.get(req.get("x-fixture-user"));
      return req.user ? next() : res.sendStatus(401);
    };
    registerWishPurchasePlanRoutes(app, { query, transaction, requireAuth, asyncRoute: handler => (req, res, next) => handler(req, res).catch(next) });
    app.use((error, _req, res, _next) => res.status(500).json({ error: error.message }));
    listener = app.listen(0, "127.0.0.1");
    await new Promise(resolve => listener.once("listening", resolve));
    let calls = 0;
    async function request(user, url, expected, body) {
      const savepoint = `demand_case_${++calls}`;
      await query(`SAVEPOINT ${savepoint}`);
      try {
        const response = await fetch(`http://127.0.0.1:${listener.address().port}/api/${url}`, {
          headers: { "content-type": "application/json", "x-fixture-user": user },
          ...(body && { method: "POST", body: JSON.stringify(body) }),
        });
        const result = await response.json();
        if (response.status >= 400) await query(`ROLLBACK TO SAVEPOINT ${savepoint}`);
        assert.equal(response.status, expected, JSON.stringify(result));
        return result;
      } finally { await query(`RELEASE SAVEPOINT ${savepoint}`); }
    }

    const { task } = await request(buyer, `dashboard/purchase-needs/${mainNeed}`, 200, { ...need, revision: null });
    assert(task.relatedItems[0].need.demand.consent.grantedAt);
    await request(buyer, `dashboard/purchase-needs/${mainNeed}`, 200, { ...need, revision: null });
    await request(buyer, `dashboard/purchase-needs/${mainNeed}`, 409, { ...need, revision: null, criteria: "changed" });
    await request(other, `dashboard/purchase-needs/${otherNeed}`, 200, { ...need, revision: null, demand: { ...need.demand, share: false } });
    assert.equal(await readBrandPurchaseNeeds(query, buyer, seller), null);

    const draft = { id: randomUUID(), itemId: item, category: "coffee", pickup: "Fixture pickup", priceRolls: 50,
      minimum: 2, capacity: 2, confirmOn: dates.confirm, payOn: dates.pay, deliveryOn: dates.delivery };
    await request(coach, "wish-demand/seller", 403);
    await request(anotherSeller, "wish-demand/seller", 404, draft);
    await request(seller, "wish-demand/seller", 200, draft);
    await request(seller, "wish-demand/seller", 200, draft);
    await request(seller, "wish-demand/seller", 409, { ...draft, priceRolls: 60 });
    await request(other, `wish-demand/buyer/${mainNeed}`, 404);
    const available = await request(buyer, `wish-demand/buyer/${mainNeed}`, 200);
    assert.deepEqual(available.batches.map(batch => batch.id), [draft.id]);
    assert(!JSON.stringify(available).includes("Private criteria"));
    await request(anotherSeller, `wish-demand/seller/${draft.id}`, 404, { action: "cancel" });
    const confirmUrl = `wish-demand/buyer/${draft.id}`;
    await request(buyer, confirmUrl, 409, { action: "ready", needId: mainNeed, quantity: 1 });
    const { commitment } = await request(buyer, confirmUrl, 200, { action: "ready", needId: mainNeed, quantity: 2 });
    assert.equal((await request(buyer, confirmUrl, 200, { action: "ready", needId: mainNeed, quantity: 2 })).commitment.id, commitment.id);
    await request(other, confirmUrl, 409, { action: "ready", needId: otherNeed, quantity: 2 });
    await request(other, confirmUrl, 404, { action: "cancel", commitmentId: commitment.id });
    await request(buyer, confirmUrl, 200, { action: "cancel", commitmentId: commitment.id });
    const second = await request(buyer, confirmUrl, 200, { action: "ready", needId: mainNeed, quantity: 2 });
    assert.notEqual(second.commitment.id, commitment.id);
    const pay = { action: "pay", commitmentId: second.commitment.id, totalRolls: 100 };
    await request(buyer, confirmUrl, 409, pay);
    // Move the fixture cutoff into the past without touching the application clock or any real batch.
    await query("UPDATE wish_demand_batches SET created_at=clock_timestamp()-interval '2 hours',confirm_by=clock_timestamp()-interval '1 hour' WHERE id=$1", [draft.id]);
    await request(seller, `wish-demand/seller/${draft.id}`, 200, { action: "open" });
    await request(buyer, confirmUrl, 409, { ...pay, totalRolls: 50 });
    const { commitment: paid } = await request(buyer, confirmUrl, 200, pay);
    assert(paid.orderId);
    assert.equal((await request(buyer, confirmUrl, 200, pay)).commitment.orderId, paid.orderId);
    assert.equal(await readBrandPurchaseNeeds(query, buyer, seller), null);
    assert.equal(Number((await query("SELECT balance FROM roll_wallets WHERE user_id=$1", [buyer])).rows[0].balance), 900);
    const { rows: [order] } = await query(`SELECT c.offer_id,p.id,p.amount,p.delivery
      FROM wish_demand_commitments c JOIN roll_store_purchases p ON p.id=c.purchase_id WHERE c.id=$1`, [pay.commitmentId]);
    assert.equal(order.id, paid.orderId);
    assert.equal(Number(order.amount), 100);
    assert.equal(order.delivery.business.id, seller);
    await request(buyer, confirmUrl, 409, { action: "cancel", commitmentId: paid.id });
    await request(seller, `wish-demand/seller/${draft.id}`, 409, { action: "fulfill", commitmentId: paid.id });
    const sellerView = await request(seller, "wish-demand/seller", 200);
    assert.deepEqual(sellerView.batches[0].orders.map(order => order.orderId), [paid.orderId]);
    assert(!JSON.stringify(sellerView).includes(mainNeed));
    await query(`UPDATE wish_demand_batches SET
      created_at=date_trunc('day', clock_timestamp(), 'Europe/Moscow')-interval '2 days',
      confirm_by=date_trunc('day', clock_timestamp(), 'Europe/Moscow')-interval '1 day',
      pay_by=date_trunc('day', clock_timestamp(), 'Europe/Moscow'), delivery_on=$2
      WHERE id=$1`, [draft.id, dates.today]);
    assert.equal((await request(seller, `wish-demand/seller/${draft.id}`, 200, { action: "fulfill", commitmentId: paid.id })).result.status, "fulfilled");
    assert.equal((await readRollOrders(client, buyer, { orderId: paid.orderId })).orders[0].demandFulfillment.pickup, draft.pickup);
    assert((await readRollOrders(client, buyer, { orderId: paid.orderId })).orders[0].demandFulfillment.fulfilledAt);
    assert.deepEqual((await readRollOrders(client, other, { orderId: paid.orderId })).orders, []);
    await refundPersonalOffer(client, seller, order.offer_id, { expectedPriceRolls: 100 });
    assert.equal((await request(buyer, confirmUrl, 200, pay)).commitment.status, "refunded");
    assert.equal(Number((await query("SELECT balance FROM roll_wallets WHERE user_id=$1", [buyer])).rows[0].balance), 1000);

    const planBeforeReview = await readPurchaseTask(query, buyer, mainNeed);
    const reviewed = await request(buyer, `wishes/${mainNeed}/purchase-plan/review`, 200, {
      action: "bought", revision: planBeforeReview.revision, purchasedOn: dates.today, amountMinor: null, intervalDays: 7,
    });
    const cycle = reviewed.task.relatedItems[0];
    assert.equal(cycle.replenishment.intervalDays, 7);
    assert.equal(cycle.need.demand.intervalDays, 7);
    assert.equal(cycle.need.demand.consent, null);

    const archive = async userId => {
      const chunks = [];
      const output = new Writable({ write(chunk, _, done) { chunks.push(chunk); done(); } });
      await writeAccountBackup({ transaction, userId, output, createdAt: new Date().toISOString(), signal: new AbortController().signal });
      return JSON.parse(gunzipSync(Buffer.concat(chunks))).tables;
    };
    const buyerArchive = await archive(buyer);
    const sellerArchive = await archive(seller);
    const unrelated = await archive(other);
    assert(buyerArchive.wish_demand_commitments.some(row => row.need_id === mainNeed));
    assert.deepEqual(sellerArchive.wish_demand_commitments.map(row => row.purchase_id), [paid.orderId]);
    assert(sellerArchive.wish_demand_commitments.every(row => !("need_id" in row)));
    assert.deepEqual(unrelated.wish_demand_batches, []);
    assert.deepEqual(unrelated.wish_demand_commitments, []);
    assert.equal(buyerArchive.wish_demand_editions, undefined);

    const month = "2199-04-01";
    const voters = [];
    for (let index = 0; index < 10; index++) voters.push(await account());
    const grant = { cycle: null, grantedAt: "2199-03-19T13:00:00.000Z" };
    const signal = { ...need, neededBy: "2199-04-14", demand: { category: "coffee", quantity: 2, intervalDays: null, consent: grant } };
    for (const voter of voters) await savePurchaseNeed(query, voter, `need-${randomUUID()}`, signal);
    const duplicate = `need-${randomUUID()}`;
    await savePurchaseNeed(query, voters[0], duplicate, { ...signal, demand: { ...signal.demand, quantity: 8 } });
    await savePurchaseNeed(query, voters[0], `need-${randomUUID()}`, { ...signal, demand: { ...signal.demand, category: "granola" } });
    await savePurchaseNeed(query, voters[1], `need-${randomUUID()}`, { ...signal, demand: { ...signal.demand, quantity: 20,
      consent: { ...grant, grantedAt: "2199-03-20T13:00:00.000Z" } } });
    await materializeWishDemandEdition(client, month);
    const cells = async () => (await query("SELECT cells FROM wish_demand_editions WHERE period=$1", [month])).rows[0].cells;
    assert.deepEqual(await cells(), [{ category: "coffee", quantityFrom: 20 }]);
    await query("DELETE FROM planning_tasks WHERE user_id=$1", [voters[0]]);
    await materializeWishDemandEdition(client, month);
    assert.deepEqual(await cells(), [{ category: "coffee", quantityFrom: 20 }]);
  } finally {
    if (listener) await new Promise((resolve, reject) => listener.close(error => error ? reject(error) : resolve()));
    await client.query("ROLLBACK");
    client.release();
    await db.pool.end();
  }
});
