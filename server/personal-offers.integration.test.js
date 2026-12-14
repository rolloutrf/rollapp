import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { createPersonalOffer, payPersonalOffer, createPersonalOfferItem, registerPersonalOfferRoutes } from "./personal-offers.js";
import { registerWishlistBusinessRoutes } from "./modules/wishlist/wishlist-business.js";
import { listWishlistOfferWishes } from "./modules/wishlist/wishlist-targeted-offers.js";
import { ensureRollWallet } from "./modules/payments/rolls.js";
import { registerRollsRoutes } from "./modules/payments/rolls-routes.js";
import { readPersonalOfferOperation } from "./modules/checkout/personal-offer-status.js";
import { refundRollPurchase } from "./modules/checkout/roll-purchases.js";
import { readRollWallet } from "./modules/history/wallet-history.js";
import { readRollOrders } from "./modules/history/order-history.js";
import { readRollReceipt } from "./modules/history/roll-receipts.js";
import { reconcileRollAccounting } from "./modules/payments/roll-reconciliation.js";
import { brandOfferScope, readBrandPurchaseNeeds, registerBrandOfferConsentRoutes } from "./modules/access/brand-offer-consent.js";
import { savePurchaseNeed } from "./modules/planning/planning.js";
import { ROLLS_MAX_BALANCE } from "../shared/modules/payments/rolls.js";
import { WISHLIST_LISTING_LIMIT, WISHLIST_LISTING_LIFETIME_DAYS } from "../shared/modules/wishlist/wishlist-business.js";

test("personal offers on existing production schema: every test write is rolled back", { skip: process.env.ROLLAPP_TEST_PERSONAL_OFFERS !== "1" }, async t => {
  const { productionRollsDatabase } = await import("../scripts/rolls-database.mjs");
  const db = await productionRollsDatabase();
  const client = await db.pool.connect();
  let fixtureAccounts = [];
  try {
    await t.test("exact lookup runs on the configured PostgreSQL in READ ONLY mode", async () => {
      await client.query("BEGIN");
      try {
        await client.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
        assert.equal((await client.query("SHOW transaction_read_only")).rows[0].transaction_read_only, "on");
        await assert.rejects(listWishlistOfferWishes(client, { id: randomUUID() }, randomUUID(), "products"),
          { code: "OFFER_CONSENT_REQUIRED" });
        await assert.rejects(readPersonalOfferOperation(client, randomUUID(), { id: randomUUID(), action: "pay" }), { code: "OFFER_NOT_FOUND" });
      } finally { await client.query("ROLLBACK"); }
    });
    await client.query("BEGIN");
    await client.query("SET LOCAL lock_timeout='5s'");
    // Never initialize, migrate or backfill the production database for a test.
    await client.query("SELECT id,purchase_id FROM business_personal_offers LIMIT 0");
    const [seller, buyer, other, itemId] = Array.from({ length: 4 }, () => randomUUID());
    fixtureAccounts = [seller, buyer, other];
    for (const [id, type] of [[seller,"business"],[buyer,"personal"],[other,"personal"]]) {
      await client.query("INSERT INTO users (id,email,username,name,password_hash,account_type) VALUES ($1,$2,$3,'Offer test','unusable',$4)", [id, `${id}@offer-test.invalid`, `offer-${id}`, type]);
      await ensureRollWallet(client, id);
    }
    const product = await createPersonalOfferItem(client, seller, { title: "Frozen title", priceRolls: 70, sphere: "education", itemType: "service", idempotencyKey: itemId });
    const data = { itemId: product.id, recipientId: buyer, priceRolls: 40, durationHours: 24, idempotencyKey: randomUUID() };
    await assert.rejects(createPersonalOffer(client, seller, data), error => error.code === "OFFER_CONSENT_REQUIRED");
    await client.query("INSERT INTO follows (follower_id,following_id) VALUES ($1,$2)", [buyer,seller]);
    await assert.rejects(createPersonalOffer(client, seller, data), { code: "OFFER_CONSENT_REQUIRED" });
    await client.query("DELETE FROM follows WHERE follower_id=$1 AND following_id=$2", [buyer,seller]);
    const allowBrand = () => client.query("INSERT INTO sphere_section_shares(owner_user_id,viewer_user_id,sphere,section) VALUES($1,$2,'brand-offers','needs')", [buyer,seller]);
    const blockBrand = () => client.query(`DELETE FROM sphere_section_shares WHERE owner_user_id=$1 AND viewer_user_id=$2 AND ${brandOfferScope}`, [buyer,seller]);
    await allowBrand();
    const offer = await createPersonalOffer(client, seller, data);
    const balances = async () => (await client.query("SELECT user_id,balance::text FROM roll_wallets WHERE user_id=ANY($1::text[]) ORDER BY user_id", [[seller,buyer,other]])).rows;
    const reject = async (operation, code) => {
      const before = await balances(); await client.query("SAVEPOINT rejected_offer");
      await assert.rejects(operation, e => e.code === code);
      await client.query("ROLLBACK TO SAVEPOINT rejected_offer"); assert.deepEqual(await balances(), before);
    };
    await t.test("brand consent exposes only active purchase needs to the chosen brand", async () => {
      const query = (sql, params) => client.query(sql, params);
      const qualifiers = { title: "Open need", criteria: "Warm light", neededBy: "2026-12-01",
        dueOn: "2026-11-29", country: "RU", budgetMinor: 80000, savedMinor: 50000, currency: "RUB", variantIds: [] };
      const needId = `need-${randomUUID()}`;
      const completedId = `need-${randomUUID()}`;
      await savePurchaseNeed(query, buyer, needId, qualifiers);
      await savePurchaseNeed(query, buyer, completedId, { ...qualifiers, title: "Closed need" });
      await client.query("UPDATE planning_tasks SET completed=TRUE WHERE id=$1 AND user_id=$2", [`purchase-plan:${completedId}`, buyer]);
      assert.deepEqual(await readBrandPurchaseNeeds(query, buyer, seller), [
        { id: needId, title: qualifiers.title, criteria: qualifiers.criteria, neededBy: qualifiers.neededBy },
      ]);
      assert.equal(await readBrandPurchaseNeeds(query, buyer, other), null);
      assert.equal(await readBrandPurchaseNeeds(query, other, seller), null);
      await blockBrand();
      assert.equal(await readBrandPurchaseNeeds(query, buyer, seller), null);
      await assert.rejects(createPersonalOffer(client, seller, { ...data, idempotencyKey: randomUUID() }), { code: "OFFER_CONSENT_REQUIRED" });
      await allowBrand();
    });
    await t.test("retry does not extend expiry; altered terms and foreign recipients fail", async () => {
      const before = (await client.query("SELECT expires_at FROM business_personal_offers WHERE id=$1", [offer.id])).rows[0];
      assert.equal((await createPersonalOffer(client, seller, data)).id, offer.id);
      assert.deepEqual((await client.query("SELECT expires_at FROM business_personal_offers WHERE id=$1", [offer.id])).rows[0], before);
      await reject(() => createPersonalOffer(client, seller, { ...data, priceRolls: 1 }), "IDEMPOTENCY_CONFLICT");
      await reject(() => payPersonalOffer(client, other, offer.id), "OFFER_NOT_FOUND");
    });
    await t.test("HTTP invoice lists expose only the authenticated buyer or seller", async (http) => {
      const { default: express } = await import("express");
      const app = express();
      app.use(express.json());
      let mutationRequests = 0;
      let readOnlyRequests = 0;
      const dependencies = {
        async requireAuth(req, res, next) {
          try {
            const { rows: [user] } = await client.query("SELECT id,name,account_type,business_category,seller_space FROM users WHERE id=$1", [req.headers["x-test-user"]]);
            if (!user) return res.sendStatus(401);
            req.user = user;
            next();
          } catch (error) { next(error); }
        },
        query: client.query.bind(client), transaction: async callback => {
          mutationRequests += 1;
          await client.query("SAVEPOINT http_offer_request");
          try {
            const result = await callback({ query: (sql, args) => {
              // Test rows are uncommitted. The separate probe above uses true READ ONLY.
              if (sql === "SET TRANSACTION READ ONLY" || sql === "SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY") {
                readOnlyRequests += 1;
                return;
              }
              return client.query(sql, args);
            } });
            await client.query("RELEASE SAVEPOINT http_offer_request");
            return result;
          }
          catch (error) { await client.query("ROLLBACK TO SAVEPOINT http_offer_request"); await client.query("RELEASE SAVEPOINT http_offer_request"); throw error; }
        },
      };
      registerPersonalOfferRoutes(app, dependencies);
      registerBrandOfferConsentRoutes(app, { ...dependencies, asyncRoute: handler => handler });
      registerRollsRoutes(app, dependencies);
      registerWishlistBusinessRoutes(app, dependencies);
      app.use((error, _req, res, _next) => res.status(500).json({ error: error.message }));
      const server = app.listen(0, "127.0.0.1");
      await new Promise(resolve => server.once("listening", resolve));
      try {
        for (const userId of [buyer,seller,other]) {
          const response = await fetch(`http://127.0.0.1:${server.address().port}/api/personal-offers`, { headers: { "x-test-user": userId } });
          assert.equal(response.status, 200);
          const body = await response.json();
          assert.equal(body.offers.length, userId === other ? 0 : 1);
          if (body.offers.length) { assert.equal(body.offers[0].id, offer.id); assert.equal(body.offers[0].idempotencyKey, undefined); }
        }
        for (const [sphere, count] of [["education", 1], ["health", 0]]) {
          const response = await fetch(`http://127.0.0.1:${server.address().port}/api/personal-offers?sphere=${sphere}`, { headers: { "x-test-user": buyer } });
          assert.equal(response.status, 200);
          assert.equal((await response.json()).offers.length, count);
        }
        const recipientsUrl = `http://127.0.0.1:${server.address().port}/api/personal-offers/recipients`;
        const listRecipients = await fetch(recipientsUrl, { headers: { "x-test-user": seller } });
        assert.equal(listRecipients.status, 200);
        assert.deepEqual((await listRecipients.json()).people.map(person => person.id), [buyer]);
        assert.equal((await fetch(recipientsUrl, { headers: { "x-test-user": other } })).status, 403);
        await client.query("SAVEPOINT invoice_pagination");
        try {
          const ids = Array.from({ length: 101 }, () => randomUUID());
          await client.query(`INSERT INTO business_personal_offers
            (id,business_user_id,recipient_id,item_id,item_title,price_rolls,created_at,expires_at,idempotency_key)
            SELECT id::uuid,$2,$3,$4,'Pagination invoice',40,CURRENT_TIMESTAMP-INTERVAL '1 hour',CURRENT_TIMESTAMP+INTERVAL '1 day',id::uuid
            FROM unnest($1::text[]) AS id`, [ids,seller,buyer,product.id]);
          const list = async (offset, userId = buyer) => {
            const response = await fetch(`http://127.0.0.1:${server.address().port}/api/personal-offers?offset=${offset}`, { headers: { "x-test-user": userId } });
            assert.equal(response.status, 200); return response.json();
          };
          const first = await list(0);
          assert.equal(first.offers.length, 100); assert.equal(first.nextOffset, 100);
          const second = await list(first.nextOffset);
          assert.equal(second.offers.length, 2); assert.equal(second.nextOffset, null);
          assert.deepEqual([...first.offers,...second.offers].map(row => row.id), [offer.id,...ids.sort().reverse()]);
          assert.equal((await list(100, other)).offers.length, 0);
          const invalid = await fetch(`http://127.0.0.1:${server.address().port}/api/personal-offers?offset=-1`, { headers: { "x-test-user": buyer } });
          assert.equal(invalid.status, 400); assert.equal((await invalid.json()).code, "INVALID_OFFER_PAGE");
        } finally { await client.query("ROLLBACK TO SAVEPOINT invoice_pagination"); }
        assert.equal(mutationRequests, 0, "List reads never invoke a mutation transaction");
        await client.query("SAVEPOINT http_invoice_lifecycle");
        try {
          const post = async (path, userId, body = {}) => {
            const response = await fetch(`http://127.0.0.1:${server.address().port}/api/personal-offers${path}`, { method: "POST", headers: { "x-test-user": userId, "Content-Type": "application/json" }, body: JSON.stringify(body) });
            return { status: response.status, body: await response.json() };
          };
          const terms = { ...data, priceRolls: 1, idempotencyKey: randomUUID() };
          assert.equal((await post("", other, terms)).status, 403);
          const selfOffer = await post("", buyer, terms);
          assert.equal(selfOffer.status, 400); assert.equal(selfOffer.body.code, "SELF_OFFER");
          const created = await post("", seller, terms);
          assert.equal(created.status, 201);
          const repeated = await post("", seller, terms);
          assert.equal(repeated.status, 200); assert.equal(repeated.body.offer.id, created.body.offer.id);
          const path = `/${created.body.offer.id}/pay`;
          const status = async (path, userId) => {
            const response = await fetch(`http://127.0.0.1:${server.address().port}/api/personal-offers${path}/status`, { headers: { "x-test-user": userId } });
            assert.equal(response.headers.get("cache-control"), "private, no-store");
            return { code: response.status, result: await response.json() };
          };
          const refundPath = `/${created.body.offer.id}/refund`;
          const listOffer = async (userId) => {
            const response = await fetch(`http://127.0.0.1:${server.address().port}/api/personal-offers`, { headers: { "x-test-user": userId } });
            assert.equal(response.status, 200);
            const { offers } = await response.json();
            return offers.find(({ id }) => id === created.body.offer.id);
          };
          const beforeStatus = await balances();
          assert.deepEqual(await status(path, buyer), { code: 200, result: { purchase: null } });
          assert.equal((await status(path, seller)).code, 404);
          assert.equal((await status(refundPath, buyer)).code, 404);
          assert.equal((await status(path, other)).code, 404);
          assert.deepEqual(await balances(), beforeStatus);
          assert.equal((await post(path, other)).status, 404);
          assert.equal((await post(path, buyer, { expectedPriceRolls: 2 })).body.code, "OFFER_PRICE_CHANGED");
          assert.deepEqual(await balances(), beforeStatus);
          for (const [sql, params] of [
            [`DELETE FROM sphere_section_shares WHERE owner_user_id=$1 AND viewer_user_id=$2 AND ${brandOfferScope}`, [buyer, seller]],
            ["UPDATE business_marketplace_items SET active=FALSE WHERE id=$1", [product.id]],
            ["UPDATE users SET business_category='doctor' WHERE id=$1", [seller]],
          ]) {
            await client.query("SAVEPOINT payment_access");
            try {
              await client.query(sql, params);
              for (const actorId of [buyer, seller]) assert.equal((await listOffer(actorId)).status, "unavailable");
              const denied = await post(path, buyer, { expectedPriceRolls: 1 });
              assert.equal(denied.status, 403);
              assert.equal(denied.body.code, "OFFER_ACCESS_REVOKED");
              assert.deepEqual(await balances(), beforeStatus);
              assert.equal((await client.query("SELECT purchase_id FROM business_personal_offers WHERE id=$1", [created.body.offer.id])).rows[0].purchase_id, null);
            } finally {
              await client.query("ROLLBACK TO SAVEPOINT payment_access");
              await client.query("RELEASE SAVEPOINT payment_access");
            }
          }
          assert.equal((await listOffer(buyer)).status, "active");
          const transferUrl = `http://127.0.0.1:${server.address().port}/api/rolls/transfers`;
          const transferUsingReservedKey = await fetch(transferUrl, {
            method: "POST", headers: { "x-test-user": buyer, "Content-Type": "application/json" },
            body: JSON.stringify({ recipientId: other, amount: 1, idempotencyKey: created.body.offer.id }),
          });
          assert.equal(transferUsingReservedKey.status, 409);
          assert.equal((await transferUsingReservedKey.json()).code, "IDEMPOTENCY_CONFLICT");
          assert.deepEqual(await balances(), beforeStatus);
          await client.query("SAVEPOINT independent_sender");
          try {
            const anotherSender = await fetch(transferUrl, {
              method: "POST", headers: { "x-test-user": other, "Content-Type": "application/json" },
              body: JSON.stringify({ recipientId: buyer, amount: 1, idempotencyKey: created.body.offer.id }),
            });
            assert.equal(anotherSender.status, 201);
            const anotherTransfer = await anotherSender.json();
            const anotherLookup = await fetch(`${transferUrl}/${created.body.offer.id}`, { headers: { "x-test-user": other } });
            assert.equal((await anotherLookup.json()).transfer.id, anotherTransfer.transfer.id);
          } finally {
            await client.query("ROLLBACK TO SAVEPOINT independent_sender");
            await client.query("RELEASE SAVEPOINT independent_sender");
          }

          const paid = await post(path, buyer, { expectedPriceRolls: 1 });
          assert.equal(paid.status, 201);
          const replay = await post(path, buyer);
          assert.equal(replay.status, 200); assert.equal(replay.body.purchase.id, paid.body.purchase.id);
          const recorded = await status(path, buyer);
          assert.equal(recorded.result.purchase.id, paid.body.purchase.id);
          assert.equal(recorded.result.purchase.offerId, created.body.offer.id);
          assert.equal(recorded.result.purchase.recipientId, buyer);
          assert.equal(recorded.result.purchase.businessId, seller);
          assert.equal(recorded.result.purchase.priceRolls, 1);
          assert.equal(recorded.result.purchase.refundedAt, null);
          const { rows: [debit] } = await client.query(`
            SELECT t.id,p.delivery->>'paymentTransactionId' AS linked_payment
            FROM roll_transactions t JOIN roll_store_purchases p ON p.id=$1
            WHERE t.sender_id=$2 AND t.idempotency_key=$3
          `, [paid.body.purchase.id, buyer, created.body.offer.id]);
          assert.equal(debit.linked_payment, debit.id);
          const publicLookup = await fetch(`${transferUrl}/${created.body.offer.id}`, { headers: { "x-test-user": buyer } });
          assert.equal(publicLookup.status, 200);
          assert.deepEqual(await publicLookup.json(), { transfer: null });
          await client.query("SAVEPOINT invoice_payment_link");
          try {
            await client.query("UPDATE roll_store_purchases SET delivery=jsonb_set(delivery,'{paymentTransactionId}',to_jsonb($2::text)) WHERE id=$1",
              [paid.body.purchase.id, randomUUID()]);
            assert.equal((await status(path, buyer)).result.code, "OFFER_ORDER_MISMATCH");
            assert.equal((await post(path, buyer)).body.code, "OFFER_ORDER_MISMATCH");
            assert.equal((await post(refundPath, seller)).body.code, "ORDER_PAYMENT_NOT_FOUND");
            assert.equal((await readRollReceipt(client, buyer, { kind: "transfer", id: debit.id })).orderId, null);
          } finally {
            await client.query("ROLLBACK TO SAVEPOINT invoice_payment_link");
            await client.query("RELEASE SAVEPOINT invoice_payment_link");
          }
          assert.deepEqual(await status(refundPath, seller), { code: 200, result: { purchase: null } });
          await client.query("SAVEPOINT corrupt_lookup");
          try {
            await client.query("UPDATE roll_store_purchases SET amount=2 WHERE id=$1", [paid.body.purchase.id]);
            assert.equal((await status(path, buyer)).result.code, "OFFER_ORDER_MISMATCH");
          } finally { await client.query("ROLLBACK TO SAVEPOINT corrupt_lookup"); }
          const buyerBalance = async () => (await client.query("SELECT balance::text FROM roll_wallets WHERE user_id=$1", [buyer])).rows[0].balance;
          assert.equal(await buyerBalance(), "99");
          assert.equal((await client.query("SELECT balance::text FROM roll_wallets WHERE user_id=$1", [seller])).rows[0].balance, "101");
          const expensive = await post("", seller, { ...terms, priceRolls: 101, idempotencyKey: randomUUID() });
          const insufficient = await post(`/${expensive.body.offer.id}/pay`, buyer);
          assert.equal(insufficient.status, 409); assert.equal(insufficient.body.code, "INSUFFICIENT_ROLLS");
          const expired = await post("", seller, { ...terms, idempotencyKey: randomUUID() });
          await client.query("UPDATE business_personal_offers SET created_at=clock_timestamp()-INTERVAL '2 hours',expires_at=clock_timestamp()-INTERVAL '1 hour' WHERE id=$1", [expired.body.offer.id]);
          const expiredPayment = await post(`/${expired.body.offer.id}/pay`, buyer);
          assert.equal(expiredPayment.status, 409); assert.equal(expiredPayment.body.code, "OFFER_EXPIRED");
          assert.equal(await buyerBalance(), "99");
          assert.equal((await client.query("SELECT count(*)::int AS count FROM roll_store_purchases WHERE user_id=$1", [buyer])).rows[0].count, 1);
          assert.equal((await post(refundPath, seller, { expectedPriceRolls: 2 })).body.code, "OFFER_PRICE_CHANGED");
          for (const id of [buyer, other]) {
            const denied = await post(refundPath, id);
            assert.equal(denied.status, 404);
            assert.equal(denied.body.code, "OFFER_NOT_FOUND");
          }
          assert.equal((await post(`/${expensive.body.offer.id}/refund`, seller)).body.code, "OFFER_NOT_PAID");
          await client.query("SAVEPOINT refund_recipient_capacity");
          try {
            await client.query("UPDATE roll_wallets SET balance=$1 WHERE user_id=$2", [ROLLS_MAX_BALANCE, buyer]);
            const limit = await post(refundPath, seller);
            assert.equal(limit.status, 409);
            assert.equal(limit.body.code, "RECIPIENT_BALANCE_LIMIT");
            assert.equal((await readRollWallet(client, seller)).balance, 101);
            assert.equal((await readRollOrders(client, buyer)).orders[0].status, "placed");
          } finally { await client.query("ROLLBACK TO SAVEPOINT refund_recipient_capacity"); }

          await blockBrand();
          await client.query("UPDATE business_marketplace_items SET active=FALSE WHERE id=$1", [product.id]);
          assert.equal((await listOffer(buyer)).status, "paid");
          assert.equal((await status(path, buyer)).result.purchase.id, paid.body.purchase.id);
          await client.query("SAVEPOINT historical_invoice");
          try {
            await client.query("UPDATE roll_store_purchases SET delivery=delivery-'paymentTransactionId' WHERE id=$1", [paid.body.purchase.id]);
            assert.equal((await status(path, buyer)).result.purchase.id, paid.body.purchase.id);
            assert.equal((await post(refundPath, seller, { expectedPriceRolls: 1 })).body.purchase.replayed, false);
            assert.equal((await post(refundPath, seller)).body.purchase.replayed, true);
            assert.equal((await readRollReceipt(client, buyer, { kind: "transfer", id: debit.id })).orderId, paid.body.purchase.id);
          } finally {
            await client.query("ROLLBACK TO SAVEPOINT historical_invoice");
            await client.query("RELEASE SAVEPOINT historical_invoice");
          }

          const refunded = await post(refundPath, seller, { expectedPriceRolls: 1 });
          assert.equal(refunded.status, 200);
          assert.equal(refunded.body.purchase.replayed, false);
          const refundStatus = await status(refundPath, seller);
          assert.equal(refundStatus.result.purchase.refundedAt, refunded.body.purchase.refundedAt);
          assert.equal(refundStatus.result.purchase.id, paid.body.purchase.id);
          assert.equal((await status(path, buyer)).result.purchase.refundedAt, refunded.body.purchase.refundedAt);
          assert.equal(readOnlyRequests, 14);
          assert.equal((await post(refundPath, seller)).body.purchase.replayed, true);
          assert.equal((await post(`/${created.body.offer.id.toUpperCase()}/refund`, seller)).body.purchase.replayed, true);
          const paidReplay = await post(path, buyer);
          assert.equal(paidReplay.body.purchase.refundedAt, refunded.body.purchase.refundedAt);
          for (const userId of [buyer, seller]) {
            const response = await fetch(`http://127.0.0.1:${server.address().port}/api/personal-offers`, { headers: { "x-test-user": userId } });
            const { offers } = await response.json();
            assert.equal(offers.find(({ id }) => id === created.body.offer.id).status, "refunded");
            const wallet = await readRollWallet(client, userId);
            assert.equal(wallet.balance, 100);
            assert.equal(wallet.transactions.filter(({ note }) => note.startsWith("Возврат по счёту")).length, 1);
            assert.equal(wallet.transactions.some(({ kind }) => kind === "purchase" || kind === "refund"), false, "Invoice transfers must not be counted again as store orders");
            const transfers = wallet.transactions.filter(({ kind }) => kind === "transfer");
            const receipts = [];
            for (const { id, kind } of transfers) receipts.push(await readRollReceipt(client, userId, { id, kind }));
            assert.deepEqual(receipts.map(({ purpose }) => purpose).sort(), ["personal_offer_payment", "personal_offer_refund"]);
            assert(receipts.every(({ orderId }) => orderId === paid.body.purchase.id));
            assert.equal(await readRollReceipt(client, other, { id: transfers[0].id, kind: "transfer" }), null);
          }
          assert.equal((await readRollOrders(client, buyer)).orders[0].status, "refunded");
          const audit = await reconcileRollAccounting(client);
          assert.equal(audit.unaccountedRolls, "0");
          assert.equal(audit.walletMismatches, 0);
          assert.equal(audit.cardMismatches, 0);
        } finally { await client.query("ROLLBACK TO SAVEPOINT http_invoice_lifecycle"); }
        await client.query("SAVEPOINT wishlist_checkout");
        try {
          await client.query("UPDATE users SET business_category='seller',seller_space='products' WHERE id=$1",[seller]);
          await client.query("INSERT INTO wishlist_business_pages(business_user_id,space,title,published) VALUES($1,'products','Seller page',TRUE)",[seller]);
          const wishlistItem=randomUUID();
          await client.query("INSERT INTO wishlist_business_items(id,business_user_id,space,title,price) VALUES($1,$2,'products','Original wishlist item','999 RUB')",[wishlistItem,seller]);
          const grant=()=>client.query("INSERT INTO sphere_section_shares(owner_user_id,viewer_user_id,sphere,section) VALUES($1,$2,'wishlist','products')",[buyer,seller]);
          await grant();
          const request=async(path,body,userId=buyer)=>{const response=await fetch(`http://127.0.0.1:${server.address().port}/api${path}`,{method:body?"POST":"GET",headers:{"x-test-user":userId,"Content-Type":"application/json"},...(body?{body:JSON.stringify(body)}:{})});return{status:response.status,body:await response.json()};};
          const terms={buyerId:buyer,priceRolls:40,durationHours:24,idempotencyKey:randomUUID()};
          const path=`/wishlist-business/products/items/${wishlistItem}/recommend`;
          const targetedPath = `/wishlist-business/products/items/${wishlistItem}/targeted-offers`;
          const targetedTerms = { recipientIds: [buyer], priceRolls: 40, durationHours: 24,
            fulfillmentTerms: "Три дня после оплаты", idempotencyKey: randomUUID() };
          const account = (space) => request(`/wishlist-business/${space}/accounts`).then(({ body }) =>
            body.accounts.find(entry => entry.username === `offer-${seller}`));
          await blockBrand();
          assert.deepEqual((await request("/wishlist-business/products/buyers", null, seller)).body.buyers, []);
          assert.equal((await request(targetedPath, targetedTerms, seller)).body.code, "OFFER_CONSENT_REQUIRED");
          const grantOnly = await request(path, terms, seller);
          assert.equal(grantOnly.status, 403);
          assert.equal(grantOnly.body.code, "OFFER_CONSENT_REQUIRED");
          const direct = await request("/personal-offers", {
            itemId: wishlistItem, itemSource: "wishlist", recipientId: buyer,
            priceRolls: terms.priceRolls, durationHours: terms.durationHours, idempotencyKey: terms.idempotencyKey,
          }, seller);
          assert.equal(direct.body.code, "OFFER_CONSENT_REQUIRED");
          await client.query("UPDATE wishlist_business_pages SET published=FALSE WHERE business_user_id=$1 AND space='products'", [seller]);
          assert.equal((await account("products")).storefrontTitle, null);
          assert.equal(await account("places"), undefined);
          await client.query("UPDATE users SET seller_space=NULL WHERE id=$1", [seller]);
          assert.equal((await account("places")).storefrontTitle, null);
          await client.query("UPDATE users SET seller_space='products' WHERE id=$1", [seller]);
          await client.query("UPDATE wishlist_business_pages SET published=TRUE WHERE business_user_id=$1 AND space='products'", [seller]);
          await allowBrand();
          assert.equal((await account("products")).offerConsent, true);
          const needId = randomUUID();
          await savePurchaseNeed(client.query.bind(client), buyer, needId, {
            title: "Test buyer need", criteria: "USB-C power", country: "RU", dueOn: "2026-12-29",
            budgetMinor: 10000, savedMinor: 0, currency: "RUB", variantIds: [],
          });
          assert.equal((await request(path, { ...terms, needId: randomUUID() }, seller)).body.code, "OFFER_NEED_UNAVAILABLE");
          const recommendation=await request(path,{...terms,needId},seller);
          assert.equal(recommendation.status,200,JSON.stringify(recommendation.body));
          const paymentId=recommendation.body.personalOfferId;
          assert(paymentId); assert.equal((await request(path,terms,seller)).body.personalOfferId,paymentId);
          const invoiceStatus = async () => (await request("/personal-offers")).body.offers.find(({ id }) => id === paymentId).status;
          assert.equal(await invoiceStatus(), "active");
          const listed=await request('/wishlist-business/products/offers');
          assert.equal(listed.body.items[0].personalOffer.priceRolls,40);assert.equal(listed.body.items[0].personalOffer.id,paymentId);
          assert.equal((await request('/wishlist-business/products/offers',null,other)).body.items.length,0);
          await client.query("UPDATE wishlist_business_items SET title='Changed',price='10000 RUB' WHERE id=$1",[wishlistItem]);
          assert.equal((await request('/wishlist-business/products/offers')).body.items[0].title,'Original wishlist item');
          await blockBrand();
          assert.equal((await account("products")).offerConsent, false);
          assert.equal((await request(path, { ...terms, idempotencyKey: randomUUID() }, seller)).body.code, "OFFER_CONSENT_REQUIRED");
          assert.equal((await request(path, terms, seller)).body.personalOfferId, paymentId);
          await client.query("SAVEPOINT wishlist_grant_only");
          try {
            const paymentPath = `/personal-offers/${paymentId}/pay`;
            const before = await balances();
            await client.query("UPDATE wishlist_business_pages SET published=FALSE WHERE business_user_id=$1 AND space='products'", [seller]);
            assert.equal(await invoiceStatus(), "unavailable");
            const unpublished = await request(paymentPath, {});
            assert.equal(unpublished.status, 403);
            assert.equal(unpublished.body.code, "OFFER_ACCESS_REVOKED");
            assert.deepEqual(await balances(), before);
            await client.query("UPDATE wishlist_business_pages SET published=TRUE WHERE business_user_id=$1 AND space='products'", [seller]);
            const granted = await request(paymentPath, {});
            assert.equal(granted.status, 201, JSON.stringify(granted.body));
          } finally {
            await client.query("ROLLBACK TO SAVEPOINT wishlist_grant_only");
            await client.query("RELEASE SAVEPOINT wishlist_grant_only");
          }
          await client.query("DELETE FROM sphere_section_shares WHERE owner_user_id=$1 AND viewer_user_id=$2 AND sphere='wishlist'",[buyer,seller]);
          assert.equal(await invoiceStatus(), "unavailable");
          const denied=await request(`/personal-offers/${paymentId}/pay`,{});assert.equal(denied.status,403);assert.equal(denied.body.code,'OFFER_ACCESS_REVOKED');
          await allowBrand();
          const buyers = await request('/wishlist-business/products/buyers',null,seller);
          assert.deepEqual(buyers.body.buyers.map(person => person.id), [buyer]);
          const exactSearch = `/wishlist-business/products/buyers?search=${encodeURIComponent(`@OFFER-${buyer}`)}`;
          const { body: { buyers: matching } } = await request(exactSearch, null, seller);
          assert.deepEqual(matching.map(({ id }) => id), [buyer]);
          assert.deepEqual(Object.keys(matching[0]).sort(), ["id", "name", "username"]);
          assert.deepEqual((await request(`/wishlist-business/products/buyers?search=offer-${other}`, null, seller)).body.buyers, []);
          assert.equal((await request(exactSearch, null, other)).status, 403);
          const privateWish = randomUUID();
          await client.query("INSERT INTO wishes(id,user_id,title,space,privacy) VALUES($1,$2,'Private console','products','private')", [privateWish, buyer]);
          const hiddenOffer = await request(targetedPath, { ...targetedTerms, wishId: privateWish }, seller);
          assert.equal(hiddenOffer.status, 409);
          assert.equal(hiddenOffer.body.code, "OFFER_WISH_UNAVAILABLE");
          const paid=await request(`/personal-offers/${paymentId}/pay`,{});assert.equal(paid.status,201,JSON.stringify(paid.body));
          assert.equal((await request(`/personal-offers/${paymentId}/pay`,{})).status,200);
          assert.equal((await client.query("SELECT balance::text FROM roll_wallets WHERE user_id=$1",[buyer])).rows[0].balance,'60');
          assert.equal((await request('/wishlist-business/products/offers')).body.items[0].personalOffer.status,'paid');
          assert.equal((await request(`/personal-offers/${paymentId}/refund`, {}, seller)).status, 200);
          assert.equal((await request('/wishlist-business/products/offers')).body.items[0].personalOffer.status, 'refunded');
          const subscribed = await request(path, {...terms, idempotencyKey: randomUUID()},seller);
          assert.equal(subscribed.status,200);
        } finally { await client.query("ROLLBACK TO SAVEPOINT wishlist_checkout"); }
        const { rows: [{ ready: targetedReady }] } = await client.query(`
          SELECT count(*)=2 AS ready FROM pg_attribute WHERE NOT attisdropped AND
            ((attrelid='wishlist_business_items'::regclass AND attname='offer_configuration') OR
             (attrelid='business_personal_offers'::regclass AND attname='targeted_terms'))`);
        await http.test("opening a seller's access from the directory leads from an ordinary wish to one private offer", {
          skip: targetedReady ? false : "Separate authorized targeted-offer migration is required",
        }, async () => {
          await client.query("SAVEPOINT directory_offer");
          try {
            await blockBrand();
            await client.query("UPDATE users SET business_category='seller',seller_space='products' WHERE id=$1", [seller]);
            const otherSeller = randomUUID();
            await client.query(`INSERT INTO users (id,email,username,name,password_hash,account_type,business_category,seller_space)
              VALUES ($1,$2,$3,'Another seller','unusable','business','seller','products')`,
            [otherSeller, `${otherSeller}@offer-test.invalid`, `offer-${otherSeller}`]);
            const [wishId, secret, hidden, completed, otherSpace, unrelated, listId, item] = Array.from({ length: 8 }, () => randomUUID());
            await client.query(`INSERT INTO wishes(id,user_id,title,space,privacy,status) VALUES
              ($1,$7,'Headphones','products','inherit','active'),($2,$7,'Secret','products','private','active'),
              ($3,$7,'Hidden list','products','inherit','active'),($4,$7,'Done','products','inherit','fulfilled'),
              ($5,$7,'Another space','food','inherit','active'),($6,$8,'Another buyer','products','inherit','active')`,
            [wishId, secret, hidden, completed, otherSpace, unrelated, buyer, other]);
            await client.query("INSERT INTO wishlists(id,user_id,title,privacy,share_token) VALUES($1,$2,'Hidden','private',$3)", [listId, buyer, randomUUID()]);
            await client.query("INSERT INTO wishlist_wishes(wishlist_id,wish_id) VALUES($1,$2)", [listId, hidden]);
            const request = async (path, actor, body) => {
              const response = await fetch(`http://127.0.0.1:${server.address().port}/api${path}`, {
                method: body ? "POST" : "GET", headers: { "x-test-user": actor, "Content-Type": "application/json" },
                ...(body && { body: JSON.stringify(body) }),
              });
              assert.equal(response.headers.get("cache-control"), "private, no-store");
              return { status: response.status, body: await response.json() };
            };
            const directory = "/wishlist-business/products";
            const consent = granted => request(`/brand-offer-consents/offer-${seller}`, buyer, { granted });
            const wishes = `${directory}/buyers/${buyer}/wishes`;
            const feed = async actor => (await request("/personal-offers", actor)).body.offers.filter(o => o.itemId === item);
            assert.equal((await request(wishes, seller)).status, 403);
            for (let i = 0; i < 2; i++) assert.deepEqual(await consent(true), { status: 200, body: { granted: true } });
            const accounts = (await request(`${directory}/accounts`, buyer)).body.accounts;
            assert.deepEqual(accounts.filter(entry => entry.username === `offer-${seller}`).map(entry => entry.offerConsent), [true]);
            assert.deepEqual((await request(`${directory}/buyers`, seller)).body.buyers.map(entry => entry.id), [buyer]);
            assert.deepEqual((await request(wishes, seller)).body.wishes, [{ id: wishId, title: "Headphones", description: "" }]);
            assert.deepEqual((await request(`${directory}/buyers`, otherSeller)).body.buyers, []);
            assert.equal((await request(wishes, otherSeller)).status, 403);
            assert.equal((await request(wishes, other)).status, 403);
            assert.equal((await request(wishes.replace("products", "food"), seller)).status, 403);
            assert.equal((await request(`/personal-offers/recipients/${buyer}/needs`, seller)).status, 404);
            const listing = await request(`${directory}/items`, seller, {
              requestId: item, title: "Stereo", price: "5 400 RUB", active: true,
              offerConfiguration: { itemType: "product", addonIds: [] },
            });
            assert.equal(listing.status, 201, JSON.stringify(listing.body));
            const send = body => request(`${directory}/items/${item}/targeted-offers`, seller, body);
            const terms = { recipientIds: [buyer], priceRolls: 4250, durationHours: 24,
              fulfillmentTerms: "Курьером за два дня, доставка включена", idempotencyKey: randomUUID() };
            const before = await balances();
            for (const id of [secret, hidden, completed, otherSpace, unrelated]) {
              assert.equal((await send({ ...terms, wishId: id })).body.code, "OFFER_WISH_UNAVAILABLE");
            }
            assert.equal((await send({ ...terms, needId: randomUUID() })).body.code, "OFFER_CONSENT_REQUIRED");
            assert.equal((await send({ ...terms, wishId, fulfillmentTerms: " " })).status, 400);
            // A wish selected in an open form may have been hidden in the meantime.
            await client.query("UPDATE wishes SET privacy='private' WHERE id=$1 AND user_id=$2", [wishId, buyer]);
            assert.equal((await send({ ...terms, wishId })).body.code, "OFFER_WISH_UNAVAILABLE");
            await client.query("UPDATE wishes SET privacy='inherit' WHERE id=$1 AND user_id=$2", [wishId, buyer]);
            assert.deepEqual(await feed(buyer), []);
            assert.equal((await send({ ...terms, wishId })).status, 201);
            assert.equal((await send({ ...terms, wishId })).body.alreadySent, true);
            const received = await feed(buyer);
            assert.equal(received.length, 1);
            const [invoice] = received;
            assert.equal(invoice.wishId, wishId);
            assert.equal(invoice.business.id, seller);
            assert.equal(invoice.recipient.id, buyer);
            assert.equal(invoice.priceRolls, terms.priceRolls);
            assert.equal(invoice.fulfillmentTerms, terms.fulfillmentTerms);
            assert.equal(invoice.status, "active");
            assert.deepEqual(await feed(other), []);
            assert.deepEqual(await feed(otherSeller), []);
            assert.equal((await feed(seller))[0].wishId, undefined);
            assert.deepEqual(await consent(false), { status: 200, body: { granted: false } });
            assert.deepEqual((await request(`${directory}/buyers`, seller)).body.buyers, []);
            assert.equal((await request(wishes, seller)).status, 403);
            assert.equal((await send({ ...terms, wishId, idempotencyKey: randomUUID() })).body.code, "OFFER_CONSENT_REQUIRED");
            assert.equal((await feed(buyer))[0].status, "unavailable");
            assert.equal((await request(`/personal-offers/${invoice.id}/pay`, buyer, {})).body.code, "OFFER_ACCESS_REVOKED");
            assert.deepEqual(await balances(), before);
          } finally {
            await client.query("ROLLBACK TO SAVEPOINT directory_offer");
            await client.query("RELEASE SAVEPOINT directory_offer");
          }
        });
        await http.test("targeted single and group sends persist in each recipient's private offers feed", {
          skip: targetedReady ? false : "Separate authorized targeted-offer migration is required",
        }, async () => {
          await client.query("SAVEPOINT targeted_offer");
          try {
            await client.query("UPDATE users SET business_category='seller',seller_space='products' WHERE id=$1", [seller]);
            await client.query("INSERT INTO wishlist_business_pages(business_user_id,space,title,published) VALUES($1,'products','Seller page',TRUE)", [seller]);
            const [mainId, addonId, wishId] = Array.from({ length: 3 }, () => randomUUID());
            await client.query(`INSERT INTO wishlist_business_items(id,business_user_id,space,title,price,offer_configuration)
              VALUES($1,$2,'products','Console','52 000 RUB',$3::jsonb),($4,$2,'products','Setup','',$5::jsonb)`,
            [mainId, seller, JSON.stringify({ itemType: "product", addonIds: [addonId] }), addonId, JSON.stringify({ itemType: "service", addonIds: [] })]);
            await client.query("INSERT INTO wishes(id,user_id,title,space,privacy) VALUES($1,$2,'Private console','products','private')", [wishId, buyer]);
            const request = async (path, actor, body) => {
              const response = await fetch(`http://127.0.0.1:${server.address().port}/api${path}`, {
                method: body ? "POST" : "GET", headers: { "x-test-user": actor, "Content-Type": "application/json" },
                ...(body && { body: JSON.stringify(body) }),
              });
              return { status: response.status, body: await response.json() };
            };
            const path = `/wishlist-business/products/items/${mainId}/targeted-offers`;
            const list = async actor => {
              const { status, body } = await request("/personal-offers", actor);
              assert.equal(status, 200, JSON.stringify(body));
              return body.offers.filter(offer => offer.itemId === mainId);
            };
            const [consenting, blocked] = [buyer, other].sort();
            await client.query("DELETE FROM sphere_section_shares WHERE viewer_user_id=$1 AND owner_user_id=ANY($2::text[]) AND sphere='brand-offers'", [seller, [buyer, other]]);
            const grant = person => client.query("INSERT INTO sphere_section_shares(owner_user_id,viewer_user_id,sphere,section) VALUES($1,$2,'brand-offers','needs')", [person, seller]);
            await grant(consenting);
            const terms = { recipientIds: [buyer, other], addonIds: [addonId], priceRolls: 1, durationHours: 24,
              fulfillmentTerms: "Три дня после оплаты", idempotencyKey: randomUUID() };
            assert.equal((await request(path, seller, terms)).body.code, "OFFER_CONSENT_REQUIRED");
            assert.deepEqual(await list(seller), [], "The first insert must roll back when a later recipient is ineligible");
            await grant(blocked);
            assert.deepEqual(await request(path, seller, terms), { status: 201, body: { sent: true, count: 2, alreadySent: false } });
            assert.deepEqual(await request(path, seller, { ...terms, recipientIds: [other, buyer] }),
              { status: 200, body: { sent: true, count: 2, alreadySent: true } });
            assert.equal((await request(path, seller, { ...terms, recipientIds: [buyer] })).body.code, "IDEMPOTENCY_CONFLICT");
            const mineOffers = await list(buyer);
            const theirOffers = await list(other);
            assert.equal(mineOffers.length, 1);
            assert.equal(theirOffers.length, 1);
            const [mine] = mineOffers;
            const [theirs] = theirOffers;
            assert.equal(mine.recipient.id, buyer);
            assert.equal(theirs.recipient.id, other);
            assert.notEqual(mine.id, theirs.id);
            assert.equal(mine.expiresAt, theirs.expiresAt);
            assert.deepEqual(mine.includedItems, [{ title: "Setup", itemType: "service" }]);
            assert.deepEqual(theirs.includedItems, mine.includedItems);
            assert.equal(mine.status, "active");
            assert.equal(theirs.status, "active");
            assert.equal((await request(`/personal-offers/${mine.id}/pay`, other, {})).status, 404);
            const single = { ...terms, recipientIds: [buyer], priceRolls: 52_000, durationHours: 48, idempotencyKey: randomUUID() };
            assert.deepEqual(await request(path, seller, single), { status: 201, body: { sent: true, count: 1, alreadySent: false } });
            const buyerAfterSingle = await list(buyer);
            assert.equal(buyerAfterSingle.length, 2);
            const individual = buyerAfterSingle.find(offer => offer.id !== mine.id);
            assert.equal(individual.recipient.id, buyer);
            assert.equal(individual.priceRolls, single.priceRolls);
            assert.equal(individual.fulfillmentTerms, single.fulfillmentTerms);
            assert.equal(Date.parse(individual.expiresAt) - Date.parse(individual.createdAt), 48 * 60 * 60 * 1000);
            assert.deepEqual(individual.includedItems, mine.includedItems);
            assert.deepEqual((await list(other)).map(offer => offer.id), [theirs.id]);
            const targeted = { ...terms, wishId, recipientIds: [buyer], idempotencyKey: randomUUID() };
            assert.equal((await request(path, seller, targeted)).body.code, "OFFER_WISH_UNAVAILABLE");
            await client.query("INSERT INTO sphere_section_shares(owner_user_id,viewer_user_id,sphere,section) VALUES($1,$2,'wishlist','products')", [buyer, seller]);
            assert.equal((await request(path, seller, targeted)).status, 201);
            const buyerAfterWish = await list(buyer);
            assert.equal(buyerAfterWish.length, 3);
            assert.equal(buyerAfterWish.filter(offer => offer.wishId === wishId).length, 1);
            assert((await list(seller)).every(offer => !offer.wishId));
            assert((await list(other)).every(offer => !offer.wishId));
            await client.query("UPDATE wishlist_business_items SET title='Edited setup' WHERE id=$1", [addonId]);
            await blockBrand();
            const payPath = `/personal-offers/${mine.id}/pay`;
            assert.equal((await request(payPath, buyer, {})).body.code, "OFFER_ACCESS_REVOKED");
            await allowBrand();
            const paid = await request(payPath, buyer, {});
            assert.equal(paid.status, 201, JSON.stringify(paid.body));
            const { orders: [order] } = await readRollOrders(client, buyer, { orderId: paid.body.purchase.id });
            assert.deepEqual(order.delivery.includedItems, mine.includedItems);
            assert.equal(order.delivery.fulfillmentTerms, terms.fulfillmentTerms);
          } finally {
            await client.query("ROLLBACK TO SAVEPOINT targeted_offer");
            await client.query("RELEASE SAVEPOINT targeted_offer");
          }
        });
        await http.test("business listings share a publication limit across spaces and expire without a write", async () => {
          await client.query("SAVEPOINT listing_publication");
          try {
            await client.query("UPDATE users SET business_category='seller',seller_space=NULL WHERE id=$1", [seller]);
            const call = async (space, path, { method = "GET", data, actor = seller } = {}) => {
              const response = await fetch(`http://127.0.0.1:${server.address().port}/api/wishlist-business/${space}/${path}`, {
                method, headers: { "x-test-user": actor, "Content-Type": "application/json" },
                ...(data && { body: JSON.stringify(data) }),
              });
              return { status: response.status, ...(await response.json()) };
            };
            const add = (space, fields = {}) => call(space, space === "products" ? "items" : "sales", {
              method: "POST", data: { title: "Test listing", active: true, requestId: randomUUID(), ...fields },
            });
            const first = await add("products");
            assert.equal(first.status, 201);
            assert.equal(first.item.active, true);
            const elapsed = await client.query("SELECT EXTRACT(EPOCH FROM ($2::timestamptz - updated_at)) AS seconds FROM wishlist_business_items WHERE id=$1", [first.id, first.item.publicationExpiresAt]);
            assert(Math.abs(Number(elapsed.rows[0].seconds) - WISHLIST_LISTING_LIFETIME_DAYS * 86400) < 0.001);
            for (let index = 1; index < WISHLIST_LISTING_LIMIT; index++) {
              assert.equal((await add("products")).status, 201);
            }
            assert.equal((await add("products")).code, "WISHLIST_LISTING_LIMIT");
            assert.equal((await add("transport")).code, "WISHLIST_LISTING_LIMIT");
            const draft = await add("products", { active: false });
            assert.equal(draft.status, 201);
            const edit = (id, fields = {}) => call("products", `items/${id}`, {
              method: "PATCH", data: { title: "Updated test listing", active: true, ...fields },
            });
            assert.equal((await edit(draft.id)).code, "WISHLIST_LISTING_LIMIT");
            assert.equal((await edit(first.id)).item.publicationExpiresAt, first.item.publicationExpiresAt);
            const recommendation = await call("products", `items/${first.id}/recommend`, {
              method: "POST", data: { buyerId: buyer, priceRolls: 10, durationHours: 24, idempotencyKey: randomUUID() },
            });
            assert.equal(recommendation.status, 200);
            await client.query("UPDATE wishlist_business_items SET updated_at=statement_timestamp()-INTERVAL '576 hours' WHERE id=$1", [first.id]);
            const beforePayment = await balances();
            await reject(() => payPersonalOffer(client, buyer, recommendation.personalOfferId), "OFFER_ACCESS_REVOKED");
            assert.deepEqual(await balances(), beforePayment);
            const publicPage = await call("products", `profiles/offer-${seller}`, { actor: buyer });
            assert.equal(publicPage.items.some(item => item.id === first.id), false);
            const ownerPage = await call("products", "page");
            assert.equal(ownerPage.items.find(item => item.id === first.id).active, false);
            assert.equal((await edit(first.id)).item.active, false);
            assert.equal((await add("transport")).item.active, true);
            assert.equal((await edit(draft.id)).code, "WISHLIST_LISTING_LIMIT");
            const transport = (await call("transport", "sales")).items[0];
            assert.equal((await call("transport", `sales/${transport.id}`, {
              method: "PATCH", data: { title: "Hidden test listing", active: false },
            })).item.active, false);
            assert.equal((await edit(draft.id)).item.active, true);
            assert.equal((await edit(first.id, { republish: true })).code, "WISHLIST_LISTING_LIMIT");
            assert.equal((await edit(draft.id, { active: false })).item.active, false);
            const renewed = await edit(first.id, { republish: true });
            assert.equal(renewed.item.active, true);
            assert.equal((await edit(first.id, { republish: true })).item.publicationExpiresAt, renewed.item.publicationExpiresAt);
          } finally {
            await client.query("ROLLBACK TO SAVEPOINT listing_publication");
            await client.query("RELEASE SAVEPOINT listing_publication");
          }
        });
      } finally { await new Promise(resolve => server.close(resolve)); }
    });
    await t.test("frozen terms, exact transfer, order, replay and guarded refund", async () => {
      await client.query("UPDATE business_marketplace_items SET title='Changed title',price_rolls=99 WHERE id=$1", [product.id]);
      const paid = await payPersonalOffer(client, buyer, offer.id);
      const order = (await client.query("SELECT product_title,amount FROM roll_store_purchases WHERE id=$1", [paid.id])).rows[0];
      assert.deepEqual(order, { product_title: "Frozen title", amount: "40" });
      assert.equal((await client.query("SELECT balance::text FROM roll_wallets WHERE user_id=$1", [buyer])).rows[0].balance, "60");
      assert.equal((await client.query("SELECT balance::text FROM roll_wallets WHERE user_id=$1", [seller])).rows[0].balance, "140");
      const before = await balances(); assert.deepEqual(await payPersonalOffer(client, buyer, offer.id), { id: paid.id, replayed: true }); assert.deepEqual(await balances(), before);
      await reject(() => refundRollPurchase(client, buyer, paid.id), "SELLER_REFUND_REQUIRED");
    });
    await t.test("expired and insufficient-funds offers do not move money or create orders", async () => {
      const expired = await createPersonalOffer(client, seller, { ...data, idempotencyKey: randomUUID() });
      await client.query("UPDATE business_personal_offers SET created_at=clock_timestamp()-INTERVAL '2 hours',expires_at=clock_timestamp()-INTERVAL '1 hour' WHERE id=$1", [expired.id]);
      await reject(() => payPersonalOffer(client, buyer, expired.id), "OFFER_EXPIRED");
      const costly = await createPersonalOffer(client, seller, { ...data, priceRolls: 100, idempotencyKey: randomUUID() });
      await reject(() => payPersonalOffer(client, buyer, costly.id), "INSUFFICIENT_ROLLS");
      assert.equal((await client.query("SELECT count(*)::int AS count FROM roll_store_purchases WHERE user_id=$1", [buyer])).rows[0].count, 1);
    });
  } finally {
    try {
      await client.query("ROLLBACK");
      if (fixtureAccounts.length) await t.test("rolled-back accounts, offers, listings and orders are absent", async () => {
        await client.query("BEGIN READ ONLY");
        try {
          const { rows: [remaining] } = await client.query(`
            SELECT
              (SELECT count(*)::int FROM users WHERE id=ANY($1::text[])) AS accounts,
              (SELECT count(*)::int FROM business_personal_offers WHERE business_user_id=ANY($1::text[]) OR recipient_id=ANY($1::text[])) AS offers,
              (SELECT count(*)::int FROM wishlist_business_items WHERE business_user_id=ANY($1::text[])) AS listings,
              (SELECT count(*)::int FROM roll_store_purchases WHERE user_id=ANY($1::text[])) AS orders`, [fixtureAccounts]);
          assert.deepEqual(remaining, { accounts: 0, offers: 0, listings: 0, orders: 0 });
        } finally { await client.query("ROLLBACK"); }
      });
    } finally { client.release(); await db.pool.end(); }
  }
});
