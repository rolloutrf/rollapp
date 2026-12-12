import assert from "node:assert/strict";
import { once } from "node:events";
import test from "node:test";
import { randomUUID } from "node:crypto";
import express from "express";
import { auth } from "@modelcontextprotocol/client";
import { createRollappMcpHttp } from "../runtime/mcp-http.js";
import { registerCommerceMcp } from "../runtime/commerce-mcp.js";
import { rollappMcpUrl } from "../../../shared/modules/profile/mcp-setup.js";

const origin = new URL(rollappMcpUrl).origin;
const issuer = origin + "/oauth/mcp";
const redirect = "https://chatgpt.com/connector_platform_oauth_redirect";
const secret = randomUUID();

async function start(t, oauthSecret = secret) {
  const app = express();
  app.use(express.json());
  const deps = {
    requireAuth(req, res, next) {
      if (req.get("cookie") !== "test=owner") return res.sendStatus(401);
      req.user = { id: "owner" };
      next();
    },
    asyncRoute: route => route,
  };
  const mcp = createRollappMcpHttp({ trustedOrigins: new Set(), oauthSecret });
  mcp.registerRoutes(app, deps);
  registerCommerceMcp(app, deps);
  const server = app.listen(0, "127.0.0.1");
  t.after(() => { server.close(); server.closeAllConnections(); });
  await once(server, "listening");
  const base = "http://127.0.0.1:" + server.address().port;
  const http = (path, options) => fetch(base + path, options);
  const post = (path, body, cookie = "") => http(path, {
    method: "POST", headers: { "Content-Type": "application/json", Cookie: cookie }, body: JSON.stringify(body),
  });
  const register = fields => post("/oauth/mcp/register", { redirect_uris: [redirect], ...fields });
  const preview = (search, cookie = "test=owner") => post("/api/mcp/oauth/preview", { search }, cookie);
  return { http, register, preview, post };
}

test("MCP SDK discovers the personal issuer via 401, registers and starts PKCE independently of Commerce", async t => {
  const { http, preview } = await start(t);
  const challenge = await http("/mcp", { method: "POST" });
  assert.equal(challenge.status, 401);
  const url = new URL(challenge.headers.get("www-authenticate").match(/resource_metadata="([^"]+)"/)[1]);
  assert.equal(url.href, origin + "/.well-known/oauth-protected-resource/mcp");
  const metadata = await (await http(url.pathname)).json();
  assert.equal(metadata.resource, rollappMcpUrl);
  assert.deepEqual(metadata.authorization_servers, [issuer]);
  assert.deepEqual(await (await http("/.well-known/oauth-protected-resource")).json(), metadata);
  const commerce = await (await http("/.well-known/oauth-protected-resource/mcp/commerce")).json();
  assert.equal(commerce.resource, rollappMcpUrl + "/commerce");
  assert.deepEqual(commerce.authorization_servers, [origin]);
  assert.equal((await (await http("/.well-known/oauth-authorization-server")).json()).token_endpoint, origin + "/oauth/commerce/token");
  const preflight = await http("/oauth/mcp/register", { method: "OPTIONS" });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get("access-control-allow-origin"), "*");
  let client, verifier, location;
  const result = await auth({
    redirectUrl: redirect, state: () => "s+1",
    clientMetadata: { redirect_uris: [redirect], client_name: "Any name", token_endpoint_auth_method: "none" },
    clientInformation: () => client, saveClientInformation: value => { client = value; },
    codeVerifier: () => verifier, saveCodeVerifier: value => { verifier = value; },
    tokens() {}, saveTokens() { assert.fail("Cannot issue tokens before approval"); },
    redirectToAuthorization: value => { location = value; },
  }, {
    serverUrl: rollappMcpUrl, resourceMetadataUrl: url,
    fetchFn: (uri, options) => {
      const target = new URL(uri);
      assert.equal(target.origin, origin);
      return http(target.pathname + target.search, options);
    },
  });
  assert.equal(result, "REDIRECT");
  assert.equal(location.origin + location.pathname, issuer + "/authorize");
  assert.equal(location.searchParams.get("code_challenge_method"), "S256");
  assert(verifier && client.client_id && !client.client_secret);
  assert.equal((await preview(location.search, "")).status, 401);
  assert.deepEqual(await (await preview(location.search)).json(), { clientHost: "chatgpt.com" });
  for (const [field, value] of Object.entries({
    resource: rollappMcpUrl + "/commerce", response_type: "token", scope: "rollapp admin", code_challenge_method: "plain",
    redirect_uri: redirect + "/other", client_id: client.client_id + "x", code_challenge: "short",
  })) {
    const changed = new URL(location);
    changed.searchParams.set(field, value);
    assert.equal((await preview(changed.search)).status, 400, field);
  }
  assert.equal((await preview(location.search + "&client_id=other")).status, 400);
  const restarted = await start(t);
  assert.equal((await restarted.preview(location.search)).status, 200);
  const differentKey = await start(t, randomUUID());
  assert.equal((await differentKey.preview(location.search)).status, 400);
});

test("registration pins a secure callback, not a client name, and accepts a loopback port", async t => {
  const { register, preview, post } = await start(t);
  for (const uri of ["http://client.example/callback", "https://user@client.example/", "javascript:alert(1)",
    "https://client.example/#fragment", "https://client.example/?code=old", "//example.com", "https://client.example/?state=old"]) {
    assert.equal((await register({ redirect_uris: [uri] })).status, 400);
  }
  assert.equal((await register({ token_endpoint_auth_method: "private_key_jwt" })).status, 400);
  const callback = "http://127.0.0.1:61000/finish";
  const issued = await register({ client_name: "ChatGPT", redirect_uris: [callback] });
  assert.equal(issued.status, 201);
  assert.equal(issued.headers.get("cache-control"), "no-store");
  const { client_id } = await issued.json();
  const search = "?" + new URLSearchParams({ client_id, redirect_uri: callback, resource: rollappMcpUrl,
    response_type: "code", code_challenge: "v".repeat(43), code_challenge_method: "S256" });
  assert.deepEqual(await (await preview(search)).json(), { clientHost: "127.0.0.1:61000" });
  const deny = await post("/api/mcp/oauth/authorize", { search, accountId: "owner", allow: false, write: false, all: false }, "test=owner");
  const target = new URL((await deny.json()).redirect);
  assert.equal(target.origin + target.pathname, callback);
  assert.equal(target.searchParams.get("iss"), issuer);
  assert.equal(target.searchParams.get("error"), "access_denied");
  assert(!target.searchParams.has("code") && !target.searchParams.has("state"));
});

test("DCR confidential clients authenticate with their registered method and service fails closed without a secret", async t => {
  const { register, http } = await start(t);
  for (const method of ["client_secret_post", "client_secret_basic"]) {
    const { client_id, client_secret } = await (await register({ token_endpoint_auth_method: method })).json();
    assert(client_id && client_secret);
    const token = secret => http("/oauth/mcp/token", {
      method: "POST", headers: method.endsWith("basic") ? { Authorization: "Basic " + Buffer.from(client_id + ":" + secret).toString("base64") } : {},
      body: new URLSearchParams({ grant_type: "refresh_token", ...(method.endsWith("post") ? { client_id, client_secret: secret } : {}) }),
    });
    assert.equal((await (await token("incorrect")).json()).error, "invalid_client");
    assert.equal((await (await token(client_secret)).json()).error, "invalid_grant");
  }
  const offline = await start(t, "");
  assert.equal((await offline.register({})).status, 503);
  assert.equal((await offline.http("/mcp")).status, 401);
  assert.equal((await offline.http("/.well-known/oauth-protected-resource/mcp/commerce")).status, 200);
});
