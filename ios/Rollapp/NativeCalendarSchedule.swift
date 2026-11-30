import Foundation

enum PlanningCalendarPeriod: String, CaseIterable {
    case day, week, month, year, list

    var title: String {
        switch self {
        case .day: "День"
        case .week: "Неделя"
        case .month: "Месяц"
        case .year: "Год"
        case .list: "Список"
        }
    }

    func shifted(_ date: Date, by amount: Int) -> Date {
        let calendar = PlanningDateKey.calendar
        switch self {
        case .day: return calendar.date(byAdding: .day, value: amount, to: date) ?? date
        case .week: return calendar.date(byAdding: .day, value: amount * 7, to: date) ?? date
        case .month, .list: return calendar.date(byAdding: .month, value: amount, to: date) ?? date
        case .year: return calendar.date(byAdding: .year, value: amount, to: date) ?? date
        }
    }

    func days(around selected: Date) -> [PlanningCalendarDay] {
        let calendar = PlanningDateKey.calendar
        let selected = calendar.date(bySettingHour: 12, minute: 0, second: 0, of: selected) ?? selected
        switch self {
        case .day:
            return [.init(selected)]
        case .week:
            let offset = (calendar.component(.weekday, from: selected) + 5) % 7
            return Self.days(from: selected, offset: -offset, count: 7)
        case .month, .list:
            let first = calendar.dateInterval(of: .month, for: selected)?.start ?? selected
            let offset = (calendar.component(.weekday, from: first) + 5) % 7
            return Self.days(from: first, offset: -offset, count: 42)
        case .year:
            guard let year = calendar.dateInterval(of: .year, for: selected),
                  let count = calendar.ordinality(of: .day, in: .year, for: year.end.addingTimeInterval(-1)) else { return [] }
            return Self.days(from: year.start, offset: 0, count: count)
        }
    }

    static func months(in year: Date) -> [Date] {
        let calendar = PlanningDateKey.calendar
        guard let first = calendar.dateInterval(of: .year, for: year)?.start else { return [] }
        return (0..<12).compactMap { calendar.date(byAdding: .month, value: $0, to: first) }
    }

    private static func days(from date: Date, offset: Int, count: Int) -> [PlanningCalendarDay] {
        let calendar = PlanningDateKey.calendar
        let noon = calendar.date(bySettingHour: 12, minute: 0, second: 0, of: date) ?? date
        return (offset..<(offset + count)).compactMap { calendar.date(byAdding: .day, value: $0, to: noon) }
            .map(PlanningCalendarDay.init)
    }
}

struct PlanningCalendarDay: Identifiable, Equatable {
    let date: Date
    let id: String
    let weekday: Int
    let number: Int

    init(_ date: Date) {
        self.date = date
        id = PlanningDateKey.string(date)
        let parts = PlanningDateKey.calendar.dateComponents([.day, .weekday], from: date)
        weekday = parts.weekday ?? 0
        number = parts.day ?? 0
    }

    var isWeekend: Bool { weekday == 1 || weekday == 7 }
    var month: Substring { id.prefix(7) }
}

struct PlanningCalendarOccurrence: Identifiable, Equatable {
    enum Source: Equatable {
        case task(PlanningTask)
        case booking(NativeBookingSlot)
    }

    let source: Source
    let day: PlanningCalendarDay
    let interval: Range<Int>?

    init(task: PlanningTask, day: PlanningCalendarDay, interval: Range<Int>?) {
        self.init(source: .task(task), day: day, interval: interval)
    }

    init(source: Source, day: PlanningCalendarDay, interval: Range<Int>?) {
        self.source = source
        self.day = day
        self.interval = interval
    }

    var task: PlanningTask? { if case let .task(value) = source { value } else { nil } }
    var booking: NativeBookingSlot? { if case let .booking(value) = source { value } else { nil } }
    var title: String { task?.title ?? booking?.title ?? "" }
    var id: String { (task?.id ?? booking?.id.uuidString.lowercased() ?? "") + "@" + day.id }
    var canReschedule: Bool { task?.canReschedule == true }
    var bookingStatus: String? {
        guard let booking else { return nil }
        if booking.bookingId == nil { return "Доступен для бронирования" }
        let label = booking.bookingStatus == "pending" ? "Запрос на запись" : "Запись подтверждена"
        return booking.guestName.map { "\(label) · \($0)" } ?? label
    }
    var completed: Bool {
        guard let task else { return false }
        return task.recurrence == nil ? task.completed : task.recurrenceCompletedDates.contains(day.id)
    }
    var timeLabel: String {
        guard let interval else { return "Без времени" }
        return PlanningDateKey.clock(interval.lowerBound) + "–" + PlanningDateKey.clock(interval.upperBound)
    }
}

struct PlanningCalendarSchedule {
    let byDay: [String: [PlanningCalendarOccurrence]]

    init(tasks: [PlanningTask], days: [PlanningCalendarDay]) {
        var dated: [String: [PlanningTask]] = [:]
        let displayed = Set(days.map(\.id))
        for task in tasks where !task.archived {
            if let recurrence = task.recurrence, let start = PlanningDateKey.date(task.dueOn) {
                for day in days where recurrence.occurs(from: task.dueOn, startDate: start, on: day.id, date: day.date) {
                    dated[day.id, default: []].append(task)
                }
            } else if task.recurrence == nil, displayed.contains(task.dueOn) {
                dated[task.dueOn, default: []].append(task)
            }
        }
        var schedule: [String: [PlanningCalendarOccurrence]] = [:]
        for day in days {
            guard let tasks = dated[day.id] else { continue }
            schedule[day.id] = Self.arrange(tasks, on: day)
        }
        byDay = schedule
    }

    init(bookings: [NativeBookingSlot], days: [PlanningCalendarDay], calendar: Calendar) {
        var schedule: [String: [PlanningCalendarOccurrence]] = [:]
        let periods = days.compactMap { day in calendar.dateInterval(of: .day, for: day.date).map { (day, $0) } }
        func minute(_ date: Date) -> Int {
            let components = calendar.dateComponents([.hour, .minute], from: date)
            return (components.hour ?? 0) * 60 + (components.minute ?? 0)
        }
        for slot in bookings {
            guard let start = slot.start, let end = slot.end, end > start else { continue }
            for (day, period) in periods where start < period.end && end > period.start {
                let from = max(start, period.start)
                let to = min(end, period.end)
                let first = minute(from)
                let last = to == period.end ? 1440 : minute(to)
                let duration = max(1, Int(to.timeIntervalSince(from) / 60))
                let upper = last > first ? last : min(1440, first + duration)
                schedule[day.id, default: []].append(.init(source: .booking(slot), day: day, interval: first..<upper))
            }
        }
        byDay = schedule.mapValues(Self.sorted)
    }

    subscript(_ id: String) -> [PlanningCalendarOccurrence] { byDay[id] ?? [] }

    func nextTaskStart(on day: String) -> Int? {
        let occupied = self[day].compactMap(\.interval)
        return stride(from: 600, through: 1410, by: 30).first { minute in
            let candidate = minute..<(minute + 30)
            return !occupied.contains { $0.overlaps(candidate) }
        }
    }

    private static func authoredInterval(_ task: PlanningTask) -> Range<Int>? {
        guard let start = PlanningDateKey.minutes(task.startTime) else { return nil }
        let duration = task.durationMinutes > 0 ? min(task.durationMinutes, 1440) : 60
        return start..<min(1440, start + duration)
    }

    private static func arrange(_ tasks: [PlanningTask], on day: PlanningCalendarDay) -> [PlanningCalendarOccurrence] {
        let explicit = tasks.map { authoredInterval($0) }
        var reserved = explicit.compactMap { $0 }
        var next = 600
        let occurrences = zip(tasks, explicit).map { task, interval in
            var slot = interval
            if task.startTime.isEmpty {
                while next <= 1410 {
                    let candidate = next..<(next + 30)
                    next += 30
                    if !reserved.contains(where: { $0.overlaps(candidate) }) {
                        slot = candidate
                        reserved.append(candidate)
                        break
                    }
                }
            }
            return PlanningCalendarOccurrence(task: task, day: day, interval: slot)
        }
        return sorted(occurrences)
    }

    private static func sorted(_ items: [PlanningCalendarOccurrence]) -> [PlanningCalendarOccurrence] {
        items.sorted {
            let lhs = $0.interval?.lowerBound ?? -1
            let rhs = $1.interval?.lowerBound ?? -1
            if lhs != rhs { return lhs < rhs }
            let order = $0.title.compare($1.title, locale: Locale(identifier: "ru_RU"))
            return order == .orderedSame ? $0.id < $1.id : order == .orderedAscending
        }
    }
}

struct PlanningCalendarPlacement: Identifiable {
    let event: PlanningCalendarOccurrence
    let minutes: Range<Int>
    let column: Int
    let columns: Int

    var id: String { event.id }

    static func layout(_ events: [PlanningCalendarOccurrence]) -> [Self] {
        let ordered = events.compactMap { event in event.interval.map { (event, $0) } }.sorted {
            if $0.1.lowerBound != $1.1.lowerBound { return $0.1.lowerBound < $1.1.lowerBound }
            if $0.1.upperBound != $1.1.upperBound { return $0.1.upperBound > $1.1.upperBound }
            return $0.0.id < $1.0.id
        }
        var result: [Self] = []
        var group: [(PlanningCalendarOccurrence, Range<Int>, Int)] = []
        var columnEnds: [Int] = []
        var end = -1
        func flush() {
            result.append(contentsOf: group.map { .init(event: $0.0, minutes: $0.1, column: $0.2, columns: columnEnds.count) })
            columnEnds.removeAll(keepingCapacity: true)
            group.removeAll(keepingCapacity: true)
        }
        for (event, minutes) in ordered {
            if minutes.lowerBound >= end { flush() }
            let column = columnEnds.firstIndex(where: { $0 <= minutes.lowerBound }) ?? columnEnds.count
            if column == columnEnds.count { columnEnds.append(minutes.upperBound) }
            else { columnEnds[column] = minutes.upperBound }
            group.append((event, minutes, column))
            end = max(end, minutes.upperBound)
        }
        flush()
        return result
    }
}

struct PlanningCalendarTaskSchedule: Equatable, Encodable {
    let dueOn: String
    let startTime: String
    let durationMinutes: Int

    init(_ task: PlanningTask) {
        dueOn = task.dueOn
        startTime = task.startTime
        durationMinutes = task.durationMinutes
    }

    init(day: String, minutes: Range<Int>) {
        dueOn = day
        startTime = PlanningDateKey.clock(minutes.lowerBound)
        durationMinutes = minutes.count
    }

    init(subscriptionDay: String) {
        self.init(dueOn: subscriptionDay, startTime: "", durationMinutes: 30)
    }

    func moving(to day: String) -> Self {
        Self(dueOn: day, startTime: startTime, durationMinutes: durationMinutes)
    }

    private init(dueOn: String, startTime: String, durationMinutes: Int) {
        self.dueOn = dueOn
        self.startTime = startTime
        self.durationMinutes = durationMinutes
    }
}

enum PlanningCalendarDrag {
    case range
    case move
    case resize

    static func range(from first: Double, to last: Double) -> Range<Int> {
        let start = max(0, min(1425, Int(floor(min(first, last) / 15)) * 15))
        let end = min(1440, max(start + 15, Int(ceil(max(first, last) / 15)) * 15))
        return start..<end
    }

    static func move(_ original: Range<Int>, by delta: Double) -> Range<Int> {
        let start = max(0, min(1440 - original.count, original.lowerBound + snappedDelta(delta)))
        return start..<(start + original.count)
    }

    static func resize(_ original: Range<Int>, by delta: Double) -> Range<Int> {
        let end = min(1440, max(original.lowerBound + 15, original.upperBound + snappedDelta(delta)))
        return original.lowerBound..<end
    }

    private static func snappedDelta(_ delta: Double) -> Int {
        Int(floor(delta / 15 + 0.5)) * 15
    }
}
