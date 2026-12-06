import SwiftUI
import UIKit

struct FriendsScreen: View {
    @Environment(\.dismiss) private var dismiss
    @EnvironmentObject private var store: RollappStore
    @State private var scope: FriendScope?
    @State private var lastSections: [FriendScope?] = []
    @State private var search = ""
    @State private var directory: Directory?
    @State private var selectedAddress: String?
    @State private var showingProfile = false
    @State private var changedPerson: RollappPerson?
    @State private var error: String?
    @State private var revision = 0
    @State private var planning: NativePlanningFlow.Destination?
    @State private var afterPlanning: RollappShellAction?
    @State private var shareNotice: UUID?

    private let sourceSpace: WishSpace?
    let onShellAction: (RollappShellAction) -> Void

    init(initialSection: FriendScope? = .discover, sourceSpace: WishSpace? = nil,
         onShellAction: @escaping (RollappShellAction) -> Void) {
        _scope = State(initialValue: initialSection)
        self.sourceSpace = sourceSpace
        self.onShellAction = onShellAction
    }

    private struct Query: Equatable {
        let scope: FriendScope
        let search: String
        let revision: Int
    }

    private struct Directory {
        let query: Query
        let result: Result<[RollappPerson], Error>
    }

    private var query: Query? {
        guard let scope else { return nil }
        let text = search.trimmed
        return Query(scope: scope, search: text.hasPrefix("@") ? String(text.dropFirst()) : text, revision: revision)
    }

    var body: some View {
        NavigationStack {
            GeometryReader { geometry in
                if case let .signedIn(account) = store.session {
                    page(account: account, size: geometry.size)
                }
            }
            .background(RollappStyle.background.ignoresSafeArea())
            .toolbar(.hidden, for: .navigationBar)
            .navigationDestination(item: $selectedAddress) { address in
                PublicWishlistScreen(address: address, subscriptionChanged: { revision += 1 })
            }
            .fullScreenCover(isPresented: $showingProfile) {
                if case let .signedIn(account) = store.session {
                    NativeProfileSettingsPresentation(account: account)
                }
            }
            .fullScreenCover(item: $planning, onDismiss: finishPlanning) { destination in
                NativePlanningFlow(destination, onAssistantAction: { leavePlanning(.assistant($0)) })
                    .environment(\.rollappShellNavigation, leavePlanning)
            }
        }
        .environment(\.rollappShellNavigation, onShellAction)
        .preferredColorScheme(.dark)
        .task(id: query) { [query] in
            if let query { await load(query, debounce: !query.search.isEmpty) }
        }
        .task(id: shareNotice) {
            guard shareNotice != nil else { return }
            try? await Task.sleep(for: .seconds(2))
            if !Task.isCancelled { shareNotice = nil }
        }
        .confirmationDialog("Отписаться?", isPresented: Binding(get: { changedPerson != nil }, set: {
            if !$0 { changedPerson = nil }
        }), titleVisibility: .visible, presenting: changedPerson) { person in
            Button("Отписаться") { setFollowing(false, person) }
            Button("Отмена", role: .cancel) {}
        } message: { person in
            Text(person.name)
        }
        .rollappError($error)
    }

    private func page(account: RollappAccount, size: CGSize) -> some View {
        let width = size.width
        let wide = width >= 768
        let contentTop: CGFloat = width <= 560 ? 96 : 120
        return ScrollViewReader { scroll in
            ScrollView {
                VStack(spacing: 24) {
                    sectionButtons.id("friends-directory-top")
                    if let query {
                        if showsSearch(query) { searchField(query.scope, compact: width <= 820) }
                        results(for: query, compact: width <= 820)
                    } else {
                        NativeFriendMap(accountID: account.id, width: width, height: size.height) {
                            scroll.scrollTo(NativeFriendMap.canvasID, anchor: .top)
                        }
                    }
                }
                .frame(maxWidth: 576)
                .padding(.horizontal, RollappStyle.inset(width))
                .padding(.top, contentTop)
                .padding(.bottom, RollappDockMetrics.clearance(for: account))
                .frame(maxWidth: .infinity)
            }
            .rollappTransparentScrollEdge()
            .scrollDismissesKeyboard(.interactively)
            .refreshable { if let query { await load(query, debounce: false) } }
            .onChange(of: scope) { _, _ in scroll.scrollTo("friends-directory-top", anchor: .top) }
            .overlay(alignment: .top) {
                header(account, width: width, wide: wide)
            }
            .overlay(alignment: .bottom) {
                RollappActionDock(account: account, width: width,
                    onAssistantDestination: { onShellAction(.assistant($0)) },
                    openPlanning: { planning = .init($0) }) {
                    if !wide { sphereSwitcher(account) }
                    Spacer(minLength: 0)
                } add: { EmptyView() }
            }
        }
    }

    private func header(_ account: RollappAccount, width: CGFloat, wide: Bool) -> some View {
        VStack(spacing: RollappStyle.gap) {
            RollappAppHeader(width: width) {
                RollappHomeButton { onShellAction(.home) }
                if wide { sphereSwitcher(account) }
                Button(action: back) { RollappControl(symbol: "chevron.left", glass: true) }
                    .accessibilityLabel(lastSections.isEmpty ? "Закрыть" : "Назад")
                    .keyboardShortcut(.cancelAction)
            } scope: {
                EmptyView()
            } trailing: {
                NativeStoryAvatar(account: account, openProfile: { showingProfile = true })
                    .id(account.id)
                Button(action: share) { RollappControl(symbol: "square.and.arrow.up") }
                    .accessibilityLabel("Поделиться")
            }
            if shareNotice != nil {
                Text("Ссылка скопирована").font(RollappStyle.font(14, weight: 500))
                    .padding(.horizontal, 16).padding(.vertical, 10)
                    .background(RollappStyle.secondary, in: Capsule())
            }
        }
    }

    private func sphereSwitcher(_ account: RollappAccount) -> some View {
        RollappSphereSwitcher(account: account, active: .wishlist) { onShellAction(.sphere($0)) }
    }

    private func share() {
        let path = switch scope {
        case .subscriptions: "app/friends/subscriptions"
        case .followers: "app/friends/followers"
        case .discover: "app/friends/search"
        case nil: "app/friends/map"
        }
        let link = RollappURL.page(path)
        UIPasteboard.general.url = sourceSpace.flatMap {
            RollappURL.addingQuery([URLQueryItem(name: "tab", value: $0.rawValue)], to: link)
        } ?? link
        shareNotice = UUID()
    }

    private func back() {
        if let previous = lastSections.popLast() {
            showSection(previous)
        } else {
            dismiss()
        }
    }

    private func showSection(_ next: FriendScope?) {
        search = ""
        scope = next
    }

    private func leavePlanning(_ action: RollappShellAction) {
        afterPlanning = action
        planning = nil
    }

    private func finishPlanning() {
        guard let afterPlanning else { return }
        self.afterPlanning = nil
        onShellAction(afterPlanning)
    }

    private var sectionButtons: some View {
        let sections: [FriendScope?] = FriendScope.allCases.map(Optional.some) + [nil]
        return FriendTabsLayout {
            ForEach(sections, id: \.self) { item in
                Button {
                    guard scope != item else { return }
                    lastSections.append(scope)
                    showSection(item)
                } label: {
                    Text(item?.title ?? "Карта")
                        .font(RollappStyle.font(18)).lineLimit(1)
                        .padding(.horizontal, 12)
                        .frame(maxWidth: .infinity, minHeight: RollappStyle.control)
                        .background(scope == item ? RollappStyle.secondary : .clear, in: RoundedRectangle(cornerRadius: 10))
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(scope == item ? .isSelected : [])
            }
        }
        .padding(5)
        .background(RollappStyle.card, in: RoundedRectangle(cornerRadius: 14))
        .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(RollappStyle.border).allowsHitTesting(false))
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Разделы друзей")
    }

    private func showsSearch(_ query: Query) -> Bool {
        if query.scope == .discover || !search.isEmpty { return true }
        guard let directory, directory.query.scope == query.scope,
              case let .success(people) = directory.result else { return false }
        return !people.isEmpty
    }

    private func searchField(_ scope: FriendScope, compact: Bool) -> some View {
        HStack(spacing: compact ? 16 : 18) {
            RollappGlyph(symbol: "magnifyingglass", size: 16).foregroundStyle(RollappStyle.muted)
            TextField(scope.searchPrompt, text: $search,
                      prompt: Text(scope.searchPrompt).foregroundStyle(RollappStyle.muted))
                .font(RollappStyle.font(compact ? 18 : 19, weight: 600))
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .submitLabel(.search)
            if !search.isEmpty {
                Button("Очистить поиск", systemImage: "xmark") { search = "" }
                    .labelStyle(.iconOnly)
                    .frame(width: RollappStyle.control, height: RollappStyle.control)
                    .buttonStyle(.plain)
            }
        }
        .padding(.leading, 9)
        .padding(.trailing, 4)
        .frame(height: RollappStyle.control)
        .background(RollappStyle.card, in: RoundedRectangle(cornerRadius: 10))
        .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(RollappStyle.border).allowsHitTesting(false))
    }

    @ViewBuilder private func results(for query: Query, compact: Bool) -> some View {
        if let directory, directory.query == query {
            switch directory.result {
            case let .success(people) where !people.isEmpty:
                LazyVStack(spacing: compact ? 18 : 24) {
                    ForEach(people) { person in
                        HStack(spacing: compact ? 7 : 12) {
                            Button {
                                selectedAddress = person.address
                            } label: {
                                HStack(spacing: 12) {
                                    AvatarImage(name: person.name, avatarURL: person.avatarUrl, size: 48)
                                    VStack(alignment: .leading, spacing: 2) {
                                        Text(person.name).font(RollappStyle.font(compact ? 16 : 19, weight: 650))
                                        if compact {
                                            Text("@\(person.username) · \(wishCountLabel(person.wishCount))")
                                                .font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
                                        }
                                    }
                                    .lineLimit(1)
                                    .frame(maxWidth: .infinity, alignment: .leading)
                                }
                                .contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                            if person.isFollowing && person.isFollower {
                                Image(systemName: "star.fill").font(.system(size: compact ? 22 : 25))
                                    .foregroundStyle(.yellow)
                                    .frame(width: compact ? 40 : 44, height: 44)
                                    .accessibilityLabel("Взаимная подписка")
                            }
                            Menu {
                                Button("Открыть профиль", systemImage: "person.crop.circle") {
                                    selectedAddress = person.address
                                }
                                Button(person.isFollowing ? "Отписаться" : "Подписаться",
                                       systemImage: person.isFollowing ? "xmark" : "person.badge.plus") {
                                    if person.isFollowing { changedPerson = person }
                                    else { setFollowing(true, person) }
                                }
                                .disabled(store.isSaving || store.isRefreshing)
                            } label: { RollappControl(symbol: "ellipsis") }
                                .accessibilityLabel("Действия для \(person.name)")
                        }
                        .frame(minHeight: compact ? 60 : 72)
                    }
                }
            case .success:
                RollappEmptyState(symbol: query.scope.symbol,
                    title: query.search.isEmpty ? query.scope.emptyTitle : "Никого не нашли",
                    message: query.search.isEmpty ? query.scope.emptyMessage : FriendScope.discover.emptyMessage)
            case let .failure(error):
                SocialLoadError(title: "Не удалось загрузить людей", error: error) { revision += 1 }
            }
        } else {
            ProgressView("Загрузка…").frame(maxWidth: .infinity, minHeight: 100)
        }
    }

    private func load(_ query: Query, debounce: Bool) async {
        do {
            if debounce { try await Task.sleep(for: .milliseconds(220)) }
            let people = try await store.people(scope: query.scope, search: query.search)
            guard !Task.isCancelled, query == self.query else { return }
            directory = Directory(query: query, result: .success(people))
        } catch {
            guard !Task.isCancelled, !(error is CancellationError), query == self.query else { return }
            directory = Directory(query: query, result: .failure(error))
        }
    }

    private func setFollowing(_ following: Bool, _ person: RollappPerson) {
        Task {
            do {
                try await store.setFollowing(following, address: person.address)
                revision += 1
            } catch { self.error = error.localizedDescription }
        }
    }
}

private struct FriendTabsLayout: Layout {
    private let gap: CGFloat = 4
    private let height = RollappStyle.control

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let ideals = subviews.map { $0.sizeThatFits(.unspecified).width }
        let width = proposal.width ?? ideals.reduce(0, +) + CGFloat(max(0, ideals.count - 1)) * gap
        let count = rows(ideals, width: width).count
        return CGSize(width: width, height: CGFloat(count) * height + CGFloat(max(0, count - 1)) * gap)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        var y = bounds.minY
        var index = subviews.startIndex
        for row in rows(subviews.map { $0.sizeThatFits(.unspecified).width }, width: bounds.width) {
            let extra = max(0, bounds.width - row.reduce(0, +) - CGFloat(row.count - 1) * gap) / CGFloat(row.count)
            var x = bounds.minX
            for ideal in row {
                let width = ideal + extra
                subviews[index].place(at: CGPoint(x: x, y: y), anchor: .topLeading,
                                      proposal: ProposedViewSize(width: width, height: height))
                x += width + gap
                index = subviews.index(after: index)
            }
            y += height + gap
        }
    }

    private func rows(_ ideals: [CGFloat], width: CGFloat) -> [[CGFloat]] {
        var rows: [[CGFloat]] = []
        var current: [CGFloat] = []
        var used: CGFloat = 0
        for ideal in ideals {
            let size = min(width, ideal)
            if !current.isEmpty && used + gap + size > width {
                rows.append(current)
                current = []
                used = 0
            }
            used += (current.isEmpty ? 0 : gap) + size
            current.append(size)
        }
        if !current.isEmpty { rows.append(current) }
        return rows
    }
}

struct PublicWishlistScreen: View {
    @EnvironmentObject private var store: RollappStore
    @Environment(\.rollappBusinessGrant) private var grant
    @State private var space: WishSpace
    @State private var listID: String?
    @State private var profile: Result<RollappPublicProfile, Error>?
    @State private var loadedProfileViewer: String?
    @State private var openedGroup: String?
    @State private var detail: RollappWish?
    @State private var guestDetail: NativeGuestWishRoute?
    @State private var wishEditor: NativeWishFormRoute?
    @State private var publication: WishlistSection?
    @State private var listEditor: NativeWishListFormRoute?
    @State private var listSettingsOpener: String?
    @AccessibilityFocusState private var listSettingsFocus: String?
    @State private var linkedTarget: NativePublicWishlistTarget?
    @State private var missingTarget: NativePublicWishlistTarget?
    @State private var listing: NativeBusinessItem?
    @State private var storefrontReady: NativeStorefrontScope?
    @State private var storefrontAdd: UUID?
    @State private var contactCard: RollappAccount?
    @State private var settings: RollappAccount?
    @State private var announcementEditor: NativeAnnouncement?
    @State private var giftCardRoute: NativeGiftCardRoute?
    @State private var copiedLink = false
    @State private var error: String?
    @State private var confirmUnfollow = false
    @State private var revision = 0
    @State private var showingProfileSignIn = false
    @State private var requestedPublication: WishlistSection?

    let address: String
    var close: (() -> Void)?
    let returnLabel: String
    var openBusinessClients: (() -> Void)?
    var subscriptionChanged: () -> Void
    let grantedSpace: WishSpace?

    private struct ProfileLoad: Equatable {
        let accountID: String?
        let revision: Int
    }

    private var viewerID: String? {
        guard case let .signedIn(account) = store.session else { return nil }
        return account.id
    }

    private var visibleProfile: Result<RollappPublicProfile, Error>? {
        loadedProfileViewer == viewerID ? profile : nil
    }

    init(address: String, initialSpace: WishSpace = .products, initialListID: String? = nil,
         initialPublication: WishlistSection? = nil, initialTarget: NativePublicWishlistTarget? = nil, close: (() -> Void)? = nil,
         returnLabel: String = "Назад",
         grantedSpace: WishSpace? = nil, openBusinessClients: (() -> Void)? = nil,
         subscriptionChanged: @escaping () -> Void = {}) {
        self.address = address
        self.close = close
        self.returnLabel = returnLabel
        self.grantedSpace = grantedSpace
        self.openBusinessClients = openBusinessClients
        self.subscriptionChanged = subscriptionChanged
        _space = State(initialValue: initialSpace)
        _listID = State(initialValue: initialListID)
        _publication = State(initialValue: initialPublication)
        _linkedTarget = State(initialValue: initialTarget)
    }

    var body: some View {
        GeometryReader { geometry in
            let width = geometry.size.width
            let inset = RollappStyle.inset(width)
            ScrollView {
                VStack(spacing: 24) {
                    switch visibleProfile {
                    case let .success(data):
                        if let missingTarget {
                            VStack(spacing: 16) {
                                RollappEmptyState(symbol: "link", title: missingTarget.missingTitle,
                                                 message: "Ссылка устарела или доступ к этой странице ограничен.")
                                Button("Вернуться к профилю") {
                                    linkedTarget = nil
                                    self.missingTarget = nil
                                }.buttonStyle(RollappPageActionStyle())
                            }
                            .frame(maxWidth: RollappStyle.collectionWidth)
                            .padding(.horizontal, inset)
                        } else {
                            content(data, width: width, inset: inset)
                        }
                    case let .failure(error):
                        SocialLoadError(title: "Не удалось загрузить профиль", error: error) { revision += 1 }
                    case nil: ProgressView("Загрузка…").frame(maxWidth: .infinity, minHeight: 100)
                    }
                }
                .padding(.vertical, 24)
                .padding(.bottom, editableListProfile == nil ? 0 : RollappStyle.control + RollappDockMetrics.bottom)
                .frame(maxWidth: .infinity)
            }
            .rollappTransparentScrollEdge(.vertical)
            .refreshable { revision += 1 }
            .overlay(alignment: .bottomTrailing) {
                if let scope = currentStorefront, storefrontReady == scope {
                    Button { storefrontAdd = UUID() } label: {
                        RollappControl(symbol: "plus", prominent: true, glass: true)
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(scope.addTitle)
                    .accessibilityIdentifier("native-storefront-add")
                    .padding(.trailing, RollappStyle.chromeInset(width))
                    .padding(.bottom, RollappDockMetrics.bottom)
                } else if let data = editableListProfile {
                    publicListAdd(data)
                        .padding(.trailing, RollappStyle.chromeInset(width))
                        .padding(.bottom, RollappDockMetrics.bottom)
                }
            }
        }
        .background(RollappStyle.background.ignoresSafeArea())
        .onPreferenceChange(NativeStorefrontAvailability.self) { storefrontReady = $0 }
        .navigationTitle("Вишлист")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar(.visible, for: .navigationBar)
        .toolbarBackground(.hidden, for: .navigationBar)
        .navigationDestination(item: $openedGroup) { groupID in
            profileGroup(groupID).modifier(NativeGuestWishCardSaving())
        }
        .toolbar {
            if let close {
                ToolbarItem(placement: .cancellationAction) {
                    Button(action: close) { RollappControl(symbol: "arrow.left", glass: true) }
                        .buttonStyle(.plain)
                        .accessibilityLabel(returnLabel)
                        .accessibilityIdentifier("native-public-profile-back")
                }
            }
            ToolbarItem(placement: .topBarTrailing) {
                Button {
                    UIPasteboard.general.url = shareAddress
                    copiedLink = true
                } label: { RollappControl(symbol: copiedLink ? "checkmark" : "square.and.arrow.up", glass: true) }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Поделиться профилем")
            }
        }
        .fullScreenCover(item: $detail) { wish in
            if case let .success(data) = profile, data.isOwner, grant == nil, grantedSpace == nil {
                NativeOwnWishDetails(route: .init(wish: wish, account: data.profile, lists: data.board.lists),
                    onChanged: { updateWish($0, profileID: data.profile.id) }, onDeleted: removeWish,
                    onRepeated: { _ in revision += 1 })
            }
        }
        .fullScreenCover(item: $guestDetail) { item in
            NativeGuestWishDetails(route: item) { wish in updateWish(wish, profileID: item.profile.id) }
        }
        .fullScreenCover(item: $listing) { item in NativeBusinessItemDetails(item: item, space: space) }
        .fullScreenCover(item: $listEditor, onDismiss: restoreListSettingsFocus) { route in
            if case let .success(data) = profile, let owner = listOwner(data) {
                let list = route.list
                let formSpace = route.space
                WishListForm(list: list, space: formSpace, expectedAccountID: owner, didDelete: { removed in
                    listSettingsOpener = nil
                    if listID == removed { listID = "all" }
                    revision += 1
                }) { saved in
                    if list == nil { listID = saved.id }
                    revision += 1
                }
            }
        }
        .sheet(item: $contactCard) { account in
            NativeContactCardScreen(profile: account)
        }
        .sheet(isPresented: $showingProfileSignIn, onDismiss: {
            if viewerID != nil, let requestedPublication { publication = requestedPublication }
            requestedPublication = nil
        }) {
            RollappSignInScreen()
        }
        .fullScreenCover(item: $settings, onDismiss: { revision += 1 }) { account in
            NativeProfileSettingsPresentation(account: account)
        }
        .sheet(item: $announcementEditor) { item in
            NativeAnnouncementEditor(address: address, item: item) { revision += 1 }
        }
        .confirmationDialog("Отписаться?", isPresented: $confirmUnfollow, titleVisibility: .visible) {
            Button("Отписаться") { setFollowing(false) }
            Button("Отмена", role: .cancel) {}
        }
        .fullScreenCover(item: $giftCardRoute) { route in
            if case let .signedIn(account) = store.session {
                NativeGiftCardManager(accountID: account.id, route: route)
            }
        }
        .rollappError($error)
        .task(id: ProfileLoad(accountID: viewerID, revision: revision)) { await load(viewerID: viewerID) }
        .onChange(of: viewerID) { old, _ in
            if old != nil {
                profile = nil
                detail = nil
                guestDetail = nil
                listEditor = nil
                wishEditor = nil
                listing = nil
                announcementEditor = nil
                settings = nil
                giftCardRoute = nil
                publication = nil
            }
        }
        .task(id: copiedLink) {
            guard copiedLink else { return }
            try? await Task.sleep(for: .seconds(2))
            if !Task.isCancelled { copiedLink = false }
        }
        .rollappWishEditor(item: $wishEditor, didSave: { saved in
            if case let .success(data) = profile {
                if data.board.wishes.contains(where: { $0.id == saved.id }) { updateWish(saved, profileID: data.profile.id) }
                else { revision += 1 }
            }
        }, didDelete: removeWish)
        .modifier(NativeGuestWishCardSaving())
    }

    private func listOwner(_ data: RollappPublicProfile) -> String? {
        guard data.isOwner, data.profile.accountType != "business", grant == nil, grantedSpace == nil,
              case let .signedIn(account) = store.session, account.id == data.profile.id else { return nil }
        return account.id
    }

    private var editableListProfile: RollappPublicProfile? {
        guard publication == nil, missingTarget == nil, case let .success(data) = visibleProfile,
              listOwner(data) != nil else { return nil }
        return data
    }

    private func publicListAdd(_ data: RollappPublicProfile) -> some View {
        Menu {
            Button("Добавить желание") {
                let selected = data.board.selection(space: space, requested: listID).tile?.list
                wishEditor = .init(wish: nil, space: space, list: selected)
            }
            Button("Новый список") { listEditor = .init(list: nil, space: space) }
        } label: {
            RollappControl(symbol: "plus", prominent: true, glass: true)
        }
        .buttonStyle(.plain)
        .disabled(store.isSaving || store.isRefreshing)
        .accessibilityLabel("Добавить")
    }

    private func restoreListSettingsFocus() {
        guard let listSettingsOpener else { return }
        self.listSettingsOpener = nil
        if case let .success(data) = profile, listOwner(data) != nil,
           data.board.lists.contains(where: { $0.id == listSettingsOpener && $0.category == space }) {
            listSettingsFocus = listSettingsOpener
        }
    }

    private var shareAddress: URL {
        let data = try? profile?.get()
        let address = data?.profile.address ?? address
        if let publication,
           let url = RollappURL.addingQuery([.init(name: "tab", value: space.rawValue)],
                                           to: RollappURL.page(address + "/" + publication.rawValue)) { return url }
        if let listID, let list = data?.board.lists.first(where: { $0.id == listID }) {
            if list.privacy == "public" || list.privacy == "followers" {
                return RollappURL.page(address + "/lists/" + list.id)
            }
            if list.privacy == "link", let token = list.shareToken,
               let url = NativeSharedWishlistRoute.webAddress(token: token) { return url }
        }
        return RollappURL.page(address + "/" + space.rawValue)
    }

    private func content(_ data: RollappPublicProfile, width: CGFloat, inset: CGFloat) -> some View {
        let selection = data.board.selection(space: space, requested: listID)
        let business = data.profile.accountType == "business"
        return VStack(spacing: 24) {
            RollappProfileHero(account: data.profile, width: width,
                               openProfile: data.isOwner ? { settings = data.profile } : nil) {
                if data.isOwner, let member = data.profile.memberNumber {
                    Text("ID #\(member)").font(RollappStyle.font(18)).foregroundStyle(RollappStyle.muted)
                        .frame(minHeight: RollappStyle.control)
                }
                if business, let bio = data.profile.bio?.nonempty {
                    Text(bio).font(RollappStyle.font(18)).foregroundStyle(RollappStyle.muted)
                        .multilineTextAlignment(.center).lineSpacing(5)
                        .padding(.horizontal, inset).frame(maxWidth: 768)
                }
            }
            if !data.isOwner, let followers = data.followersCount, let following = data.followingCount {
                HStack(spacing: 20) {
                    Text("Подписки \(following)")
                    Text("Подписчики \(followers)")
                }
                .font(RollappStyle.font(18))
                .foregroundStyle(RollappStyle.muted)
            }
            if data.isOwner, business, let openBusinessClients {
                NativeBusinessProfileActions(width: width, clients: false, openClients: openBusinessClients) {
                    publication = nil
                }
            }
            if grantedSpace == nil {
                profileActions(data, width: width)
                spacePicker
            }

            if let publication {
                NativeProfilePublications(address: data.profile.address, section: publication, revision: revision) { item in
                    announcementEditor = item
                }
                .id(publication).frame(maxWidth: RollappStyle.collectionWidth).padding(.horizontal, inset)
            } else if business {
                businessContent(data, width: width, inset: inset)
            } else {
                if !selection.tiles.isEmpty {
                    let owner = listOwner(data)
                    RollappWishlistListRail(selection: selection, width: width, mood: tileMood(data), ownerID: owner,
                                            space: space, settingsEnabled: !store.isSaving && !store.isRefreshing,
                                            settingsFocus: $listSettingsFocus, select: { listID = $0 },
                                            settings: owner == nil ? nil : { list in
                        listSettingsOpener = list.id
                        listEditor = .init(list: list, space: space)
                    })
                    .id(space)
                }
                if selection.entries.isEmpty {
                    RollappEmptyState(symbol: "gift", title: "В этом списке пока нет желаний")
                        .frame(maxWidth: RollappStyle.collectionWidth).padding(.horizontal, inset)
                } else {
                    grid(selection.entries, data: data, width: width)
                        .frame(maxWidth: RollappStyle.collectionWidth).padding(.horizontal, inset)
                }
            }
        }
    }

    private func businessContent(_ data: RollappPublicProfile, width: CGFloat, inset: CGFloat) -> some View {
        let scope = storefrontScope(data)
        return VStack(spacing: 24) {
            if viewerID == nil {
                Button("Войти для просмотра витрины") { showingProfileSignIn = true }
                    .buttonStyle(RollappPageActionStyle())
            } else if grant == nil && grantedSpace == nil {
                NativeBusinessGiftCertificates { giftCardRoute = .storefront(data.profile.giftIssuer) }
            }
            if viewerID != nil, data.profile.businessCategory == "seller" {
                if let scope {
                    NativeSellerStorefront(scope: scope, width: width, addRequest: storefrontAdd, profileRevision: revision)
                        .id(scope)
                } else {
                    NativeBusinessItems(space: space, width: width, storefront: data.profile.username, revision: revision) { item in
                        listing = item
                    }
                    .id(space)
                }
            }
            if grant == nil, grantedSpace == nil, case let .signedIn(account) = store.session {
                NativeBusinessMarketplace(business: data.profile, accountID: account.id, width: width, revision: revision) {
                    space = .products
                    listID = nil
                }
                .id([account.id, data.profile.id])
            }
        }
        .frame(maxWidth: RollappStyle.collectionWidth).padding(.horizontal, inset)
        .padding(.bottom, scope == nil ? 0 : RollappDockMetrics.rowInset)
    }

    private var currentStorefront: NativeStorefrontScope? {
        guard publication == nil, case let .success(data) = profile else { return nil }
        return storefrontScope(data)
    }

    private func storefrontScope(_ data: RollappPublicProfile) -> NativeStorefrontScope? {
        guard data.isOwner, data.profile.manages(space), grant == nil, grantedSpace == nil else { return nil }
        let scope = NativeStorefrontScope(accountID: data.profile.id, space: space)
        return scope.canManage(store.session) ? scope : nil
    }

    private var spacePicker: some View {
        Menu {
                ForEach(WishSpace.allCases) { category in
                    Button {
                        if space != category {
                            listID = nil
                            publication = nil
                            space = category
                        }
                    } label: {
                        Label(category.title, systemImage: space == category ? "checkmark" : category.symbol)
                    }
                }
            } label: {
                Label(space.title, systemImage: "chevron.up.chevron.down")
                    .font(RollappStyle.font(18, weight: 500))
                    .padding(.horizontal, 24)
                    .frame(minHeight: RollappStyle.control)
                    .background(RollappStyle.card, in: Capsule())
                    .overlay(Capsule().strokeBorder(RollappStyle.border))
            }
        .accessibilityLabel("Раздел вишлиста")
        .accessibilityValue(space.title)
    }

    private func tileMood(_ data: RollappPublicProfile) -> Int? {
        guard data.profile.accountType != "business" else { return nil }
        if data.isOwner, case let .signedIn(account) = store.session, account.id == data.profile.id {
            return account.moodLevel ?? account.publicMood
        }
        return data.profile.publicMood
    }

    private func profileActions(_ data: RollappPublicProfile, width: CGFloat) -> some View {
        RollappHorizontalRail(width: width, inset: RollappStyle.chromeInset(width)) {
            if !data.isOwner {
                Button(data.isFollowing ? "Отписаться" : "Подписаться") {
                    if viewerID == nil { showingProfileSignIn = true }
                    else if data.isFollowing { confirmUnfollow = true }
                    else { setFollowing(true) }
                }
                .buttonStyle(RollappPageActionStyle(filled: !data.isFollowing))
                .disabled(store.isSaving || store.isRefreshing)
            }
            Button { contactCard = data.profile } label: { RollappControl(symbol: "qrcode", glass: true) }
                .buttonStyle(.plain).accessibilityLabel("Визитка")
            if grant == nil && data.profile.accountType == "business" {
                Button {
                    if viewerID == nil { showingProfileSignIn = true }
                    else { giftCardRoute = .storefront(data.profile.giftIssuer) }
                } label: { RollappControl(symbol: "gift", glass: true) }
                    .buttonStyle(.plain).accessibilityLabel("Выпустить подарочную карту \(data.profile.name)")
                    .accessibilityIdentifier("native-gift-profile-open")
            }
            if publication != nil {
                Button { publication = nil } label: { RollappControl(symbol: "gift") }
                    .buttonStyle(.plain).accessibilityLabel("Вишлист")
            }
            ForEach(space == .products ? [WishlistSection.calendar, .announcements] : [.calendar]) { item in
                Button {
                    if viewerID == nil {
                        requestedPublication = item
                        showingProfileSignIn = true
                    } else { publication = item }
                } label: { RollappControl(symbol: item.symbol, prominent: publication == item) }
                    .buttonStyle(.plain).accessibilityLabel(item.title)
                    .accessibilityAddTraits(publication == item ? .isSelected : [])
            }
        }
    }

    private func grid(_ entries: [WishBoardSelection.Entry], data: RollappPublicProfile, width: CGFloat) -> some View {
        let canEdit = data.isOwner && grant == nil && grantedSpace == nil
        let items = entries.compactMap(\.orderItem)
        let selected = data.board.selection(space: space, requested: listID).tile?.id
        let scope = selected.flatMap { id in
            listOwner(data) != nil && items.count > 1 && items.count == entries.count && !items.contains(where: \.isGroup)
                ? NativeWishOrderScope(space: space, selectedID: id, groupID: nil, items: items) : nil
        }
        return RollappWishGrid(entries: entries, width: width, scope: scope, enabled: canDragPublicWishes,
                               drop: reorderPublicWishes) { entry, dragSource in
                switch entry {
                case let .wish(wish):
                    WishCard(wish: wish, width: width, open: {
                        if canEdit { detail = wish }
                        else { guestDetail = guestRoute(wish, data: data) }
                    }, edit: canEdit ? { wishEditor = .init(wish: wish, space: wish.category ?? space) } : nil, space: space,
                       owner: canEdit ? .init(account: data.profile, lists: data.board.lists,
                           onChanged: { updateWish($0, profileID: data.profile.id) }, onDeleted: removeWish,
                           onRepeated: { _ in revision += 1 }) : nil,
                       guest: data.isOwner ? nil : .init(route: guestRoute(wish, data: data), onChanged: { updated in
                           updateWish(updated, profileID: data.profile.id)
                           revision += 1
                       }),
                       dragSource: dragSource)
                case let .group(group, wishes):
                    Button { openedGroup = group.id } label: {
                        GroupCard(group: group, wishes: wishes, width: width)
                    }
                    .buttonStyle(.plain)
                }
        }
    }

    @ViewBuilder private func profileGroup(_ groupID: String) -> some View {
        if case let .success(data) = visibleProfile,
           case let .group(group, wishes)? = data.board.selection(space: space, requested: listID).entries.first(where: {
               $0.id == "group/" + groupID
           }) {
            let readOnly = grant != nil || grantedSpace != nil
            let canEdit = data.isOwner && !readOnly
            PublicWishGroupScreen(group: group, wishes: wishes, isOwner: data.isOwner, canEdit: canEdit,
                space: space, route: { guestRoute($0, data: data) },
                onChanged: { updateWish($0, profileID: data.profile.id) }, onDeleted: removeWish,
                fundraisingReadOnly: readOnly, ownerAccount: canEdit ? data.profile : nil,
                ownerLists: data.board.lists, onRepeated: { _ in revision += 1 }, onGuestSaved: { revision += 1 })
                .id(viewerID)
        } else if visibleProfile == nil {
            ProgressView("Открываем группу…").navigationTitle("Группа")
        } else {
            ContentUnavailableView("Группа недоступна", systemImage: "gift").navigationTitle("Группа")
        }
    }

    private var canDragPublicWishes: Bool {
        !store.isSaving && !store.isRefreshing && publication == nil && listEditor == nil && wishEditor == nil
            && detail == nil && guestDetail == nil && missingTarget == nil
    }

    private func reorderPublicWishes(scope: NativeWishOrderScope, source: String, target: String,
                                     placement: NativeCollectionDrag.Placement) async throws {
        guard canDragPublicWishes, placement != .group, scope.space == space,
              case let .success(data) = profile, let accountID = listOwner(data),
              data.board.selection(space: space, requested: listID).tile?.id == scope.selectedID,
              scope.matches(data.board) else { return }
        do {
            let order = try await store.reorderWishes(scope: scope, sourceID: source, targetID: target,
                                                      after: placement == .after, expectedAccountID: accountID)
            if case var .success(latest) = profile, listOwner(latest) == accountID {
                latest.board.applyWishOrder(order)
                profile = .success(latest)
            }
        } catch {
            revision += 1
            throw error
        }
    }

    private func guestRoute(_ wish: RollappWish, data: RollappPublicProfile) -> NativeGuestWishRoute {
        .init(wish: wish, profile: data.profile, lists: data.board.lists,
              canInteract: grant == nil && grantedSpace == nil, viewerID: loadedProfileViewer,
              onUnavailable: { revision += 1 })
    }

    private func updateWish(_ wish: RollappWish, profileID: String) {
        guard case var .success(data) = visibleProfile, data.profile.id == profileID,
              let index = data.board.wishes.firstIndex(where: { $0.id == wish.id }) else { return }
        data.board.wishes[index] = wish
        if data.isOwner, let lists = wish.listIds { data.board.retireWishFromGroups(wish.id, keeping: lists) }
        profile = .success(data)
    }

    private func removeWish(_ id: String) {
        guard case var .success(data) = profile, data.isOwner else { return }
        data.board.wishes.removeAll { $0.id == id }
        data.board.retireWishFromGroups(id)
        profile = .success(data)
    }

    private func load(viewerID: String?) async {
        do {
            let data: RollappPublicProfile
            if let viewerID { data = try await store.publicProfile(address: address, expectedAccountID: viewerID) }
            else { data = try await store.guestPublicProfile(address: address) }
            try Task.checkCancellation()
            guard self.viewerID == viewerID else { return }
            loadedProfileViewer = viewerID
            profile = .success(data)
            resolveLinkedTarget(data)
        } catch {
            guard !Task.isCancelled, !(error is CancellationError), self.viewerID == viewerID else { return }
            loadedProfileViewer = viewerID
            profile = .failure(error)
        }
    }

    private func resolveLinkedTarget(_ data: RollappPublicProfile) {
        guard let target = linkedTarget else { return }
        switch target {
        case let .list(id):
            guard let list = data.board.lists.first(where: { $0.id == id }) else {
                missingTarget = target
                return
            }
            space = list.category
            listID = list.isGeneral ? "all" : list.id
        case let .wish(id):
            let authorized = data.board.wishes + (data.board.sharedWishes ?? [])
            guard let wish = authorized.first(where: { $0.id == id }) else {
                missingTarget = target
                return
            }
            let list = data.board.lists.first { !$0.isGeneral && wish.listIds?.contains($0.id) == true }
            space = list?.category ?? wish.category ?? space
            listID = list?.id ?? "all"
            if data.isOwner, grant == nil, grantedSpace == nil {
                detail = wish
            } else {
                guestDetail = guestRoute(wish, data: data)
            }
        }
        linkedTarget = nil
        missingTarget = nil
    }

    private func setFollowing(_ following: Bool) {
        Task {
            do {
                try await store.setFollowing(following, address: address)
                profile = nil
                revision += 1
                subscriptionChanged()
            } catch { self.error = error.localizedDescription }
        }
    }
}

struct PublicWishGroupScreen: View {
    @Environment(\.dismiss) private var dismiss
    let group: WishGroupInfo
    let wishes: [RollappWish]
    let isOwner: Bool
    let canEdit: Bool
    let space: WishSpace
    let route: (RollappWish) -> NativeGuestWishRoute
    let onChanged: (RollappWish) -> Void
    let onDeleted: (String) -> Void
    var shareToken: String? = nil
    var fundraisingReadOnly = false
    var ownerAccount: RollappAccount? = nil
    var ownerLists: [WishListInfo] = []
    var onRepeated: (RollappWish) -> Void = { _ in }
    var onGuestSaved: () -> Void = {}
    @State private var detail: RollappWish?
    @State private var guestDetail: NativeGuestWishRoute?
    @State private var wishEditor: NativeWishFormRoute?
    @State private var updatedWishes: [String: RollappWish] = [:]
    @State private var deleted = Set<String>()

    var body: some View {
        let visible = wishes.map { updatedWishes[$0.id] ?? $0 }.filter { wish in
            !deleted.contains(wish.id) && (ownerAccount == nil || updatedWishes[wish.id] == nil ||
                wish.listIds?.contains(group.listId) != false)
        }
        NativeWishGroupSurface(group: group, count: visible.count, shareToken: shareToken, readOnly: fundraisingReadOnly) { width in
            LazyVGrid(columns: RollappStyle.wishColumns(width), spacing: width <= 640 ? 32 : 48) {
                ForEach(visible) { current in
                    WishCard(wish: current, width: width, open: {
                        if canEdit { detail = current }
                        else { guestDetail = guestRoute(current) }
                    }, edit: canEdit ? { wishEditor = .init(wish: current, space: current.category ?? space) } : nil, space: space,
                       owner: canEdit ? ownerAccount.map { account in
                           .init(account: account, lists: ownerLists, shareToken: shareToken,
                               onChanged: { updatedWishes[$0.id] = $0; onChanged($0) },
                               onDeleted: { deleted.insert($0); onDeleted($0) }, onRepeated: onRepeated)
                       } : nil,
                       guest: isOwner || fundraisingReadOnly ? nil : .init(route: guestRoute(current), onChanged: { updated in
                           updatedWishes[updated.id] = updated
                           onChanged(updated)
                           onGuestSaved()
                       }))
                }
            }
        }
        .fullScreenCover(item: $detail) { wish in
            if let ownerAccount {
                NativeOwnWishDetails(route: .init(wish: wish, account: ownerAccount, lists: ownerLists, shareToken: shareToken),
                    onChanged: { updatedWishes[$0.id] = $0; onChanged($0) },
                    onDeleted: { deleted.insert($0); onDeleted($0) }, onRepeated: onRepeated)
            }
        }
        .fullScreenCover(item: $guestDetail) { item in
            NativeGuestWishDetails(route: item) { wish in
                updatedWishes[wish.id] = wish
                onChanged(wish)
            }
        }
        .rollappWishEditor(item: $wishEditor, didSave: { saved in
            updatedWishes[saved.id] = saved
            onChanged(saved)
        }, didDelete: { id in
            deleted.insert(id)
            onDeleted(id)
        })
        .onChange(of: visible.count) { _, count in
            if count == 0 && ownerAccount != nil { dismiss() }
        }
    }

    private func guestRoute(_ wish: RollappWish) -> NativeGuestWishRoute {
        var target = route(wish)
        target.sourceGroupID = group.id
        return target
    }
}

struct SocialLoadError: View {
    let title: String
    let error: Error
    let retry: () -> Void

    var body: some View {
        ContentUnavailableView {
            Label(title, systemImage: "wifi.exclamationmark")
        } description: {
            Text(error.localizedDescription)
        } actions: {
            Button("Повторить", action: retry).buttonStyle(.bordered)
        }
    }
}
