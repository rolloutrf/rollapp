import Foundation

struct PlanningColumn: Decodable, Identifiable, Equatable {
    let id: String
    let title: String
    let complete: Bool?
    let collapsed: Bool?

    var isComplete: Bool { complete ?? false }
}

struct PlanningPerson: Decodable, Identifiable, Equatable {
    let id: String?
    let name: String
    let company: String?
    let username: String?
}

struct PlanningRecurrence: Codable, Equatable {
    let frequency: String
    let until: String

    func occurs(from start: String, on date: Date) -> Bool {
        guard let startDate = PlanningDateKey.date(start) else { return false }
        return occurs(from: start, startDate: startDate, on: PlanningDateKey.string(date), date: date)
    }

    func occurs(from start: String, startDate: Date, on day: String, date: Date) -> Bool {
        guard day >= start, until.isEmpty || day <= until else { return false }
        let calendar = PlanningDateKey.calendar
        switch frequency {
        case "daily": return true
        case "weekdays": return (2...6).contains(calendar.component(.weekday, from: date))
        case "weekly":
            let difference = calendar.dateComponents([.day], from: calendar.startOfDay(for: startDate),
                                                      to: calendar.startOfDay(for: date)).day
            return difference.map { $0 % 7 == 0 } ?? false
        case "monthly": return day.suffix(2) == start.suffix(2)
        case "yearly": return day.suffix(5) == start.suffix(5)
        default: return false
        }
    }
}

struct PlanningTask: Decodable, Identifiable, Equatable {
    let id: String
    let title: String
    let description: String
    let expectedResult: String
    let actualResult: String
    let status: String
    let dueOn: String
    let columnId: String
    let completed: Bool
    let archived: Bool
    let startTime: String
    let durationMinutes: Int
    let recurrence: PlanningRecurrence?
    let subscriptionPrice: NativeCalendarSubscription.Price?
    let subscriptionReminder: NativeCalendarSubscription.Reminder?
    let recurrenceCompletedDates: Set<String>
    let location: String
    let isShared: Bool
    let isDeviceEvent: Bool
    let organizerName: String?
    let attendeeNames: [String]
    let contactIDs: [String]
    let contacts: [PlanningPerson]
    let attendeeIDs: [String]
    let attendees: [PlanningPerson]
    let relatedTitles: [String]
    let relatedItems: [PlanningRelatedItem]
    let dailyRelatedTitles: [String]
    let hasManagedSource: Bool
    let noteSource: NoteSource?
    let purchaseSource: PurchaseSource?

    enum PurchaseSource: Equatable {
        case plan(id: String, title: String, budget: String?, outcome: String?, intervalDays: Int?)
        case subscription(id: String, context: String?)
        case care(id: String, title: String)

        var destination: NativePurchaseDestination {
            switch self {
            case let .plan(id, title, _, _, _):
                .review(id: id, title: title)
            case let .subscription(id, _):
                .subscription(id)
            case let .care(id, title):
                .care(.init(id: id, title: title, purchasedOn: nil, amountMinor: nil, currency: "RUB",
                            changeMinor: nil, needTitle: nil, suited: nil, purchaseType: nil))
            }
        }

        var context: [String] {
            switch self {
            case let .plan(_, _, budget, outcome, days):
                [outcome, budget.map { "Бюджет " + $0 }, outcome == nil ? days.map { "Интервал \($0) дн." } : nil]
                    .compactMap { $0 }
            case let .subscription(_, context):
                context.map { [$0] } ?? []
            case .care:
                []
            }
        }

        var hasOutcome: Bool {
            if case let .plan(_, _, _, outcome, _) = self { return outcome != nil }
            return false
        }

        var symbol: String {
            switch self {
            case .plan: "bag"
            case .subscription: "repeat"
            case .care: "wrench"
            }
        }

        func actionName(taskTitle: String) -> String {
            if case let .plan(_, title, _, outcome, days) = self {
                return (outcome == nil && days != nil ? "Пополнить запас: " : "Пересмотреть покупку: ") + title
            }
            return taskTitle
        }
    }

    struct NoteSource: Equatable, Identifiable {
        let id: String
        let title: String
    }

    var canReschedule: Bool {
        !archived && !isShared && !isDeviceEvent && !hasManagedSource && recurrence == nil
    }

    private enum CodingKeys: String, CodingKey {
        case id, title, description, expectedResult, actualResult, status, dueOn, columnId
        case completed, archived, startTime, durationMinutes, recurrence, recurrenceCompletedDates, location
        case shared, organizer, attendees, relatedItems, external
        case contactIds, contacts, attendeeUserIds
        case subscriptionPrice, subscriptionReminder
    }

    init(from decoder: Decoder) throws {
        struct Organizer: Decodable { let name: String }
        struct Relation: Decodable {
            let kind: String
            let id: String?
            let title: String?
            let purchaseBudget: Budget?
            let purchaseReview: Review?
            let replenishment: Replenishment?
            let budgetMinor: Int?
            let currency: String?
            let chargeOn: String?
            let stopped: Bool?
            let trial: Bool?

            struct Budget: Decodable { let minor: Int?; let currency: String? }
            struct Review: Decodable { let outcome: String? }
            struct Replenishment: Decodable { let intervalDays: Int? }

            var planOutcome: String? {
                switch purchaseReview?.outcome {
                case "bought": "Куплено"
                case "declined": "Отказ от покупки"
                default: nil
                }
            }

            var planAmount: String? {
                guard let minor = purchaseBudget?.minor, let currency = purchaseBudget?.currency else { return nil }
                return NativePurchaseMoney.format(minor, currency)
            }

            var subscriptionContext: String? {
                if stopped == true { return "Напоминания остановлены" }
                guard let chargeOn, let charge = PlanningDateKey.date(chargeOn),
                      let budgetMinor, let currency else { return nil }
                let date = charge.formatted(.dateTime.day().month(.wide).year().locale(Locale(identifier: "ru_RU")))
                return (trial == true ? "Первое списание " : "Списание ") + date
                    + " · " + NativePurchaseMoney.format(budgetMinor, currency)
            }
        }
        let values = try decoder.container(keyedBy: CodingKeys.self)
        id = try values.decode(String.self, forKey: .id)
        title = try values.decode(String.self, forKey: .title)
        let shared = try values.decodeIfPresent(Bool.self, forKey: .shared) ?? false
        isShared = shared
        description = try values.decodeIfPresent(String.self, forKey: .description) ?? ""
        expectedResult = shared ? "" : try values.decodeIfPresent(String.self, forKey: .expectedResult) ?? ""
        actualResult = shared ? "" : try values.decodeIfPresent(String.self, forKey: .actualResult) ?? ""
        status = try values.decodeIfPresent(String.self, forKey: .status) ?? "todo"
        dueOn = try values.decodeIfPresent(String.self, forKey: .dueOn) ?? ""
        columnId = try values.decodeIfPresent(String.self, forKey: .columnId) ?? status
        completed = try values.decodeIfPresent(Bool.self, forKey: .completed) ?? (status == "done")
        archived = try values.decodeIfPresent(Bool.self, forKey: .archived) ?? false
        startTime = try values.decodeIfPresent(String.self, forKey: .startTime) ?? ""
        durationMinutes = try values.decodeIfPresent(Int.self, forKey: .durationMinutes) ?? 60
        recurrence = try values.decodeIfPresent(PlanningRecurrence.self, forKey: .recurrence)
        subscriptionPrice = try values.decodeIfPresent(NativeCalendarSubscription.Price.self, forKey: .subscriptionPrice)
        subscriptionReminder = try values.decodeIfPresent(NativeCalendarSubscription.Reminder.self, forKey: .subscriptionReminder)
        recurrenceCompletedDates = try values.decodeIfPresent(Set<String>.self, forKey: .recurrenceCompletedDates) ?? []
        location = try values.decodeIfPresent(String.self, forKey: .location) ?? ""
        isDeviceEvent = try values.decodeIfPresent(String.self, forKey: .external) == "apple-device"
        organizerName = try values.decodeIfPresent(Organizer.self, forKey: .organizer)?.name
        let attendeePeople = try values.decodeIfPresent([PlanningPerson].self, forKey: .attendees) ?? []
        let contactPeople = shared ? [] : try values.decodeIfPresent([PlanningPerson].self, forKey: .contacts) ?? []
        contacts = contactPeople
        attendees = attendeePeople
        attendeeNames = attendeePeople.map(\.name)
        let savedAttendees = try values.decodeIfPresent([String].self, forKey: .attendeeUserIds) ?? attendeePeople.compactMap(\.id)
        let savedContacts = shared ? [] : try values.decodeIfPresent([String].self, forKey: .contactIds) ?? contactPeople.compactMap(\.id)
        contactIDs = Self.uniqueIDs(savedContacts)
        attendeeIDs = Self.uniqueIDs(savedAttendees)
        let related = shared ? [] : try values.decodeIfPresent([Relation].self, forKey: .relatedItems) ?? []
        relatedTitles = related.compactMap(\.title)
        var relatedKeys: Set<PlanningRelatedItem.Key> = []
        relatedItems = related.compactMap { relation in
            guard let kind = PlanningRelatedItem.Kind(rawValue: relation.kind),
                  let id = relation.id?.nonempty, id.utf16.count <= 200,
                  let title = relation.title?.trimmed.nonempty, title.utf16.count <= 200 else { return nil }
            let item = PlanningRelatedItem(kind: kind, id: id, title: title)
            return relatedKeys.insert(item.key).inserted ? item : nil
        }
        noteSource = related.first { $0.kind == "note" }.flatMap { relation in
            guard let id = relation.id, UUID(uuidString: id) != nil else { return nil }
            return NoteSource(id: id, title: relation.title?.nonempty ?? NativePlanningNote.untitled)
        }
        hasManagedSource = related.contains {
            $0.kind == "subscription-renewal" || $0.kind == "purchase-care" ||
            ($0.kind == "wishlist" && $0.purchaseBudget != nil)
        }
        let taskID = id
        let taskTitle = title
        let managed = related.enumerated().compactMap { index, relation -> (Int, PurchaseSource)? in
            guard let id = relation.id else { return nil }
            if relation.kind == "wishlist", relation.purchaseBudget != nil, taskID == "purchase-plan:" + id {
                return (index, .plan(id: id, title: relation.title ?? taskTitle, budget: relation.planAmount,
                                     outcome: relation.planOutcome, intervalDays: relation.replenishment?.intervalDays))
            }
            if relation.kind == "subscription-renewal", taskID.hasPrefix("subscription-renewal:"),
               taskID.hasSuffix(":" + id), UUID(uuidString: id) != nil {
                return (index, .subscription(id: id, context: relation.subscriptionContext))
            }
            if relation.kind == "purchase-care",
               taskID == "purchase-care:warranty:" + id || taskID == "purchase-care:maintenance:" + id,
               id.hasPrefix("purchase-history:") {
                return (index, .care(id: id, title: relation.title ?? taskTitle))
            }
            return nil
        }.first
        purchaseSource = managed?.1
        dailyRelatedTitles = related.enumerated().compactMap { index, relation in
            index == managed?.0 ? nil : relation.title?.nonempty
        }
    }

    private static func uniqueIDs(_ ids: [String]) -> [String] {
        var seen = Set<String>()
        return ids.filter { !$0.isEmpty && seen.insert($0).inserted }
    }
}

struct PlanningBoard: Decodable {
    var columns: [PlanningColumn]
    var tasks: [PlanningTask]
}

enum PlanningKanbanChange {
    case addColumn(title: String)
    case renameColumn(id: String, title: String)
    case setCompleteColumn(id: String, complete: Bool)
    case setCollapsedColumn(id: String, collapsed: Bool)
    case moveColumn(id: String, before: String?)
    case deleteColumn(id: String)
    case renameTask(id: String, title: String)
    case updateTaskDescription(id: String, expected: String, description: String)
    case moveTask(id: String, column: String, before: String?)

    var request: (resource: String, id: String?, suffix: String?, method: String, body: [String: Any]?) {
        switch self {
        case let .addColumn(title):
            return ("planning/columns", nil, nil, "POST", ["title": title])
        case let .renameColumn(id, title):
            return ("planning/columns", id, nil, "PATCH", ["title": title])
        case let .setCompleteColumn(id, complete):
            return ("planning/columns", id, nil, "PATCH", ["complete": complete])
        case let .setCollapsedColumn(id, collapsed):
            return ("planning/columns", id, nil, "PATCH", ["collapsed": collapsed])
        case let .moveColumn(id, before):
            return ("planning/columns", id, "move", "PATCH", ["beforeId": before as Any? ?? NSNull()])
        case let .deleteColumn(id):
            return ("planning/columns", id, nil, "DELETE", nil)
        case let .renameTask(id, title):
            return ("planning/tasks", id, nil, "PATCH", ["title": title])
        case let .updateTaskDescription(id, _, description):
            return ("planning/tasks", id, nil, "PATCH", ["description": description])
        case let .moveTask(id, column, before):
            return ("planning/tasks", id, "move", "PATCH", ["columnId": column, "beforeId": before as Any? ?? NSNull()])
        }
    }
}

struct PlanningKanbanResponse: Decodable {
    let columns: [PlanningColumn]?
    let tasks: [PlanningTask]?
    let task: PlanningTask?
}

struct PlanningTaskDraft: Encodable {
    let title: String
    let description: String
    let expectedResult: String
    let actualResult: String
    let dueOn: String
    let columnId: String
    let completed: Bool
    let startTime: String
    let durationMinutes: Int
    let recurrence: PlanningRecurrence?
    let location: String
    var relatedItems: [PlanningRelatedItem]? = nil
    var contactIDs: [String]? = nil
    var attendeeIDs: [String]? = nil
    var subscription: NativeCalendarSubscription.Payment? = nil

    enum CodingKeys: String, CodingKey {
        case title, description, expectedResult, actualResult, dueOn, columnId, completed,
             startTime, durationMinutes, recurrence, location, relatedItems
        case contactIDs = "contactIds"
        case attendeeIDs = "attendeeUserIds"
        case subscriptionPrice, subscriptionReminder
    }

    func encode(to encoder: Encoder) throws {
        var fields = encoder.container(keyedBy: CodingKeys.self)
        try fields.encode(title, forKey: .title)
        try fields.encode(description, forKey: .description)
        try fields.encode(expectedResult, forKey: .expectedResult)
        try fields.encode(actualResult, forKey: .actualResult)
        try fields.encode(dueOn, forKey: .dueOn)
        try fields.encode(columnId, forKey: .columnId)
        try fields.encode(completed, forKey: .completed)
        try fields.encode(startTime, forKey: .startTime)
        try fields.encode(durationMinutes, forKey: .durationMinutes)
        try fields.encode(recurrence, forKey: .recurrence)
        try fields.encode(location, forKey: .location)
        try fields.encodeIfPresent(relatedItems, forKey: .relatedItems)
        try fields.encodeIfPresent(contactIDs, forKey: .contactIDs)
        try fields.encodeIfPresent(attendeeIDs, forKey: .attendeeIDs)
        if let subscription {
            try fields.encode(subscription.price, forKey: .subscriptionPrice)
            try fields.encode(subscription.reminder, forKey: .subscriptionReminder)
        }
    }
}

enum PlanningDateKey {
    static var calendar: Calendar {
        var value = Calendar(identifier: .gregorian)
        value.firstWeekday = 2
        value.minimumDaysInFirstWeek = 4
        return value
    }

    static func string(_ date: Date) -> String {
        let parts = calendar.dateComponents([.year, .month, .day], from: date)
        return String(format: "%04d-%02d-%02d", parts.year ?? 0, parts.month ?? 0, parts.day ?? 0)
    }

    static func date(_ value: String) -> Date? {
        let parts = value.split(separator: "-").compactMap { Int($0) }
        guard parts.count == 3, (1...9999).contains(parts[0]),
              let date = calendar.date(from: DateComponents(year: parts[0], month: parts[1], day: parts[2], hour: 12)),
              string(date) == value else { return nil }
        return date
    }

    static func timeString(_ date: Date) -> String {
        let formatter = DateFormatter()
        formatter.calendar = Calendar(identifier: .gregorian)
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = .current
        formatter.dateFormat = "HH:mm"
        return formatter.string(from: date)
    }

    static func time(_ value: String) -> Date? {
        guard minutes(value) != nil else { return nil }
        let formatter = DateFormatter()
        formatter.calendar = Calendar(identifier: .gregorian)
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = .current
        formatter.dateFormat = "HH:mm"
        return formatter.date(from: value)
    }

    static func minutes(_ value: String) -> Int? {
        let bytes = Array(value.utf8)
        guard bytes.count == 5, bytes[2] == 58,
              [bytes[0], bytes[1], bytes[3], bytes[4]].allSatisfy({ (48...57).contains($0) }) else { return nil }
        let hours = (Int(bytes[0]) - 48) * 10 + Int(bytes[1]) - 48
        let minutes = (Int(bytes[3]) - 48) * 10 + Int(bytes[4]) - 48
        return hours < 24 && minutes < 60 ? hours * 60 + minutes : nil
    }

    static func clock(_ minutes: Int) -> String {
        String(format: "%02d:%02d", minutes / 60, minutes % 60)
    }
}
