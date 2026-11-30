import Foundation

struct NativePurchaseBudget: Decodable {
    let currency: String
    let minor: Int
    var text: String { NativePurchaseMoney.format(minor, currency) }
}

struct NativePurchasePriceWatch: Decodable {
    struct Quote: Decodable {
        struct DeliveryDays: Decodable { let max: Int }

        let totalMinor: Int
        let currency: String
        let store: String
        let checkedAt: String?
        let deliveryDays: DeliveryDays?

        var amount: String { NativePurchaseMoney.format(totalMinor, currency) }
    }

    struct Result: Decodable {
        let status: String
        let checkedAt: String
        let quote: Quote?

        var message: String {
            switch status {
            case "within_budget": "Цена с доставкой укладывается в бюджет"
            case "above_budget": "Цена с доставкой выше бюджета"
            case "unconfirmed": "Магазин не подтвердил итог с доставкой для выбранной страны"
            default: "Не удалось загрузить страницу магазина"
            }
        }
    }

    let country: String
    let result: Result?
    let notice: Quote?
}

struct NativeScheduledPurchase: Decodable, Identifiable {
    struct Need: Decodable {
        let savedMinor: Int?
        let criteria: String?
        let neededBy: String?
        let country: String?
        let variantIds: [String]?
    }

    struct Replenishment: Decodable { let intervalDays: Int }

    let id: String
    let title: String
    let dueOn: String
    let purchaseBudget: NativePurchaseBudget
    let need: Need?
    let priceWatch: NativePurchasePriceWatch?
    let replenishment: Replenishment?
    let revision: String?
}

struct NativePurchaseWishChoice: Decodable, Identifiable {
    let id: String
    let title: String
    let currency: String?
    let description: String?
    let url: String?
    let price: Decimal?
}

struct NativePurchaseSubscription: Decodable, Identifiable {
    let id: String
    let title: String
    let budgetMinor: Int
    let currency: String
    let chargeOn: String
    let intervalMonths: Int
    let leadDays: Int
    let trial: Bool
    let url: String
    let dueOn: String
    let stopped: Bool
    let revision: String

    static let periods = [1: "Каждый месяц", 3: "Раз в три месяца", 12: "Раз в год"]
    static let leads = [0: "В день списания", 1: "За день", 3: "За 3 дня", 7: "За неделю", 14: "За две недели"]

    var amount: String { NativePurchaseMoney.format(budgetMinor, currency) }
    var period: String { Self.periods[intervalMonths] ?? "" }

    static func path(_ id: String) -> String? {
        guard UUID(uuidString: id) != nil else { return nil }
        return "/api/dashboard/subscriptions/" + id
    }
}

enum NativePurchaseDestination: Identifiable {
    case review(id: String, title: String)
    case subscription(String?)
    case care(NativePurchaseHistoryEntry)
    case need(NativeScheduledPurchase?)
    case collaboration(NativePurchaseCollaborationRoute)

    var id: String {
        switch self {
        case let .review(id, _): "review/" + id
        case let .subscription(id): "subscription/" + (id ?? "new")
        case let .care(entry): "care/" + entry.id
        case let .need(plan): "need/" + (plan?.id ?? "new")
        case let .collaboration(route): "collaboration/" + route.id
        }
    }
}

struct NativePurchaseSchedule: Decodable {
    struct Forecast {
        struct Item: Identifiable {
            let destination: NativePurchaseDestination
            let title: String
            let date: String
            let currency: String
            let minor: Int
            let savedMinor: Int
            var id: String { destination.id }
        }

        struct Currency: Identifiable {
            let id: String
            var scheduledMinor = 0
            var savedMinor = 0
            var overdueMinor = 0
            var hasOverdue = false
            var items: [Item] = []
        }

        let end: String
        let groups: [Currency]
    }

    let purchasePlans: [NativeScheduledPurchase]
    let subscriptions: [NativePurchaseSubscription]
    let purchaseCollaborations: [NativePurchaseCollaboration]?
    let wishes: [NativePurchaseWishChoice]?

    var activeSubscriptions: [NativePurchaseSubscription] { subscriptions.filter { !$0.stopped } }

    var priceNotices: [NativeScheduledPurchase] {
        purchasePlans.filter { $0.priceWatch?.notice != nil }.sorted {
            ($0.priceWatch?.notice?.checkedAt ?? "") > ($1.priceWatch?.notice?.checkedAt ?? "")
        }
    }

    var orderedPlans: [NativeScheduledPurchase] {
        purchasePlans.filter { PlanningDateKey.date($0.dueOn) != nil }.sorted { left, right in
            if left.dueOn != right.dueOn { return left.dueOn < right.dueOn }
            let titleOrder = left.title.compare(right.title, locale: Self.locale)
            return titleOrder == .orderedSame ? left.id < right.id : titleOrder == .orderedAscending
        }
    }

    func forecast(from today: String) -> Forecast {
        let end = Self.add(days: 29, to: today) ?? today
        let planned = purchasePlans.map { plan in
            Forecast.Item(destination: .review(id: plan.id, title: plan.title), title: plan.title, date: plan.dueOn,
                          currency: plan.purchaseBudget.currency, minor: plan.purchaseBudget.minor,
                          savedMinor: min(plan.purchaseBudget.minor, plan.need?.savedMinor ?? 0))
        }
        let renewals = activeSubscriptions.map { subscription in
            Forecast.Item(destination: .subscription(subscription.id), title: subscription.title, date: subscription.chargeOn,
                          currency: subscription.currency, minor: subscription.budgetMinor, savedMinor: 0)
        }
        let items = (planned + renewals).filter { $0.date <= end && PlanningDateKey.date($0.date) != nil }.sorted { left, right in
            if left.date != right.date { return left.date < right.date }
            return left.title.compare(right.title, locale: Self.locale) == .orderedAscending
        }
        var byCurrency: [String: Forecast.Currency] = [:]
        for item in items {
            var group = byCurrency[item.currency] ?? Forecast.Currency(id: item.currency)
            group.items.append(item)
            if item.date < today {
                group.hasOverdue = true
                group.overdueMinor += item.minor - item.savedMinor
            } else {
                group.scheduledMinor += item.minor
                group.savedMinor += item.savedMinor
            }
            byCurrency[item.currency] = group
        }
        return Forecast(end: end, groups: byCurrency.values.sorted { $0.id < $1.id })
    }

    static let locale = Locale(identifier: "ru_RU")
    static let deliveryCountries = ["RU", "BY", "KZ", "AM", "GE", "DE", "FR", "GB", "US"]

    static func needID(_ id: String) -> Bool {
        id.hasPrefix("need-") && UUID(uuidString: String(id.dropFirst(5))) != nil
    }

    static func dateLabel(_ key: String, includesYear: Bool = true) -> String {
        guard let date = PlanningDateKey.date(key) else { return key }
        if includesYear { return date.formatted(.dateTime.day().month(.abbreviated).year().locale(locale)) }
        return date.formatted(.dateTime.day().month(.abbreviated).locale(locale))
    }

    static func add(days: Int, to key: String) -> String? {
        guard let date = PlanningDateKey.date(key),
              let next = PlanningDateKey.calendar.date(byAdding: .day, value: days, to: date) else { return nil }
        let result = PlanningDateKey.string(next)
        return PlanningDateKey.date(result) == nil ? nil : result
    }

    static func nextReplenishment(from key: String, every days: Int, after today: String) -> String? {
        guard (1...365).contains(days), let date = PlanningDateKey.date(key),
              let today = PlanningDateKey.date(today) else { return nil }
        let elapsed = PlanningDateKey.calendar.dateComponents([.day], from: date, to: today).day ?? 0
        return add(days: max(1, elapsed / days + 1) * days, to: key)
    }

    static func wishPath(_ id: String) -> String? {
        wishResource(id).map { $0 + "/purchase-plan" }
    }

    static func marketplacePath(_ id: String) -> String? {
        wishResource(id).map { $0 + "/marketplace-offers" }
    }

    private static func wishResource(_ id: String) -> String? {
        guard (1...200).contains(id.utf16.count), id != ".", id != "..",
              let segment = id.addingPercentEncoding(withAllowedCharacters:
                .alphanumerics.union(CharacterSet(charactersIn: "-_.~"))) else { return nil }
        return "/api/wishes/" + segment
    }

    static func checkedAt(_ value: String?) -> String? {
        instant(value)?.formatted(.dateTime.day().month(.abbreviated).hour().minute().locale(locale))
    }

    static func instant(_ value: String?) -> Date? {
        guard let value else { return nil }
        let parser = ISO8601DateFormatter()
        parser.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        let date = parser.date(from: value)
        parser.formatOptions = [.withInternetDateTime]
        return date ?? parser.date(from: value)
    }
}
