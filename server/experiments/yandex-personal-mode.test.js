import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";
import cookieParser from "cookie-parser";
import express from "express";
import {
  createPersonalModeSessionCodec,
  getYandexPersonalModeConfig,
  registerYandexPersonalModeRoutes,
} from "./yandex-personal-mode.js";
import { PERSONAL_STORE_FOLDER } from "./yandex-personal-store.js";

const secret = "personal-mode-test-secret".repeat(3);

function environment(origin) {
  return {
    NODE_ENV: "test",
    ROLLAPP_PERSONAL_MODE_EXPERIMENT: "true",
    ROLLAPP_PERSONAL_MODE_ORIGIN: origin,
    YANDEX_OAUTH_CLIENT_ID: "rollapp-client",
    YANDEX_OAUTH_CLIENT_SECRET: "rollapp-secret",
    ROLLAPP_PERSONAL_MODE_YANDEX_REDIRECT_URI: `${origin}/auth/yandex/callback`,
    ROLLAPP_PERSONAL_MODE_TEST_AUTHORIZE_URL: `${origin}/provider/authorize`,
    ROLLAPP_PERSONAL_MODE_TEST_TOKEN_URL: `${origin}/provider/token`,
    ROLLAPP_PERSONAL_MODE_TEST_USER_INFO_URL: `${origin}/provider/info`,
    USER_CREDENTIALS_SECRET: secret,
  };
}

function fakeDisk() {
  const files = new Map();
  return {
    files,
    async exchange(code, verifier) {
      assert.equal(code, "oauth-code");
      assert.match(verifier, /^[A-Za-z0-9_-]{43,128}$/);
      return { accessToken: "access-token", refreshToken: "refresh-token", expiresAt: Date.now() + 3_600_000 };
    },
    async refresh() { throw new Error("unexpected refresh"); },
    async ensureFolder(_token, path) { assert.equal(path, PERSONAL_STORE_FOLDER); },
    async list(_token, path, { limit, offset }) {
      const paths = [...files.keys()].filter((key) => key.startsWith(`${path}/`)).sort();
      return {
        items: paths.slice(offset, offset + limit).map((itemPath) => ({
          name: itemPath.slice(path.length + 1), path: itemPath, type: "file",
        })),
        total: paths.length, limit, offset,
      };
    },
    async read(_token, path) { return files.get(path); },
    async write(_token, path, text) { assert.equal(files.has(path), false); files.set(path, text); },
  };
}

function cookie(response, name) {
  const value = response.headers.getSetCookie().find((entry) => entry.startsWith(`${name}=`));
  assert(value, `missing ${name} cookie`);
  return value.split(";", 1)[0];
}

test("personal-mode config is explicit and binds the callback to its standalone origin", () => {
  const origin = "http://127.0.0.1:8090";
  const env = environment(origin);
  assert.equal(getYandexPersonalModeConfig(env).enabled, true);
  assert.equal(getYandexPersonalModeConfig(env).clientId, "rollapp-client");
  assert.equal(getYandexPersonalModeConfig({ ...env, ROLLAPP_PERSONAL_MODE_EXPERIMENT: "false" }).enabled, false);
  assert.equal(getYandexPersonalModeConfig({ ...env, USER_CREDENTIALS_SECRET: "short" }).enabled, false);
  assert.equal(getYandexPersonalModeConfig({
    ...env,
    ROLLAPP_PERSONAL_MODE_YANDEX_REDIRECT_URI: "http://127.0.0.1:8091/auth/yandex/callback",
  }).enabled, false);
});

test("OAuth attempt and account session are encrypted, expiring and tamper-evident", () => {
  let current = 1_800_000_000_000;
  const codec = createPersonalModeSessionCodec(environment("http://127.0.0.1:8090"), () => current);
  const attempt = {
    version: 1,
    state: "s".repeat(43),
    verifier: "v".repeat(64),
    expiresAt: current + 1_000,
  };
  const sealed = codec.sealAttempt(attempt);
  assert(!sealed.includes(attempt.state));
  assert.deepEqual(codec.readAttempt(sealed), attempt);
  assert.throws(() => codec.readAttempt(`${sealed.slice(0, -1)}x`), { code: "PERSONAL_SESSION_INVALID" });
  current += 2_000;
  assert.throws(() => codec.readAttempt(sealed), { code: "PERSONAL_OAUTH_EXPIRED" });
});

test("standalone OAuth creates a Disk document and serves mutations without database state", async (t) => {
  const app = express();
  app.use(express.json({ limit: "192kb" }));
  app.use(cookieParser());
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const address = server.address();
  const origin = `http://127.0.0.1:${address.port}`;
  const disk = fakeDisk();
  registerYandexPersonalModeRoutes(app, {
    environment: environment(origin),
    diskFactory: () => disk,
    fetchProfile: async (_config, token) => {
      assert.equal(token, "access-token");
      return { id: "9000001", email: "disk-owner@example.com", name: "Владелец", avatarUrl: "" };
    },
  });

  const start = await fetch(`${origin}/auth/yandex/start`, { redirect: "manual" });
  assert.equal(start.status, 302);
  const authorization = new URL(start.headers.get("location"));
  assert.equal(authorization.searchParams.get("scope"), "login:info login:email cloud_api:disk.app_folder");
  assert.equal(authorization.searchParams.get("code_challenge_method"), "S256");
  const oauthCookie = cookie(start, "rw_personal_oauth");
  const callback = await fetch(`${origin}/auth/yandex/callback?${new URLSearchParams({
    code: "oauth-code",
    state: authorization.searchParams.get("state"),
  })}`, { headers: { Cookie: oauthCookie }, redirect: "manual" });
  assert.equal(callback.status, 303);
  const sessionCookie = cookie(callback, "rw_personal_session");
  assert.equal(disk.files.size, 1);

  const session = await fetch(`${origin}/api/experiment/personal/session`, { headers: { Cookie: sessionCookie } });
  assert.equal(session.status, 200);
  assert.deepEqual(await session.json(), {
    connected: true,
    user: { id: "9000001", email: "disk-owner@example.com", name: "Владелец", avatarUrl: "" },
    database: false,
  });
  const loadedResponse = await fetch(`${origin}/api/experiment/personal`, { headers: { Cookie: sessionCookie } });
  const loaded = await loadedResponse.json();
  assert.equal(loaded.document.profile.name, "Владелец");

  const update = {
    expectedHead: loaded.head,
    document: { ...loaded.document, notes: { markdown: "Только на Диске" } },
  };
  const rejected = await fetch(`${origin}/api/experiment/personal`, {
    method: "PUT", headers: { Cookie: sessionCookie, "Content-Type": "application/json" }, body: JSON.stringify(update),
  });
  assert.equal(rejected.status, 403);
  const saved = await fetch(`${origin}/api/experiment/personal`, {
    method: "PUT",
    headers: { Cookie: sessionCookie, Origin: origin, "Content-Type": "application/json" },
    body: JSON.stringify(update),
  });
  assert.equal(saved.status, 200);
  assert.equal((await saved.json()).document.notes.markdown, "Только на Диске");
  assert.equal(disk.files.size, 2);

  const [cookieName, cookieValue] = sessionCookie.split("=");
  const tamperAt = Math.floor(cookieValue.length / 2);
  const replacement = cookieValue[tamperAt] === "x" ? "y" : "x";
  const tamperedCookie = `${cookieName}=${cookieValue.slice(0, tamperAt)}${replacement}${cookieValue.slice(tamperAt + 1)}`;
  const tampered = await fetch(`${origin}/api/experiment/personal/session`, { headers: { Cookie: tamperedCookie } });
  assert.equal(tampered.status, 401);
});
