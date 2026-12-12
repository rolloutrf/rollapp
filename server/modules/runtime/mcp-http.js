import { toNodeHandler } from "@modelcontextprotocol/node";
import { createMcpHandler } from "@modelcontextprotocol/server";
import { z } from "zod";
import { createRollappApi, mcpHopHeader, mcpTokenPattern } from "./mcp-api.js";
import { accessLevels, allowsMcpRequest } from "./mcp-access.js";
import { createRollappMcp } from "./mcp-tools.js";
import { createRateLimit } from "./rate-limit.js";
import { createPersonalOAuth, oauthConnection, readOAuthAccess } from "../auth/mcp-oauth.js";
import { createSessionToken, hashToken } from "../auth/security.js";

const tokenRequest = z.strictObject({
  scope: z.enum(["read", "write"]).default("read"),
  access: z.enum(accessLevels).default("legacy"),
});
const tokenLifetimeMs = 30 * 24 * 60 * 60 * 1000;
const storedKeyPattern = /^mcp:(?:(?:(workspace|all):)?(read|write):)?([0-9a-f]{64})$/;

function grantHash(id, scope, access) {
  return access === "legacy" ? `mcp:${scope}:${id}` : `mcp:${access}:${scope}:${id}`;
}

function readAccessKey(req, allowed = () => true) {
  const authorization = req.get("Authorization");
  const apiKey = req.get("X-API-Key");
  if (authorization !== undefined && apiKey !== undefined) return null;
  const token = authorization === undefined ? apiKey : /^Bearer (\S+)$/i.exec(authorization)?.[1];
  if (authorization && token?.startsWith("rmca.")) {
    const grant = readOAuthAccess(token);
    return grant && allowed(grant.scope, grant.access) ? grant : null;
  }
  const scope = mcpTokenPattern.exec(token ?? "")?.[1];
  if (!scope) return null;
  const id = hashToken(token);
  // Keys issued before scope was recorded still authenticate in their original namespace.
  const hashes = accessLevels.filter(level => allowed(scope, level)).map(level => grantHash(id, scope, level));
  if (allowed(scope, "legacy")) hashes.push(`mcp:${id}`);
  return hashes.length ? { token, scope, hashes } : null;
}

function keySummary({ token_hash: hash, expires_at: expiresAt }) {
  const connection = oauthConnection(hash);
  if (connection) return { ...connection, expiresAt };
  const [, access, scope, id] = storedKeyPattern.exec(hash) || [];
  return id ? { id, scope: scope ?? null, ...(access && { access }), expiresAt } : null;
}

function unauthorized(res, challenge) {
  return res.set({ "WWW-Authenticate": challenge, "Cache-Control": "no-store" })
    .status(401).json({ error: "Требуется действующий токен Rollapp MCP" });
}

export function createRollappMcpHttp({ applicationId = "platform", query, trustedOrigins, publicHost = "xn--80avakiab.xn--p1ai", oauthSecret }) {
  if (applicationId !== "platform") return null;
  const oauth = createPersonalOAuth({ query, publicHost, secret: oauthSecret });
  const challenge = oauth.configured ? oauth.challenge : 'Bearer realm="Rollapp MCP"';
  // The private hop is unique to this process. Only the MCP handler can make
  // scoped REST requests, even when the public reverse proxy uses loopback.
  const hop = createSessionToken();
  const serve = toNodeHandler(createMcpHandler(({ authInfo }) => {
    const { token, scopes, apiPort, access } = authInfo;
    const api = createRollappApi(`http://127.0.0.1:${apiPort}`, { bearer: token, hop });
    return createRollappMcp(api, { allowWrite: scopes.includes("write"), access });
  }));
  const rateLimit = createRateLimit({ windowMs: 60_000, max: 120 });
  const issueLimit = createRateLimit({ windowMs: 15 * 60_000, max: 10, key: (req) => req.user.id });

  function internalSessionHashes(req) {
    if (req.get(mcpHopHeader) !== hop || !["127.0.0.1", "::ffff:127.0.0.1"].includes(req.socket.remoteAddress)) return null;
    if (req.query.owner !== undefined) return null;
    const path = req.originalUrl.split("?", 1)[0];
    return readAccessKey(req, (scope, access) => allowsMcpRequest(req.method, path, scope, access))?.hashes ?? null;
  }

  function registerRoutes(app, { asyncRoute, requireAuth, transaction }) {
    oauth.register(app, { asyncRoute, requireAuth, transaction });
    app.all("/mcp", rateLimit, asyncRoute(async (req, res) => {
      res.set("Cache-Control", "no-store");
      const origin = req.get("Origin");
      if (origin && origin !== `https://${publicHost}` && !trustedOrigins.has(origin)) {
        return res.status(403).json({ error: "Недоверенный источник запроса" });
      }
      const grant = readAccessKey(req);
      if (!grant) return unauthorized(res, challenge);
      const result = await query("SELECT token_hash FROM sessions WHERE token_hash=ANY($1::text[]) AND expires_at>$2", [grant.hashes, new Date()]);
      const hash = result.rows[0]?.token_hash;
      if (!grant.hashes.includes(hash)) return unauthorized(res, challenge);
      const access = keySummary(result.rows[0])?.access ?? "legacy";
      req.auth = { token: grant.token, access, scopes: [grant.scope], clientId: "rollapp-mcp", apiPort: req.socket.localPort };
      return serve(req, res, req.body);
    }));

    app.get("/api/mcp/tokens", requireAuth, asyncRoute(async (req, res) => {
      const result = await query(
        `SELECT token_hash,expires_at FROM sessions WHERE user_id=$1 AND expires_at>$2
         AND (token_hash LIKE 'mcp:%' OR token_hash LIKE 'mcpo:%') ORDER BY expires_at DESC, token_hash`,
        [req.user.id, new Date()],
      );
      return res.set("Cache-Control", "no-store").json({ keys: result.rows.map(keySummary).filter(Boolean) });
    }));

    app.post("/api/mcp/tokens", requireAuth, issueLimit, asyncRoute(async (req, res) => {
      const parsed = tokenRequest.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ error: "Проверьте права ключа MCP" });
      const { scope, access } = parsed.data;
      const token = `rwmcp_${scope}_${createSessionToken()}`;
      const id = hashToken(token);
      const expiresAt = new Date(Date.now() + tokenLifetimeMs);
      const hash = grantHash(id, scope, access);
      await query("INSERT INTO sessions (token_hash,user_id,expires_at) VALUES ($1,$2,$3)", [hash, req.user.id, expiresAt]);
      return res.set("Cache-Control", "no-store").status(201).json({ ...keySummary({ token_hash: hash, expires_at: expiresAt }), token });
    }));

    app.delete("/api/mcp/tokens/current", rateLimit, asyncRoute(async (req, res) => {
      const grant = readAccessKey(req);
      if (!grant) return unauthorized(res, challenge);
      await query("DELETE FROM sessions WHERE token_hash=ANY($1::text[])", [grant.hashes]);
      return res.set("Cache-Control", "no-store").json({ ok: true });
    }));

    app.delete("/api/mcp/tokens/:id", requireAuth, asyncRoute(async (req, res) => {
      const { id } = req.params;
      if (!/^[0-9a-f]{64}$/.test(id)) return res.status(404).json({ error: "Ключ MCP не найден" });
      const hashes = [`mcp:${id}`, ...accessLevels.flatMap(level => ["read", "write"].map(scope => grantHash(id, scope, level)))];
      await query("DELETE FROM sessions WHERE user_id=$1 AND (token_hash=ANY($2::text[]) OR token_hash LIKE $3)",
        [req.user.id, hashes, `mcpo:${id}:%`]);
      return res.set("Cache-Control", "no-store").json({ ok: true });
    }));
  }

  return { internalSessionHashes, registerRoutes };
}
