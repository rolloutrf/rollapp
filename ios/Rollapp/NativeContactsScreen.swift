import PhotosUI
import SwiftUI
import UIKit
import UniformTypeIdentifiers

struct NativeContactLink: Identifiable {
    let id = UUID()
    var label: String
    var url: String

    var originalURL: String? = nil
}

struct NativeContactAvatarLink: Encodable, Equatable {
    let label: String
    let url: String

    init?(_ link: NativeContactLink) {
        let address = link.url.trimmed
        guard address.utf16.count <= 2_000, let url = RollappURL.link(address, allowHTTP: true),
              url.path.contains(where: { $0 != "/" }) else { return nil }
        let presentation = NativeContactLinkPresentation(url: url)
        guard presentation.isSocial else { return nil }
        label = presentation.label
        self.url = address
    }
}

enum NativeContactAvatarInput {
    case photo(Data)
    case social([NativeContactAvatarLink])
}

struct NativeContactPendingAvatar {
    let address: String
    let message: String
    let discard: @MainActor () async -> Void

    static func mediaID(_ address: String) -> String? {
        let prefix = "/api/media/"
        guard address.hasPrefix(prefix) else { return nil }
        let id = String(address.dropFirst(prefix.count))
        return UUID(uuidString: id) != nil ? id : nil
    }
}

struct NativeMeetingNote: Identifiable {
    let id: String
    let title: String
    let description: String
    let dueOn: String
    let startTime: String
}

struct NativeContact: Identifiable {
    let id: String
    var name: String
    var company: String
    var role: String
    var category: String
    var status: String
    var avatarURL: String
    var avatarSourceURL: String
    var links: [NativeContactLink]
    var notes: String
    var hasNotes: Bool
    var favorite: Bool
    var meetings: [NativeMeetingNote]
}

private struct NativeContactRoute: Identifiable {
    let id = UUID()
    let contactID: String?
    var expectedAccountID: String? = nil

    static func path(_ contactID: String) throws -> String {
        guard contactID.range(of: #"\A[A-Za-z0-9_-]{1,200}\z"#, options: .regularExpression) != nil else {
            throw RollappAPIError.invalidResponse
        }
        return "/api/contacts/\(contactID)"
    }

    @MainActor
    static func favorite(_ requested: Bool, id: String, accountID: String?, store: RollappStore) async throws -> Bool {
        struct Result: Decodable { let favorite: Bool }
        let endpoint = try path(id) + "/favorite"
        let response = try await store.nativeJSON(path: endpoint, method: "PATCH", object: ["favorite": requested],
                                                  expectedAccountID: accountID)
        return try JSONDecoder().decode(Result.self, from: response).favorite
    }
}

struct NativeContactsScreen: View {
    @EnvironmentObject private var store: RollappStore
    @EnvironmentObject private var friendLocation: NativeFriendLocation
    @Environment(\.rollappScopeLayout) private var scope
    @Environment(\.rollappBusinessGrant) private var grant
    @Environment(\.rollappCollectionAddAction) private var addAction
    @Environment(\.scenePhase) private var scenePhase
    @State private var contacts: [NativeContact] = []
    @State private var loading = true
    @State private var search = ""
    @State private var favoritesOnly = false
    @State private var company = ""
    @State private var category = ""
    @State private var companies: [ContactFacet] = []
    @State private var categories: [ContactFacet] = []
    @State private var page = 1
    @State private var hasMore = false
    @State private var total: Int?
    @State private var favoriteTotal: Int?
    @State private var loadedSource: ContactSource?
    @State private var rebuildBeforeAppend = false
    @State private var failedPage: Int?
    @State private var favoritePending: Set<String> = []
    @State private var cardError: String?
    @State private var linkDestination: NativeDocumentDestination?
    @State private var requestID = UUID()
    @State private var revision = 0
    @State private var listError: String?
    @State private var route: NativeContactRoute?
    @State private var proximities: ContactProximities?
    @State private var proximityError: String?
    @StateObject private var graph = NativeContactGraphState()
    @State private var graphSelected = false
    @State private var selectingGraphFile = false
    @State private var graphFileOwner: String?
    @State private var viewportWidth: CGFloat = 0

    private var graphOwnerID: String? {
        guard grant == nil, case let .signedIn(account) = store.session else { return nil }
        return account.id
    }

    private var showingGraph: Bool {
        graphSelected && graph.ownerID != nil && graph.ownerID == graphOwnerID
    }

    private struct ContactSource: Equatable {
        let viewer: String?
        let grant: NativeBusinessGrant?
    }

    private var contactSource: ContactSource {
        let viewer = if case let .signedIn(account) = store.session { account.id } else { nil as String? }
        return .init(viewer: viewer, grant: grant)
    }

    private var visibleContacts: [NativeContact] { loadedSource == contactSource ? contacts : [] }
    private var width: CGFloat { scope?.width ?? viewportWidth }

    private struct ContactFacet: Identifiable {
        let id: String
        let count: Int?

        init?(_ row: [String: Any], field: String) {
            guard let name = row[field] as? String, !name.isEmpty else { return nil }
            id = name
            count = row["count"] as? Int
        }
    }

    private struct ContactProximities: Decodable {
        struct Distance: Decodable {
            let label: String
            let approximateDistance: String
        }

        let preferences: NativeFriendMapPreferences
        let selfLocationAvailable: Bool
        var contactProximities: [String: Distance]
        let locationTtlMinutes: Int
    }

    private struct ProximityQuery: Equatable {
        let accountID: String
        let ids: [String]
        let revision: Int
    }

    private var proximityAccountID: String? {
        guard grant == nil, case let .signedIn(account) = store.session,
              account.friendMapLocationEnabled == true else { return nil }
        return account.id
    }

    private var proximityQuery: ProximityQuery? {
        guard !showingGraph, scenePhase == .active, let accountID = proximityAccountID,
              friendLocation.status?.preferences.shareLocation == true else { return nil }
        return .init(accountID: accountID, ids: visibleContacts.map(\.id), revision: friendLocation.locationRevision)
    }

    private struct Filter: Equatable {
        let source: ContactSource
        let search: String
        let company: String
        let category: String
        let favoritesOnly: Bool
        let revision: Int

        func path(page: Int) throws -> String {
            var components = URLComponents()
            components.path = "/api/contacts"
            components.queryItems = [
                .init(name: "page", value: String(page)),
                .init(name: "pageSize", value: "48"),
                .init(name: "order", value: "source"),
                .init(name: "search", value: search),
                .init(name: "company", value: company),
                .init(name: "category", value: category),
                .init(name: "favorite", value: favoritesOnly ? "true" : "false"),
            ]
            components.percentEncodedQuery = components.percentEncodedQuery?.replacingOccurrences(of: "+", with: "%2B")
            guard let path = components.string else { throw RollappAPIError.invalidResponse }
            return path
        }
    }

    private var filter: Filter {
        let source = contactSource
        let sameSource = loadedSource == nil || loadedSource == source
        return .init(source: source, search: sameSource ? String(search.trimmed.prefix(80)) : "",
                     company: sameSource ? company : "", category: sameSource ? category : "",
                     favoritesOnly: sameSource && favoritesOnly, revision: revision)
    }

    private var canAddContact: Bool {
        graphOwnerID != nil && !showingGraph
    }

    var body: some View {
        let currentFilter = filter
        RollappScopeScroll {
            LazyVStack(alignment: .leading, spacing: 14) {
                if let owner = graphOwnerID {
                    viewSelector
                    if showingGraph {
                        NativeContactGraph(state: graph, compact: width < 768, selectFile: {
                            graphFileOwner = owner
                            selectingGraphFile = true
                        }) { id in
                            guard graphOwnerID == owner, graph.ownerID == owner else { return }
                            openContact(id)
                        }
                    }
                }
                if !showingGraph { contactList(currentFilter) }
            }
            .frame(maxWidth: showingGraph ? 760 : RollappStyle.pageWidth, alignment: .leading)
            .padding(.horizontal, RollappStyle.inset(width))
            .padding(.vertical, 16)
            .frame(maxWidth: .infinity)
        }
        .onGeometryChange(for: CGFloat.self, of: { $0.size.width }) { viewportWidth = $0 }
        .scrollDismissesKeyboard(showingGraph ? .interactively : .automatic)
        .refreshable { if !showingGraph { await load(1, filter: currentFilter) } }
        .background(RollappStyle.background.ignoresSafeArea()).foregroundStyle(RollappStyle.foreground)
        .navigationTitle("Контакты").navigationBarTitleDisplayMode(.inline)
        .toolbar {
            if scope == nil && addAction == nil && canAddContact {
                ToolbarItem(placement: .primaryAction) {
                    Button("Добавить контакт") { openContact(nil) }
                }
            }
        }
        .preference(key: RollappCollectionAddAvailableKey.self, value: addAction != nil && canAddContact)
        .onChange(of: addAction?.wrappedValue) { _, action in
            guard let action else { return }
            addAction?.wrappedValue = nil
            if action == .record { openContact(nil) }
        }
        .onChange(of: graphOwnerID, initial: true) { _, owner in
            graph.setOwner(owner)
            graphSelected = false
            if graphFileOwner != owner {
                selectingGraphFile = false
                graphFileOwner = nil
            }
            if let expected = route?.expectedAccountID, expected != owner { route = nil }
        }
        .fileImporter(isPresented: $selectingGraphFile, allowedContentTypes: [.json]) { result in
            let owner = graphFileOwner
            selectingGraphFile = false
            graphFileOwner = nil
            guard let owner, showingGraph, owner == graphOwnerID else { return }
            graph.open(result, ownerID: owner)
        }
        .task(id: currentFilter) {
            if !currentFilter.search.isEmpty { try? await Task.sleep(for: .milliseconds(250)) }
            guard !Task.isCancelled else { return }
            await load(1, filter: currentFilter)
        }
        .onChange(of: contactSource) { _, _ in
            route = nil
            linkDestination = nil
            favoritePending.removeAll()
            cardError = nil
            listError = nil
            search = ""; company = ""; category = ""; favoritesOnly = false
            companies = []; categories = []
            total = nil; favoriteTotal = nil
        }
        .task(id: proximityQuery) { [proximityQuery] in
            guard let proximityQuery else { proximities = nil; return }
            while !Task.isCancelled {
                await loadProximities(proximityQuery)
                try? await Task.sleep(for: .seconds(30))
            }
        }
        .modifier(NativeDocumentDestinationPresenter(destination: $linkDestination, returnLabel: "Назад к контактам"))
        .fullScreenCover(item: $route) { target in
            if let grant, let id = target.contactID, target.expectedAccountID == contactSource.viewer {
                NativeSharedContact(contactID: id, grant: grant, expectedAccountID: target.expectedAccountID)
            } else if grant == nil, target.expectedAccountID == nil || target.expectedAccountID == graphOwnerID {
                NativeContactEditor(contactID: target.contactID, expectedAccountID: target.expectedAccountID,
                                    companies: companies.map(\.id), onFavorite: { id, favorite in
                    reflectFavorite(id: id, favorite: favorite)
                }) { saved in
                    reflectSave(saved, created: target.contactID == nil)
                    if target.contactID == nil { route = nil }
                } deleted: { id in
                    removeVisibleContact(id)
                    rebuildBeforeAppend = true
                    route = nil
                }
            }
        }
    }

    private func openContact(_ id: String?) {
        guard route == nil, let viewer = contactSource.viewer, id != nil || canAddContact else { return }
        route = .init(contactID: id, expectedAccountID: viewer)
    }

    private var viewSelector: some View {
        HStack(spacing: 4) {
            viewButton("Список", graph: false)
            viewButton("Граф", graph: true)
        }
        .padding(4)
        .background(RollappStyle.card, in: .rect(cornerRadius: 14))
        .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(RollappStyle.border).allowsHitTesting(false))
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Вид контактов")
    }

    private func viewButton(_ title: String, graph: Bool) -> some View {
        let selected = showingGraph == graph
        return Button { graphSelected = graph } label: {
            Text(title).font(RollappStyle.font(18))
                .padding(.horizontal, 12)
                .frame(minHeight: RollappStyle.control)
                .background(selected ? RollappStyle.secondary : .clear, in: .rect(cornerRadius: 10))
                .contentShape(.rect(cornerRadius: 10))
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(selected ? .isSelected : [])
    }

    @ViewBuilder private func contactList(_ currentFilter: Filter) -> some View {
        if let accountID = proximityAccountID, let status = friendLocation.status {
            proximityControls(accountID: accountID, status: status)
        }
        if !visibleContacts.isEmpty || currentFilter.search.nonempty != nil || currentFilter.company.nonempty != nil ||
            currentFilter.category.nonempty != nil || favoritesOnly {
            contactFilters
        }
        if let cardError {
            Text(cardError).font(RollappStyle.font(13)).foregroundStyle(.red)
        }
        if !visibleContacts.isEmpty {
            if let total {
                HStack(spacing: 8) {
                    Text("\(total) \(Self.contactNoun(total))").font(RollappStyle.font(13, weight: 670))
                    if total > visibleContacts.count {
                        Text("·  Показаны \(visibleContacts.count) из \(total)").font(RollappStyle.font(13))
                    }
                }
                .foregroundStyle(RollappStyle.muted)
            }
            let spacing: CGFloat = width <= 560 ? 10 : 12
            let columns = width <= 350 ? 1 : width <= 760 ? 2 : width <= 1080 ? 3 : 4
            LazyVGrid(columns: Array(repeating: .init(.flexible(minimum: 0), spacing: spacing, alignment: .topLeading),
                                     count: columns), spacing: spacing) {
                ForEach(visibleContacts) { contact in
                    NativeContactGridCard(contact: contact, compact: width <= 560, ownerAddress: grant?.owner.address,
                                      proximity: proximityLabel(for: contact.id), open: { openContact(contact.id) },
                                      linkAction: openLink, changeFavorite: favoriteAction(contact),
                                      favoritePending: favoritePending.contains(contact.id))
                }
            }
        }
        if let listError {
            Text(listError).font(RollappStyle.font(16)).foregroundStyle(RollappStyle.muted)
            Button("Попробовать снова") { Task { await load(failedPage ?? 1, filter: currentFilter) } }
                .buttonStyle(RollappPageActionStyle())
        } else if loading {
            ProgressView("Загружаем контакты…").frame(maxWidth: .infinity).padding(.vertical, 20)
        } else if visibleContacts.isEmpty {
            let filtered = !currentFilter.search.isEmpty || !company.isEmpty || !category.isEmpty
            RollappEmptyState(symbol: "person.crop.rectangle.stack",
                              title: favoritesOnly ? "В избранном пока нет контактов" : filtered ? "Контакты не найдены" : "Контактов пока нет",
                              message: favoritesOnly ? "Нажмите на звезду в карточке контакта, чтобы добавить его сюда."
                                : filtered ? "Попробуйте изменить запрос или сбросить фильтры."
                                : grant == nil ? "Добавьте первый контакт, чтобы он появился здесь." : "Владелец пока не добавил контакты.")
        } else if hasMore {
            Button("Загрузить ещё") { Task { await load(page + 1, filter: currentFilter) } }
                .buttonStyle(RollappPageActionStyle())
                .onAppear {
                    if visibleContacts.count >= 48 {
                        Task { await load(page + 1, filter: currentFilter) }
                    }
                }
        }
    }

    @ViewBuilder private var contactFilters: some View {
        if width > 1080 {
            ViewThatFits(in: .horizontal) {
                HStack(spacing: RollappStyle.gap) {
                    contactSearch.frame(minWidth: 280)
                    HStack(spacing: RollappStyle.gap) {
                        contactFacets
                        favoriteFilter
                        clearFilters
                    }
                    .fixedSize(horizontal: true, vertical: false)
                }
                stackedFilters
            }
        } else {
            stackedFilters
        }
    }

    private var stackedFilters: some View {
        VStack(alignment: .leading, spacing: RollappStyle.gap) {
            contactSearch
            if width <= 560 {
                HStack(spacing: RollappStyle.gap) { contactFacets }
                favoriteFilter
                clearFilters
            } else {
                RollappFlowLayout {
                    contactFacets
                    favoriteFilter
                    clearFilters
                }
            }
        }
    }

    private var contactSearch: some View {
        HStack(spacing: 10) {
            Image(systemName: "magnifyingglass").font(.system(size: 19))
                .foregroundStyle(RollappStyle.muted).accessibilityHidden(true)
            TextField("Имя, роль, компания или заметка", text: $search)
                .font(RollappStyle.font(15))
                .accessibilityLabel("Поиск по контактам")
            if !search.isEmpty {
                Button { search = "" } label: {
                    Image(systemName: "xmark").font(.system(size: 17)).frame(width: 36, height: 36)
                }
                .buttonStyle(.plain)
                .foregroundStyle(RollappStyle.muted)
                .accessibilityLabel("Очистить поиск")
            }
        }
        .padding(.horizontal, 16)
        .frame(minHeight: 50)
        .background(RollappStyle.foreground.opacity(0.05), in: .rect(cornerRadius: 17))
    }

    @ViewBuilder private var contactFacets: some View {
        facet("Компания", empty: "Все компании", choices: companies, selection: $company)
        facet("Категория", empty: "Все направления", choices: categories, selection: $category,
              caption: NativeContactStyle.category)
    }

    private var favoriteFilter: some View {
        let count = favoriteTotal.flatMap { $0 > 0 ? " · \($0)" : nil } ?? ""
        let accent = NativeContactStyle.color(0xf6c453)
        return Button { favoritesOnly.toggle() } label: {
            Text("Избранные" + count).font(RollappStyle.font(18))
                .padding(.horizontal, 16)
                .frame(maxWidth: width <= 560 ? .infinity : nil, minHeight: 50)
                .foregroundStyle(favoritesOnly ? accent : RollappStyle.muted)
                .background(favoritesOnly ? accent.opacity(0.12) : RollappStyle.card, in: .rect(cornerRadius: 15))
                .overlay(RoundedRectangle(cornerRadius: 15)
                    .strokeBorder(favoritesOnly ? accent.opacity(0.55) : RollappStyle.border))
                .contentShape(.rect(cornerRadius: 15))
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("native-contact-favorites-filter")
        .accessibilityAddTraits(favoritesOnly ? .isSelected : [])
    }

    @ViewBuilder private var clearFilters: some View {
        if !search.isEmpty || !company.isEmpty || !category.isEmpty || favoritesOnly {
            Button("Сбросить") { search = ""; company = ""; category = ""; favoritesOnly = false }
                .buttonStyle(RollappPageActionStyle(stretches: width <= 560))
        }
    }

    private func facet(_ label: String, empty: String, choices: [ContactFacet], selection: Binding<String>,
                       caption: @escaping (String) -> String = { $0 }) -> some View {
        Menu {
            Picker(label, selection: selection) {
                Text(empty).tag("")
                if !selection.wrappedValue.isEmpty && !choices.contains(where: { $0.id == selection.wrappedValue }) {
                    Text(caption(selection.wrappedValue)).tag(selection.wrappedValue)
                }
                ForEach(choices) { choice in
                    let count = choice.count.map { " · \($0)" } ?? ""
                    Text(caption(choice.id) + count).tag(choice.id)
                }
            }
        } label: {
            HStack(spacing: 6) {
                Text(selection.wrappedValue.isEmpty ? empty : caption(selection.wrappedValue))
                    .lineLimit(1).frame(maxWidth: width <= 560 ? .infinity : nil, alignment: .leading)
                Image(systemName: "chevron.down")
            }
            .font(RollappStyle.font(13))
            .padding(.horizontal, 14)
            .frame(minHeight: 50)
            .background(RollappStyle.card, in: .rect(cornerRadius: 15))
            .overlay(RoundedRectangle(cornerRadius: 15).strokeBorder(RollappStyle.border).allowsHitTesting(false))
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
        .accessibilityValue(selection.wrappedValue.isEmpty ? empty : caption(selection.wrappedValue))
    }

    private static func contactNoun(_ count: Int) -> String {
        if (11...14).contains(count % 100) { return "контактов" }
        if count % 10 == 1 { return "контакт" }
        return (2...4).contains(count % 10) ? "контакта" : "контактов"
    }

    private func favoriteAction(_ contact: NativeContact) -> (() -> Void)? {
        guard let owner = graphOwnerID else { return nil }
        return { Task { await changeFavorite(contact, accountID: owner) } }
    }

    private func openLink(_ url: URL) {
        if let destination = NativeDocumentDestination(url.absoluteString) { linkDestination = destination }
        else { copyContactLink(url) }
    }

    private func changeFavorite(_ contact: NativeContact, accountID: String) async {
        guard graphOwnerID == accountID, !loading, !favoritePending.contains(contact.id),
              let row = visibleContacts.first(where: { $0.id == contact.id }) else { return }
        favoritePending.insert(contact.id)
        cardError = nil
        defer { if graphOwnerID == accountID { favoritePending.remove(contact.id) } }
        do {
            let favorite = try await NativeContactRoute.favorite(!row.favorite, id: row.id, accountID: accountID, store: store)
            guard graphOwnerID == accountID else { return }
            reflectFavorite(id: row.id, favorite: favorite)
        } catch is CancellationError {} catch {
            if graphOwnerID == accountID { cardError = error.localizedDescription }
        }
    }

    private func reflectFavorite(id: String, favorite: Bool) {
        guard let index = visibleContacts.firstIndex(where: { $0.id == id }), contacts[index].favorite != favorite else { return }
        contacts[index].favorite = favorite
        if let favoriteTotal { self.favoriteTotal = max(0, favoriteTotal + (favorite ? 1 : -1)) }
        if favoritesOnly, !favorite {
            removeVisibleContact(id)
            rebuildBeforeAppend = true
            if contacts.isEmpty && hasMore { revision += 1 }
        }
    }

    private func removeVisibleContact(_ id: String) {
        guard let index = visibleContacts.firstIndex(where: { $0.id == id }) else { return }
        contacts.remove(at: index)
        if let total { self.total = max(0, total - 1) }
    }

    private func reflectSave(_ saved: NativeContact, created: Bool) {
        rebuildBeforeAppend = true
        let needle = search.trimmed.precomposedStringWithCompatibilityMapping.lowercased(with: Locale(identifier: "ru"))
        let searchable = [saved.name, saved.company, saved.role, saved.category, saved.status, saved.notes]
            .joined(separator: " ").precomposedStringWithCompatibilityMapping.lowercased(with: Locale(identifier: "ru"))
        let matches = (needle.isEmpty || searchable.contains(needle)) && (company.isEmpty || company == saved.company) &&
            (category.isEmpty || category == saved.category) && (!favoritesOnly || saved.favorite)
        if matches, let index = visibleContacts.firstIndex(where: { $0.id == saved.id }) {
            contacts[index] = saved
        } else if !matches {
            removeVisibleContact(saved.id)
        } else if created, loadedSource == contactSource, !hasMore {
            contacts.append(saved)
            if let total { self.total = total + 1 }
        }
        if created || (!matches && contacts.isEmpty) { revision += 1 }
    }

    private func proximityControls(accountID: String, status: NativeFriendMapStatus) -> some View {
        let preferences = status.preferences
        return VStack(alignment: .leading, spacing: 8) {
            Toggle(isOn: Binding(get: { preferences.shareLocation }, set: { share in
                proximityError = nil
                Task {
                    do {
                        try await friendLocation.save(.init(shareLocation: share, nearbyNotifications: share && preferences.nearbyNotifications),
                                                      fallback: status, accountID: accountID)
                    } catch is CancellationError { }
                    catch { proximityError = error.localizedDescription }
                }
            })) {
                Label("Определять мою геопозицию", systemImage: "location.circle")
                    .font(RollappStyle.font(18, weight: 600))
            }
            .frame(minHeight: RollappStyle.control)
            .disabled(friendLocation.saving || store.isSaving || store.isRefreshing)
            Text("В контактах видна только округлённая близость. Свежие координаты доступны только взаимным друзьям и исчезают через \(status.locationTtlMinutes) минут.")
                .font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
            Text("Расстояние появится у контакта со ссылкой на его профиль Rollapp, когда оба включат геопозицию.")
                .font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
            if preferences.shareLocation, friendLocation.authorization == .notDetermined {
                Button("Разрешить геопозицию", action: friendLocation.requestPermission)
                    .buttonStyle(RollappPageActionStyle())
            }
            if let message = proximityError ?? (preferences.shareLocation ? friendLocation.permissionError ?? friendLocation.failure : nil) {
                Text(message).font(RollappStyle.font(13)).foregroundStyle(.red)
            }
        }
        .padding(16)
        .background(RollappStyle.card, in: RoundedRectangle(cornerRadius: 16))
        .overlay(RoundedRectangle(cornerRadius: 16).strokeBorder(RollappStyle.border).allowsHitTesting(false))
    }

    private func proximityLabel(for id: String) -> String? {
        guard proximityQuery != nil, let proximities, proximities.preferences.shareLocation else { return nil }
        guard proximities.selfLocationAvailable else { return "Определяем вашу геопозицию…" }
        guard let distance = proximities.contactProximities[id] else { return "Сейчас недоступно" }
        return "\(distance.label) · \(distance.approximateDistance)"
    }

    private func loadProximities(_ query: ProximityQuery) async {
        let generation = friendLocation.preferenceRevision
        // The API scopes each batch to contacts owned by the current account.
        let batches = query.ids.isEmpty ? [[]] : stride(from: 0, to: query.ids.count, by: 200).map {
            Array(query.ids[$0..<min($0 + 200, query.ids.count)])
        }
        do {
            var merged: ContactProximities?
            for batch in batches {
                let data = try await store.nativeContactProximities(batch, accountID: query.accountID)
                try Task.checkCancellation()
                let result = try JSONDecoder().decode(ContactProximities.self, from: data)
                if !result.preferences.shareLocation {
                    if let status = friendLocation.status {
                        friendLocation.accept(.init(preferences: result.preferences, notificationsConfigured: status.notificationsConfigured,
                                                    locationTtlMinutes: result.locationTtlMinutes),
                                              accountID: query.accountID, revision: generation)
                    }
                    merged = nil
                    break
                }
                if merged == nil { merged = result }
                else { merged?.contactProximities.merge(result.contactProximities) { _, updated in updated } }
            }
            if !Task.isCancelled, proximityQuery == query, generation == friendLocation.preferenceRevision { proximities = merged }
        } catch {
            if !Task.isCancelled, proximityQuery == query { proximities = nil }
        }
    }

    private func load(_ target: Int, filter currentFilter: Filter) async {
        guard currentFilter == filter, let viewer = currentFilter.source.viewer, target == 1 || !loading else { return }
        let id = UUID()
        requestID = id
        loading = true
        listError = nil
        failedPage = nil
        defer { if requestID == id { loading = false } }
        do {
            let first = target > 1 && !rebuildBeforeAppend ? target : 1
            var next = first == 1 ? [] : visibleContacts
            var ids = Set(next.map(\.id))
            for requestedPage in first...target {
                let endpoint = try currentFilter.path(page: requestedPage)
                let data = try await store.nativeData(path: currentFilter.source.grant?.scopedPath(endpoint) ?? endpoint,
                                                      expectedAccountID: viewer)
                try Task.checkCancellation()
                guard requestID == id, currentFilter == filter else { return }
                guard let root = try JSONSerialization.jsonObject(with: data) as? [String: Any],
                      let rows = root["contacts"] as? [[String: Any]] else { throw RollappAPIError.invalidResponse }
                next += rows.compactMap(Self.parseSummary).filter { ids.insert($0.id).inserted }
                if requestedPage == target || root["hasMore"] as? Bool != true {
                    contacts = next
                    loadedSource = currentFilter.source
                    page = requestedPage
                    hasMore = root["hasMore"] as? Bool == true
                    total = root["total"] as? Int
                    favoriteTotal = root["favoriteTotal"] as? Int
                    rebuildBeforeAppend = false
                    if let facets = root["facets"] as? [String: [[String: Any]]] {
                        companies = (facets["companies"] ?? []).compactMap { ContactFacet($0, field: "company") }
                        categories = (facets["categories"] ?? []).compactMap { ContactFacet($0, field: "category") }
                    }
                    break
                }
            }
        } catch is CancellationError {
            return
        } catch {
            if requestID == id, currentFilter == filter {
                if grant != nil, target == 1 {
                    contacts = []
                    hasMore = false
                    companies = []
                    categories = []
                    total = nil
                    favoriteTotal = nil
                }
                listError = error.localizedDescription
                failedPage = target
            }
        }
    }

    private static func parseSummary(_ row: [String: Any]) -> NativeContact? {
        guard let id = row["id"] as? String, let name = row["name"] as? String else { return nil }
        return .init(id: id, name: name, company: string(row["company"]), role: string(row["role"]),
                     category: string(row["category"]), status: string(row["status"]),
                     avatarURL: string(row["avatarUrl"]), avatarSourceURL: "", links: links(row["links"]), notes: "",
                     hasNotes: row["hasNotes"] as? Bool == true, favorite: row["favorite"] as? Bool == true, meetings: [])
    }

    fileprivate static func parseDetail(_ data: Data) throws -> NativeContact {
        guard let root = try JSONSerialization.jsonObject(with: data) as? [String: Any],
              let row = root["contact"] as? [String: Any], let id = row["id"] as? String,
              let name = row["name"] as? String else { throw RollappAPIError.invalidResponse }
        let meetings = (row["meetingNotes"] as? [[String: Any]] ?? []).compactMap { note -> NativeMeetingNote? in
            guard let id = note["id"] as? String else { return nil }
            return .init(id: id, title: string(note["title"]), description: string(note["description"]),
                         dueOn: string(note["dueOn"]), startTime: string(note["startTime"]))
        }
        return .init(id: id, name: name, company: string(row["company"]), role: string(row["role"]),
                     category: string(row["category"]), status: string(row["status"]),
                     avatarURL: string(row["avatarUrl"]), avatarSourceURL: string(row["avatarSourceUrl"]),
                     links: links(row["links"]), notes: string(row["notes"]),
                     hasNotes: !string(row["notes"]).isEmpty, favorite: row["favorite"] as? Bool == true, meetings: meetings)
    }

    fileprivate static func parseContactResponse(_ data: Data) throws -> NativeContact { try parseDetail(data) }

    fileprivate static func string(_ value: Any?) -> String {
        if let value = value as? String { return value }
        if let value = value as? NSNumber { return value.stringValue }
        return ""
    }

    fileprivate static func links(_ value: Any?) -> [NativeContactLink] {
        (value as? [[String: Any]] ?? []).map {
            let url = string($0["url"])
            return .init(label: string($0["label"]), url: url, originalURL: url.trimmed)
        }
    }
}

private struct NativeSharedContact: View {
    @EnvironmentObject private var store: RollappStore
    @Environment(\.dismiss) private var dismiss
    let contactID: String
    let grant: NativeBusinessGrant
    let expectedAccountID: String?
    @State private var result: Result<NativeContact, Error>?
    @State private var revision = 0
    @State private var destination: NativeDocumentDestination?

    var body: some View {
        NativeCollectionFormSurface(title: "Контакт", subtitle: nil, busy: false,
            closeLabel: "Закрыть карточку контакта", close: { dismiss() }, identifierPrefix: "native-contact",
            showsHeading: false, showsWideFooter: false) {
            switch result {
            case let .success(contact): content(contact)
            case let .failure(error):
                SocialLoadError(title: "Не удалось открыть контакт", error: error) { revision += 1 }
            case nil:
                ProgressView("Загружаем контакт…").frame(maxWidth: .infinity)
            }
        } actions: { _ in
            Spacer(minLength: 0)
        }
        .task(id: revision) { await load() }
        .modifier(NativeDocumentDestinationPresenter(destination: $destination, returnLabel: "Назад к контакту"))
    }

    private func content(_ contact: NativeContact) -> some View {
        VStack(alignment: .leading, spacing: 24) {
            VStack(spacing: 8) {
                NativeContactAvatar(contact: contact, size: 88, ownerAddress: grant.owner.address)
                    .accessibilityHidden(true)
                Text(contact.name).font(RollappStyle.font(24, weight: 600))
                    .accessibilityAddTraits(.isHeader)
                    .accessibilityIdentifier("native-contact-form-title")
                Text(contact.company.nonempty ?? "Контакт").font(RollappStyle.font(18))
                    .foregroundStyle(RollappStyle.muted)
            }
            .multilineTextAlignment(.center)
            .frame(maxWidth: .infinity)
            value("Должность или роль", contact.role)
            value("Статус", contact.status)
            if !contact.links.isEmpty {
                VStack(alignment: .leading, spacing: 12) {
                    Label("Ссылки", systemImage: "link").font(RollappStyle.font(18, weight: 600))
                        .accessibilityAddTraits(.isHeader)
                    RollappFlowLayout {
                        ForEach(contact.links) { link in
                            if let url = RollappURL.link(link.url, allowHTTP: true) {
                                NativeContactSocialButton(url: url, label: link.label, contactName: contact.name,
                                                          compact: false, action: followLink)
                            }
                        }
                    }
                }
            }
            NativeContactNotes(source: contact.notes, accent: NativeContactStyle.accent(contact.company), followLink: followLink)
            NativeContactMeetingNotes(meetings: contact.meetings)
        }
    }

    private func followLink(_ address: URL) {
        if let link = NativeDocumentDestination(address.absoluteString) { destination = link }
        else { copyContactLink(address) }
    }

    @ViewBuilder private func value(_ label: String, _ value: String) -> some View {
        if !value.isEmpty {
            VStack(alignment: .leading, spacing: 4) {
                Text(label).font(RollappStyle.font(16, weight: 600))
                Text(value).font(RollappStyle.font(18)).textSelection(.enabled)
            }
        }
    }

    private func load() async {
        result = nil
        do {
            let endpoint = try grant.scopedPath(NativeContactRoute.path(contactID))
            let data = try await store.nativeData(path: endpoint, expectedAccountID: expectedAccountID)
            try Task.checkCancellation()
            let contact = try NativeContactsScreen.parseDetail(data)
            guard contact.id == contactID else { throw RollappAPIError.invalidResponse }
            result = .success(contact)
        } catch where !Task.isCancelled && !(error is CancellationError) {
            result = .failure(error)
        } catch {}
    }
}

private struct NativeContactEditor: View {
    @Environment(\.dismiss) private var dismiss
    @EnvironmentObject private var store: RollappStore
    let contactID: String?
    let expectedAccountID: String?
    let companies: [String]
    let onFavorite: (String, Bool) -> Void
    let saved: (NativeContact) -> Void
    let deleted: (String) -> Void

    @State private var contact: NativeContact?
    @State private var name = ""
    @State private var company = ""
    @State private var role = ""
    @State private var category = ""
    @State private var status = ""
    @State private var avatarURL = ""
    @State private var avatarSourceURL = ""
    @State private var links: [NativeContactLink] = []
    @State private var notes = ""
    @State private var favorite = false
    @State private var selectedPhoto: PhotosPickerItem?
    @State private var uploading = false
    @State private var pendingAvatar: NativeContactPendingAvatar?
    @State private var avatarLookup: UUID?
    @State private var avatarError: String?
    @State private var socialAvatarError: String?
    @State private var formVisible = false
    @State private var loading = true
    @State private var error: String?
    @State private var confirmDelete = false
    @State private var saving = false
    @State private var deleting = false
    @State private var updatingFavorite = false
    @State private var companyTyped = false
    @FocusState private var companyFocused: Bool

    var body: some View {
        let avatarLinks = avatarCandidates
        NativeCollectionFormSurface(title: contactID == nil ? "Новый контакт" : "Контакт", subtitle: nil,
            busy: busy, closeLabel: contactID == nil ? "Закрыть добавление контакта" : "Закрыть карточку контакта",
            close: { dismiss() }, identifierPrefix: "native-contact", showsHeading: false) {
            if loading {
                ProgressView("Загружаем контакт…").frame(maxWidth: .infinity)
            } else if contactID != nil && contact == nil {
                SocialLoadError(title: "Не удалось открыть контакт",
                    error: RollappAPIError.response(0, error)) { Task { await load() } }
            } else {
                editorFields
            }
        } actions: { _ in
            if contactID != nil, let contact {
                NativeContactFavorite(name: contact.name, favorite: favorite, pending: updatingFavorite,
                                      size: RollappStyle.control) { Task { await toggleFavorite() } }
                    .accessibilityIdentifier("native-contact-form-favorite")
                    .disabled(busy)
            }
            Button { Task { await save() } } label: {
                Text(saving ? "Сохраняем" : contactID == nil ? "Добавить контакт" : "Сохранить")
                    .lineLimit(1).minimumScaleFactor(0.8)
            }
            .buttonStyle(RollappPageActionStyle(filled: true, stretches: true))
            .disabled(!valid || loading || busy || avatarLookup != nil || (contactID != nil && contact == nil))
            .accessibilityIdentifier("native-contact-form-save")
            if contactID != nil {
                Button(role: .destructive) { confirmDelete = true } label: {
                    RollappControl(symbol: "trash", destructive: true)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Удалить контакт")
                .accessibilityIdentifier("native-contact-form-delete")
                .disabled(busy || contact == nil)
            }
        }
        .onAppear { formVisible = true }
        .task { await load() }
        .task(id: avatarLinks) { await resolveAvatar(avatarLinks) }
        .onChange(of: selectedPhoto) { _, item in if let item { Task { await upload(item) } } }
        .onDisappear {
            formVisible = false
            avatarLookup = nil
            discardPendingAvatar()
        }
        .confirmationDialog("Удалить контакт?", isPresented: $confirmDelete, titleVisibility: .visible) {
            Button("Удалить", role: .destructive) { Task { await remove() } }
            Button("Отмена", role: .cancel) {}
        }
    }

    private var busy: Bool { uploading || saving || deleting || store.isSaving || updatingFavorite }

    private var editorFields: some View {
        VStack(alignment: .leading, spacing: 24) {
            VStack(spacing: 8) {
                PhotosPicker(selection: $selectedPhoto, matching: .images) {
                    contactAvatarPreview
                }
                .buttonStyle(.plain)
                .disabled(busy)
                .accessibilityLabel(previewAddress == nil ? "Добавить фото контакта" : "Сменить фото контакта")
                .accessibilityIdentifier("native-contact-photo")
                if let message = avatarMessage {
                    Text(message).font(RollappStyle.font(13))
                        .foregroundStyle(avatarError == nil && socialAvatarError == nil ? RollappStyle.muted : Color.red)
                        .multilineTextAlignment(.center)
                        .accessibilityIdentifier("native-contact-photo-status")
                }
                Text(contact?.name ?? name.nonempty ?? "Новый контакт")
                    .font(RollappStyle.font(24, weight: 600))
                    .multilineTextAlignment(.center)
                    .accessibilityAddTraits(.isHeader)
                    .accessibilityIdentifier("native-contact-form-title")
            }
            .frame(maxWidth: .infinity)

            contactsField("Имя", text: $name, prompt: "Обязательное поле", identifier: "native-contact-name")
            companyField
            categoryField
            contactsField("Должность или роль", text: $role, prompt: "Не указана")
            contactsField("Статус", text: $status, prompt: "Например, в работе")
            linkFields
            VStack(alignment: .leading, spacing: RollappStyle.gap) {
                Text("Заметки").font(RollappStyle.font(16, weight: 600))
                TextField("Добавьте контекст, договорённости или историю общения", text: $notes, axis: .vertical)
                    .font(RollappStyle.font(18)).lineLimit(8...)
                    .padding(12)
                    .background(RollappStyle.card, in: .rect(cornerRadius: 15))
                    .overlay(RoundedRectangle(cornerRadius: 15).strokeBorder(RollappStyle.border).allowsHitTesting(false))
                    .accessibilityLabel("Заметки")
                    .accessibilityIdentifier("native-contact-notes")
            }
            if let contact { NativeContactMeetingNotes(meetings: contact.meetings) }
            if let error {
                Text(error).foregroundStyle(.red).font(RollappStyle.font(13))
                    .accessibilityIdentifier("native-contact-form-error")
            }
        }
        .disabled(busy)
    }

    private var companyField: some View {
        VStack(alignment: .leading, spacing: RollappStyle.gap) {
            contactsField("Компания", text: Binding(get: { company }, set: { value in
                company = value
                companyTyped = true
            }), prompt: "Не указана", identifier: "native-contact-company", focus: $companyFocused)
            .onChange(of: companyFocused) { _, focused in if !focused { companyTyped = false } }

            if companyFocused, companyTyped, !busy, !suggestions.isEmpty {
                VStack(alignment: .leading, spacing: 0) {
                    ForEach(suggestions, id: \.self) { item in
                        Button {
                            company = item
                            companyTyped = false
                            companyFocused = false
                        } label: {
                            Text(item).font(RollappStyle.font(18)).lineLimit(2)
                                .frame(maxWidth: .infinity, minHeight: RollappStyle.control, alignment: .leading)
                                .padding(.horizontal, 12).contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                    }
                }
                .background(RollappStyle.secondary, in: .rect(cornerRadius: 14))
                .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(RollappStyle.border).allowsHitTesting(false))
                .accessibilityElement(children: .contain)
                .accessibilityLabel("Названия компаний")
            }
        }
    }

    private var suggestions: [String] {
        let query = Self.normalizedCompany(company)
        guard !query.isEmpty else { return [] }
        var seen: Set<String> = ["не отсортированные", "неотсортированные"]
        var prefix: [String] = []
        var containing: [String] = []
        for value in companies {
            let name = value.trimmed
            let key = Self.normalizedCompany(name)
            guard key.contains(query), seen.insert(key).inserted, name != company.trimmed else { continue }
            if key.hasPrefix(query) { prefix.append(name) } else { containing.append(name) }
        }
        return Array((prefix + containing).prefix(8))
    }

    private static func normalizedCompany(_ value: String) -> String {
        value.trimmed.precomposedStringWithCompatibilityMapping.split(whereSeparator: \.isWhitespace)
            .joined(separator: " ").lowercased(with: Locale(identifier: "ru")).replacingOccurrences(of: "ё", with: "е")
    }

    private var categoryField: some View {
        VStack(alignment: .leading, spacing: RollappStyle.gap) {
            Text("Направление").font(RollappStyle.font(16, weight: 600))
            Menu {
                Picker("Направление", selection: $category) {
                    Text("Без направления").tag("")
                    if !category.isEmpty && !NativeContactStyle.categories.contains(where: { $0.id == category }) {
                        Text(category).tag(category)
                    }
                    ForEach(NativeContactStyle.categories, id: \.id) { entry in Text(entry.name).tag(entry.id) }
                }
            } label: {
                HStack {
                    Text(category.isEmpty ? "Без направления" : NativeContactStyle.category(category))
                    Spacer()
                    Image(systemName: "chevron.down").accessibilityHidden(true)
                }
                .font(RollappStyle.font(18))
                .padding(.horizontal, 14)
                .frame(minHeight: RollappStyle.control)
                .background(RollappStyle.card, in: .rect(cornerRadius: 14))
                .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(RollappStyle.border).allowsHitTesting(false))
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Направление")
            .accessibilityValue(category.isEmpty ? "Без направления" : NativeContactStyle.category(category))
        }
    }

    private var linkFields: some View {
        VStack(alignment: .leading, spacing: RollappStyle.gap) {
            Label("Ссылки", systemImage: "link").font(RollappStyle.font(18, weight: 600))
            if links.isEmpty { Text("Ссылок пока нет.").font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted) }
            ForEach($links) { $link in
                if let index = links.firstIndex(where: { $0.id == link.id }) {
                    HStack(spacing: RollappStyle.gap) {
                        TextField("https://…", text: $link.url)
                            .font(RollappStyle.font(18))
                            .textContentType(.URL).keyboardType(.URL)
                            .textInputAutocapitalization(.never).autocorrectionDisabled()
                            .padding(.horizontal, 14).frame(minHeight: RollappStyle.control)
                            .background(RollappStyle.card, in: .rect(cornerRadius: 12))
                            .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(RollappStyle.border).allowsHitTesting(false))
                            .accessibilityLabel("Адрес ссылки \(index + 1)")
                        Button(role: .destructive) { links.removeAll { $0.id == link.id } } label: {
                            RollappControl(symbol: "trash", destructive: true)
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel("Удалить ссылку \(index + 1)")
                    }
                }
            }
            if links.count < 12 {
                Button("Добавить ссылку") { links.append(.init(label: "", url: "")) }
                    .buttonStyle(RollappPageActionStyle())
            }
        }
    }

    private var contactAvatarPreview: some View {
        ZStack {
            Circle().fill(NativeContactStyle.accent(company).opacity(0.7))
            if let url = RollappURL.link(previewAddress) {
                NativeRemoteImage(url: url, privateImage: avatarProvider) { initials }
            } else { initials }
        }
        .frame(width: 88, height: 88).clipShape(Circle()).overlay(Circle().strokeBorder(RollappStyle.border))
    }

    private var previewAddress: String? { pendingAvatar?.address ?? avatarURL.nonempty ?? avatarSourceURL.nonempty }

    private var avatarProvider: ((URL) async throws -> Data)? {
        guard pendingAvatar == nil else { return nil }
        return { url in try await store.contactAvatar(url: url) }
    }

    private var avatarMessage: String? {
        if uploading { return "Загружаем фото…" }
        if avatarLookup != nil { return "Получаем фото из соцсети…" }
        return avatarError ?? socialAvatarError ?? pendingAvatar?.message
    }

    private var avatarCandidates: [NativeContactAvatarLink] {
        guard formVisible, !loading, !uploading, !saving, !deleting, previewAddress == nil else { return [] }
        return links.compactMap(NativeContactAvatarLink.init)
    }

    private var initials: some View {
        Text(name.split(separator: " ").prefix(2).compactMap(\.first).map(String.init).joined().uppercased())
            .font(RollappStyle.font(30, weight: 700))
    }

    private var valid: Bool {
        !name.trimmed.isEmpty && name.trimmed.utf16.count <= 120 && company.trimmed.utf16.count <= 160 &&
            role.trimmed.utf16.count <= 240 && category.trimmed.utf16.count <= 80 &&
            status.trimmed.utf16.count <= 80 && notes.trimmed.utf16.count <= 50_000 && links.count <= 12
            && links.allSatisfy { link in
                RollappURL.link(link.url.trimmed, allowHTTP: true) != nil && link.url.trimmed.utf16.count <= 2_000
            }
    }

    private func load() async {
        guard let contactID else { loading = false; return }
        loading = true
        error = nil
        defer { loading = false }
        do {
            let path = try NativeContactRoute.path(contactID)
            let loaded = try NativeContactsScreen.parseDetail(try await store.nativeData(path: path, expectedAccountID: expectedAccountID))
            guard loaded.id == contactID else { throw RollappAPIError.invalidResponse }
            adopt(loaded)
        } catch is CancellationError {
        } catch { self.error = error.localizedDescription }
    }

    private func adopt(_ loaded: NativeContact) {
        contact = loaded; name = loaded.name; company = loaded.company; role = loaded.role
        category = loaded.category; status = loaded.status; avatarURL = loaded.avatarURL
        avatarSourceURL = loaded.avatarSourceURL; links = loaded.links; notes = loaded.notes; favorite = loaded.favorite
    }

    private func payload() -> [String: Any] {
        ["name": name.trimmed, "company": company.trimmed, "role": role.trimmed,
         "category": category.trimmed, "status": status.trimmed,
         "avatarUrl": pendingAvatar?.address ?? avatarSourceURL.trimmed,
         "links": links.map { link in
             let address = link.url.trimmed
             let original = address == link.originalURL ? link.label.nonempty : nil
             let generated = RollappURL.link(address, allowHTTP: true).map { NativeContactLinkPresentation(url: $0).label }
             return ["label": original ?? generated ?? "Сайт", "url": address]
         }, "notes": notes.trimmed]
    }

    private func save() async {
        guard !busy, !loading, avatarLookup == nil, valid, contactID == nil || contact != nil else { return }
        saving = true
        error = nil
        defer { saving = false }
        do {
            let path = try contactID.map(NativeContactRoute.path) ?? "/api/contacts"
            let data = try await store.nativeJSON(path: path, method: contactID == nil ? "POST" : "PATCH",
                                                  object: payload(), expectedAccountID: expectedAccountID)
            let result = try NativeContactsScreen.parseContactResponse(data)
            guard contactID == nil || result.id == contactID else { throw RollappAPIError.invalidResponse }
            if let upload = pendingAvatar, upload.address == result.avatarSourceURL {
                pendingAvatar = nil
            } else {
                discardPendingAvatar()
            }
            let previousAvatar = avatarSourceURL
            adopt(result)
            saved(result)
            if previousAvatar != result.avatarSourceURL,
               let id = NativeContactPendingAvatar.mediaID(previousAvatar) {
                _ = try? await store.nativeJSON(path: "/api/uploads/images/\(id)", method: "DELETE",
                                                object: nil, expectedAccountID: expectedAccountID)
            }
        } catch is CancellationError {
        } catch { self.error = error.localizedDescription }
    }

    private func toggleFavorite() async {
        guard !busy, let contactID, contact != nil else { return }
        updatingFavorite = true
        error = nil
        defer { updatingFavorite = false }
        do {
            favorite = try await NativeContactRoute.favorite(!favorite, id: contactID,
                                                             accountID: expectedAccountID, store: store)
            contact?.favorite = favorite
            onFavorite(contactID, favorite)
        } catch is CancellationError {
        } catch { self.error = error.localizedDescription }
    }

    private func remove() async {
        guard !busy, let contactID, contact != nil else { return }
        deleting = true
        error = nil
        defer { deleting = false }
        do {
            let path = try NativeContactRoute.path(contactID)
            _ = try await store.nativeJSON(path: path, method: "DELETE", object: nil, expectedAccountID: expectedAccountID)
            deleted(contactID)
        } catch is CancellationError {
        } catch { self.error = error.localizedDescription }
    }

    private func upload(_ item: PhotosPickerItem) async {
        guard !busy, formVisible, let expectedAccountID else { selectedPhoto = nil; return }
        uploading = true
        avatarLookup = nil
        avatarError = nil
        defer { uploading = false; selectedPhoto = nil }
        do {
            guard let data = try await item.loadTransferable(type: Data.self), let source = UIImage(data: data),
                  let image = Self.contactJPEG(source) else {
                throw RollappAPIError.response(400, "Не удалось прочитать выбранное изображение.")
            }
            let upload = try await store.stageContactAvatar(.photo(image), accountID: expectedAccountID)
            guard formVisible else { await upload.discard(); return }
            discardPendingAvatar()
            pendingAvatar = upload
        } catch is CancellationError {
        } catch { avatarError = error.localizedDescription }
    }

    private func resolveAvatar(_ candidates: [NativeContactAvatarLink]) async {
        guard !Task.isCancelled else { return }
        avatarLookup = nil
        socialAvatarError = nil
        guard !candidates.isEmpty, let expectedAccountID else { return }
        avatarError = nil
        do { try await Task.sleep(for: .milliseconds(650)) } catch { return }
        guard avatarCandidates == candidates, !busy else { return }
        let lookup = UUID()
        avatarLookup = lookup
        defer { if avatarLookup == lookup { avatarLookup = nil } }
        // Receive the upload ID even after the editor cancels this lookup.
        let request = Task { try await store.stageContactAvatar(.social(candidates), accountID: expectedAccountID) }
        do {
            let upload = try await request.value
            guard !Task.isCancelled, avatarLookup == lookup, avatarCandidates == candidates else {
                await upload.discard()
                return
            }
            pendingAvatar = upload
        } catch is CancellationError {
        } catch {
            if !Task.isCancelled, avatarLookup == lookup { socialAvatarError = error.localizedDescription }
        }
    }

    private func discardPendingAvatar() {
        guard let upload = pendingAvatar else { return }
        pendingAvatar = nil
        Task { await upload.discard() }
    }

    private static func contactJPEG(_ source: UIImage) -> Data? {
        let maximum: CGFloat = 2048
        let scale = min(1, maximum / max(source.size.width, source.size.height))
        let size = CGSize(width: max(1, source.size.width * scale), height: max(1, source.size.height * scale))
        let normalized = UIGraphicsImageRenderer(size: size).image { _ in source.draw(in: CGRect(origin: .zero, size: size)) }
        for quality in [0.9, 0.75, 0.6] {
            if let data = normalized.jpegData(compressionQuality: quality), data.count <= 8 * 1024 * 1024 { return data }
        }
        return nil
    }
}

private struct NativeContactMeetingNotes: View {
    let meetings: [NativeMeetingNote]

    var body: some View {
        if !meetings.isEmpty {
            VStack(alignment: .leading, spacing: 16) {
                Text("Из встреч To Do").font(RollappStyle.font(24, weight: 600)).accessibilityAddTraits(.isHeader)
                ForEach(meetings) { meeting in
                    VStack(alignment: .leading, spacing: 8) {
                        Text(meeting.title).font(RollappStyle.font(20, weight: 600)).accessibilityAddTraits(.isHeader)
                        if !meeting.dueOn.isEmpty {
                            let date = meeting.dueOn.split(separator: "-").reversed().joined(separator: ".")
                            let label = [date, meeting.startTime].filter { !$0.isEmpty }.joined(separator: " · ")
                            Text(label).font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
                        }
                        Text(meeting.description).font(RollappStyle.font(18)).textSelection(.enabled)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
            }
        }
    }
}

struct NativeContactAvatar: View {
    @EnvironmentObject private var store: RollappStore
    let contact: NativeContact
    let size: CGFloat
    var ownerAddress: String? = nil

    var body: some View {
        ZStack {
            Circle().fill(NativeContactStyle.accent(contact.company).opacity(0.7))
            NativeRemoteImage(url: RollappURL.link(contact.avatarURL), privateImage: { url in
                try await store.contactAvatar(url: url, owner: ownerAddress)
            }) {
                Text(contact.name.split(separator: " ").prefix(2).compactMap(\.first).map(String.init).joined().uppercased())
                    .font(RollappStyle.font(size < 70 ? 18 : 22, weight: 700))
            }
        }
        .frame(width: size, height: size)
        .clipShape(Circle())
        .overlay(Circle().strokeBorder(RollappStyle.border).allowsHitTesting(false))
    }
}

private func contactsField(_ label: String, text: Binding<String>, prompt: String = "",
                           identifier: String? = nil, focus: FocusState<Bool>.Binding? = nil) -> some View {
    let field = TextField(prompt, text: text).font(RollappStyle.font(18))
        .padding(.horizontal, 14).frame(minHeight: RollappStyle.control)
        .background(RollappStyle.card, in: RoundedRectangle(cornerRadius: 14))
        .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(RollappStyle.border).allowsHitTesting(false))
        .accessibilityLabel(label)
        .accessibilityIdentifier(identifier ?? "")
    return VStack(alignment: .leading, spacing: RollappStyle.gap) {
        Text(label).font(RollappStyle.font(16, weight: 600))
        if let focus { field.focused(focus) } else { field }
    }
}
