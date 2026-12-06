import PhotosUI
import SwiftUI
import UIKit

struct NativeBrandAccount: Decodable, Identifiable {
    let username: String
    let name: String
    let avatarUrl: String?
    let storefrontTitle: String?
    let profileSlug: String?
    var offerConsent: Bool?

    var id: String { username }
    var title: String { storefrontTitle?.nonempty ?? name }
    var address: String { profileSlug?.nonempty ?? username }
}

struct NativeBrandAccessScope: Hashable {
    let sphere: String
    let section: String

    init?(sphere: String, section: String) {
        guard NativeBusinessGrant.sectionTitle(sphere: sphere, section: section) != nil else { return nil }
        self.sphere = sphere
        self.section = section
    }

    var contextPath: String {
        var components = URLComponents()
        components.path = "/api/sphere-shares/context"
        components.queryItems = [.init(name: "sphere", value: sphere), .init(name: "section", value: section)]
        return components.string ?? components.path
    }
}

struct NativeBrandAccess: Decodable, Equatable {
    let id: String
    let username: String
    let name: String
    let avatarUrl: String?
    let profileSlug: String?
    let accountType: String
    let grantSection: String

    var brand: NativeBrandAccount {
        .init(username: username, name: name, avatarUrl: avatarUrl,
              storefrontTitle: nil, profileSlug: profileSlug, offerConsent: nil)
    }
}

struct NativeBrandDirectory: View {
    let accounts: [NativeBrandAccount]
    let access: [NativeBrandAccess]
    let scope: NativeBrandAccessScope?
    let width: CGFloat
    let pending: Set<String>
    var privateSphere = false
    let open: (NativeBrandAccount) -> Void
    let changeConsent: (NativeBrandAccount, Bool) -> Void
    let revoke: (NativeBrandAccess) -> Void

    private var visibleAccounts: [NativeBrandAccount] {
        var usernames = Set(accounts.map(\.username))
        return accounts + access.compactMap { grant in
            usernames.insert(grant.username).inserted ? grant.brand : nil
        }
    }

    var body: some View {
        let accounts = visibleAccounts
        if accounts.isEmpty {
            RollappEmptyState(symbol: "building.2", title: "В этом разделе пока нет бизнес-аккаунтов",
                              message: privateSphere ? "Здесь появятся бизнес-аккаунты этой сферы."
                              : "Здесь появятся аккаунты продавцов этого раздела.")
        } else {
            VStack(alignment: .leading, spacing: 24) {
                if accounts.contains(where: { $0.offerConsent != nil }) {
                    Text("Откройте активные потребности выбранному бренду, чтобы он мог присылать вам предложения.")
                        .font(RollappStyle.font(18)).lineSpacing(6)
                }
                NativeCatalogDirectoryGrid(width: width, label: "Бизнес-аккаунты") {
                    ForEach(accounts) { account in card(account) }
                }
            }
        }
    }

    private func card(_ account: NativeBrandAccount) -> some View {
        NativeCatalogDirectoryCard(width: width, title: account.title, subtitle: "@" + account.username,
            avatarURL: account.avatarUrl, accentKey: account.username,
            accessibilityName: "Открыть профиль \(account.title) (@\(account.username))",
            hasFooter: account.offerConsent != nil, open: { open(account) }) {
            EmptyView()
        } footer: {
            if let granted = account.offerConsent {
                let title = granted ? "Закрыть потребности" : "Открыть потребности"
                Button { changeConsent(account, !granted) } label: {
                    Text(title).font(RollappStyle.font(16))
                        .multilineTextAlignment(.center)
                        .padding(8)
                        .frame(maxWidth: .infinity, minHeight: RollappStyle.control)
                        .background(granted ? RollappStyle.secondary : .clear, in: Capsule())
                        .overlay(Capsule().strokeBorder(RollappStyle.border))
                }
                .disabled(pending.contains(account.username))
                .accessibilityLabel("\(title) · \(account.title)")
            }
        }
        .overlay(alignment: .topTrailing) {
            if let scope {
                let grants = access.filter { $0.username == account.username }
                if !grants.isEmpty {
                    Menu {
                        ForEach(grants, id: \.grantSection) { grant in
                            if let title = NativeBusinessGrant.sectionTitle(sphere: scope.sphere, section: grant.grantSection) {
                                Button(role: .destructive) { revoke(grant) } label: {
                                    Text("Закрыть доступ к «\(title)»")
                                }
                            }
                        }
                    } label: {
                        RollappControl(symbol: "ellipsis")
                    }
                    .buttonStyle(.plain)
                    .disabled(pending.contains(account.username))
                    .accessibilityLabel("Ранее выданные права бренда «\(account.title)»")
                    .padding(width <= 560 ? 8 : 12)
                }
            }
        }
    }
}

struct NativeCatalogDirectoryGrid<Content: View>: View {
    let width: CGFloat
    let label: String
    @ViewBuilder let content: () -> Content

    var body: some View {
        let count = width <= 350 ? 1 : width <= 760 ? 2 : width <= 1080 ? 3 : 4
        let gap: CGFloat = width <= 560 ? 10 : 12
        LazyVGrid(columns: Array(repeating: GridItem(.flexible(minimum: 0), spacing: gap), count: count),
                  alignment: .leading, spacing: gap, content: content)
            .accessibilityElement(children: .contain)
            .accessibilityLabel(label)
    }
}

struct NativeCatalogDirectoryCard<Accessory: View, Footer: View>: View {
    let width: CGFloat
    let title: String
    let subtitle: String
    let avatarURL: String?
    let accentKey: String
    let accessibilityName: String
    let hasFooter: Bool
    var opener: AccessibilityFocusState<String?>.Binding? = nil
    let open: () -> Void
    @ViewBuilder let accessory: () -> Accessory
    @ViewBuilder let footer: () -> Footer

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            VStack(alignment: .leading, spacing: 8) {
                identity.accessibilityHidden(true).allowsHitTesting(false)
                accessory()
                Spacer(minLength: 0)
            }
            .padding(width <= 560 ? 7 : 8)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            .background { openButton }
            if hasFooter {
                VStack(alignment: .leading, spacing: 0) {
                    Rectangle().fill(RollappStyle.foreground.opacity(0.07)).frame(height: 1)
                    footer().padding(.top, 9).padding(.bottom, 4).padding(.horizontal, width <= 560 ? 6 : 8)
                }
            }
        }
        .buttonStyle(.plain)
        .padding(width <= 560 ? 8 : 12)
        .frame(minHeight: width <= 560 ? 238 : 268, alignment: .topLeading)
        .background {
            let shape = RoundedRectangle(cornerRadius: width <= 560 ? 21 : 24)
            shape.fill(RollappStyle.card)
                .overlay {
                    shape.fill(RadialGradient(colors: [accent.opacity(0.11), .clear],
                                              center: UnitPoint(x: 0.12, y: 0.02), startRadius: 0, endRadius: 112))
                }
                .overlay(shape.strokeBorder(RollappStyle.foreground.opacity(0.09)))
        }
    }

    @ViewBuilder private var openButton: some View {
        if let opener {
            profileButton.accessibilityFocused(opener, equals: accentKey)
        } else {
            profileButton
        }
    }

    private var profileButton: some View {
        Button(action: open) {
            Rectangle().fill(.clear).contentShape(Rectangle())
        }
        .accessibilityLabel(accessibilityName)
        .accessibilityValue(subtitle)
    }

    private var identity: some View {
        VStack(alignment: .leading, spacing: width <= 560 ? 13 : 18) {
            AvatarImage(name: title, avatarURL: avatarURL, size: width <= 560 ? 54 : 60)
            VStack(alignment: .leading, spacing: 6) {
                Text(title).font(RollappStyle.font(width <= 560 ? 16 : 18, weight: 680))
                    .multilineTextAlignment(.leading).lineLimit(2)
                if !subtitle.isEmpty {
                    Text(subtitle).font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
                        .multilineTextAlignment(.leading)
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private var accent: Color {
        let colors: [UInt32] = [0x9b72e8, 0x5b8def, 0x43bd83, 0xe66a8f, 0xf2a65a, 0x49a7a1, 0x7d83ea]
        let index = accentKey.unicodeScalars.reduce(0) { ($0 + Int($1.value)) % colors.count }
        let rgb = colors[index]
        return Color(red: Double(rgb >> 16) / 255, green: Double((rgb >> 8) & 255) / 255, blue: Double(rgb & 255) / 255)
    }
}

@MainActor
final class NativeBrandDirectoryModel: ObservableObject {
    struct Request: Hashable {
        let endpoint: String
        let scope: NativeBrandAccessScope?
        let accountID: String
    }

    private struct Context: Decodable {
        struct Owner: Decodable { let id: String }
        let owner: Owner
        let isOwner: Bool
        let sphere: String
        let section: String
        let people: [NativeBrandAccess]
    }

    private struct Mutation: Hashable {
        let accountID: String
        let username: String
    }

    private var currentRequest: Request?
    private var catalogRead = UUID()
    private var accessRead = UUID()
    @Published private var catalog: Result<[NativeBrandAccount], Error>?
    @Published private var access: Result<[NativeBrandAccess], Error>?
    @Published private var mutations: Set<Mutation> = []
    @Published var error: String?

    func result(_ request: Request?) -> Result<[NativeBrandAccount], Error>? {
        currentRequest == request ? catalog : nil
    }

    func grants(_ request: Request?) -> Result<[NativeBrandAccess], Error>? {
        currentRequest == request ? access : nil
    }

    func pending(_ request: Request?) -> Set<String> {
        Set(mutations.filter { $0.accountID == request?.accountID }.map(\.username))
    }

    func load(_ request: Request?, store: RollappStore) async {
        guard !Task.isCancelled else { return }
        if currentRequest != request {
            currentRequest = request
            catalog = nil
            access = nil
            error = nil
        }
        guard let request else { return }
        async let accounts: Void = loadCatalog(request, store: store)
        async let rights: Void = loadAccess(request, store: store)
        _ = await (accounts, rights)
    }

    private func loadCatalog(_ request: Request, store: RollappStore) async {
        struct Response: Decodable { let accounts: [NativeBrandAccount] }
        let revision = UUID()
        catalogRead = revision
        let result: Result<[NativeBrandAccount], Error>
        do {
            let data = try await store.nativeData(path: request.endpoint, expectedAccountID: request.accountID)
            result = .success(try JSONDecoder().decode(Response.self, from: data).accounts)
        } catch {
            result = .failure(error)
        }
        guard currentRequest == request, catalogRead == revision, !Task.isCancelled else { return }
        catalog = result
    }

    func loadAccess(_ request: Request, store: RollappStore) async {
        guard currentRequest == request, let scope = request.scope else { return }
        let revision = UUID()
        accessRead = revision
        let result: Result<[NativeBrandAccess], Error>
        do {
            let data = try await store.nativeData(path: scope.contextPath, expectedAccountID: request.accountID)
            let context = try JSONDecoder().decode(Context.self, from: data)
            guard context.isOwner, context.owner.id == request.accountID,
                  context.sphere == scope.sphere, context.section == scope.section else {
                throw RollappAPIError.invalidResponse
            }
            result = .success(context.people.filter { grant in
                grant.accountType == "business" && grant.id != request.accountID
                    && (grant.grantSection == scope.section || (scope.sphere == "wishlist" && grant.grantSection == "wishlist"))
            })
        } catch {
            result = .failure(error)
        }
        guard currentRequest == request, accessRead == revision, !Task.isCancelled else { return }
        access = result
    }

    func change(_ brand: NativeBrandAccount, granted: Bool, request: Request, store: RollappStore) async {
        let mutation = Mutation(accountID: request.accountID, username: brand.username)
        guard let accounts = try? result(request)?.get(),
              accounts.contains(where: { $0.id == brand.id && $0.offerConsent == !granted }),
              NativePlatformRoute.validSeller(brand.username), mutations.insert(mutation).inserted else { return }
        struct Response: Decodable { let granted: Bool }
        defer { mutations.remove(mutation) }
        do {
            let data = try await store.nativeJSON(path: "/api/brand-offer-consents/\(brand.username)", method: "POST",
                                                  object: ["granted": granted], expectedAccountID: request.accountID)
            let response = try JSONDecoder().decode(Response.self, from: data)
            guard let currentRequest, currentRequest.endpoint == request.endpoint, currentRequest.accountID == request.accountID,
                  var accounts = try catalog?.get(),
                  let index = accounts.firstIndex(where: { $0.id == brand.id }) else { return }
            accounts[index].offerConsent = response.granted
            catalog = .success(accounts)
        } catch is CancellationError {
            return
        } catch {
            if currentRequest == request { self.error = error.localizedDescription }
        }
    }

    func revoke(_ grant: NativeBrandAccess, request: Request, store: RollappStore) async {
        let mutation = Mutation(accountID: request.accountID, username: grant.username)
        guard let scope = request.scope, let people = try? grants(request)?.get(), people.contains(grant),
              mutations.insert(mutation).inserted else { return }
        defer { mutations.remove(mutation) }

        struct Response: Decodable { let granted: Bool }
        let failure: Error?
        do {
            let data = try await store.nativeJSON(path: "/api/sphere-shares", method: "POST",
                object: ["viewerId": grant.id, "sphere": scope.sphere, "section": grant.grantSection, "granted": false],
                expectedAccountID: request.accountID)
            guard try !JSONDecoder().decode(Response.self, from: data).granted else {
                throw RollappAPIError.invalidResponse
            }
            failure = nil
        } catch {
            failure = error
        }

        // A whole-Wishlist grant can also appear in the newly selected space.
        guard let active = currentRequest, active.accountID == request.accountID,
              let activeScope = active.scope, activeScope.sphere == scope.sphere,
              activeScope.section == grant.grantSection || (scope.sphere == "wishlist" && grant.grantSection == "wishlist") else { return }
        if let current = try? grants(active)?.get(), failure == nil {
            access = .success(current.filter { $0.id != grant.id || $0.grantSection != grant.grantSection })
        }
        await loadAccess(active, store: store)
        if currentRequest == request, let failure, !(failure is CancellationError),
           let current = try? grants(request)?.get(),
           current.contains(where: { $0.id == grant.id && $0.grantSection == grant.grantSection }) {
            error = failure.localizedDescription
        }
    }
}

struct NativeBrandDirectoryContent: View {
    let result: Result<[NativeBrandAccount], Error>?
    let access: Result<[NativeBrandAccess], Error>?
    let scope: NativeBrandAccessScope?
    let width: CGFloat
    let pending: Set<String>
    var privateSphere = false
    let retry: () -> Void
    let open: (NativeBrandAccount) -> Void
    let changeConsent: (NativeBrandAccount, Bool) -> Void
    let revoke: (NativeBrandAccess) -> Void

    var body: some View {
        switch result {
        case nil:
            ProgressView("Загружаем бизнес-аккаунты…").frame(maxWidth: .infinity, minHeight: 100)
        case let .failure(error):
            SocialLoadError(title: "Не удалось загрузить бизнес-аккаунты", error: error, retry: retry)
        case let .success(accounts):
            VStack(alignment: .leading, spacing: 16) {
                if accounts.isEmpty, scope != nil, access == nil {
                    ProgressView("Проверяем ранее выданные права…").frame(maxWidth: .infinity, minHeight: 100)
                } else if case let .failure(error) = access {
                    SocialLoadError(title: "Не удалось проверить ранее выданные права", error: error, retry: retry)
                }
                if !accounts.isEmpty || scope == nil || (try? access?.get()) != nil {
                    NativeBrandDirectory(accounts: accounts, access: (try? access?.get()) ?? [], scope: scope,
                        width: width, pending: pending, privateSphere: privateSphere, open: open,
                        changeConsent: changeConsent, revoke: revoke)
                }
            }
        }
    }
}

struct NativeBusinessItem: Decodable, Identifiable {
    struct Business: Decodable {
        let id: String?
        let name: String
        let username: String
        let pageTitle: String?
    }

    struct Invoice: Decodable { let id: String }

    let id: String?
    let space: String?
    let title: String
    let description: String?
    let brand: String?
    let imageUrl: String?
    let actionUrl: String?
    let price: String?
    let active: Bool?
    let business: Business?
    let offerId: String?
    let personalOffer: Invoice?
    let personalSale: Bool?
    let sourceWishId: String?
    let sold: Bool?
    let publicationExpiresAt: String?

    var cover: URL? { RollappURL.link(imageUrl?.nonempty) }
    var attribution: String? { brand?.nonempty ?? business?.pageTitle?.nonempty ?? business?.name }
    var visibilityLabel: String? {
        guard active == false else { return nil }
        return publicationExpiresAt == nil ? "Скрыт" : "Срок истёк"
    }
}

struct NativeBusinessItemDetails: View {
    @Environment(\.dismiss) private var dismiss
    @EnvironmentObject private var store: RollappStore
    let item: NativeBusinessItem
    let space: WishSpace
    var onSeller: ((String) -> Void)?
    var onConversation: ((UUID) -> Void)?
    @State private var copied = false
    @State private var openingConversation = false
    @State private var contactError: String?

    private var sourceLink: URL? { RollappURL.link(item.actionUrl, allowHTTP: true) }

    private var contact: (account: String, participant: String)? {
        guard item.sold != true, onConversation != nil, item.personalSale == true,
              let seller = item.business?.id?.nonempty,
              case let .signedIn(account) = store.session, account.id != seller else { return nil }
        return (account.id, seller)
    }

    var body: some View {
        GeometryReader { geometry in
            let wide = geometry.size.width >= 768
            NativeWishDetailsSurface(wide: wide, busy: openingConversation, backID: "native-listing-back",
                                     scrollID: "native-listing-scroll", closeLabel: "Закрыть объявление",
                                     close: { dismiss() }) {
                if item.cover != nil {
                    WishCover(url: item.cover, symbol: space.symbol, ratio: space == .media ? 16.0 / 9 : 1, corner: 20)
                }
                Text(item.title).font(RollappStyle.font(30, weight: 760))
                    .accessibilityAddTraits(.isHeader)
                    .accessibilityIdentifier("native-listing-title")
                if item.sold == true {
                    Label("Продано", systemImage: "checkmark")
                        .font(RollappStyle.font(13, weight: 500))
                        .padding(.horizontal, 10).padding(.vertical, 4)
                        .background(RollappStyle.secondary, in: Capsule())
                }
                if let price = item.price?.nonempty { Text(price).font(RollappStyle.font(18, weight: 600)) }
                if let name = item.attribution { Text(name).foregroundStyle(RollappStyle.muted) }
                if let description = item.description?.nonempty { Text(description).lineSpacing(6).textSelection(.enabled) }
                if let contactError { Text(contactError).foregroundStyle(RollappStyle.muted) }
            } actions: {
                actions()
            }
        }
        .font(RollappStyle.font(18))
        .presentationBackground(.clear)
    }

    @ViewBuilder private func actions() -> some View {
        let seller = onSeller == nil ? nil : item.business
        if item.sold == true {
            Spacer(minLength: 0)
        } else if let contact {
            Button(openingConversation ? "Открываем…" : "Написать") {
                openConversation(account: contact.account, participant: contact.participant)
            }
            .buttonStyle(RollappPageActionStyle(filled: true, stretches: true))
            .accessibilityLabel(openingConversation ? "Открываем диалог" : "Написать продавцу")
            .accessibilityIdentifier("native-listing-primary")
            .disabled(openingConversation)
            if sourceLink != nil || seller != nil { options(seller: seller, includeLink: true) }
        } else if let sourceLink {
            Button(copied ? "Скопировано" : "Скопировать") { copy(sourceLink) }
                .buttonStyle(RollappPageActionStyle(stretches: true))
                .accessibilityLabel(copied ? "Ссылка скопирована" : "Скопировать ссылку на объявление")
                .accessibilityIdentifier("native-listing-primary")
            if seller != nil { options(seller: seller, includeLink: false) }
        } else if let seller {
            Button("К продавцу") { onSeller?(seller.username) }
                .buttonStyle(RollappPageActionStyle(stretches: true))
                .accessibilityLabel("Страница продавца · " + seller.name)
                .accessibilityIdentifier("native-listing-primary")
        } else {
            Spacer(minLength: 0)
        }
    }

    private func options(seller: NativeBusinessItem.Business?, includeLink: Bool) -> some View {
        Menu {
            if let seller {
                Button("Страница продавца · " + seller.name, systemImage: "person") { onSeller?(seller.username) }
            }
            if includeLink, let sourceLink {
                Button("Скопировать ссылку", systemImage: "link") { copy(sourceLink) }
            }
        } label: {
            RollappControl(symbol: "ellipsis")
        }
        .accessibilityLabel("Действия объявления")
        .accessibilityIdentifier("native-listing-options")
        .disabled(openingConversation)
    }

    private func copy(_ url: URL) {
        UIPasteboard.general.url = url
        copied = true
        UIAccessibility.post(notification: .announcement, argument: "Ссылка скопирована")
    }

    private func openConversation(account: String, participant: String) {
        guard !openingConversation else { return }
        openingConversation = true
        contactError = nil
        Task {
            defer { openingConversation = false }
            do {
                let chat = try await NativeMessengerAPI(store: store, accountID: account).open(participantID: participant)
                guard case let .signedIn(current) = store.session, current.id == account else { return }
                onConversation?(chat.id)
            } catch {
                contactError = error.localizedDescription
            }
        }
    }
}

struct NativeBusinessItemsResponse: Decodable {
    let items: [NativeBusinessItem]
    let editor: NativeBusinessItem?
    let pages: [NativeBusinessStorePage]?
}

struct NativeBusinessStorePage: Decodable, Identifiable {
    let title: String
    let description: String?
    let username: String
    let name: String

    var id: String { username }
}

struct NativeBusinessItemGrid: View {
    let items: [NativeBusinessItem]
    let space: WishSpace
    let width: CGFloat
    var storefront = false
    var owner = false
    let open: (NativeBusinessItem) -> Void

    var body: some View {
        LazyVGrid(columns: RollappStyle.wishColumns(width), alignment: .leading, spacing: width <= 640 ? 32 : 48) {
            ForEach(items, id: \.id) { item in
                let status = item.sold == true ? "Продано" : owner ? item.visibilityLabel : nil
                RollappSnippet(title: item.title, price: item.price?.nonempty, cover: item.cover, space: space,
                               width: width, video: NativeWishMediaLink.isVideo(item.actionUrl),
                               attribution: storefront ? item.brand?.nonempty : item.attribution,
                               status: status,
                               accessibleName: owner || item.sold == true ? "Открыть «\(item.title)»" : nil,
                               accessibleDetails: [status, item.price?.nonempty].compactMap { $0 }.joined(separator: ", "),
                               open: { open(item) }) { EmptyView() }
            }
        }
    }
}

struct NativeBusinessListingsScreen: View {
    let accountID: String
    let space: WishSpace
    let seller: String?

    var body: some View {
        NavigationStack {
            NativeBusinessListingsPage(accountID: accountID, space: space, seller: seller, root: true)
        }
    }
}

private struct NativeBusinessListingsPage: View {
    @Environment(\.dismiss) private var dismiss
    @EnvironmentObject private var store: RollappStore
    let accountID: String
    let space: WishSpace
    let seller: String?
    var root = false

    @State private var response: Result<NativeBusinessItemsResponse, Error>?
    @State private var brand: String?
    @State private var selectedItem: NativeBusinessItem?
    @State private var selectedStorefront: String?
    @State private var selectedProfile: String?
    @State private var conversation: NativePlatformRoute?
    @State private var afterDetails: DetailDestination?
    @State private var revision = 0

    private enum DetailDestination {
        case seller(String)
        case conversation(UUID)
    }

    var body: some View {
        GeometryReader { geometry in
            ScrollView {
                VStack(alignment: .leading, spacing: 24) {
                    Text("Объявления продавцов").font(RollappStyle.font(36, weight: 600))
                        .accessibilityAddTraits(.isHeader)
                    switch response {
                    case let .success(result): content(result, width: geometry.size.width)
                    case let .failure(error):
                        SocialLoadError(title: "Не удалось загрузить объявления", error: error) { revision += 1 }
                    case nil: ProgressView("Загружаем объявления…").frame(maxWidth: .infinity, minHeight: 100)
                    }
                }
                .padding(RollappStyle.inset(geometry.size.width))
                .frame(maxWidth: RollappStyle.collectionWidth, alignment: .leading)
                .frame(maxWidth: .infinity)
            }
            .rollappTransparentScrollEdge()
            .refreshable { await load() }
        }
        .background(RollappStyle.background.ignoresSafeArea())
        .foregroundStyle(RollappStyle.foreground)
        .navigationBarTitleDisplayMode(.inline)
        .toolbarBackground(.hidden, for: .navigationBar)
        .toolbar {
            if root {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Закрыть", systemImage: "xmark") { dismiss() }
                }
            }
        }
        .navigationDestination(item: $selectedStorefront) { username in
            NativeBusinessListingsPage(accountID: accountID, space: space, seller: username)
        }
        .navigationDestination(item: $selectedProfile) { address in
            PublicWishlistScreen(address: address, initialSpace: space)
        }
        .fullScreenCover(item: $selectedItem, onDismiss: finishDetails) { item in
            NativeBusinessItemDetails(item: item, space: space) { username in
                guard NativePlatformRoute.validSeller(username) else { return }
                afterDetails = .seller(username)
                selectedItem = nil
            } onConversation: { id in
                afterDetails = .conversation(id)
                selectedItem = nil
            }
        }
        .fullScreenCover(item: $conversation) { route in
            NativePlatformRouteScreen(route: route, onShellAction: { _ in })
        }
        .task(id: revision) { await load() }
    }

    @ViewBuilder private func content(_ result: NativeBusinessItemsResponse, width: CGFloat) -> some View {
        let brands = Set(result.items.compactMap { $0.brand?.nonempty }).sorted {
            $0.compare($1, locale: Locale(identifier: "ru_RU")) == .orderedAscending
        }
        let items = result.items.filter { brand == nil || $0.brand == brand }
        if !brands.isEmpty {
            VStack(alignment: .leading, spacing: RollappStyle.gap) {
                Text("Бренд").font(RollappStyle.font(13, weight: 600))
                    .tracking(1).textCase(.uppercase).foregroundStyle(RollappStyle.muted)
                Menu {
                    Button("Все бренды") { brand = nil }
                    ForEach(brands, id: \.self) { value in Button(value) { brand = value } }
                } label: {
                    HStack(spacing: RollappStyle.gap) {
                        Text(brand ?? "Все бренды")
                        RollappGlyph(symbol: "chevron.down")
                    }
                    .font(RollappStyle.font(18))
                    .padding(.horizontal, 24)
                    .frame(minHeight: RollappStyle.control)
                    .background(RollappStyle.card, in: Capsule())
                    .overlay(Capsule().strokeBorder(RollappStyle.border))
                }
                .accessibilityLabel("Бренд")
                .accessibilityValue(brand ?? "Все бренды")
            }
        }
        ForEach(result.pages ?? []) { page in
            VStack(alignment: .leading, spacing: RollappStyle.gap) {
                if seller == nil, NativePlatformRoute.validSeller(page.username) {
                    Button { selectedStorefront = page.username } label: {
                        Text(page.title).underline().multilineTextAlignment(.leading)
                    }
                    .buttonStyle(.plain)
                    .font(RollappStyle.font(24, weight: 650))
                } else {
                    Text(page.title).font(RollappStyle.font(24, weight: 650))
                }
                if let text = page.description?.nonempty {
                    Text(text).font(RollappStyle.font(18)).lineSpacing(6).textSelection(.enabled)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        if items.isEmpty {
            RollappEmptyState(symbol: "shippingbox", title: "Объявлений пока нет",
                              message: "Здесь появятся опубликованные объявления продавцов.")
        } else {
            NativeBusinessItemGrid(items: items, space: space, width: width, open: { selectedItem = $0 })
        }
    }

    private func finishDetails() {
        let target = afterDetails
        afterDetails = nil
        switch target {
        case let .seller(username): selectedProfile = username
        case let .conversation(id): conversation = .messenger(id)
        case nil: break
        }
    }

    private func load() async {
        do {
            let path = "/api/wishlist-business/\(space.rawValue)/store" + (seller.map { "?business=" + $0 } ?? "")
            let data = try await store.nativeData(path: path, expectedAccountID: accountID)
            let result = try JSONDecoder().decode(NativeBusinessItemsResponse.self, from: data)
            try Task.checkCancellation()
            guard result.items.allSatisfy({ $0.id?.nonempty != nil }) else { throw RollappAPIError.invalidResponse }
            if let brand, !result.items.contains(where: { $0.brand == brand }) { self.brand = nil }
            response = .success(result)
        } catch {
            if !Task.isCancelled { response = .failure(error) }
        }
    }
}

struct NativeBusinessItems: View {
    @EnvironmentObject private var store: RollappStore
    let space: WishSpace
    let width: CGFloat
    var storefront: String? = nil
    var revision = 0
    let open: (NativeBusinessItem) -> Void

    @State private var result: Result<[NativeBusinessItem], Error>?
    @State private var brand = ""

    var body: some View {
        Group {
            switch result {
            case nil:
                ProgressView("Загружаем объявления…").frame(maxWidth: .infinity, minHeight: 100)
            case let .failure(failure):
                ContentUnavailableView {
                    Label("Не удалось загрузить объявления", systemImage: "wifi.exclamationmark")
                } description: {
                    Text(failure.localizedDescription)
                } actions: {
                    Button("Повторить") { Task { await load() } }
                }
            case let .success(items):
                if items.isEmpty {
                    RollappEmptyState(symbol: "shippingbox", title: storefront == nil ? "Объявлений пока нет" : "Товаров пока нет",
                                      message: storefront == nil ? "Добавьте объявление здесь или выставьте на продажу исполненное желание."
                                      : "Здесь появятся опубликованные товары этого бизнеса.")
                } else {
                    VStack(alignment: .leading, spacing: 16) {
                        let available = storefront == nil ? [] : Set(items.compactMap { $0.brand?.nonempty }).sorted {
                            $0.compare($1, locale: Locale(identifier: "ru_RU")) == .orderedAscending
                        }
                        if !available.isEmpty {
                            Text("Бренд").font(RollappStyle.font(16, weight: 500))
                            Picker("Бренд", selection: $brand) {
                                Text("Все бренды").tag("")
                                ForEach(available, id: \.self) { Text($0).tag($0) }
                            }
                            .pickerStyle(.menu).rollappWishInput()
                            .accessibilityIdentifier("native-storefront-public-brand")
                        }
                        NativeBusinessItemGrid(items: brand.isEmpty || !available.contains(brand) ? items : items.filter { $0.brand == brand },
                            space: space, width: width, storefront: storefront != nil, owner: storefront == nil, open: open)
                    }
                }
            }
        }
        .foregroundStyle(RollappStyle.foreground)
        .task(id: revision) { await load() }
    }

    private func load() async {
        do {
            let base = "/api/wishlist-business/\(space.rawValue)"
            let endpoint = storefront.map { base + "/profiles/" + $0 } ?? (base + "/sales")
            let data = try await store.nativeData(path: endpoint)
            try Task.checkCancellation()
            let items = try JSONDecoder().decode(NativeBusinessItemsResponse.self, from: data).items
            guard items.allSatisfy({ $0.id != nil }) else { throw RollappAPIError.invalidResponse }
            result = .success(items)
        } catch {
            if !Task.isCancelled { result = .failure(error) }
        }
    }
}

struct NativeSaleRoute: Identifiable {
    let space: WishSpace
    var item: NativeBusinessItem? = nil
    var wishID: String? = nil
    var expectedAccountID: String? = nil
    var id: String { item?.id ?? wishID ?? "new/" + space.rawValue }
}

struct NativeSaleSheet: View {
    @EnvironmentObject private var store: RollappStore
    @Environment(\.dismiss) private var dismiss
    let route: NativeSaleRoute
    let onSaved: (WishSpace) -> Void
    @State private var loaded: NativeSaleRoute?
    @State private var error: String?
    @State private var revision = 0

    private var target: NativeSaleRoute? { route.wishID == nil ? route : loaded }

    var body: some View {
        if let target, let item = target.item, item.sold == true {
            NativeBusinessItemDetails(item: item, space: target.space)
        } else {
            editor
        }
    }

    private var editor: some View {
        NavigationStack {
            if let target {
                SaleEditor(route: target, item: target.item) { onSaved(target.space) }
            } else {
                Group {
                    if let error {
                        ContentUnavailableView {
                            Label("Не удалось загрузить объявление", systemImage: "wifi.exclamationmark")
                        } description: {
                            Text(error)
                        } actions: {
                            Button("Повторить") { revision += 1 }
                        }
                    } else {
                        ProgressView("Загружаем объявление…")
                    }
                }
                .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Назад") { dismiss() } } }
                .task(id: revision) { await load() }
            }
        }
    }

    private func load() async {
        guard let wishID = route.wishID,
              let url = RollappURL.addingQuery([.init(name: "wish", value: wishID)],
                                              to: RollappURL.page("api/wishlist-business/\(route.space.rawValue)/sales")),
              let components = URLComponents(url: url, resolvingAgainstBaseURL: false),
              let query = components.percentEncodedQuery else { return }
        error = nil
        do {
            guard case let .signedIn(account) = store.session else { throw RollappAPIError.signedOut }
            guard route.expectedAccountID == nil || route.expectedAccountID == account.id else { throw CancellationError() }
            let data = try await store.nativeData(path: components.percentEncodedPath + "?" + query, expectedAccountID: account.id)
            try Task.checkCancellation()
            guard case let .signedIn(active) = store.session, active.id == account.id else { throw CancellationError() }
            let response = try JSONDecoder().decode(NativeBusinessItemsResponse.self, from: data)
            guard let item = response.editor, let space = item.space.flatMap(WishSpace.init(rawValue:)),
                  space.supportsWishSaleLinks, account.canManageSales(in: space) else { throw RollappAPIError.invalidResponse }
            loaded = .init(space: space, item: item, wishID: wishID, expectedAccountID: account.id)
        } catch is CancellationError {
            return
        } catch {
            if !Task.isCancelled { self.error = error.localizedDescription }
        }
    }
}

private struct SaleEditor: View {
    @EnvironmentObject private var store: RollappStore
    @Environment(\.dismiss) private var dismiss
    let route: NativeSaleRoute
    let item: NativeBusinessItem?
    let onSaved: () -> Void

    @State private var draft: Draft
    @State private var selectedPhoto: PhotosPickerItem?
    @State private var photo: Data?
    @State private var uploadedURL: String?
    @State private var selectingPhoto = false
    @State private var saving = false
    @State private var confirmingClose = false
    @State private var confirmingSold = false
    @State private var showingPreview = false
    @State private var error: String?
    @State private var requestID = UUID().uuidString.lowercased()

    private typealias Draft = NativeBusinessItemDraft

    init(route: NativeSaleRoute, item: NativeBusinessItem?, onSaved: @escaping () -> Void) {
        self.route = route
        self.item = item
        self.onSaved = onSaved
        _draft = State(initialValue: Draft(item))
    }

    private var dirty: Bool { draft != Draft(item) || photo != nil }
    private var valid: Bool { draft.valid }

    var body: some View {
        Form {
            Section("Обложка") {
                if let photo, let image = UIImage(data: photo) {
                    Image(uiImage: image).resizable().scaledToFit().frame(maxHeight: 180)
                } else if let url = RollappURL.link(draft.imageUrl.nonempty) {
                    WishCover(url: url, symbol: "photo", ratio: 16.0 / 9)
                }
                PhotosPicker(photo == nil && draft.imageUrl.isEmpty ? "Добавить фото" : "Заменить фото",
                              selection: $selectedPhoto, matching: .images)
                if photo != nil || !draft.imageUrl.isEmpty {
                    Button("Убрать фото", role: .destructive) { photo = nil; uploadedURL = nil; draft.imageUrl = "" }
                }
            }
            Section {
                if route.space == .products {
                    NativeProductTitleField(value: $draft.title, placeholder: "Кофемашина Dedica", identifier: "native-sale-title",
                                            active: !saving && !selectingPhoto && !confirmingClose && !showingPreview)
                } else {
                    TextField("Название", text: $draft.title)
                }
                TextField("Описание", text: $draft.description, axis: .vertical).lineLimit(3...8)
                TextField("Бренд", text: $draft.brand)
                TextField("Цена", text: $draft.price)
                TextField("Ссылка", text: $draft.actionUrl).textInputAutocapitalization(.never).keyboardType(.URL)
                Toggle("Опубликовать", isOn: $draft.active)
                if item?.sourceWishId != nil, item?.sold != true {
                    Button("Отметить как продано", role: .destructive) { confirmingSold = true }
                }
            }
            Button("Предпросмотр") { showingPreview = true }
        }
        .scrollContentBackground(.hidden)
        .background(RollappStyle.background.ignoresSafeArea())
        .disabled(saving || selectingPhoto || item?.sold == true)
        .navigationTitle(item?.id != nil ? "Редактировать объявление" : route.wishID != nil ? "Выставить на продажу"
                         : route.space == .products ? "Добавить товар" : "Добавить позицию")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .cancellationAction) {
                Button("Назад") { if dirty { confirmingClose = true } else { dismiss() } }.disabled(saving)
            }
            if item?.sold != true {
                ToolbarItem(placement: .confirmationAction) {
                    Button(item?.id != nil ? "Сохранить" : draft.active ? "Опубликовать" : "Сохранить скрытым") { Task { await save() } }
                        .disabled(!valid || saving || selectingPhoto || store.isSaving || store.isRefreshing)
                }
            }
        }
        .interactiveDismissDisabled(dirty || saving || selectingPhoto)
        .confirmationDialog("Закрыть без сохранения?", isPresented: $confirmingClose, titleVisibility: .visible) {
            Button("Закрыть без сохранения", role: .destructive) { dismiss() }
        }
        .confirmationDialog("Отметить карточку как проданную?", isPresented: $confirmingSold, titleVisibility: .visible) {
            Button("Отметить как продано", role: .destructive) { Task { await markSold() } }
        } message: {
            Text("Объявление исчезнет с доски, а исходная карточка останется в Wishlist с отметкой «Продано».")
        }
        .sheet(isPresented: $showingPreview) {
            NavigationStack {
                RollappSnippet(title: draft.title.trimmed.nonempty ?? "Название", price: draft.price.trimmed.nonempty,
                    cover: RollappURL.link(draft.imageUrl.nonempty), space: route.space, width: 390,
                    video: NativeWishMediaLink.isVideo(draft.actionUrl), attribution: draft.brand.trimmed.nonempty,
                    status: draft.active ? nil : "Скрыт", localCover: photo.flatMap { UIImage(data: $0) },
                    open: nil) { EmptyView() }
                    .frame(maxWidth: 320).padding(16)
                    .navigationTitle("Предпросмотр")
                    .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Закрыть") { showingPreview = false } } }
            }
        }
        .task(id: selectedPhoto) { if let selectedPhoto { await readPhoto(selectedPhoto) } }
        .rollappError($error)
    }

    private func readPhoto(_ selection: PhotosPickerItem) async {
        selectingPhoto = true
        defer { if !Task.isCancelled { selectingPhoto = false } }
        do {
            guard let data = try await selection.loadTransferable(type: Data.self),
                  let image = UIImage(data: data), let jpeg = image.jpegData(compressionQuality: 0.8), jpeg.count <= 8 * 1024 * 1024 else {
                throw RollappAPIError.response(400, "Выберите фото размером до 8 МБ.")
            }
            try Task.checkCancellation()
            photo = jpeg
            uploadedURL = nil
        } catch {
            if !Task.isCancelled { self.error = error.localizedDescription }
        }
    }

    private func save() async {
        guard valid, !saving, !selectingPhoto else { return }
        saving = true
        defer { saving = false }
        do {
            if let photo, uploadedURL == nil {
                uploadedURL = try await store.uploadImage(photo, expectedAccountID: route.expectedAccountID).imageUrl
            }
            var payload = draft.payload(image: uploadedURL)
            let endpoint = "/api/wishlist-business/\(route.space.rawValue)/sales"
            let data: Data
            if let id = item?.id {
                if item?.publicationExpiresAt != nil, item?.active == false {
                    if draft.active { payload["republish"] = true }
                    else { payload["active"] = true }
                }
                data = try await store.nativeJSON(path: endpoint + "/" + id, method: "PATCH", object: payload,
                                                  expectedAccountID: route.expectedAccountID)
            } else {
                if let wishID = route.wishID { payload["wishId"] = wishID }
                else { payload["requestId"] = requestID }
                data = try await store.nativeJSON(path: endpoint, method: "POST", object: payload,
                                                  expectedAccountID: route.expectedAccountID)
            }
            struct Response: Decodable { let item: NativeBusinessItem }
            guard try JSONDecoder().decode(Response.self, from: data).item.id != nil else { throw RollappAPIError.invalidResponse }
            onSaved()
            dismiss()
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func markSold() async {
        guard let id = item?.id, let wishID = item?.sourceWishId, item?.sold != true, !saving else { return }
        saving = true
        defer { saving = false }
        do {
            _ = try await store.nativeJSON(path: "/api/wishlist-business/\(route.space.rawValue)/sales/\(id)/sold",
                                           method: "POST", object: ["wishId": wishID],
                                           expectedAccountID: route.expectedAccountID)
            onSaved()
            dismiss()
        } catch {
            self.error = error.localizedDescription
        }
    }
}
