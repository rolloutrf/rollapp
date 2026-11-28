export const rollappMcpUrl = "https://xn--80avakiab.xn--p1ai/mcp";

export const codexAgentMcpSetupPrompt = `Подключи и проверь MCP-сервер Rollapp в Codex на этом компьютере.

Используй имя сервера rollapp, транспорт Streamable HTTP и адрес ${rollappMcpUrl}. Сначала проверь, не настроен ли сервер уже, и не создавай второй блок mcp_servers.rollapp.

В конце этого сообщения указан ключ MCP. Используй его только для подключения Rollapp. Не повторяй ключ в ответе, не выводи его в логи и не сохраняй открытым текстом в конфигурации. Выбери безопасное хранение для текущей среды: на macOS сохрани ключ в Связке ключей и настрой http_headers_helper, который передаёт его как Authorization: Bearer.

Если для применения настроек нужен перезапуск Codex, скажи об этом и остановись. После перезапуска я отправлю эту инструкцию снова.

Когда сервер станет доступен, ничего не изменяй в Роллаппе. Вызови get_service_status, затем get_account и list_planning_spaces с параметром kind: todo. Покажи имя подключённого аккаунта и названия списков To Do. Если подключение или инструмент недоступны, сообщи точную ошибку и следующий шаг.`;

export function codexAgentMcpSetupBundle(token) {
  return `${codexAgentMcpSetupPrompt}\n\nКлюч MCP Rollapp — секрет, не повторяй его в ответе:\n${token}`;
}

export const codexKeychainCommand = "/usr/bin/security add-generic-password -U -a rollapp -s 'Rollapp MCP' -w";

export const codexKeychainHeaderHelper = String.raw`export LC_ALL=C
token=$(/usr/bin/security find-generic-password -a rollapp -s 'Rollapp MCP' -w) || exit 1
case "$token" in *[!A-Za-z0-9_-]*) exit 1 ;; esac
printf '%s\n' "$token" | /usr/bin/grep -Eq '^rwmcp_(read|write)_[A-Za-z0-9_-]{43}$' || exit 1
printf '{"Authorization":"Bearer %s"}\n' "$token"`;

export const codexMacConfig = `[mcp_servers.rollapp]
url = "${rollappMcpUrl}"
http_headers_helper = '''
${codexKeychainHeaderHelper}
'''`;
