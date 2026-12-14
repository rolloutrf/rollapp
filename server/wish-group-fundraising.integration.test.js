import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import express from "express";
import { registerWishGroupFundraisingRoutes } from "./wish-group-fundraising.js";
import { ROLLS_MAX_BALANCE } from "../shared/modules/payments/rolls.js";
import { readFundraiserRollHistory, readRollWallet } from "./modules/history/wallet-history.js";
import { readRollReceipt } from "./modules/history/roll-receipts.js";
import { readRollTransferStatus, transferRolls } from "./modules/payments/rolls.js";

test("group fundraising uses existing production schema; all test data and transfers roll back", { skip: process.env.ROLLAPP_TEST_GROUP_FUNDRAISING !== "1" }, async t => {
  const { productionRollsDatabase } = await import("../scripts/rolls-database.mjs");
  const db = await productionRollsDatabase();
  const client = await db.pool.connect();
  let server;
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL lock_timeout='5s'");
    await client.query("SET LOCAL statement_timeout='15s'");
    // Do not initialize/migrate production, even inside a rolled-back test.
    await client.query("SELECT id,group_id,target FROM wish_group_fundraisers LIMIT 0");
    await client.query("SELECT transaction_id FROM wish_group_contributions LIMIT 0");
    await client.query("SELECT id,fundraiser_id,contribution_id,kind,amount FROM wish_group_fundraiser_reserves LIMIT 0");
    const [owner, donor, stranger, listId, groupId, wishId] = Array.from({ length: 6 }, () => randomUUID());
    for (const id of [owner, donor, stranger]) {
      await client.query("INSERT INTO users (id,email,username,name,password_hash) VALUES ($1,$2,$3,$4,'unusable')", [id, `${id}@fundraising.invalid`, `fund-${id}`, "Fundraising verification"]);
      await client.query("INSERT INTO roll_wallets (user_id,balance) VALUES ($1,500)", [id]);
      await client.query("INSERT INTO roll_transactions (id,kind,recipient_id,amount) VALUES ($1,'welcome',$2,100)", [randomUUID(), id]);
    }
    await client.query("INSERT INTO wishlists (id,user_id,title,share_token,space) VALUES ($1,$2,'Часы',$3,'places')", [listId, owner, randomUUID()]);
    await client.query("INSERT INTO wishes (id,user_id,title,space) VALUES ($1,$2,'Часы','places')", [wishId, owner]);
    await client.query("INSERT INTO wishlist_wishes (wishlist_id,wish_id) VALUES ($1,$2)", [listId, wishId]);
    await client.query("INSERT INTO wish_groups (id,wishlist_id,space,title) VALUES ($1,$2,'places','Часы')", [groupId, listId]);
    await client.query("INSERT INTO wish_group_members (group_id,wishlist_id,space,wish_id) VALUES ($1,$2,'places',$3)", [groupId, listId, wishId]);
    const app = express(); app.use(express.json());
    app.use((req, res, next) => { if (req.headers["x-test-user"]) req.user = { id: req.headers["x-test-user"] }; next(); });
    let savepoint = 0;
    registerWishGroupFundraisingRoutes(app, {
      readTransaction: callback => callback(client),
      requireAuth: (req, res, next) => req.user ? next() : res.status(401).json({ error: "Authentication required" }),
      transaction: async callback => {
        const name = `fundraising_${++savepoint}`;
        await client.query(`SAVEPOINT ${name}`);
        try { const result = await callback(client); await client.query(`RELEASE SAVEPOINT ${name}`); return result; }
        catch (error) { await client.query(`ROLLBACK TO SAVEPOINT ${name}`); throw error; }
      },
      canViewWish: async wish => wish.privacy !== "private",
    });
    app.use((error, req, res, next) => res.status(500).json({ error: error.message }));
    server = await new Promise(resolve => { const listener = app.listen(0, "127.0.0.1", () => resolve(listener)); });
    const endpoint = `/api/wish-groups/${groupId}/fundraiser`;
    const call = async (method, path = endpoint, body, userId = owner) => {
      const response = await fetch(`http://127.0.0.1:${server.address().port}${path}`, { method, headers: { "Content-Type": "application/json", ...(userId ? { "x-test-user": userId } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
      return { status: response.status, ...await response.json() };
    };
    const balances = async () => (await client.query("SELECT user_id,balance::text FROM roll_wallets WHERE user_id=ANY($1::text[]) ORDER BY user_id", [[owner, donor, stranger]])).rows;
    await t.test("guest reads are read-only; only the owner can open a fundraiser for a non-product group", async () => {
      assert.equal((await call("GET", endpoint, undefined, null)).fundraiser, null);
      assert.equal((await call("POST", endpoint, { target: 1000 }, null)).status, 401);
      assert.equal((await call("POST", endpoint, { target: 1000 }, stranger)).status, 404);
      const created = await call("POST", endpoint, { target: 1000 });
      assert.equal(created.status, 201); assert.equal(created.fundraiser.target, 1000);
      assert.equal((await call("PATCH", endpoint, { target: 2000, accepting: false }, stranger)).status, 404);
      assert.equal((await call("POST", endpoint, { target: 1000 })).fundraiser.id, created.fundraiser.id);
      assert.equal((await call("GET")).status, 200);
    });
    const input = { amount: 100, idempotencyKey: randomUUID() };
    await t.test("confirmed contribution is atomic, visible in the existing wallet ledger and replayed exactly once", async () => {
      const before = await balances();
      assert.equal((await call("POST", `${endpoint}/contributions`, { ...input, recipientId: stranger }, donor)).status, 400);
      const first = await call("POST", `${endpoint}/contributions`, input, donor);
      assert.equal(first.status, 201); assert.equal(first.fundraiser.raised, 100); assert.equal(first.fundraiser.contributors, 1);
      const after = await balances();
      assert.equal(Number(after.find(row => row.user_id === owner).balance), 500);
      assert.equal(Number(after.find(row => row.user_id === donor).balance), 400);
      const { account } = await call("GET");
      assert.equal(account.balance, 100);
      assert.equal(account.card, null);
      assert.equal((await call("GET", endpoint, undefined, donor)).account, undefined);
      assert.equal(after.reduce((sum, row) => sum + Number(row.balance), account.balance), before.reduce((sum, row) => sum + Number(row.balance), 0));
      const replay = await call("POST", `${endpoint}/contributions`, input, donor);
      assert.equal(replay.status, 200); assert.equal(replay.id, first.id); assert.equal(replay.replayed, true);
      assert.deepEqual(await balances(), after);
      const conflict = await call("POST", `${endpoint}/contributions`, { ...input, amount: 101 }, donor);
      assert.equal(conflict.code, "IDEMPOTENCY_CONFLICT"); assert.deepEqual(await balances(), after);
      const ledger = await client.query("SELECT kind,amount::int,note FROM roll_transactions WHERE id=$1", [first.id]);
      assert.deepEqual(ledger.rows[0], { kind: "transfer", amount: 100, note: "Сбор «Часы»" });
      assert.equal(await readRollTransferStatus(client, donor, input.idempotencyKey), null);
      await assert.rejects(transferRolls(client, donor, { ...input, recipientId: owner, note: ledger.rows[0].note }),
        { code: "IDEMPOTENCY_CONFLICT" });
    });
    await t.test("self, insufficient balance, target overflow and closed fund cannot debit wallets", async () => {
      const before = await balances();
      for (const [userId, amount, code] of [[owner, 1, "SELF_TRANSFER"], [donor, 501, "INSUFFICIENT_ROLLS"], [donor, 901, "TARGET_EXCEEDED"]]) {
        const result = await call("POST", `${endpoint}/contributions`, { amount, idempotencyKey: randomUUID() }, userId);
        assert.equal(result.code, code); assert.deepEqual(await balances(), before);
      }
      assert.equal((await call("PATCH", endpoint, { target: 99, accepting: true })).code, "TARGET_BELOW_RAISED");
      await client.query("SAVEPOINT recipient_limit");
      try {
        await client.query("UPDATE roll_wallets SET balance=$1 WHERE user_id=$2", [ROLLS_MAX_BALANCE, owner]);
        assert.equal((await call("POST", `${endpoint}/contributions`, { amount: 1, idempotencyKey: randomUUID() }, donor)).status, 201);
        assert.equal(Number((await balances()).find(row => row.user_id === owner).balance), ROLLS_MAX_BALANCE);
        assert.equal((await call("GET")).account.balance, 101);
      } finally {
        await client.query("ROLLBACK TO SAVEPOINT recipient_limit");
      }
      assert.equal((await call("PATCH", endpoint, { target: 1000, accepting: false })).fundraiser.status, "closed");
      assert.equal((await call("POST", `${endpoint}/contributions`, { amount: 1, idempotencyKey: randomUUID() }, donor)).code, "FUNDRAISER_CLOSED");
      assert.equal((await call("POST", `${endpoint}/contributions`, input, donor)).status, 200);
      assert.deepEqual(await balances(), before);
      await call("PATCH", endpoint, { target: 1000, accepting: true });
    });
    await t.test("private/follower/link lists and hidden members retain source access checks", async () => {
      const before = await balances();
      await client.query("UPDATE wishlists SET privacy='private' WHERE id=$1", [listId]);
      assert.equal((await call("GET", endpoint, undefined, stranger)).status, 404);
      assert.equal((await call("POST", `${endpoint}/contributions`, { amount: 1, idempotencyKey: randomUUID() }, stranger)).status, 404);
      await client.query("UPDATE wishlists SET privacy='followers' WHERE id=$1", [listId]);
      assert.equal((await call("GET", endpoint, undefined, stranger)).status, 404);
      await client.query("INSERT INTO follows (follower_id,following_id) VALUES ($1,$2)", [stranger, owner]);
      assert.equal((await call("GET", endpoint, undefined, stranger)).status, 200);
      await client.query("UPDATE wishlists SET privacy='link',share_token='fundraising-test-link' WHERE id=$1", [listId]);
      assert.equal((await call("GET", endpoint, undefined, stranger)).status, 404);
      assert.equal((await call("GET", `${endpoint}?shareToken=fundraising-test-link`, undefined, null)).status, 200);
      await client.query("UPDATE wishes SET privacy='private' WHERE id=$1", [wishId]);
      assert.equal((await call("GET", `${endpoint}?shareToken=fundraising-test-link`, undefined, null)).status, 404);
      await client.query("UPDATE wishes SET privacy='public' WHERE id=$1", [wishId]);
      await client.query("UPDATE wishlists SET privacy='public' WHERE id=$1", [listId]);
      assert.deepEqual(await balances(), before);
    });
    await t.test("legacy contributions require owner confirmation and sufficient available rolls before issuing a card", async () => {
      const { fundraiser } = await call("GET");
      const reserve = `${endpoint}/reserve-legacy`;
      await client.query("SAVEPOINT legacy_fundraiser");
      try {
        const idempotencyKey = randomUUID();
        const transfer = await transferRolls(client, donor, { recipientId: owner, amount: 100, idempotencyKey });
        await client.query("INSERT INTO wish_group_contributions (transaction_id,fundraiser_id,sender_id,idempotency_key) VALUES ($1,$2,$3,$4)",
          [transfer.id, fundraiser.id, donor, idempotencyKey]);
        await call("PATCH", endpoint, { target: 200, accepting: true });
        const awaiting = (await call("GET")).account;
        assert.equal(awaiting.status, "awaiting_funds");
        assert.equal(awaiting.legacyAmount, 100);
        assert.equal(awaiting.card, null);
        assert.equal((await call("POST", reserve, { amount: 100 }, donor)).status, 404);
        assert.equal((await call("POST", reserve, { amount: 99 })).code, "FUNDRAISER_AMOUNT_CHANGED");
        await client.query("SAVEPOINT legacy_spent");
        await client.query("UPDATE roll_wallets SET balance=99 WHERE user_id=$1", [owner]);
        assert.equal((await call("POST", reserve, { amount: 100 })).code, "INSUFFICIENT_ROLLS");
        assert.deepEqual((await call("GET")).account, awaiting);
        await client.query("ROLLBACK TO SAVEPOINT legacy_spent");
        const funded = await call("POST", reserve, { amount: 100 });
        assert.equal(funded.account.balance, 200);
        assert.equal(funded.fundraiser.accepting, false);
        assert.equal(funded.account.card.id, `TEST-${fundraiser.id}`);
        assert.deepEqual((await call("POST", reserve, { amount: 100 })).account, funded.account);
        assert.equal(Number((await balances()).find(row => row.user_id === owner).balance), 500);
      } finally {
        await client.query("ROLLBACK TO SAVEPOINT legacy_fundraiser");
      }
    });
    await t.test("only the owner can release a partial archived reserve and a repeat does not credit again", async () => {
      const { account } = await call("GET");
      const release = `/api/rolls/fundraiser-accounts/${account.id}/release`;
      await client.query("SAVEPOINT archived_fundraiser");
      try {
        assert.equal((await call("POST", release)).code, "FUNDRAISER_NOT_ARCHIVED");
        await client.query("DELETE FROM wish_groups WHERE id=$1", [groupId]);
        assert.equal((await call("POST", release, undefined, donor)).status, 404);
        const archived = (await readRollWallet(client, owner)).fundraiserAccounts[0];
        assert.equal(archived.status, "archived");
        assert.equal(archived.balance, 100);
        const released = await call("POST", release);
        assert.equal(released.account.balance, 0);
        assert.deepEqual((await call("POST", release)).account, released.account);
        const wallet = await readRollWallet(client, owner);
        assert.equal(wallet.balance, 600);
        assert.equal(wallet.transactions.filter(item => item.kind === "fundraiser_release").length, 1);
        const history = await readFundraiserRollHistory(client, owner, account.id);
        assert.deepEqual(Object.fromEntries(history.transactions.map(({ kind, direction }) => [kind, direction])), {
          fundraiser_reserve: "incoming", fundraiser_release: "outgoing",
        });
        const releasedEntry = history.transactions.find(item => item.kind === "fundraiser_release");
        assert.equal((await readRollReceipt(client, owner, releasedEntry)).direction, "incoming");
        assert.equal((await readRollReceipt(client, owner, releasedEntry, { fundraiserAccount: true })).direction, "outgoing");
        assert.equal(await readRollReceipt(client, donor, releasedEntry, { fundraiserAccount: true }), null);
      } finally {
        await client.query("ROLLBACK TO SAVEPOINT archived_fundraiser");
      }
    });
    await t.test("completion stops further payments; group deletion preserves contributions and wallet history", async () => {
      await call("PATCH", endpoint, { target: 200, accepting: true });
      const final = await call("POST", `${endpoint}/contributions`, { amount: 100, idempotencyKey: randomUUID() }, donor);
      assert.equal(final.fundraiser.status, "completed"); assert.equal(final.fundraiser.contributors, 1);
      assert.equal(final.fundraiser.accepting, false);
      const { account } = await call("GET");
      assert.equal(account.balance, 200);
      assert.deepEqual(account.card, { id: `TEST-${final.fundraiser.id}`, provider: "emulator" });
      assert.equal((await call("PATCH", endpoint, { target: 300, accepting: true })).code, "FUNDRAISER_FUNDED");
      const wallet = await readRollWallet(client, owner);
      assert.deepEqual(wallet.fundraiserAccounts, [account]);
      assert.equal(wallet.transactions.filter(item => item.kind === "fundraiser_reserve").length, 2);
      const firstPage = await readFundraiserRollHistory(client, owner, account.id, { limit: 1 });
      assert.equal(firstPage.nextOffset, 1);
      const secondPage = await readFundraiserRollHistory(client, owner, account.id, { limit: 1, offset: firstPage.nextOffset });
      assert.equal(secondPage.nextOffset, null);
      assert.notEqual(firstPage.transactions[0].id, secondPage.transactions[0].id);
      await assert.rejects(readFundraiserRollHistory(client, donor, account.id), { code: "FUNDRAISER_NOT_FOUND" });
      await client.query("SAVEPOINT same_name_fundraiser");
      try {
        const anotherId = randomUUID();
        await client.query("INSERT INTO wish_group_fundraisers (id,owner_id,title,target) VALUES ($1,$2,$3,200)", [anotherId, owner, account.title]);
        assert.deepEqual(await readFundraiserRollHistory(client, owner, anotherId), { transactions: [], nextOffset: null });
      } finally { await client.query("ROLLBACK TO SAVEPOINT same_name_fundraiser"); }
      assert.deepEqual((await readRollWallet(client, donor)).fundraiserAccounts, []);
      assert.equal((await call("POST", `${endpoint}/contributions`, { amount: 1, idempotencyKey: randomUUID() }, stranger)).code, "FUNDRAISER_CLOSED");
      await client.query("DELETE FROM wish_groups WHERE id=$1", [groupId]);
      const archived = await client.query("SELECT group_id FROM wish_group_fundraisers WHERE id=$1", [final.fundraiser.id]);
      assert.equal(archived.rows[0].group_id, null);
      assert.deepEqual((await readRollWallet(client, owner)).fundraiserAccounts, [account]);
      assert.equal((await call("POST", `/api/rolls/fundraiser-accounts/${account.id}/release`)).code, "FUNDRAISER_NOT_ARCHIVED");
      assert.equal((await client.query("SELECT transaction_id FROM wish_group_contributions WHERE fundraiser_id=$1", [final.fundraiser.id])).rowCount, 2);
      assert.equal((await client.query("SELECT id FROM roll_transactions WHERE id=$1", [final.id])).rowCount, 1);
    });
  } finally {
    if (server) await new Promise(resolve => server.close(resolve));
    await client.query("ROLLBACK"); client.release(); await db.pool.end();
  }
});
