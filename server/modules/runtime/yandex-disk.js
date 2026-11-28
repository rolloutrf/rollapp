import { setTimeout as delay } from "node:timers/promises";
import { getYandexAuthConfig } from "../identification/yandex-auth.js";
import { userCredentialsConfigured } from "../auth/user-credentials.js";

const SCOPE = "cloud_api:disk.app_folder";
const DISK_API = "https://cloud-api.yandex.net/v1/disk";
export const NOTE_MAX_BYTES = 180_000;

export class DiskNotesError extends Error {
  constructor(code, message, status) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

export const reconnectError = () => new DiskNotesError(
  "DISK_RECONNECT", "Подключите Яндекс Диск снова, чтобы открыть и сохранить заметки.", 409,
);
export const diskUnavailable = () => new DiskNotesError(
  "DISK_UNAVAILABLE", "Яндекс Диск сейчас недоступен. Попробуйте ещё раз.", 503,
);
const diskFull = () => new DiskNotesError("DISK_FULL", "На Яндекс Диске закончилось место.", 507);
export const missingNotes = () => new DiskNotesError(
  "DISK_NOTES_MISSING", "Файл заметок не найден. Восстановите его на Яндекс Диске и попробуйте снова.", 409,
);

export function getYandexDiskConfig(env = process.env) {
  const unified = env.YANDEX_DISK_AUTO_CONNECT === "true";
  let redirectUri = String(env.YANDEX_DISK_OAUTH_REDIRECT_URI || "").trim();
  if (!redirectUri && unified) {
    const authRedirect = getYandexAuthConfig(env).redirectUri;
    const fallbackOrigin = String(env.PUBLIC_APP_URL || String(env.APP_ORIGIN || "").split(",")[0] || "").trim();
    try {
      const origin = authRedirect ? new URL(authRedirect).origin : new URL(fallbackOrigin).origin;
      redirectUri = new URL("/api/private-notes/connection/callback", `${origin}/`).toString();
    }
    catch { redirectUri = ""; }
  }
  const config = getYandexAuthConfig({
    NODE_ENV: env.NODE_ENV,
    YANDEX_OAUTH_CLIENT_ID: unified ? env.YANDEX_OAUTH_CLIENT_ID : env.YANDEX_DISK_OAUTH_CLIENT_ID,
    YANDEX_OAUTH_CLIENT_SECRET: unified ? env.YANDEX_OAUTH_CLIENT_SECRET : env.YANDEX_DISK_OAUTH_CLIENT_SECRET,
    YANDEX_OAUTH_REDIRECT_URI: redirectUri,
    YANDEX_OAUTH_TEST_AUTHORIZE_URL: env.YANDEX_OAUTH_TEST_AUTHORIZE_URL,
    YANDEX_OAUTH_TEST_TOKEN_URL: env.YANDEX_OAUTH_TEST_TOKEN_URL,
    YANDEX_OAUTH_TEST_USER_INFO_URL: env.YANDEX_OAUTH_TEST_USER_INFO_URL,
  });
  const redirect = config.redirectUri ? new URL(config.redirectUri) : null;
  return {
    ...config,
    autoConnect: unified,
    enabled: config.enabled && userCredentialsConfigured(env) &&
      redirect?.pathname === "/api/private-notes/connection/callback" && !redirect.search,
    scope: SCOPE,
    optionalScope: "",
    forceConfirm: true,
  };
}

async function boundedText(response, limit) {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const parts = [];
  let bytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > limit) throw diskUnavailable();
      parts.push(value);
    }
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(Buffer.concat(parts));
  } catch {
    void reader.cancel().catch(() => {});
    throw diskUnavailable();
  } finally {
    reader.releaseLock();
  }
}

async function boundedJson(response, limit = 32_768) {
  try { return JSON.parse(await boundedText(response, limit)); }
  catch { throw diskUnavailable(); }
}

export function createYandexDiskClient(config, { fetchImpl = fetch } = {}) {
  // Bound the whole provider interaction, including response bodies and retries.
  const signal = AbortSignal.timeout(15_000);
  async function request(url, options) {
    try { return await fetchImpl(url, { redirect: "error", ...options, signal }); }
    catch { throw diskUnavailable(); }
  }

  async function tokens(form, previousRefreshToken) {
    const response = await request(config.tokenUrl, {
      method: "POST",
      headers: {
        Authorization: `Basic ${Buffer.from(`${config.clientId}:${config.clientSecret}`).toString("base64")}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams(form),
    });
    if (response.status >= 500 || response.status === 429) throw diskUnavailable();
    const data = await boundedJson(response);
    if (!response.ok) {
      if (["invalid_grant", "invalid_token"].includes(data.error)) throw reconnectError();
      throw diskUnavailable();
    }
    const refreshToken = data.refresh_token || previousRefreshToken;
    const isToken = (value) => typeof value === "string" && /^[\x21-\x7e]{1,8192}$/.test(value);
    if (!isToken(data.access_token) || !isToken(refreshToken)
      || !Number.isSafeInteger(data.expires_in) || data.expires_in <= 0) throw diskUnavailable();
    return { accessToken: data.access_token, refreshToken, expiresAt: Date.now() + data.expires_in * 1000 };
  }

  async function resource(token, path, { suffix = "", method = "GET", ...params } = {}) {
    const url = new URL(`${DISK_API}/resources${suffix}`);
    url.search = new URLSearchParams({ path, ...params });
    const response = await request(url, { method, headers: { Authorization: `OAuth ${token}` } });
    if (response.status === 401 || response.status === 403) throw reconnectError();
    if (response.status === 507) throw diskFull();
    return response;
  }

  async function transferLink(response, method) {
    const link = await boundedJson(response);
    let url;
    try { url = new URL(link.href); } catch { throw diskUnavailable(); }
    if (link.method !== method || link.templated !== false || url.protocol !== "https:" ||
      url.port || url.username || url.password ||
      !/^(?:[a-z0-9-]+\.)*disk\.yandex\.(?:net|ru)$/.test(url.hostname)) throw diskUnavailable();
    return url;
  }

  async function read(token, path, { maxBytes = NOTE_MAX_BYTES, missing = missingNotes } = {}) {
    const link = await resource(token, path, { suffix: "/download" });
    if (link.status === 404) throw missing();
    if (!link.ok) throw diskUnavailable();
    let file = await request(await transferLink(link, "GET"), { method: "GET", redirect: "manual" });
    if ([301, 302, 303, 307, 308].includes(file.status)) {
      const location = file.headers.get("location");
      await file.body?.cancel();
      let destination;
      try { destination = new URL(location); } catch { throw diskUnavailable(); }
      // Download links can redirect to Yandex's storage backend. Neither hop carries OAuth.
      if (destination.origin !== "https://mds.storage.yandex.net" ||
        destination.username || destination.password) throw diskUnavailable();
      file = await request(destination, { method: "GET" });
    }
    if (!file.ok) throw diskUnavailable();
    return boundedText(file, maxBytes);
  }

  async function checkFolder(token, path) {
    const response = await resource(token, path, { fields: "type" });
    if (response.status === 404 || (response.ok && (await boundedJson(response)).type !== "dir")) {
      throw new DiskNotesError("DISK_WRONG_ACCOUNT",
        "Папка заметок не найдена. Выберите исходный аккаунт Яндекса или восстановите папку на Диске.", 409);
    }
    if (!response.ok) throw diskUnavailable();
  }

  return {
    exchange: (code, verifier) => tokens({ grant_type: "authorization_code", code, code_verifier: verifier }),
    refresh: (refreshToken) => tokens({ grant_type: "refresh_token", refresh_token: refreshToken }, refreshToken),
    async createFolder(token, path) {
      const response = await resource(token, path, { method: "PUT" });
      if (response.status !== 201) throw diskUnavailable();
    },
    async ensureFolder(token, path) {
      const response = await resource(token, path, { method: "PUT" });
      await response.body?.cancel().catch(() => {});
      if (![201, 409].includes(response.status)) throw diskUnavailable();
      if (response.status === 409) await checkFolder(token, path);
    },
    checkFolder,
    async list(token, path, { limit = 100, offset = 0 } = {}) {
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1000 ||
        !Number.isSafeInteger(offset) || offset < 0) throw diskUnavailable();
      const response = await resource(token, path, {
        fields: "_embedded.items.name,_embedded.items.path,_embedded.items.type,_embedded.total,_embedded.limit,_embedded.offset",
        limit: String(limit),
        offset: String(offset),
      });
      if (response.status === 404) throw missingNotes();
      if (!response.ok) throw diskUnavailable();
      const payload = await boundedJson(response, 256 * 1024);
      const embedded = payload?._embedded;
      if (!embedded || !Array.isArray(embedded.items) || !Number.isSafeInteger(embedded.total) ||
        !Number.isSafeInteger(embedded.limit) || !Number.isSafeInteger(embedded.offset)) throw diskUnavailable();
      const items = embedded.items.map((item) => {
        if (!item || typeof item.name !== "string" || typeof item.path !== "string" ||
          !["file", "dir"].includes(item.type)) throw diskUnavailable();
        return { name: item.name, path: item.path, type: item.type };
      });
      return { items, total: embedded.total, limit: embedded.limit, offset: embedded.offset };
    },
    read,
    async write(token, path, text, { contentType = "text/markdown; charset=utf-8", maxBytes = NOTE_MAX_BYTES } = {}) {
      const link = await resource(token, path, { suffix: "/upload", overwrite: "false" });
      if (!link.ok) throw diskUnavailable();
      const file = await request(await transferLink(link, "PUT"), {
        method: "PUT",
        headers: { "Content-Type": contentType },
        body: Buffer.from(text),
      });
      if (file.status === 507) throw diskFull();
      if (![201, 202].includes(file.status)) throw diskUnavailable();
      // A 202 and some just-written resources are not readable immediately.
      // Publish the revision only when the bytes can be read back from Disk.
      for (const wait of [0, 200, 500, 1000]) {
        try {
          if (wait) await delay(wait, undefined, { signal });
          if (await read(token, path, { maxBytes }) !== text) throw diskUnavailable();
          return;
        } catch (error) {
          if (error.code !== "DISK_NOTES_MISSING") throw diskUnavailable();
        }
      }
      throw diskUnavailable();
    },
  };
}
