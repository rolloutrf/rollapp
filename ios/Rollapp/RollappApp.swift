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
    @State private var emailEntry: EmailEntry?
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
        .sheet(item: $emailEntry, onDismiss: finishSignIn) { entry in
            EmailAccessScreen(start: entry)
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
                if emailEntry != nil { emailEntry = nil }
                else if showingSignIn { showingSignIn = false }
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
                        Text("Продолжите собирать и исполнять желания.")
                            .font(RollappStyle.font(18)).lineSpacing(6)
                            .foregroundStyle(RollappStyle.muted)
                    }
                    VStack(spacing: 8) {
                        Button("Войти по почте") { emailEntry = .login }
                            .buttonStyle(RollappPageActionStyle(filled: true, stretches: true))
                        Button("Подключить по коду") { showingSignIn = true }
                            .buttonStyle(RollappPageActionStyle(stretches: true))
                        Button("Регистрация по приглашению") { emailEntry = .invitation }
                            .font(RollappStyle.font(13, weight: 600))
                            .frame(minHeight: RollappStyle.control)
                    }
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

private enum EmailEntry: String, Identifiable {
    case login = "Войти по почте"
    case invitation = "Открыть приглашение"
    case registration = "Создать аккаунт"
    case recovery = "Получить ссылку"
    case reset = "Сохранить пароль"
    var id: String { rawValue }
}

private struct EmailAccessScreen: View {
    @EnvironmentObject private var store: RollappStore
    @Environment(\.dismiss) private var dismiss
    @State private var step: EmailEntry
    @State private var email = ""
    @State private var password = ""
    @State private var confirmation = ""
    @State private var link = ""
    @State private var invitation = ""
    @State private var name = ""
    @State private var business = false
    @State private var category = ""
    @State private var space: WishSpace?
    @State private var busy = false
    @State private var problem: String?
    @State private var notice: String?
    private let api = RollappAPI()

    init(start: EmailEntry) { _step = State(initialValue: start) }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    Text(step.rawValue).font(RollappStyle.font(30, weight: 600))
                        .accessibilityAddTraits(.isHeader)
                    if let notice { Text(notice).foregroundStyle(RollappStyle.muted) }
                    fields
                    if let problem { Text(problem).foregroundStyle(RollappStyle.destructive) }
                    Button(busy ? "Подождите…" : step.rawValue) {
                        busy = true
                        Task { await submit() }
                    }
                    .buttonStyle(RollappPageActionStyle(filled: true, stretches: true))
                    .disabled(!ready)
                    if step == .login {
                        Button("Забыли пароль?") { move(.recovery) }
                            .buttonStyle(RollappPageActionStyle(stretches: true))
                    } else {
                        Button("Вернуться ко входу") { move(.login) }
                            .buttonStyle(RollappPageActionStyle(stretches: true))
                    }
                }
                .disabled(busy)
                .font(RollappStyle.font(18))
                .frame(maxWidth: 448, alignment: .leading)
                .padding(16)
                .frame(maxWidth: .infinity)
            }
            .scrollDismissesKeyboard(.interactively)
            .background(RollappStyle.background)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Закрыть") { dismiss() }.disabled(busy)
                }
            }
        }
        .interactiveDismissDisabled(busy)
        .foregroundStyle(RollappStyle.foreground)
        .preferredColorScheme(.dark)
    }

    @ViewBuilder private var fields: some View {
        if step == .invitation || step == .reset {
            field(step == .invitation ? "Ссылка на приглашение из письма" : "Ссылка для сброса пароля из письма") {
                TextField("Вставьте ссылку", text: $link)
                    .keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled()
            }
        }
        if step == .registration {
            field("Имя") { TextField("Ваше имя", text: $name).textContentType(.name) }
        }
        if step == .login || step == .recovery || step == .registration {
            field("Почта") {
                TextField("you@example.com", text: $email).textContentType(.username)
                    .textInputAutocapitalization(.never).autocorrectionDisabled()
                    .keyboardType(.emailAddress).disabled(step == .registration)
            }
        }
        if step == .login || step == .registration || step == .reset {
            field(step == .reset ? "Новый пароль" : "Пароль") {
                SecureField("Минимум 8 символов", text: $password)
                    .textContentType(step == .login ? .password : .newPassword)
            }
        }
        if step == .reset {
            field("Повторите пароль") { SecureField("Пароль", text: $confirmation).textContentType(.newPassword) }
        }
        if step == .registration { accountFields }
    }

    private var accountFields: some View {
        VStack(alignment: .leading, spacing: 8) {
            field("Тип аккаунта") {
                Picker("Тип аккаунта", selection: $business) {
                    Text("Личный").tag(false)
                    Text("Бизнес").tag(true)
                }
            }
            if business {
                field("Категория бизнеса") {
                    Picker("Категория бизнеса", selection: $category) {
                        Text("Выберите категорию").tag("")
                        Text("Психолог / Коуч").tag("psychologist-coach")
                        Text("Доктор").tag("doctor")
                        Text("Продавец").tag("seller")
                        Text("Преподаватель").tag("teacher")
                        Text("Карьерный консультант").tag("career-consultant")
                    }
                }
                if category == "seller" {
                    field("Раздел Вишлиста") {
                        Picker("Раздел Вишлиста", selection: $space) {
                            Text("Выберите раздел").tag(nil as WishSpace?)
                            ForEach(WishSpace.allCases) { item in Text(item.title).tag(Optional(item)) }
                        }
                    }
                }
            }
        }
        .pickerStyle(.menu)
        .tint(RollappStyle.foreground)
    }

    private func field<Content: View>(_ label: String, @ViewBuilder content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(label).font(RollappStyle.font(16, weight: 600))
            content().accessibilityLabel(label)
                .padding(.horizontal, 14)
                .frame(maxWidth: .infinity, minHeight: RollappStyle.control, alignment: .leading)
                .background(RollappStyle.card, in: .rect(cornerRadius: 10))
                .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(RollappStyle.border))
        }
    }

    private var ready: Bool {
        let validPassword = (8...128).contains(password.utf16.count)
        switch step {
        case .invitation: return !link.trimmed.isEmpty
        case .recovery: return !email.trimmed.isEmpty
        case .reset: return validPassword && !confirmation.isEmpty && !link.trimmed.isEmpty
        case .login: return !email.trimmed.isEmpty && validPassword
        case .registration:
            return validPassword && (2...80).contains(name.trimmed.utf16.count) &&
                (!business || (!category.isEmpty && (category != "seller" || space != nil)))
        }
    }

    private func move(_ next: EmailEntry, message: String? = nil) {
        step = next
        problem = nil
        notice = message
        password = ""
        confirmation = ""
        link = ""
        if next != .registration { invitation = "" }
    }

    @MainActor private func submit() async {
        defer { busy = false }
        problem = nil
        do {
            switch step {
            case .invitation:
                guard let token = RollappURL.EmailLink.invitation.token(in: link) else {
                    problem = "Вставьте исходную ссылку из письма с приглашением Rollapp."
                    return
                }
                email = try await api.invitedAddress(token)
                invitation = token
                move(.registration)
            case .recovery:
                try await api.requestPasswordReset(email: email.trimmed)
                move(.reset, message: "Если у аккаунта есть пароль, на почту придёт ссылка. Вставьте её ниже.")
            case .reset:
                guard let token = RollappURL.EmailLink.recovery.token(in: link) else {
                    problem = "Проверьте ссылку для восстановления пароля."
                    return
                }
                guard password == confirmation else { problem = "Пароли не совпадают."; return }
                try await api.confirmPasswordReset(token: token, password: password)
                move(.login, message: "Пароль изменён. Войдите с новым паролем.")
            case .registration, .login:
                var details = ["invite": invitation, "name": name.trimmed, "accountType": business ? "business" : "personal"]
                if business {
                    details["businessCategory"] = category
                    if category == "seller" { details["sellerSpace"] = space?.rawValue }
                }
                let cookie = try await api.emailSignIn(email: email.trimmed, password: password,
                                                       registration: step == .registration ? details : nil)
                move(.login)
                try await store.completeNativeSignIn(with: cookie, keeping: nil)
                dismiss()
            }
        } catch { problem = error.localizedDescription }
    }
}
