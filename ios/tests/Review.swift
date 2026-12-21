#if DEBUG && targetEnvironment(simulator)
@MainActor
private struct ScreenReview: View {
    @StateObject private var store = RollappStore()
    @StateObject private var session = RollappSession()
    @StateObject private var calendar = NativeCalendarSync()
    @StateObject private var location = NativeFriendLocation()
    @StateObject private var assistant = NativeAssistantWorkspace()
    @State private var page: AnyView?
    @State private var name = ""
    @State private var viewport = CGSize(width: 390, height: 844)
    @State private var online: String?
    private var directory: URL { FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0] }

    var body: some View {
        ZStack {
            RollappStyle.background
            if let page {
                page.id(name)
                    .frame(width: viewport.width, height: viewport.height)
                    .background(RollappStyle.background)
                    .clipped()
                    .environment(\.rollappOnlineAccount, online)
                    .environment(\.rollappTemporalFieldLayout, .init(compact: viewport.width < 768,
                        viewport: CGRect(origin: .zero, size: viewport)))
            }
        }
        .ignoresSafeArea()
        .environmentObject(store)
        .environmentObject(calendar)
        .environmentObject(location)
        .foregroundStyle(RollappStyle.foreground)
        .preferredColorScheme(.dark)
        .task {
            do { try await run() }
            catch { try? write("failed", "error") }
        }
    }

    private func write(_ value: String, _ path: String) throws {
        try Data(value.utf8).write(to: directory.appendingPathComponent(path), options: .atomic)
    }

    private func run() async throws {
        session.start()
        while session.state == .loading { try await Task.sleep(for: .milliseconds(200)) }
        guard let code = session.pairing?.code else { try write("start", "error"); return }
        try write(code, "pair")
        while session.state == .pairing { try await Task.sleep(for: .seconds(1)) }
        guard let cookie = session.confirmedCookie else { try write("expired", "error"); return }
        try await store.completeNativeSignIn(with: cookie, keeping: nil)
        session.clearConfirmation()
        try write("ok", "connected")
        do {
            try await Task.sleep(for: .seconds(3))
            guard case let .signedIn(account) = store.session else { throw RollappAPIError.signedOut }
            online = await store.reportPresence(accountID: account.id) ? account.id : nil
            try await review(account)
            page = nil
        } catch {
            try? await store.signOut()
            throw error
        }
        try await Task.sleep(for: .seconds(2))
        try await store.signOut()
        try write("signed-out", "done")
    }

    private func capture<V: View>(_ key: String, _ content: V) async throws {
        guard case .signedIn = store.session else { throw RollappAPIError.signedOut }
        name = key
        page = AnyView(content)
        try await Task.sleep(for: .milliseconds(2400))
        guard let window = UIApplication.shared.connectedScenes.compactMap({ $0 as? UIWindowScene })
            .flatMap({ $0.windows }).first(where: { $0.isKeyWindow }) else { throw RollappAPIError.invalidResponse }
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        let png = UIGraphicsImageRenderer(size: viewport, format: format).pngData { context in
            context.cgContext.translateBy(x: (viewport.width - window.bounds.width) / 2,
                                          y: (viewport.height - window.bounds.height) / 2)
            window.drawHierarchy(in: window.bounds, afterScreenUpdates: true)
        }
        try png.write(to: directory.appendingPathComponent(key + ".png"), options: .atomic)
    }

    private func review(_ account: RollappAccount) async throws {
        for (prefix, size) in [("phone-", CGSize(width: 390, height: 844)), ("pad-", CGSize(width: 1024, height: 1180))] {
            viewport = size
            for space in WishSpace.allCases {
                try await capture(prefix + space.rawValue, WishlistScreen(account: account, initialWishlist: .init(section: .wishes, space: space)))
            }
            for section in WishlistSection.visible(for: account, in: .products) where section != .wishes {
                try await capture(prefix + section.rawValue, WishlistScreen(account: account, initialWishlist: .init(section: section, space: .products)))
            }
            try await capture(prefix + "profile", NativeProfileSettingsPresentation(account: account))
            for section in [NativeProfileSettingsScreen.Page.personal, .spheres, .planning] {
                try await capture(prefix + "settings-" + String(describing: section), NavigationStack {
                    NativeProfileSettingsScreen(account: account, page: section)
                })
            }
            try await capture(prefix + "accounts", NativeProfileAccountsScreen(accountID: account.id, profileChanged: false))
            try await capture(prefix + "mood", NativeProfileMoodScreen(accountID: account.id))
            try await capture(prefix + "contact-card", NativeContactCardScreen(profile: account, fromSettings: true))
            try await capture(prefix + "external", NativeExternalWishlistsScreen(account: account))
            try await capture(prefix + "graph", NativeWishGraph(account: account))
            try await capture(prefix + "new-list", WishListForm(list: nil, space: .products) { _ in })
            try await capture(prefix + "new-wish", RollappStyle.background.rollappWishEditor(item: .constant(.init(wish: nil, space: .products))))
            if let wish = store.board?.wishes.first {
                try await capture(prefix + "detail", NativeOwnWishDetails(route: .init(wish: wish, account: account)))
                try await capture(prefix + "edit-wish", RollappStyle.background.rollappWishEditor(item: .constant(.init(wish: wish, space: .products))))
            }
            for scope in FriendScope.allCases {
                try await capture(prefix + scope.rawValue, FriendsScreen(initialSection: scope, onShellAction: { _ in }))
            }
            try await capture(prefix + "messenger", NativeMessengerScreen(account: account))
            try await capture(prefix + "assistant", NativeAssistantScreen(account: account, workspace: assistant, navigate: { _ in }))
            if account.notificationsEnabled == true {
                try await capture(prefix + "notifications", NativeNotificationsScreen(account: account, hasUnread: .constant(false), onShellAction: { _ in }))
            }
            for section in NativeFinanceSection.allCases {
                try await capture(prefix + section.rawValue, NativeWalletScreen(initialSection: section))
            }
            try await capture(prefix + "orders", NativeOrdersScreen())
            try await capture(prefix + "giftcards", NavigationStack { NativeProfileGiftCards(accountID: account.id) })
            try await capture(prefix + "announcement", NativeAnnouncementEditor(address: account.address, item: nil, onSaved: {}))
            for sphere in NativeSphere.allCases where account.canOpenSphere(sphere.id) {
                for tab in sphere.tabs {
                    if let link = NativeSphereLink(path: [], hostedSphere: sphere, query: [.init(name: "tab", value: tab.id)]) {
                        try await capture(prefix + sphere.id + "-" + tab.id, WishlistScreen(account: account, initialSphere: link))
                    }
                }
            }
            for section in RollappPlanningSection.allCases where account.canOpenPlanningSection(section.id) {
                try await capture(prefix + "planning-" + section.id, NativePlanningFlow(.init(section)))
            }
            if account.canOpenPlanningSection("calendar") {
                for period in PlanningCalendarPeriod.allCases {
                    try await capture(prefix + "calendar-" + period.rawValue, NativePlanningFlow(.tasks(.calendar, period: period)))
                }
            }
            for path in ["education/courses", "education/conferences", "education/coaching-sessions", "health/workouts", "health/medications", "health/trackers/sleep", "health/trackers/nutrition", "contacts"] {
                let sphere = path.split(separator: "/").first.map(String.init) ?? ""
                guard account.canOpenSphere(path == "contacts" ? "career" : sphere) else { continue }
                let endpoint = "/api/" + path
                guard let config = NativeCollectionConfiguration.resolve(endpoint) ?? NativeHealthTracker(endpoint: endpoint)?.configuration else { continue }
                let module = NativeModulePage(title: config.singular, symbol: "plus", endpoint: endpoint, collection: config.collection, intro: "")
                try await capture(prefix + "form-" + path.replacingOccurrences(of: "/", with: "-"), NativeRecordForm(page: module, configuration: config,
                    route: .init(recordID: nil, values: [:]), expectedAccountID: account.id, saved: { _ in }))
            }
        }
    }
}
#endif
