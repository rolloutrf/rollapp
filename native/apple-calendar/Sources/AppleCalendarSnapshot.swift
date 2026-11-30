import Foundation
import EventKit

struct DeviceEvent: Encodable { let id: String; let title: String; let description: String; let start: String; let end: String; let allDay: Bool; let calendar: String }
struct Snapshot: Encodable { let deviceId: String; let deviceName: String; let from: String; let to: String; let timeZone: String; let events: [DeviceEvent] }
func capped(_ text: String, _ limit: Int) -> String {
    var result = "", size = 0
    for character in text { let value = String(character); let length = value.utf16.count; if size + length > limit { break }; result += value; size += length }
    return result
}
enum AppleCalendarSnapshot {
    struct CaptureError: LocalizedError {
        let message: String
        var errorDescription: String? { message }
    }

    static func capture(store: EKEventStore, calendars: [EKCalendar], deviceID: String, deviceName: String,
                        now: Date = .now, zone: TimeZone = .current) throws -> Snapshot {
        guard EKEventStore.authorizationStatus(for: .event) == .fullAccess else {
            throw CaptureError(message: "Разрешите доступ к календарям устройства.")
        }
        guard !calendars.isEmpty else {
            throw CaptureError(message: "Выберите хотя бы один доступный календарь.")
        }
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = zone
        let today = calendar.startOfDay(for: now)
        guard let from = calendar.date(byAdding: .day, value: -30, to: today),
              let to = calendar.date(byAdding: .day, value: 365, to: today),
              let until = calendar.date(byAdding: .day, value: 1, to: to) else {
            throw CaptureError(message: "Не удалось определить период синхронизации.")
        }
        let native = store.events(matching: store.predicateForEvents(withStart: from, end: until, calendars: calendars))
        guard native.count <= 5000 else {
            throw CaptureError(message: "Больше 5000 событий. Выберите меньше календарей.")
        }
        let iso = ISO8601DateFormatter()
        iso.formatOptions = [.withInternetDateTime]
        let day = DateFormatter()
        day.calendar = calendar
        day.locale = Locale(identifier: "en_US_POSIX")
        day.timeZone = zone
        day.dateFormat = "yyyy-MM-dd"
        var unique: [String: DeviceEvent] = [:]
        for event in native {
            guard event.endDate > event.startDate else {
                throw CaptureError(message: "В календаре есть событие с некорректным окончанием. Исправьте его перед синхронизацией.")
            }
            let base = event.calendarItemExternalIdentifier.flatMap { $0.isEmpty ? nil : $0 } ?? event.calendarItemIdentifier
            let id = base + (event.occurrenceDate.map { ":" + iso.string(from: $0) } ?? ":single")
            let details = [event.notes ?? "", event.location.map { "Место: " + $0 } ?? ""]
                .filter { !$0.isEmpty }.joined(separator: "\n\n")
            unique[id] = DeviceEvent(id: capped(id, 1000), title: capped(event.title ?? "Без названия", 200),
                description: capped(details, 5000), start: iso.string(from: event.startDate),
                end: iso.string(from: event.endDate), allDay: event.isAllDay, calendar: capped(event.calendar.title, 200))
        }
        let name = deviceName.trimmingCharacters(in: .whitespacesAndNewlines)
        return Snapshot(deviceId: deviceID, deviceName: name.isEmpty ? "Apple Calendar" : capped(name, 100),
                        from: day.string(from: from), to: day.string(from: to), timeZone: zone.identifier,
                        events: unique.values.sorted { $0.id < $1.id })
    }

    static func encode(_ snapshot: Snapshot) throws -> Data {
        let data = try JSONEncoder().encode(snapshot)
        guard data.count < 4 * 1024 * 1024 else {
            throw CaptureError(message: "Слишком большой объём событий. Выберите меньше календарей.")
        }
        return data
    }
}
