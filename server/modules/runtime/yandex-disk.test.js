import assert from "node:assert/strict";
import test from "node:test";
import { writeDiskNote } from "../planning/yandex-disk-notes-routes.js";
import { createYandexAuthorization } from "../identification/yandex-auth.js";
import { createYandexDiskClient, getYandexDiskConfig, NOTE_MAX_BYTES } from "./yandex-disk.js";

const transfer = (method, href = "https://downloader.disk.yandex.ru/fixture") =>
  Response.json({ href, method, templated: false });

test("Disk OAuth requires its own callback, least-privilege scope and account confirmation", () => {
  const env = {
    NODE_ENV: "production", YANDEX_DISK_OAUTH_CLIENT_ID: "disk-client",
    YANDEX_DISK_OAUTH_CLIENT_SECRET: "disk-secret", USER_CREDENTIALS_SECRET: "a".repeat(32),
    YANDEX_DISK_OAUTH_REDIRECT_URI: "https://example.com/api/private-notes/connection/callback",
  };
  const config = getYandexDiskConfig(env);
  const url = new URL(createYandexAuthorization(config).authorizationUrl);
  assert.equal(url.searchParams.get("scope"), "cloud_api:disk.app_folder");
  assert.equal(url.searchParams.get("optional_scope"), null);
  assert.equal(url.searchParams.get("force_confirm"), "yes");
  assert.equal(url.searchParams.get("code_challenge_method"), "S256");
  assert.equal(getYandexDiskConfig({ ...env, USER_CREDENTIALS_SECRET: "" }).enabled, false);
  assert.equal(getYandexDiskConfig({ ...env, YANDEX_DISK_OAUTH_REDIRECT_URI: "https://example.com/api/auth/yandex/callback" }).enabled, false);
});

test("one Yandex application can own sign-in and the Disk app-folder", () => {
  const config = getYandexDiskConfig({
    NODE_ENV: "production",
    PUBLIC_APP_URL: "https://wrong.example.com",
    YANDEX_OAUTH_CLIENT_ID: "rollapp-client",
    YANDEX_OAUTH_CLIENT_SECRET: "rollapp-secret",
    YANDEX_OAUTH_REDIRECT_URI: "https://example.com/api/auth/yandex/callback",
    YANDEX_DISK_AUTO_CONNECT: "true",
    USER_CREDENTIALS_SECRET: "a".repeat(32),
  });
  assert.equal(config.enabled, true);
  assert.equal(config.autoConnect, true);
  assert.equal(config.clientId, "rollapp-client");
  assert.equal(config.redirectUri, "https://example.com/api/private-notes/connection/callback");
  assert.equal(config.scope, "cloud_api:disk.app_folder");
});

test("a note is written create-only and acknowledged after an exact read-back without forwarding the token", async () => {
  const markdown = "\ufeff# Запись\n\nТекст с пробелом.  \n";
  const path = "app:/rollapp-notes-fixture/note.md";
  const responses = [
    transfer("PUT", "https://uploader.disk.yandex.net/fixture"),
    new Response(null, { status: 202 }),
    new Response(null, { status: 404 }),
    transfer("GET"),
    new Response(markdown),
  ];
  const calls = [];
  const disk = createYandexDiskClient({}, { fetchImpl: async (url, options) => {
    calls.push({ url, options });
    return responses.shift();
  } });
  await disk.write("access-token", path, markdown);
  assert.equal(calls.length, 5);
  assert.equal(calls[0].url.searchParams.get("path"), path);
  assert.equal(calls[0].url.searchParams.get("overwrite"), "false");
  assert.equal(calls[0].options.headers.Authorization, "OAuth access-token");
  assert.equal(calls[1].options.method, "PUT");
  assert.equal(calls[1].options.body.toString(), markdown);
  assert.equal(calls[1].options.headers.Authorization, undefined);
  assert.equal(calls[4].options.headers, undefined);
  assert.deepEqual(calls.map(({ options }) => options.redirect), ["error", "error", "error", "error", "manual"]);
});

test("downloads follow the Yandex storage hop without forwarding the token", async () => {
  for (const host of ["mds.storage.yandex.net", "example.com"]) {
    const requests = [];
    const responses = [
      transfer("GET"),
      new Response(null, { status: 302, headers: { location: `https://${host}/signed-path` } }),
      new Response("Заметки"),
    ];
    const disk = createYandexDiskClient({}, { fetchImpl: async (url, options) => {
      requests.push({ url, options });
      return responses.shift();
    } });
    const read = disk.read("token", "app:/note.md");
    if (host === "example.com") {
      await assert.rejects(read, { code: "DISK_UNAVAILABLE" });
      assert.equal(requests.length, 2);
    } else {
      assert.equal(await read, "Заметки");
      assert.equal(requests[2].url.hostname, host);
      assert.equal(requests[2].options.redirect, "error");
      assert.equal(requests[2].options.headers, undefined);
    }
  }
});

test("personal storage can idempotently ensure a private folder and page through validated items", async () => {
  const responses = [
    new Response(null, { status: 409 }),
    Response.json({ type: "dir" }),
    Response.json({ _embedded: {
      items: [{ name: "commit-a.json", path: "disk:/Apps/Rollapp/commit-a.json", type: "file" }],
      total: 1, limit: 100, offset: 0,
    } }),
  ];
  const calls = [];
  const disk = createYandexDiskClient({}, { fetchImpl: async (url, options) => {
    calls.push({ url, options });
    return responses.shift();
  } });
  await disk.ensureFolder("token", "app:/rollapp-personal-v1");
  assert.deepEqual(await disk.list("token", "app:/rollapp-personal-v1"), {
    items: [{ name: "commit-a.json", path: "disk:/Apps/Rollapp/commit-a.json", type: "file" }],
    total: 1, limit: 100, offset: 0,
  });
  assert.equal(calls[0].options.method, "PUT");
  assert.equal(calls[1].url.searchParams.get("fields"), "type");
  assert.equal(calls[2].url.searchParams.get("limit"), "100");
  assert.equal(calls[2].url.searchParams.get("offset"), "0");
  assert.equal(calls.every(({ options }) => options.headers.Authorization === "OAuth token"), true);
});

test("unverified writes, missing files, hostile transfer destinations and oversize downloads fail closed", async () => {
  const run = (responses) => createYandexDiskClient({}, { fetchImpl: async () => {
    assert(responses.length, "unexpected provider request");
    return responses.shift();
  } });
  const path = "app:/note.md";
  await assert.rejects(run([transfer("GET", "https://downloader.disk.yandex.ru.example.com/file")]).read("token", path),
    { code: "DISK_UNAVAILABLE" });
  await assert.rejects(run([transfer("GET"), new Response("x".repeat(NOTE_MAX_BYTES + 1))]).read("token", path),
    { code: "DISK_UNAVAILABLE" });
  await assert.rejects(run([new Response(null, { status: 404 })]).read("token", path),
    { code: "DISK_NOTES_MISSING" });
  await assert.rejects(run([transfer("PUT"), new Response(null, { status: 201 }), transfer("GET"), new Response("old")]).write("token", path, "new"),
    { code: "DISK_UNAVAILABLE" });
  await assert.rejects(run([new Response(null, { status: 507 })]).write("token", path, "new"),
    { code: "DISK_FULL" });
});

test("a stale revision cannot write, including after a committed save loses its response", async () => {
  const row = { folder_id: "fixture", revision: "prior" };
  let content = "Первоначальный текст";
  let writes = 0;
  const disk = {
    read: async () => content,
    write: async (_token, path, markdown) => {
      assert.match(path, /^app:\/rollapp-notes-fixture\/\d{17}-[a-f0-9-]{36}\.md$/);
      writes += 1;
      content = markdown;
    },
  };
  const initial = await writeDiskNote(disk, "token", row, { markdown: content });
  const saved = await writeDiskNote(disk, "token", row, {
    revision: initial.note.revision, markdown: "Обновлённый текст",
  });
  const next = { ...row, revision: saved.head };
  await assert.rejects(writeDiskNote(disk, "token", next, {
    revision: initial.note.revision, markdown: "Правка со второго устройства",
  }), { code: "DISK_NOTE_CONFLICT" });
  assert.deepEqual(await writeDiskNote(disk, "token", next, {
    revision: initial.note.revision, markdown: "Обновлённый текст",
  }), saved);
  assert.equal(writes, 1);
});
