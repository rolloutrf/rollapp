import Foundation

struct MacWish: Decodable, Identifiable {
    let id: String
    let title: String
    let description: String?
    let url: String?
    let status: String
    let space: String?
    let listIds: [String]?
    let price: Decimal?
    let currency: String?
    let privacy: String?
    let eventDate: String?
    let fundraisingUrl: String?
    let imageUrl: String?
    let previewImageUrl: String?
    let sale: Sale?

    struct Sale: Decodable { let active: Bool? }

    var cover: String? { [imageUrl, previewImageUrl].compactMap { $0 }.first { !$0.isEmpty } }

    var badge: String? {
        switch status {
        case "sold": "Продано"
        case "fulfilled": sale?.active == true ? "Продаю" : "Исполнено"
        default: nil
        }
    }

    var priceLabel: String? {
        price.map {
            $0.formatted(.currency(code: currency ?? "RUB").precision(.fractionLength(0...2)).locale(Locale(identifier: "ru_RU")))
        }
    }
}

enum MacWishSpace: String, CaseIterable, Decodable, Identifiable {
    case products, places, events, media, food, transport, property
    var id: Self { self }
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

    var publicPath: String {
        switch self {
        case .products: "товары"
        case .places: "места"
        case .events: "события"
        case .media: "медиа"
        case .food: "еда"
        case .transport: "транспорт"
        case .property: "пространство"
        }
    }
}

struct MacWishList: Decodable, Identifiable {
    let id: String
    let title: String
    let description: String?
    let space: String?
    let privacy: String?

    var isGeneral: Bool { title == "Мои желания" && description == "Всё, чему я буду рад" }
    var category: MacWishSpace { space.flatMap(MacWishSpace.init(rawValue:)) ?? .products }
}

enum MacWishListVisibility: String, CaseIterable, Identifiable {
    case `private`, link, followers, `public`
    var id: Self { self }
    var title: String {
        switch self {
        case .private: "Только я"
        case .link: "По ссылке"
        case .followers: "Подписчики"
        case .public: "Все"
        }
    }
}

struct MacWishlist: Decodable {
    let wishes: [MacWish]
    let lists: [MacWishList]
    let groups: [MacWishGroup]?

    enum Entry: Identifiable {
        case wish(MacWish)
        case group(MacWishGroup, [MacWish])

        var id: String {
            switch self {
            case let .wish(wish): "wish/" + wish.id
            case let .group(group, _): "group/" + group.id
            }
        }
    }

    func entries(in space: MacWishSpace, listID: String?) -> [Entry] {
        let visible = wishes(in: space, listID: listID)
        let owner = listID ?? lists.first(where: \.isGeneral)?.id
        let byID = Dictionary(visible.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        let eligible = (groups ?? []).filter { $0.listId == owner && (listID != nil || $0.space == space.rawValue) }
        var membership: [String: (MacWishGroup, [MacWish])] = [:]
        for group in eligible {
            let members = group.wishIds.compactMap { byID[$0] }
            guard !members.isEmpty else { continue }
            for wish in members where membership[wish.id] == nil { membership[wish.id] = (group, members) }
        }
        var emitted = Set<String>()
        return visible.compactMap { wish in
            guard let (group, members) = membership[wish.id] else { return .wish(wish) }
            return emitted.insert(group.id).inserted ? .group(group, members) : nil
        }
    }

    func lists(in space: MacWishSpace) -> [MacWishList] {
        var matches = lists.filter { !$0.isGeneral && $0.category == space }
        if let first = matches.firstIndex(where: { $0.title.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() == "лайфстайл" }) {
            matches.insert(matches.remove(at: first), at: 0)
        }
        return matches
    }

    func selectedList(in space: MacWishSpace, requested: String?) -> String? {
        let available = lists(in: space)
        if let requested, available.contains(where: { $0.id == requested }) { return requested }
        return wishes(in: space, listID: nil).isEmpty ? available.first?.id : nil
    }

    func wishes(in space: MacWishSpace, listID: String?) -> [MacWish] {
        let categoryLists = Dictionary(lists.filter { !$0.isGeneral }.map { ($0.id, $0.category) },
                                       uniquingKeysWith: { first, _ in first })
        return wishes.filter { wish in
            let ids = wish.listIds ?? []
            if let listID { return categoryLists[listID] == space && ids.contains(listID) }
            let category = wish.space.flatMap(MacWishSpace.init(rawValue:)) ?? .products
            guard category == space else { return false }
            return !ids.contains { categoryLists[$0] != nil }
        }
    }
}

struct MacWishGroup: Decodable, Identifiable {
    let id: String
    let listId: String
    let space: String?
    let title: String?
    let wishIds: [String]

    var name: String {
        let name = title?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return name.isEmpty ? "Группа" : name
    }
}

struct MacWishDraft: Encodable {
    let title: String
    let description: String
    let url: String
    let space: String?
    let listIds: [String]?
    let privacy: String?
    var price: Decimal? = nil
    var currency: String? = nil
    var changesPrice = false
    var eventDate: String? = nil
    var changesEventDate = false
    var fundraisingUrl: String? = nil

    private enum CodingKeys: String, CodingKey {
        case title, description, url, space, listIds, privacy, price, currency, eventDate, fundraisingUrl
    }

    func encode(to encoder: Encoder) throws {
        var fields = encoder.container(keyedBy: CodingKeys.self)
        try fields.encode(title, forKey: .title)
        try fields.encode(description, forKey: .description)
        try fields.encode(url, forKey: .url)
        try fields.encodeIfPresent(space, forKey: .space)
        try fields.encodeIfPresent(listIds, forKey: .listIds)
        try fields.encodeIfPresent(privacy, forKey: .privacy)
        try fields.encodeIfPresent(currency, forKey: .currency)
        if changesPrice { try fields.encode(price, forKey: .price) }
        if changesEventDate { try fields.encode(eventDate, forKey: .eventDate) }
        try fields.encodeIfPresent(fundraisingUrl, forKey: .fundraisingUrl)
    }

    static func parsedPrice(_ value: String) throws -> Decimal? {
        let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.isEmpty { return nil }
        let normalized = trimmed.replacingOccurrences(of: ",", with: ".")
        guard normalized.utf8.count <= 20,
              normalized.range(of: #"^[0-9]+(?:\.[0-9]+)?$"#, options: .regularExpression) != nil,
              let amount = Decimal(string: normalized, locale: Locale(identifier: "en_US_POSIX")),
              amount <= 999_999_999 else { throw PriceError.invalid }
        return amount
    }

    private enum PriceError: LocalizedError {
        case invalid
        var errorDescription: String? { "Введите цену от 0 до 999 999 999." }
    }

    static func editedPrivacy(isPrivate: Bool, original: String?, creating: Bool) -> String? {
        let value = isPrivate ? "private" : "inherit"
        return creating || isPrivate != (original == "private") ? value : nil
    }

    static func editedFundraisingURL(_ address: String, original: String?) -> String? {
        let value = address.trimmingCharacters(in: .whitespacesAndNewlines)
        return value == (original ?? "") ? nil : value
    }

    static func isCompleteWebAddress(_ address: String) -> Bool {
        guard let components = URLComponents(string: address) else { return false }
        return ["https", "http"].contains(components.scheme?.lowercased() ?? "")
            && components.host?.isEmpty == false && components.user == nil && components.password == nil
    }

    static func editedMemberships(original: [String], selected: Set<String>, editableIDs: [String]) -> [String]? {
        let editable = Set(editableIDs)
        let retained = original.filter { !editable.contains($0) || selected.contains($0) }
        let previous = Set(original)
        let added = editableIDs.filter { !previous.contains($0) && selected.contains($0) }
        let updated = retained + added
        return updated == original ? nil : updated
    }
}

enum MacWishEventDate {
    static var calendar: Calendar {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone.current
        return calendar
    }

    static func date(from key: String) -> Date? {
        let format = formatter()
        guard let date = format.date(from: key), format.string(from: date) == key else { return nil }
        return date
    }

    static func key(from date: Date) -> String { formatter().string(from: date) }

    private static func formatter() -> DateFormatter {
        let format = DateFormatter()
        format.locale = Locale(identifier: "en_US_POSIX")
        format.calendar = calendar
        format.timeZone = calendar.timeZone
        format.dateFormat = "yyyy-MM-dd"
        return format
    }
}

struct MacWishListDraft: Encodable {
    let title: String
    let description: String
    let space: String?
    let privacy: String?

    static func editing(_ list: MacWishList?, in space: MacWishSpace, title: String, description: String,
                        visibility: MacWishListVisibility?) -> Self {
        let changedVisibility = visibility?.rawValue
        let privacy = list == nil ? (changedVisibility ?? "private")
            : (changedVisibility == list?.privacy ? nil : changedVisibility)
        return Self(title: title, description: description, space: list == nil ? space.rawValue : nil,
                    privacy: privacy)
    }
}
