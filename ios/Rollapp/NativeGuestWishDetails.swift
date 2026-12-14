import SwiftUI
import UIKit

struct NativeGuestWishRoute: Identifiable {
    let wish: RollappWish
    let profile: RollappAccount
    let lists: [WishListInfo]
    let canInteract: Bool
    var sharedToken: String? = nil
    var viewerID: String? = nil
    var onUnavailable: (() -> Void)? = nil
    var sourceGroupID: String? = nil
    var canSendWishlistOffer = false

    var id: String { wish.id }

    var shareAddress: URL? {
        guard canInteract else { return nil }
        return NativeWishDetailMembership(wish: wish, lists: lists).shareAddress(profile: profile, token: sharedToken)
    }

    var resource: (title: String, address: URL)? {
        if wish.resolvedSpace(in: lists) == .media, let channel = NativeWishMediaLink.telegramChannel(wish.url) {
            return ("Скопировать ссылку на Telegram-канал", channel)
        }
        guard let merchant = NativeWishMediaLink.merchantAddress(wish.url) else { return nil }
        let host = merchant.host?.lowercased().replacingOccurrences(of: #"^(www\.|maps\.)"#, with: "", options: .regularExpression)
        let maps = ["yandex.ru", "yandex.com", "yandex.kz", "yandex.by", "yandex.ua", "ya.ru"].contains(host ?? "") &&
            merchant.path.hasPrefix("/maps")
        return (maps ? "Скопировать ссылку на карту" : "Скопировать ссылку на магазин", merchant)
    }

    @MainActor func refreshedWish(for accountID: String, using store: RollappStore) async throws -> RollappWish? {
        guard canInteract, case let .signedIn(account) = store.session, account.id == accountID else {
            throw CancellationError()
        }
        guard profile.id != accountID else { throw RollappAPIError.response(400, "Это желание уже находится в вашем списке") }
        let wishes: [RollappWish]
        let groups: [WishGroupInfo]?
        do {
            if let sharedToken {
                let fresh = try await store.sharedWishlist(token: sharedToken, viewerID: accountID)
                guard fresh.profile.id == profile.id, !fresh.isOwner else { return nil }
                wishes = fresh.wishes
                groups = fresh.groups
            } else {
                let fresh = try await store.publicProfile(address: profile.address, expectedAccountID: accountID)
                guard fresh.profile.id == profile.id, !fresh.isOwner else { return nil }
                wishes = fresh.board.wishes
                groups = fresh.board.groups
            }
        } catch RollappAPIError.response(404, _) {
            return nil
        }
        try Task.checkCancellation()
        guard case let .signedIn(active) = store.session, active.id == accountID else { throw CancellationError() }
        if let sourceGroupID, groups?.contains(where: { $0.id == sourceGroupID && $0.wishIds.contains(id) }) != true {
            return nil
        }
        return wishes.first { $0.id == id }
    }

    @MainActor func saveCopy(_ source: RollappWish, for accountID: String, using store: RollappStore) async throws -> RollappWish {
        guard canInteract, source.id == id, source.status == "active", source.sharedBy == nil else {
            throw RollappAPIError.response(409, "Желание больше недоступно для сохранения")
        }
        if source.likedByMe == true { return source }
        try Task.checkCancellation()
        do {
            try await store.copyGiftWish(source, accountID: accountID, shareToken: sharedToken)
            var copied = source
            copied.likedByMe = true
            return copied
        } catch let error as RollappAPIError {
            switch error {
            case .unavailable, .invalidResponse, .response(500...599, _):
                guard let checked = try await refreshedWish(for: accountID, using: store),
                      checked.likedByMe == true else { throw error }
                await store.refresh()
                return checked
            default: throw error
            }
        }
    }
}

struct NativeGuestWishCardAccess {
    let route: NativeGuestWishRoute
    let onChanged: (RollappWish) -> Void
}

struct NativeGuestWishCardSaveAction {
    let busy: Bool
    let save: (NativeGuestWishCardAccess) -> Void
}

private struct NativeGuestWishCardSaveKey: EnvironmentKey {
    static let defaultValue: NativeGuestWishCardSaveAction? = nil
}

extension EnvironmentValues {
    var nativeGuestWishCardSave: NativeGuestWishCardSaveAction? {
        get { self[NativeGuestWishCardSaveKey.self] }
        set { self[NativeGuestWishCardSaveKey.self] = newValue }
    }
}

struct NativeGuestWishCardSaving: ViewModifier {
    @EnvironmentObject private var store: RollappStore
    @State private var pending: NativeGuestWishCardAccess?
    @State private var showingSignIn = false
    @State private var operation: Operation?
    @State private var notice: String?
    @State private var error: String?

    private struct Operation {
        let id = UUID()
        let access: NativeGuestWishCardAccess
        let accountID: String
    }

    private var accountID: String? {
        guard case let .signedIn(account) = store.session else { return nil }
        return account.id
    }

    private var busy: Bool { operation != nil || pending != nil || store.isSaving || store.isRefreshing }

    func body(content: Content) -> some View {
        content
            .environment(\.nativeGuestWishCardSave, .init(busy: busy, save: request))
            .sheet(isPresented: $showingSignIn, onDismiss: resume) { RollappSignInScreen() }
            .task(id: operation?.id) { [operation] in
                if let operation { await copy(operation) }
            }
            .onChange(of: accountID) { _, next in
                if operation?.accountID != next { operation = nil }
                notice = nil
                error = nil
            }
            .overlay(alignment: .bottom) {
                if let notice {
                    Text(notice).font(RollappStyle.font(15, weight: 500))
                        .multilineTextAlignment(.center)
                        .padding(.horizontal, 16).padding(.vertical, 10)
                        .background(RollappStyle.secondary, in: Capsule())
                        .padding(16)
                        .allowsHitTesting(false)
                }
            }
            .task(id: notice) {
                guard notice != nil else { return }
                try? await Task.sleep(for: .seconds(3))
                if !Task.isCancelled { notice = nil }
            }
            .rollappError($error)
    }

    private func request(_ access: NativeGuestWishCardAccess) {
        let route = access.route
        guard !busy, route.canInteract, route.wish.status == "active", route.wish.sharedBy == nil,
              route.wish.likedByMe != true else { return }
        switch store.session {
        case let .signedIn(account) where account.id == route.viewerID && account.id != route.profile.id:
            operation = .init(access: access, accountID: account.id)
        case .signedOut, .failed:
            guard route.viewerID == nil else { return }
            pending = access
            showingSignIn = true
        case .checking, .signedIn: return
        }
    }

    private func resume() {
        let access = pending
        pending = nil
        guard let access, let accountID else { return }
        operation = .init(access: access, accountID: accountID)
    }

    private func copy(_ operation: Operation) async {
        let route = operation.access.route
        let actor = operation.accountID
        defer { if self.operation?.id == operation.id { self.operation = nil } }
        notice = nil
        error = nil
        do {
            guard let wish = try await route.refreshedWish(for: actor, using: store), wish.status == "active" else {
                route.onUnavailable?()
                throw RollappAPIError.response(404, "Желание больше недоступно для сохранения")
            }
            let copied = try await route.saveCopy(wish, for: actor, using: store)
            try Task.checkCancellation()
            guard accountID == actor else { return }
            operation.access.onChanged(copied)
            let message = wish.likedByMe == true ? "Желание уже в вашем общем списке" : "Желание добавлено в ваш общий список"
            notice = message
            UIAccessibility.post(notification: .announcement, argument: message)
        } catch is CancellationError {
            return
        } catch {
            if !Task.isCancelled, accountID == actor { self.error = error.localizedDescription }
        }
    }
}

struct NativeGuestWishDetails: View {
    @Environment(\.dismiss) private var dismiss
    @EnvironmentObject private var store: RollappStore
    let route: NativeGuestWishRoute
    let onChanged: (RollappWish) -> Void

    @State private var wish: RollappWish
    @State private var working = false
    @State private var needsRefresh = false
    @State private var available = true
    @State private var error: String?
    @State private var notice: String?
    @State private var showingSignIn = false
    @State private var refreshedPublicViewer: String?

    init(route: NativeGuestWishRoute, onChanged: @escaping (RollappWish) -> Void) {
        self.route = route
        self.onChanged = onChanged
        _wish = State(initialValue: route.wish)
    }

    private var accountID: String? {
        guard case let .signedIn(account) = store.session, account.id != route.profile.id,
              route.sharedToken == nil || account.id == route.viewerID else { return nil }
        return account.id
    }
    private var busy: Bool { working || store.isSaving || store.isRefreshing }
    private var needsPublicRefresh: Bool {
        route.sharedToken == nil && route.viewerID == nil && accountID != nil && refreshedPublicViewer != accountID
    }
    private var canInteract: Bool { route.canInteract && accountID != nil && available && !needsPublicRefresh }
    private var taken: Bool { (wish.reservationCount ?? 0) > 0 && wish.allowMultiple != true && wish.reservedByMe != true }
    private var canReserve: Bool { canInteract && wish.status == "active" && !taken && !needsRefresh }
    private var canCopy: Bool { canInteract && wish.status == "active" && wish.likedByMe != true && !needsRefresh }
    private var canSignIn: Bool {
        guard route.canInteract, available, wish.status == "active" else { return false }
        switch store.session {
        case .signedOut, .failed: return true
        case .checking, .signedIn: return false
        }
    }
    private var membership: NativeWishDetailMembership { .init(wish: wish, lists: route.lists) }
    private var scope: WishSpace { wish.resolvedSpace(in: route.lists) }
    private var profileLink: URL? {
        route.canInteract ? membership.shareAddress(profile: route.profile, token: route.sharedToken) : nil
    }

    var body: some View {
        GeometryReader { geometry in
            let wide = geometry.size.width >= 768
            if available && scope.hasWishOffers {
                NativePurchaseMarketplace(accountID: nil, wish: wish.marketplaceChoice, showsHeading: false) { offers, _ in
                    surface(wide: wide, offers: offers)
                }
            } else {
                surface(wide: wide, offers: EmptyView())
            }
        }
        .presentationBackground(.clear)
        .sheet(isPresented: $showingSignIn) { RollappSignInScreen() }
        .task(id: accountID) {
            if needsPublicRefresh, route.canInteract { await retryRefresh() }
        }
    }

    private func surface<Offers: View>(wide: Bool, offers: Offers) -> some View {
        NativeWishDetailsSurface(wide: wide, busy: working, backID: "native-guest-wish-back",
                                 scrollID: "native-guest-wish-scroll", close: { dismiss() }) {
            if available {
                NativeWishDetailSummary(wish: wish, space: scope, wide: wide, titleID: "native-guest-wish-title")
                Text(membership.label).font(RollappStyle.font(13, weight: 500))
                    .lineLimit(1)
                    .padding(.horizontal, 10).padding(.vertical, 4)
                    .background(RollappStyle.secondary, in: Capsule())
                    .accessibilityLabel(membership.fullLabel)
                if canInteract, route.canSendWishlistOffer, route.sharedToken == nil, !needsRefresh,
                   wish.status == "active", wish.sharedBy == nil, case let .signedIn(seller) = store.session,
                   seller.id == route.viewerID, seller.manages(scope) {
                    NativeWishOfferButton(scope: .init(accountID: seller.id, space: scope), target: route) { notice = $0 }
                        .disabled(busy)
                }
                offers
                if ![.products, .food].contains(scope), let url = RollappURL.link(wish.url, allowHTTP: true) {
                    linkButton("Скопировать ссылку желания", url)
                }
                if let url = RollappURL.link(wish.fundraisingUrl, allowHTTP: true) {
                    linkButton("Скопировать ссылку на сбор", url)
                }
                if let notice {
                    Text(notice).font(RollappStyle.font(16))
                        .accessibilityIdentifier("native-guest-wish-notice")
                }
                if let error {
                    Text(error).font(RollappStyle.font(16)).foregroundStyle(.red)
                        .accessibilityIdentifier("native-guest-wish-error")
                }
                if (needsRefresh || needsPublicRefresh) && route.canInteract && accountID != nil && !working {
                    Button("Обновить состояние") { Task { await retryRefresh() } }
                        .buttonStyle(RollappPageActionStyle())
                        .disabled(busy)
                }
                if route.canInteract && wish.status == "active" {
                    Label("Если вы решили исполнить это желание, забронируйте его, чтобы никто другой не подарил то же самое.",
                          systemImage: "hand.raised")
                        .font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
                        .padding(12).frame(maxWidth: .infinity, alignment: .leading)
                        .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(RollappStyle.border).allowsHitTesting(false))
                }
            } else {
                ContentUnavailableView("Желание недоступно", systemImage: "gift")
                    .frame(maxWidth: .infinity)
            }
        } actions: {
            actions(wide: wide)
        }
    }

    private func linkButton(_ label: String, _ url: URL) -> some View {
        Button(label) { copyAddress(url) }.buttonStyle(RollappPageActionStyle(stretches: true))
    }

    @ViewBuilder private func actions(wide: Bool) -> some View {
        if canSignIn {
            Button("Войти") { showingSignIn = true }
                .buttonStyle(RollappPageActionStyle(filled: true, stretches: true))
                .accessibilityLabel("Войти, чтобы забронировать или добавить желание")
                .accessibilityIdentifier("native-guest-wish-sign-in")
        } else if route.canInteract {
            Button(reservationLabel(wide: wide)) { Task { await toggleReservation() } }
                .buttonStyle(RollappPageActionStyle(filled: true, stretches: true))
                .disabled(!canReserve || busy)
                .accessibilityIdentifier("native-guest-wish-reserve")
                .accessibilityLabel(reservationAccessibility(wide: wide))
            if wide && wish.status == "active" {
                Button { Task { await copyWish() } } label: {
                    RollappControl(symbol: wish.likedByMe == true ? "heart.fill" : "heart",
                        prominent: wish.likedByMe == true)
                }
                .accessibilityLabel(wish.likedByMe == true ? "Уже в вашем списке" : "Лайкнуть и добавить к себе")
                .disabled(!canCopy || busy)
            }
        } else {
            Spacer(minLength: 0)
        }
        if available && hasOptions { options }
    }

    private var options: some View {
        Menu {
            if canInteract && wish.status == "active" {
                Button(wish.reservedByMe == true ? "Снять бронь" : "Забронировать", systemImage: "gift") {
                    Task { await toggleReservation() }
                }
                .disabled(!canReserve || busy)
                Button(wish.likedByMe == true ? "Уже в вашем списке" : "Лайкнуть и добавить к себе", systemImage: "heart") {
                    Task { await copyWish() }
                }
                .disabled(!canCopy || busy)
            }
            if let profileLink {
                Button("Поделиться желанием", systemImage: "square.and.arrow.up") { copyAddress(profileLink) }
            }
            if let address = RollappURL.link(wish.url, allowHTTP: true) {
                Button("Скопировать ссылку желания", systemImage: "link") { copyAddress(address) }
            }
            if let fundraiser = RollappURL.link(wish.fundraisingUrl, allowHTTP: true) {
                Button("Скопировать ссылку на сбор", systemImage: "link") { copyAddress(fundraiser) }
            }
        } label: {
            RollappControl(symbol: "ellipsis")
        }
        .accessibilityIdentifier("native-guest-wish-options")
        .accessibilityLabel("Опции желания «\(wish.title)»")
        .disabled(working)
    }

    private var hasOptions: Bool {
        (canInteract && wish.status == "active") || profileLink != nil ||
            RollappURL.link(wish.url, allowHTTP: true) != nil ||
            RollappURL.link(wish.fundraisingUrl, allowHTTP: true) != nil
    }

    private func reservationLabel(wide: Bool) -> String {
        if !available { return "Недоступно" }
        if wish.isSold { return "Продано" }
        if wish.isFulfilled { return "Исполнено" }
        if wish.reservedByMe == true { return wide ? "Забронировано вами" : "Ваша бронь" }
        if taken { return wide ? "Уже забронировано" : "Занято" }
        return "Забронировать"
    }

    private func reservationAccessibility(wide: Bool) -> String {
        if wish.reservedByMe == true && wish.status == "active" {
            return reservationLabel(wide: wide) + ": снять бронирование"
        }
        return reservationLabel(wide: wide)
    }

    private func copyAddress(_ address: URL) {
        UIPasteboard.general.url = address
        error = nil
        notice = "Ссылка скопирована"
    }

    private func toggleReservation() async {
        guard canReserve, !busy, let accountID else { return }
        working = true
        error = nil
        notice = nil
        let target = wish.reservedByMe != true
        defer { working = false }
        do {
            let reserved = try await store.reserveGiftWish(wish, accountID: accountID, shareToken: route.sharedToken)
            guard self.accountID == accountID else { return }
            let prior = wish.reservedByMe == true
            if prior != reserved { wish.reservationCount = max(0, (wish.reservationCount ?? 0) + (reserved ? 1 : -1)) }
            wish.reservedByMe = reserved
            onChanged(wish)
            announceReservation(reserved)
            try? await loadState(accountID: accountID)
        } catch is CancellationError {
            return
        } catch {
            guard self.accountID == accountID else { return }
            let message = error.localizedDescription
            needsRefresh = true
            do {
                try await loadState(accountID: accountID)
                if available && (wish.reservedByMe == true) == target {
                    announceReservation(target)
                } else { self.error = message }
            } catch {
                self.error = message
            }
        }
    }

    private func announceReservation(_ reserved: Bool) {
        notice = reserved ? "Подарок забронирован — владелец не узнает кем" : "Бронь снята"
    }

    private func copyWish() async {
        guard canCopy, !busy, let accountID else { return }
        working = true
        error = nil
        notice = nil
        defer { working = false }
        do {
            let copied = try await route.saveCopy(wish, for: accountID, using: store)
            guard self.accountID == accountID else { return }
            wish = copied
            onChanged(copied)
            notice = "Желание добавлено в ваш общий список"
        } catch is CancellationError {
            return
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func retryRefresh() async {
        guard (needsRefresh || needsPublicRefresh), route.canInteract, !working, let accountID else { return }
        working = true
        defer { working = false }
        do {
            try await loadState(accountID: accountID)
            error = available ? nil : "Желание недоступно."
        } catch is CancellationError {
            return
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func loadState(accountID: String) async throws {
        let refreshed = try await route.refreshedWish(for: accountID, using: store)
        guard self.accountID == accountID else { throw CancellationError() }
        if route.sharedToken == nil { refreshedPublicViewer = accountID }
        needsRefresh = false
        guard let current = refreshed else {
            markUnavailable()
            return
        }
        wish = current
        onChanged(current)
    }

    private func markUnavailable() {
        needsRefresh = false
        available = false
        error = "Желание недоступно."
        route.onUnavailable?()
    }
}
