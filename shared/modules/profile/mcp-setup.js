import setup from "./mcp-setup.json" with { type: "json" };

export const {
  rollappMcpUrl,
  codexAgentMcpSetupPrompt,
  codexKeychainCommand,
  codexKeychainHeaderHelper,
  codexTerminalCommands,
  codexDocsUrl,
} = setup;

export function codexAgentMcpSetupBundle(token) {
  return codexAgentMcpSetupPrompt + setup.codexAgentMcpKeyPrefix + token;
}

export const codexMacConfig = `[mcp_servers.rollapp]
url = "${rollappMcpUrl}"
http_headers_helper = '''
${codexKeychainHeaderHelper}
'''`;
