import CoreLocation
import SwiftUI
import UIKit

struct NativePlaceCatalogRoute: Hashable {
    let space: WishSpace
    var slug: String?

    var endpoint: String { "/api/wishlist-business/\(space.rawValue)/places" }

    static func validSlug(_ value: String) -> Bool {
        NativeCatalogLink.validItemID(value) && value.utf16.count <= 200
    }
}
private struct NativePlaceListing: Identifiable, Decodable {
    let id: String
    let slug: String
    let name: String
    let categoryLabel: String?
    let subcategory: String?
    let description: String?
    let addresses: [String]?
    let links: [Link]?
    let imageUrl: String?
    let avatarUrl: String?
    let yandex: Source?
    let scout: Source?
    var waitCount: Int?
    var isWaiting: Bool?

    struct Link: Decodable {
        let type: String
        let url: String
        var label: String {
            switch type {
            case "site": "Сайт"
            case "telegram": "Telegram"
            case "instagram": "Instagram"
            case "yandex-maps": "Яндекс Карты"
            case "the-scouts": "The Scouts"
            default: "Ссылка"
            }
        }
        var symbol: String? {
            switch type {
            case "site": "globe"
            case "yandex-maps": "mappin"
            default: nil
            }
        }
    }

    struct Source: Decodable {
        let url: String?
        let coordinates: [Double]?
        let rating: Double?
        let reviewCount: Int?
        let workingTimeText: String?
        let phones: [String]?
        let photos: [String]?

        var coordinate: CLLocationCoordinate2D? {
            guard let coordinates, coordinates.count >= 2 else { return nil }
            let value = CLLocationCoordinate2D(latitude: coordinates[1], longitude: coordinates[0])
            return CLLocationCoordinate2DIsValid(value) ? value : nil
        }
    }

    var category: String {
        let first = categoryLabel?.nonempty
        let second = subcategory?.nonempty
        return [first, first?.caseInsensitiveCompare(second ?? "") == .orderedSame ? nil : second]
            .compactMap { $0 }.joined(separator: " · ")
    }
    var addressList: [String] { (addresses ?? []).compactMap(\.nonempty) }
    var cardSubtitle: String {
        [subcategory?.nonempty ?? categoryLabel?.nonempty, addressList.joined(separator: "; ").nonempty]
            .compactMap { $0 }.joined(separator: " · ")
    }
    var webMap: URL? {
        RollappURL.link(yandex?.url ?? links?.first { $0.type == "yandex-maps" }?.url, allowHTTP: true)
    }
    var coordinate: CLLocationCoordinate2D? { yandex?.coordinate ?? scout?.coordinate }
    var photos: [URL] {
        let primary = (yandex?.photos ?? []).compactMap { RollappURL.link($0) }
        let candidates = primary.isEmpty ? (scout?.photos ?? []).compactMap { RollappURL.link($0) } : primary
        var seen = Set<URL>()
        return Array(candidates.filter { seen.insert($0).inserted }.prefix(6))
    }
    var displayLinks: [(link: Link, address: URL)] {
        var seen = Set<URL>()
        var hasScout = false
        return (links ?? []).compactMap { link in
            guard let url = RollappURL.link(link.url, allowHTTP: true),
                  !seen.contains(url), link.type != "the-scouts" || !hasScout else { return nil }
            seen.insert(url)
            if link.type == "the-scouts" { hasScout = true }
            return (link, url)
        }
    }
    var phoneNumbers: [String] { (yandex?.phones ?? []).compactMap(\.nonempty) }
    var hours: String? { yandex?.workingTimeText?.nonempty ?? scout?.workingTimeText?.nonempty }
    var rating: String? {
        guard let value = yandex?.rating, value.isFinite else { return nil }
        let locale = Locale(identifier: "ru_RU")
        let note = yandex?.reviewCount.map { " · " + $0.formatted(.number.locale(locale)) + " отзывов" } ?? ""
        return "Рейтинг " + value.formatted(.number.precision(.fractionLength(0...1)).locale(locale)) + note
    }

    var waitLabel: String { isWaiting == true ? "Ждёте на Роллапп" : "Жду на Роллапп" }
    var waitValue: Int { max(0, waitCount ?? 0) }
}

@MainActor
private final class NativePlaceCatalogModel: ObservableObject {
    private struct Response: Decodable { let places: [NativePlaceListing] }
    private struct WaitResponse: Decodable { let waiting: Bool; let waitCount: Int }

    @Published private(set) var places: [NativePlaceListing]?
    @Published private(set) var error: String?
    @Published private(set) var loading = false
    @Published private(set) var workingSlug: String?
    @Published private(set) var waitErrors: [String: String] = [:]
    @Published private(set) var needsRefresh: Set<String> = []

    private func read(_ route: NativePlaceCatalogRoute, store: RollappStore, accountID: String) async throws -> [NativePlaceListing] {
        let data = try await store.nativeData(path: route.endpoint, expectedAccountID: accountID)
        try Task.checkCancellation()
        var seen = Set<String>()
        return try JSONDecoder().decode(Response.self, from: data).places.filter {
            NativePlaceCatalogRoute.validSlug($0.slug) && seen.insert($0.slug).inserted
        }
    }

    func load(_ route: NativePlaceCatalogRoute, store: RollappStore, accountID: String) async {
        guard !loading, workingSlug == nil else { return }
        loading = true
        error = nil
        defer { loading = false }
        do {
            places = try await read(route, store: store, accountID: accountID)
            needsRefresh.removeAll()
            waitErrors.removeAll()
        } catch is CancellationError {
            return
        } catch {
            self.error = error.localizedDescription
        }
    }

    func change(_ slug: String, route: NativePlaceCatalogRoute, store: RollappStore, accountID: String) async {
        guard !loading, workingSlug == nil, !needsRefresh.contains(slug),
              case let .signedIn(account) = store.session, account.id == accountID,
              account.accountType == "personal", !store.isSaving, !store.isRefreshing,
              let place = places?.first(where: { $0.slug == slug }), let waiting = place.isWaiting,
              let segment = slug.addingPercentEncoding(withAllowedCharacters: .alphanumerics.union(CharacterSet(charactersIn: "-_~")))
        else { return }

        workingSlug = slug
        waitErrors[slug] = nil
        let target = !waiting
        update(slug, waiting: target, count: place.waitValue + (target ? 1 : -1))
        defer { workingSlug = nil }
        do {
            let data = try await store.nativeJSON(path: route.endpoint + "/" + segment + "/wait", method: "POST",
                                                  object: ["waiting": target], expectedAccountID: accountID)
            let result = try JSONDecoder().decode(WaitResponse.self, from: data)
            update(slug, waiting: result.waiting, count: result.waitCount)
        } catch is CancellationError {
            update(slug, waiting: waiting, count: place.waitValue)
        } catch {
            let message = error.localizedDescription
            do {
                let canonical = try await read(route, store: store, accountID: accountID)
                places = canonical
                if canonical.first(where: { $0.slug == slug })?.isWaiting != target { waitErrors[slug] = message }
            } catch is CancellationError {
                update(slug, waiting: waiting, count: place.waitValue)
            } catch {
                update(slug, waiting: waiting, count: place.waitValue)
                needsRefresh.insert(slug)
                waitErrors[slug] = message
            }
        }
    }

    private func update(_ slug: String, waiting: Bool, count: Int) {
        guard let index = places?.firstIndex(where: { $0.slug == slug }) else { return }
        places?[index].isWaiting = waiting
        places?[index].waitCount = max(0, count)
    }
}

struct NativePlaceCatalog<Directory: View>: View {
    @EnvironmentObject private var store: RollappStore
    let route: NativePlaceCatalogRoute
    let accountID: String
    let width: CGFloat
    var revision = 0
    @ViewBuilder let directory: () -> Directory

    @StateObject private var model = NativePlaceCatalogModel()
    @State private var retry = 0
    @State private var selected: PlaceTarget?
    @State private var visitedInitialPlace = false
    @State private var opener: String?
    @State private var map: NativePlaceMapRoute?
    @State private var copyNotice: String?
    @AccessibilityFocusState private var focused: String?

    private struct PlaceTarget: Identifiable { let id: String }
    private struct Load: Hashable { let revision: Int; let retry: Int }

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            if let places = model.places, !places.isEmpty {
                NativeCatalogDirectoryGrid(width: width, label: "Места рядом") {
                    ForEach(places) { place in card(place) }
                }
            } else {
                directory()
            }
            if model.error != nil {
                Button("Повторить загрузку мест") { retry += 1 }
                    .buttonStyle(RollappPageActionStyle())
                    .accessibilityIdentifier("native-places-retry")
                    .frame(maxWidth: .infinity)
            }
            if let copyNotice {
                Text(copyNotice).font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
                    .accessibilityIdentifier("native-places-copied")
            }
        }
        .task(id: Load(revision: revision, retry: retry)) { await refresh() }
        .task {
            if !visitedInitialPlace, let slug = route.slug {
                visitedInitialPlace = true
                selected = .init(id: slug)
            }
        }
        .fullScreenCover(item: $selected, onDismiss: {
            if let opener { focused = opener }
            opener = nil
        }) { selected in
            NativePlaceDetails(place: model.places?.first { $0.slug == selected.id }, loaded: model.places != nil,
                               error: model.error, retry: refresh) { place in
                waitButton(place, inDetails: true)
            }
        }
        .fullScreenCover(item: $map) { NativePlaceMapScreen(place: $0) }
    }

    private func card(_ place: NativePlaceListing) -> some View {
        NativeCatalogDirectoryCard(width: width, title: place.name, subtitle: place.cardSubtitle,
            avatarURL: place.avatarUrl?.nonempty ?? place.imageUrl, accentKey: place.slug,
            accessibilityName: "Открыть карточку места \(place.name)", hasFooter: place.isWaiting != nil,
            opener: $focused, open: { opener = place.slug; selected = .init(id: place.slug) }) {
            if let url = place.webMap {
                Button {
                    if let coordinate = place.coordinate {
                        map = .init(id: place.slug, name: place.name, coordinate: coordinate, source: url)
                    } else {
                        UIPasteboard.general.url = url
                        copyNotice = "Ссылка скопирована"
                    }
                } label: {
                    Text("Яндекс Карты").font(RollappStyle.font(13)).underline()
                        .foregroundStyle(RollappStyle.muted)
                }
                .accessibilityLabel("Яндекс Карты: " + place.name)
                .accessibilityHint(place.coordinate == nil ? "Копирует ссылку" : "Открывает карту Rollapp")
            }
        } footer: {
            waitButton(place, inDetails: false)
        }
    }

    @ViewBuilder private func waitButton(_ place: NativePlaceListing, inDetails: Bool) -> some View {
        if place.isWaiting != nil, case let .signedIn(account) = store.session,
           account.id == accountID, account.accountType == "personal" {
            VStack(alignment: .leading, spacing: 6) {
                let label = place.waitLabel
                Button(label + (place.waitValue > 0 ? " (\(place.waitValue))" : "")) {
                    Task { await model.change(place.slug, route: route, store: store, accountID: accountID) }
                }
                .buttonStyle(RollappPageActionStyle(stretches: true, secondary: place.isWaiting == true))
                .disabled(model.loading || model.workingSlug != nil || model.needsRefresh.contains(place.slug) || store.isSaving || store.isRefreshing)
                .accessibilityLabel(label + " · " + place.name)
                .accessibilityValue(String(place.waitValue))
                .accessibilityAddTraits(place.isWaiting == true ? .isSelected : [])
                .accessibilityIdentifier((inDetails ? "native-place-detail-wait-" : "native-place-wait-") + place.slug)
                if let error = model.waitErrors[place.slug] {
                    Text(error).font(RollappStyle.font(13)).foregroundStyle(.red)
                        .accessibilityIdentifier("native-place-wait-error-" + place.slug)
                }
                if model.needsRefresh.contains(place.slug) {
                    Button("Обновить состояние") { Task { await refresh() } }
                        .buttonStyle(RollappPageActionStyle(stretches: true))
                        .disabled(model.workingSlug != nil || model.loading)
                }
            }
        }
    }

    private func refresh() async { await model.load(route, store: store, accountID: accountID) }
}

private struct NativePlaceDetails<Wait: View>: View {
    @Environment(\.dismiss) private var dismiss
    let place: NativePlaceListing?
    let loaded: Bool
    let error: String?
    let retry: () async -> Void
    @ViewBuilder let waitButton: (NativePlaceListing) -> Wait

    @State private var photo: PhotoSelection?
    @State private var map: NativePlaceMapRoute?
    @State private var notice: String?
    @State private var loading = false
    private struct PhotoSelection: Identifiable { let id: Int; let urls: [URL]; let title: String }

    var body: some View {
        GeometryReader { geometry in
            let wide = geometry.size.width >= 768
            RollappMessagePanel(wideWidth: 448, onClose: { dismiss() }) { width in
                VStack(alignment: .leading, spacing: 0) {
                    header(wide: wide)
                    ScrollView {
                        VStack(alignment: .leading, spacing: 16) {
                            if let place {
                                details(place, width: max(1, width - 32))
                            } else if let error {
                                RollappEmptyState(symbol: "mappin", title: "Не удалось загрузить место", message: error)
                                    .frame(maxWidth: .infinity)
                            } else if loaded {
                                RollappEmptyState(symbol: "mappin", title: "Место не найдено",
                                                  message: "Возможно, карточку уже убрали из каталога.")
                                    .frame(maxWidth: .infinity)
                            } else {
                                ProgressView("Загружаем карточку места…").frame(maxWidth: .infinity, minHeight: 100)
                            }
                            if let notice {
                                Text(notice).font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
                                    .accessibilityIdentifier("native-place-detail-copied")
                            }
                        }
                        .padding(16)
                    }
                    .rollappTransparentScrollEdge(.vertical)
                    .accessibilityIdentifier("native-place-detail-scroll")
                    if place != nil || error != nil {
                        RollappSheetFooter {
                            if let place {
                                waitButton(place)
                            } else {
                                Button("Повторить") {
                                    Task { loading = true; await retry(); loading = false }
                                }
                                .buttonStyle(RollappPageActionStyle(stretches: true))
                                .disabled(loading)
                            }
                        }
                    }
                }
            }
        }
        .presentationBackground(.clear)
        .fullScreenCover(item: $photo) { NativePlacePhotoViewer(urls: $0.urls, title: $0.title, selected: $0.id) }
        .fullScreenCover(item: $map) { NativePlaceMapScreen(place: $0) }
    }

    private func header(wide: Bool) -> some View {
        HStack(alignment: .top, spacing: 8) {
            VStack(alignment: .leading, spacing: 4) {
                Text(place?.name ?? "Место рядом").font(RollappStyle.font(24, weight: 600))
                    .accessibilityAddTraits(.isHeader)
                    .accessibilityIdentifier("native-place-detail-title")
                if !loaded {
                    Text("Загружаем карточку места").font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
                }
            }
            Spacer(minLength: 0)
            Button { dismiss() } label: { RollappControl(symbol: "xmark", glass: true) }
                .buttonStyle(.plain)
                .keyboardShortcut(.cancelAction)
                .accessibilityLabel("Закрыть место")
                .accessibilityIdentifier("native-place-detail-close")
        }
        .padding(16)
        .contentShape(Rectangle())
        .simultaneousGesture(DragGesture(minimumDistance: 30).onEnded { value in
            let travel = wide ? value.translation.width : value.translation.height
            let cross = wide ? value.translation.height : value.translation.width
            if travel > 70 && abs(cross) < travel / 2 { dismiss() }
        })
        .accessibilityAction(.escape) { dismiss() }
    }

    @ViewBuilder private func details(_ place: NativePlaceListing, width: CGFloat) -> some View {
        let photos = place.photos
        if !photos.isEmpty {
            NativePlaceGallery(urls: photos, title: place.name, width: width) { index in
                photo = .init(id: index, urls: photos, title: place.name)
            }
            .id(place.slug)
        }
        if let description = place.description?.nonempty {
            Text(description).font(RollappStyle.font(18)).lineSpacing(6).textSelection(.enabled)
        }
        ForEach(Array(place.addressList.enumerated()), id: \.offset) { _, address in
            detailLine(address, symbol: "mappin")
        }
        if let rating = place.rating { detailLine(rating, symbol: "star") }
        if let hours = place.hours { detailLine(hours, symbol: "clock") }
        ForEach(Array(place.phoneNumbers.enumerated()), id: \.offset) { _, phone in
            Button {
                UIPasteboard.general.string = phone
                notice = "Телефон скопирован"
            } label: { detailLine(phone, symbol: "phone") }
                .buttonStyle(.plain)
                .accessibilityHint("Копирует номер телефона")
        }
        let links = place.displayLinks
        if !links.isEmpty {
            RollappFlowLayout {
                ForEach(links, id: \.address) { link, url in
                    let activate = {
                        if link.type == "yandex-maps", let coordinate = place.coordinate {
                            map = .init(id: place.slug, name: place.name, coordinate: coordinate, source: url)
                        } else {
                            UIPasteboard.general.url = url
                            notice = "Ссылка скопирована"
                        }
                    }
                    Group {
                        if let symbol = link.symbol {
                            Button(action: activate) { RollappControl(symbol: symbol, glass: true) }
                                .buttonStyle(.plain)
                        } else {
                            Button(link.label, action: activate).buttonStyle(RollappPageActionStyle())
                        }
                    }
                    .accessibilityLabel(link.label + ": " + place.name)
                    .accessibilityHint(link.type == "yandex-maps" && place.coordinate != nil ? "Открывает карту Rollapp" : "Копирует ссылку")
                }
            }
        }
    }

    private func detailLine(_ title: String, symbol: String) -> some View {
        HStack(alignment: .top, spacing: 8) {
            RollappGlyph(symbol: symbol).foregroundStyle(RollappStyle.muted).accessibilityHidden(true)
                .frame(width: 20, height: 22)
            Text(title).font(RollappStyle.font(18)).lineSpacing(4)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

private struct NativePlaceGallery: View {
    let urls: [URL]
    let title: String
    let width: CGFloat
    let open: (Int) -> Void
    @State private var selected: Int? = 0

    var body: some View {
        let cellWidth = urls.count > 1 ? width * 0.8 : width
        ScrollView(.horizontal) {
            LazyHStack(spacing: 8) {
                ForEach(urls.indices, id: \.self) { index in
                    Button { open(index) } label: {
                        NativeRemoteImage(url: urls[index]) {
                            Image(systemName: "photo").foregroundStyle(RollappStyle.muted)
                                .frame(width: cellWidth, height: cellWidth * 0.75)
                                .background(RollappStyle.card)
                        }
                        .frame(width: cellWidth, height: cellWidth * 0.75)
                        .clipShape(RoundedRectangle(cornerRadius: 12))
                        .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(RollappStyle.border).allowsHitTesting(false))
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("\(title), фото \(index + 1)")
                    .accessibilityHint("Открывает фото в Rollapp")
                    .accessibilityIdentifier("native-place-photo-\(index)")
                    .id(index)
                }
            }
            .scrollTargetLayout()
        }
        .scrollIndicators(.hidden)
        .scrollTargetBehavior(.viewAligned)
        .scrollPosition(id: $selected, anchor: .leading)
        .frame(height: cellWidth * 0.75)
        .accessibilityLabel("Галерея " + title)
        .overlay {
            if urls.count > 1 {
                HStack {
                    step(-1, symbol: "chevron.left", label: "Предыдущее фото", id: "native-place-photo-previous")
                    Spacer(minLength: 0)
                    step(1, symbol: "chevron.right", label: "Следующее фото", id: "native-place-photo-next")
                }
                .padding(8)
            }
        }
    }

    private func step(_ delta: Int, symbol: String, label: String, id: String) -> some View {
        let next = (selected ?? 0) + delta
        return Button {
            withAnimation(.easeInOut(duration: 0.2)) { selected = next }
        } label: {
            RollappControl(symbol: symbol, glass: true)
                .background(RollappStyle.background.opacity(0.9), in: Circle())
        }
        .buttonStyle(.plain)
        .disabled(!urls.indices.contains(next))
        .opacity(urls.indices.contains(next) ? 1 : 0.6)
        .accessibilityLabel(label)
        .accessibilityIdentifier(id)
    }
}

private struct NativePlacePhotoViewer: View {
    @Environment(\.dismiss) private var dismiss
    let urls: [URL]
    let title: String
    @State var selected: Int

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 8) {
                Text("\(selected + 1) из \(urls.count)").font(RollappStyle.font(13))
                    .accessibilityIdentifier("native-place-viewer-position")
                Spacer()
                Button { dismiss() } label: { RollappControl(symbol: "xmark", glass: true) }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Закрыть галерею")
                    .accessibilityIdentifier("native-place-viewer-close")
                    .keyboardShortcut(.cancelAction)
            }
            .padding(16)
            TabView(selection: $selected) {
                ForEach(urls.indices, id: \.self) { index in
                    NativeRemoteImage(url: urls[index], contentMode: .fit) {
                        Image(systemName: "photo").foregroundStyle(RollappStyle.muted)
                            .frame(maxWidth: .infinity, maxHeight: .infinity)
                    }
                    .padding(16)
                    .accessibilityLabel("\(title), фото \(index + 1)")
                    .tag(index)
                }
            }
            .tabViewStyle(.page(indexDisplayMode: .never))
        }
        .background(RollappStyle.background.ignoresSafeArea())
        .foregroundStyle(RollappStyle.foreground)
    }
}
private struct NativePlaceMapRoute: Identifiable {
    let id: String
    let name: String
    let coordinate: CLLocationCoordinate2D
    let source: URL
}

private struct NativePlaceMapScreen: View {
    @Environment(\.dismiss) private var dismiss
    let place: NativePlaceMapRoute
    @State private var copied = false

    var body: some View {
        let pin = NativeMapPin(id: place.id, title: place.name, coordinate: place.coordinate, color: .blue, symbol: "mappin")
        VStack(spacing: 0) {
            HStack(spacing: 8) {
                Button { dismiss() } label: { RollappControl(symbol: "arrow.left", glass: true) }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Назад к месту")
                    .accessibilityIdentifier("native-place-map-back")
                Text(place.name).font(RollappStyle.font(18, weight: 600)).lineLimit(2)
                    .accessibilityAddTraits(.isHeader)
                Spacer(minLength: 0)
                Button {
                    UIPasteboard.general.url = place.source
                    copied = true
                } label: {
                    RollappControl(symbol: copied ? "checkmark" : "link", glass: true)
                }
                .buttonStyle(.plain)
                .accessibilityLabel(copied ? "Ссылка скопирована" : "Скопировать ссылку на Яндекс Карты")
            }
            .padding(.horizontal, 16).padding(.vertical, 8)
            NativeMapCanvas(pins: [pin], label: "Карта места " + place.name, selectedID: place.id)
                .accessibilityIdentifier("native-place-map")
        }
        .background(RollappStyle.background.ignoresSafeArea())
        .foregroundStyle(RollappStyle.foreground)
    }
}
