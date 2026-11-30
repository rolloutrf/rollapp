import SwiftUI
import UIKit

enum NativeCatalogWishChange {
    case added(String, created: Bool, restored: Bool)
    case removed
}

struct NativeCatalogLink: Hashable {
    let space: WishSpace
    var brand: String?
    var itemID: String?

    fileprivate func path(offset: Int) throws -> String {
        var query: [URLQueryItem] = [
            .init(name: "source", value: brand == nil ? "community" : "brands"),
            .init(name: "space", value: space.rawValue),
            .init(name: "limit", value: "48"),
            .init(name: "offset", value: String(offset))
        ]
        if let brand {
            query += [.init(name: "brand", value: brand), .init(name: "sections", value: "certificates")]
        }
        guard let url = RollappURL.addingQuery(query, to: RollappURL.page("api/catalog")),
              let components = URLComponents(url: url, resolvingAgainstBaseURL: false),
              let encoded = components.percentEncodedQuery else { throw RollappAPIError.invalidResponse }
        return components.percentEncodedPath + "?" + encoded
    }

    static func validItemID(_ id: String) -> Bool {
        !id.isEmpty && id.utf16.count <= 2_000 && id == id.trimmed && id != "." && id != ".." &&
            !id.contains("/") && !id.contains("\\") && !id.unicodeScalars.contains(where: CharacterSet.controlCharacters.contains)
    }
}

private struct NativeCatalogItem: Decodable, Identifiable {
    let id: String
    let title: String
    let description: String?
    let url: String?
    let imageUrl: String?
    let previewImageUrl: String?
    let fundraisingUrl: String?
    let price: Double?
    let currency: String?
    let eventDate: String?
    let vehicleMake: String?
    let vehicleModel: String?
    let space: WishSpace?
    let source: String?
    let brand: Brand?
    var owners: [Owner]?
    var ownerCount: Int?
    var addedByMe: Bool?
    var addedWishId: String?

    struct Owner: Decodable, Identifiable {
        let id: String
        let name: String
        let avatarUrl: String?
        let username: String?
        let profileSlug: String?
        var address: String? { profileSlug?.nonempty ?? username?.nonempty }
    }

    struct Brand: Decodable {
        let label: String
        let logoUrl: String?
    }

    var cover: URL? { RollappURL.link(imageUrl?.nonempty ?? previewImageUrl) }
    var isAdded: Bool { addedByMe ?? (addedWishId != nil) }
    var participantCount: Int { max(0, ownerCount ?? owners?.count ?? 0) }
    var day: String? { eventDate?.nonempty.map { String($0.prefix(10)) } }
    var choice: NativePurchaseWishChoice {
        .init(id: id, title: title, currency: currency, description: description, url: url,
              price: price.flatMap { $0.isFinite ? Decimal($0) : nil })
    }

    var priceText: String? {
        guard let price, price.isFinite else { return nil }
        let digits = price.rounded() == price ? 0 : 2
        return price.formatted(.currency(code: currency ?? "RUB").precision(.fractionLength(digits))
            .locale(Locale(identifier: "ru_RU")))
    }

    static func fetch(_ id: String, store: RollappStore, accountID: String) async throws -> Self {
        struct Response: Decodable { let item: NativeCatalogItem }
        guard NativeCatalogLink.validItemID(id),
              let segment = id.addingPercentEncoding(withAllowedCharacters: .alphanumerics.union(CharacterSet(charactersIn: "-_~")))
        else { throw RollappAPIError.invalidResponse }
        let data = try await store.nativeData(path: "/api/catalog/items/" + segment, expectedAccountID: accountID)
        let item = try JSONDecoder().decode(Response.self, from: data).item
        guard item.id == id else { throw RollappAPIError.invalidResponse }
        return item
    }
}

struct NativeCatalogScreen: View {
    @EnvironmentObject private var store: RollappStore
    @Environment(\.dismiss) private var dismiss
    let title: String
    let space: WishSpace
    var embeddedWidth: CGFloat? = nil
    var revision = 0
    var brand: String? = nil
    var initialItemID: String? = nil

    @State private var feed = Feed()
    @State private var selected: Selection?
    @State private var selectedProfile: Profile?
    @State private var onceOpened = false
    @State private var currentRequest: UUID?
    @State private var loading = false
    @State private var failedOffset: Int?
    @State private var loadError: String?
    @State private var pendingID: String?
    @State private var unresolvedIDs: Set<String> = []
    @State private var mutationError: String?
    @State private var notice: String?
    @State private var opener: Focus?
    @AccessibilityFocusState private var focus: Focus?

    private struct Page: Decodable {
        let items: [NativeCatalogItem]
        let total: Int
        let brand: NativeCatalogItem.Brand?
        let certificates: [NativeCatalogItem]?
    }

    private struct Feed {
        var items: [NativeCatalogItem] = []
        var certificates: [NativeCatalogItem] = []
        var brand: NativeCatalogItem.Brand?
        var offset = 0
        var total = 0
        var ready = false

        mutating func append(_ page: Page, from offset: Int) {
            if offset == 0 {
                brand = page.brand
                var seen = Set<String>()
                certificates = (page.certificates ?? []).filter { seen.insert($0.id).inserted }
            }
            var known = Set(items.map(\.id) + certificates.map(\.id))
            items += page.items.filter { known.insert($0.id).inserted }
            self.offset = offset + page.items.count
            total = page.items.isEmpty || self.offset > 100_000 ? self.offset : max(self.offset, page.total)
            ready = true
        }

        mutating func update(_ id: String, _ change: (inout NativeCatalogItem) -> Void) {
            if let index = items.firstIndex(where: { $0.id == id }) { change(&items[index]) }
            if let index = certificates.firstIndex(where: { $0.id == id }) { change(&certificates[index]) }
        }
    }

    private struct Selection: Identifiable {
        let id: String
        var snapshot: NativeCatalogItem?
    }
    private struct Profile: Identifiable { let id: String }
    private enum Focus: Hashable {
        case card(String)
        case owner(item: String, account: String)
    }

    private var account: RollappAccount? {
        if case let .signedIn(account) = store.session { return account }
        return nil
    }
    private var hasMore: Bool { feed.ready && feed.offset < feed.total }

    var body: some View {
        Group {
            if let embeddedWidth {
                catalog(width: embeddedWidth)
            } else {
                NavigationStack {
                    GeometryReader { geometry in
                        ScrollView { catalog(width: geometry.size.width) }
                            .rollappTransparentScrollEdge(.vertical)
                            .refreshable { await load(offset: 0, preserve: true) }
                    }
                    .background(RollappStyle.background.ignoresSafeArea())
                    .navigationTitle(brand == nil ? title : feed.brand?.label ?? title)
                    .navigationBarTitleDisplayMode(.inline)
                    .toolbarBackground(.hidden, for: .navigationBar)
                    .toolbar {
                        ToolbarItem(placement: .cancellationAction) {
                            Button { dismiss() } label: { RollappControl(symbol: "arrow.left", glass: true) }
                                .buttonStyle(.plain).accessibilityLabel("Назад из каталога")
                        }
                    }
                }
            }
        }
        .foregroundStyle(RollappStyle.foreground)
        .task(id: account?.id) {
            guard !onceOpened, let initialItemID else { return }
            onceOpened = true
            selected = .init(id: initialItemID)
        }
        .task(id: revision) { await load(offset: 0, preserve: true) }
        .fullScreenCover(item: $selected, onDismiss: restoreOpener) { selection in
            if let account {
                NativeCatalogDetails(id: selection.id, initial: selection.snapshot, accountID: account.id,
                                     fallbackSpace: space, toggle: toggle) { snapshot in
                    guard pendingID == nil else { return }
                    applyMutation(snapshot, attribution: false)
                    unresolvedIDs.remove(snapshot.id)
                }
            }
        }
        .fullScreenCover(item: $selectedProfile, onDismiss: restoreOpener) { profile in
            NavigationStack {
                PublicWishlistScreen(address: profile.id, close: { selectedProfile = nil })
            }
        }
        .rollappError($mutationError)
    }

    private func catalog(width: CGFloat) -> some View {
        LazyVStack(alignment: .leading, spacing: 24) {
            if let name = feed.brand?.label.nonempty {
                Text(name).font(RollappStyle.font(30, weight: 650)).accessibilityAddTraits(.isHeader)
            }
            if !feed.certificates.isEmpty {
                catalogHeading("Сертификаты")
                grid(feed.certificates, width: width)
            }
            if !feed.items.isEmpty {
                if !feed.certificates.isEmpty { catalogHeading("Товары") }
                grid(feed.items, width: width)
            } else if feed.ready && !loading && loadError == nil && feed.certificates.isEmpty {
                RollappEmptyState(symbol: "gift", title: brand == nil ? "В разделе «\(space.title)» пока пусто" : "У этого бренда пока нет товаров",
                                  message: brand == nil ? "Здесь появятся публичные желания участников." : "Здесь появятся товары, которые опубликует продавец.")
                    .frame(maxWidth: .infinity)
            }
            if let notice {
                Text(notice).font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
                    .accessibilityIdentifier("native-catalog-notice")
            }
            footer
        }
        .frame(maxWidth: RollappStyle.collectionWidth)
        .padding(.horizontal, RollappStyle.inset(width))
        .frame(maxWidth: .infinity)
        .accessibilityIdentifier("native-catalog-feed")
    }

    private func catalogHeading(_ title: String) -> some View {
        Text(title).font(RollappStyle.font(24, weight: 600)).accessibilityAddTraits(.isHeader)
    }

    private func grid(_ items: [NativeCatalogItem], width: CGFloat) -> some View {
        LazyVGrid(columns: RollappStyle.wishColumns(width), alignment: .leading, spacing: width <= 640 ? 32 : 48) {
            ForEach(items) { item in card(item, width: width) }
        }
    }

    private var footer: some View {
        Group {
            if loading || !feed.ready && loadError == nil {
                ProgressView("Загружаем карточки каталога…").padding(.vertical, 20)
            } else if let loadError {
                VStack(spacing: 8) {
                    Text(loadError).font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
                    Button("Повторить") { Task { await load(offset: failedOffset ?? 0, preserve: true) } }
                        .buttonStyle(RollappPageActionStyle())
                        .accessibilityIdentifier("native-catalog-retry")
                }
            } else if hasMore {
                Color.clear.frame(height: 1).accessibilityHidden(true)
            }
        }
        .frame(maxWidth: .infinity)
        .task(id: hasMore && loadError == nil && pendingID == nil && selected == nil && selectedProfile == nil ? feed.offset : nil) {
            guard hasMore, !loading, loadError == nil, pendingID == nil, selected == nil, selectedProfile == nil else { return }
            await load(offset: feed.offset)
        }
    }

    private func card(_ item: NativeCatalogItem, width: CGFloat) -> some View {
        let category = item.space ?? space
        let metadata = [item.priceText, NativeWishMediaLink.calendarDate(item.day)].compactMap { $0 }.joined(separator: " · ")
        return VStack(alignment: .leading, spacing: 8) {
            RollappSnippet(title: item.title, price: metadata.nonempty,
                           cover: NativeWishMediaLink.cover(item.cover, source: item.url), space: category, width: width,
                           video: NativeWishMediaLink.isVideo(item.url),
                           accessibleName: "Открыть информацию о «\(item.title)»",
                           coverBadge: item.participantCount > 1 ? participantLabel(item.participantCount) : nil,
                           open: { opener = .card(item.id); selected = .init(id: item.id, snapshot: item) }) {
                Button {
                    Task {
                        do { _ = try await toggle(item) }
                        catch is CancellationError {}
                        catch { mutationError = error.localizedDescription }
                    }
                } label: {
                    if pendingID == item.id {
                        ProgressView().frame(width: RollappStyle.control, height: RollappStyle.control)
                            .background(RollappStyle.card, in: Circle())
                    } else {
                        RollappControl(symbol: item.isAdded ? "heart.fill" : "heart")
                            .foregroundStyle(.red)
                    }
                }
                .buttonStyle(.plain)
                .disabled(loading || pendingID != nil || unresolvedIDs.contains(item.id) || store.isSaving || store.isRefreshing)
                .accessibilityLabel(item.isAdded
                    ? "Удалить «\(item.title)» из вишлиста, раздел «\(category.title)»"
                    : "Добавить «\(item.title)» в вишлист, раздел «\(category.title)»")
                .accessibilityIdentifier("native-catalog-heart-" + item.id)
                .accessibilityAddTraits(item.isAdded ? .isSelected : [])
                .padding(6)
            }
            .accessibilityFocused($focus, equals: .card(item.id))
            if let brand = item.brand {
                NativeCatalogBrand(brand: brand, compact: false)
            } else if item.source == nil {
                owners(item)
            }
            if unresolvedIDs.contains(item.id) {
                Button("Обновить позицию") { Task { await resolve(item) } }
                    .buttonStyle(RollappPageActionStyle())
            }
        }
    }

    private func owners(_ item: NativeCatalogItem) -> some View {
        let visible = Array((item.owners ?? []).prefix(5))
        return VStack(alignment: .leading, spacing: 4) {
            if !visible.isEmpty || item.participantCount > 0 {
                HStack(spacing: -8) {
                    ForEach(visible) { owner in
                        if let address = owner.address {
                            Button {
                                opener = .owner(item: item.id, account: owner.id)
                                selectedProfile = .init(id: address)
                            } label: {
                                AvatarImage(name: owner.name, avatarURL: owner.avatarUrl, size: 36)
                            }
                            .buttonStyle(.plain).accessibilityLabel(owner.name)
                            .accessibilityFocused($focus, equals: .owner(item: item.id, account: owner.id))
                        } else {
                            AvatarImage(name: owner.name, avatarURL: owner.avatarUrl, size: 36)
                                .accessibilityLabel(owner.name)
                        }
                    }
                    if item.participantCount > visible.count {
                        Text("+\(item.participantCount - visible.count)").font(RollappStyle.font(13, weight: 600))
                            .frame(width: 36, height: 36)
                            .background(RollappStyle.secondary, in: Circle())
                    }
                }
            }
            Text(item.participantCount == 0 ? "Пока ни у кого в вишлисте"
                 : item.participantCount == 1 ? "Добавил 1 участник" : "Добавили " + participantLabel(item.participantCount))
                .font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
        }
    }

    private func participantLabel(_ count: Int) -> String {
        let last = count % 10
        let lastTwo = count % 100
        let noun = last == 1 && lastTwo != 11 ? "участник" :
            (2...4).contains(last) && !(12...14).contains(lastTwo) ? "участника" : "участников"
        return "\(count) " + noun
    }

    private func restoreOpener() {
        if let opener { focus = opener }
        opener = nil
    }

    private func load(offset: Int, preserve: Bool = false) async {
        guard let account, pendingID == nil, offset == 0 || !loading else { return }
        let request = UUID()
        currentRequest = request
        loading = true
        loadError = nil
        failedOffset = nil
        defer { if currentRequest == request { loading = false } }
        do {
            if offset == 0 && preserve && feed.ready {
                let currentCount = feed.offset
                var replacement = Feed()
                repeat {
                    let offset = replacement.offset
                    let page = try await fetchPage(offset: offset, accountID: account.id)
                    guard currentRequest == request else { return }
                    replacement.append(page, from: offset)
                } while replacement.offset < min(currentCount, replacement.total)
                feed = replacement
            } else {
                let page = try await fetchPage(offset: offset, accountID: account.id)
                guard currentRequest == request else { return }
                if offset == 0 { feed = Feed() }
                feed.append(page, from: offset)
            }
            if offset == 0 { unresolvedIDs.removeAll() }
        } catch is CancellationError {
            return
        } catch {
            if currentRequest == request && !Task.isCancelled {
                failedOffset = offset
                loadError = error.localizedDescription
            }
        }
    }

    private func fetchPage(offset: Int, accountID: String) async throws -> Page {
        let data = try await store.nativeData(path: NativeCatalogLink(space: space, brand: brand).path(offset: offset),
                                              expectedAccountID: accountID)
        try Task.checkCancellation()
        guard account?.id == accountID else { throw CancellationError() }
        return try JSONDecoder().decode(Page.self, from: data)
    }

    private func toggle(_ item: NativeCatalogItem) async throws -> NativeCatalogItem {
        guard let account, pendingID == nil, !unresolvedIDs.contains(item.id), !loading else {
            throw RollappAPIError.response(409, "Дождитесь окончания обновления.")
        }
        if item.isAdded && item.addedWishId?.nonempty == nil {
            throw RollappAPIError.response(409, "Не удалось определить желание в вашем вишлисте.")
        }
        pendingID = item.id
        defer { pendingID = nil }
        var updated = item
        do {
            let result = try await store.changeCatalogWish(item.id, removing: item.isAdded ? item.addedWishId : nil, accountID: account.id)
            guard self.account?.id == account.id else { throw CancellationError() }
            switch result {
            case let .added(id, created, restored):
                updated.addedByMe = true
                updated.addedWishId = id
                if created && item.source == nil && item.owners?.contains(where: { $0.id == account.id }) != true {
                    updated.owners = (item.owners ?? []) + [.init(id: account.id, name: account.name, avatarUrl: account.avatarUrl,
                                                               username: account.username, profileSlug: account.profileSlug)]
                    updated.ownerCount = item.participantCount + 1
                }
                notice = created ? "«\(item.title)» добавлено в вишлист" :
                    restored ? "«\(item.title)» возвращено в вишлист" : "«\(item.title)» уже в вашем вишлисте"
            case .removed:
                updated.addedByMe = false
                updated.addedWishId = nil
                updated.owners = item.owners?.filter { $0.id != account.id }
                let wasListed = item.source == nil && (item.owners?.contains(where: { $0.id == account.id }) == true)
                updated.ownerCount = max(0, item.participantCount - (wasListed ? 1 : 0))
                notice = "«\(item.title)» удалено из вишлиста"
            }
            applyMutation(updated)
        } catch is CancellationError {
            throw CancellationError()
        } catch {
            let originalError = error
            do {
                let fresh = try await NativeCatalogItem.fetch(item.id, store: store, accountID: account.id)
                guard self.account?.id == account.id else { throw CancellationError() }
                updated.addedByMe = fresh.isAdded
                updated.addedWishId = fresh.addedWishId
                applyMutation(updated, attribution: false)
            } catch is CancellationError {
                throw CancellationError()
            } catch {
                unresolvedIDs.insert(item.id)
                throw originalError
            }
            guard updated.isAdded != item.isAdded else { throw originalError }
            pendingID = nil
            await store.refresh()
            await load(offset: 0, preserve: true)
            return updated
        }
        if !updated.isAdded {
            pendingID = nil
            await load(offset: 0, preserve: true)
        }
        return updated
    }

    private func applyMutation(_ item: NativeCatalogItem, attribution: Bool = true) {
        feed.update(item.id) { current in
            current.addedByMe = item.isAdded
            current.addedWishId = item.addedWishId
            if attribution {
                current.owners = item.owners
                current.ownerCount = item.ownerCount
            }
        }
    }

    private func resolve(_ item: NativeCatalogItem) async {
        guard let account, pendingID == nil, unresolvedIDs.contains(item.id) else { return }
        pendingID = item.id
        defer { pendingID = nil }
        do {
            let fresh = try await NativeCatalogItem.fetch(item.id, store: store, accountID: account.id)
            guard self.account?.id == account.id else { return }
            applyMutation(fresh, attribution: false)
            unresolvedIDs.remove(item.id)
            pendingID = nil
            await store.refresh()
            await load(offset: 0, preserve: true)
        } catch is CancellationError {
            return
        } catch {
            mutationError = error.localizedDescription
        }
    }
}

private struct NativeCatalogBrand: View {
    let brand: NativeCatalogItem.Brand
    let compact: Bool

    var body: some View {
        HStack(spacing: 8) {
            let size: CGFloat = compact ? 28 : 36
            NativeRemoteImage(url: RollappURL.link(brand.logoUrl), contentMode: .fit) {
                Text(String(brand.label.prefix(1)).uppercased()).font(RollappStyle.font(13, weight: 650))
                    .foregroundStyle(.black)
            }
            .frame(width: size, height: size)
            .background(.white, in: Circle())
            .clipShape(Circle())
            Text(brand.label).font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted).lineLimit(1)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Бренд товара: " + brand.label)
    }
}

private struct NativeCatalogDetails: View {
    @Environment(\.dismiss) private var dismiss
    @EnvironmentObject private var store: RollappStore
    let id: String
    let initial: NativeCatalogItem?
    let accountID: String
    let fallbackSpace: WishSpace
    let toggle: (NativeCatalogItem) async throws -> NativeCatalogItem
    let onRead: (NativeCatalogItem) -> Void

    @State private var item: NativeCatalogItem?
    @State private var available = true
    @State private var verified = false
    @State private var saving = false
    @State private var error: String?
    @State private var notice: String?
    @State private var revision = 0

    private var snapshot: NativeCatalogItem? { available ? item ?? initial : nil }

    var body: some View {
        GeometryReader { geometry in
            let wide = geometry.size.width >= 768
            if let snapshot, (snapshot.space ?? fallbackSpace).hasWishOffers {
                NativePurchaseMarketplace(accountID: nil, wish: snapshot.choice, showsHeading: false) { results, _ in
                    surface(wide: wide, results: results)
                }
            } else {
                surface(wide: wide, results: EmptyView())
            }
        }
        .presentationBackground(.clear)
        .task(id: revision) { await load() }
    }

    private func surface<Results: View>(wide: Bool, results: Results) -> some View {
        NativeWishDetailsSurface(wide: wide, busy: saving, backID: "native-catalog-detail-back",
                                 scrollID: "native-catalog-detail-scroll", close: { dismiss() }) {
            if let snapshot {
                let space = snapshot.space ?? fallbackSpace
                NativeWishDetailContent(title: snapshot.title, description: snapshot.description, cover: snapshot.cover,
                    photoLabel: "Фото позиции каталога «\(snapshot.title)»", space: space, price: snapshot.priceText,
                    date: snapshot.day, vehicleMake: snapshot.vehicleMake, vehicleModel: snapshot.vehicleModel,
                    wide: wide, titleID: "native-catalog-detail-title")
                HStack(spacing: 8) {
                    Text(space.title).font(RollappStyle.font(13, weight: 500))
                        .padding(.horizontal, 10).padding(.vertical, 4)
                        .background(RollappStyle.secondary, in: Capsule())
                    if let brand = snapshot.brand { NativeCatalogBrand(brand: brand, compact: true) }
                }
                results
                if !space.hasWishOffers, let url = RollappURL.link(snapshot.url, allowHTTP: true) {
                    copyButton("Скопировать ссылку", url)
                }
                if let url = RollappURL.link(snapshot.fundraisingUrl, allowHTTP: true) {
                    copyButton("Скопировать ссылку на сбор", url)
                }
            }
            if let error {
                SocialLoadError(title: available ? "Не удалось обновить позицию" : "Позиция каталога недоступна",
                                error: RollappAPIError.response(0, error)) { revision += 1 }
            } else if !verified {
                ProgressView("Загружаем позицию…").frame(maxWidth: .infinity, minHeight: 80)
            }
            if let notice {
                Text(notice).font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
            }
        } actions: {
            if let snapshot {
                let action = snapshot.isAdded ? "Убрать из вишлиста" : "Добавить в вишлист"
                Button(saving ? (snapshot.isAdded ? "Удаляем…" : "Добавляем…") :
                       wide ? action : snapshot.isAdded ? "Убрать" : "Добавить") {
                    Task { await change(snapshot) }
                }
                .buttonStyle(RollappPageActionStyle(filled: true, stretches: true))
                .accessibilityLabel(action + " «\(snapshot.title)»")
                .accessibilityIdentifier("native-catalog-detail-action")
                .accessibilityAddTraits(snapshot.isAdded ? .isSelected : [])
                .disabled(!verified || saving || store.isSaving || store.isRefreshing)
            } else {
                Spacer(minLength: 0)
            }
        }
    }

    private func copyButton(_ title: String, _ url: URL) -> some View {
        Button(title) {
            UIPasteboard.general.url = url
            notice = "Ссылка скопирована"
        }
        .buttonStyle(RollappPageActionStyle(stretches: true))
    }

    private func load(retainingError: Bool = false) async {
        verified = false
        if !retainingError { error = nil }
        do {
            let fresh = try await NativeCatalogItem.fetch(id, store: store, accountID: accountID)
            try Task.checkCancellation()
            item = fresh
            available = true
            verified = true
            onRead(fresh)
        } catch is CancellationError {
            return
        } catch {
            if case RollappAPIError.response(let status, _) = error, status == 404 || status == 403 {
                item = nil
                available = false
            }
            self.error = error.localizedDescription
        }
    }

    private func change(_ source: NativeCatalogItem) async {
        guard verified, !saving else { return }
        saving = true
        error = nil
        defer { saving = false }
        do {
            item = try await toggle(source)
        } catch is CancellationError {
            return
        } catch {
            self.error = error.localizedDescription
            await load(retainingError: true)
        }
    }
}
