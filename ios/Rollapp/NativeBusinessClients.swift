import SwiftUI

struct NativeBusinessGrant: Decodable, Hashable, Identifiable {
    let owner: RollappAccount
    let sphere: String
    let section: String

    var id: [String] { [owner.id, sphere, section] }

    static func == (lhs: Self, rhs: Self) -> Bool { lhs.id == rhs.id }
    func hash(into hasher: inout Hasher) { hasher.combine(id) }

    private static func nativeSphere(_ sphere: String) -> NativeSphere? {
        switch sphere {
        case "identity": .identity
        case "health": .health
        case "education": .education
        case "career", "contacts": .career
        default: nil
        }
    }

    static func sectionTitle(sphere: String, section: String) -> String? {
        if sphere == "wishlist" {
            return section == "wishlist" ? "Весь Вишлист (существующий доступ)" : WishSpace(rawValue: section)?.title
        }
        if sphere == "identity" && section == "gallup" { return "Gallup" }
        if sphere == "identity" && section == "hogan" { return "Hogan" }
        return nativeSphere(sphere)?.tabs.first { $0.id == section && $0.id != "identity-reports" }?.title
    }

    var title: String? { Self.sectionTitle(sphere: sphere, section: section) }
    private var nativeSphere: NativeSphere? { Self.nativeSphere(sphere) }
    var sphereTitle: String { nativeSphere?.rawValue ?? "Вишлист" }
    var wishlistSpace: WishSpace? { WishSpace(rawValue: section) }

    private static func path(_ path: String, query: [URLQueryItem]) throws -> String {
        guard path.hasPrefix("/api/"), var components = URLComponents(string: path),
              components.host == nil, components.fragment == nil else { throw RollappAPIError.invalidResponse }
        let names = Set(query.map(\.name))
        components.queryItems = (components.queryItems ?? []).filter { !names.contains($0.name) } + query
        components.percentEncodedQuery = components.percentEncodedQuery?.replacingOccurrences(of: "+", with: "%2B")
        guard let result = components.string else { throw RollappAPIError.invalidResponse }
        return result
    }

    func scopedPath(_ path: String) throws -> String {
        guard !owner.address.isEmpty else { throw RollappAPIError.invalidResponse }
        return try Self.path(path, query: [.init(name: "owner", value: owner.address)])
    }

    fileprivate static func contextPath(owner: String, sphere: String, section: String) throws -> String {
        guard !owner.isEmpty else { throw RollappAPIError.invalidResponse }
        return try path("/api/sphere-shares/context", query: [
            .init(name: "owner", value: owner),
            .init(name: "sphere", value: sphere),
            .init(name: "section", value: section),
        ])
    }

    @ViewBuilder fileprivate func sectionView(viewerSpace: WishSpace?) -> some View {
        if sphere == "wishlist" {
            PublicWishlistScreen(address: owner.address, initialSpace: wishlistSpace ?? viewerSpace ?? .products,
                                 grantedSpace: wishlistSpace)
        } else if sphere == "identity" && ["gallup", "hogan"].contains(section) {
            NativeIdentityReportsScreen(initialReport: section)
        } else if let nativeSphere {
            NativeSphereContent(sphere: nativeSphere, tabID: section)
        }
    }
}

private struct BusinessGrantKey: EnvironmentKey {
    static let defaultValue: NativeBusinessGrant? = nil
}

extension EnvironmentValues {
    var rollappBusinessGrant: NativeBusinessGrant? {
        get { self[BusinessGrantKey.self] }
        set { self[BusinessGrantKey.self] = newValue }
    }
}

struct NativeBusinessProfileActions: View {
    let width: CGFloat
    let clients: Bool
    let openClients: () -> Void
    let openStorefront: () -> Void

    var body: some View {
        RollappHorizontalRail(width: width, inset: RollappStyle.chromeInset(width)) {
            Button("Клиенты", action: openClients).buttonStyle(RollappPageActionStyle(filled: clients))
                .accessibilityAddTraits(clients ? .isSelected : [])
            Button("Витрина", action: openStorefront).buttonStyle(RollappPageActionStyle(filled: !clients))
                .accessibilityAddTraits(!clients ? .isSelected : [])
        }
    }
}

struct NativeBusinessGrantScreen: View {
    @EnvironmentObject private var store: RollappStore
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.dismiss) private var dismiss
    private let source: Source
    @State private var access: Result<Access, Error>?
    @State private var revision = 0

    private enum Source {
        case issued(NativeBusinessGrant)
        case link(NativeSphereLink, owner: String, accountID: String)
    }

    private enum Access {
        case own(NativeSphereLink, accountID: String)
        case shared(NativeBusinessGrant)
    }

    private struct Context: Decodable {
        let owner: RollappAccount
        let isOwner: Bool
        let sphere: String
        let section: String
    }

    init(grant: NativeBusinessGrant) {
        source = .issued(grant)
    }

    init(link: NativeSphereLink, owner: String, accountID: String) {
        source = .link(link, owner: owner, accountID: accountID)
    }

    var body: some View {
        Group {
            if case let .success(.own(link, accountID)) = access,
               case let .signedIn(account) = store.session, account.id == accountID {
                WishlistScreen(account: account, initialSphere: link, returnToSource: { dismiss() }).id(account.id)
            } else if case .link = source {
                NavigationStack {
                    sharedContent
                        .toolbar {
                            ToolbarItem(placement: .cancellationAction) {
                                Button { dismiss() } label: { RollappControl(symbol: "arrow.left", glass: true) }
                                    .buttonStyle(.plain)
                                    .accessibilityLabel("Назад к документу")
                            }
                        }
                }
            } else {
                sharedContent
            }
        }
        .task(id: revision) { await load() }
        .onChange(of: scenePhase) { _, phase in
            if case .success(.own) = access { return }
            if phase == .active { revision += 1 }
        }
    }

    private var title: String {
        switch source {
        case let .issued(grant): grant.title ?? "Раздел"
        case let .link(link, _, _):
            NativeBusinessGrant.sectionTitle(sphere: link.sphere.id, section: link.grantSection) ?? link.sphere.rawValue
        }
    }

    private var sharedContent: some View {
        Group {
            switch access {
            case let .success(.shared(grant)):
                GeometryReader { geometry in
                    grant.sectionView(viewerSpace: viewerSpace)
                        .environment(\.rollappBusinessGrant, grant)
                        .environment(\.rollappScopeLayout, grant.sphere == "wishlist" ? nil : .init(
                            width: geometry.size.width,
                            hero: AnyView(RollappProfileHero(account: grant.owner, width: geometry.size.width, openProfile: nil) {
                                Text("Только чтение").font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
                            }), top: 24, bottom: 24))
                }
            case let .failure(error):
                SocialLoadError(title: "Нет доступа к разделу", error: error) { revision += 1 }
            case .success(.own), nil:
                ProgressView("Открываем раздел…")
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(RollappStyle.background.ignoresSafeArea())
        .navigationTitle(title)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar(.visible, for: .navigationBar)
        .toolbarBackground(.hidden, for: .navigationBar)
    }

    private var viewerSpace: WishSpace? {
        guard case let .signedIn(account) = store.session else { return nil }
        return account.sellerSpace.flatMap(WishSpace.init(rawValue:))
    }

    private func load() async {
        access = nil
        let denied = RollappAPIError.response(403, "Владелец не открыл вам этот раздел.")
        do {
            guard case let .signedIn(viewer) = store.session else { throw denied }
            let requested: (sphere: String, section: String, owner: String)
            switch source {
            case let .issued(grant):
                requested = (grant.sphere == "contacts" ? "career" : grant.sphere, grant.section, grant.owner.address)
            case let .link(link, owner, accountID):
                guard viewer.id == accountID else { throw CancellationError() }
                requested = (link.sphere.id, link.grantSection, owner)
            }
            guard NativeBusinessGrant.sectionTitle(sphere: requested.sphere, section: requested.section) != nil else {
                throw denied
            }
            let path = try NativeBusinessGrant.contextPath(owner: requested.owner, sphere: requested.sphere, section: requested.section)
            let data = try await store.nativeData(path: path, expectedAccountID: viewer.id)
            let context = try JSONDecoder().decode(Context.self, from: data)
            try Task.checkCancellation()
            guard context.sphere == requested.sphere, context.section == requested.section else { throw denied }
            if context.isOwner {
                guard case let .link(link, _, _) = source, context.owner.id == viewer.id,
                      viewer.canOpenSphere(requested.sphere) else { throw denied }
                access = .success(.own(link, accountID: viewer.id))
            } else {
                guard viewer.accountType == "business", context.owner.id != viewer.id else { throw denied }
                if case let .issued(grant) = source, context.owner.id != grant.owner.id { throw denied }
                access = .success(.shared(.init(owner: context.owner, sphere: context.sphere, section: context.section)))
            }
        } catch is CancellationError {
            return
        } catch {
            guard !Task.isCancelled else { return }
            access = .failure(error)
        }
    }
}

struct NativeOfferBuyer: Decodable, Identifiable {
    let id: String
    let name: String
    let username: String

    @MainActor static func load(scope: NativeStorefrontScope, store: RollappStore, search: String = "") async throws -> [Self] {
        struct Response: Decodable { let buyers: [NativeOfferBuyer] }
        var path = URLComponents()
        path.path = scope.endpoint + "/buyers"
        path.queryItems = [.init(name: "search", value: search)]
        path.percentEncodedQuery = path.percentEncodedQuery?.replacingOccurrences(of: "+", with: "%2B")
        guard let url = path.string, scope.canManage(store.session) else { throw RollappAPIError.invalidResponse }
        let data = try await store.nativeData(path: url, expectedAccountID: scope.accountID)
        try Task.checkCancellation()
        var seen = Set<String>()
        return try JSONDecoder().decode(Response.self, from: data).buyers.filter { seen.insert($0.id).inserted }
    }
}

private struct NativeWishlistBuyers: View {
    @EnvironmentObject private var store: RollappStore
    let scope: NativeStorefrontScope
    let refresh: Int
    let open: (String, WishSpace) -> Void
    @State private var buyers: Result<[NativeOfferBuyer], Error>?
    @State private var search = ""
    @State private var retry = 0

    private struct Request: Equatable { let scope: NativeStorefrontScope; let search: String; let refresh: Int; let retry: Int }

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            Text("Покупатели, которые открыли доступ").font(RollappStyle.font(24, weight: 600))
                .accessibilityAddTraits(.isHeader)
            TextField("Поиск покупателей", text: $search).rollappWishInput().autocorrectionDisabled()
            switch buyers {
            case nil:
                ProgressView("Загружаем покупателей…")
            case let .failure(error):
                SocialLoadError(title: "Не удалось загрузить покупателей", error: error) { retry += 1 }
            case let .success(people):
                if people.isEmpty {
                    Text(search.trimmed.isEmpty ? "Здесь появятся покупатели, которые откроют вам доступ к желаниям." : "Покупатели не найдены.")
                }
                LazyVGrid(columns: [.init(.adaptive(minimum: 270), spacing: 16)], spacing: 16) {
                    ForEach(people) { person in
                        VStack(alignment: .leading, spacing: 8) {
                            Text(person.name).font(RollappStyle.font(18, weight: 600))
                            Text("@" + person.username).font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
                            Button("Вишлист") { open(person.username, scope.space) }
                                .buttonStyle(RollappPageActionStyle(stretches: true))
                                .accessibilityLabel("Вишлист — " + person.name)
                        }
                    }
                }
            }
        }
        .task(id: Request(scope: scope, search: search, refresh: refresh, retry: retry)) {
            buyers = nil
            do {
                if !search.isEmpty { try await Task.sleep(for: .milliseconds(250)) }
                buyers = .success(try await NativeOfferBuyer.load(scope: scope, store: store, search: search))
            } catch {
                if !Task.isCancelled { buyers = .failure(error) }
            }
        }
    }
}

struct NativeBusinessClients: View {
    @EnvironmentObject private var store: RollappStore
    let account: RollappAccount
    let refresh: Int
    @Binding var creatingItem: Bool
    @Binding var canCreateItem: Bool
    let open: (NativeBusinessGrant) -> Void
    let openBuyer: (String, WishSpace) -> Void
    let showOffers: () -> Void
    @State private var grants: Result<[NativeBusinessGrant], Error>?
    @State private var retry = 0

    private struct Response: Decodable { let shares: [NativeBusinessGrant] }
    private struct Request: Equatable { let accountID: String; let refresh: Int; let retry: Int }

    static func category(_ account: RollappAccount) -> (label: String, scope: String, symbol: String)? {
        switch account.businessCategory {
        case "psychologist-coach": ("Психолог / Коуч", "Идентичность", "touchid")
        case "doctor": ("Доктор", "Здоровье", "heart.text.square")
        case "seller": ("Продавец", "Вишлист", "gift")
        case "teacher": ("Преподаватель", "Образование", "graduationcap")
        case "career-consultant": ("Карьерный консультант", "Карьера", "briefcase")
        default: nil
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 24) {
            VStack(alignment: .leading, spacing: 8) {
                Text("Клиенты").font(RollappStyle.font(30, weight: 600)).accessibilityAddTraits(.isHeader)
                if let category = Self.category(account) {
                    Text("\(category.label) · \(category.scope)").font(RollappStyle.font(18))
                }
            }
            if NativeBusinessOfferComposer.acceptsItems(for: account) {
                NativeBusinessOfferComposer(account: account, refresh: refresh, showOffers: showOffers,
                    creating: $creatingItem, canCreate: $canCreateItem)
            }
            let space = account.sellerSpace.flatMap(WishSpace.init(rawValue:)) ?? .products
            if account.manages(space) {
                NativeWishlistBuyers(scope: .init(accountID: account.id, space: space), refresh: refresh, open: openBuyer)
            }
            grantsContent
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .task(id: Request(accountID: account.id, refresh: refresh, retry: retry)) { await load() }
    }

    @ViewBuilder private var grantsContent: some View {
        switch grants {
        case let .success(shares):
            if !shares.isEmpty {
                VStack(alignment: .leading, spacing: 16) {
                    Text("Ранее открытые разделы").font(RollappStyle.font(24, weight: 600))
                        .accessibilityAddTraits(.isHeader)
                    LazyVGrid(columns: [.init(.adaptive(minimum: 270), spacing: 16)], spacing: 16) {
                        ForEach(shares) { grant in card(grant) }
                    }
                }
            }
        case let .failure(error):
            SocialLoadError(title: "Не удалось загрузить ранее открытые разделы", error: error) { retry += 1 }
        case nil:
            ProgressView("Загружаем ранее открытые разделы…")
        }
    }

    private func card(_ grant: NativeBusinessGrant) -> some View {
        VStack(alignment: .leading, spacing: 16) {
            HStack(spacing: 12) {
                AvatarImage(account: grant.owner, size: 56).accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 2) {
                    Text(grant.owner.name).font(RollappStyle.font(18, weight: 600))
                    Text("@" + grant.owner.username).font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
                }
            }
            VStack(alignment: .leading, spacing: 4) {
                Label(grant.title ?? "Раздел", systemImage: "building.2").font(RollappStyle.font(18))
                if grant.section != grant.sphere {
                    Text(grant.sphereTitle).font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
                }
            }
            Button("Открыть") { open(grant) }
                .buttonStyle(RollappPageActionStyle(stretches: true))
                .accessibilityLabel("Открыть «\(grant.title ?? "Раздел")» — \(grant.owner.name)")
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(16)
        .background(RollappStyle.card, in: RoundedRectangle(cornerRadius: 18))
        .overlay(RoundedRectangle(cornerRadius: 18).strokeBorder(RollappStyle.border))
    }

    private func load() async {
        grants = nil
        do {
            let data = try await store.nativeData(path: "/api/sphere-shares/incoming")
            let result = try JSONDecoder().decode(Response.self, from: data)
            try Task.checkCancellation()
            grants = .success(result.shares.filter { $0.title != nil && $0.owner.id != account.id })
        } catch is CancellationError {
            return
        } catch {
            guard !Task.isCancelled else { return }
            grants = .failure(error)
        }
    }
}
