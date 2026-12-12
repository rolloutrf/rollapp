import { createHash, createHmac, hkdfSync, timingSafeEqual } from "node:crypto";
import express from "express";
import { z } from "zod";
import { createRateLimit } from "../runtime/rate-limit.js";
import { createSessionToken, hashToken } from "./security.js";
import { PLATFORM_HOST } from "../../../shared/modules/shell/applications.js";

const scope = "rollapp";
const accessLifetime = 3600;
const grantLifetime = 30 * 24 * 3600;
const record = /^mcpo:([a-f0-9]{64}):(read|write):(workspace|all):([\w-]{1,350}):[a-f0-9]{64}$/;
const accessPattern = /^rmca\.([a-f0-9]{64})\.(read|write)\.(workspace|all)\.([\w-]{1,350})\.(\d{10})\.([\w-]{43})\.[\w-]{43}$/;
const refreshPattern = /^rmcr\.([01])\.([a-f0-9]{64}):(read|write):(workspace|all):([\w-]{1,350}):([a-f0-9]{64})\.([\w-]{43})$/;
const codePattern = /^rmcc\.([a-f0-9]{64})\.(read|write)\.(workspace|all)\.([\w-]{1,350})\.(0|1)\.([\w-]{43})$/;
const authMethods = ["none", "client_secret_post", "client_secret_basic"];
const grants = ["authorization_code", "refresh_token"];
const encoded = text => Buffer.from(text).toString("base64url");
const decoded = text => Buffer.from(text, "base64url").toString();
const digest = text => createHash("sha256").update(text).digest("base64url");
const same = (left, right) => typeof left === "string" && Buffer.byteLength(left) === Buffer.byteLength(right)
  && timingSafeEqual(Buffer.from(left), Buffer.from(right));
const protocolError = (res, error = "invalid_request") => res.status(400).json({ error });

export function oauthConnection(hash) {
  const match = record.exec(hash);
  return match && { id: match[1], scope: match[2], access: match[3], clientHost: decoded(match[4]) };
}

// The complete access token, including its expiry and rights, is committed to
// by this hash. The transport must look it up before every request and REST hop.
export function readOAuthAccess(token, checkExpiry = true) {
  const match = accessPattern.exec(token);
  if (!match || (checkExpiry && Number(match[5]) * 1000 <= Date.now())) return null;
  const [, id, scope, access, host] = match;
  const hash = "mcpo:" + [id, scope, access, host, hashToken(token)].join(":");
  return { token, scope, access, clientHash: match[6], hashes: [hash] };
}

function validCallback(uri) {
  if (!uri || uri.length > 768 || /[\s\\#\x00-\x1f\x7f]/.test(uri)) return false;
  const url = URL.parse(uri);
  if (!url || !url.host || url.username || url.password || !/^https?:\/\//.test(uri)) return false;
  const local = ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
  if (url.protocol !== "https:" && !local) return false;
  return !["code", "iss", "state", "error", "error_description"].some(key => url.searchParams.has(key));
}

const registration = z.object({
  redirect_uris: z.array(z.string().refine(validCallback)).min(1).max(8),
  token_endpoint_auth_method: z.enum(authMethods).default("none"),
  grant_types: z.array(z.enum(grants)).refine(values => values.includes("authorization_code")).default(grants),
  response_types: z.array(z.literal("code")).length(1).default(["code"]),
  client_name: z.string().max(128).optional(),
});

const authorization = z.object({
  client_id: z.string().max(600), response_type: z.literal("code"),
  redirect_uri: z.string().refine(validCallback), resource: z.string().optional(),
  state: z.string().min(1).max(1024).optional(), code_challenge_method: z.literal("S256"),
  code_challenge: z.string().regex(/^[\w-]{43}$/), scope: z.string().max(128).default(scope),
});

function parseAuthorization(search, resource, identify) {
  if (typeof search !== "string" || search.length > 1950) return null;
  const params = new URLSearchParams(search);
  const fields = Object.fromEntries(params);
  if (params.size !== Object.keys(fields).length) return null;
  const { data } = authorization.safeParse(fields);
  if (!data || (data.resource ?? resource) !== resource) return null;
  const rights = data.scope.trim().split(/ +/);
  if (!rights.includes(scope) || rights.some(s => s !== scope && s !== "offline_access")) return null;
  const client = identify(data.client_id);
  if (!client || (!client.renewable && rights.includes("offline_access")) || !client.callbacks.includes(digest(data.redirect_uri))) return null;
  return { ...data, host: new URL(data.redirect_uri).host, offline: rights.includes("offline_access") };
}

function credentials(req, identify, sign) {
  let { client_id: id, client_secret: secret } = req.body ?? {};
  let method = secret === undefined ? "none" : "client_secret_post";
  const header = req.get("authorization");
  if (header !== undefined) {
    if (secret !== undefined || !/^Basic [A-Za-z0-9+/]+=*$/i.test(header)) return null;
    const pair = Buffer.from(header.slice(6), "base64").toString().split(":");
    if (pair.length !== 2 || (id && pair[0] !== id)) return null;
    [id, secret] = pair;
    method = "client_secret_basic";
  }
  const client = identify(id);
  if (!client || client.method !== method) return null;
  if (method !== "none" && !same(secret, sign("secret", id))) return null;
  return client;
}

// Dynamic clients have no owner at registration time. A signed ID commits to
// their exact callback set and authentication method across deploys. We never
// fetch client URLs or trust self-reported product names on the consent page.
export function createPersonalOAuth({ publicHost = PLATFORM_HOST, secret = process.env.USER_CREDENTIALS_SECRET, query }) {
  const origin = new URL("https://" + publicHost).origin;
  const resource = origin + "/mcp";
  const issuer = origin + "/oauth/mcp";
  const metadataPath = "/.well-known/oauth-protected-resource/mcp";
  const challenge = 'Bearer resource_metadata="' + origin + metadataPath + '", scope="' + scope + '"';
  const key = secret?.length >= 32 ? hkdfSync("sha256", secret, issuer, "rollapp-personal-mcp-oauth-v1", 32) : null;
  const sign = (...fields) => createHmac("sha256", key).update(JSON.stringify(fields)).digest("base64url");
  const codeKey = (code, proof, input) => "mcpc:" + hashToken(JSON.stringify([code, proof, input.client_id, input.redirect_uri, resource]));
  const identify = id => {
    if (typeof id !== "string" || id.length > 600) return null;
    const [prefix, method, renew, nonce, ...parts] = id.split(".");
    const mac = parts.pop();
    if (prefix !== "rlc" || !authMethods.includes(method) || !parts.length
      || !same(mac, sign("client", method, renew, nonce, parts))) return null;
    return { id, method, callbacks: parts, renewable: renew === "1" };
  };

  // One row per connection. Refresh presents the signed fingerprint of the
  // current random access token. Replacing that fingerprint invalidates both.
  function pair(id, permission, access, host, client, expiresAt, offline) {
    const until = Math.min(Math.floor(new Date(expiresAt).getTime() / 1000), Math.floor(Date.now() / 1000) + accessLifetime);
    const token = ["rmca", id, permission, access, host, until, digest(client.id), createSessionToken()].join(".");
    const hash = readOAuthAccess(token, false).hashes[0];
    const marker = offline ? "1" : "0";
    const refresh = ["rmcr", marker, hash.slice("mcpo:".length), sign("refresh", client.id, marker, hash)].join(".");
    return { hash, response: {
      access_token: token, token_type: "Bearer", expires_in: until - Math.floor(Date.now() / 1000),
      ...(client.renewable ? { refresh_token: refresh } : {}), scope: offline ? scope + " offline_access" : scope,
    } };
  }

  function refreshRecord(token, clientId) {
    const match = typeof token === "string" && refreshPattern.exec(token);
    if (!match) return null;
    const [, marker, id, permission, access, host, fingerprint, mac] = match;
    const hash = ["mcpo", id, permission, access, host, fingerprint].join(":");
    return same(mac, sign("refresh", clientId, marker, hash)) ? { id, permission, access, host, hash, offline: marker === "1" } : null;
  }

  function register(app, { asyncRoute, requireAuth, transaction }) {
    const resourcePaths = [metadataPath, "/.well-known/oauth-protected-resource"];
    const issuerPaths = ["/.well-known/oauth-authorization-server/oauth/mcp", "/oauth/mcp/.well-known/oauth-authorization-server"];
    const endpoints = [...resourcePaths, ...issuerPaths, "/oauth/mcp/register", "/oauth/mcp/token", "/oauth/mcp/revoke"];
    const limit = createRateLimit({ windowMs: 60_000, max: 120 });
    const issueLimit = createRateLimit({ windowMs: 60_000, max: 12, key: req => req.user.id });
    app.all(endpoints, (req, res, next) => {
      res.set({ "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "Content-Type, Authorization, MCP-Protocol-Version",
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS", "Cache-Control": "no-store", Pragma: "no-cache" });
      if (req.method === "OPTIONS") return res.sendStatus(204);
      if (!key) return res.status(503).json({ error: "temporarily_unavailable" });
      return next();
    });
    app.get(resourcePaths, (_req, res) => res.json({
      resource, resource_name: "Rollapp", authorization_servers: [issuer],
      scopes_supported: [scope], bearer_methods_supported: ["header"],
    }));
    app.get(issuerPaths, (_req, res) => res.json({
      issuer, authorization_endpoint: issuer + "/authorize", registration_endpoint: issuer + "/register",
      token_endpoint: issuer + "/token", revocation_endpoint: issuer + "/revoke",
      authorization_response_iss_parameter_supported: true, code_challenge_methods_supported: ["S256"],
      scopes_supported: [scope, "offline_access"], grant_types_supported: grants,
      response_types_supported: ["code"], token_endpoint_auth_methods_supported: authMethods,
      revocation_endpoint_auth_methods_supported: authMethods,
    }));
    app.post("/oauth/mcp/register", limit, (req, res) => {
      const { data } = registration.safeParse(req.body);
      if (!req.is("application/json") || !data) return protocolError(res, "invalid_client_metadata");
      const method = data.token_endpoint_auth_method;
      const callbacks = data.redirect_uris.map(digest);
      const nonce = createSessionToken();
      const renew = data.grant_types.includes("refresh_token") ? "1" : "0";
      const id = ["rlc", method, renew, nonce, ...callbacks, sign("client", method, renew, nonce, callbacks)].join(".");
      return res.status(201).json({ ...data, client_id: id, client_id_issued_at: Math.floor(Date.now() / 1000),
        ...(method === "none" ? {} : { client_secret: sign("secret", id), client_secret_expires_at: 0 }) });
    });

    app.get("/oauth/mcp/authorize", (_req, res, next) => {
      res.set({ "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "X-Frame-Options": "DENY" });
      res.append("Content-Security-Policy", "frame-ancestors 'none'");
      next();
    });

    app.post(["/api/mcp/oauth/preview", "/api/mcp/oauth/authorize"], requireAuth, issueLimit, asyncRoute(async (req, res) => {
      res.set("Cache-Control", "no-store");
      if (!key) return res.status(503).json({ error: "Подключение временно недоступно." });
      const input = req.is("application/json") && parseAuthorization(req.body?.search, resource, identify);
      if (!input) return res.status(400).json({ error: "Проверьте ссылку и начните подключение заново в клиенте." });
      if (req.path.replace(/\/$/, "") === "/api/mcp/oauth/preview") return res.json({ clientHost: input.host });
      const { allow, accountId, write, all } = req.body;
      if (accountId !== req.user.id || ![allow, write, all].every(value => typeof value === "boolean")) {
        return res.status(400).json({ error: "Проверьте аккаунт и разрешения." });
      }
      const redirect = new URL(input.redirect_uri);
      if (input.state) redirect.searchParams.set("state", input.state);
      redirect.searchParams.set("iss", issuer);
      if (allow) {
        const code = ["rmcc", hashToken(createSessionToken()), write ? "write" : "read", all ? "all" : "workspace",
          encoded(input.host), input.offline ? 1 : 0, createSessionToken()].join(".");
        await query("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES($1,$2,CURRENT_TIMESTAMP + INTERVAL '2 minutes')",
          [codeKey(code, input.code_challenge, input), req.user.id]);
        redirect.searchParams.set("code", code);
      } else {
        redirect.searchParams.set("error", "access_denied");
      }
      return res.json({ redirect: redirect.href });
    }));

    const form = express.urlencoded({ extended: false, limit: "12kb", parameterLimit: 20 });
    app.post("/oauth/mcp/token", limit, form, asyncRoute(async (req, res) => {
      if (!req.is("application/x-www-form-urlencoded")) return protocolError(res);
      const client = credentials(req, identify, sign);
      if (!client) return protocolError(res, "invalid_client");
      const input = req.body;
      if ((input.resource ?? resource) !== resource) return protocolError(res, "invalid_target");
      if (input.scope !== undefined && (typeof input.scope !== "string"
        || !input.scope.split(" ").every(name => [scope, "offline_access"].includes(name)))) return protocolError(res, "invalid_scope");
      if (input.grant_type === "authorization_code") {
        const match = typeof input.code === "string" && codePattern.exec(input.code);
        if (!match || typeof input.redirect_uri !== "string" || !client.callbacks.includes(digest(input.redirect_uri))
          || typeof input.code_verifier !== "string" || !/^[\w.~-]{43,128}$/.test(input.code_verifier)) return protocolError(res, "invalid_grant");
        const [, id, permission, access, host, offline] = match;
        const tokens = await transaction(async db => {
          const { rows: [grant] } = await db.query(
            "DELETE FROM sessions WHERE token_hash=$1 AND expires_at>CURRENT_TIMESTAMP RETURNING user_id",
            [codeKey(input.code, digest(input.code_verifier), { ...input, client_id: client.id })]);
          if (!grant) return null;
          const expiresAt = new Date(Date.now() + (client.renewable ? grantLifetime : accessLifetime) * 1000);
          const issued = pair(id, permission, access, host, client, expiresAt, offline === "1");
          await db.query("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES($1,$2,$3)", [issued.hash, grant.user_id, expiresAt]);
          return issued.response;
        });
        return tokens ? res.json(tokens) : protocolError(res, "invalid_grant");
      }
      if (input.grant_type !== "refresh_token") return protocolError(res, "unsupported_grant_type");
      const prior = refreshRecord(input.refresh_token, client.id);
      if (!prior) return protocolError(res, "invalid_grant");
      if (!prior.offline && input.scope?.split(" ").includes("offline_access")) return protocolError(res, "invalid_scope");
      const tokens = await transaction(async db => {
        const { rows: [grant] } = await db.query(
          "SELECT expires_at FROM sessions WHERE token_hash=$1 AND expires_at>CURRENT_TIMESTAMP FOR UPDATE", [prior.hash]);
        if (!grant) {
          // A valid but spent refresh token means that this family was replayed.
          await db.query("DELETE FROM sessions WHERE token_hash LIKE $1", ["mcpo:" + prior.id + ":%"]);
          return null;
        }
        const issued = pair(prior.id, prior.permission, prior.access, prior.host, client, grant.expires_at, prior.offline);
        if (issued.response.expires_in <= 0) return null;
        await db.query("UPDATE sessions SET token_hash=$1 WHERE token_hash=$2", [issued.hash, prior.hash]);
        return issued.response;
      });
      return tokens ? res.json(tokens) : protocolError(res, "invalid_grant");
    }));
    app.post("/oauth/mcp/revoke", limit, form, asyncRoute(async (req, res) => {
      if (!req.is("application/x-www-form-urlencoded")) return protocolError(res);
      const client = credentials(req, identify, sign);
      if (!client) return protocolError(res, "invalid_client");
      const token = req.body.token;
      if (typeof token !== "string" || !token) return protocolError(res);
      const access = readOAuthAccess(token, false);
      const hash = access?.clientHash === digest(client.id) ? access.hashes[0] : refreshRecord(token, client.id)?.hash;
      if (hash) await query("DELETE FROM sessions WHERE token_hash=$1", [hash]);
      return res.status(200).end();
    }));
  }
  return { register, challenge, configured: Boolean(key) };
}
