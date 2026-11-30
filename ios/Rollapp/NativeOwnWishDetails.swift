import SwiftUI
import UIKit

struct NativeWishDetailsSurface<Content: View, Actions: View>: View {
    static var width: CGFloat { 448 }

    let wide: Bool
    let busy: Bool
    let backID: String
    let scrollID: String
    let close: () -> Void
    @ViewBuilder let content: () -> Content
    @ViewBuilder let actions: () -> Actions

    var body: some View {
        Group {
            if wide {
                RollappMessagePanel(allowsBackgroundDismissal: !busy, wideWidth: Self.width, onClose: close) { _ in
                    VStack(spacing: 0) {
                        HStack {
                            Spacer()
                            backButton
                        }
                        .padding([.top, .trailing], 8)
                        .simultaneousGesture(DragGesture(minimumDistance: 30).onEnded { value in
                            if !busy && value.translation.width > 70 && abs(value.translation.height) < value.translation.width / 2 {
                                close()
                            }
                        })
                        scroll
                        footer
                    }
                }
            } else {
                scroll.safeAreaInset(edge: .bottom, spacing: 0) { footer }
                    .background(RollappStyle.background.ignoresSafeArea())
            }
        }
        .presentationBackground(.clear)
        .interactiveDismissDisabled(busy)
        .accessibilityAction(.escape) { if !busy { close() } }
        .foregroundStyle(RollappStyle.foreground)
    }

    private var scroll: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16, content: content)
                .frame(maxWidth: Self.width, alignment: .leading)
                .padding(16)
                .frame(maxWidth: .infinity)
        }
        .rollappTransparentScrollEdge(.vertical)
        .accessibilityIdentifier(scrollID)
    }

    private var footer: some View {
        HStack(spacing: RollappStyle.gap) {
            if !wide { backButton }
            actions()
        }
        .buttonStyle(.plain)
        .frame(maxWidth: Self.width)
        .padding(16)
        .frame(maxWidth: .infinity)
    }

    private var backButton: some View {
        Button(action: close) { RollappControl(symbol: wide ? "xmark" : "arrow.left", glass: true) }
            .buttonStyle(.plain)
            .accessibilityIdentifier(backID)
            .accessibilityLabel(wide ? "Закрыть желание" : "Назад")
            .keyboardShortcut(.cancelAction)
            .disabled(busy)
    }
}

struct NativeWishDetailSummary: View {
    let wish: RollappWish
    let space: WishSpace
    let wide: Bool
    let titleID: String

    var body: some View {
        let status = wish.fulfillmentStatus(in: space)
        let people = wish.sharedBy.map { [$0.name] } ?? (wish.participants ?? []).map(\.name)
        NativeWishDetailContent(title: wish.title, description: wish.description, cover: wish.cover,
            photoLabel: "Фото желания «\(wish.title)»", space: space, price: wish.priceText,
            date: wish.eventDate?.nonempty, vehicleMake: wish.vehicleMake, vehicleModel: wish.vehicleModel,
            wide: wide, titleID: titleID, people: people,
            status: status?.title, forSale: status == .selling)
    }
}

struct NativeWishDetailContent: View {
    let title: String
    let description: String?
    let cover: URL?
    let photoLabel: String
    let space: WishSpace
    let price: String?
    let date: String?
    let vehicleMake: String?
    let vehicleModel: String?
    let wide: Bool
    let titleID: String
    var people: [String] = []
    var status: String? = nil
    var forSale = false

    var body: some View {
        NativeRemoteImage(url: cover, contentMode: .fit) {
            WishCover(url: nil, symbol: space.symbol, ratio: 4.0 / 3, corner: 16)
        }
        .frame(maxWidth: .infinity)
        .background(RollappStyle.card, in: RoundedRectangle(cornerRadius: 16))
        .clipShape(RoundedRectangle(cornerRadius: 16))
        .opacity(status == nil ? 1 : 0.68)
        .accessibilityElement(children: .ignore)
        .accessibilityAddTraits(.isImage)
        .accessibilityLabel(photoLabel)
        .accessibilityHidden(cover == nil)
        .overlay(alignment: .topLeading) {
            if let status {
                Label(status, systemImage: forSale ? "tag" : "checkmark")
                    .font(RollappStyle.font(13, weight: 500))
                    .padding(.horizontal, 10).padding(.vertical, 4)
                    .background(RollappStyle.secondary, in: Capsule())
                    .padding(12)
            }
        }
        VStack(alignment: .leading, spacing: 6) {
            Text(title).font(RollappStyle.font(24, weight: 600))
                .accessibilityAddTraits(.isHeader)
                .accessibilityIdentifier(titleID)
            if !people.isEmpty { caption("Совместное желание · " + people.joined(separator: ", "), symbol: "person.2") }
            let vehicle = [vehicleMake?.nonempty, vehicleModel?.nonempty].compactMap { $0 }.joined(separator: " ")
            if !vehicle.isEmpty { caption(vehicle, symbol: "car") }
            if let price {
                Text(price).font(RollappStyle.font(wide ? 36 : 30, weight: 600)).monospacedDigit()
            }
            if let date {
                caption(NativePlanningDateField.display(date) ?? date, symbol: "calendar")
            }
            Text(description?.nonempty ?? "Автор пока не добавил описание — иногда желание говорит само за себя.")
                .font(RollappStyle.font(18)).lineSpacing(6).foregroundStyle(RollappStyle.muted)
                .textSelection(.enabled)
        }
    }

    private func caption(_ value: String, symbol: String) -> some View {
        Label(value, systemImage: symbol).font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
    }
}

struct NativeWishDetailMembership {
    let wish: RollappWish
    let lists: [WishListInfo]

    var linked: [WishListInfo] { lists.filter { !$0.isGeneral && wish.listIds?.contains($0.id) == true } }
    var hasPrivateList: Bool { lists.contains { $0.privacy == "private" && wish.listIds?.contains($0.id) == true } }
    var fullLabel: String { linked.isEmpty ? "Без списка" : linked.map(\.title).joined(separator: ", ") }
    var label: String {
        guard let first = linked.first else { return "Без списка" }
        return linked.count > 1 ? first.title + " +" + String(linked.count - 1) : first.title
    }

    static func merge(_ dashboard: [WishListInfo], with supplemental: [WishListInfo]) -> [WishListInfo] {
        let known = Set(dashboard.map(\.id))
        return dashboard + supplemental.filter { !known.contains($0.id) }
    }

    func setting(_ list: WishListInfo, included: Bool) -> NativeWishDetailsChanges? {
        let ids = wish.listIds ?? []
        guard ids.contains(list.id) != included else { return nil }
        let general = Set(lists.filter(\.isGeneral).map(\.id))
        let other = ids.filter { $0 != list.id && !general.contains($0) }
        return .init(listIds: included ? other + [list.id] : other)
    }

    func shareAddress(profile: RollappAccount, token: String?) -> URL? {
        guard wish.privacy != "private", !hasPrivateList, NativeSharedWishlistRoute.isSegment(wish.id) else { return nil }
        if let token { return NativeSharedWishlistRoute.webAddress(token: token, wishID: wish.id) }
        let shared = linked.first { $0.privacy == "link" && $0.shareToken?.nonempty != nil }
        if !linked.contains(where: { $0.privacy == "public" }), let token = shared?.shareToken ?? (linked.isEmpty ? wish.shareToken?.nonempty : nil) {
            return NativeSharedWishlistRoute.webAddress(token: token, wishID: wish.id)
        }
        return profile.address.isEmpty ? nil : RollappURL.page(profile.address + "/wishes/" + wish.id)
    }
}

extension RollappWish {
    var marketplaceChoice: NativePurchaseWishChoice {
        .init(id: id, title: title, currency: currency, description: description, url: url, price: price.map { Decimal($0) })
    }
}

extension WishSpace {
    var hasWishOffers: Bool { self == .products || self == .food || self == .transport }
}

struct NativeOwnWishRoute: Identifiable {
    let wish: RollappWish
    let account: RollappAccount
    var lists: [WishListInfo] = []
    var shareToken: String? = nil

    var id: String { wish.id }
}

struct NativeOwnWishDetails: View {
    @Environment(\.dismiss) private var dismiss
    @EnvironmentObject private var store: RollappStore
    let route: NativeOwnWishRoute
    var onChanged: (RollappWish) -> Void = { _ in }
    var onDeleted: (String) -> Void = { _ in }
    var onRepeated: (RollappWish) -> Void = { _ in }

    @State private var savedWish: RollappWish?
    @State private var editing: NativeWishFormRoute?
    @State private var sale: NativeSaleRoute?
    @State private var planning = false
    @State private var plannedDate: String?
    @State private var choosingLists = false
    @State private var makingList = false
    @State private var deleting = false
    @State private var working = false
    @State private var notice: String?
    @State private var error: String?
    @State private var giftRecipient: GiftRecipient?

    private struct GiftRecipient: Identifiable { let id: String }

    private var wish: RollappWish { savedWish ?? route.wish }
    private var lists: [WishListInfo] {
        NativeWishDetailMembership.merge(store.board?.lists ?? [], with: route.lists)
    }
    private var scope: WishSpace { wish.resolvedSpace(in: lists) }
    private var membership: NativeWishDetailMembership { .init(wish: wish, lists: lists) }
    private var busy: Bool { working || store.isRefreshing || store.isSaving }
    private var accountIsCurrent: Bool {
        if case let .signedIn(account) = store.session { return account.id == route.account.id }
        return false
    }
    private var canEdit: Bool { accountIsCurrent && wish.sharedBy == nil }
    private var canPlan: Bool { canEdit && route.shareToken == nil && wish.status == "active" }

    var body: some View {
        NativeGiftSuggestions(accountID: route.account.id, wishes: canEdit ? [wish] : []) { suggestions in
            GeometryReader { geometry in
                let wide = geometry.size.width >= 768
                if accountIsCurrent && scope.hasWishOffers {
                    NativePurchaseMarketplace(accountID: canEdit ? route.account.id : nil,
                                              wish: wish.marketplaceChoice, compactAction: !wide, showsHeading: false) { offers, search in
                        surface(wide: wide, offers: offers, search: search, suggestion: suggestions.first)
                    }
                    .id(wish.id)
                } else {
                    surface(wide: wide, offers: EmptyView(), search: nil, suggestion: suggestions.first)
                }
            }
        }
        .presentationBackground(.clear)
        .rollappWishEditor(item: $editing, didSave: update, didDelete: removed)
        .sheet(item: $sale) { sale in
            NativeSaleSheet(route: sale) { _ in
                Task {
                    await store.refresh()
                    if accountIsCurrent, let refreshed = store.board?.wishes.first(where: { $0.id == wish.id }) {
                        update(refreshed)
                    }
                }
            }
        }
        .fullScreenCover(isPresented: $planning) {
            if canPlan {
                NativeWishPurchasePlanScreen(wish: wish, accountID: route.account.id) { plannedDate = $0 }
            }
        }
        .fullScreenCover(item: $giftRecipient) { recipient in
            NavigationStack {
                PublicWishlistScreen(address: recipient.id, close: { giftRecipient = nil })
            }
        }
        .alert("Удалить желание?", isPresented: $deleting) {
            Button("Отмена", role: .cancel) {}
            Button("Удалить желание", role: .destructive) {
                run {
                    try await store.deleteWish(wish.id, expectedAccountID: route.account.id)
                    removed(wish.id)
                }
            }
        } message: { Text(wish.title) }
        .rollappError($error)
        .onChange(of: accountIsCurrent) { _, current in if !current { dismiss() } }
    }

    private func surface<Offers: View>(wide: Bool, offers: Offers, search: NativeMarketplaceSearchAction?,
                                       suggestion: NativeGiftSuggestion?) -> some View {
        ScrollViewReader { scroll in
            NativeWishDetailsSurface(wide: wide, busy: working, backID: "native-own-wish-back",
                                     scrollID: "native-own-wish-scroll", close: { dismiss() }) {
                if accountIsCurrent {
                    NativeWishDetailSummary(wish: wish, space: scope, wide: wide, titleID: "native-own-wish-title")
                    if let access = NativeWishMediaNoteAccess(wish: wish, ownerID: canEdit ? route.account.id : nil, lists: lists) {
                        NativeWishMediaNoteLink(access: access).id(access)
                    }
                    if canEdit { listPicker }
                    if let suggestion {
                        NativeGiftSuggestionDetails(suggestion: suggestion) { address in
                            giftRecipient = .init(id: address)
                        }
                    }
                    if scope.hasWishOffers {
                        VStack(alignment: .leading, spacing: 8) {
                            offers
                            if wide { search?.button(disabled: busy) }
                        }
                        .id("offers")
                    }
                    if wish.sharedBy != nil || ![.products, .food].contains(scope),
                       let url = RollappURL.link(wish.url, allowHTTP: true) {
                        linkButton("Скопировать ссылку желания", url)
                    }
                    if let url = RollappURL.link(wish.fundraisingUrl, allowHTTP: true) {
                        linkButton("Скопировать ссылку на сбор", url)
                    }
                    if let plannedDate {
                        Text("Покупка в To Do на " + NativePurchaseSchedule.dateLabel(plannedDate))
                            .font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
                    }
                    if let notice {
                        Text(notice).font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
                            .accessibilityIdentifier("native-own-wish-notice")
                    }
                }
            } actions: {
                if canEdit {
                    if !wide, let search {
                        search.button(disabled: busy) { scroll.scrollTo("offers", anchor: .top) }
                    } else {
                        Button(wish.isSold ? "Продано" : wish.isFulfilled ? "В активные" : "Исполнить", action: toggleFulfilled)
                            .buttonStyle(RollappPageActionStyle(filled: true, stretches: true))
                            .accessibilityLabel(fulfillmentLabel)
                            .accessibilityIdentifier("native-own-wish-fulfill")
                            .disabled(busy || wish.isSold)
                    }
                    if wide { deleteButton }
                    options(wide: wide)
                } else if accountIsCurrent && wish.sharedBy != nil {
                    Button("Убрать с доски", role: .destructive) {
                        run {
                            try await store.leaveWish(wish.id, accountID: route.account.id)
                            removed(wish.id)
                        }
                    }
                    .buttonStyle(RollappPageActionStyle(stretches: true))
                    .foregroundStyle(.red)
                    .accessibilityIdentifier("native-own-wish-leave")
                    .disabled(busy)
                }
            }
        }
    }

    private var fulfillmentLabel: String {
        wish.isSold ? "Продано" : wish.isFulfilled ? "Вернуть в активные" : "Отметить исполненным"
    }

    private var deleteButton: some View {
        Button { deleting = true } label: {
            RollappControl(symbol: "trash")
                .foregroundStyle(.red)
        }
        .accessibilityLabel("Удалить желание")
        .disabled(busy)
    }

    private func options(wide: Bool) -> some View {
        Menu {
            if wish.isFulfilled {
                if WishlistSection.visible(for: route.account, in: scope).contains(.sales) {
                    Button(wish.sale?.active == true ? "Изменить объявление" : "Выставить на продажу", systemImage: "tag") {
                        sale = .init(space: scope, wishID: wish.id, expectedAccountID: route.account.id)
                    }
                }
                Button("Не исполнено", systemImage: "arrow.uturn.backward", action: toggleFulfilled)
                Button("Загадать ещё раз", systemImage: "plus", action: repeatWish)
            } else if wish.isSold {
                Button("Загадать ещё раз", systemImage: "plus", action: repeatWish)
            } else {
                if canPlan {
                    Button("Запланировать покупку", systemImage: "calendar.badge.plus") { planning = true }
                }
                Button("Исполнено", systemImage: "checkmark", action: toggleFulfilled)
            }
            Button("Редактировать", systemImage: "pencil") { editing = .init(wish: wish, space: scope) }
            if !wish.isCompleted {
                if membership.hasPrivateList {
                    Button("Секретное в списке", systemImage: "lock") {}.disabled(true)
                } else {
                    let secret = wish.privacy == "private"
                    Button(secret ? "Сделать видимым" : "Сделать секретным", systemImage: secret ? "eye" : "eye.slash") {
                        change(.init(privacy: secret ? "inherit" : "private"),
                               notice: secret ? "Желание снова видно друзьям" : "Желание стало секретным")
                    }
                }
                Button("Добавить в список", systemImage: "list.bullet") { choosingLists = true }
                if let address = membership.shareAddress(profile: route.account, token: route.shareToken) {
                    Button("Поделиться", systemImage: "square.and.arrow.up") { copy(address) }
                }
            }
            if !wide { Button("Удалить", systemImage: "trash", role: .destructive) { deleting = true } }
        } label: { RollappControl(symbol: "ellipsis") }
        .accessibilityLabel("Опции желания «\(wish.title)»")
        .accessibilityIdentifier("native-own-wish-options")
        .disabled(busy)
    }

    private var listPicker: some View {
        Button { choosingLists.toggle() } label: {
            HStack(spacing: 8) {
                Text(membership.label).font(RollappStyle.font(18)).lineLimit(1)
                Spacer(minLength: 0)
                RollappGlyph(symbol: choosingLists ? "xmark" : "chevron.down")
            }
            .frame(maxWidth: .infinity, minHeight: RollappStyle.control)
            .padding(.horizontal, 16)
            .background(RollappStyle.card, in: Capsule())
            .overlay(Capsule().strokeBorder(RollappStyle.border).allowsHitTesting(false))
            .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .disabled(busy)
        .accessibilityLabel("Изменить списки желания. Сейчас: \(membership.fullLabel)")
        .accessibilityIdentifier("native-own-wish-list-picker")
        .popover(isPresented: $choosingLists, attachmentAnchor: .rect(.bounds)) {
            listChoices
                .presentationCompactAdaptation(.popover)
                .sheet(isPresented: $makingList) {
                    NavigationStack {
                        WishListForm(list: nil, space: scope, expectedAccountID: route.account.id) { _ in }
                    }
                }
        }
    }

    private var listChoices: some View {
        let eligible = lists.filter { !$0.isGeneral && $0.category == scope }
        let listHeight = eligible.isEmpty ? RollappStyle.control : min(CGFloat(eligible.count) * RollappStyle.control, 240)
        return VStack(alignment: .leading, spacing: 0) {
            HStack {
                Text("Списки").font(RollappStyle.font(18, weight: 600)).accessibilityAddTraits(.isHeader)
                Spacer()
                Button { makingList = true } label: {
                    Label("Новый список", systemImage: "plus")
                        .font(RollappStyle.font(13))
                        .frame(minHeight: RollappStyle.control)
                        .contentShape(Rectangle())
                }
                .disabled(busy)
            }
            .frame(height: RollappStyle.control)
            .padding(.horizontal, 12)
            if eligible.isEmpty {
                Text("В этом пространстве пока нет списков.")
                    .font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
                    .padding(12)
            } else {
                ScrollView {
                    VStack(spacing: 0) {
                        ForEach(eligible) { list in
                            let selected = wish.listIds?.contains(list.id) == true
                            Button { toggleList(list, selected: selected) } label: {
                                HStack(spacing: 8) {
                                    Text(list.title).font(RollappStyle.font(18)).lineLimit(1)
                                    if list.privacy != "public" {
                                        RollappGlyph(symbol: list.privacy == "private" ? "lock" : list.privacy == "link" ? "link" : "person.2")
                                            .foregroundStyle(RollappStyle.muted)
                                    }
                                    Spacer(minLength: 0)
                                    RollappGlyph(symbol: selected ? "checkmark.square" : "square")
                                }
                                .padding(.horizontal, 12)
                                .frame(minHeight: RollappStyle.control)
                                .contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                            .disabled(busy)
                            .accessibilityAddTraits(selected ? .isSelected : [])
                            .accessibilityIdentifier("native-own-wish-list-" + list.id)
                        }
                    }
                }
                .frame(height: listHeight)
                .rollappTransparentScrollEdge(.vertical)
            }
        }
        .padding(8)
        .frame(width: 280, height: RollappStyle.control + listHeight + 16)
        .fixedSize()
        .foregroundStyle(RollappStyle.foreground)
    }

    private func linkButton(_ label: String, _ url: URL) -> some View {
        Button(label) { copy(url) }.buttonStyle(RollappPageActionStyle(stretches: true))
    }

    private func copy(_ url: URL) {
        UIPasteboard.general.url = url
        notice = "Ссылка скопирована"
    }

    private func toggleList(_ list: WishListInfo, selected: Bool) {
        guard let changes = membership.setting(list, included: !selected) else { return }
        change(changes, notice: selected
               ? "Желание убрано из списка «\(list.title)»" : "Желание добавлено в список «\(list.title)»")
    }

    private func change(_ changes: NativeWishDetailsChanges, notice: String) {
        run {
            let updated = try await store.updateWishDetails(wish.id, changes: changes, accountID: route.account.id)
            update(updated)
            self.notice = notice
        }
    }

    private func toggleFulfilled() {
        run {
            var updated = wish
            updated.status = try await store.fulfill(wish, expectedAccountID: route.account.id)
            update(updated)
            notice = updated.isFulfilled ? "Отмечено исполненным ✦" : "Желание снова активно"
        }
    }

    private func repeatWish() {
        run {
            let repeated = try await store.saveWish(wish.repeatDraft(in: scope), id: nil, expectedAccountID: route.account.id)
            onRepeated(repeated)
            notice = "Желание снова добавлено в активные ✦"
        }
    }

    private func run(_ operation: @escaping () async throws -> Void) {
        guard accountIsCurrent, !busy else { return }
        working = true
        notice = nil
        Task {
            defer { working = false }
            do { try await operation() }
            catch is CancellationError { return }
            catch { self.error = error.localizedDescription }
        }
    }

    private func update(_ updated: RollappWish) {
        guard accountIsCurrent else { return }
        savedWish = updated
        onChanged(updated)
    }

    private func removed(_ id: String) {
        guard accountIsCurrent else { return }
        onDeleted(id)
        dismiss()
    }
}
