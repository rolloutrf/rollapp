import Foundation

struct NativeBookingSlot: Decodable, Identifiable, Equatable {
    let id: UUID
    let title: String
    let startsAt: String
    let endsAt: String
    let priceRub: Int?
    let paymentUrl: String?
    let paymentQr: String?
    let bookingId: UUID?
    let bookingStatus: String?
    let bookedByMe: Bool
    let guestName: String?

    var start: Date? { Self.parse(startsAt) }
    var end: Date? { Self.parse(endsAt) }
    var duration: Int {
        guard let start, let end, end > start else { return 0 }
        return Int(end.timeIntervalSince(start) / 60)
    }

    var meeting: NativeMeetingType { .init(title: title, duration: duration, price: priceRub) }

    static func parse(_ value: String) -> Date? {
        (try? Date(value, strategy: Date.ISO8601FormatStyle(includingFractionalSeconds: true)))
            ?? (try? Date(value, strategy: .iso8601))
    }

    func overlaps(start: Date, end: Date) -> Bool {
        guard let existingStart = self.start, let existingEnd = self.end else { return false }
        return existingStart < end && existingEnd > start
    }
}

struct NativeMeetingType: Hashable, Identifiable {
    let title: String
    let duration: Int
    let price: Int?
    var id: Self { self }
}

struct NativeBookingSchedule {
    static let maximumSlots = 200
    static let maximumPrice = 1_000_000
    static let maximumQRBytes = 256 * 1024
    static let horizon: TimeInterval = 365 * 24 * 60 * 60
    static let standardMinutes = Array(stride(from: 8 * 60, to: 20 * 60, by: 30))

    var calendar: Calendar

    init(zone: TimeZone) {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = zone
        calendar.firstWeekday = 2
        self.calendar = calendar
    }

    func date(on day: Date, minutes: Int) -> Date? {
        guard (0..<1440).contains(minutes) else { return nil }
        let startOfDay = calendar.startOfDay(for: day)
        let components = DateComponents(hour: minutes / 60, minute: minutes % 60, second: 0)
        guard let timestamp = calendar.nextDate(after: startOfDay.addingTimeInterval(-1),
            matching: components, matchingPolicy: .strict, repeatedTimePolicy: .first),
            calendar.isDate(timestamp, inSameDayAs: day) else { return nil }
        return timestamp
    }

    func canSchedule(start: Date, duration: Int, now: Date, existing: [NativeBookingSlot], chosen: [Date]) -> Bool {
        guard (15...480).contains(duration), start > now, start < now.addingTimeInterval(Self.horizon) else { return false }
        let length = TimeInterval(duration * 60)
        let end = start.addingTimeInterval(length)
        return !existing.contains { $0.overlaps(start: start, end: end) } && !chosen.contains { other in
            other != start && other < end && other.addingTimeInterval(length) > start
        }
    }

    struct Selection: Equatable {
        let start: Date
        let duration: Int
    }

    enum SelectionError: LocalizedError {
        case localTime, duration, horizon, capacity, conflict

        var errorDescription: String? {
            switch self {
            case .localTime: "Это локальное время недоступно. Выберите другой интервал."
            case .duration: "Слот может длиться от 15 минут до 8 часов."
            case .horizon: "Выберите время в пределах ближайших 365 дней."
            case .capacity: "В календаре может быть до 200 предстоящих слотов."
            case .conflict: "Это время пересекается с другим слотом."
            }
        }
    }

    func selection(day: Date, minutes: Range<Int>, now: Date, existing: [NativeBookingSlot]) throws -> Selection {
        guard minutes.lowerBound >= 0, minutes.upperBound <= 1440, !minutes.isEmpty,
              let start = date(on: day, minutes: minutes.lowerBound) else { throw SelectionError.localTime }
        let end = minutes.upperBound == 1440
            ? calendar.dateInterval(of: .day, for: day)?.end
            : date(on: day, minutes: minutes.upperBound)
        guard let end else { throw SelectionError.localTime }
        let duration = Int(end.timeIntervalSince(start) / 60)
        guard (15...480).contains(duration) else { throw SelectionError.duration }
        guard start > now, start < now.addingTimeInterval(Self.horizon) else { throw SelectionError.horizon }
        let upcoming = existing.filter { ($0.start ?? .distantPast) > now }
        guard upcoming.count < Self.maximumSlots else { throw SelectionError.capacity }
        guard !existing.contains(where: { $0.overlaps(start: start, end: end) }) else { throw SelectionError.conflict }
        return .init(start: start, duration: duration)
    }

    func monthDays(_ date: Date) -> [Date?] {
        guard let month = calendar.dateInterval(of: .month, for: date),
              let days = calendar.range(of: .day, in: .month, for: date) else { return [] }
        let weekday = calendar.component(.weekday, from: month.start)
        let offset = (weekday - calendar.firstWeekday + 7) % 7
        let cells = days.map { calendar.date(byAdding: .day, value: $0 - 1, to: month.start) }
        return Array(repeating: nil, count: offset) + cells + Array(repeating: nil, count: 42 - offset - cells.count)
    }
}

struct NativeBookingTerms: Equatable, Encodable {
    let priceRub: Int
    let paymentUrl: String?
    let paymentQr: String?

    private static let paymentHosts: Set<String> = [
        "qr.nspk.ru", "multiqr.ru", "platiqr.ru", "vtb.ru", "www.vtb.ru", "online.vtb.ru", "pay.vtb.ru",
        "tbank.ru", "www.tbank.ru", "tinkoff.ru", "www.tinkoff.ru", "messenger.online.sberbank.ru", "online.sberbank.ru",
    ]

    static func isPaymentLink(_ value: String) -> Bool {
        guard value.utf16.count <= 2048, value.range(of: #"^https://[a-z\d.-]+(?::443)?(?:[/?#]|$)"#,
            options: [.regularExpression, .caseInsensitive]) != nil,
            value.rangeOfCharacter(from: .whitespacesAndNewlines.union(.controlCharacters).union(CharacterSet(charactersIn: "\\"))) == nil,
            let url = URLComponents(string: value), let host = url.host?.lowercased(), paymentHosts.contains(host),
            url.user == nil, url.password == nil else { return false }
        return (!url.path.isEmpty && url.path != "/") || url.query?.isEmpty == false || url.fragment?.isEmpty == false
    }

    static func qrPayload(_ data: Data) -> String? {
        guard data.count <= NativeBookingSchedule.maximumQRBytes else { return nil }
        let format: String
        if data.starts(with: [137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]),
           data.suffix(12).elementsEqual([0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130]) {
            format = "png"
        } else if data.starts(with: [255, 216, 255]), data.suffix(2).elementsEqual([255, 217]) {
            format = "jpeg"
        } else {
            return nil
        }
        return "data:image/\(format);base64," + data.base64EncodedString()
    }

    static func qrData(_ image: String?) -> Data? {
        guard let image, image.utf16.count <= 350_000, let comma = image.firstIndex(of: ","),
              let data = Data(base64Encoded: String(image[image.index(after: comma)...])), qrPayload(data) == image else { return nil }
        return data
    }
}

struct NativeBookingPublication: Encodable {
    struct Slot: Encodable {
        let id: String
        let title: String
        let startsAt: String
        let duration: Int
    }

    struct Draft: Equatable {
        let starts: [Date]
        let duration: Int
        let title: String
        let payment: NativeBookingTerms?
    }

    let draft: Draft
    let slots: [Slot]
    var payment: NativeBookingTerms? { draft.payment }

    init(draft: Draft) {
        self.draft = draft
        let format = Date.ISO8601FormatStyle(includingFractionalSeconds: true)
        slots = draft.starts.map {
            .init(id: UUID().uuidString.lowercased(), title: draft.title, startsAt: format.format($0), duration: draft.duration)
        }
    }

    private enum CodingKeys: String, CodingKey { case slots, payment }

    func encode(to encoder: Encoder) throws {
        var values = encoder.container(keyedBy: CodingKeys.self)
        try values.encode(slots, forKey: .slots)
        try values.encodeIfPresent(payment, forKey: .payment)
    }
}
