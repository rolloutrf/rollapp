import assert from "node:assert/strict";
import { once } from "node:events";
import { test } from "node:test";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import express from "express";
import { fileURLToPath } from "node:url";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { allowsMcpRequest } from "./mcp-access.js";
import { mcpHopHeader } from "./mcp-api.js";
import { createRollappMcpHttp } from "./mcp-http.js";
import { hashToken } from "../auth/security.js";
import { SPHERE_APPLICATIONS } from "../../../shared/modules/shell/applications.js";

test("standalone spheres with an empty public host do not initialize platform MCP OAuth", () => {
  for (const applicationId of Object.keys(SPHERE_APPLICATIONS)) {
    assert.equal(createRollappMcpHttp({ applicationId, publicHost: "" }), null);
  }
});

test("HTTP MCP verifies scoped grants, preserves REST auth and rejects revoked tokens", async (t) => {
  const sessions = new Map();
  const taskWrites = [];
  const account = { id: "owner-id", username: "owner", name: "Owner", accountType: "personal" };
  const fixtureSession = "rw_session=browser-fixture";
  const otherSession = "rw_session=other-fixture";
  const mcp = createRollappMcpHttp({ trustedOrigins: new Set(), query: async (sql, [hash, value, expiresAt]) => {
    if (sql.startsWith("INSERT")) sessions.set(hash, { userId: value, expiresAt });
    if (sql.startsWith("DELETE")) {
      for (const key of value ?? hash) if (!value || sessions.get(key)?.userId === hash) sessions.delete(key);
    }
    if (sql.startsWith("SELECT token_hash FROM")) return { rows: hash.filter(key => sessions.get(key)?.expiresAt > value).map(token_hash => ({ token_hash })) };
    if (sql.startsWith("SELECT token_hash")) {
      const rows = [...sessions].filter(([key, entry]) => key.startsWith("mcp:") && entry.userId === hash && entry.expiresAt > value)
        .map(([key, entry]) => ({ token_hash: key, expires_at: entry.expiresAt }));
      return { rows };
    }
    return { rowCount: 1 };
  } });

  const app = express();
  app.use(express.json({ limit: "256kb" }));
  app.use("/api", (req, _res, next) => {
    const session = mcp.internalSessionHashes(req)?.map((hash) => sessions.get(hash)).find(Boolean);
    if (req.get("Cookie") === fixtureSession || (session?.userId === account.id && session.expiresAt > new Date())) req.user = account;
    if (req.get("Cookie") === otherSession) req.user = { id: "other-id" };
    next();
  });
  const requireAuth = (req, res, next) => req.user ? next() : res.status(401).json({ error: "Unauthorized" });
  mcp.registerRoutes(app, { requireAuth, asyncRoute: (handler) => handler });
  app.get("/api/me", requireAuth, (req, res) => res.json({ user: req.user }));
  app.post("/api/planning/tasks", requireAuth, (req, res) => {
    taskWrites.push({ userId: req.user.id, space: req.query.space, title: req.body.title });
    res.status(201).json({ task: { id: "new-task" } });
  });
  const notes = [];
  app.get("/api/planning/notes", requireAuth, (_req, res) => res.json({ notes }));
  app.post("/api/planning/notes", requireAuth, (req, res) => {
    const note = { id: "my-note", ...req.body };
    notes.push(note);
    res.status(201).json({ note });
  });
  app.get("/api/identity/content/mission", requireAuth, (req, res) => res.json({ content: req.user.name, updatedAt: null }));
  app.post("/api/health/trackers/sleep", requireAuth, (req, res) => res.json({ entry: req.body }));
  app.get("/api/rolls", requireAuth, (req, res) => res.json({ balance: req.query.view === "readonly" ? 20 : -1 }));
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => { server.close(); server.closeAllConnections(); });
  const origin = `http://127.0.0.1:${server.address().port}`;

  const http = (path, options) => fetch(`${origin}${path}`, options);
  const issueToken = async (scope, cookie = fixtureSession, access) => http("/api/mcp/tokens", {
    method: "POST", headers: { "Content-Type": "application/json", Cookie: cookie }, body: JSON.stringify({ scope, access }),
  });
  const bearer = (token) => ({ Authorization: `Bearer ${token}` });
  const withClient = async (headers, run) => {
    const client = new Client({ name: "rollapp-http-test", version: "1.0.0" });
    try {
      await client.connect(new StreamableHTTPClientTransport(new URL(`${origin}/mcp`), { requestInit: { headers } }));
      await run(client);
    } finally {
      await client.close();
    }
  };

  assert.equal((await issueToken("write", "")).status, 401);
  assert.equal((await issueToken("admin")).status, 400);
  assert.equal((await http("/mcp", { headers: { Cookie: fixtureSession } })).status, 401);
  const issued = await issueToken(undefined);
  assert.equal(issued.status, 201);
  assert.equal(issued.headers.get("cache-control"), "no-store");
  const { id, token: readToken, scope, expiresAt } = await issued.json();
  assert.equal(scope, "read");
  assert(new Date(expiresAt) > new Date());
  assert.equal(id, hashToken(readToken));
  assert.deepEqual([...sessions.keys()], [`mcp:read:${id}`]);
  assert.equal((await http("/mcp", { headers: { ...bearer(readToken), "X-API-Key": readToken } })).status, 401);
  assert.equal((await http("/mcp", { headers: { ...bearer(readToken), Origin: "https://attacker.test" } })).status, 403);
  assert.equal((await http("/mcp", { headers: bearer(readToken.replace("_read_", "_write_")) })).status, 401);
  assert.equal((await http("/api/me", { headers: { ...bearer(readToken), [mcpHopHeader]: "forged" } })).status, 401);

  const legacy = await http("/mcp", {
    method: "POST",
    headers: { ...bearer(readToken), Accept: "application/json, text/event-stream", "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {
      protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "legacy", version: "1.0.0" },
    } }),
  });
  assert.equal(legacy.status, 200);
  assert.match(await legacy.text(), /"protocolVersion":"2025-11-25"/);

  await withClient({ "X-API-Key": readToken }, async (client) => {
    const { tools } = await client.listTools();
    assert.equal(tools.length, 6);
    assert(tools.every((tool) => tool.annotations.readOnlyHint));
    const result = await client.callTool({ name: "get_account", arguments: {} });
    assert.deepEqual(result.structuredContent, { username: "owner", name: "Owner", accountType: "personal" });
  });
  const { token: writeToken } = await (await issueToken("write")).json();
  await withClient(bearer(writeToken), async (client) => {
    const { tools } = await client.listTools();
    assert.equal(tools.length, 10);
    const result = await client.callTool({ name: "create_task", arguments: { spaceId: "main", columnId: "todo", title: "MCP" } });
    assert.deepEqual(result.structuredContent, { task: { id: "new-task" } });
  });
  assert.deepEqual(taskWrites, [{ userId: account.id, space: "main", title: "MCP" }]);

  assert.equal((await issueToken("read", fixtureSession, "admin")).status, 400);
  const expanded = await (await issueToken("write", fixtureSession, "all")).json();
  const workspace = await (await issueToken("read", fixtureSession, "workspace")).json();
  const allRead = await (await issueToken("read", fixtureSession, "all")).json();
  await withClient(bearer(workspace.token), async client => {
    const { tools } = await client.listTools();
    assert(tools.every(tool => tool.annotations.readOnlyHint));
    assert(tools.some(tool => tool.name === "list_notes"));
    assert(!tools.some(tool => tool.name === "get_document"));
    await assert.rejects(client.callTool({ name: "create_note", arguments: { title: "Blocked" } }), /not found/);
  });
  await withClient(bearer(allRead.token), async client => {
    const { tools } = await client.listTools();
    assert(tools.every(tool => tool.annotations.readOnlyHint));
    assert.equal((await client.callTool({ name: "get_wallet", arguments: {} })).structuredContent.balance, 20);
    const read = args => client.callTool({ name: "get_document", arguments: args });
    assert.equal((await read({ section: "mission" })).structuredContent.content, account.name);
    assert((await read({ section: "mission", owner: "someone-else" })).isError);
  });
  await withClient(bearer(expanded.token), async client => {
    const { tools } = await client.listTools();
    assert(tools.some(tool => tool.name === "update_contact"));
    assert(tools.every(tool => tool.inputSchema.type === "object"));
    assert(!tools.some(tool => /delete|transfer|send_message|payment|revoke|token/.test(tool.name)));
    const sleep = { date: "2026-12-10", bedtime: "23:00", wakeTime: "07:00", quality: 4 };
    const result = await client.callTool({ name: "create_sleep", arguments: sleep });
    assert.deepEqual(result.structuredContent.entry, { ...sleep, notes: "" });
    const invalid = await client.callTool({ name: "create_note", arguments: { title: "Bad", user_id: "other-id" } });
    assert(invalid.isError);
    assert.equal(notes.length, 0);
  });

  // Exercise an actual stdio-only client using a profile token, without a
  // password, local session, or write flags that could change the grant.
  const stdio = new Client({ name: "stdio-token-test", version: "1" });
  try {
    await stdio.connect(new StdioClientTransport({
      command: process.execPath, args: [fileURLToPath(new URL("../../../scripts/mcp/server.mjs", import.meta.url)), "--token"],
      env: { ROLLAPP_MCP_URL: origin + "/mcp", ROLLAPP_MCP_TOKEN: expanded.token },
    }));
    assert((await stdio.listTools()).tools.some(tool => tool.name === "create_note"));
    const created = await stdio.callTool({ name: "create_note", arguments: { title: "Идеи" } });
    assert.equal(created.structuredContent.note.title, "Идеи");
    assert.equal((await stdio.callTool({ name: "list_notes", arguments: {} })).structuredContent.total, 1);
  } finally { await stdio.close(); }

  const legacyKey = `rwmcp_read_${"a".repeat(43)}`;
  const legacyId = hashToken(legacyKey);
  sessions.set(`mcp:${legacyId}`, { userId: account.id, expiresAt: new Date(expiresAt) });
  await withClient(bearer(legacyKey), async (client) => {
    assert.equal((await client.callTool({ name: "get_account", arguments: {} })).structuredContent.username, "owner");
  });
  const listed = await http("/api/mcp/tokens", { headers: { Cookie: fixtureSession } });
  assert.equal(listed.headers.get("cache-control"), "no-store");
  const { keys } = await listed.json();
  assert.deepEqual(keys.find((key) => key.id === id), { id, scope: "read", expiresAt });
  assert.equal(keys.find(key => key.id === expanded.id).access, "all");
  assert.equal(keys.find(key => key.id === workspace.id).access, "workspace");
  assert.equal(keys.find((key) => key.id === legacyId).scope, null);
  assert.equal(keys.some((key) => Object.hasOwn(key, "token")), false);
  assert.equal((await http("/api/mcp/tokens", { headers: bearer(readToken) })).status, 401);
  assert.deepEqual(await (await http("/api/mcp/tokens", { headers: { Cookie: otherSession } })).json(), { keys: [] });
  const revoke = (keyId, cookie) => http(`/api/mcp/tokens/${keyId}`, { method: "DELETE", headers: { Cookie: cookie } });
  assert.equal((await revoke(expanded.id, fixtureSession)).status, 200);
  assert.equal((await http("/mcp", { headers: bearer(expanded.token) })).status, 401);
  assert.equal((await revoke(id, otherSession)).status, 200);
  assert(sessions.has(`mcp:read:${id}`));
  assert.equal((await revoke(id, fixtureSession)).status, 200);
  assert.equal((await http("/mcp", { headers: bearer(readToken) })).status, 401);
  assert.equal((await http("/api/mcp/tokens/current", { method: "DELETE", headers: bearer(legacyKey) })).status, 200);
  assert.equal((await http("/mcp", { headers: bearer(legacyKey) })).status, 401);
  sessions.get(`mcp:write:${hashToken(writeToken)}`).expiresAt = new Date(0);
  assert.equal((await http("/mcp", { headers: bearer(writeToken) })).status, 401);
});

test("the private REST hop enforces method, grant and route independently", () => {
  for (const [path, access] of [["/api/planning/tasks", "legacy"], ["/api/planning/notes", "workspace"], ["/api/contacts", "all"]]) {
    assert(allowsMcpRequest("GET", path, "read", access));
    assert(!allowsMcpRequest("POST", path, "read", access));
    assert(allowsMcpRequest("POST", path, "write", access));
    assert(!allowsMcpRequest("DELETE", path, "write", access));
  }
  assert(!allowsMcpRequest("GET", "/api/contacts", "write", "workspace"));
  assert(allowsMcpRequest("GET", "/api/contacts/contact-id", "read", "all"));
  assert(!allowsMcpRequest("GET", "/api/contacts/fb-graph", "read", "all"));
  assert(!allowsMcpRequest("GET", "/api/contacts/fb-graph/id%3A123/avatar", "read", "all"));
  assert(!allowsMcpRequest("GET", "/api/contacts/FB-GRAPH", "write", "all"));
  assert(!allowsMcpRequest("GET", "/api/planning/notes", "write", "legacy"));
  for (const path of ["/api/mcp/tokens", "/api/rolls/transfers", "/api/me/openrouter", "/api/planning/notes/../tasks",
    "/api/health/workouts/reorder", "/api/planning/notes/layout", "/api/contacts/someone/avatar"]) {
    assert(!allowsMcpRequest("PATCH", path, "write", "all"));
  }
});
