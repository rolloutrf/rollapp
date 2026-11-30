import SwiftUI

private struct NativeYandexConfiguration: Decodable {
    let enabled: Bool
    let diskSyncEnabled: Bool?
    let diskBackupEnabled: Bool?
    let diskProfileEnabled: Bool?
}

private struct NativeDiskSync: Decodable {
    let connected: Bool
    let hasNotes: Bool
    let enabled: Bool
    let pending: Bool
    let running: Bool
    let lastCompletedAt: String?
    let error: String?

    var needsConnection: Bool { !connected || error == "reconnect" }

    var message: String? {
        switch error {
        case "reconnect": "Доступ к Яндекс Диску нужно подтвердить снова."
        case "space": "На Яндекс Диске закончилось место."
        case "folder": "Ограничьте общий доступ к папке приложения и архиву, затем повторите обновление."
        case "failed": "Не удалось обновить архив. Rollapp повторит попытку автоматически."
        default: nil
        }
    }
}

struct NativeDiskConnection: Decodable {
    let enabled: Bool
    let connected: Bool
}

struct NativeDiskProfile: Decodable {
    static let path = "/api/me/disk-profile"

    let active: Bool
    let enabled: Bool
    let connected: Bool
    let available: Bool
}

struct NativeYandexSettings: View {
    @EnvironmentObject private var store: RollappStore
    @Environment(\.scenePhase) private var scenePhase
    let accountID: String
    let profileChanged: Bool

    @State private var configuration: NativeYandexConfiguration?
    @State private var connection: NativeDiskConnection?
    @State private var sync: NativeDiskSync?
    @State private var diskProfile: NativeDiskProfile?
    @State private var settingsError: String?
    @State private var syncError: String?
    @State private var profileError: String?
    @State private var actionError: String?
    @State private var busy = false
    @State private var loading = false
    @State private var showingNotes = false
    @State private var reload = 0

    private static let syncPath = "/api/me/disk-sync"

    private enum Action: String { case enable, refresh, disable }

    private struct Poll: Equatable {
        let enabled: Bool
        let revision: Int
    }

    private var account: RollappAccount? {
        guard case let .signedIn(account) = store.session, account.id == accountID else { return nil }
        return account
    }

    private var usesSync: Bool { configuration?.diskSyncEnabled == true }
    private var disabled: Bool { account == nil || busy || loading || profileChanged || store.isSaving || store.isRefreshing }
    private var poll: Poll {
        .init(enabled: usesSync && !profileChanged && !busy && !loading && !showingNotes && scenePhase == .active,
              revision: reload)
    }

    var body: some View {
        NativeProfileSectionSurface(title: "Yandex ID", identifier: "native-yandex-settings", busy: busy,
                                    showsFooter: showsActions) {
            identityCard
            if profileChanged {
                Text("Сохраните или отмените изменения профиля перед настройкой синхронизации.")
                    .foregroundStyle(RollappStyle.muted)
            } else {
                if usesSync { syncCard }
                else if connection?.enabled == true { notesButton("Личные заметки на Диске") }
                if diskProfile?.active == true || diskProfile?.enabled == true || profileError != nil { profileCard }
            }
        } footer: {
            actions
        }
        .font(RollappStyle.font(18))
        .task { await loadSettings() }
        .task(id: poll) { await pollSync() }
        .fullScreenCover(isPresented: $showingNotes) {
            NativeDiskNoteScreen(accountID: accountID)
        }
    }

    private var identityCard: some View {
        VStack(alignment: .leading, spacing: 12) {
            if account?.hasYandex == true {
                HStack(alignment: .top, spacing: 12) {
                    Text("Подключён к аккаунту — можно входить без пароля.")
                        .foregroundStyle(RollappStyle.muted)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    Text("Подключён").font(RollappStyle.font(13, weight: 600))
                        .padding(.horizontal, 8).padding(.vertical, 4)
                        .background(RollappStyle.secondary, in: Capsule())
                        .accessibilityIdentifier("native-yandex-linked")
                }
            } else if configuration?.enabled == true {
                Text("Yandex ID ещё не подключён к аккаунту.").foregroundStyle(RollappStyle.muted)
                Text("Разрешение на подключение выдаётся в Yandex ID. Rollapp проверит статус этого аккаунта после подключения.")
            } else if configuration?.enabled == false {
                Text("Подключение Yandex ID сейчас недоступно.")
            } else if settingsError == nil {
                ProgressView("Проверяем доступность Yandex ID…")
            }
            if configuration?.diskBackupEnabled == true {
                Text("При подтверждении доступа к Диску Rollapp сохранит копию данных и загруженных файлов в папку ROLLAPP.")
            }
            if let settingsError { Text(settingsError).foregroundStyle(.red) }
        }
        .modifier(NativeYandexCard())
    }

    private var syncCard: some View {
        VStack(alignment: .leading, spacing: 12) {
            heading("Синхронизация копии")
            Text("Rollapp обновляет полный архив данных и загруженных файлов в папке приложения на Яндекс Диске каждый час.")
            if syncError == nil {
                Text(syncStatus).foregroundStyle(RollappStyle.muted)
                    .accessibilityIdentifier("native-yandex-sync-status")
            }
            if let date = nativeProfileTimestamp(sync?.lastCompletedAt) {
                Text("Последняя копия \(date.formatted(.dateTime.day().month().year().hour().minute().locale(Locale(identifier: "ru_RU"))))")
                    .foregroundStyle(RollappStyle.muted)
            }
            if sync?.connected == false {
                Text("Сначала подтвердите доступ к папке Rollapp на Яндекс Диске в Yandex ID.")
            }
            if let message = actionError ?? syncError ?? sync?.message { Text(message).foregroundStyle(.red) }
            if sync?.hasNotes == true { notesButton("Открыть личные заметки") }
        }
        .modifier(NativeYandexCard())
    }

    private var profileCard: some View {
        VStack(alignment: .leading, spacing: 12) {
            heading("Профиль на Яндекс Диске")
            if let diskProfile {
                if diskProfile.active {
                    if diskProfile.available {
                        Text("Профиль хранится на Яндекс Диске.")
                    } else {
                        Text("Профиль на Диске недоступен. Показана последняя сохранённая версия. Проверьте подключение Диска или восстановите файл профиля.")
                            .foregroundStyle(.red)
                    }
                } else if diskProfile.connected {
                    Text("Rollapp сохранит имя, адрес профиля, описание, дату рождения, ссылку на фото и внешние вишлисты в папке приложения на вашем Диске.")
                    Button("Хранить на Диске") { Task { await storeProfile() } }
                        .buttonStyle(RollappPageActionStyle())
                        .disabled(disabled)
                        .accessibilityLabel("Хранить профиль на Диске")
                } else {
                    Text("Сначала подключите Диск в разделе «Личные заметки на Диске».")
                }
            }
            if let profileError { Text(profileError).foregroundStyle(.red) }
        }
        .modifier(NativeYandexCard())
    }

    private var syncStatus: String {
        guard let sync else { return "Проверяем синхронизацию…" }
        if sync.pending { return "Обновляем копию…" }
        return sync.enabled ? "Автоматическое обновление включено." : "Автоматическое обновление выключено."
    }

    private var showsActions: Bool {
        !profileChanged && (settingsError != nil || syncError != nil || profileError != nil || sync != nil || account?.hasYandex != true)
    }

    @ViewBuilder private var actions: some View {
        if settingsError != nil || syncError != nil || (profileError != nil && diskProfile == nil) {
            Button("Повторить") { Task { await loadSettings() } }
                .buttonStyle(RollappPageActionStyle(stretches: true)).disabled(disabled)
        } else if let sync {
            if sync.needsConnection {
                Button("Проверить подключение") { Task { await checkConnection() } }
                    .buttonStyle(RollappPageActionStyle(stretches: true)).disabled(disabled)
            } else {
                Button(sync.enabled ? "Обновить сейчас" : "Включить синхронизацию") {
                    Task { await changeSync(sync.enabled ? .refresh : .enable) }
                }
                .buttonStyle(RollappPageActionStyle(filled: true, stretches: true))
                .disabled(disabled || sync.pending || sync.running)
                .accessibilityIdentifier("native-yandex-sync-primary")
            }
            if sync.enabled {
                Button { Task { await changeSync(.disable) } } label: { RollappControl(symbol: "power") }
                    .buttonStyle(.plain).disabled(disabled || sync.running)
                    .accessibilityLabel("Выключить синхронизацию")
            }
        } else if account?.hasYandex != true {
            Button("Проверить подключение") { Task { await checkConnection() } }
                .buttonStyle(RollappPageActionStyle(stretches: true)).disabled(disabled)
        }
    }

    private func heading(_ title: String) -> some View {
        Text(title).font(RollappStyle.font(18, weight: 600)).accessibilityAddTraits(.isHeader)
    }

    private func notesButton(_ title: String) -> some View {
        Button(title) { showingNotes = true }
            .buttonStyle(RollappPageActionStyle())
            .disabled(disabled)
            .accessibilityIdentifier("native-yandex-notes")
    }

    private func loadSettings() async {
        guard !loading, account != nil else { return }
        loading = true
        settingsError = nil
        syncError = nil
        profileError = nil
        defer { loading = false; reload += 1 }
        do {
            let config: NativeYandexConfiguration = try await fetch("/api/auth/yandex/config")
            configuration = config
            guard !profileChanged else { return }
            if config.diskSyncEnabled != true {
                sync = nil
                connection = try await fetch("/api/private-notes/connection")
            }
            if config.diskProfileEnabled == true || account?.diskProfile == true {
                do { diskProfile = try await fetch(NativeDiskProfile.path) }
                catch is CancellationError { return }
                catch { profileError = error.localizedDescription }
            }
        } catch is CancellationError { return }
        catch { settingsError = error.localizedDescription }
    }

    private func pollSync() async {
        guard poll.enabled else { return }
        while !Task.isCancelled {
            do {
                let current: NativeDiskSync = try await fetch(Self.syncPath)
                try Task.checkCancellation()
                sync = current
                syncError = nil
                try await Task.sleep(for: current.pending ? .milliseconds(2500) : .seconds(15))
            } catch is CancellationError { return }
            catch { syncError = error.localizedDescription; return }
        }
    }

    private func changeSync(_ action: Action) async {
        guard !disabled, let previous = sync else { return }
        busy = true
        actionError = nil
        defer { busy = false; reload += 1 }
        do {
            let data = try await store.nativeJSON(path: Self.syncPath, method: "POST",
                object: ["ownerId": accountID, "action": action.rawValue], expectedAccountID: accountID)
            sync = try JSONDecoder().decode(NativeDiskSync.self, from: data)
        } catch is CancellationError { return }
        catch {
            if let current: NativeDiskSync = try? await fetch(Self.syncPath) {
                sync = current
                switch action {
                case .enable where current.enabled, .disable where !current.enabled:
                    return
                case .refresh where current.pending || current.lastCompletedAt != previous.lastCompletedAt:
                    return
                default: break
                }
            }
            actionError = error.localizedDescription
        }
    }

    private func checkConnection() async {
        guard !disabled else { return }
        busy = true
        defer { busy = false }
        await store.refresh()
        await loadSettings()
    }

    private func storeProfile() async {
        guard !disabled else { return }
        busy = true
        profileError = nil
        defer { busy = false }
        do {
            try await store.activateNativeDiskProfile(accountID: accountID)
            diskProfile = try await fetch(NativeDiskProfile.path)
        } catch is CancellationError { return }
        catch {
            if let current: NativeDiskProfile = try? await fetch(NativeDiskProfile.path), current.active {
                diskProfile = current
                await store.refresh()
            } else {
                profileError = error.localizedDescription
            }
        }
    }

    private func fetch<Value: Decodable>(_ path: String) async throws -> Value {
        let data = try await store.nativeData(path: path, expectedAccountID: accountID)
        return try JSONDecoder().decode(Value.self, from: data)
    }
}

private struct NativeYandexCard: ViewModifier {
    func body(content: Content) -> some View {
        content.padding(12)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(RollappStyle.card, in: RoundedRectangle(cornerRadius: 12))
            .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(RollappStyle.border).allowsHitTesting(false))
    }
}
