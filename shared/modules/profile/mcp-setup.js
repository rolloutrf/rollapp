import setup from "./mcp-setup.json" with { type: "json" };

export const { rollappMcpUrl, agentInstruction } = setup;

// Every client receives the canonical HTTPS origin, including keys issued
// from a preview. Neither location.host nor a caller can redirect the secret.
export function mcpSetupBundle(token) {
  return agentInstruction + setup.keyPrefix + token;
}
