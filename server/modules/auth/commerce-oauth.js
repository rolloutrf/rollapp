import { createHash } from "node:crypto";
import express from "express";
import { z } from "zod";
import { hashToken, createSessionToken } from "./security.js";
import { createRateLimit } from "../runtime/rate-limit.js";
import { PLATFORM_HOST } from "../../../shared/modules/shell/applications.js";

export const commercePath = "/mcp/commerce";
const metadataPath = "/.well-known/oauth-protected-resource" + commercePath;
const scopes = ["commerce:checkout", "commerce:orders", "commerce:cancel"];
export const toolScopes = { get_checkout_url: scopes[0], get_order: scopes[1], cancel_order: scopes[2] };
const scopeMask = values => scopes.reduce((mask, scope, i) => mask | (values.includes(scope) ? 1 << i : 0), 0);
const granted = mask => scopes.filter((_, i) => Number(mask) & (1 << i));
const challenge = verifier => createHash("sha256").update(verifier).digest("base64url");
const codeKey = (code, proof, config) => "commerce:code:" + hashToken(JSON.stringify([code, proof, config.clientId, config.redirectUri, config.resource]));
const tokenKey = (token, config) => "commerce:token:" + hashToken(JSON.stringify([token, config.clientId, config.resource]));

export function commerceConfig(env = process.env) {
  const origin = new URL("https://" + (env.PUBLIC_HOST || PLATFORM_HOST)).origin;
  return { origin, resource: origin + commercePath, clientId: env.ROLLAPP_ALICE_CLIENT_ID,
    redirectUri: env.ROLLAPP_ALICE_REDIRECT_URI, returnUrl: env.ROLLAPP_ALICE_RETURN_URL,
    counterId: /^[1-9]\d{0,11}$/.test(env.ROLLAPP_ALICE_METRIKA_ID ?? "") ? Number(env.ROLLAPP_ALICE_METRIKA_ID) : null };
}

export function registerCommerceOAuth(app, { config, query, transaction, requireAuth, asyncRoute }) {
  const { origin, clientId, redirectUri, resource } = config;
  const callback = URL.parse(redirectUri);
  const configured = clientId && callback?.protocol === "https:" && !callback.hash && !callback.username && !callback.password;
  const limit = createRateLimit({ windowMs: 60_000, max: 40 });
  app.get(metadataPath, (_req, res) => res.json({
    resource, authorization_servers: [origin], scopes_supported: scopes, bearer_methods_supported: ["header"],
  }));
  app.get("/.well-known/oauth-authorization-server", (_req, res) => res.json({
    issuer: origin, authorization_endpoint: origin + "/oauth/commerce/authorize",
    token_endpoint: origin + "/oauth/commerce/token", revocation_endpoint: origin + "/oauth/commerce/revoke",
    grant_types_supported: ["authorization_code"], response_types_supported: ["code"], scopes_supported: scopes,
    code_challenge_methods_supported: ["S256"], token_endpoint_auth_methods_supported: ["none"],
  }));

  const authorization = z.strictObject({
    client_id: z.string(), redirect_uri: z.string(), resource: z.string(), response_type: z.literal("code"),
    state: z.string().min(1).max(512), code_challenge: z.string().regex(/^[\w-]{43}$/),
    code_challenge_method: z.literal("S256"), scope: z.string().default("commerce:checkout commerce:orders"),
  });
  app.post("/api/commerce/authorize", requireAuth, limit, asyncRoute(async (req, res) => {
    res.set("Cache-Control", "no-store");
    if (!configured) return res.status(503).json({ error: "Подключение Алисы пока не настроено." });
    const parsed = z.strictObject({ request: authorization, allow: z.boolean() }).safeParse(req.body);
    const input = parsed.data?.request;
    const requested = input?.scope.split(" ") ?? [];
    if (!req.is("application/json") || !input || input.client_id !== clientId || input.redirect_uri !== redirectUri
      || input.resource !== resource || !requested.length || !requested.every(scope => scopes.includes(scope))) {
      return res.status(400).json({ error: "Проверьте параметры подключения и повторите вход из Алисы." });
    }
    const url = new URL(redirectUri);
    url.searchParams.set("state", input.state);
    url.searchParams.set("iss", origin);
    if (parsed.data.allow) {
      const code = scopeMask(requested) + "." + createSessionToken();
      await query("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES($1,$2,CURRENT_TIMESTAMP + INTERVAL '2 minutes')",
        [codeKey(code, input.code_challenge, config), req.user.id]);
      url.searchParams.set("code", code);
    } else url.searchParams.set("error", "access_denied");
    return res.json({ redirect: url.href });
  }));

  const form = express.urlencoded({ extended: false, limit: "8kb" });
  app.post("/oauth/commerce/token", limit, form, asyncRoute(async (req, res) => {
    res.set({ "Cache-Control": "no-store", Pragma: "no-cache" });
    const parsed = z.strictObject({
      grant_type: z.literal("authorization_code"), code: z.string().regex(/^[1-7]\.[\w-]{43}$/),
      code_verifier: z.string().regex(/^[\w.~-]{43,128}$/), redirect_uri: z.string(), client_id: z.string(), resource: z.string(),
    }).safeParse(req.body);
    const input = parsed.data;
    if (!configured || !req.is("application/x-www-form-urlencoded") || !input || input.client_id !== clientId
      || input.redirect_uri !== redirectUri || input.resource !== resource) return res.status(400).json({ error: "invalid_request" });
    const mask = input.code[0];
    const token = "rac_" + mask + "_" + createSessionToken();
    const issued = await transaction(async client => {
      const { rows: [grant] } = await client.query(
        "DELETE FROM sessions WHERE token_hash=$1 AND expires_at>CURRENT_TIMESTAMP RETURNING user_id",
        [codeKey(input.code, challenge(input.code_verifier), config)]);
      if (!grant) return false;
      await client.query("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES($1,$2,CURRENT_TIMESTAMP + INTERVAL '1 hour')",
        [tokenKey(token, config), grant.user_id]);
      return true;
    });
    if (!issued) return res.status(400).json({ error: "invalid_grant" });
    return res.json({ access_token: token, token_type: "Bearer", expires_in: 3600, scope: granted(mask).join(" ") });
  }));
  app.post("/oauth/commerce/revoke", limit, form, asyncRoute(async (req, res) => {
    if (configured && req.body?.client_id === clientId && typeof req.body.token === "string") {
      await query("DELETE FROM sessions WHERE token_hash=$1", [tokenKey(req.body.token, config)]);
    }
    res.set("Cache-Control", "no-store").status(200).end();
  }));

  return async function authenticate(req, res, next) {
    const name = req.body?.method === "tools/call" ? req.body.params?.name : null;
    const required = Object.hasOwn(toolScopes, name) ? toolScopes[name] : null;
    const auth = req.get("Authorization");
    if (!auth && !required) return next();
    const token = /^Bearer (rac_[1-7]_[\w-]{43})$/i.exec(auth ?? "")?.[1];
    const entry = configured && token && (await query(
      "SELECT user_id FROM sessions WHERE token_hash=$1 AND expires_at>CURRENT_TIMESTAMP", [tokenKey(token, config)])).rows[0];
    const info = `Bearer resource_metadata="${origin + metadataPath}"${required ? `, scope="${required}"` : ""}`;
    if (!entry) return res.set("WWW-Authenticate", info).status(401).json({ error: "invalid_token" });
    const rights = granted(token[4]);
    if (required && !rights.includes(required)) {
      return res.set("WWW-Authenticate", info + ', error="insufficient_scope"').status(403).json({ error: "insufficient_scope" });
    }
    req.auth = { clientId, token, scopes: rights, userId: entry.user_id };
    return next();
  };
}
