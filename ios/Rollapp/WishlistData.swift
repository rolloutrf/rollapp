import Foundation

struct RollappAccount: Decodable, Identifiable {
    let id: String
    let name: String
    let username: String
    let profileSlug: String?
    let avatarUrl: String?
    let bio: String?
    let birthday: String?
    var memberNumber: String?
    var moodLevel: Int?
    var publicMood: Int?
    let accountType: String?
    let businessCategory: String?
    let sellerSpace: String?
    let enabledSpheres: [String]?
    let enabledPlanningSections: [String]?
    let canDiscoverSpheres: Bool?
    let canInvite: Bool?
    let canViewTelegramWaitlist: Bool?
    let hasYandex: Bool?
    let diskProfile: Bool?
    let wishlistLinks: [String: String]?
    let friendMapLocationEnabled: Bool?
    let notificationsEnabled: Bool?
    let previewSubscriptionNotifications: Bool?

    var address: String { profileSlug ?? username }

    func canOpenSphere(_ id: String) -> Bool {
        if id == "wishlist" { return true }
        guard accountType != "business" else { return false }
        return enabledSpheres?.contains(id) ?? (canDiscoverSpheres == true)
    }

    func canOpenPlanningSection(_ id: String) -> Bool {
        enabledPlanningSections?.contains(id) ?? false
    }

    var canOpenPlanning: Bool {
        ["notes", "kanban", "calendar", "todo", "canvas"].contains(where: canOpenPlanningSection)
    }

    func manages(_ space: WishSpace) -> Bool {
        accountType == "business" && businessCategory == "seller" &&
            (sellerSpace == nil || sellerSpace == space.rawValue)
    }

    func canManageSales(in space: WishSpace) -> Bool {
        accountType == "personal" || manages(space)
    }
}

enum WishSpace: String, CaseIterable, Identifiable, Decodable {
    case products, places, events, media, food, transport, property
    var id: Self { self }
    var supportsWishSaleLinks: Bool { self == .products || self == .transport || self == .property }
    var title: String {
        switch self {
        case .products: "Товары"
        case .places: "Места"
        case .events: "События"
        case .media: "Медиа"
        case .food: "Еда"
        case .transport: "Транспорт"
        case .property: "Пространство"
        }
    }
    var symbol: String {
        switch self {
        case .products: "bag"
        case .places: "mappin"
        case .events: "calendar"
        case .media: "film"
        case .food: "fork.knife"
        case .transport: "car"
        case .property: "house"
        }
    }
}

enum WishlistSection: String, CaseIterable, Identifiable {
    case wishes, feed, brands, store, offers, sales, calendar, announcements

    var id: Self { self }

    var title: String {
        switch self {
        case .wishes: "Вишлист"
        case .feed: "Лента"
        case .brands: "Каталог брендов"
        case .store: "Магазин"
        case .offers: "Предложения"
        case .sales: "Мои продажи"
        case .calendar: "Календарь"
        case .announcements: "Доска объявлений"
        }
    }

    var symbol: String {
        switch self {
        case .wishes: "gift"
        case .feed: "newspaper"
        case .brands: "bag"
        case .store: "storefront"
        case .offers: "paperplane"
        case .sales: "tag"
        case .calendar: "calendar"
        case .announcements: "megaphone"
        }
    }

    static func visible(for account: RollappAccount, in space: WishSpace) -> [Self] {
        allCases.filter { section in
            switch section {
            case .store: space == .products
            case .sales: space.supportsWishSaleLinks && account.canManageSales(in: space)
            case .calendar: !account.username.isEmpty
            case .announcements: space == .products && !account.username.isEmpty
            default: true
            }
        }
    }
}

struct RollappWish: Decodable, Identifiable {
    let id: String
    let title: String
    let description: String?
    let url: String?
    let imageUrl: String?
    let previewImageUrl: String?
    let price: Double?
    let currency: String?
    let priority: Int?
    var privacy: String?
    let eventDate: String?
    let space: String?
    var listIds: [String]?
    let allowMultiple: Bool?
    let shareToken: String?
    let vehicleMake: String?
    let vehicleModel: String?
    let fundraisingUrl: String?
    let participants: [NativeWishParticipant]?
    let sale: Sale?
    var status: String
    var reservationCount: Int?
    var reservedByMe: Bool?
    var likedByMe: Bool?
    let sharedBy: RollappAccount?

    struct Sale: Decodable { let active: Bool? }

    var isFulfilled: Bool { status == "fulfilled" }
    var isSold: Bool { status == "sold" }
    var isCompleted: Bool { isFulfilled || isSold }
    var category: WishSpace? { space.flatMap(WishSpace.init(rawValue:)) }
    func resolvedSpace(in lists: [WishListInfo]) -> WishSpace {
        category ?? (listIds ?? []).lazy.compactMap { id in
            lists.first { $0.id == id && !$0.isGeneral }?.category
        }.first ?? .products
    }
    var cover: URL? { RollappURL.link(imageUrl?.nonempty ?? previewImageUrl) }
    var snippetCover: URL? { NativeWishMediaLink.cover(cover, source: url) }
    var snippetDate: String? { NativeWishMediaLink.calendarDate(eventDate) }

    func fulfillmentStatus(in space: WishSpace) -> NativeWishFulfillmentStatus? {
        if isSold { return .sold }
        guard isFulfilled else { return nil }
        return space.supportsWishSaleLinks && sale?.active == true ? .selling : .fulfilled
    }

    func repeatDraft(in space: WishSpace) -> WishDraft {
        WishDraft(title: title, description: description ?? "", url: url ?? "", price: price,
            currency: currency ?? "RUB", privacy: privacy ?? "inherit", space: space.rawValue,
            listIds: listIds ?? [], imageUrl: imageUrl, fundraisingUrl: fundraisingUrl,
            vehicleMake: vehicleMake, vehicleModel: vehicleModel, allowMultiple: allowMultiple,
            eventDate: eventDate, updatesEventDate: true, priority: priority)
    }

    var priceText: String? {
        guard let price else { return nil }
        let code = currency ?? "RUB"
        let digits = price.rounded() == price ? 0 : 2
        return price.formatted(.currency(code: code).precision(.fractionLength(digits)).locale(Locale(identifier: "ru_RU")))
    }
}

enum NativeWishFulfillmentStatus {
    case fulfilled, selling, sold

    var title: String { self == .selling ? "Продаю" : self == .sold ? "Продано" : "Исполнено" }
    var symbol: String { self == .selling ? "tag" : "checkmark" }
}

enum NativeWishMediaLink {
    private static let youtubeHosts: Set<String> = [
        "youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com",
        "youtube-nocookie.com", "www.youtube-nocookie.com", "m.youtube-nocookie.com", "music.youtube-nocookie.com"
    ]
    private static let vkHosts: Set<String> = ["vk.com", "www.vk.com", "m.vk.com", "vkvideo.ru", "www.vkvideo.ru"]
    private static let reservedTelegramPaths: Set<String> = [
        "addlist", "addstickers", "boost", "c", "contact", "faq", "invoice", "joinchat", "login", "proxy",
        "setlanguage", "share", "socks"
    ]

    static func isVideo(_ source: String?) -> Bool {
        guard let url = RollappURL.link(source, allowHTTP: true), let host = url.host?.lowercased() else { return false }
        if youtubeID(url) != nil { return true }
        guard vkHosts.contains(host) else { return false }
        let query = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []
        if url.path.lowercased().hasSuffix("/video_ext.php") {
            let owner = query.first { $0.name == "oid" }?.value ?? ""
            let id = query.first { $0.name == "id" }?.value ?? ""
            return (owner + "_" + id).range(of: #"\A-?\d+_\d+\z"#, options: .regularExpression) != nil
        }
        let path = #"(?:^|/)video-?\d+_\d+(?:/|$)"#
        return url.path.range(of: path, options: [.regularExpression, .caseInsensitive]) != nil ||
            (query.first { $0.name == "z" }?.value?.range(of: #"\Avideo-?\d+_\d+(?:/|$)"#,
                options: [.regularExpression, .caseInsensitive]) != nil)
    }

    static func telegramChannel(_ source: String?) -> URL? {
        guard let url = RollappURL.link(source, allowHTTP: true), url.port == nil,
              let host = url.host?.lowercased(), ["t.me", "www.t.me", "telegram.me", "www.telegram.me"].contains(host) else { return nil }
        let path = url.path.split(separator: "/")
        let channel = path.first?.lowercased() == "s" ? path.dropFirst() : path[...]
        guard channel.count == 1, let handle = channel.first,
              handle.range(of: #"\A[a-zA-Z0-9_]{5,32}\z"#, options: .regularExpression) != nil,
              !reservedTelegramPaths.contains(handle.lowercased()) else { return nil }
        return URL(string: "https://t.me/" + handle)
    }

    static func merchantAddress(_ source: String?) -> URL? {
        guard let url = RollappURL.link(source, allowHTTP: true), let host = url.host?.lowercased(),
              host != "ohmywishes.com", !host.hasSuffix(".ohmywishes.com"),
              var address = URLComponents(url: url, resolvingAgainstBaseURL: false) else { return nil }
        if let items = address.queryItems {
            let rejected = Set(items.filter { ($0.name + " " + ($0.value ?? "")).localizedCaseInsensitiveContains("ohmywishes") }.map(\.name))
            let retained = items.filter { !rejected.contains($0.name) }
            address.queryItems = retained.isEmpty ? nil : retained
        }
        if address.fragment?.localizedCaseInsensitiveContains("ohmywishes") == true { address.fragment = nil }
        return address.url
    }

    private static func isTelegramAvatar(_ image: URL) -> Bool {
        guard image.scheme?.lowercased() == "https", image.user == nil, image.password == nil,
              image.port == nil, let host = image.host?.lowercased() else { return false }
        if host == "t.me" {
            return image.path.range(of: #"\A/i/userpic/320/[A-Za-z0-9_]{5,32}\.jpg\z"#,
                                    options: .regularExpression) != nil
        }
        return image.path.hasPrefix("/file/") &&
            host.range(of: #"\A(?:cdn\d*\.)?(?:telesco\.pe|cdn-telegram\.org)\z"#,
                       options: .regularExpression) != nil
    }

    static func cover(_ stored: URL?, source: String?) -> URL? {
        if let channel = telegramChannel(source), stored.map(isTelegramAvatar) != false {
            return RollappURL.page("api/media/telegram-avatar/" + channel.lastPathComponent.lowercased())
        }
        if let stored {
            guard ["i.ytimg.com", "img.youtube.com"].contains(stored.host?.lowercased() ?? ""), stored.port == nil,
                  stored.path.range(of: #"\A/vi(?:_webp)?/[A-Za-z0-9_-]{11}/(?:[0-3]|default|mqdefault|hqdefault|sddefault|maxresdefault)\.(?:jpg|webp)\z"#,
                    options: .regularExpression) != nil else { return stored }
            return RollappURL.page("api/media/youtube-thumbnail/" + stored.path.split(separator: "/")[1])
        }
        guard let url = RollappURL.link(source, allowHTTP: true) else { return nil }
        return youtubeID(url).map { RollappURL.page("api/media/youtube-thumbnail/" + $0) }
    }

    static func calendarDate(_ value: String?) -> String? {
        guard let value else { return nil }
        let day = value.prefix(10)
        guard day.count == 10,
              day.range(of: #"\A[0-9]{4}-[0-9]{2}-[0-9]{2}\z"#, options: .regularExpression) != nil else { return nil }
        return day.split(separator: "-").reversed().joined(separator: ".")
    }

    private static func youtubeID(_ url: URL) -> String? {
        let parts = url.path.split(separator: "/")
        let candidate: String?
        if url.host?.lowercased() == "youtu.be" {
            candidate = parts.first.map(String.init)
        } else {
            guard youtubeHosts.contains(url.host?.lowercased() ?? "") else { return nil }
            let section = parts.first?.lowercased() ?? ""
            if section == "watch" {
                candidate = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.first { $0.name == "v" }?.value
            } else if ["shorts", "embed", "live", "v"].contains(section) {
                candidate = parts.dropFirst().first.map(String.init)
            } else { return nil }
        }
        guard let candidate, candidate.range(of: #"\A[A-Za-z0-9_-]{11}\z"#, options: .regularExpression) != nil else { return nil }
        return candidate
    }
}

struct WishListInfo: Decodable, Identifiable {
    let id: String
    let title: String
    let description: String?
    let privacy: String
    let shareToken: String?
    let space: String?

    var category: WishSpace { space.flatMap(WishSpace.init(rawValue:)) ?? .products }
    var isGeneral: Bool { title == "Мои желания" && description == "Всё, чему я буду рад" }
}

struct WishGroupInfo: Decodable, Identifiable {
    let id: String
    let listId: String
    let space: String?
    var title: String?
    var wishIds: [String]

    var name: String { title?.nonempty ?? "Группа" }
}

enum NativeWishGroupMutation {
    case create(listID: String, space: WishSpace, wishIDs: [String])
    case add(WishGroupInfo, wishID: String)
    case rename(WishGroupInfo, title: String)
    case move(WishGroupInfo, targetID: String)
    case remove(WishGroupInfo, wishID: String)
    case disband(WishGroupInfo)

    var group: WishGroupInfo? {
        switch self {
        case .create: nil
        case let .add(group, _), let .rename(group, _), let .move(group, _),
             let .remove(group, _), let .disband(group): group
        }
    }

    func request() throws -> (path: String, method: String, body: Data?) {
        let listID: String
        if case let .create(id, _, _) = self { listID = id }
        else if let group { listID = group.listId }
        else { throw RollappAPIError.invalidResponse }
        var segments = [listID]
        if let group { segments.append(group.id) }
        if case let .remove(_, wishID) = self { segments.append(wishID) }
        guard segments.allSatisfy(NativeSharedWishlistRoute.isSegment) else { throw RollappAPIError.invalidResponse }
        let base = "/api/lists/\(listID)/groups"
        let path = group.map { base + "/" + $0.id } ?? base
        let encoder = JSONEncoder()
        switch self {
        case let .create(_, space, wishIDs):
            struct Fields: Encodable { let space: String; let wishIds: [String] }
            return (path, "POST", try encoder.encode(Fields(space: space.rawValue, wishIds: wishIDs)))
        case let .add(_, wishID):
            return (path + "/wishes", "POST", try encoder.encode(["wishId": wishID]))
        case let .rename(_, title):
            return (path, "PATCH", try encoder.encode(["title": title]))
        case let .move(_, targetID):
            return (path + "/move", "POST", try encoder.encode(["targetListId": targetID]))
        case let .remove(_, wishID):
            return (path + "/wishes/" + wishID, "DELETE", nil)
        case .disband:
            return (path, "DELETE", nil)
        }
    }

    func canApply(to board: WishBoard) -> Bool {
        let groups = board.groups ?? []
        if let group, !groups.contains(where: { $0.id == group.id && $0.listId == group.listId }) { return false }
        switch self {
        case let .create(listID, space, wishIDs):
            let ids = Set(wishIDs)
            return (1...2).contains(ids.count) && ids.count == wishIDs.count && board.lists.contains { $0.id == listID }
                && wishIDs.allSatisfy(board.ownsWish) && !groups.contains {
                $0.listId == listID && $0.space == space.rawValue && !ids.isDisjoint(with: $0.wishIds)
            }
        case let .add(group, wishID):
            return board.ownsWish(wishID) && !groups.contains {
                $0.listId == group.listId && $0.space == group.space && $0.wishIds.contains(wishID)
            }
        case let .rename(_, title):
            return !title.trimmed.isEmpty && title.utf16.count <= 60
        case let .move(group, targetID):
            return targetID != group.listId && board.lists.contains { $0.id == targetID }
        case let .remove(group, wishID):
            return board.ownsWish(wishID) && groups.contains { $0.id == group.id && $0.wishIds.contains(wishID) }
        case .disband:
            return true
        }
    }

    func isApplied(to latest: WishBoard, from original: WishBoard) -> Bool {
        let groups = latest.groups ?? []
        let current = group.flatMap { group in groups.first { $0.id == group.id } }
        switch self {
        case let .create(listID, space, wishIDs):
            return groups.contains { item in
                item.listId == listID && item.space == space.rawValue && Set(item.wishIds) == Set(wishIDs)
                    && original.groups?.contains(where: { $0.id == item.id }) != true
            }
        case let .add(group, wishID):
            return current?.listId == group.listId && current?.wishIds.contains(wishID) == true
        case let .rename(group, title):
            return current?.listId == group.listId && current?.title == title
        case let .move(_, targetID):
            return current?.listId == targetID
        case let .remove(_, wishID):
            return current?.wishIds.contains(wishID) != true
        case .disband:
            return current == nil
        }
    }
}

struct NativeWishGroupReply: Decodable {
    struct Group: Decodable {
        let id: String
        let title: String?
        let listId: String?
        let space: String?
        let wishIds: [String]?

        var complete: WishGroupInfo? {
            guard let listId, let wishIds, !wishIds.isEmpty else { return nil }
            return .init(id: id, listId: listId, space: space, title: title, wishIds: wishIds)
        }
    }

    let group: Group?
    let ok: Bool?
    let wishId: String?
    let dissolved: Bool?
    let sourceListId: String?
    let targetListId: String?
    let removedFromSourceWishIds: [String]?
}

struct WishBoard: Decodable {
    var lists: [WishListInfo]
    var wishes: [RollappWish]
    var groups: [WishGroupInfo]?
    var sharedWishes: [RollappWish]?

    func ownsWish(_ id: String) -> Bool { wishes.contains { $0.id == id && $0.sharedBy == nil } }

    mutating func retireWishFromGroups(_ id: String, keeping listIDs: [String] = []) {
        guard let groups else { return }
        let retained = Set(listIDs)
        self.groups = groups.compactMap { group in
            guard !retained.contains(group.listId), group.wishIds.contains(id) else { return group }
            var remaining = group
            remaining.wishIds.removeAll { $0 == id }
            return remaining.wishIds.isEmpty ? nil : remaining
        }
    }

    var ownedWishOrder: [String] { wishes.filter { $0.sharedBy == nil }.map(\.id) }

    mutating func applyWishOrder(_ order: [String]) {
        let byID = Dictionary(wishes.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        let knownOrder = order.compactMap { byID[$0] }
        let ids = Set(knownOrder.map(\.id))
        var sorted = knownOrder.makeIterator()
        wishes = wishes.map { ids.contains($0.id) ? sorted.next() ?? $0 : $0 }
    }

    mutating func applyGroupChange(_ mutation: NativeWishGroupMutation, reply: NativeWishGroupReply) throws {
        let oldGroup = mutation.group.flatMap { source in groups?.first { $0.id == source.id } }
        switch mutation {
        case let .create(listID, space, wishIDs):
            guard let group = reply.group?.complete, group.listId == listID, group.space == space.rawValue,
                  Set(group.wishIds) == Set(wishIDs) else { throw RollappAPIError.invalidResponse }
            linkWishes(group.wishIds, to: group.listId)
            replaceGroup(group, id: group.id)
        case let .add(_, wishID):
            guard var group = oldGroup, reply.wishId == wishID else { throw RollappAPIError.invalidResponse }
            if !group.wishIds.contains(wishID) { group.wishIds.append(wishID) }
            linkWishes([wishID], to: group.listId)
            replaceGroup(group, id: group.id)
        case .rename:
            guard var group = oldGroup, reply.group?.id == group.id, let title = reply.group?.title else {
                throw RollappAPIError.invalidResponse
            }
            group.title = title
            replaceGroup(group, id: group.id)
        case let .move(source, targetID):
            guard let group = reply.group?.complete, group.id == source.id, group.listId == targetID,
                  reply.sourceListId == source.listId, reply.targetListId == targetID,
                  let removed = reply.removedFromSourceWishIds, Set(removed).isSubset(of: Set(group.wishIds)) else {
                throw RollappAPIError.invalidResponse
            }
            linkWishes(group.wishIds, to: targetID)
            let removedIDs = Set(removed)
            for index in wishes.indices where removedIDs.contains(wishes[index].id) {
                wishes[index].listIds?.removeAll { $0 == source.listId }
            }
            replaceGroup(group, id: group.id)
        case let .remove(source, wishID):
            guard reply.ok == true, reply.wishId == wishID else { throw RollappAPIError.invalidResponse }
            let remaining = reply.group?.complete
            if reply.dissolved != true {
                guard let remaining, remaining.id == source.id, remaining.listId == source.listId,
                      !remaining.wishIds.contains(wishID) else { throw RollappAPIError.invalidResponse }
            }
            replaceGroup(reply.dissolved == true ? nil : remaining, id: source.id)
        case let .disband(group):
            guard reply.ok == true else { throw RollappAPIError.invalidResponse }
            replaceGroup(nil, id: group.id)
        }
    }

    private mutating func replaceGroup(_ group: WishGroupInfo?, id: String) {
        var current = groups ?? []
        if let index = current.firstIndex(where: { $0.id == id }) {
            if let group { current[index] = group }
            else { current.remove(at: index) }
        } else if let group {
            current.append(group)
        }
        groups = current
    }

    private mutating func linkWishes(_ ids: [String], to listID: String) {
        let members = Set(ids)
        for index in wishes.indices where members.contains(wishes[index].id) {
            let lists = wishes[index].listIds ?? []
            if !lists.contains(listID) { wishes[index].listIds = lists + [listID] }
        }
    }

    mutating func removeList(_ list: WishListInfo, fallbackID: String) {
        lists.removeAll { $0.id == list.id }
        groups?.removeAll { $0.listId == list.id }
        for index in wishes.indices {
            guard let memberships = wishes[index].listIds, memberships.contains(list.id) else { continue }
            let remaining = memberships.filter { $0 != list.id }
            wishes[index].listIds = remaining.isEmpty ? [fallbackID] : remaining
            if remaining.isEmpty && list.privacy != "public" { wishes[index].privacy = "private" }
        }
    }

    func selection(space: WishSpace, requested: String?) -> WishBoardSelection {
        let collections = lists.filter { !$0.isGeneral }
        let listIDs = Set(collections.map(\.id))
        var categoryLists = collections.filter { $0.category == space }
        if let first = categoryLists.firstIndex(where: { $0.title.trimmed.lowercased() == "лайфстайл" }) {
            categoryLists.insert(categoryLists.remove(at: first), at: 0)
        }
        let categoryIDs = Set(categoryLists.map(\.id))
        let inSpace = wishes.filter { wish in
            let ids = Set(wish.listIds ?? [])
            if let category = wish.category {
                return category == space || !ids.isDisjoint(with: categoryIDs)
            }
            return ids.isDisjoint(with: listIDs) ? space == .products : !ids.isDisjoint(with: categoryIDs)
        }
        let unsorted = inSpace.filter { Set($0.listIds ?? []).isDisjoint(with: listIDs) }
        let tiles = (unsorted.isEmpty ? [] : [WishBoardSelection.Tile(list: nil, wishes: unsorted)]) +
            categoryLists.map { list in
                .init(list: list, wishes: inSpace.filter { ($0.listIds ?? []).contains(list.id) })
            }
        let tile = tiles.first { $0.id == requested } ?? tiles.first
        let contents = tile?.wishes ?? []
        let groupList = tile?.list?.id ?? lists.first(where: \.isGeneral)?.id
        let validGroups = (groups ?? []).filter {
            $0.listId == groupList && (tile?.list != nil || $0.space == space.rawValue)
        }
        return .init(tiles: tiles, tile: tile, entries: WishBoardSelection.entries(wishes: contents, groups: validGroups),
                     shared: (sharedWishes ?? []).filter { ($0.category ?? .products) == space })
    }
}

struct WishBoardSelection {
    static func entries(wishes: [RollappWish], groups: [WishGroupInfo]) -> [Entry] {
        let groupsByWish = groups.reduce(into: [String: WishGroupInfo]()) { result, group in
            for id in group.wishIds where result[id] == nil { result[id] = group }
        }
        var insertedGroups = Set<String>()
        return wishes.compactMap { wish in
            guard let group = groupsByWish[wish.id] else { return .wish(wish) }
            guard insertedGroups.insert(group.id).inserted else { return nil }
            return .group(group, wishes.filter { groupsByWish[$0.id]?.id == group.id })
        }
    }

    struct Tile: Identifiable {
        let list: WishListInfo?
        let wishes: [RollappWish]
        var id: String { list?.id ?? "all" }
        var title: String { list?.title ?? "Не отсортированные" }
    }
    enum Entry: Identifiable {
        case wish(RollappWish)
        case group(WishGroupInfo, [RollappWish])
        var id: String {
            switch self {
            case let .wish(wish): "wish/" + wish.id
            case let .group(group, _): "group/" + group.id
            }
        }

        var orderItem: NativeWishOrderScope.Item? {
            switch self {
            case let .wish(wish):
                return wish.sharedBy == nil ? .init(id: id, wishIDs: [wish.id], isGroup: false) : nil
            case let .group(group, wishes):
                guard !wishes.isEmpty, wishes.allSatisfy({ $0.sharedBy == nil }),
                      Set(group.wishIds) == Set(wishes.map(\.id)) else { return nil }
                return .init(id: id, wishIDs: wishes.map(\.id), isGroup: true)
            }
        }
    }
    let tiles: [Tile]
    let tile: Tile?
    let entries: [Entry]
    let shared: [RollappWish]
}

struct NativeWishOrderScope: Equatable {
    struct Item: Equatable {
        let id: String
        let wishIDs: [String]
        let isGroup: Bool
    }

    let space: WishSpace
    let selectedID: String
    let groupID: String?
    let items: [Item]

    func matches(_ board: WishBoard) -> Bool {
        let selected = board.selection(space: space, requested: selectedID)
        guard selected.tile?.id == selectedID else { return false }
        let entries: [WishBoardSelection.Entry]
        if let groupID {
            guard case let .group(_, wishes)? = selected.entries.first(where: { $0.id == "group/" + groupID }) else {
                return false
            }
            entries = wishes.map(WishBoardSelection.Entry.wish)
        } else {
            entries = selected.entries
        }
        let visible = Set(items.map(\.id))
        return entries.compactMap(\.orderItem).filter { visible.contains($0.id) } == items
    }

    func order(_ current: [String], moving sourceID: String, beside targetID: String, after: Bool) -> [String]? {
        guard canMove(sourceID, beside: targetID, after: after),
              let source = items.first(where: { $0.id == sourceID }),
              let target = items.first(where: { $0.id == targetID }) else { return nil }

        if !source.isGroup && !target.isGroup {
            let movable = Set(items.flatMap(\.wishIDs))
            var subset = current.filter { movable.contains($0) && $0 != source.wishIDs[0] }
            guard let index = subset.firstIndex(of: target.wishIDs[0]) else { return nil }
            subset.insert(source.wishIDs[0], at: index + (after ? 1 : 0))
            var ordered = subset.makeIterator()
            return current.map { movable.contains($0) ? ordered.next() ?? $0 : $0 }
        }

        // Each of the two affected groups occupies its first member's slot,
        // even when its members were interleaved in the persisted order.
        let sourceIDs = Set(source.wishIDs), targetIDs = Set(target.wishIDs)
        guard sourceIDs.isDisjoint(with: targetIDs) else { return nil }
        let sourceBlock = current.filter(sourceIDs.contains), targetBlock = current.filter(targetIDs.contains)
        guard !sourceBlock.isEmpty, let targetFirst = targetBlock.first else { return nil }
        return current.flatMap { id in
            if id == targetFirst { return after ? targetBlock + sourceBlock : sourceBlock + targetBlock }
            if sourceIDs.contains(id) || targetIDs.contains(id) { return [] }
            return [id]
        }
    }

    func canMove(_ sourceID: String, beside targetID: String, after: Bool) -> Bool {
        guard let from = items.firstIndex(where: { $0.id == sourceID }),
              let to = items.firstIndex(where: { $0.id == targetID }), from != to else { return false }
        return abs(from - to) > 1 || (after ? from < to : from > to)
    }
}

struct WishDraft: Encodable {
    let title: String
    let description: String
    let url: String
    let price: Double?
    let currency: String
    let privacy: String
    let space: String?
    let listIds: [String]?
    var imageUrl: String? = nil
    var fundraisingUrl: String? = nil
    var vehicleMake: String? = nil
    var vehicleModel: String? = nil
    var allowMultiple: Bool? = nil
    var eventDate: String? = nil
    var updatesEventDate = false
    var participantIds: [String]? = nil
    var participantChanges: NativeWishParticipantChanges? = nil
    var priority: Int? = nil

    enum CodingKeys: String, CodingKey {
        case title, description, url, price, currency, privacy, space, listIds, imageUrl
        case fundraisingUrl, vehicleMake, vehicleModel, allowMultiple, eventDate, participantIds, participantChanges, priority
    }

    func encode(to encoder: Encoder) throws {
        var fields = encoder.container(keyedBy: CodingKeys.self)
        try fields.encode(title, forKey: .title)
        try fields.encode(description, forKey: .description)
        try fields.encode(url, forKey: .url)
        try fields.encode(price, forKey: .price)
        try fields.encode(currency, forKey: .currency)
        try fields.encode(privacy, forKey: .privacy)
        try fields.encodeIfPresent(space, forKey: .space)
        try fields.encodeIfPresent(listIds, forKey: .listIds)
        try fields.encodeIfPresent(imageUrl, forKey: .imageUrl)
        try fields.encodeIfPresent(fundraisingUrl, forKey: .fundraisingUrl)
        try fields.encodeIfPresent(vehicleMake, forKey: .vehicleMake)
        try fields.encodeIfPresent(vehicleModel, forKey: .vehicleModel)
        try fields.encodeIfPresent(allowMultiple, forKey: .allowMultiple)
        if updatesEventDate { try fields.encode(eventDate, forKey: .eventDate) }
        try fields.encodeIfPresent(participantIds, forKey: .participantIds)
        try fields.encodeIfPresent(participantChanges, forKey: .participantChanges)
        try fields.encodeIfPresent(priority, forKey: .priority)
    }
}

struct NativeWishDetailsChanges: Encodable {
    var listIds: [String]?
    var privacy: String?
}

struct NativeWishParticipantChanges: Encodable {
    let add: [String]
    let remove: [String]
}

struct NativeWishParticipant: Decodable, Identifiable {
    let id: String
    let name: String
    let username: String
}

struct WishListDraft: Encodable {
    let title: String
    let description: String
    let privacy: String
    let space: String?
}

extension String {
    var trimmed: String { trimmingCharacters(in: .whitespacesAndNewlines) }
    var nonempty: String? { trimmed.isEmpty ? nil : trimmed }
}

func wishCountLabel(_ count: Int) -> String {
    let last = count % 10
    let lastTwo = count % 100
    if last == 1 && lastTwo != 11 { return "\(count) желание" }
    if (2...4).contains(last) && !(12...14).contains(lastTwo) { return "\(count) желания" }
    return "\(count) желаний"
}

enum FriendScope: String, CaseIterable, Identifiable {
    case subscriptions, followers, discover

    var id: Self { self }

    var title: String {
        switch self {
        case .subscriptions: "Подписки"
        case .followers: "Подписчики"
        case .discover: "Найти друзей"
        }
    }

    var searchPrompt: String {
        switch self {
        case .subscriptions: "Поиск по подпискам"
        case .followers: "Поиск по подписчикам"
        case .discover: "Имя или @профиль"
        }
    }

    var emptyTitle: String {
        switch self {
        case .subscriptions: "Подписок пока нет"
        case .followers: "Подписчиков пока нет"
        case .discover: "Никого не нашли"
        }
    }

    var emptyMessage: String {
        switch self {
        case .subscriptions: "Найдите близких и подпишитесь на их желания."
        case .followers: "Когда кто-то подпишется на вас, он появится здесь."
        case .discover: "Попробуйте изменить имя или адрес профиля."
        }
    }

    var symbol: String {
        switch self {
        case .subscriptions: "person.2"
        case .followers: "person.crop.circle"
        case .discover: "person.badge.plus"
        }
    }
}

struct RollappPerson: Decodable, Identifiable {
    let id: String
    let name: String
    let username: String
    let profileSlug: String?
    let avatarUrl: String?
    let wishCount: Int
    let isFollowing: Bool
    let isFollower: Bool

    var address: String { profileSlug ?? username }
}

struct RollappPublicProfile: Decodable {
    let profile: RollappAccount
    var board: WishBoard
    let isOwner: Bool
    let isFollowing: Bool
    let canSendWishlistOffer: Bool
    let followersCount: Int?
    let followingCount: Int?

    init(from decoder: Decoder) throws {
        let values = try decoder.container(keyedBy: CodingKeys.self)
        profile = try values.decode(RollappAccount.self, forKey: .profile)
        isOwner = try values.decode(Bool.self, forKey: .isOwner)
        isFollowing = try values.decode(Bool.self, forKey: .isFollowing)
        followersCount = try values.decodeIfPresent(Int.self, forKey: .followersCount)
        followingCount = try values.decodeIfPresent(Int.self, forKey: .followingCount)
        canSendWishlistOffer = try values.decodeIfPresent(Bool.self, forKey: .canSendWishlistOffer) ?? false
        board = try WishBoard(from: decoder)
    }

    private enum CodingKeys: String, CodingKey { case profile, isOwner, isFollowing, followersCount, followingCount, canSendWishlistOffer }
}
