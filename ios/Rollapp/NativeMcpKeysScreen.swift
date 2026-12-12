import SwiftUI
import UIKit

struct NativeMcpKeysScreen: View {
    let accountID: String
    @EnvironmentObject private var store: RollappStore

    @State private var useLink = true
    private var serverURL: String { NativeMcpSetup.bundled?.rollappMcpUrl ?? "https://xn--80avakiab.xn--p1ai/mcp" }

    @State private var keys: [KeySummary]?
    @State private var loadError: String?
    @State private var actionError: String?
    @State private var attempt = 0
    @State private var allowWrite = false
    @State private var operation: Operation?
    @State private var confirmation: KeySummary?
    @State private var issued: IssuedKey?
    @State private var copied = ""
    @State private var showToken = false
    @State private var allSections = false

    private struct KeyList: Decodable { let keys: [KeySummary] }
    private struct Revocation: Decodable { let ok: Bool }

    private struct KeySummary: Decodable, Identifiable {
        let id: String
        let scope: String?
        let access: String?
        let clientHost: String?
        var revokeLabel: String { clientHost.map { "Отключить " + $0 } ?? "Отозвать ключ …" + shortID }

        var accessLabel: String {
            switch access {
            case "all": "Все разделы"
            case "workspace": "Планирование и вишлист"
            default: "Задачи и вишлист"
            }
        }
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
            NativeProfileSectionSurface(title: "Подключения MCP", identifier: "native-profile-mcp",
                                        busy: operation != nil, showsFooter: hasAccess) {
                if hasAccess {
                    content
                } else {
                    Text("Войдите в Rollapp ещё раз.").font(RollappStyle.font(18))
                }
            } footer: {
                Button(useLink ? "Скопировать ссылку" : issued != nil ? "Готово" : operation == .issue ? "Создаём ключ…" : "Создать ключ") {
                    if useLink {
                        UIPasteboard.general.string = serverURL
                        copied = "Ссылка скопирована"
                    } else if issued == nil { issue() }
                    else { clearIssued() }
                }
                    .buttonStyle(RollappPageActionStyle(filled: true, stretches: true))
                    .disabled(keys == nil || busy)
                    .accessibilityIdentifier(useLink ? "native-mcp-copy-url" : "native-mcp-create")
            }
            .onChange(of: issued?.summary.id) { _, id in
                if let id { scroll.scrollTo("issued-" + id, anchor: .top) }
            }
        }
        .task(id: ReadKey(attempt: attempt, hasAccess: hasAccess)) {
            if hasAccess {
                await reloadKeys()
            } else {
                keys = nil
                clearIssued()
                confirmation = nil
                allowWrite = false
                allSections = false
            }
        }
        .onDisappear {
            clearIssued()
        }
        .alert(confirmation?.clientHost == nil ? "Отозвать ключ MCP?" : "Отключить приложение?", isPresented: Binding(get: { confirmation != nil }, set: {
            if !$0 { confirmation = nil }
        }), presenting: confirmation) { key in
            Button("Отмена", role: .cancel) {}
            Button(key.revokeLabel, role: .destructive) { revoke(key) }
        } message: { key in
            Text(key.clientHost.map { $0 + " потеряет доступ к Rollapp." } ?? "Клиенты с ключом …\(key.shortID) потеряют доступ.")
        }
    }

    private var content: some View {
        VStack(alignment: .leading, spacing: 16) {
            if let keys {
                if issued == nil {
                    Picker("Способ подключения", selection: $useLink) {
                        Text("По ссылке").tag(true)
                        Text("По ключу").tag(false)
                    }
                    .pickerStyle(.segmented)
                    .disabled(busy)
                    .onChange(of: useLink) { _, _ in
                        copied = ""
                        actionError = nil
                    }
                    if useLink {
                        Text(verbatim: serverURL).textSelection(.enabled).font(RollappStyle.font(15))
                        Text("Добавьте сервер MCP в клиенте, вставьте ссылку и выберите OAuth. Войдите в Rollapp и подтвердите доступ.")
                        if !copied.isEmpty { Text(copied).foregroundStyle(RollappStyle.muted) }
                    } else {
                        Text("Создайте ключ на 30 дней для своего ИИ-клиента. Он сможет читать задачи, заметки, календарь и вишлист.")
                        writeScope
                        Toggle(isOn: $allSections) {
                            VStack(alignment: .leading, spacing: 4) {
                                Text("Все разделы").font(RollappStyle.font(16, weight: 600))
                                Text("Также откроет личные документы, контакты, переписку, обучение, здоровье, оповещения и просмотр финансов.")
                                    .font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
                            }
                        }
                        .disabled(busy)
                        .accessibilityIdentifier("native-mcp-all")
                    }
                }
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
                ProgressView("Загружаем подключения…")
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
                Text("Клиент сможет создавать и изменять записи.")
                    .font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
            }
        }
        .frame(minHeight: RollappStyle.control)
        .disabled(busy)
        .accessibilityLabel("Разрешить запись")
        .accessibilityIdentifier("native-mcp-allow-write")
    }

    private func clearIssued() {
        issued = nil
        showToken = false
        copied = ""
    }

    private func issuedField(_ key: IssuedKey) -> some View {
        VStack(alignment: .leading, spacing: RollappStyle.gap) {
            Text("Ключ готов · " + key.summary.scopeLabel).font(RollappStyle.font(18, weight: 600))
            Text("В настройках MCP добавьте сервер Rollapp и выберите Streamable HTTP.")
            let setup = NativeMcpSetup.bundled
            let address = serverURL
            Text("1. Адрес сервера").font(RollappStyle.font(16, weight: 600))
            Text(verbatim: address).textSelection(.enabled).font(RollappStyle.font(15))
            Button("Скопировать адрес") {
                guard hasAccess, !busy, issued?.summary.id == key.summary.id else { return }
                UIPasteboard.general.string = address
                copied = "Адрес скопирован"
            }.buttonStyle(RollappPageActionStyle())
            Text("2. Ключ для поля Bearer token").font(RollappStyle.font(16, weight: 600))
            Text("Сохраните ключ сейчас. После закрытия он будет скрыт.")
                .font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
            if showToken {
                Text(verbatim: key.token).textSelection(.enabled).privacySensitive()
                    .font(.system(size: 15, design: .monospaced))
                    .accessibilityIdentifier("native-mcp-issued-value")
            }
            Button("Скопировать ключ") {
                guard hasAccess, !busy, issued?.summary.id == key.summary.id else { return }
                UIPasteboard.general.string = key.token
                copied = "Ключ скопирован"
            }
            .buttonStyle(RollappPageActionStyle())
            .accessibilityIdentifier("native-mcp-copy-key")
            Button(showToken ? "Скрыть ключ" : "Показать ключ") { showToken.toggle() }
                .buttonStyle(RollappPageActionStyle())
            Text("3. Проверьте подключение").font(RollappStyle.font(16, weight: 600))
            Text("Спросите «Какие у меня заметки в Rollapp?»")
            if key.summary.scope == "write" { Text("Затем попробуйте «Создай заметку „Идеи“».") }
            if let setup {
                DisclosureGroup("Настроить через ассистента") {
                    Text("Сообщение содержит ключ. Передайте его только доверенному помощнику, который умеет настраивать MCP.")
                    Button("Скопировать ключ и инструкцию") {
                        guard hasAccess, !busy, issued?.summary.id == key.summary.id else { return }
                        UIPasteboard.general.string = setup.agentInstruction + setup.keyPrefix + key.token
                        copied = "Ключ и инструкция скопированы"
                    }
                    .buttonStyle(RollappPageActionStyle())
                    .accessibilityIdentifier("native-mcp-copy-bundle")
                }
            }
            if !copied.isEmpty { Text(copied).font(RollappStyle.font(13)) }
        }
        .disabled(busy)
    }

    @ViewBuilder
    private func keyList(_ keys: [KeySummary]) -> some View {
        if keys.isEmpty {
            Text("Активных подключений пока нет.").foregroundStyle(RollappStyle.muted)
        } else {
            VStack(alignment: .leading, spacing: RollappStyle.gap) {
                ForEach(keys) { key in
                    HStack(spacing: RollappStyle.gap) {
                        VStack(alignment: .leading, spacing: 4) {
                            Text(key.clientHost.map { $0 + " · OAuth" } ?? "Ключ …" + key.shortID).font(RollappStyle.font(18, weight: 500))
                            Text(key.accessLabel).font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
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
                            .accessibilityLabel(key.revokeLabel)
                            .accessibilityIdentifier("native-mcp-revoke-" + key.shortID)
                        }
                    }
                    .padding(12)
                    .background(RollappStyle.card, in: .rect(cornerRadius: 12))
                    .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(RollappStyle.border))
                }
            }
            .accessibilityElement(children: .contain)
            .accessibilityLabel("Активные подключения")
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
        let access = allSections ? "all" : "workspace"
        operation = .issue
        actionError = nil
        Task {
            defer { operation = nil }
            do {
                let data = try await store.nativeJSON(path: "/api/mcp/tokens", method: "POST",
                                                       object: ["scope": scope, "access": access], expectedAccountID: accountID)
                guard let key = try? JSONDecoder().decode(IssuedKey.self, from: data),
                      key.summary.isValidID, key.summary.scope == scope, key.summary.access == access,
                      key.token.range(of: "^rwmcp_\(scope)_[A-Za-z0-9_-]{43}$", options: .regularExpression) != nil
                else { throw RollappAPIError.invalidResponse }
                guard hasAccess else { return }
                keys?.removeAll { $0.id == key.summary.id }
                keys?.insert(key.summary, at: 0)
                issued = key
                allowWrite = false
                allSections = false
                copied = ""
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
            clearIssued()
        }
    }
}

private struct NativeMcpSetup: Decodable {
    let rollappMcpUrl: String
    let agentInstruction: String
    let keyPrefix: String

    static let bundled: Self? = {
        guard let url = Bundle.main.url(forResource: "mcp-setup", withExtension: "json"),
              let data = try? Data(contentsOf: url) else { return nil }
        return try? JSONDecoder().decode(Self.self, from: data)
    }()
}
