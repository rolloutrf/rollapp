import SwiftUI
import UIKit

struct NativeSharedWishlistRoute: Identifiable, Hashable {
    let token: String
    let wishID: String?

    var id: Self { self }
    init?(_ components: URLComponents) {
        guard let url = components.url, RollappURL.isSharedWishlistLink(url),
              components.query == nil, components.fragment == nil else { return nil }
        var parts = components.percentEncodedPath.split(separator: "/", omittingEmptySubsequences: false)
        if parts.last?.isEmpty == true { parts.removeLast() }
        guard parts.count == 3 || parts.count == 5, parts[0].isEmpty,
              let kind = parts[1].removingPercentEncoding, ["s", "поделиться"].contains(kind),
              let token = parts[2].removingPercentEncoding, Self.isSegment(token) else { return nil }
        if parts.count == 5 {
            guard let kind = parts[3].removingPercentEncoding, ["wishes", "желания"].contains(kind),
                  let wishID = parts[4].removingPercentEncoding,
                  Self.isSegment(wishID) else { return nil }
            self.wishID = wishID
        } else {
            wishID = nil
        }
        self.token = token
    }

    init?(_ address: String) {
        guard let components = URLComponents(string: address.trimmed) else { return nil }
        self.init(components)
    }

    static func isSegment(_ value: String) -> Bool {
        value.range(of: #"\A[A-Za-z0-9_-]{1,200}\z"#, options: .regularExpression) != nil
    }

    static func webAddress(token: String, wishID: String? = nil) -> URL? {
        guard isSegment(token), wishID.map(isSegment) != false else { return nil }
        let url = RollappURL.wishlistOrigin.appending(component: "поделиться").appending(component: token)
        if let wishID { return url.appending(component: "желания").appending(component: wishID) }
        return url
    }
}

struct NativeSharedWishlist: Decodable {
    let profile: RollappAccount
    let list: WishListInfo
    var wishes: [RollappWish]
    let groups: [WishGroupInfo]?
    let isOwner: Bool
}

struct NativeSharedWishlistScreen: View {
    @Environment(\.dismiss) private var dismiss
    @EnvironmentObject private var store: RollappStore
    let route: NativeSharedWishlistRoute
    let onShellAction: ((RollappShellAction) -> Void)?

    @State private var result: Result<NativeSharedWishlist, Error>?
    @State private var loadedViewer: Viewer?
    @State private var revision = 0
    @State private var guestDetail: NativeGuestWishRoute?
    @State private var ownDetail: RollappWish?
    @State private var editor: NativeWishFormRoute?
    @State private var openedGroup: String?
    @State private var pendingWishID: String?
    @State private var dismissingGuest = false
    @State private var missingWish = false
    @State private var linkCopied = false

    private enum Viewer: Equatable {
        case checking, guest, account(String)

        var id: String? {
            if case let .account(id) = self { return id }
            return nil
        }
    }

    private struct Load: Equatable {
        let viewer: Viewer
        let revision: Int
    }

    init(route: NativeSharedWishlistRoute, onShellAction: ((RollappShellAction) -> Void)? = nil) {
        self.route = route
        self.onShellAction = onShellAction
        _pendingWishID = State(initialValue: route.wishID)
    }

    private var viewer: Viewer {
        switch store.session {
        case .checking: .checking
        case .signedOut, .failed: .guest
        case let .signedIn(account): .account(account.id)
        }
    }

    private var load: Load { .init(viewer: viewer, revision: revision) }
    private var current: Result<NativeSharedWishlist, Error>? { loadedViewer == viewer ? result : nil }

    var body: some View {
        NavigationStack {
            GeometryReader { geometry in
                let width = geometry.size.width
                ScrollView {
                    VStack(spacing: 24) {
                        switch current {
                        case let .success(data): board(data, width: width)
                        case .failure(RollappAPIError.response(404, _)):
                            RollappEmptyState(symbol: "gift", title: "Такой список не нашёлся",
                                              message: "Ссылка устарела или доступ к списку ограничен.")
                                .accessibilityIdentifier("native-shared-list-unavailable")
                        case let .failure(error):
                            SocialLoadError(title: "Не удалось загрузить список", error: error) { revision += 1 }
                        case nil:
                            ProgressView("Открываем список…").frame(maxWidth: .infinity, minHeight: 100)
                        }
                    }
                    .padding(.vertical, 24)
                    .frame(maxWidth: .infinity)
                }
                .rollappTransparentScrollEdge(.vertical)
                .refreshable { await fetch(load) }
            }
            .navigationTitle("Вишлист")
            .navigationBarTitleDisplayMode(.inline)
            .toolbarBackground(.hidden, for: .navigationBar)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button { dismiss() } label: { RollappControl(symbol: "xmark", glass: true) }
                        .buttonStyle(.plain).accessibilityLabel("Закрыть общий список")
                }
                if case let .success(data) = current, data.list.privacy != "private",
                   let address = NativeSharedWishlistRoute.webAddress(token: route.token) {
                    ToolbarItem(placement: .topBarTrailing) {
                        Button {
                            UIPasteboard.general.url = address
                            linkCopied = true
                        } label: { RollappControl(symbol: linkCopied ? "checkmark" : "square.and.arrow.up", glass: true) }
                        .buttonStyle(.plain).accessibilityLabel(linkCopied ? "Ссылка скопирована" : "Поделиться списком")
                    }
                }
            }
            .background(RollappStyle.background.ignoresSafeArea())
            .navigationDestination(item: $openedGroup) { groupID in
                groupScreen(groupID).modifier(NativeGuestWishCardSaving())
            }
            .rollappWishEditor(item: $editor, didSave: replaceWish, didDelete: removeWish)
            .fullScreenCover(item: $guestDetail, onDismiss: {
                dismissingGuest = false
                showPendingWish()
            }) { item in
                NativeGuestWishDetails(route: item, onChanged: replaceWish)
            }
            .fullScreenCover(item: $ownDetail) { wish in
                if case let .success(data) = current, data.isOwner {
                    NativeOwnWishDetails(route: .init(wish: wish, account: data.profile, lists: [data.list], shareToken: route.token),
                        onChanged: replaceWish, onDeleted: removeWish, onRepeated: { _ in revision += 1 })
                }
            }
        }
        .modifier(NativeGuestWishCardSaving())
        .task(id: load) { [load] in await fetch(load) }
        .task(id: linkCopied) {
            guard linkCopied else { return }
            try? await Task.sleep(for: .seconds(2))
            if !Task.isCancelled { linkCopied = false }
        }
        .onChange(of: viewer) { _, _ in
            if let guestDetail {
                pendingWishID = guestDetail.wish.id
                dismissingGuest = true
                self.guestDetail = nil
            }
            editor = nil
            ownDetail = nil
            missingWish = false
        }
    }

    private func board(_ data: NativeSharedWishlist, width: CGFloat) -> some View {
        let entries = WishBoardSelection.entries(wishes: data.wishes, groups: (data.groups ?? []).filter { $0.listId == data.list.id })
        let inset = RollappStyle.inset(width)
        return VStack(spacing: 24) {
            RollappProfileHero(account: data.profile, width: width, openProfile: nil) {
                if data.isOwner {
                    NavigationLink {
                        PublicWishlistScreen(address: data.profile.address, initialSpace: data.list.category,
                                             initialListID: data.list.id, onShellAction: onShellAction)
                    } label: { Text("Открыть мой список") }
                    .buttonStyle(RollappPageActionStyle())
                }
            }
            RollappHorizontalRail(width: width, inset: RollappStyle.chromeInset(width)) {
                ListTile(tile: .init(list: data.list, wishes: data.wishes), selected: true, mood: data.profile.publicMood,
                         select: {}, settings: nil)
                    .accessibilityIdentifier("native-shared-list-title")
            }
            if missingWish {
                Text("Желание не найдено. Ссылка устарела или доступ ограничен.")
                    .font(RollappStyle.font(18)).foregroundStyle(RollappStyle.muted)
                    .accessibilityIdentifier("native-shared-wish-unavailable")
                    .padding(.horizontal, inset)
            }
            if entries.isEmpty {
                RollappEmptyState(symbol: "gift", title: "В этом списке пока пусто")
                    .frame(maxWidth: RollappStyle.collectionWidth).padding(.horizontal, inset)
            } else {
                grid(entries, data: data, width: width)
                    .frame(maxWidth: RollappStyle.collectionWidth).padding(.horizontal, inset)
            }
        }
    }

    private func grid(_ entries: [WishBoardSelection.Entry], data: NativeSharedWishlist, width: CGFloat) -> some View {
        LazyVGrid(columns: RollappStyle.wishColumns(width), spacing: width <= 640 ? 32 : 48) {
            ForEach(entries) { entry in
                switch entry {
                case let .wish(wish):
                    WishCard(wish: wish, width: width, open: { openDetails(wish, data: data) },
                             edit: data.isOwner ? { editWish(wish, list: data.list) } : nil, space: data.list.category,
                             owner: data.isOwner ? .init(account: data.profile, lists: [data.list], shareToken: route.token,
                                 onChanged: replaceWish, onDeleted: removeWish, onRepeated: { _ in revision += 1 }) : nil,
                             guest: data.isOwner ? nil : .init(route: guestRoute(wish, data: data), onChanged: guestSaved))
                case let .group(group, wishes):
                    Button { openedGroup = group.id } label: {
                        GroupCard(group: group, wishes: wishes, width: width)
                    }
                    .buttonStyle(.plain)
                }
            }
        }
    }

    @ViewBuilder private func groupScreen(_ groupID: String) -> some View {
        if case let .success(data) = current,
           let group = data.groups?.first(where: { $0.id == groupID && $0.listId == data.list.id }) {
            let members = Set(group.wishIds)
            PublicWishGroupScreen(group: group, wishes: data.wishes.filter { members.contains($0.id) },
                isOwner: data.isOwner, canEdit: data.isOwner, space: data.list.category, route: { guestRoute($0, data: data) },
                onChanged: replaceWish, onDeleted: removeWish, shareToken: route.token,
                ownerAccount: data.isOwner ? data.profile : nil, ownerLists: [data.list],
                onRepeated: { _ in revision += 1 }, onGuestSaved: { revision += 1 })
                .id(viewer.id)
        } else if current == nil {
            ProgressView("Открываем группу…").navigationTitle("Группа")
        } else {
            ContentUnavailableView("Группа недоступна", systemImage: "gift").navigationTitle("Группа")
        }
    }

    private func guestSaved(_ wish: RollappWish) {
        replaceWish(wish)
        revision += 1
    }

    private func editWish(_ wish: RollappWish, list: WishListInfo) {
        editor = .init(wish: wish, space: wish.category ?? list.category, list: list)
    }

    private func openDetails(_ wish: RollappWish, data: NativeSharedWishlist) {
        missingWish = false
        if data.isOwner { ownDetail = wish }
        else { guestDetail = guestRoute(wish, data: data) }
    }

    private func guestRoute(_ wish: RollappWish, data: NativeSharedWishlist) -> NativeGuestWishRoute {
        .init(wish: wish, profile: data.profile, lists: [data.list], canInteract: true,
              sharedToken: route.token, viewerID: viewer.id, onUnavailable: { revision += 1 })
    }

    private func replaceWish(_ wish: RollappWish) {
        guard case var .success(data) = current, let index = data.wishes.firstIndex(where: { $0.id == wish.id }) else { return }
        if wish.listIds?.contains(data.list.id) == true {
            data.wishes[index] = wish
        } else {
            data.wishes.remove(at: index)
        }
        result = .success(data)
    }

    private func removeWish(_ id: String) {
        guard case var .success(data) = current, data.isOwner else { return }
        data.wishes.removeAll { $0.id == id }
        result = .success(data)
    }

    private func fetch(_ request: Load) async {
        guard request.viewer != .checking else { return }
        do {
            let data = try await store.sharedWishlist(token: route.token, viewerID: request.viewer.id)
            guard !Task.isCancelled, load == request else { return }
            loadedViewer = request.viewer
            result = .success(data)
            showPendingWish()
        } catch is CancellationError {
            return
        } catch {
            guard !Task.isCancelled, load == request else { return }
            loadedViewer = request.viewer
            result = .failure(error)
        }
    }

    private func showPendingWish() {
        guard !dismissingGuest, let id = pendingWishID, case let .success(data) = current else { return }
        pendingWishID = nil
        guard let wish = data.wishes.first(where: { $0.id == id }) else {
            missingWish = true
            return
        }
        if data.isOwner && wish.sharedBy == nil { editWish(wish, list: data.list) }
        else { openDetails(wish, data: data) }
    }
}
