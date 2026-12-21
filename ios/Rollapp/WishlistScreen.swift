import CoreText
import SwiftUI
import UIKit

enum RollappStyle {
    // Neutral sRGB equivalents of the CSS light and dark tokens in src/index.css.
    private static func adaptive(_ light: UIColor, _ dark: UIColor) -> Color {
        Color(uiColor: UIColor { traits in traits.userInterfaceStyle == .dark ? dark : light })
    }

    private static func neutral(_ light: CGFloat, _ dark: CGFloat) -> Color {
        adaptive(UIColor(white: light / 255, alpha: 1), UIColor(white: dark / 255, alpha: 1))
    }

    static let background = neutral(255, 10)
    static let foreground = neutral(10, 250)
    static let card = neutral(255, 23)
    static let secondary = neutral(245, 38)
    static let muted = neutral(99, 163)
    static let primary = neutral(23, 229)
    static let destructive = adaptive(
        UIColor(red: 231.0 / 255, green: 0, blue: 11.0 / 255, alpha: 1),
        UIColor(red: 1, green: 100.0 / 255, blue: 103.0 / 255, alpha: 1))
    static let destructiveSurface = adaptive(
        UIColor(red: 1, green: 235.0 / 255, blue: 236.0 / 255, alpha: 1),
        UIColor(red: 54.0 / 255, green: 35.0 / 255, blue: 34.0 / 255, alpha: 1))
    static let disabledDestructiveSurface = adaptive(
        UIColor(red: 1, green: 243.0 / 255, blue: 243.0 / 255, alpha: 1),
        UIColor(red: 54.0 / 255, green: 44.0 / 255, blue: 43.0 / 255, alpha: 1))
    static let border = adaptive(UIColor(white: 229.0 / 255, alpha: 1), UIColor.white.withAlphaComponent(0.15))
    static let control: CGFloat = 48
    static let gap: CGFloat = 8
    static let formWidth: CGFloat = 576
    static let collectionWidth: CGFloat = 1024
    static let pageWidth: CGFloat = 1280

    private static let geist: CGFont? = {
        guard let url = Bundle.main.url(forResource: "Geist", withExtension: "ttf"),
              let provider = CGDataProvider(url: url as CFURL),
              let font = CGFont(provider) else { return nil }
        CTFontManagerRegisterGraphicsFont(font, nil)
        return font
    }()

    static var uiBodyFont: UIFont {
        if let name = geist?.postScriptName, let font = UIFont(name: name as String, size: 18) { return font }
        return .systemFont(ofSize: 18)
    }

    static func font(_ size: CGFloat, weight: Int = 400) -> Font {
        guard let geist else { return .system(size: size) }
        let base = CTFontCreateWithGraphicsFont(geist, size, nil, nil)
        let axes = CTFontCopyVariationAxes(base) as? [[String: Any]]
        guard let axis = axes?.first?[kCTFontVariationAxisIdentifierKey as String] as? NSNumber else {
            return Font(base)
        }
        let descriptor = CTFontDescriptorCreateCopyWithVariation(CTFontCopyFontDescriptor(base), axis, CGFloat(weight))
        return Font(CTFontCreateWithFontDescriptor(descriptor, size, nil))
    }

    static func proseFont(_ size: CGFloat, weight: Int = 400) -> UIFont {
        guard let geist, let name = geist.postScriptName,
              let font = UIFont(name: name as String, size: size) else {
            return .systemFont(ofSize: size, weight: weight >= 600 ? .semibold : .regular)
        }
        let coreFont = CTFontCreateWithGraphicsFont(geist, size, nil, nil)
        let axes = CTFontCopyVariationAxes(coreFont) as? [[String: Any]]
        guard let axis = axes?.first?[kCTFontVariationAxisIdentifierKey as String] as? NSNumber else { return font }
        let variation = UIFontDescriptor.AttributeName(rawValue: kCTFontVariationAttribute as String)
        return UIFont(descriptor: font.fontDescriptor.addingAttributes([variation: [axis: weight]]), size: size)
    }

    static func wishColumns(_ width: CGFloat) -> [GridItem] {
        Array(repeating: GridItem(.flexible(minimum: 0), spacing: width <= 640 ? gap : 24, alignment: .topLeading),
              count: width <= 640 ? 2 : width < 1024 ? 3 : 4)
    }

    static func contactSnippetColumns(_ width: CGFloat) -> [GridItem] {
        width < 768 ? [GridItem(.flexible(minimum: 0))] : wishColumns(width)
    }

    static func inset(_ width: CGFloat) -> CGFloat {
        width <= 640 ? 16 : width <= 1180 ? 24 : 32
    }

    static func chromeInset(_ width: CGFloat) -> CGFloat {
        max(width > 820 ? 16 : 0, (width - pageWidth) / 2) + inset(width)
    }

    static func headerTop(_ width: CGFloat) -> CGFloat { width <= 560 ? 8 : 24 }
}

struct RollappControl: View {
    @Environment(\.isEnabled) private var isEnabled
    let symbol: String
    var prominent = false
    var destructive = false

    var body: some View {
        let icon = RollappGlyph(symbol: symbol)
            .frame(width: RollappStyle.control, height: RollappStyle.control)
            .accessibilityHidden(true)

        Group {
            if destructive {
                icon.foregroundStyle(isEnabled ? RollappStyle.destructive : RollappStyle.destructive.opacity(0.65))
                    .background(isEnabled ? RollappStyle.destructiveSurface : RollappStyle.disabledDestructiveSurface, in: Circle())
                    .overlay(Circle().strokeBorder(RollappStyle.destructive.opacity(0.24)))
            } else {
                icon.foregroundStyle(isEnabled
                    ? (prominent ? RollappStyle.card : RollappStyle.foreground)
                    : RollappStyle.muted)
                    .background(isEnabled ? (prominent ? RollappStyle.primary : RollappStyle.card) : RollappStyle.secondary, in: Circle())
                    .overlay(Circle().strokeBorder(prominent && isEnabled ? .clear : RollappStyle.border))
            }
        }
        .contentShape(Rectangle())
    }
}

struct WishlistScreen: View {
    @EnvironmentObject private var store: RollappStore
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.rollappOpenLink) private var openLink
    let account: RollappAccount
    private let returnToSource: (() -> Void)?
    private let returnLabel: String
    @Binding private var incomingLink: NativeDocumentDestination?
    @State private var presentedLink: NativeDocumentDestination?
    private let initialReport: String?

    @State private var space: WishSpace = .products
    @State private var section: WishlistSection = .wishes
    @State private var linkedPlace: NativePlaceCatalogRoute?
    @State private var sphere: NativeSphere?
    @State private var showingClients = false
    @State private var creatingBusinessOfferItem = false
    @State private var canCreateBusinessOfferItem = false
    @State private var sphereTabs: [NativeSphere: String] = [:]
    @State private var spherePage = NativeSphereLink.Page.content
    @State private var sphereDraftChanged = false
    @State private var deferredNavigation: (() -> Void)?
    @State private var confirmDiscardDraft = false
    @State private var selectedLists: [WishSpace: String] = [:]
    @State private var settingsOpener: String?
    @AccessibilityFocusState private var listSettingsFocus: String?
    @State private var path: [WishlistRoute] = []
    @AccessibilityFocusState private var groupCardFocus: String?
    @AccessibilityFocusState private var groupWishFocus: String?
    @State private var groupEditorOpener: GroupEditorOpener?
    @State private var menu: DockMenu?
    @State private var editor: WishlistEditorRoute?
    @State private var listEditor: NativeWishListFormRoute?
    @State private var wishEditor: NativeWishFormRoute?
    @State private var wishDetails: NativeOwnWishRoute?
    @State private var soldListing: NativeSaleRoute?
    @State private var planningPurchase: RollappWish?
    @State private var creatingSubscription = false
    @State private var creatingPurchaseNeed = false
    @State private var purchasePlanNotice: String?
    @State private var showingProfileSettings = false
    @State private var showingFriends = false
    @State private var returnHome = UUID()
    @State private var afterFriends: RollappShellAction?
    @StateObject private var assistant = NativeAssistantWorkspace()
    @State private var assistantReopen: UUID?
    @State private var reviewingAssistantWish = false
    @State private var assistantWishSaved: RollappWish?
    @State private var afterPlanning: RollappShellAction?
    @State private var planning: NativePlanningFlow.Destination?
    @State private var error: String?
    @State private var hasUnreadNotifications = false
    @State private var showingNotifications = false
    @State private var shareNotice: String?
    @State private var refreshSection = 0
    @StateObject private var brands = NativeBrandDirectoryModel()
    @State private var collectionAddAction: NativeCollectionAddAction?
    @State private var canAddCollectionRecord = false
    @State private var cvAddAction: NativeCVEditorKind?
    @State private var cvAddOptions: [NativeCVEditorKind] = []

    private enum DockMenu { case spaces, add }
    init(account: RollappAccount, initialSphere: NativeSphereLink? = nil, initialWishlist: NativeWishlistLink? = nil,
         incomingLink: Binding<NativeDocumentDestination?> = .constant(nil), returnLabel: String = "Назад к документу",
         returnToSource: (() -> Void)? = nil) {
        self.account = account
        self.returnToSource = returnToSource
        self.returnLabel = returnLabel
        _incomingLink = incomingLink
        initialReport = initialSphere?.report
        if let initialSphere {
            _sphere = State(initialValue: initialSphere.sphere)
            _sphereTabs = State(initialValue: [initialSphere.sphere: initialSphere.tab])
            _spherePage = State(initialValue: initialSphere.page)
        }
        if let initialWishlist {
            let chosenSpace = initialWishlist.space ?? account.sellerSpace.flatMap(WishSpace.init(rawValue:)) ?? .products
            _space = State(initialValue: chosenSpace)
            _section = State(initialValue: initialWishlist.section)
            switch initialWishlist.destination {
            case let .place(slug):
                _linkedPlace = State(initialValue: .init(space: chosenSpace, slug: slug))
            case let .sale(id):
                if account.canManageSales(in: chosenSpace) {
                    _editor = State(initialValue: .sale(.init(space: chosenSpace, wishID: id)))
                }
            case .clients:
                _showingClients = State(initialValue: account.accountType == "business")
            case .storefront, nil:
                break
            }
        }
    }
    private enum WishlistRoute: Hashable {
        case group(String), profile(String, WishSpace), businessGrant(NativeBusinessGrant)
    }

    private struct GroupEditorOpener {
        let groupID: String
        let wishID: String
    }

    private var selection: WishBoardSelection? { store.board?.selection(space: space, requested: selectedLists[space]) }
    private var canManageSales: Bool { account.canManageSales(in: space) }
    private var showsAdd: Bool {
        !showingClients && sphere == nil && (section == .announcements || (section == .sales && canManageSales) ||
            (section == .wishes && store.board != nil))
    }
    private var collectionAddSection: NativeRecordCollectionSection? {
        guard spherePage == .content, let sphere, let sphereTab else { return nil }
        switch sphere {
        case .education: return NativeRecordCollectionSection(rawValue: sphereTab.id)
        case .health:
            if sphereTab.id == "sport" { return .workouts }
            if sphereTab.id == "medications" { return .medications }
            return nil
        default: return nil
        }
    }
    private var showsLabAdd: Bool {
        spherePage == .content && sphere == .health && sphereTab?.id == "lab-results"
    }
    private var acceptsContactAdd: Bool {
        spherePage == .content && sphere == .career && sphereTab?.id == "contacts"
    }
    private var acceptsAboutAdd: Bool {
        spherePage == .content && sphere == .career && sphereTab?.id == "about"
    }
    private var showsPerformanceImport: Bool {
        spherePage == .content && sphere == .career && sphereTab?.id == "performance"
    }
    private var acceptsCVAdd: Bool {
        spherePage == .content && sphere == .career && sphereTab?.id == "cv"
    }
    private var showsWishGraph: Bool {
        showsAdd && section == .wishes && account.accountType != "business"
    }
    private var hasDockAdd: Bool {
        showsBusinessAdd || showsAdd || showsLabAdd || showsPerformanceImport || collectionAddSection != nil ||
            ((acceptsContactAdd || acceptsAboutAdd) && canAddCollectionRecord) || (acceptsCVAdd && !cvAddOptions.isEmpty)
    }
    private var activeBrandRequest: NativeBrandDirectoryModel.Request? {
        guard !showingClients else { return nil }
        if let sphere {
            guard spherePage == .brands else { return nil }
            let scope = sphereTab.flatMap { NativeBrandAccessScope(sphere: sphere.id, section: $0.id) }
            return .init(endpoint: "/api/business-catalog/\(sphere.id)", scope: scope, accountID: account.id)
        }
        guard section == .brands else { return nil }
        let scope = account.accountType == "personal" ? NativeBrandAccessScope(sphere: "wishlist", section: space.rawValue) : nil
        return .init(endpoint: "/api/wishlist-business/\(space.rawValue)/accounts", scope: scope, accountID: account.id)
    }
    private var brandResult: Result<[NativeBrandAccount], Error>? {
        brands.result(activeBrandRequest)
    }
    private var brandAccounts: [NativeBrandAccount] { (try? brandResult?.get()) ?? [] }
    private var sphereTab: NativeSphereTab? {
        guard let sphere else { return nil }
        return sphere.tabs.first { $0.id == sphereTabs[sphere] } ?? sphere.tabs.first
    }

    var body: some View {
        NavigationStack(path: $path) {
            GeometryReader { geometry in
                let width = geometry.size.width
                page(width: width)
            }
            .background(RollappStyle.background.ignoresSafeArea())
            .toolbar(.hidden, for: .navigationBar)
            .navigationDestination(for: WishlistRoute.self) { destination in
                switch destination {
                case let .group(id):
                    if let entry = selection?.entries.first(where: { $0.id == "group/" + id }),
                       case let .group(group, wishes) = entry {
                        NativeWishGroupSurface(group: group, count: wishes.count, management: groupManagement(group)) { width in
                            grid(wishes.map(WishBoardSelection.Entry.wish), width: width, group: group, managingGroups: true)
                        }
                    }
                case let .profile(address, space):
                    PublicWishlistScreen(address: address, initialSpace: space,
                                         openBusinessClients: openBusinessClients, onShellAction: routeFromPresentation)
                case let .businessGrant(grant):
                    NativeBusinessGrantScreen(grant: grant)
                }
            }
            .fullScreenCover(item: $listEditor, onDismiss: restoreEditorFocus) { route in
                WishListForm(list: route.list, space: route.space, expectedAccountID: account.id, didDelete: { removed in
                    if selectedLists[route.space] == removed { selectedLists[route.space] = "all" }
                }) { saved in
                    if route.list == nil { selectedLists[route.space] = saved.id }
                }
            }
            .sheet(item: $editor, onDismiss: restoreEditorFocus) { route in
                switch route {
                case let .announcement(item):
                    NativeAnnouncementEditor(address: account.address, item: item) { refreshSection += 1 }
                case let .sale(route):
                    NativeSaleSheet(route: route) { saleSpace in
                        space = saleSpace
                        refreshSection += 1
                    }
                }
            }
            .fullScreenCover(item: $soldListing) { route in
                if let item = route.item {
                    NativeBusinessItemDetails(item: item, space: route.space)
                }
            }
            .fullScreenCover(isPresented: $showingProfileSettings, onDismiss: { menu = nil }) {
                NativeProfileSettingsPresentation(account: account,
                                                  reportError: { error = $0 })
            }
            .fullScreenCover(isPresented: $creatingSubscription) {
                NativePurchaseSubscriptionScreen(accountID: account.id, subscriptionID: nil) { _ in
                    purchasePlanNotice = "Напоминание о подписке появилось в To Do."
                }
            }
            .fullScreenCover(isPresented: $creatingPurchaseNeed) {
                NativePurchaseNeedScreen(accountID: account.id, plan: nil) {
                    purchasePlanNotice = "Потребность добавлена в основной To Do."
                }
            }
            .fullScreenCover(isPresented: $showingFriends, onDismiss: finishFriends) {
                FriendsScreen(sourceSpace: space, onShellAction: routeFromPresentation)
            }
            .fullScreenCover(item: $planning, onDismiss: finishPlanning) { target in
                NativePlanningFlow(target)
            }
            .rollappError($error)
            .onPreferenceChange(RollappScopeDraftKey.self) { sphereDraftChanged = $0 }
            .onPreferenceChange(RollappCollectionAddAvailableKey.self) { canAddCollectionRecord = $0 }
            .onPreferenceChange(RollappCVAddOptionsKey.self) { cvAddOptions = $0 }
            .onChange(of: path.last) { previous, next in
                if case let .group(id)? = previous, next == nil,
                   selection?.entries.contains(where: { $0.id == "group/" + id }) == true {
                    groupCardFocus = id
                }
            }
            .onChange(of: selection?.entries.map(\.id)) { _, ids in
                if case let .group(id)? = path.last, ids?.contains("group/" + id) != true { path.removeLast() }
            }
            .confirmationDialog("Закрыть без сохранения?", isPresented: $confirmDiscardDraft, titleVisibility: .visible) {
                Button("Закрыть без сохранения", role: .destructive) {
                    let action = deferredNavigation
                    deferredNavigation = nil
                    action?()
                }
                Button("Отмена", role: .cancel) { deferredNavigation = nil }
            } message: {
                Text("Правки в текущем разделе будут потеряны.")
            }
            .onChange(of: sphere.map { account.canOpenSphere($0.id) } ?? true) { _, available in
                if !available { selectSphere(nil) }
            }
            .task(id: BrandRequest(request: activeBrandRequest, revision: refreshSection, active: scenePhase == .active)) {
                if scenePhase == .active { await brands.load(activeBrandRequest, store: store) }
            }
            .onChange(of: brands.error) { _, message in
                if let message { error = message; brands.error = nil }
            }
        }
        .rollappWishEditor(item: $wishEditor, didSave: { wish in
            if reviewingAssistantWish { assistantWishSaved = wish }
        }, onDismiss: editorDismissed)
        .fullScreenCover(item: $wishDetails) { route in
            NativeOwnWishDetails(route: route)
        }
        .fullScreenCover(item: $planningPurchase) { wish in
            NativeWishPurchasePlanScreen(wish: wish, accountID: account.id) {
                purchasePlanNotice = "Покупка в To Do на " + NativePurchaseSchedule.dateLabel($0)
            }
        }
        .modifier(NativeDocumentDestinationPresenter(destination: $presentedLink, returnLabel: "Назад"))
        .onChange(of: linkReadyToPresent, initial: true) { _, route in
            guard let route else { return }
            presentedLink = route
            incomingLink = nil
        }
        .environment(\.nativeAssistantHost, noteAssistant)
        .environment(\.rollappShellNavigation, routeFromPresentation)
        .environment(\.rollappNotificationBadge, .init(unread: $hasUnreadNotifications, presenting: $showingNotifications))
        .task(id: shareNotice) {
            guard shareNotice != nil else { return }
            try? await Task.sleep(for: .seconds(2))
            if !Task.isCancelled { shareNotice = nil }
        }
        .task(id: scenePhase == .active && account.notificationsEnabled == true && !showingNotifications) {
            guard scenePhase == .active, account.notificationsEnabled == true, !showingNotifications else { return }
            while !Task.isCancelled {
                if let inbox = try? await NativeNotificationInbox.load(store: store,
                    preview: account.previewSubscriptionNotifications == true),
                   !Task.isCancelled {
                    hasUnreadNotifications = inbox.hasUnread
                }
                try? await Task.sleep(for: .seconds(60))
            }
        }
    }

    private var linkReadyToPresent: NativeDocumentDestination? {
        guard presentedLink == nil, !showingProfileSettings, !showingFriends, !showingNotifications, planning == nil,
              editor == nil, listEditor == nil, wishEditor == nil, wishDetails == nil, soldListing == nil, planningPurchase == nil,
              !creatingSubscription, !creatingPurchaseNeed else { return nil }
        return incomingLink
    }

    private func page(width: CGFloat) -> some View {
        let desktop = width >= 768
        let contentTop = RollappStyle.headerTop(width) + RollappStyle.control + 28
        let contentBottom = RollappDockMetrics.clearance(for: account, hasAdd: hasDockAdd, hasGraph: showsWishGraph)
        return ScrollViewReader { scroll in
            ZStack(alignment: .top) {
                if let sphere, let sphereTab {
                    sphereContent(sphere, tab: sphereTab, width: width)
                        .environment(\.rollappScopeLayout, .init(width: width,
                            hero: AnyView(sphereHero(sphere, width: width)), top: contentTop, bottom: contentBottom))
                        .environment(\.rollappCollectionAddAction,
                            collectionAddSection != nil || showsLabAdd || showsPerformanceImport || acceptsContactAdd || acceptsAboutAdd
                                ? $collectionAddAction : nil)
                        .environment(\.rollappCVAddAction, acceptsCVAdd ? $cvAddAction : nil)
                        .id(SphereRoute(sphere: sphere, tab: sphereTab.id, page: spherePage))
                } else {
                    ScrollView {
                        VStack(spacing: 24) {
                            if showingClients {
                                clientsHero(width: width).padding(.top, contentTop)
                                NativeBusinessClients(account: account, refresh: refreshSection,
                                    creatingItem: $creatingBusinessOfferItem, canCreateItem: $canCreateBusinessOfferItem) { grant in
                                    path.append(.businessGrant(grant))
                                } openBuyer: { username, space in
                                    path.append(.profile(username, space))
                                } showOffers: {
                                    showingClients = false
                                    section = .offers
                                }
                                .frame(maxWidth: RollappStyle.collectionWidth)
                                .padding(.horizontal, RollappStyle.inset(width))
                            } else {
                                hero(width: width).padding(.top, contentTop)
                                sectionContent(width: width)
                            }
                        }
                        .id("top")
                        .padding(.bottom, contentBottom)
                    }
                    .refreshable {
                        if !showingClients && section == .wishes { await store.refresh() }
                        refreshSection += 1
                    }
                    .onChange(of: section) { linkedPlace = nil; scroll.scrollTo("top", anchor: .top) }
                    .onChange(of: space) { linkedPlace = nil; scroll.scrollTo("top", anchor: .top) }
                    .onChange(of: showingClients) { scroll.scrollTo("top", anchor: .top) }
                    .onChange(of: returnHome) { scroll.scrollTo("top", anchor: .top) }
                }

                if menu != nil {
                    Color.black.opacity(0.001)
                        .contentShape(Rectangle())
                        .onTapGesture { menu = nil }
                        .accessibilityHidden(true)
                        .ignoresSafeArea()
                }
                VStack(spacing: RollappStyle.gap) {
                    header(width: width, desktop: desktop) { routeFromPresentation(.home) }
                    if desktop && menu == .spaces {
                        dockMenu.frame(maxWidth: .infinity, alignment: .center)
                            .padding(.horizontal, RollappStyle.chromeInset(width))
                    }
                    if let shareNotice {
                        Text(shareNotice)
                            .font(RollappStyle.font(14, weight: 500))
                            .padding(.horizontal, 16)
                            .padding(.vertical, 10)
                            .foregroundStyle(RollappStyle.foreground)
                            .background(RollappStyle.secondary, in: Capsule())
                    }
                }
            }
            .overlay(alignment: .bottom) {
                dock(desktop: desktop, width: width)
            }
            .overlay(alignment: .bottomTrailing) {
                if menu == .add {
                    dockMenu
                        .padding(.horizontal, RollappStyle.chromeInset(width))
                        .padding(.bottom, RollappDockMetrics.clearance(for: account, hasAdd: true, hasGraph: showsWishGraph))
                } else if !desktop && menu == .spaces {
                    dockMenu
                        .frame(maxWidth: .infinity, alignment: .center)
                        .padding(.horizontal, RollappStyle.chromeInset(width))
                        .padding(.bottom, RollappDockMetrics.bottom + RollappDockMetrics.step)
                }
            }
        }
    }

    private func navigateFromSphere(_ action: @escaping () -> Void) {
        menu = nil
        guard sphere != nil else { action(); return }
        guard !store.isSaving else { return }
        if sphereDraftChanged {
            deferredNavigation = action
            confirmDiscardDraft = true
        } else {
            action()
        }
    }

    private func selectSphere(_ next: NativeSphere?) {
        showingClients = false
        canCreateBusinessOfferItem = false
        guard sphere != next else { return }
        sphere = next
        spherePage = .content
        sphereDraftChanged = false
    }

    private func openBusinessClients() {
        guard account.accountType == "business" else { return }
        navigateFromSphere {
            editor = nil
            path = []
            selectSphere(nil)
            showingClients = true
        }
    }

    private var storefrontSpace: WishSpace {
        account.sellerSpace.flatMap(WishSpace.init(rawValue:)) ?? space
    }

    private func clientsHero(width: CGFloat) -> some View {
        RollappProfileHero(account: account, width: width, openProfile: { showingProfileSettings = true }) {
            if let number = account.memberNumber?.nonempty {
                Text("ID #\(number)").font(RollappStyle.font(18)).foregroundStyle(RollappStyle.muted)
            }
            if let bio = account.bio?.nonempty {
                Text(bio).font(RollappStyle.font(18)).foregroundStyle(RollappStyle.muted)
                    .multilineTextAlignment(.center).padding(.horizontal, RollappStyle.inset(width))
            }
            NativeBusinessProfileActions(width: width, clients: true, openClients: {}) {
                path.append(.profile(account.address, storefrontSpace))
            }
        }
    }

    private struct SphereRoute: Hashable {
        let sphere: NativeSphere
        let tab: String
        let page: NativeSphereLink.Page
    }

    @ViewBuilder private func sphereContent(_ sphere: NativeSphere, tab: NativeSphereTab, width: CGFloat) -> some View {
        switch spherePage {
        case .content:
            NativeSphereContent(sphere: sphere, tabID: tab.id, initialReport: initialReport)
        case .brands:
            RollappScopeScroll {
                brandDirectory(width: width)
                    .frame(maxWidth: RollappStyle.collectionWidth)
                    .padding(.horizontal, RollappStyle.inset(width))
            }
            .refreshable { refreshSection += 1 }
        case .offers:
            RollappScopeScroll {
                NativeWishlistOffers(accountID: account.id, source: .sphere(sphere), revision: refreshSection) { address in
                    path.append(.profile(address, .products))
                }
                .frame(maxWidth: RollappStyle.collectionWidth)
                .padding(.horizontal, RollappStyle.inset(width))
            }
            .refreshable { refreshSection += 1 }
        }
    }

    private func sphereHero(_ sphere: NativeSphere, width: CGFloat) -> some View {
        RollappProfileHero(account: account, width: width, openProfile: { showingProfileSettings = true }) {
            RollappHorizontalRail(width: width, inset: RollappStyle.chromeInset(width)) {
                ForEach(NativeSphereLink.Page.allCases) { page in
                    let label = page == .content ? sphere.rawValue : page == .brands ? "Каталог брендов" : "Предложения"
                    let icon = page == .content ? sphere.symbol : page == .brands ? "bag" : "paperplane"
                    Button {
                        guard spherePage != page else { return }
                        navigateFromSphere {
                            sphereDraftChanged = false
                            spherePage = page
                        }
                    } label: { RollappControl(symbol: icon, prominent: spherePage == page) }
                        .buttonStyle(.plain)
                        .accessibilityLabel(label)
                        .accessibilityAddTraits(spherePage == page ? .isSelected : [])
                }
            }
            .accessibilityLabel("Разделы сферы \(sphere.rawValue)")
        }
    }

    private func selectSpace(_ space: WishSpace) {
        if self.space != space,
           section == .calendar || section == .announcements || !WishlistSection.visible(for: account, in: space).contains(section) {
            section = .wishes
        }
        self.space = space
        menu = nil
    }

    private func header(width: CGFloat, desktop: Bool, home: @escaping () -> Void) -> some View {
        RollappAppHeader(width: width) {
            if let returnToSource {
                Button { navigateFromSphere(returnToSource) } label: {
                    RollappControl(symbol: "arrow.left")
                }
                .accessibilityLabel(returnLabel)
            } else {
                RollappHomeButton(action: home)
            }
            if desktop { sphereButton }
        } scope: {
            if desktop || showingClients { scopeControl }
        } trailing: {
            Button {
                if let shareURL {
                    UIPasteboard.general.url = shareURL
                    shareNotice = "Ссылка скопирована"
                } else {
                    error = "Приватный список виден только вам."
                }
            } label: {
                RollappControl(symbol: "square.and.arrow.up")
            }
            .accessibilityLabel("Поделиться")
            .contextMenu {
                if let openLink {
                    Button("Открыть ссылку Rollapp", systemImage: "link", action: openLink)
                }
            }
        }
    }

    private func hero(width: CGFloat) -> some View {
        RollappProfileHero(account: account, width: width, openProfile: { showingProfileSettings = true }) {
            HStack(spacing: RollappStyle.gap) {
                if let number = account.memberNumber?.nonempty { Text("ID #\(number)") }
                Button { showingFriends = true } label: {
                    Text("Друзья").padding(.horizontal, 8).frame(minHeight: RollappStyle.control)
                }
                .buttonStyle(.plain)
            }
            .font(RollappStyle.font(18))
            .foregroundStyle(RollappStyle.muted)

            RollappHorizontalRail(width: width, inset: RollappStyle.chromeInset(width)) {
                ForEach(WishlistSection.visible(for: account, in: space)) { item in
                    Button {
                        menu = nil
                        if item == .calendar && account.accountType == "business" {
                            planning = .tasks(.calendar, space: NativeBookingCalendarRoute.spaceID)
                        } else {
                            section = item
                        }
                    } label: {
                        RollappControl(symbol: item.symbol, prominent: section == item)
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(item.title)
                    .accessibilityAddTraits(section == item ? .isSelected : [])
                    .accessibilityIdentifier("wishlist-section-\(item.rawValue)")
                }
            }
            .accessibilityElement(children: .contain)
            .accessibilityLabel("Разделы Вишлиста")
        }
    }

    @ViewBuilder private func sectionContent(width: CGFloat) -> some View {
        let inset = RollappStyle.inset(width)
        switch section {
        case .wishes:
            VStack(spacing: 24) {
                if account.manages(space) {
                    Button {
                        menu = nil
                        path.append(.profile(account.address, space))
                    } label: {
                        Text("Моя страница").font(RollappStyle.font(18))
                            .padding(.horizontal, 24)
                            .frame(minHeight: RollappStyle.control)
                            .overlay(Capsule().strokeBorder(RollappStyle.border))
                    }
                    .buttonStyle(.plain)
                }
                board(width: width, inset: inset)
            }
        case .feed:
            NativeCatalogScreen(title: section.title, space: space, embeddedWidth: width, revision: refreshSection)
                .id(space)
        case .store:
            if space == .products {
                NativeStoreScreen(embeddedWidth: width)
            } else {
                RollappEmptyState(symbol: "bag", title: "В этом разделе магазина пока пусто",
                                  message: "Новые товары появятся здесь.")
                    .frame(maxWidth: RollappStyle.collectionWidth).padding(.horizontal, inset)
            }
        case .calendar, .announcements:
            NativeProfilePublications(address: account.address, section: section, revision: refreshSection, publicSchedule: true) {
                editor = .announcement($0)
            }
                .id(section)
                .frame(maxWidth: RollappStyle.collectionWidth)
                .padding(.horizontal, inset)
        case .brands:
            let route = linkedPlace.flatMap { $0.space == space ? $0 : nil } ?? .init(space: space)
            NativePlaceCatalog(route: route, accountID: account.id, width: width, revision: refreshSection) {
                brandDirectory(width: width)
            }
                .id(space)
                .frame(maxWidth: RollappStyle.collectionWidth)
                .padding(.horizontal, inset)
        case .sales:
            Group {
                if canManageSales {
                    NativeBusinessItems(space: space, width: width, revision: refreshSection) { item in
                        let route = NativeSaleRoute(space: space, item: item, expectedAccountID: account.id)
                        if item.sold == true { soldListing = route }
                        else { editor = .sale(route) }
                    }
                } else {
                    RollappEmptyState(symbol: "tag.slash", title: "Продажи недоступны",
                                      message: "Выберите раздел, в котором можете размещать объявления.")
                }
            }.id(space)
                .frame(maxWidth: RollappStyle.collectionWidth)
                .padding(.horizontal, inset)
        case .offers:
            NativeWishlistOffers(accountID: account.id, source: .wishlist(space), revision: refreshSection) { address in
                path.append(.profile(address, space))
            }
            .id(space)
            .frame(maxWidth: RollappStyle.collectionWidth)
            .padding(.horizontal, inset)
        }
    }

    private struct BrandRequest: Hashable {
        let request: NativeBrandDirectoryModel.Request?
        let revision: Int
        let active: Bool
    }

    private func brandDirectory(width: CGFloat) -> some View {
        let request = activeBrandRequest
        return NativeBrandDirectoryContent(result: brandResult, access: brands.grants(request), scope: request?.scope,
            width: width, pending: brands.pending(request), privateSphere: sphere != nil,
            retry: { refreshSection += 1 }, open: openBrand, changeConsent: { brand, value in
                guard let request else { return }
                Task { await brands.change(brand, granted: value, request: request, store: store) }
            }, revoke: { grant in
                guard let request else { return }
                Task { await brands.revoke(grant, request: request, store: store) }
            })
        .foregroundStyle(RollappStyle.foreground)
    }

    private func openBrand(_ brand: NativeBrandAccount) {
        menu = nil
        path.append(.profile(brand.address, sphere == nil ? space : .products))
    }

    @ViewBuilder private func board(width: CGFloat, inset: CGFloat) -> some View {
        if let selection, let board = store.board {
            NativeGiftSuggestions(accountID: account.id, wishes: board.wishes, revision: refreshSection) { suggestions in
                VStack(spacing: 24) {
                    if let message = store.boardError { failure(message) }
                    if let purchasePlanNotice {
                        Text(purchasePlanNotice).font(RollappStyle.font(16)).foregroundStyle(RollappStyle.muted)
                            .padding(.horizontal, inset)
                    }
                    if !selection.tiles.isEmpty { listRail(selection, width: width) }
                    let visible = suggestions.filter { $0.space == space }
                    if !visible.isEmpty {
                        NativeGiftSuggestionBoard(items: visible, width: width) { id in
                            if let wish = store.board?.wishes.first(where: { $0.id == id && $0.isFulfilled }) {
                                wishEditor = .init(wish: wish, space: wish.category ?? space)
                            }
                        } open: { address in
                            path.append(.profile(address, .products))
                        }
                        .frame(maxWidth: RollappStyle.collectionWidth)
                        .padding(.horizontal, inset)
                    }
                    if selection.entries.isEmpty && selection.shared.isEmpty {
                        RollappEmptyState(symbol: "heart", title: "В этом списке пока пусто",
                                          message: "Добавьте то, что действительно порадует.")
                            .frame(maxWidth: RollappStyle.collectionWidth)
                            .padding(.horizontal, inset)
                    }
                    if !selection.entries.isEmpty {
                        grid(selection.entries, width: width, managingGroups: true).frame(maxWidth: RollappStyle.collectionWidth)
                            .padding(.horizontal, inset)
                    }
                    if !selection.shared.isEmpty {
                        Text("Доступно мне").font(RollappStyle.font(20, weight: 600))
                        grid(selection.shared.map(WishBoardSelection.Entry.wish), width: width)
                            .frame(maxWidth: RollappStyle.collectionWidth)
                            .padding(.horizontal, inset)
                    }
                }
            }
            .foregroundStyle(RollappStyle.foreground)
        } else if let message = store.boardError {
            failure(message)
        } else {
            ProgressView("Собираем желания…").padding(32)
        }
    }

    private func failure(_ message: String) -> some View {
        VStack(spacing: 12) {
            Text("Не удалось загрузить Вишлист").font(RollappStyle.font(18, weight: 600))
            Text(message).font(RollappStyle.font(18)).foregroundStyle(RollappStyle.muted)
            Button("Повторить") { Task { await store.refresh() } }
                .buttonStyle(.bordered)
                .disabled(store.isRefreshing)
        }
        .padding(16)
    }

    private func listRail(_ selection: WishBoardSelection, width: CGFloat) -> some View {
        RollappWishlistListRail(selection: selection, width: width,
                                mood: account.accountType == "business" ? nil : account.moodLevel ?? account.publicMood,
                                ownerID: account.id, space: space, settingsEnabled: !store.isSaving && !store.isRefreshing,
                                settingsFocus: $listSettingsFocus) { id in
            selectedLists[space] = id
        } settings: { list in
            settingsOpener = list.id
            listEditor = .init(list: list, space: space)
        }
        .id(space)
    }

    private func restoreEditorFocus() {
        menu = nil
        guard let settingsOpener else { return }
        self.settingsOpener = nil
        if selection?.tiles.contains(where: { $0.id == settingsOpener }) == true {
            listSettingsFocus = settingsOpener
        }
    }

    private func grid(_ entries: [WishBoardSelection.Entry], width: CGFloat,
                      group: WishGroupInfo? = nil, managingGroups: Bool = false) -> some View {
        let items = entries.compactMap(\.orderItem)
        let scope = selection?.tile.flatMap { tile in
            managingGroups && items.count > 1
                ? NativeWishOrderScope(space: space, selectedID: tile.id, groupID: group?.id, items: items) : nil
        }
        return RollappWishGrid(entries: entries, width: width, space: space, scope: scope, enabled: canDragWishes,
                               groupsOnHold: group == nil && selectedGroupingListID != nil, drop: dropWish) { entry, dragSource in
                switch entry {
                case let .wish(wish):
                    WishCard(wish: wish, width: width, open: { wishDetails = .init(wish: wish, account: account) },
                             edit: {
                                 groupEditorOpener = group.map { .init(groupID: $0.id, wishID: wish.id) }
                                 wishEditor = .init(wish: wish, space: wish.category ?? space)
                             }, space: space,
                             owner: .init(account: account), participantAccountID: account.id,
                             planPurchase: wish.sharedBy == nil && wish.status == "active"
                                ? { planningPurchase = wish } : nil,
                             grouping: managingGroups ? groupActions(for: wish, in: group) : nil, dragSource: dragSource)
                        .accessibilityFocused($groupWishFocus, equals: wish.id)
                case let .group(group, wishes):
                    NativeManagedWishGroupTile(group: group, wishes: wishes, width: width,
                                               management: groupManagement(group), openerFocus: $groupCardFocus,
                                               dragSource: dragSource) {
                        path.append(.group(group.id))
                    }
                }
        }
    }

    private var canDragWishes: Bool {
        section == .wishes && sphere == nil && !showingClients && !store.isSaving && !store.isRefreshing
            && editor == nil && listEditor == nil && wishEditor == nil && wishDetails == nil && planning == nil && !showingFriends
    }

    private var selectedGroupingListID: String? {
        selection?.tile?.list?.id ?? store.board?.lists.first(where: \.isGeneral)?.id
    }

    private func dropWish(scope: NativeWishOrderScope, source: String, target: String,
                          placement: NativeCollectionDrag.Placement) async throws {
        let openedGroup: String?
        if case let .group(id)? = path.last { openedGroup = id } else { openedGroup = nil }
        guard canDragWishes, scope.selectedID == selection?.tile?.id, scope.space == space,
              scope.groupID == openedGroup, let board = store.board, scope.matches(board) else { return }
        if placement != .group {
            _ = try await store.reorderWishes(scope: scope, sourceID: source, targetID: target, after: placement == .after,
                                              expectedAccountID: account.id)
            return
        }
        guard scope.groupID == nil, let listID = selectedGroupingListID,
              let from = scope.items.first(where: { $0.id == source && !$0.isGroup }),
              let entry = selection?.entries.first(where: { $0.id == target }) else { return }
        switch entry {
        case let .wish(wish):
            try await changeGroup(.create(listID: listID, space: space, wishIDs: [from.wishIDs[0], wish.id]))
        case let .group(group, _):
            try await changeGroup(.add(group, wishID: from.wishIDs[0]))
        }
    }

    private func groupManagement(_ group: WishGroupInfo) -> NativeWishGroupManagement {
        let lists = store.board?.lists ?? []
        let available = lists.filter { $0.id != group.listId }
        let targets = available.filter(\.isGeneral) + available.filter { !$0.isGeneral && $0.category == space }
        return .init(moveTargets: targets, busy: store.isSaving || store.isRefreshing, change: changeGroup)
    }

    private func groupActions(for wish: RollappWish, in group: WishGroupInfo?) -> NativeWishCardGroupActions? {
        guard wish.sharedBy == nil, let selection,
              let listID = group?.listId ?? selectedGroupingListID else { return nil }
        let destinations = selection.entries.compactMap { entry -> WishGroupInfo? in
            if case let .group(item, _) = entry, item.listId == listID { return item }
            return nil
        }
        return .init(listID: listID, space: space, group: group, destinations: destinations,
                     busy: store.isSaving || store.isRefreshing, change: changeGroup)
    }

    private func changeGroup(_ mutation: NativeWishGroupMutation) async throws {
        try await store.changeWishGroup(mutation, expectedAccountID: account.id)
        if case let .group(id)? = path.last, mutation.group?.id == id,
           selection?.entries.contains(where: { $0.id == "group/" + id }) != true {
            path.removeLast()
            if case let .remove(_, wishID) = mutation { groupWishFocus = wishID }
        }
    }

    private var showsBusinessAdd: Bool {
        showingClients && NativeBusinessOfferComposer.acceptsItems(for: account)
    }

    private func dock(desktop: Bool, width: CGFloat) -> some View {
        RollappActionDock(account: account, width: width, hasAdd: hasDockAdd, hasGraph: showsWishGraph,
                          reopenAssistant: assistantReopen, beforeOpening: { menu = nil },
                          onAssistantDestination: openAssistantDestination,
                          openPlanning: { planning = .init($0) }) {
            if !desktop {
                sphereButton
                if !showingClients { scopeControl }
                else { Spacer(minLength: 0) }
            } else {
                Spacer(minLength: 0)
            }
        } add: {
            if showsBusinessAdd {
                Button { menu = nil; creatingBusinessOfferItem = true } label: {
                    RollappControl(symbol: "plus", prominent: canCreateBusinessOfferItem)
                }
                .disabled(!canCreateBusinessOfferItem || store.isSaving || store.isRefreshing)
                .accessibilityLabel("Добавить товар")
            } else if showsLabAdd || showsPerformanceImport || acceptsContactAdd || acceptsAboutAdd {
                let title = if showsPerformanceImport { "Импортировать PDF" }
                    else if acceptsContactAdd { "Добавить контакт" }
                    else if acceptsAboutAdd { "Добавить блок" }
                    else { "Добавить анализ" }
                Button { menu = nil; collectionAddAction = .record } label: {
                    RollappControl(symbol: "plus", prominent: canAddCollectionRecord)
                }
                .disabled(!canAddCollectionRecord)
                .accessibilityLabel(title)
            } else if collectionAddSection != nil {
                Button { toggle(.add) } label: {
                    RollappControl(symbol: "plus", prominent: canAddCollectionRecord)
                }
                .disabled(!canAddCollectionRecord)
                .accessibilityLabel("Добавить")
            } else if acceptsCVAdd {
                Button { toggle(.add) } label: {
                    RollappControl(symbol: "plus", prominent: true)
                }
                .accessibilityLabel("Добавить")
                .accessibilityIdentifier("native-cv-dock-add")
            } else if showsAdd {
                Button {
                    switch section {
                    case .announcements: menu = nil; editor = .announcement(nil)
                    case .sales: menu = nil; editor = .sale(.init(space: space))
                    default: toggle(.add)
                    }
                } label: { RollappControl(symbol: "plus", prominent: true) }
                    .accessibilityLabel("Добавить")
            }
        }
    }

    private var sphereButton: some View {
        RollappSphereSwitcher(account: account, active: showingClients ? .clients : sphere.map(RollappSphereDestination.sphere) ?? .wishlist) {
            routeFromPresentation(.sphere($0))
        }
    }

    @ViewBuilder private var scopeControl: some View {
        if !showingClients {
            spaceButton
        } else {
            RollappBusinessCategoryLabel(account: account)
                .frame(maxWidth: .infinity, minHeight: RollappStyle.control)
        }
    }

    private var spaceButton: some View {
        let brands = sphere == nil && section == .brands
        let label = sphereTab?.title ?? (brands ? "Бизнес-аккаунты" : space.title)
        return Button { toggle(.spaces) } label: {
            RollappScopeControlLabel(title: label) {
                if let sphereTab {
                    if sphereTab.id == "contacts" { RollappGlyph(symbol: sphereTab.symbol) }
                } else {
                    RollappGlyph(symbol: brands ? "building.2" : space.symbol)
                }
            }
        }
        .buttonStyle(.plain)
        .disabled(brands && brandAccounts.isEmpty)
        .accessibilityLabel(brands ? label : "Раздел сервиса \(sphere?.rawValue ?? "Вишлист")")
        .accessibilityValue(brands ? "Все бизнес-аккаунты" : label)
    }

    private func toggle(_ next: DockMenu) { menu = menu == next ? nil : next }

    @ViewBuilder private var dockMenu: some View {
        if let menu {
            ViewThatFits(in: .vertical) {
                menuItems(menu)
                ScrollView { menuItems(menu) }
                    .frame(maxHeight: 240)
            }
            .padding(8)
            .frame(maxWidth: menu == .add ? 240 : 360)
            .background(RollappStyle.card, in: RoundedRectangle(cornerRadius: 24))
            .overlay(RoundedRectangle(cornerRadius: 24).strokeBorder(RollappStyle.border))
        }
    }

    @ViewBuilder private func menuItems(_ menu: DockMenu) -> some View {
        VStack(spacing: 0) {
            switch menu {
            case .spaces:
                if let sphere {
                    ForEach(sphere.tabs) { tab in
                        menuRow(tab.title, icon: tab.symbol, selected: tab.id == sphereTab?.id) {
                            guard tab.id != sphereTab?.id else { self.menu = nil; return }
                            navigateFromSphere {
                                sphereDraftChanged = false
                                sphereTabs[sphere] = tab.id
                            }
                        }
                    }
                } else if section == .brands {
                    menuRow("Все бизнес-аккаунты", icon: "building.2", selected: true) { self.menu = nil }
                    ForEach(brandAccounts) { brand in
                        menuRow(brand.title, icon: "building.2") { openBrand(brand) }
                    }
                } else {
                    ForEach(WishSpace.allCases) { item in
                        menuRow(item.title, icon: item.symbol, selected: space == item) { selectSpace(item) }
                    }
                }
            case .add:
                if let collection = collectionAddSection {
                    menuRow(collection.addTitle, icon: "plus") {
                        self.menu = nil
                        collectionAddAction = .record
                    }
                    menuRow(collection.newContainerTitle, icon: "list.bullet.badge.plus") {
                        self.menu = nil
                        collectionAddAction = .list
                    }
                } else if acceptsCVAdd {
                    ForEach(cvAddOptions) { option in
                        menuRow(option.addTitle, icon: "plus") {
                            self.menu = nil
                            cvAddAction = option
                        }
                    }
                } else {
                    menuRow("Добавить желание", icon: "plus") {
                        self.menu = nil
                        wishEditor = .init(wish: nil, space: space, list: selection?.tile?.list)
                    }
                    if store.board != nil {
                        menuRow("Новая потребность", icon: "calendar.badge.plus") {
                            self.menu = nil
                            creatingPurchaseNeed = true
                        }
                        menuRow("Новая подписка", icon: "repeat") {
                            self.menu = nil
                            creatingSubscription = true
                        }
                    }
                    menuRow("Новый список", icon: "list.bullet.badge.plus") {
                        self.menu = nil
                        listEditor = .init(list: nil, space: space)
                    }
                }
            }
        }
    }

    private func menuRow(_ title: String, icon: String, selected: Bool = false, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 16) {
                RollappGlyph(symbol: icon).frame(width: 24)
                Text(title).font(RollappStyle.font(18))
                Spacer()
                if selected { Image(systemName: "checkmark") }
            }
            .padding(.horizontal, 12)
            .frame(minHeight: 48)
            .foregroundStyle(RollappStyle.foreground)
            .background(selected ? RollappStyle.secondary : .clear, in: RoundedRectangle(cornerRadius: 12))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(selected ? .isSelected : [])
    }

    private var shareURL: URL? {
        if showingClients {
            return RollappURL.addingQuery([.init(name: "tab", value: storefrontSpace.rawValue)],
                                         to: RollappURL.page("app/business/access"))
        }
        if let sphere, let sphereTab {
            let base = "app/spheres/\(sphere.id)"
            var query = [URLQueryItem(name: "tab", value: sphereTab.id)]
            if spherePage == .offers { query.append(.init(name: "view", value: "offers")) }
            return RollappURL.addingQuery(query, to: RollappURL.page(spherePage == .content ? base : base + "/business/catalog"))
        }
        switch section {
        case .wishes: break
        case .calendar:
            return RollappURL.page(account.address + "/calendar/book")
        case .announcements:
            return RollappURL.addingQuery([.init(name: "tab", value: space.rawValue)],
                                         to: RollappURL.page(account.address + "/" + section.rawValue))
        case .feed, .brands:
            let parameters = [URLQueryItem(name: "tab", value: space.rawValue)] +
                (section == .brands ? [URLQueryItem(name: "source", value: "brands")] : [])
            return RollappURL.addingQuery(parameters, to: RollappURL.page("app/wishes/catalog"))
        case .offers, .sales:
            return RollappURL.addingQuery([.init(name: "tab", value: space.rawValue)],
                                         to: RollappURL.page("app/wishes/" + section.rawValue))
        case .store:
            return RollappURL.addingQuery([.init(name: "tab", value: space.rawValue)], to: RollappURL.page("app/store"))
        }
        if let list = selection?.tile?.list {
            if list.privacy == "private" { return nil }
            if list.privacy == "link", let token = list.shareToken { return NativeSharedWishlistRoute.webAddress(token: token) }
            return RollappURL.page(account.address + "/lists/" + list.id)
        }
        return RollappURL.page(account.address + "/" + space.rawValue)
    }

    private func openAssistantDestination(_ target: NativeAssistantDestination) {
        switch target {
        case let .wish(draft):
            let list = (store.board?.lists ?? []).first {
                $0.category == .products && !$0.isGeneral &&
                    draft.listName?.caseInsensitiveCompare($0.title) == .orderedSame
            }
            reviewingAssistantWish = true
            wishEditor = .init(wish: nil, space: .products, list: list, assistantDraft: draft)
        case let .task(draft, event):
            navigateFromSphere { planning = .tasks(event ? .calendar : .todo, day: draft.day, draft: draft) }
        case let .note(draft):
            navigateFromSphere { planning = .notes(draft: draft) }
        case let .noteSource(id):
            navigateFromSphere { planning = .notes(note: id) }
        case let .section(section):
            navigateFromSphere {
                switch section {
                case .todo: planning = .tasks(.todo)
                case .calendar: planning = .tasks(.calendar)
                case .kanban: planning = .tasks(.kanban)
                case .notes: planning = .notes()
                case .wishlist:
                    path = []
                    selectSphere(nil)
                    self.section = .wishes
                case let .sphere(sphere, tab):
                    guard account.canOpenSphere(sphere.id) else { return }
                    path = []
                    selectSphere(sphere)
                    spherePage = .content
                    if let tab { sphereTabs[sphere] = tab.id }
                }
            }
        }
    }

    private var noteAssistant: NativeNoteAssistantEntry {
        .init(account: account, workspace: assistant) { routeFromPresentation(.assistant($0)) }
    }

    private func routeFromPresentation(_ action: RollappShellAction) {
        if showingFriends {
            afterFriends = action
            showingFriends = false
        } else if planning != nil {
            afterPlanning = action
            planning = nil
        } else {
            switch action {
            case .home:
                navigateFromSphere {
                    path = []
                    selectSphere(nil)
                    selectSpace(.products)
                    section = .wishes
                    returnHome = UUID()
                }
            case let .sphere(destination):
                guard RollappSphereDestination.available(to: account).contains(destination) else { return }
                switch destination {
                case .clients: openBusinessClients()
                case .wishlist: navigateFromSphere { path = []; selectSphere(nil) }
                case let .sphere(next): navigateFromSphere { path = []; selectSphere(next) }
                }
            case let .assistant(destination):
                openAssistantDestination(destination)
            }
        }
    }

    private func finishFriends() {
        guard let afterFriends else { return }
        self.afterFriends = nil
        routeFromPresentation(afterFriends)
    }

    private func finishPlanning() {
        guard let afterPlanning else { return }
        self.afterPlanning = nil
        routeFromPresentation(afterPlanning)
    }

    private func editorDismissed() {
        menu = nil
        if let opener = groupEditorOpener {
            groupEditorOpener = nil
            if path.last == .group(opener.groupID),
               case let .group(_, wishes)? = selection?.entries.first(where: { $0.id == "group/" + opener.groupID }),
               wishes.contains(where: { $0.id == opener.wishID }) {
                groupWishFocus = opener.wishID
            }
        }
        guard reviewingAssistantWish else { return }
        reviewingAssistantWish = false
        if let saved = assistantWishSaved {
            assistantWishSaved = nil
            path = []
            selectSphere(nil)
            section = .wishes
            space = saved.category ?? .products
            wishDetails = .init(wish: saved, account: account)
        } else {
            assistantReopen = UUID()
        }
    }
}
