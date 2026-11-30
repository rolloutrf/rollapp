import SwiftUI
import UIKit

struct NativeMcpKeysScreen: View {
    let accountID: String
    @EnvironmentObject private var store: RollappStore

    @State private var keys: [KeySummary]?
    @State private var loadError: String?
    @State private var actionError: String?
    @State private var attempt = 0
    @State private var allowWrite = false
    @State private var operation: Operation?
    @State private var confirmation: KeySummary?
    @State private var issued: IssuedKey?
    @State private var didCopy = false

    private struct KeyList: Decodable { let keys: [KeySummary] }
    private struct Revocation: Decodable { let ok: Bool }

    private struct KeySummary: Decodable, Identifiable {
        let id: String
        let scope: String?
        let expiresAt: String

        var shortID: String { String(id.suffix(8)) }

        var scopeLabel: String {
            switch scope {
            case "read": "Только чтение"
            case "write": "Чтение и запись"
            default: "Ранее выпущенный ключ"
            }
        }

        var expiryLabel: String {
            nativeProfileTimestamp(expiresAt)?.formatted(.dateTime.day().month(.abbreviated).year()
                .locale(Locale(identifier: "ru_RU"))) ?? expiresAt
        }

        var isValidID: Bool {
            id.range(of: #"^[0-9a-f]{64}$"#, options: .regularExpression) != nil
        }
    }

    private struct IssuedKey: Decodable {
        let summary: KeySummary
        let token: String

        init(from decoder: Decoder) throws {
            summary = try KeySummary(from: decoder)
            token = try decoder.container(keyedBy: CodingKeys.self).decode(String.self, forKey: .token)
        }

        private enum CodingKeys: String, CodingKey { case token }
    }

    private enum Operation: Equatable {
        case issue
        case revoke(String)
    }

    private struct ReadKey: Equatable {
        let attempt: Int
        let hasAccess: Bool
    }

    private var hasAccess: Bool {
        guard case let .signedIn(account) = store.session else { return false }
        return account.id == accountID
    }

    private var busy: Bool { operation != nil || store.isSaving || store.isRefreshing }

    var body: some View {
        ScrollViewReader { scroll in
            NativeProfileSectionSurface(title: "Ключи MCP", identifier: "native-profile-mcp",
                                        busy: operation != nil, showsFooter: hasAccess) {
                if hasAccess {
                    content
                } else {
                    Text("Войдите в Rollapp ещё раз.").font(RollappStyle.font(18))
                }
            } footer: {
                Button(operation == .issue ? "Создаём ключ…" : "Создать ключ", action: issue)
                    .buttonStyle(RollappPageActionStyle(filled: true, stretches: true))
                    .disabled(keys == nil || busy)
                    .accessibilityIdentifier("native-mcp-create")
            }
            .onChange(of: issued?.summary.id) { _, id in
                if let id { scroll.scrollTo("issued-" + id, anchor: .center) }
            }
        }
        .task(id: ReadKey(attempt: attempt, hasAccess: hasAccess)) {
            if hasAccess {
                await reloadKeys()
            } else {
                keys = nil
                issued = nil
                didCopy = false
                confirmation = nil
                allowWrite = false
            }
        }
        .onDisappear {
            issued = nil
            didCopy = false
        }
        .alert("Отозвать ключ MCP?", isPresented: Binding(get: { confirmation != nil }, set: {
            if !$0 { confirmation = nil }
        }), presenting: confirmation) { key in
            Button("Отмена", role: .cancel) {}
            Button("Отозвать ключ …" + key.shortID, role: .destructive) { revoke(key) }
        } message: { key in
            Text("Клиенты с ключом …\(key.shortID) потеряют доступ.")
        }
    }

    private var content: some View {
        VStack(alignment: .leading, spacing: 16) {
            Text("MCP позволяет Codex и другим ассистентам работать с задачами и вишлистами вашего аккаунта Роллапп.")
            if let setup = NativeMcpSetup.bundled {
                NativeMcpSetupGuide(setup: setup)
            }
            if let keys {
                writeScope
                if let actionError {
                    Text(actionError).foregroundStyle(.red).accessibilityIdentifier("native-mcp-action-error")
                }
                if let issued {
                    issuedField(issued).id("issued-" + issued.summary.id)
                }
                keyList(keys)
            } else if let loadError {
                Text(loadError).foregroundStyle(.red).accessibilityIdentifier("native-mcp-load-error")
                Button("Повторить") {
                    self.loadError = nil
                    attempt += 1
                }
                .buttonStyle(RollappPageActionStyle())
                .accessibilityIdentifier("native-mcp-retry")
            } else {
                ProgressView("Загружаем ключи…")
            }
        }
        .font(RollappStyle.font(18))
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Ключи доступа MCP")
    }

    private var writeScope: some View {
        Toggle(isOn: $allowWrite) {
            VStack(alignment: .leading, spacing: 4) {
                Text("Разрешить запись").font(RollappStyle.font(16, weight: 600))
                Text("По умолчанию ключ только для чтения. Запись позволяет менять задачи, добавлять желания и менять их статус.")
                    .font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
            }
        }
        .frame(minHeight: RollappStyle.control)
        .disabled(busy)
        .accessibilityLabel("Разрешить запись")
        .accessibilityIdentifier("native-mcp-allow-write")
    }

    private func issuedField(_ key: IssuedKey) -> some View {
        VStack(alignment: .leading, spacing: RollappStyle.gap) {
            Text("Новый ключ MCP").font(RollappStyle.font(16, weight: 600))
            Text("Кнопка скопирует готовое сообщение агенту с инструкцией и этим ключом.")
                .font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
            Text(verbatim: key.token)
                .font(.system(size: 15, design: .monospaced))
                .textSelection(.enabled)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(12)
                .background(RollappStyle.card, in: .rect(cornerRadius: 14))
                .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(RollappStyle.border))
                .accessibilityIdentifier("native-mcp-issued-value")
            if let setup = NativeMcpSetup.bundled {
                Button("Скопировать ключ и инструкцию") {
                    guard hasAccess, !busy, issued?.summary.id == key.summary.id else { return }
                    UIPasteboard.general.string = setup.codexAgentMcpSetupPrompt
                        + setup.codexAgentMcpKeyPrefix + key.token
                    didCopy = true
                }
                .buttonStyle(RollappPageActionStyle())
                .disabled(busy)
                .accessibilityIdentifier("native-mcp-copy-key")
            }
            if didCopy {
                Text("Ключ и инструкция скопированы").font(RollappStyle.font(13))
                    .foregroundStyle(RollappStyle.muted)
            }
        }
    }

    @ViewBuilder
    private func keyList(_ keys: [KeySummary]) -> some View {
        if keys.isEmpty {
            Text("Активных ключей пока нет.").foregroundStyle(RollappStyle.muted)
        } else {
            VStack(alignment: .leading, spacing: RollappStyle.gap) {
                ForEach(keys) { key in
                    HStack(spacing: RollappStyle.gap) {
                        VStack(alignment: .leading, spacing: 4) {
                            Text("Ключ …" + key.shortID).font(RollappStyle.font(18, weight: 500))
                            Text("\(key.scopeLabel) · до \(key.expiryLabel)")
                                .font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        if key.isValidID {
                            Button { confirmation = key } label: {
                                if operation == .revoke(key.id) {
                                    ProgressView().frame(width: RollappStyle.control, height: RollappStyle.control)
                                } else {
                                    RollappControl(symbol: "trash", destructive: true)
                                }
                            }
                            .buttonStyle(.plain)
                            .disabled(busy)
                            .accessibilityLabel("Отозвать ключ …" + key.shortID)
                            .accessibilityIdentifier("native-mcp-revoke-" + key.shortID)
                        }
                    }
                    .padding(12)
                    .background(RollappStyle.card, in: .rect(cornerRadius: 12))
                    .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(RollappStyle.border))
                }
            }
            .accessibilityElement(children: .contain)
            .accessibilityLabel("Активные ключи")
        }
    }

    private func fetchKeys() async throws -> [KeySummary] {
        let data = try await store.nativeData(path: "/api/mcp/tokens", expectedAccountID: accountID)
        guard let result = try? JSONDecoder().decode(KeyList.self, from: data) else { throw RollappAPIError.invalidResponse }
        return result.keys
    }

    private func reloadKeys() async {
        do {
            let latest = try await fetchKeys()
            guard !Task.isCancelled, hasAccess else { return }
            keys = latest
            loadError = nil
        } catch {
            guard !Task.isCancelled, hasAccess else { return }
            loadError = error.localizedDescription
        }
    }

    private func issue() {
        guard hasAccess, keys != nil, !busy else { return }
        let scope = allowWrite ? "write" : "read"
        operation = .issue
        actionError = nil
        Task {
            defer { operation = nil }
            do {
                let data = try await store.nativeJSON(path: "/api/mcp/tokens", method: "POST",
                                                       object: ["scope": scope], expectedAccountID: accountID)
                guard let key = try? JSONDecoder().decode(IssuedKey.self, from: data),
                      key.summary.isValidID, key.summary.scope == scope,
                      key.token.range(of: "^rwmcp_\(scope)_[A-Za-z0-9_-]{43}$", options: .regularExpression) != nil
                else { throw RollappAPIError.invalidResponse }
                guard hasAccess else { return }
                keys?.removeAll { $0.id == key.summary.id }
                keys?.insert(key.summary, at: 0)
                issued = key
                allowWrite = false
                didCopy = false
            } catch {
                guard hasAccess else { return }
                actionError = error.localizedDescription
                await reconcile()
            }
        }
    }

    private func revoke(_ key: KeySummary) {
        guard hasAccess, key.isValidID, keys?.contains(where: { $0.id == key.id }) == true, !busy else { return }
        operation = .revoke(key.id)
        actionError = nil
        Task {
            defer { operation = nil }
            do {
                let data = try await store.nativeJSON(path: "/api/mcp/tokens/" + key.id, method: "DELETE",
                                                       object: nil, expectedAccountID: accountID)
                guard (try? JSONDecoder().decode(Revocation.self, from: data).ok) == true else {
                    throw RollappAPIError.invalidResponse
                }
                guard hasAccess else { return }
                keys?.removeAll { $0.id == key.id }
                clearIssuedIfRevoked()
            } catch {
                guard hasAccess else { return }
                actionError = error.localizedDescription
                await reconcile()
            }
        }
    }

    private func reconcile() async {
        guard let latest = try? await fetchKeys(), hasAccess else { return }
        keys = latest
        clearIssuedIfRevoked()
    }

    private func clearIssuedIfRevoked() {
        if let issued, keys?.contains(where: { $0.id == issued.summary.id }) == false {
            self.issued = nil
            didCopy = false
        }
    }
}

private struct NativeMcpSetup: Decodable {
    let rollappMcpUrl: String
    let codexAgentMcpSetupPrompt: String
    let codexAgentMcpKeyPrefix: String
    let codexKeychainCommand: String
    let codexKeychainHeaderHelper: String
    let codexTerminalCommands: String
    let codexDocsUrl: String

    static let bundled: Self? = {
        guard let url = Bundle.main.url(forResource: "mcp-setup", withExtension: "json"),
              let data = try? Data(contentsOf: url) else { return nil }
        return try? JSONDecoder().decode(Self.self, from: data)
    }()

    var macConfig: String {
        """
        [mcp_servers.rollapp]
        url = "\(rollappMcpUrl)"
        http_headers_helper = '''
        \(codexKeychainHeaderHelper)
        '''
        """
    }
}

private struct NativeMcpSetupGuide: View {
    let setup: NativeMcpSetup
    @State private var copiedConfig = false
    @State private var copiedDocs = false

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            VStack(alignment: .leading, spacing: RollappStyle.gap) {
                heading("Как подключить")
                step(1, "Нажмите «Создать ключ». Полный ключ показывается только при создании и действует 30 дней.")
                step(2, "Скопируйте ключ и инструкцию и отправьте агенту весь текст одним сообщением. В других клиентах добавьте сервер Streamable HTTP по адресу https://роллапп.рф/mcp с ключом в поле Bearer token.")
                step(3, "Если агент попросит перезапустить Codex, полностью закройте приложение, откройте новый чат и отправьте инструкцию ещё раз. Агент проверит подключение, не изменяя данные.")
            }
            VStack(alignment: .leading, spacing: RollappStyle.gap) {
                heading("Инструкция для агента")
                Text("После создания ключа кнопка добавит его в конец текста. Отправляйте скопированное сообщение только доверенному агенту, который настраивает Codex на этом компьютере.")
                Text(verbatim: setup.codexAgentMcpSetupPrompt).textSelection(.enabled)
                    .accessibilityIdentifier("native-mcp-agent-instruction")
            }
            VStack(alignment: .leading, spacing: 0) {
                DisclosureGroup {
                    VStack(alignment: .leading, spacing: 12) {
                        step(1, "В Терминале выполните команду и вставьте ключ в скрытый запрос пароля.")
                        code(setup.codexKeychainCommand, identifier: "native-mcp-keychain-command")
                        step(2, "Добавьте этот блок в ~/.codex/config.toml. Если раздел [mcp_servers.rollapp] уже есть, замените его.")
                        code(setup.macConfig, identifier: "native-mcp-mac-config")
                        Button("Скопировать конфигурацию") {
                            UIPasteboard.general.string = setup.macConfig
                            copiedConfig = true
                        }
                        .buttonStyle(RollappPageActionStyle())
                        .accessibilityIdentifier("native-mcp-copy-config")
                        if copiedConfig { copyFeedback("Конфигурация скопирована") }
                        step(3, "Полностью закройте Codex через ⌘Q и откройте заново. Если macOS запросит доступ к записи Rollapp MCP в Связке ключей, разрешите её чтение.")
                    }
                    .padding(.bottom, 12)
                } label: {
                    Text("Codex на Mac").frame(minHeight: RollappStyle.control)
                }
                Divider()
                DisclosureGroup {
                    VStack(alignment: .leading, spacing: 12) {
                        Text("Выполните первую строку отдельно. Вставьте ключ и нажмите Enter. Затем выполните остальные строки и запустите Codex в том же терминале.")
                        code(setup.codexTerminalCommands, identifier: "native-mcp-terminal-command")
                        Button("Скопировать адрес инструкции Codex") {
                            UIPasteboard.general.string = setup.codexDocsUrl
                            copiedDocs = true
                        }
                        .buttonStyle(RollappPageActionStyle())
                        if copiedDocs { copyFeedback("Адрес инструкции скопирован") }
                    }
                    .padding(.bottom, 12)
                } label: {
                    Text("Codex в терминале").frame(minHeight: RollappStyle.control)
                }
            }
        }
        .tint(RollappStyle.foreground)
    }

    private func heading(_ title: String) -> some View {
        Text(title).font(RollappStyle.font(20, weight: 600)).accessibilityAddTraits(.isHeader)
    }

    private func step(_ number: Int, _ text: String) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: RollappStyle.gap) {
            Text("\(number).").foregroundStyle(RollappStyle.muted)
            Text(text).frame(maxWidth: .infinity, alignment: .leading)
        }
        .accessibilityElement(children: .combine)
    }

    private func code(_ text: String, identifier: String) -> some View {
        Text(verbatim: text)
            .font(.system(size: 14, design: .monospaced))
            .textSelection(.enabled)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(12)
            .background(RollappStyle.card, in: .rect(cornerRadius: 12))
            .accessibilityIdentifier(identifier)
    }

    private func copyFeedback(_ text: String) -> some View {
        Text(text).font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
    }
}
