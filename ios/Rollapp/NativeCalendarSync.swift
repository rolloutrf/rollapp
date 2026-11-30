import Combine
import EventKit
import Foundation
import Security
import UIKit

struct NativeCalendarDeviceStatus: Decodable {
    let connected: Bool
    let title: String?
    let deviceId: UUID?
    let deviceName: String?
    let lastSyncedAt: String?
    let eventCount: Int?

    func permitsUpload(from id: UUID, mayConnect: Bool) -> Bool {
        if connected, let deviceId { return deviceId == id }
        return mayConnect
    }
}

struct NativeCalendarSyncTarget: Hashable, Identifiable {
    let accountID: String
    let spaceID: String
    var id: Self { self }
}

struct NativeCalendarSyncSettings: Codable, Equatable {
    var selected: Set<String> = []
    var automatic = false
}

@MainActor
final class NativeCalendarSync: ObservableObject {
    struct CalendarChoice: Identifiable {
        let id: String
        let title: String
        let source: String
    }

    @Published private(set) var busy = false
    @Published private(set) var access = EKEventStore.authorizationStatus(for: .event)
    @Published private(set) var calendars: [CalendarChoice] = []
    @Published private(set) var revisions: [NativeCalendarSyncTarget: Int] = [:]
    @Published private(set) var automaticErrors: [NativeCalendarSyncTarget: String] = [:]
    @Published private(set) var deviceID: UUID?

    let changes = NotificationCenter.default.publisher(for: .EKEventStoreChanged)
        .debounce(for: .seconds(2), scheduler: RunLoop.main)

    private let eventStore = EKEventStore()
    private let defaults = UserDefaults.standard
    private var activeAccountID: String?
    private var editing: Set<NativeCalendarSyncTarget> = []
    private var lastAutomaticAttempt: [NativeCalendarSyncTarget: Date] = [:]

    func setActiveAccount(_ id: String?) {
        activeAccountID = id
        if id == nil {
            calendars = []
        }
    }

    func beginEditing(_ target: NativeCalendarSyncTarget) {
        editing.insert(target)
    }

    func endEditing(_ target: NativeCalendarSyncTarget) {
        editing.remove(target)
        if editing.isEmpty { calendars = [] }
    }

    func refreshCalendars() {
        access = EKEventStore.authorizationStatus(for: .event)
        calendars = access == .fullAccess
            ? availableCalendars().map { .init(id: $0.calendarIdentifier, title: $0.title, source: $0.source.title) }
            : []
    }

    func loadDeviceID() throws {
        if deviceID == nil { deviceID = try NativeCalendarDeviceIdentity.load() }
    }

    func requestAccess() async throws {
        guard !busy else { return }
        busy = true
        defer { busy = false; refreshCalendars() }
        guard try await eventStore.requestFullAccessToEvents() else {
            throw AppleCalendarSnapshot.CaptureError(message: "Разрешите Rollapp доступ к календарям в настройках конфиденциальности iOS.")
        }
        eventStore.reset()
    }

    func settings(for target: NativeCalendarSyncTarget) -> NativeCalendarSyncSettings {
        settings(for: target.accountID)[target.spaceID] ?? .init()
    }

    func synchronize(_ target: NativeCalendarSyncTarget, settings choice: NativeCalendarSyncSettings,
                     store: RollappStore) async throws {
        try await transfer(target, choice: choice, mayConnect: true, store: store)
    }

    func disconnect(_ target: NativeCalendarSyncTarget, expectedDeviceID: UUID?,
                    store: RollappStore) async throws -> NativeCalendarDeviceStatus {
        guard !busy, activeAccountID == target.accountID else { throw CancellationError() }
        busy = true
        defer { busy = false }
        let status = try await store.disconnectCalendarDevice(target, expectedDeviceID: expectedDeviceID)
        guard !status.connected else { throw RollappAPIError.invalidResponse }
        save(nil, for: target)
        automaticErrors[target] = nil
        revisions[target, default: 0] += 1
        return status
    }

    func updateAutomatically(accountID: String, store: RollappStore) async {
        guard activeAccountID == accountID, EKEventStore.authorizationStatus(for: .event) == .fullAccess else { return }
        for (space, choice) in settings(for: accountID) where choice.automatic && !choice.selected.isEmpty {
            let target = NativeCalendarSyncTarget(accountID: accountID, spaceID: space)
            if Task.isCancelled || activeAccountID != accountID || busy { return }
            guard !editing.contains(target),
                  lastAutomaticAttempt[target].map({ Date().timeIntervalSince($0) >= 30 }) ?? true else { continue }
            lastAutomaticAttempt[target] = .now
            do {
                try await transfer(target, choice: choice, mayConnect: false, store: store)
            } catch is CancellationError {
                continue
            } catch {
                if activeAccountID == accountID { automaticErrors[target] = error.localizedDescription }
            }
        }
    }

    private func transfer(_ target: NativeCalendarSyncTarget, choice: NativeCalendarSyncSettings, mayConnect: Bool,
                          store: RollappStore) async throws {
        guard !busy else { throw RollappAPIError.response(0, "Дождитесь завершения синхронизации.") }
        try validateSource(target, mayConnect: mayConnect)
        busy = true
        defer { busy = false }

        try loadDeviceID()
        guard let deviceID else { throw RollappAPIError.invalidResponse }
        let selected = availableCalendars().filter { choice.selected.contains($0.calendarIdentifier) }
        guard !selected.isEmpty, selected.count == choice.selected.count else {
            throw AppleCalendarSnapshot.CaptureError(message: "Проверьте выбранные календари. Один из них недоступен или список пуст.")
        }
        let name = UIDevice.current.userInterfaceIdiom == .pad ? "iPad" : "iPhone"
        let snapshot = try AppleCalendarSnapshot.capture(store: eventStore, calendars: selected,
                                                         deviceID: deviceID.uuidString.lowercased(), deviceName: name)
        let payload = try AppleCalendarSnapshot.encode(snapshot)
        let uploaded = try await store.synchronizeCalendarDevice(target, deviceID: deviceID, payload: payload,
                                                               mayConnect: mayConnect) {
            try validateSource(target, mayConnect: mayConnect)
            let available = Set(availableCalendars().map(\.calendarIdentifier))
            guard choice.selected.isSubset(of: available) else {
                throw AppleCalendarSnapshot.CaptureError(message: "Список доступных календарей изменился. Проверьте выбор.")
            }
        }
        if uploaded {
            save(choice, for: target)
            lastAutomaticAttempt[target] = .now
            automaticErrors[target] = nil
            revisions[target, default: 0] += 1
        } else {
            save(.init(selected: choice.selected, automatic: false), for: target)
            automaticErrors[target] = "Подключение изменилось. Проверьте устройство в настройках синхронизации Rollapp."
        }
    }

    private func validateSource(_ target: NativeCalendarSyncTarget, mayConnect: Bool) throws {
        try Task.checkCancellation()
        guard activeAccountID == target.accountID, mayConnect || !editing.contains(target) else {
            throw CancellationError()
        }
        guard EKEventStore.authorizationStatus(for: .event) == .fullAccess else {
            throw AppleCalendarSnapshot.CaptureError(message: "Rollapp нужен доступ к календарям устройства.")
        }
    }

    private func availableCalendars() -> [EKCalendar] {
        eventStore.calendars(for: .event).sorted {
            let first = $0.title.localizedCompare($1.title)
            return first == .orderedSame ? $0.source.title.localizedCompare($1.source.title) == .orderedAscending
                : first == .orderedAscending
        }
    }

    private func settingsKey(_ accountID: String) -> String { "rollapp.calendar-device.v1." + accountID }

    private func settings(for accountID: String) -> [String: NativeCalendarSyncSettings] {
        guard let data = defaults.data(forKey: settingsKey(accountID)) else { return [:] }
        return (try? JSONDecoder().decode([String: NativeCalendarSyncSettings].self, from: data)) ?? [:]
    }

    private func save(_ value: NativeCalendarSyncSettings?, for target: NativeCalendarSyncTarget) {
        var all = settings(for: target.accountID)
        all[target.spaceID] = value
        if let data = try? JSONEncoder().encode(all) { defaults.set(data, forKey: settingsKey(target.accountID)) }
    }
}

private enum NativeCalendarDeviceIdentity {
    static func load() throws -> UUID {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: "rf.rollapp.ios.calendar-device",
            kSecAttrAccount as String: "device-id",
        ]
        var result: CFTypeRef?
        let read = query.merging([kSecReturnData as String: true, kSecMatchLimit as String: kSecMatchLimitOne]) { _, new in new }
        let status = SecItemCopyMatching(read as CFDictionary, &result)
        if status == errSecSuccess, let data = result as? Data, let raw = String(data: data, encoding: .utf8),
           let id = UUID(uuidString: raw) { return id }
        if status == errSecItemNotFound {
            let id = UUID()
            let values: [String: Any] = [
                kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
                kSecValueData as String: Data(id.uuidString.utf8),
            ]
            let saved = SecItemAdd(query.merging(values) { _, new in new } as CFDictionary, nil)
            if saved == errSecSuccess { return id }
            if saved == errSecDuplicateItem,
               SecItemCopyMatching(read as CFDictionary, &result) == errSecSuccess,
               let data = result as? Data, let raw = String(data: data, encoding: .utf8),
               let existing = UUID(uuidString: raw) { return existing }
        }
        throw AppleCalendarSnapshot.CaptureError(message: "Не удалось получить идентификатор устройства из Связки ключей.")
    }
}
