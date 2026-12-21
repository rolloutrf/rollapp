import SwiftUI
import UIKit

private struct RollappOpenLinkKey: EnvironmentKey {
    static let defaultValue: (() -> Void)? = nil
}

extension EnvironmentValues {
    var rollappOpenLink: (() -> Void)? {
        get { self[RollappOpenLinkKey.self] }
        set { self[RollappOpenLinkKey.self] = newValue }
    }
}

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
                .font(RollappStyle.font(18))
                .tint(.primary)
                .environment(\.locale, Locale(identifier: "ru_RU"))
        }
    }
}

private struct RollappScreen: View {
    @Environment(\.scenePhase) private var scenePhase
    @StateObject private var store = RollappStore()
    @StateObject private var calendarSync = NativeCalendarSync()
    @StateObject private var friendLocation = NativeFriendLocation()
    @State private var onlineAccount: String?
    @State private var showingSignIn = false
    @State private var information: NativeAppInformation.Page?
    @State private var enteringLink = false
    @State private var linkAddress = ""
    @State private var publicLink: NativeDocumentDestination?
    @State private var signedInLink: NativeDocumentDestination?
    @State private var pendingLink: NativeDocumentDestination?
    @State private var linkError: String?

    private var isSignedIn: Bool {
        if case .signedIn = store.session { return true }
        return false
    }

    private enum LinkSession: Equatable { case checking, guest, account(String) }

    private var linkSession: LinkSession {
        switch store.session {
        case .checking: .checking
        case .signedOut, .failed: .guest
        case let .signedIn(account): .account(account.id)
        }
    }

    private var foregroundAccountID: String? {
        guard scenePhase == .active, case let .signedIn(account) = store.session else { return nil }
        return account.id
    }

    private struct FriendLocationScope: Equatable {
        let accountID: String?
        let foreground: Bool
    }

    private var friendLocationScope: FriendLocationScope {
        let accountID: String?
        if case let .signedIn(account) = store.session, account.friendMapLocationEnabled == true { accountID = account.id }
        else { accountID = nil }
        return .init(accountID: accountID, foreground: scenePhase == .active)
    }

    var body: some View {
        ZStack {
            switch store.session {
            case .checking:
                ProgressView("Открываем Rollapp…")
            case .signedOut:
                signInScreen
            case let .signedIn(account):
                WishlistScreen(account: account, incomingLink: $signedInLink)
                    .environment(\.rollappOnlineAccount, onlineAccount).id(account.id)
            case let .failed(message):
                ContentUnavailableView {
                    Label("Не удалось открыть Rollapp", systemImage: "wifi.exclamationmark")
                } description: {
                    Text(message)
                } actions: {
                    Button("Повторить") { Task { await store.refresh() } }
                        .buttonStyle(RollappPageActionStyle(filled: true))
                        .disabled(store.isRefreshing)
                }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(RollappStyle.background.ignoresSafeArea())
        .foregroundStyle(RollappStyle.foreground)
        .preferredColorScheme(.dark)
        .task { await store.refresh() }
        .task(id: foregroundAccountID) {
            onlineAccount = nil
            guard let id = foregroundAccountID else { return }
            while !Task.isCancelled {
                let online = await store.reportPresence(accountID: id)
                guard !Task.isCancelled, foregroundAccountID == id else { return }
                onlineAccount = online ? id : nil
                try? await Task.sleep(for: .seconds(15))
            }
        }
        .task(id: friendLocationScope) { [friendLocationScope] in
            await friendLocation.observe(accountID: friendLocationScope.accountID,
                                         foreground: friendLocationScope.foreground, store: store)
        }
        .task(id: foregroundAccountID) {
            let accountID = foregroundAccountID
            calendarSync.setActiveAccount(accountID)
            guard let accountID else { return }
            while !Task.isCancelled {
                await calendarSync.updateAutomatically(accountID: accountID, store: store)
                try? await Task.sleep(for: .seconds(300))
            }
        }
        .onReceive(calendarSync.changes) { _ in
            guard let accountID = foregroundAccountID else { return }
            Task { await calendarSync.updateAutomatically(accountID: accountID, store: store) }
        }
        .sheet(isPresented: $showingSignIn, onDismiss: finishSignIn) {
            RollappSignInScreen()
        }
        .sheet(item: $information) { page in
            GeometryReader { geometry in
                NativeAppInformation(page: page)
                    .environment(\.rollappTemporalFieldLayout,
                                 .init(compact: geometry.size.width < 768, viewport: geometry.frame(in: .global)))
            }
        }
        .modifier(NativeDocumentDestinationPresenter(destination: $publicLink, returnLabel: "Назад"))
        .alert("Открыть ссылку Rollapp", isPresented: $enteringLink) {
            TextField("Вставьте ссылку Rollapp", text: $linkAddress)
                .textInputAutocapitalization(.never).autocorrectionDisabled().keyboardType(.URL)
                .accessibilityIdentifier("native-rollapp-link-address")
            Button("Открыть") { openLink(linkAddress, reportInvalid: true) }.disabled(linkAddress.trimmed.isEmpty)
            Button("Отмена", role: .cancel) {}
        }
        .rollappError($linkError)
        .onContinueUserActivity(NSUserActivityTypeBrowsingWeb) { activity in
            if let address = activity.webpageURL?.absoluteString { openLink(address) }
        }
        .onOpenURL { url in openLink(url.absoluteString) }
        .onChange(of: linkSession) { previous, next in
            if case .account = previous { signedInLink = nil }
            switch next {
            case .account:
                if showingSignIn { showingSignIn = false }
                else { resumeLink() }
            case .guest:
                if pendingLink != nil { showingSignIn = true }
            case .checking: break
            }
        }
        .environmentObject(store)
        .environmentObject(calendarSync)
        .environmentObject(friendLocation)
        .environment(\.rollappOpenLink, enterLink)
    }

    private var signInScreen: some View {
        GeometryReader { geometry in
            let width = geometry.size.width
            ScrollView {
                VStack(alignment: .leading, spacing: 24) {
                    VStack(alignment: .leading, spacing: 8) {
                        Text("С возвращением".uppercased())
                            .font(RollappStyle.font(13, weight: 600)).tracking(1.04)
                            .foregroundStyle(RollappStyle.primary)
                            .padding(.bottom, 8)
                        Text("Войти в Rollapp")
                            .font(RollappStyle.font(width <= 560 ? 34 : 42, weight: 570))
                            .tracking(width <= 560 ? -1.53 : -1.89)
                            .accessibilityAddTraits(.isHeader)
                        Text("Подключите \(RollappDevice.name) к своему аккаунту Rollapp по одноразовому коду.")
                            .font(RollappStyle.font(18)).lineSpacing(6)
                            .foregroundStyle(RollappStyle.muted)
                    }
                    Button { showingSignIn = true } label: {
                        Text("Подключить \(RollappDevice.name)")
                            .font(RollappStyle.font(16, weight: 650))
                            .frame(maxWidth: .infinity, minHeight: 56)
                            .foregroundStyle(.black)
                            .background(.white, in: RoundedRectangle(cornerRadius: 14))
                    }
                    .buttonStyle(.plain)
                    VStack(spacing: 0) {
                        ForEach(NativeAppInformation.Page.allCases) { page in
                            Button { information = page } label: {
                                Text(page.label)
                                    .font(RollappStyle.font(13))
                                    .foregroundStyle(RollappStyle.muted)
                                    .frame(maxWidth: .infinity, minHeight: RollappStyle.control)
                                    .contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                            .accessibilityIdentifier("sign-in-" + page.rawValue)
                        }
                    }
                }
                .frame(maxWidth: 448, alignment: .leading)
                .padding(.horizontal, RollappStyle.inset(width))
                .padding(.top, 80)
                .padding(.bottom, 24)
                .frame(maxWidth: .infinity, minHeight: geometry.size.height)
            }
            .scrollBounceBehavior(.basedOnSize)
            .overlay(alignment: .top) {
                HStack {
                    Image("RollappMark").resizable().scaledToFit()
                        .frame(width: 34, height: 34)
                        .accessibilityHidden(true)
                    Spacer()
                    Button(action: enterLink) { RollappControl(symbol: "link") }
                        .buttonStyle(.plain)
                        .accessibilityLabel("Открыть ссылку Rollapp")
                }
                .padding(.horizontal, RollappStyle.inset(width))
                .padding(.top, 8)
            }
        }
    }

    private func finishSignIn() {
        if isSignedIn { resumeLink() }
        else {
            pendingLink = nil
            Task { await store.refresh() }
        }
    }

    private func enterLink() {
        linkAddress = ""
        enteringLink = true
    }

    private func openLink(_ address: String, reportInvalid: Bool = false) {
        guard let route = NativeDocumentDestination(address.trimmed) else {
            if reportInvalid { linkError = "Эту ссылку нельзя открыть в Rollapp." }
            return
        }
        if isSignedIn {
            signedInLink = route
        } else if !route.requiresSignIn {
            publicLink = route
        } else {
            pendingLink = route
            if linkSession == .guest { showingSignIn = true }
        }
    }

    private func resumeLink() {
        guard isSignedIn, let route = pendingLink else { return }
        pendingLink = nil
        signedInLink = route
    }
}

struct RollappSignInScreen: View {
    @Environment(\.dismiss) private var dismiss
    @EnvironmentObject private var store: RollappStore
    @StateObject private var session = RollappSession()
    @State private var checkingSignIn = false
    @State private var verificationError: String?
    var keepingAccountID: String? = nil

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
                            .buttonStyle(RollappPageActionStyle(filled: true))
                    }
                }
            }
            .navigationTitle(keepingAccountID == nil ? "Вход в Rollapp" : "Добавить аккаунт")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Закрыть", systemImage: "xmark") { dismiss() }.disabled(checkingSignIn)
                }
            }
        }
        .onAppear(perform: session.start)
        .onDisappear(perform: session.cancel)
        .interactiveDismissDisabled(checkingSignIn)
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
                        Text(keepingAccountID == nil
                             ? "На другом устройстве откройте Rollapp → Профиль → Приложение iPhone и введите код."
                             : "На другом устройстве откройте нужный аккаунт Rollapp → Профиль → Приложение iPhone и введите код.")
                            .foregroundStyle(.secondary)
                            .multilineTextAlignment(.center)
                    }
                    Text(pairing.code)
                        .font(.system(size: 28, weight: .semibold, design: .monospaced))
                        .textSelection(.enabled)
                        .accessibilityLabel("Код подключения: \(pairing.code)")
                    Button("Скопировать код") {
                        UIPasteboard.general.string = pairing.code
                    }
                    .buttonStyle(RollappPageActionStyle())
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
        if !checkingSignIn, let verificationError {
            ContentUnavailableView {
                Label("Не удалось проверить вход", systemImage: "wifi.exclamationmark")
            } description: {
                Text(verificationError)
            } actions: {
                Button("Повторить") { Task { await verifySignIn() } }.buttonStyle(RollappPageActionStyle(filled: true))
                Button("Получить новый код") {
                    self.verificationError = nil
                    session.load()
                }
            }
        } else {
            ProgressView("Проверяем вход…")
        }
    }

    private func verifySignIn() async {
        guard !checkingSignIn, let cookie = session.confirmedCookie else { return }
        checkingSignIn = true
        verificationError = nil
        defer { checkingSignIn = false }
        do {
            try await store.completeNativeSignIn(with: cookie, keeping: keepingAccountID)
            session.clearConfirmation()
            dismiss()
        } catch is CancellationError {
            return
        } catch {
            verificationError = error.localizedDescription
        }
    }
}
