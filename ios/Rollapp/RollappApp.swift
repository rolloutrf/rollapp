import SwiftUI
import UIKit

@MainActor
private enum RollappDevice {
    static var isPad: Bool { UIDevice.current.userInterfaceIdiom == .pad }
    static var name: String { isPad ? "iPad" : "iPhone" }
    static var symbol: String { isPad ? "ipad" : "iphone.gen3.badge.checkmark" }
}

@main
struct RollappApp: App {
    var body: some Scene {
        WindowGroup {
            RollappScreen()
                .tint(.primary)
                .environment(\.locale, Locale(identifier: "ru_RU"))
        }
    }
}

private struct RollappScreen: View {
    @StateObject private var store = RollappStore()
    @State private var showingSignIn = false

    private var isSignedIn: Bool {
        if case .signedIn = store.session { return true }
        return false
    }

    var body: some View {
        Group {
            switch store.session {
            case .checking:
                ProgressView("Открываем Rollapp…")
            case .signedOut:
                signInScreen
            case let .signedIn(account):
                WishlistScreen(account: account).id(account.id)
            case let .failed(message):
                ContentUnavailableView {
                    Label("Не удалось открыть Rollapp", systemImage: "wifi.exclamationmark")
                } description: {
                    Text(message)
                } actions: {
                    Button("Повторить") { Task { await store.refresh() } }
                        .buttonStyle(.borderedProminent)
                        .disabled(store.isRefreshing)
                }
            }
        }
        .environmentObject(store)
        .task { await store.refresh() }
        .sheet(isPresented: $showingSignIn, onDismiss: checkSignIn) {
            RollappSignInScreen()
        }
        .onChange(of: isSignedIn) { _, signedIn in
            if signedIn { showingSignIn = false }
        }
    }

    private var signInScreen: some View {
        ContentUnavailableView {
            VStack(spacing: 16) {
                Image(systemName: "gift.fill")
                    .font(.system(size: 34, weight: .semibold))
                    .foregroundStyle(.tint)
                    .frame(width: 82, height: 82)
                    .background(.primary.opacity(0.12), in: .rect(cornerRadius: 26))
                    .accessibilityHidden(true)
                Text("Rollapp")
                    .font(.largeTitle.bold())
            }
        } description: {
            Text("Подключите \(RollappDevice.name) к своему аккаунту, чтобы открыть все разделы Rollapp.")
        } actions: {
            if #available(iOS 26.0, *) {
                signInButton.buttonStyle(.glassProminent)
            } else {
                signInButton.buttonStyle(.borderedProminent)
            }
        }
    }

    private var signInButton: some View {
        Button("Подключить \(RollappDevice.name)") { showingSignIn = true }
            .controlSize(.large)
    }

    private func checkSignIn() {
        guard !isSignedIn else { return }
        Task { await store.refresh() }
    }
}

private struct RollappSignInScreen: View {
    @Environment(\.dismiss) private var dismiss
    @EnvironmentObject private var store: RollappStore
    @StateObject private var session = RollappSession()
    @State private var checkingSignIn = false

    var body: some View {
        NavigationStack {
            Group {
                switch session.state {
                case .loading:
                    ProgressView("Создаём одноразовый код…")
                case .pairing:
                    pairingCode
                case .verifying:
                    signInVerification
                case .unavailable:
                    ContentUnavailableView {
                        Label("Не удалось войти", systemImage: "wifi.exclamationmark")
                    } description: {
                        Text(session.problem ?? "Попробуйте начать вход снова.")
                    } actions: {
                        Button("Повторить", action: session.load)
                            .buttonStyle(.borderedProminent)
                    }
                }
            }
            .navigationTitle("Вход в Rollapp")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Закрыть", systemImage: "xmark") { dismiss() }
                }
            }
        }
        .onAppear(perform: session.start)
        .task(id: session.state) {
            if session.state == .verifying { await verifySignIn() }
        }
    }

    @ViewBuilder
    private var pairingCode: some View {
        if let pairing = session.pairing {
            ScrollView {
                VStack(spacing: 24) {
                    Image(systemName: RollappDevice.symbol)
                        .font(.system(size: 42, weight: .medium))
                        .frame(width: 88, height: 88)
                        .background(.primary.opacity(0.1), in: .rect(cornerRadius: 28))
                        .accessibilityHidden(true)
                    VStack(spacing: 8) {
                        Text("Подтвердите \(RollappDevice.name)")
                            .font(.title.bold())
                        Text("На другом устройстве откройте Rollapp → Профиль → Приложение iPhone и введите код.")
                            .foregroundStyle(.secondary)
                            .multilineTextAlignment(.center)
                    }
                    Text(pairing.code)
                        .font(.system(size: 28, weight: .semibold, design: .monospaced))
                        .textSelection(.enabled)
                        .accessibilityLabel("Код подключения: \(pairing.code)")
                    Button("Скопировать код", systemImage: "doc.on.doc") {
                        UIPasteboard.general.string = pairing.code
                    }
                    .buttonStyle(.bordered)
                    ProgressView("Ждём подтверждения…")
                    Text("Код одноразовый и действует десять минут. Rollapp не открывает браузер и не передаёт ваш пароль приложению.")
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                        .multilineTextAlignment(.center)
                }
                .frame(maxWidth: 560)
                .padding(24)
                .frame(maxWidth: .infinity)
            }
        } else {
            ProgressView("Создаём одноразовый код…")
        }
    }

    @ViewBuilder
    private var signInVerification: some View {
        if checkingSignIn || store.isRefreshing {
            ProgressView("Проверяем вход…")
        } else {
            switch store.session {
            case .checking, .signedIn:
                ProgressView("Проверяем вход…")
            case let .failed(message):
                ContentUnavailableView {
                    Label("Не удалось проверить вход", systemImage: "wifi.exclamationmark")
                } description: {
                    Text(message)
                } actions: {
                    Button("Повторить") { Task { await verifySignIn() } }
                        .buttonStyle(.borderedProminent)
                }
            case .signedOut:
                ContentUnavailableView {
                    Label("\(RollappDevice.name) не подтверждён", systemImage: "person.crop.circle.badge.exclamationmark")
                } actions: {
                    Button("Получить новый код", action: session.load)
                        .buttonStyle(.borderedProminent)
                }
            }
        }
    }

    private func verifySignIn() async {
        checkingSignIn = true
        defer { checkingSignIn = false }
        await store.refresh()
    }
}
