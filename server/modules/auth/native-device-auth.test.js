import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import express from "express";
import { androidChallenge } from "./android-auth.js";
import { createRateLimit } from "../runtime/rate-limit.js";
import {
  createNativeDeviceCode,
  formatNativeDeviceCode,
  normalizeNativeDeviceCode,
  registerNativeDeviceAuthRoutes,
} from "./native-device-auth.js";

test("native device codes avoid ambiguous characters and format in groups", () => {
  const code = createNativeDeviceCode(() => Buffer.from(Array.from({ length: 12 }, (_, index) => index)));
  assert.equal(code.length, 12);
  assert.match(code, /^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{12}$/);
  assert.equal(formatNativeDeviceCode(code), `${code.slice(0, 4)}-${code.slice(4, 8)}-${code.slice(8)}`);
  assert.equal(normalizeNativeDeviceCode(` ${formatNativeDeviceCode(code).toLowerCase()} `), code);
});

test("disabled native device auth advertises no capability", async context => {
  const app = express();
  registerNativeDeviceAuthRoutes(app, { enabled: false });
  const server = app.listen(0, "127.0.0.1");
  context.after(() => new Promise(resolve => server.close(resolve)));
  await once(server, "listening");
  const origin = `http://127.0.0.1:${server.address().port}`;
  const response = await fetch(`${origin}/api/auth/native-device/config`);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.deepEqual(await response.json(), { enabled: false });
  assert.equal((await fetch(`${origin}/api/auth/native-device/start`, { method: "POST" })).status, 404);
});

test("iOS pairing waits for authenticated approval and exchanges only the bound verifier", async context => {
  const attempts = [];
  const query = async (sql, params) => {
    if (sql.includes("INSERT INTO yandex_oauth_attempts")) {
      attempts.push({ state_hash: params[0], code_verifier: params[1], next_path: params[2],
        purpose: params[3], user_id: null, expires_at: params[4] });
      return { rowCount: 1, rows: [] };
    }
    if (sql.includes("SELECT state_hash,purpose,expires_at")) {
      const row = attempts.find(item => item.next_path === params[0] && item.purpose === params[1] && !item.user_id);
      return { rowCount: row ? 1 : 0, rows: row ? [row] : [] };
    }
    if (sql.includes("UPDATE yandex_oauth_attempts SET user_id")) {
      const row = attempts.find(item => item.state_hash === params[1] && !item.user_id);
      if (row) row.user_id = params[0];
      return { rowCount: row ? 1 : 0, rows: [] };
    }
    if (sql.includes("SELECT user_id FROM yandex_oauth_attempts")) {
      const row = attempts.find(item => item.state_hash === params[0] && item.code_verifier === params[1] && item.purpose === params[2]);
      return { rowCount: row ? 1 : 0, rows: row ? [{ user_id: row.user_id }] : [] };
    }
    if (sql.includes("DELETE FROM yandex_oauth_attempts")) {
      const index = attempts.findIndex(item => item.state_hash === params[0]);
      if (index >= 0) attempts.splice(index, 1);
      return { rowCount: index >= 0 ? 1 : 0, rows: [] };
    }
    throw new Error(`Unexpected query: ${sql}`);
  };
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.cookies = {}; next(); });
  registerNativeDeviceAuthRoutes(app, {
    enabled: true,
    limit: createRateLimit({ windowMs: 15 * 60_000, max: 20 }),
    asyncRoute: handler => (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next),
    requireAuth: (req, _res, next) => { req.user = { id: "user-1" }; next(); },
    query,
    transaction: action => action({ query }),
    createSessionRecord: async (_client, userId) => ({ token: `session-for-${userId}`, expiresAt: new Date(Date.now() + 60_000) }),
    setSession: async (_req, res, session) => res.cookie("rw_session", session.token, { httpOnly: true }),
  });
  const server = app.listen(0, "127.0.0.1");
  context.after(() => new Promise(resolve => server.close(resolve)));
  await once(server, "listening");
  const origin = `http://127.0.0.1:${server.address().port}`;
  const verifier = "v".repeat(43);

  const start = await fetch(`${origin}/api/auth/native-device/start`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ challenge: androidChallenge(verifier), platform: "ios" }),
  });
  assert.equal(start.status, 201);
  const pairing = await start.json();
  assert.match(pairing.attempt, /^[A-Za-z0-9_-]{43}$/);
  assert.match(pairing.code, /^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{4}(?:-[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{4}){2}$/);

  const poll = () => fetch(`${origin}/api/auth/native-device/exchange`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ attempt: pairing.attempt, verifier, platform: "ios" }),
  });
  for (let index = 0; index < 21; index += 1) {
    const pending = await poll();
    assert.equal(pending.status, 202);
    assert.deepEqual(await pending.json(), { approved: false });
  }

  const wrongVerifier = await fetch(`${origin}/api/auth/native-device/exchange`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ attempt: pairing.attempt, verifier: "x".repeat(43), platform: "ios" }),
  });
  assert.equal(wrongVerifier.status, 401);

  const approval = await fetch(`${origin}/api/auth/native-device/approve`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code: pairing.code.toLowerCase() }),
  });
  assert.equal(approval.status, 200);
  assert.equal((await approval.json()).ok, true);

  const exchange = await poll();
  assert.equal(exchange.status, 200);
  assert.match(exchange.headers.get("set-cookie"), /^rw_session=session-for-user-1;/);
  assert.deepEqual(await exchange.json(), { approved: true });
  assert.equal(attempts.length, 0);
  const replay = await poll();
  assert.equal(replay.status, 401);
  assert.equal(replay.headers.get("set-cookie"), null);
});
