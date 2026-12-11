import { serveStdio, StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import { createRollappApi, mcpConfig, mcpTokenPattern } from "../../server/modules/runtime/mcp-api.js";
import { readSession } from "./session.js";
import { createRollappMcp } from "../../server/modules/runtime/mcp-tools.js";

// A client that can only launch a subprocess can still use a profile key.
// Keep discovery, permission checks and revocation on the HTTPS server.
async function bridge(origin, token) {
  if (!mcpTokenPattern.test(token ?? "")) throw new Error("Задайте ключ MCP в ROLLAPP_MCP_TOKEN.");
  const { StreamableHTTPClientTransport } = await import("@modelcontextprotocol/client");
  const local = new StdioServerTransport();
  const endpoint = new URL("/mcp", origin);
  const remote = new StreamableHTTPClientTransport(endpoint, {
    fetch: (url, init) => {
      if (String(url) !== endpoint.href) throw new Error("Недопустимый адрес MCP.");
      const headers = new Headers(init.headers);
      headers.set("Authorization", `Bearer ${token}`);
      return fetch(endpoint, { ...init, headers, redirect: "error" });
    },
  });
  local.onclose = () => void remote.close();
  remote.onmessage = message => {
    if (message.result?.protocolVersion) remote.setProtocolVersion(message.result.protocolVersion);
    void local.send(message);
  };
  local.onmessage = message => {
    void remote.send(message).catch(error => {
      if (message.id !== undefined) void local.send({
        jsonrpc: "2.0", id: message.id,
        error: { code: -32603, message: error.code === 401 ? "Проверьте срок действия ключа MCP." : "Сервер Rollapp MCP недоступен. Проверьте подключение и ключ." },
      });
    });
  };
  await remote.start();
  await local.start();
}

try {
  const args = process.argv.slice(2);
  const config = mcpConfig();
  if (args.length === 1 && args[0] === "--token") {
    await bridge(config.origin, process.env.ROLLAPP_MCP_TOKEN);
  } else {
    if (args.length > 1 || (args.length === 1 && args[0] !== "--write")) {
      throw new Error("Использование: node scripts/mcp/server.mjs [--token | --write]");
    }
    const api = createRollappApi(config.origin, { session: await readSession(config) });
    serveStdio(() => createRollappMcp(api, { allowWrite: args[0] === "--write" }));
  }
} catch (error) {
  console.error(`Rollapp MCP: ${error.message}`);
  process.exitCode = 1;
}
