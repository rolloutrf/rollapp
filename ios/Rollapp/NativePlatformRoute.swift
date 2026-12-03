import Foundation
import SwiftUI

struct NativeSphereLink: Hashable {
    enum Page: String, CaseIterable, Identifiable {
        case content, brands, offers
        var id: Self { self }
    }

    private static let hosts: [String: NativeSphere] = [
        "xn--d1achcybhyfe5cwd." + RollappURL.host: .identity,
        "xn--b1adef0ban2h." + RollappURL.host: .health,
        "xn--80aaos5ab6f." + RollappURL.host: .career,
        "xn--80aabfqjj3bddt." + RollappURL.host: .education,
    ]
    private static let tabAliases = [
        "четыре-вопроса": "four-questions", "ценности": "values", "характер": "character",
        "отчёты": "identity-reports", "тесты": "identity-reports", "галлап": "gallup", "хоган": "hogan",
        "миссия": "mission", "идеальное-состояние": "ideal-state", "жизненная-стратегия": "life-strategy",
        "личный-план-развития": "personal-development-plan", "тезисы": "theses", "принципы": "principles",
        "о-себе": "about", "домен": "domain", "резюме": "cv", "результаты": "performance",
        "план-развития": "development-plan", "контакты": "contacts",
        "курсы": "courses", "конференции": "conferences", "коучинг": "coaching",
        "анализы": "lab-results", "спорт": "sport", "препараты": "medications", "сон": "sleep", "питание": "nutrition",
    ]

    let sphere: NativeSphere
    let tab: String
    let page: Page
    let report: String?
    let owner: String?

    var grantSection: String { tab == "identity-reports" ? report ?? tab : tab }

    static func sphereHost(_ url: URL) -> NativeSphere? {
        guard RollappURL.isStandardHTTPS(url), let host = url.host?.lowercased() else { return nil }
        return hosts[host]
    }

    init?(path: [String], hostedSphere: NativeSphere?, query: [URLQueryItem]) {
        let aliases = ["раздел": "tab", "вид": "view", "отчёт": "report", "владелец": "owner"]
        var parameters: [String: String] = [:]
        for item in query {
            let key = aliases[item.name] ?? item.name
            guard ["tab", "view", "report", "owner"].contains(key), parameters[key] == nil,
                  let value = item.value?.nonempty, !value.unicodeScalars.contains(where: CharacterSet.controlCharacters.contains)
            else { return nil }
            parameters[key] = value
        }

        let suffix: [String]
        let canonical = path.count >= 3 && ["app", "приложение"].contains(path[0]) && ["spheres", "сферы"].contains(path[1])
        let legacyContacts = canonical && ["contacts", "контакты"].contains(path[2])
        if canonical {
            guard let target = legacyContacts ? .career : Self.sphere(named: path[2]),
                  hostedSphere == nil || hostedSphere == target else { return nil }
            sphere = target
            suffix = Array(path.dropFirst(3))
        } else if let hostedSphere {
            sphere = hostedSphere
            suffix = path
        } else {
            guard let name = path.first, let target = NativeSphere(rawValue: name.capitalized) else { return nil }
            sphere = target
            suffix = Array(path.dropFirst())
        }

        var forcedTab = legacyContacts ? "contacts" : nil
        var requestedPage: Page
        if canonical {
            if suffix.isEmpty {
                requestedPage = .content
            } else {
                guard suffix.count == 2, ["business", "бизнес"].contains(suffix[0]) else { return nil }
                let legacyStore = ["store", "магазин"].contains(suffix[1])
                guard legacyStore || ["catalog", "каталог"].contains(suffix[1]) else { return nil }
                requestedPage = legacyStore ? .content : .brands
            }
        } else {
            guard suffix.count <= 1 else { return nil }
            switch suffix.first {
            case "каталог-брендов": requestedPage = .brands
            case "предложения": requestedPage = .offers
            case nil, "магазин": requestedPage = .content
            case let name?:
                guard let tab = Self.tabAliases[name], sphere.tabs.contains(where: { $0.id == tab }) else { return nil }
                forcedTab = tab
                requestedPage = .content
            }
        }
        if let view = parameters["view"] {
            guard requestedPage != .content, ["offers", "предложения"].contains(view) else { return nil }
            if !legacyContacts { requestedPage = .offers }
        }
        page = requestedPage

        let tabs = sphere.tabs
        guard let defaultTab = tabs.first?.id else { return nil }
        let requestedTab = forcedTab ?? parameters["tab"].map { Self.tabAliases[$0] ?? $0 } ?? defaultTab
        let builtin = sphere == .identity && page == .content && ["gallup", "hogan"].contains(requestedTab) ? requestedTab : nil
        tab = builtin != nil ? "identity-reports" : tabs.first(where: { $0.id == requestedTab })?.id ?? defaultTab
        report = parameters["report"].map { Self.tabAliases[$0] ?? $0 } ?? builtin
        if let report {
            guard page == .content, tab == "identity-reports", NativeIdentityReportsScreen.validSection(report) else { return nil }
        }
        if let owner = parameters["owner"] {
            guard page == .content, owner.utf16.count <= 160, !owner.contains("/"), !owner.contains("\\") else { return nil }
            self.owner = owner
        } else {
            owner = nil
        }
    }

    private static func sphere(named name: String) -> NativeSphere? {
        NativeSphere.allCases.first { $0.id == name || $0.rawValue.lowercased() == name }
    }
}

struct NativeWishlistLink: Hashable {
    enum Destination: Hashable {
        case place(String), sale(String), clients, storefront
    }

    let section: WishlistSection
    let space: WishSpace?
    var destination: Destination? = nil
}

enum NativePlatformRoute: Identifiable, Hashable {
    struct Planner: Hashable {
        enum Section: String { case todo, calendar, kanban }

        let section: Section
        let day: String?
        let period: PlanningCalendarPeriod?
        let space: String?

        var planningSection: RollappPlanningSection {
            switch section {
            case .todo: .todo
            case .calendar: .calendar
            case .kanban: .kanban
            }
        }
    }

    case messenger(UUID?)
    case assistant
    case planning(Planner)
    case notes(note: UUID?, group: UUID?)
    case privateNotes
    case canvas(String?)
    case friends(FriendScope?, sourceSpace: WishSpace?)
    case listings(WishSpace, seller: String?)
    case catalog(NativeCatalogLink)
    case wishlist(NativeWishlistLink)
    case sphere(NativeSphereLink)
    case wallet(NativeFinanceSection)
    case orders(NativeOrderAttention?)
    case memberNumber

    var id: Self { self }

    init?(_ components: URLComponents) {
        guard let url = components.url, components.fragment == nil else { return nil }
        let hostedSphere = NativeSphereLink.sphereHost(url)
        let hostedWishlist = RollappURL.isSharedWishlistLink(url) && !RollappURL.isFirstParty(url)
        guard RollappURL.isFirstParty(url) || hostedSphere != nil || hostedWishlist else { return nil }
        let encoded = components.percentEncodedPath.isEmpty ? "/" : components.percentEncodedPath
        guard encoded.hasPrefix("/"), !encoded.hasPrefix("//") else { return nil }
        let path = encoded.hasSuffix("/") ? encoded.dropFirst().dropLast() : encoded.dropFirst()
        let segments = path.isEmpty ? [] : path.split(separator: "/", omittingEmptySubsequences: false)
        let decoded = segments.compactMap { segment -> String? in
            guard let decoded = segment.removingPercentEncoding, !decoded.isEmpty,
                  !decoded.contains("/"), !decoded.contains("\\"), decoded != ".", decoded != "..",
                  !decoded.unicodeScalars.contains(where: CharacterSet.controlCharacters.contains) else { return nil }
            return decoded
        }
        guard decoded.count == segments.count else { return nil }
        let pieces = decoded.map { $0.lowercased() }
        let query = components.queryItems ?? []
        if hostedSphere == nil, !hostedWishlist, query.isEmpty,
           pieces == ["app", "member-number"] || pieces == ["номер-участника"]
            || pieces == ["приложение", "номер-участника"] {
            self = .memberNumber
            return
        }
        if let sphere = NativeSphereLink(path: pieces, hostedSphere: hostedSphere, query: query) {
            self = .sphere(sphere)
            return
        }
        guard hostedSphere == nil else { return nil }
        if let route = Self.wishlistRoute(pieces, raw: decoded, hosted: hostedWishlist, query: query) {
            self = route
            return
        }
        guard !hostedWishlist else { return nil }
        if query.isEmpty, [["app"], ["приложение"], ["app", "settings"], ["настройки"],
                           ["приложение", "настройки"]].contains(pieces) {
            self = .wishlist(.init(section: .wishes, space: nil))
            return
        }
        let prefixed = pieces.first == "app" || pieces.first == "приложение"
        let fields = prefixed ? Array(pieces.dropFirst()) : pieces
        guard let name = fields.first else { return nil }
        let suffix = Array(fields.dropFirst())
        switch name {
        case "private-notes", "личные-заметки":
            guard (prefixed || name == "личные-заметки"), suffix.isEmpty, query.isEmpty else { return nil }
            self = .privateNotes
        case "messenger", "сообщения":
            guard (prefixed || name == "сообщения"), query.isEmpty, suffix.count <= 1 else { return nil }
            if let rawID = suffix.first {
                guard let conversation = UUID(uuidString: rawID) else { return nil }
                self = .messenger(conversation)
            } else {
                self = .messenger(nil)
            }
        case "assistant", "помощник":
            guard (prefixed || name == "помощник"), query.isEmpty, suffix.isEmpty else { return nil }
            self = .assistant
        case "rolls", "роллы":
            guard (prefixed || name == "роллы"), suffix.isEmpty else { return nil }
            if query.isEmpty || query == [URLQueryItem(name: "finance", value: "activity")] {
                self = .wallet(.wallet)
            } else if query == [URLQueryItem(name: "finance", value: "purchases")] {
                self = .wallet(.purchases)
            } else {
                return nil
            }
        case "orders", "заказы":
            guard (prefixed || name == "заказы"), suffix.isEmpty, let result = Self.ordersRoute(query) else { return nil }
            self = result
        case "friends", "друзья":
            guard (prefixed || name == "друзья"), suffix.count <= 1, query.count <= 1 else { return nil }
            let source: WishSpace?
            if let item = query.first {
                guard ["tab", "раздел"].contains(item.name), let value = item.value,
                      let space = Self.wishlistSpace(value) else { return nil }
                source = space
            } else {
                source = nil
            }
            switch suffix.first {
            case nil, "subscriptions", "подписки": self = .friends(.subscriptions, sourceSpace: source)
            case "followers", "подписчики": self = .friends(.followers, sourceSpace: source)
            case "search", "поиск": self = .friends(.discover, sourceSpace: source)
            case "map", "карта": self = .friends(nil, sourceSpace: source)
            default: return nil
            }
        case "planning", "планирование":
            guard (prefixed || name == "планирование"), suffix.isEmpty,
                  let result = Self.planningRoute(query, defaultSection: nil) else { return nil }
            self = result
        case "дела", "календарь", "канбан", "заметки":
            guard !prefixed, suffix.isEmpty,
                  let result = Self.planningRoute(query, defaultSection: name) else { return nil }
            self = result
        default:
            return nil
        }
    }

    private static func wishlistRoute(_ path: [String], raw: [String], hosted: Bool, query: [URLQueryItem]) -> Self? {
        let prefixed = ["app", "приложение"].contains(path.first ?? "")
        let applicationPath = prefixed ? Array(path.dropFirst()) : path
        let clients = prefixed && !hosted &&
            (applicationPath == ["business", "access"] || applicationPath == ["бизнес", "доступ"])
        let suffix: [String]
        if prefixed && ["wishes", "желания"].contains(applicationPath.first ?? "") {
            suffix = Array(applicationPath.dropFirst())
        } else if prefixed && applicationPath.count == 1 &&
                    ["store", "магазин", "classifieds", "объявления"].contains(applicationPath[0]) {
            suffix = applicationPath
        } else if clients {
            suffix = []
        } else if !prefixed && path.first == "вишлист" {
            suffix = Array(path.dropFirst())
        } else if hosted && !prefixed {
            suffix = path
        } else {
            return nil
        }
        let aliases = ["раздел": "tab", "публикация": "publication", "источник": "source",
                       "бренд": "brand", "компания": "business", "желание": "wish", "место": "place"]
        var parameters: [String: String] = [:]
        for item in query {
            let name = aliases[item.name] ?? item.name
            guard parameters[name] == nil, let value = item.value?.nonempty,
                  !value.unicodeScalars.contains(where: CharacterSet.controlCharacters.contains) else { return nil }
            parameters[name] = value
        }
        let requestedTab = parameters.removeValue(forKey: "tab")
        let space = requestedTab.flatMap(wishlistSpace)
        guard requestedTab == nil || space != nil else { return nil }
        if clients {
            return parameters.isEmpty ? .wishlist(.init(section: .wishes, space: space, destination: .clients)) : nil
        }
        if suffix.isEmpty {
            let publication = parameters.removeValue(forKey: "publication")
            guard parameters.isEmpty else { return nil }
            switch publication {
            case nil: return .wishlist(.init(section: .wishes, space: space))
            case "calendar", "календарь": return .wishlist(.init(section: .calendar, space: space))
            case "announcements", "публикации": return .wishlist(.init(section: .announcements, space: space))
            default: return nil
            }
        }
        if suffix.count == 3, ["catalog", "каталог"].contains(suffix[0]),
           ["item", "позиция"].contains(suffix[1]), parameters.isEmpty,
           let id = raw.last, NativeCatalogLink.validItemID(id) {
            return .catalog(.init(space: space ?? .products, itemID: id))
        }
        if suffix.count == 2, suffix[0] == "товар", parameters.isEmpty,
           let id = raw.last, NativeCatalogLink.validItemID(id) {
            return .catalog(.init(space: space ?? .products, itemID: id))
        }
        guard suffix.count == 1, let name = suffix.first else { return nil }
        switch name {
        case "catalog", "каталог", "каталог-брендов":
            let source = parameters.removeValue(forKey: "source")
            let brand = parameters.removeValue(forKey: "brand")
            let place = parameters.removeValue(forKey: "place")
            guard parameters.isEmpty else { return nil }
            if name != "каталог-брендов", source == nil || source == "community" || source == "сообщество" {
                guard brand == nil, place == nil else { return nil }
                return .wishlist(.init(section: .feed, space: space ?? .products))
            }
            guard name == "каталог-брендов" || ["brands", "бренды", "ohmywishes"].contains(source ?? "") else { return nil }
            if let brand {
                guard place == nil, brand.utf16.count <= 100 else { return nil }
                return .catalog(.init(space: space ?? .products, brand: brand))
            }
            guard place.map(NativePlaceCatalogRoute.validSlug) != false else { return nil }
            return .wishlist(.init(section: .brands, space: space ?? .products, destination: place.map(NativeWishlistLink.Destination.place)))
        case "offers", "предложения":
            return parameters.isEmpty ? .wishlist(.init(section: .offers, space: space ?? .products)) : nil
        case "sales", "продажи":
            let wish = parameters.removeValue(forKey: "wish")
            guard parameters.isEmpty, wish.map(NativeSharedWishlistRoute.isSegment) != false else { return nil }
            return .wishlist(.init(section: .sales, space: space ?? .products, destination: wish.map(NativeWishlistLink.Destination.sale)))
        case "store", "магазин":
            return parameters.isEmpty ? .wishlist(.init(section: .store, space: space ?? .products)) : nil
        case "listings", "объявления":
            if name == "объявления", prefixed, applicationPath.count == 1 {
                return parameters.isEmpty ? .wishlist(.init(section: .announcements, space: space ?? .products)) : nil
            }
            let seller = parameters.removeValue(forKey: "business")
            guard parameters.isEmpty, seller.map(validSeller) != false else { return nil }
            return .listings(space ?? .products, seller: seller)
        case "orders", "заказы":
            return ordersRoute(query)
        case "classifieds", "публикации":
            return parameters.isEmpty ? .wishlist(.init(section: .announcements, space: space ?? .products)) : nil
        case "календарь":
            return parameters.isEmpty ? .wishlist(.init(section: .calendar, space: space ?? .products)) : nil
        case "business", "бизнес":
            return parameters.isEmpty ? .wishlist(.init(section: .wishes, space: space, destination: .storefront)) : nil
        default:
            guard !prefixed, parameters.isEmpty, let forcedSpace = wishlistSpace(name) else { return nil }
            return .wishlist(.init(section: .wishes, space: forcedSpace))
        }
    }

    private static func ordersRoute(_ query: [URLQueryItem]) -> Self? {
        if query.isEmpty { return .orders(nil) }
        guard query.count == 1, let item = query.first, item.name == "attention",
              let filter = item.value.flatMap(NativeOrderAttention.init(rawValue:)) else { return nil }
        return .orders(filter)
    }

    static func wishlistSpace(_ key: String) -> WishSpace? {
        let spaces = ["товары": "products", "места": "places", "события": "events", "медиа": "media",
                      "еда": "food", "транспорт": "transport", "пространство": "property"]
        return WishSpace(rawValue: spaces[key] ?? key)
    }

    static func validSeller(_ username: String) -> Bool {
        username.range(of: #"^[a-z0-9-]{3,32}$"#, options: .regularExpression) != nil
    }

    private static func planningRoute(_ query: [URLQueryItem], defaultSection: String?) -> Self? {
        let aliases = ["раздел": "tab", "дата": "date", "вид": "view", "список": "space",
                       "заметка": "note", "группа-заметок": "noteGroup", "холст": "canvas"]
        let sections = ["дела": "todo", "календарь": "calendar", "канбан": "kanban", "заметки": "notes", "холст": "canvas"]
        let periods = ["день": "day", "неделя": "week", "месяц": "month", "год": "year", "список": "list"]
        var values: [String: String] = [:]
        for item in query {
            let key = aliases[item.name] ?? item.name
            guard values[key] == nil, let value = item.value, !value.isEmpty else { return nil }
            values[key] = value
        }
        let forced = defaultSection.flatMap { sections[$0] }
        let requested = values.removeValue(forKey: "tab").map { sections[$0] ?? $0 }
        if let forced, let requested, forced != requested { return nil }
        let tab = forced ?? requested ?? "kanban"
        if tab == "notes" {
            let note = values.removeValue(forKey: "note")
            let group = values.removeValue(forKey: "noteGroup")
            guard values.isEmpty,
                  note.map({ UUID(uuidString: $0) != nil }) ?? true,
                  group.map({ UUID(uuidString: $0) != nil }) ?? true else { return nil }
            return .notes(note: note.flatMap(UUID.init(uuidString:)), group: group.flatMap(UUID.init(uuidString:)))
        }
        if tab == "canvas" {
            let id = values.removeValue(forKey: "canvas")
            guard values.isEmpty, id.map(NativeCanvasSummary.validID) != false else { return nil }
            return .canvas(id)
        }
        guard let section = Planner.Section(rawValue: tab) else { return nil }
        let day = section == .kanban ? nil : values.removeValue(forKey: "date")
        let view = section == .calendar ? values.removeValue(forKey: "view") : nil
        let space = values.removeValue(forKey: "space").map { $0 == "основной" ? "main" : $0 }
        let period = view.flatMap { PlanningCalendarPeriod(rawValue: periods[$0] ?? $0) }
        let builtInCalendars = [NativeBookingCalendarRoute.spaceID, NativeCalendarSubscription.spaceID]
        guard values.isEmpty, day.map({ PlanningDateKey.date($0) != nil }) ?? true,
              view == nil || period != nil,
              space.map({ $0 == "main" || (section == .calendar && builtInCalendars.contains($0)) ||
                  UUID(uuidString: $0) != nil }) ?? true else { return nil }
        let normalizedSpace = space.map { UUID(uuidString: $0)?.uuidString.lowercased() ?? $0 }
        return .planning(.init(section: section, day: day, period: period, space: normalizedSpace))
    }
}

struct NativePlatformRouteScreen: View {
    @Environment(\.dismiss) private var dismiss
    @EnvironmentObject private var store: RollappStore
    @Environment(\.nativeAssistantHost) private var assistant
    let route: NativePlatformRoute
    var returnLabel = "Назад к документу"
    let onShellAction: (RollappShellAction) -> Void

    var body: some View {
        screen.environment(\.rollappShellNavigation, onShellAction)
    }

    @ViewBuilder private var screen: some View {
        if case let .signedIn(account) = store.session {
            switch route {
            case let .messenger(conversation):
                NativeMessengerScreen(account: account, initialConversationID: conversation)
            case .assistant:
                if let assistant, assistant.account.id == account.id {
                    NativeAssistantScreen(account: account, workspace: assistant.workspace, navigate: onAssistantAction)
                        .onAppear { assistant.workspace.opened() }
                        .onDisappear { assistant.workspace.closed() }
                } else {
                    unavailable("Ассистент недоступен")
                }
            case let .planning(link):
                NativePlanningFlow(.tasks(link.planningSection, day: link.day, period: link.period, space: link.space),
                                   onAssistantAction: onAssistantAction)
            case let .notes(note, group):
                NativePlanningFlow(.notes(note: note?.uuidString.lowercased(), group: group?.uuidString.lowercased()),
                                   onAssistantAction: onAssistantAction)
            case .privateNotes:
                NativeDiskNoteScreen(accountID: account.id).id(account.id)
            case let .canvas(id):
                NativePlanningFlow(.canvas(id: id), onAssistantAction: onAssistantAction)
            case let .friends(section, sourceSpace):
                FriendsScreen(initialSection: section, sourceSpace: sourceSpace, onShellAction: onShellAction)
            case let .listings(space, seller):
                NativeBusinessListingsScreen(accountID: account.id, space: space, seller: seller)
            case let .catalog(link):
                NativeCatalogScreen(title: link.brand == nil ? "Лента" : "Каталог бренда", space: link.space,
                                    brand: link.brand, initialItemID: link.itemID)
            case let .wishlist(link):
                wishlist(link, account: account)
            case let .sphere(link):
                if let owner = link.owner,
                   owner.caseInsensitiveCompare(account.username) != .orderedSame,
                   owner.caseInsensitiveCompare(account.address) != .orderedSame {
                    NativeBusinessGrantScreen(link: link, owner: owner, accountID: account.id).id(account.id)
                } else if account.canOpenSphere(link.sphere.id),
                          link.page == .content || account.accountType == "personal" {
                    WishlistScreen(account: account, initialSphere: link, returnLabel: returnLabel, returnToSource: { dismiss() })
                        .id(account.id)
                } else {
                    unavailable("Нет доступа к разделу")
                }
            case let .wallet(section):
                NativeWalletScreen(initialSection: section)
            case let .orders(filter):
                NativeOrdersScreen(initialFilter: filter)
            case .memberNumber:
                if account.accountType == "personal" {
                    NativeMemberNumberScreen(accountID: account.id, backLabel: returnLabel) {
                        dismiss()
                        onShellAction(.home)
                    }
                    .id(account.id)
                } else {
                    unavailable("Номер участника доступен личным аккаунтам")
                }
            }
        } else {
            unavailable("Требуется вход в Rollapp")
        }
    }

    @ViewBuilder private func wishlist(_ link: NativeWishlistLink, account: RollappAccount) -> some View {
        let fallback = account.sellerSpace.flatMap(WishSpace.init(rawValue:)) ?? .products
        let space = link.destination == .storefront ? fallback : link.space ?? fallback
        if link.destination == .clients && account.accountType != "business" {
            unavailable("Нет доступа к разделу")
        } else if account.accountType == "business", link.destination != .clients,
                  [.wishes, .calendar, .announcements].contains(link.section) {
            let publication = link.section == .wishes ? nil : link.section
            NavigationStack {
                PublicWishlistScreen(address: account.address, initialSpace: space, initialPublication: publication,
                                     close: { dismiss() }, returnLabel: returnLabel, onShellAction: onShellAction)
            }
        } else {
            WishlistScreen(account: account, initialWishlist: link, returnLabel: returnLabel, returnToSource: { dismiss() }).id(account.id)
        }
    }

    private func onAssistantAction(_ action: NativeAssistantDestination) {
        onShellAction(.assistant(action))
    }

    private func unavailable(_ title: String) -> some View {
        ContentUnavailableView {
            Label(title, systemImage: "lock")
        } actions: {
            Button("Закрыть") { dismiss() }.buttonStyle(RollappPageActionStyle())
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(RollappStyle.background.ignoresSafeArea())
    }
}
