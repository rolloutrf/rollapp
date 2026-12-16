import Foundation

struct NativeRollAmount: Decodable {
    let value: UInt64

    init(_ value: UInt64) { self.value = value }

    init(from decoder: Decoder) throws {
        let data = try decoder.singleValueContainer()
        if let raw = try? data.decode(String.self) {
            guard !raw.isEmpty, raw.utf8.allSatisfy({ (48...57).contains($0) }), let value = UInt64(raw) else {
                throw DecodingError.dataCorruptedError(in: data, debugDescription: "Invalid rolls amount")
            }
            self.value = value
        } else {
            value = try data.decode(UInt64.self)
        }
    }

    var number: String { value.formatted(.number.locale(Locale(identifier: "ru_RU"))) }

    var text: String {
        let last = value % 10
        let lastTwo = value % 100
        let unit = switch (lastTwo, last) {
        case (11...14, _): "роллов"
        case (_, 1): "ролл"
        case (_, 2...4): "ролла"
        default: "роллов"
        }
        return "\(number) \(unit)"
    }
}

enum NativeRollDirection: String, Decodable, Hashable {
    case incoming, outgoing

    var label: String { self == .incoming ? "Зачисление" : "Списание" }
    var sign: String { self == .incoming ? "+" : "−" }
}

enum NativeRollKind: String, CaseIterable, Decodable, Hashable {
    case transfer, welcome, purchase, refund, order
    case wishReward = "wish_reward", manualGrant = "manual_grant", starsTopup = "stars_topup", legacyTopup = "legacy_topup"
    case giftTopup = "gift_topup", needReserve = "need_reserve", needRefund = "need_refund", needReward = "need_reward"
    case marketReserve = "market_reserve", marketRefund = "market_refund", marketSale = "market_sale"
    case fundraiserReserve = "fundraiser_reserve", fundraiserRelease = "fundraiser_release"

    var label: String {
        switch self {
        case .transfer: "Перевод"
        case .welcome: "Приветственное начисление"
        case .wishReward: "Награда за желание"
        case .manualGrant: "Начисление роллов"
        case .starsTopup: "Пополнение через Telegram Stars"
        case .legacyTopup: "Архивное пополнение"
        case .purchase: "Покупка"
        case .refund: "Возврат"
        case .giftTopup: "Пополнение подарочной карты"
        case .needReserve: "Резерв награды за потребность"
        case .needRefund: "Возврат резерва награды"
        case .needReward: "Награда за потребность"
        case .marketReserve: "Резерв покупки"
        case .marketRefund: "Возврат резерва покупки"
        case .marketSale: "Расчёт с продавцом"
        case .fundraiserReserve: "Зачисление на счёт сбора"
        case .fundraiserRelease: "Возврат со счёта сбора"
        case .order: "Заказ"
        }
    }
}

struct NativeReceiptRoute: Identifiable, Hashable {
    let kind: NativeRollKind
    let recordID: String

    var id: Self { self }

    var path: String? {
        guard (1...250).contains(recordID.utf16.count), recordID != ".", recordID != "..",
              !recordID.unicodeScalars.contains(where: CharacterSet.controlCharacters.contains),
              let segment = recordID.addingPercentEncoding(withAllowedCharacters:
                .alphanumerics.union(CharacterSet(charactersIn: "-_.~"))) else { return nil }
        return "/api/rolls/receipts/\(kind.rawValue)/\(segment)"
    }
}

enum NativeRollDate {
    static func parse(_ value: String) -> Date? {
        (try? Date.ISO8601FormatStyle(includingFractionalSeconds: true).parse(value))
            ?? (try? Date.ISO8601FormatStyle().parse(value))
    }

    static func history(_ value: String) -> String {
        parse(value)?.formatted(.dateTime.day().month(.wide).hour().minute()
            .locale(Locale(identifier: "ru_RU"))) ?? "Дата не указана"
    }

    static func moscow(_ value: String) -> String? {
        guard let date = parse(value), let zone = TimeZone(identifier: "Europe/Moscow") else { return nil }
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "ru_RU")
        formatter.timeZone = zone
        formatter.dateFormat = "d MMM y 'г'., HH:mm:ss"
        return formatter.string(from: date)
    }
}

struct NativeRollReceipt: Decodable {
    struct Response: Decodable { let receipt: NativeRollReceipt }

    private struct Participant: Decodable {
        let name: String?
        let username: String?
    }

    struct Field: Identifiable {
        let label: String
        let value: String
        var id: String { label }
    }

    private let version: Int
    private let id: String
    private let kind: NativeRollKind
    private let currency: String
    let amount: NativeRollAmount
    private let status: String
    private let direction: NativeRollDirection?
    private let createdAt: String
    private let subject: String?
    private let closedAt: String?
    private let role: String?
    private let source: String?
    private let paidWith: String?
    private let orderId: String?
    private let purpose: String?
    private let participant: Participant?

    static let title = "Квитанция Rollapp"

    func matches(_ route: NativeReceiptRoute) -> Bool {
        version == 1 && currency == "rolls" && id == route.recordID && kind == route.kind &&
            NativeRollDate.parse(createdAt) != nil
    }

    var fields: [Field] {
        let operation = ["personal_offer_payment": "Оплата персонального счёта",
                         "personal_offer_refund": "Возврат по персональному счёту"]
        let sources = ["wallet": "Кошелёк роллов", "gift": "Подарочная карта"]
        let statuses = ["recorded": "Проведено", "placed": "Оплачен", "reserved": "В резерве",
                        "fulfilled": "На проверке", "disputed": "Открыт спор",
                        "released": "Расчёт завершён", "refunded": "Роллы возвращены"]
        let participantLabels = ["incoming": "Отправитель", "outgoing": "Получатель",
                                 "buyer": "Продавец", "seller": "Покупатель"]
        let participantName = [participant?.name, participant?.username.map { "@" + $0 }]
            .compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · ")
        let rows: [(String?, String?)] = [
            ("Номер", id),
            ("Операция", purpose.flatMap { operation[$0] } ?? kind.label),
            ("Статус", statuses[status]),
            ("Дата и время · Москва", NativeRollDate.moscow(createdAt)),
            ("Движение", direction?.label),
            ((role ?? direction?.rawValue).flatMap { participantLabels[$0] }, participantName),
            ("Назначение", subject),
            ("Источник оплаты", source.flatMap { sources[$0] }),
            ("Оплачено", paidWith),
            ("Номер заказа", orderId == id ? nil : orderId),
            ("Дата расчёта · Москва", closedAt.flatMap(NativeRollDate.moscow)),
        ]
        return rows.compactMap { label, value in
            guard let label, let value, !value.isEmpty else { return nil }
            return Field(label: label, value: value)
        }
    }

    var exportText: String {
        ([Self.title, "Сумма: \(amount.text)"] + fields.map { "\($0.label): \(Self.singleLine($0.value))" } + [""])
            .joined(separator: "\n")
    }

    var exportFilename: String {
        let safeID = id.replacingOccurrences(of: "[^a-zA-Z0-9_-]", with: "-", options: .regularExpression)
        return "rollapp-\(safeID.prefix(100)).txt"
    }

    private static func singleLine(_ value: String) -> String {
        let pattern = #"[\x{0000}-\x{001f}\x{007f}-\x{009f}\x{2028}-\x{202e}\x{2066}-\x{2069}]"#
        return value.replacingOccurrences(of: pattern, with: " ", options: .regularExpression)
            .trimmingCharacters(in: .whitespacesAndNewlines)
    }
}
