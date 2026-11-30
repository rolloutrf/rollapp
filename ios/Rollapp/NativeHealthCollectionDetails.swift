import SwiftUI

struct NativeHealthRecordSection: Identifiable {
    let id: String
    let title: String
    let showTitle: Bool
    let records: [NativeCollectionRecord]
}

extension NativeRecordCollectionSection {
    static func workoutTitle(_ kind: String?) -> String {
        switch kind {
        case "strength": "Силовая тренировка"
        case "running": "Пробежка"
        case "walking": "Ходьба"
        case "cycling": "Велотренировка"
        case "swimming": "Тренировка в бассейне"
        case "mobility": "Мобильность и растяжка"
        case "team_sport": "Игровая тренировка"
        default: "Тренировка"
        }
    }

    func healthSections(_ records: [NativeCollectionRecord]) -> [NativeHealthRecordSection] {
        if self == .workouts {
            return [
                .init(id: "planned", title: "Предстоящие", showTitle: true,
                      records: records.filter { $0.string("status") == "planned" }),
                .init(id: "history", title: "История", showTitle: false,
                      records: records.filter { $0.string("status") != "planned" }),
            ].filter { !$0.records.isEmpty }
        }
        return [
            .init(id: "active", title: "Принимаю сейчас", showTitle: false,
                  records: records.filter { $0.string("status") == "active" }),
            .init(id: "planned", title: "Запланировано", showTitle: false,
                  records: records.filter { $0.string("status") == "planned" }),
            .init(id: "history", title: "Приостановлено и завершено", showTitle: true,
                  records: records.filter { $0.string("status") != "active" && $0.string("status") != "planned" }),
        ].filter { !$0.records.isEmpty }
    }

    func initialRecordOrder(_ records: [NativeCollectionRecord]) -> [NativeCollectionRecord] {
        switch self {
        case .workouts: return records.sorted(by: workoutPrecedes)
        case .medications: return records.sorted(by: medicationPrecedes)
        default: return records
        }
    }

    private func workoutPrecedes(_ left: NativeCollectionRecord, _ right: NativeCollectionRecord) -> Bool {
        let order = [left, right].map { Int($0.string("sortOrder") ?? "") ?? 0 }
        if order[0] != order[1] { return order[0] < order[1] }
        let statuses = ["planned", "completed", "skipped"]
        let ranks = [left, right].map { statuses.firstIndex(of: $0.string("status") ?? "") ?? statuses.count }
        if ranks[0] != ranks[1] { return ranks[0] < ranks[1] }
        let dates = [left, right].map { ($0.string("workoutOn") ?? "") + "T" + ($0.string("startTime") ?? "00:00") }
        if dates[0] != dates[1] { return ranks[0] == 0 ? dates[0] < dates[1] : dates[0] > dates[1] }
        return ranks[0] != 0 && (left.string("updatedAt") ?? "") > (right.string("updatedAt") ?? "")
    }

    private func medicationPrecedes(_ left: NativeCollectionRecord, _ right: NativeCollectionRecord) -> Bool {
        let statuses = ["active", "planned", "paused", "completed"]
        let ranks = [left, right].map { statuses.firstIndex(of: $0.string("status") ?? "") ?? statuses.count }
        if ranks[0] != ranks[1] { return ranks[0] < ranks[1] }
        switch ranks[0] {
        case 0, 1:
            let values = [left, right].map {
                ranks[0] == 0 ? $0.scheduleTimes.first ?? "99:99" : $0.string("startOn") ?? "9999-12-31"
            }
            if values[0] != values[1] { return values[0] < values[1] }
            return left.title.compare(right.title, locale: Locale(identifier: "ru_RU")) == .orderedAscending
        default:
            let values = [left, right].map { $0.string("endOn") ?? $0.string("updatedAt") ?? "" }
            return values[0] > values[1]
        }
    }
}

extension NativeCollectionRecord {
    var scheduleTimes: [String] {
        NativeMedicationTime.normalized(values["scheduleTimes"] as? [String] ?? [])
    }

    var workoutSymbol: String {
        switch string("workoutType") {
        case "strength": return "dumbbell"
        case "running": return "figure.run"
        case "walking": return "figure.walk"
        case "cycling": return "bicycle"
        case "swimming": return "figure.pool.swim"
        case "mobility": return "figure.flexibility"
        case "team_sport": return "trophy"
        default: return "figure.cooldown"
        }
    }
}

struct NativeHealthCardDetails: View {
    let record: NativeCollectionRecord
    let configuration: NativeCollectionConfiguration

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            if record.section == .workouts { workoutDetails }
            else { medicationDetails }
        }
        .multilineTextAlignment(.leading)
    }

    @ViewBuilder private var workoutDetails: some View {
        fact(label("workoutType"), record.workoutSymbol)
        let schedule = [date("workoutOn"), record.string("startTime")].compactMap { $0 }.joined(separator: " · ")
        fact(schedule.nonempty, "calendar")
        fact(record.string("durationMinutes").map { "\($0) мин" }, "timer")
        let distance = record.string("distanceKm").flatMap(Double.init)?.formatted(.number.locale(Locale(identifier: "ru_RU")))
        fact(distance.map { "\($0) км" }, "point.topleft.down.to.point.bottomright.curvepath")
        fact(record.string("calories").map { "\($0) ккал" }, "flame")
        fact(label("intensity"), "gauge.with.dots.needle.50percent")
        prose("notes")
    }

    @ViewBuilder private var medicationDetails: some View {
        fact(record.string("purpose") ?? label("medicationForm"))
        fact(record.string("dosage"), "pill")
        let times = record.scheduleTimes.joined(separator: ", ")
        let schedule = record.string("frequency") == "custom" && times.isEmpty ? "Схема не указана" :
            [label("frequency"), times.nonempty].compactMap { $0 }.joined(separator: " · ")
        fact(schedule.nonempty, "clock")
        fact(period, "calendar")
        fact(record.string("prescriber"), "stethoscope")
        prose("instructions")
        prose("notes")
    }

    private var period: String {
        switch (date("startOn"), date("endOn")) {
        case let (start?, end?): "\(start) — \(end)"
        case let (start?, nil): "С \(start)"
        case let (nil, end?): "До \(end)"
        default: "Период не указан"
        }
    }

    private func label(_ key: String) -> String? { record.label(key, configuration: configuration) }

    private func date(_ key: String) -> String? {
        record.string(key).flatMap(NativePlanningDateField.display)
    }

    @ViewBuilder private func fact(_ value: String?, _ symbol: String? = nil) -> some View {
        if let value {
            HStack(alignment: .firstTextBaseline, spacing: RollappStyle.gap) {
                if let symbol { Image(systemName: symbol).accessibilityHidden(true) }
                Text(value)
            }
            .font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
        }
    }

    @ViewBuilder private func prose(_ key: String) -> some View {
        if let value = record.string(key) {
            Text(value).font(RollappStyle.font(13)).lineLimit(3)
        }
    }
}
