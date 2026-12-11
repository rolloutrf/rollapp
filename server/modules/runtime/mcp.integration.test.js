import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import test from "node:test";
import express from "express";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { productionRollsDatabase } from "../../../scripts/rolls-database.mjs";
import { initializeRuntimeDatabase } from "./database-startup.js";
import { createRollappMcpHttp } from "./mcp-http.js";
import { registerNotesRoutes } from "../planning/notes.js";
import { registerPlanningRoutes } from "../planning/planning.js";
import { registerPlanningCanvasRoutes, verifyPlanningCanvasSchema } from "../planning/planning-canvas.js";
import { registerHealthTrackerRoutes } from "../health/health-trackers.js";
import { readRollWallet } from "../history/wallet-history.js";
import { saveOwnerContent } from "./owner-content.js";

test("production MCP grants, data round trips, owner isolation, revocation and rollback", {
  skip: process.env.ROLLAPP_TEST_MCP !== "1", timeout: 180_000,
}, async () => {
  const db = await productionRollsDatabase();
  const accounts = [randomUUID(), randomUUID()];
  const clients = [];
  let server, connection;
  try {
    await initializeRuntimeDatabase({
      environment: { ...process.env, ROLLAPP_DATABASE_INITIALIZATION: "verify" },
      transaction: db.transaction, isMemoryDatabase: db.isMemoryDatabase,
    });
    connection = await db.pool.connect();
    // API handlers normally fan out across pool connections. All their SQL
    // here must finish in order on one rollback-only transaction.
    let tail = Promise.resolve();
    const query = (...args) => {
      const current = tail.then(() => connection.query(...args));
      tail = current.catch(() => {});
      return current;
    };
    await query("BEGIN");
    await query("SET LOCAL lock_timeout='3s'");
    await query("SET LOCAL statement_timeout='15s'");
    await query("SET LOCAL idle_in_transaction_session_timeout='60s'");
    for (const id of accounts) {
      await query(`INSERT INTO users (id,email,username,name,password_hash)
        VALUES ($1,$2,$3,'MCP test','unusable')`, [id, `${id}@mcp.invalid`, `mcp-${id}`]);
    }
    const app = express();
    app.use(express.json({ limit: "256kb" }));
    const mcp = createRollappMcpHttp({ query, trustedOrigins: new Set() });
    app.use("/api", async (req, res, next) => {
      const hashes = mcp.internalSessionHashes(req);
      const id = hashes ? (await query("SELECT user_id FROM sessions WHERE token_hash=ANY($1::text[]) AND expires_at>now()", [hashes])).rows[0]?.user_id
        : req.get("X-Test-Owner");
      if (accounts.includes(id)) req.user = { id, username: "mcp-" + id, name: "MCP test", account_type: "personal" };
      next();
    });
    const deps = {
      query, asyncRoute: route => route, transaction: callback => callback(connection),
      requireAuth: (req, res, next) => req.user ? next() : res.sendStatus(401),
    };
    mcp.registerRoutes(app, deps);
    registerNotesRoutes(app, deps);
    registerPlanningRoutes(app, deps);
    const canvasReady = await verifyPlanningCanvasSchema(connection);
    registerPlanningCanvasRoutes(app, { ...deps, available: () => canvasReady });
    registerHealthTrackerRoutes(app, { ...deps, requireSphereReadAccess: () => deps.requireAuth, requirePrivateSphereOwner: deps.requireAuth });
    const { registerWishlistBusinessRoutes } = await import("../wishlist/wishlist-business.js");
    const { registerNotificationRoutes } = await import("../notifications/notifications.js");
    registerWishlistBusinessRoutes(app, deps);
    registerNotificationRoutes(app, { ...deps, secret: randomUUID() });
    server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    const origin = `http://127.0.0.1:${server.address().port}`;
    async function connect(owner, scope, access = "workspace") {
      const issued = await fetch(origin + "/api/mcp/tokens", {
        method: "POST", headers: { "X-Test-Owner": owner, "Content-Type": "application/json" },
        body: JSON.stringify({ scope, access }),
      });
      assert.equal(issued.status, 201);
      const { id, token } = await issued.json();
      const client = new Client({ name: "rollback-verification", version: "1" });
      clients.push(client);
      const headers = { Authorization: "Bearer " + token };
      await client.connect(new StreamableHTTPClientTransport(new URL(origin + "/mcp"), { requestInit: { headers } }));
      return {
        id, headers, client,
        call: async (name, args = {}) => {
          const result = await client.callTool({ name, arguments: args });
          assert(!result.isError, name + " " + result.content[0].text);
          return result.structuredContent;
        },
      };
    }
    const owner = await connect(accounts[0], "write");
    const viewer = await connect(accounts[1], "read");
    const { note } = await owner.call("create_note", { title: "Тест MCP", content: "Текст **заметки**" });
    assert.equal((await owner.call("list_notes", { search: "тест" })).items[0].id, note.id);
    assert.equal((await viewer.call("list_notes")).total, 0);
    assert((await viewer.client.callTool({ name: "get_note", arguments: { noteId: note.id } })).isError);
    const changed = await owner.call("update_note", { noteId: note.id, updatedAt: note.updatedAt, title: "Новое название" });
    assert.equal(changed.note.content, note.content);
    assert.equal((await owner.call("get_note", { noteId: note.id })).note.title, "Новое название");
    const added = await owner.call("append_note", { noteId: note.id, content: "Второй абзац" });
    assert.notEqual(added.note.updatedAt, changed.note.updatedAt);
    assert.equal((await owner.call("get_note", { noteId: note.id })).note.content, note.content + "\n\nВторой абзац");
    const stale = await owner.client.callTool({ name: "update_note", arguments: { noteId: note.id, updatedAt: changed.note.updatedAt, content: "устарело" } });
    assert(stale.isError);
    const { canvas } = await owner.call("create_canvas", { title: "Тест" });
    assert.equal((await owner.call("list_canvases")).items[0].id, canvas.id);
    await owner.call("update_canvas", { canvasId: canvas.id, revision: canvas.revision, title: "Новый холст" });
    assert.equal((await owner.call("get_canvas", { canvasId: canvas.id })).canvas.title, "Новый холст");
    assert.equal((await viewer.call("list_canvases")).total, 0);
    const daily = await owner.call("create_task", { title: "Утро", dueOn: "2026-12-01", recurrence: { frequency: "daily" } });
    const period = { from: "2026-12-11", to: "2026-12-12" };
    const agenda = await owner.call("list_agenda", period);
    assert.deepEqual(agenda.items.map(row => row.occurrenceDate), [period.from, period.to]);
    assert.equal(agenda.items[0].taskId, daily.task.id);
    await owner.call("update_task", { spaceId: "main", taskId: daily.task.id, patch: { occurrenceDate: period.from, completed: true } });
    assert.deepEqual((await owner.call("list_agenda", { ...period, completed: false })).items.map(row => row.dueOn), [period.to]);
    const { space } = await owner.call("create_planning_space", { kind: "todo", title: "Проверка" });
    const { columns } = await owner.call("list_tasks", { spaceId: space.id });
    const { task } = await owner.call("create_task", { spaceId: space.id, columnId: columns[0].id, title: "Проверить" });
    await owner.call("update_task", { spaceId: space.id, taskId: task.id, patch: { completed: true } });
    assert.equal((await owner.call("list_tasks", { spaceId: space.id, completed: true })).items[0].id, task.id);
    const fullAccess = await connect(accounts[0], "write", "all");
    const reader = await connect(accounts[1], "read", "all");
    const { entry } = await fullAccess.call("create_sleep", { date: "2026-12-11", bedtime: "23:00", wakeTime: "07:00", quality: 4 });
    await fullAccess.call("update_sleep", { id: entry.id, patch: { notes: "Обновлено" } });
    const { items } = await fullAccess.call("list_sleep_entries");
    assert.equal(items[0].notes, "Обновлено");
    assert.equal(items[0].quality, 4);
    assert.equal((await reader.call("list_sleep_entries")).total, 0);
    const requestId = randomUUID();
    const draftInput = { section: "sales", requestId, title: "Тестовый черновик" };
    const draft = await fullAccess.call("create_listing_draft", draftInput);
    assert.equal(draft.active, false);
    assert.equal((await fullAccess.call("create_listing_draft", draftInput)).replayed, true);
    assert.equal((await fullAccess.call("list_marketplace", { section: "sales" })).items[0].id, draft.id);
    assert.equal((await reader.call("list_marketplace", { section: "sales" })).total, 0);
    assert((await fullAccess.client.callTool({ name: "create_listing_draft", arguments: { ...draftInput, section: "items" } })).isError);
    const startOn = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);
    const { reminder } = await fullAccess.call("create_reminder", { timeZone: "Europe/Moscow", title: "Напоминание", startOn, remindAt: "12:00" });
    await fullAccess.call("update_reminder", { id: reminder.id, title: "Проверка", startOn, remindAt: "12:30", repeatsDaily: false });
    assert.equal((await fullAccess.call("list_notifications")).reminders[0].remindAt, "12:30");
    assert.equal((await reader.call("list_notifications")).reminders.length, 0);
    for (const [sphere, section] of [["identity", "mission"], ["career", "about"]]) {
      const save = revision => saveOwnerContent(query, sphere, accounts[0], section, '"Проверка"', revision);
      const first = await save(null);
      assert.equal(first.rowCount, 1);
      assert.equal((await save(null)).rowCount, 0);
      assert.equal((await save("2000-01-01T00:00:00.000Z")).rowCount, 0);
      assert.equal((await save(first.rows[0].updated_at.toISOString())).rowCount, 1);
      assert.equal((await save(first.rows[0].updated_at.toISOString())).rowCount, 0);
    }
    await readRollWallet(connection, accounts[0], { initialize: false });
    assert.equal((await query("SELECT 1 FROM roll_wallets WHERE user_id=$1", [accounts[0]])).rowCount, 0);
    assert.equal((await fetch(origin + "/api/mcp/tokens/" + owner.id, {
      method: "DELETE", headers: { "X-Test-Owner": accounts[0] },
    })).status, 200);
    assert.equal((await fetch(origin + "/mcp", { headers: owner.headers })).status, 401);
  } finally {
    await Promise.allSettled(clients.map(client => client.close()));
    server?.close();
    server?.closeAllConnections();
    try {
      if (connection) {
        await connection.query("ROLLBACK");
        const saved = await connection.query("SELECT 1 FROM users WHERE id=ANY($1::text[])", [accounts]);
        assert.equal(saved.rowCount, 0);
      }
    } finally {
      connection?.release();
      await db.pool.end();
    }
  }
});
