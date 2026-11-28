import SwiftUI
import UIKit

private struct NativeCatalogItem: Decodable, Identifiable {
    let id: String
    let title: String
    let description: String?
    let url: String?
    let imageUrl: String?
    let previewImageUrl: String?
    let price: Double?
    let currency: String?
    let eventDate: String?
    let vehicleMake: String?
    let vehicleModel: String?
    let space: WishSpace?
    let owners: [Owner]?
    let ownerCount: Int?
    var addedWishId: String?

    struct Owner: Decodable, Identifiable {
        let id: String
        let name: String
        let avatarUrl: String?
    }

    var cover: URL? { RollappURL.link(imageUrl?.nonempty ?? previewImageUrl) }

    var priceText: String? {
        guard let price, price.isFinite else { return nil }
        let digits = price.rounded() == price ? 0 : 2
        return price.formatted(.currency(code: currency ?? "RUB").precision(.fractionLength(digits))
            .locale(Locale(identifier: "ru_RU")))
    }
}

struct NativeCatalogScreen: View {
    @EnvironmentObject private var store: RollappStore
    @Environment(\.dismiss) private var dismiss
    let title: String
    let space: WishSpace

    @State private var items: [NativeCatalogItem] = []
    @State private var selected: NativeCatalogItem?
    @State private var nextOffset = 0
    @State private var total = 0
    @State private var loading = false
    @State private var hasLoaded = false
    @State private var pendingID: String?
    @State private var loadError: String?
    @State private var mutationError: String?

    private struct Page: Decodable {
        let items: [NativeCatalogItem]
        let total: Int
    }

    var body: some View {
        NavigationStack {
            GeometryReader { geometry in
                let width = geometry.size.width
                ScrollView {
                    VStack(spacing: 20) {
                        LazyVGrid(columns: RollappStyle.wishColumns(width), alignment: .leading,
                                  spacing: width <= 640 ? 32 : 48) {
                            ForEach(items) { item in card(item, width: width) }
                        }
                        if loading || !hasLoaded && loadError == nil {
                            ProgressView("Загружаем позиции…").padding(.vertical, 20)
                        } else if let loadError {
                            Text(loadError).foregroundStyle(RollappStyle.muted)
                            Button("Повторить") { Task { await load(offset: nextOffset) } }
                                .buttonStyle(.bordered).frame(minHeight: RollappStyle.control)
                        } else if items.isEmpty {
                            ContentUnavailableView("В ленте пока пусто", systemImage: "newspaper")
                        } else if nextOffset < total {
                            Button("Показать ещё") { Task { await load(offset: nextOffset) } }
                                .buttonStyle(.bordered).frame(minHeight: RollappStyle.control)
                                .disabled(pendingID != nil)
                        }
                    }
                    .padding(RollappStyle.inset(width))
                    .frame(maxWidth: 1024)
                    .frame(maxWidth: .infinity)
                }
                .refreshable { await load(offset: 0) }
            }
            .background(RollappStyle.background.ignoresSafeArea())
            .foregroundStyle(RollappStyle.foreground)
            .navigationTitle(title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Закрыть", systemImage: "xmark") { dismiss() }
                }
            }
        }
        .preferredColorScheme(.dark)
        .task { await load(offset: 0) }
        .sheet(item: $selected) { initial in
            NativeCatalogDetails(initial: initial) { item in try await toggle(item) }
        }
        .rollappError($mutationError)
    }

    private func card(_ item: NativeCatalogItem, width: CGFloat) -> some View {
        RollappSnippet(title: item.title,
                       price: [item.priceText, item.eventDate?.nonempty].compactMap { $0 }.joined(separator: " · ").nonempty,
                       cover: item.cover, space: item.space, width: width, open: { selected = item }) {
            Button {
                Task {
                    do { _ = try await toggle(item) }
                    catch { mutationError = error.localizedDescription }
                }
            } label: {
                if pendingID == item.id {
                    ProgressView().frame(width: RollappStyle.control, height: RollappStyle.control)
                        .background(RollappStyle.card, in: Circle())
                } else {
                    RollappControl(symbol: item.addedWishId == nil ? "heart" : "heart.fill")
                }
            }
            .buttonStyle(.plain)
            .disabled(loading || pendingID != nil || store.isSaving || store.isRefreshing)
            .accessibilityLabel(item.addedWishId == nil ? "Добавить в Вишлист: \(item.title)" : "Убрать из Вишлиста: \(item.title)")
            .padding(6)
        }
    }

    private func load(offset: Int) async {
        guard pendingID == nil, !loading else { return }
        loading = true
        loadError = nil
        defer { loading = false }
        do {
            let data = try await store.nativeData(path: "/api/catalog?source=community&space=\(space.rawValue)&limit=24&offset=\(offset)")
            let page = try JSONDecoder().decode(Page.self, from: data)
            if offset == 0 {
                items = page.items
            } else {
                let existing = Set(items.map(\.id))
                items += page.items.filter { !existing.contains($0.id) }
            }
            nextOffset = offset + page.items.count
            total = page.items.isEmpty ? nextOffset : page.total
            hasLoaded = true
        } catch is CancellationError {
            return
        } catch {
            nextOffset = offset
            loadError = error.localizedDescription
        }
    }

    private func toggle(_ item: NativeCatalogItem) async throws -> String? {
        guard pendingID == nil, !loading else {
            throw RollappAPIError.response(409, "Дождитесь окончания обновления.")
        }
        pendingID = item.id
        defer { pendingID = nil }
        let wishID = try await store.changeCatalogWish(item.id, removing: item.addedWishId)
        if let index = items.firstIndex(where: { $0.id == item.id }) { items[index].addedWishId = wishID }
        return wishID
    }
}

private struct NativeCatalogDetails: View {
    @Environment(\.dismiss) private var dismiss
    @EnvironmentObject private var store: RollappStore
    let initial: NativeCatalogItem
    let toggle: (NativeCatalogItem) async throws -> String?

    @State private var item: NativeCatalogItem?
    @State private var busy = false
    @State private var detailAvailable = false
    @State private var error: String?

    private struct Response: Decodable { let item: NativeCatalogItem }

    var body: some View {
        let details = item ?? initial
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    WishCover(url: details.cover, symbol: details.space?.symbol ?? "gift",
                              ratio: details.space == .media ? 16.0 / 9 : 4.0 / 3, corner: 20)
                    Text(details.title).font(RollappStyle.font(30, weight: 760)).accessibilityAddTraits(.isHeader)
                    let transport = [details.vehicleMake?.nonempty, details.vehicleModel?.nonempty].compactMap { $0 }
                    if !transport.isEmpty { Label(transport.joined(separator: " "), systemImage: "car") }
                    if let price = details.priceText { Text(price).font(RollappStyle.font(24, weight: 650)) }
                    if let day = details.eventDate?.nonempty { Label(day, systemImage: "calendar") }
                    if let description = details.description?.nonempty {
                        Text(description).font(RollappStyle.font(18)).lineSpacing(6).textSelection(.enabled)
                    }
                    if let space = details.space { Label(space.title, systemImage: space.symbol) }
                    if let owners = initial.owners, !owners.isEmpty {
                        HStack {
                            ForEach(owners.prefix(4)) { owner in
                                AvatarImage(name: owner.name, avatarURL: owner.avatarUrl, size: 32)
                            }
                            if let count = initial.ownerCount { Text("Участники: \(count)") }
                        }
                        .accessibilityElement(children: .combine)
                    }
                    if let url = details.url?.nonempty, RollappURL.link(url, allowHTTP: true) != nil {
                        Button("Скопировать ссылку") { UIPasteboard.general.string = url }
                            .buttonStyle(.bordered).frame(minHeight: RollappStyle.control)
                    }
                }
                .frame(maxWidth: 648, alignment: .leading)
                .padding(16)
                .frame(maxWidth: .infinity)
            }
            .refreshable { await loadDetail() }
            .background(RollappStyle.background.ignoresSafeArea())
            .foregroundStyle(RollappStyle.foreground)
            .toolbar(.hidden, for: .navigationBar)
            .safeAreaInset(edge: .bottom) {
                HStack(spacing: RollappStyle.gap) {
                    Button { dismiss() } label: { RollappControl(symbol: "chevron.left", glass: true) }
                        .accessibilityLabel("Назад")
                    Button {
                        Task {
                            busy = true
                            defer { busy = false }
                            do {
                                let wishID = try await toggle(details)
                                var updated = details
                                updated.addedWishId = wishID
                                item = updated
                            } catch {
                                self.error = error.localizedDescription
                                await loadDetail()
                            }
                        }
                    } label: {
                        Text(details.addedWishId == nil ? "Добавить в Вишлист" : "Убрать из Вишлиста")
                            .font(RollappStyle.font(18, weight: 500))
                            .frame(maxWidth: .infinity, minHeight: RollappStyle.control)
                            .foregroundStyle(busy || !detailAvailable ? RollappStyle.muted : RollappStyle.card)
                            .background(busy || !detailAvailable ? RollappStyle.secondary : RollappStyle.primary, in: Capsule())
                    }
                    .disabled(busy || !detailAvailable || store.isSaving || store.isRefreshing)
                }
                .buttonStyle(.plain)
                .frame(maxWidth: 648)
                .padding(.horizontal, 16)
                .padding(.bottom, 12)
            }
        }
        .task { await loadDetail() }
        .interactiveDismissDisabled(busy)
        .rollappError($error)
    }

    private func loadDetail() async {
        var allowed = CharacterSet.alphanumerics
        allowed.insert(charactersIn: "-_~")
        guard initial.id != ".", initial.id != "..",
              let identifier = initial.id.addingPercentEncoding(withAllowedCharacters: allowed) else { return }
        do {
            let data = try await store.nativeData(path: "/api/catalog/items/\(identifier)")
            let decoded = try JSONDecoder().decode(Response.self, from: data).item
            guard decoded.id == initial.id else { throw RollappAPIError.invalidResponse }
            item = decoded
            detailAvailable = true
        } catch is CancellationError {
            return
        } catch {
            detailAvailable = false
            self.error = error.localizedDescription
        }
    }
}
