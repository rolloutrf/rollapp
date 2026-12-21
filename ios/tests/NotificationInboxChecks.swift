import Foundation

@main
struct NotificationInboxChecks {
    static func main() throws {
        func read(_ json: String) throws -> NativeNotificationInbox {
            try JSONDecoder().decode(NativeNotificationInbox.self, from: Data(json.utf8))
        }
        let notice = #"{"id":"100","kind":"custom","title":"Встреча","localDay":"2026-12-01","localTime":"09:00","read":false}"#
        let payload = """
        {"notifications":[\(notice)],"reminders":[],"preferences":null,"delivery":{"emailEnabled":true}}
        """
        let valid = try read(payload)
        precondition(valid.hasUnread && valid.preferencesAvailable && !valid.incomplete)
        let partial = try read(payload.replacingOccurrences(of: "[{", with: "[null,{}, {"))
        precondition(partial.incomplete && partial.hasUnread)
        let settings = try read(payload.replacingOccurrences(of: "null", with: "{}"))
        precondition(settings.hasUnread && !settings.preferencesAvailable && settings.incomplete)
        let legacy = try read(#"{"notifications":[]}"#)
        precondition(legacy.incomplete && !legacy.hasUnread && !legacy.preferencesAvailable)
        let invalid = try? read(#"{"error":"Отказано"}"#)
        precondition(invalid == nil)
        print("PASS notification decoding, partial records, unread and preference guards")
    }
}
