import Foundation
#if canImport(UIKit)
import SwiftUI
#endif

// One incompatible entry must not discard the rest of the inbox.
private struct InboxEntry<Value: Decodable>: Decodable {
    let value: Value?
    init(from decoder: Decoder) throws {
        do { value = try Value(from: decoder) }
        catch is DecodingError { value = nil }
    }
}

struct NativeNotificationInbox: Decodable {
    fileprivate var notifications: [NativeNotice]
    fileprivate var preferences: NativeNotificationPreferences?
    fileprivate let reminders: [NativeReminder]
    fileprivate let delivery: Delivery?
    let incomplete: Bool
    let preferencesAvailable: Bool

    private enum CodingKeys: CodingKey { case notifications, preferences, reminders, delivery }

    init(from decoder: Decoder) throws {
        let data = try decoder.container(keyedBy: CodingKeys.self)
        let notices = try data.decode([InboxEntry<NativeNotice>].self, forKey: .notifications)
        let scheduled = try data.decodeIfPresent([InboxEntry<NativeReminder>].self, forKey: .reminders)
        let settings = try data.decodeIfPresent(InboxEntry<NativeNotificationPreferences>.self, forKey: .preferences)
        notifications = notices.compactMap(\.value)
        reminders = scheduled?.compactMap(\.value) ?? []
        preferences = settings?.value
        // Explicit null means the server has no settings yet. Never overwrite unreadable preferences.
        preferencesAvailable = data.contains(.preferences) && (settings == nil || settings?.value != nil)
        delivery = try data.decodeIfPresent(InboxEntry<Delivery>.self, forKey: .delivery)?.value
        incomplete = notifications.count != notices.count || reminders.count != scheduled?.count ||
            !preferencesAvailable || delivery == nil
    }


    var hasUnread: Bool { notifications.contains { !$0.read } }

    fileprivate struct Delivery: Decodable {
        let emailEnabled: Bool
    }

    #if canImport(UIKit)
    static func load(store: RollappStore, preview: Bool) async throws -> Self {
        let path = preview ? "/api/notifications?preview=1" : "/api/notifications"
        return try JSONDecoder().decode(Self.self, from: await store.nativeData(path: path))
    }
    #endif
}

private struct NativeNotice: Decodable, Identifiable {
    let id: String
    let kind: String
    let title: String
    let localDay: String
    let localTime: String
    let preview: String?
    let nearbyFriend: Bool?
    let reminderId: String?
    let bookingId: UUID?
    let bookingStatus: String?
    let actionPath: String?
    var read: Bool

    #if canImport(UIKit)
    var subscriptionDay: String? {
        guard kind == "custom", let path = actionPath, path.hasPrefix("/app/planning?"),
              let url = URL(string: path, relativeTo: RollappURL.origin)?.absoluteURL,
              let components = URLComponents(url: url, resolvingAgainstBaseURL: false),
              case let .planning(planner) = NativePlatformRoute(components),
              planner.section == .calendar, planner.space == NativeCalendarSubscription.spaceID else { return nil }
        return planner.day
    }
    #endif

    var category: (label: String, symbol: String) {
        if kind.hasPrefix("booking_") { return ("Запись", "calendar.badge.checkmark") }
        if nearbyFriend == true { return ("Друзья", "mappin") }
        switch kind {
        case "medication": return ("Здоровье", "pills")
        case "daily_overview": return ("Обзор дня", "calendar")
        default: return ("Напоминание", "bell")
        }
    }
}

private struct NativeNotificationPreferences: Decodable {
    var timeZone = TimeZone.current.identifier
    var medicationReminders = false
    var dailyOverview = false
    var bookingEmail = true

    var request: [String: Any] {
        ["timeZone": timeZone, "medicationReminders": medicationReminders,
         "dailyOverview": dailyOverview, "bookingEmail": bookingEmail]
    }
}

private struct NativeReminder: Decodable, Identifiable {
    let id: UUID
    let title: String
    let startOn: String
    let remindAt: String
    let repeatsDaily: Bool
}

#if canImport(UIKit)
struct NativeNotificationsScreen: View {
    @Environment(\.dismiss) private var dismiss
    @Environment(\.scenePhase) private var scenePhase
    @EnvironmentObject private var store: RollappStore
    let account: RollappAccount
    @Binding var hasUnread: Bool
    let onShellAction: (RollappShellAction) -> Void

    @State private var section = SectionID.inbox
    @State private var model: NativeNotificationInbox?
    @State private var reminderRoute: ReminderRoute?
    @State private var destination: Destination?
    @State private var showingFriendMap = false
    @State private var afterFriendMap: RollappShellAction?
    @State private var loadError: String?
    @State private var operationError: String?
    @State private var revision = 0

    private enum SectionID {
        case inbox, preferences
    }

    private struct ReminderRoute: Identifiable {
        let id = UUID()
        let reminder: NativeReminder?
        let timeZone: String
    }

    private enum Destination: Identifiable {
        case day(String), subscriptionDay(String), medications
        case booking(address: String, request: UUID?, slot: UUID?)

        var id: String {
            switch self {
            case let .day(day): return "day/" + day
            case let .subscriptionDay(day): return "subscription-day/" + day
            case .medications: return "medications"
            case let .booking(address, request, slot): return "booking/" + address + "/" + ((request ?? slot)?.uuidString ?? "")
            }
        }
    }

    private var canAccessHealth: Bool {
        account.accountType != "business" && (account.enabledSpheres?.contains("health") ?? (account.canDiscoverSpheres == true))
    }

    var body: some View {
        RollappMessagePanel { _ in
            VStack(spacing: 0) {
                HStack(spacing: RollappStyle.gap) {
                    Text("Оповещения").font(RollappStyle.font(24, weight: 600))
                        .accessibilityAddTraits(.isHeader)
                    Spacer(minLength: 0)
                    Button { dismiss() } label: { RollappControl(symbol: "xmark") }
                        .buttonStyle(.plain)
                        .accessibilityLabel("Закрыть оповещения")
                        .keyboardShortcut(.cancelAction)
                }
                .padding([.horizontal, .top], 16)
                if let model {
                    ScrollView {
                        LazyVStack(alignment: .leading, spacing: 14) {
                            if model.incomplete {
                                Text("Часть данных не удалось загрузить. Обновите оповещения.")
                                    .font(RollappStyle.fieldHint).foregroundStyle(RollappStyle.muted)
                                Button("Обновить") { revision += 1 }
                                    .buttonStyle(RollappPageActionStyle())
                            }
                            switch section {
                            case .inbox: inbox(model)
                            case .preferences:
                                reminders(model)
                                if model.preferencesAvailable { preferences(model) }
                            }
                        }
                        .frame(maxWidth: 720, alignment: .leading)
                        .padding(16)
                        .frame(maxWidth: .infinity)
                    }
                    .id(section)
                    .rollappTransparentScrollEdge(.vertical)
                    .refreshable { await load() }
                } else if let loadError {
                    ScrollView {
                        VStack(spacing: 16) {
                            RollappEmptyState(symbol: "bell.slash", title: "Оповещения недоступны",
                                              message: loadError, compact: true)
                            Button("Повторить") { revision += 1 }
                                .buttonStyle(RollappPageActionStyle(stretches: true))
                        }
                        .padding(16)
                    }
                } else {
                    Spacer()
                    ProgressView("Загружаем оповещения…")
                    Spacer()
                }
            }
            .safeAreaInset(edge: .bottom, spacing: 0) { footer }
        }
        .task(id: "\(scenePhase)-\(revision)") {
            guard scenePhase == .active else { return }
            while !Task.isCancelled {
                if !store.isSaving && reminderRoute == nil { await load() }
                let waiting = model == nil && loadError == nil
                try? await Task.sleep(for: .seconds(waiting ? 1 : 60))
            }
        }
        .sheet(item: $reminderRoute, onDismiss: { revision += 1 }) { route in
            NativeReminderEditor(reminder: route.reminder, timeZoneID: route.timeZone)
        }
        .sheet(item: $destination, onDismiss: { revision += 1 }) { target in
            switch target {
            case let .day(day):
                PlanningTasksScreen(page: .init(title: "To Do", symbol: "checklist",
                    endpoint: "/api/planning/tasks?space=main", collection: "tasks", intro: "Задачи и встречи"),
                    initialDay: day)
            case let .subscriptionDay(day):
                PlanningTasksScreen(page: PlanningTasksScreen.calendarPage, initialDay: day, initialPeriod: .day,
                                    initialSpace: NativeCalendarSubscription.spaceID)
            case .medications:
                NavigationStack {
                    NativeModuleScreen(page: .init(title: "Препараты", symbol: "pills",
                        endpoint: "/api/health/medications", collection: "medications", intro: "Схемы приёма и напоминания"))
                    .toolbar {
                        ToolbarItem(placement: .cancellationAction) {
                            Button("Закрыть", systemImage: "xmark") { destination = nil }
                        }
                    }
                }
            case let .booking(address, request, slot):
                NativeBookingCalendarScreen(address: address, initialBookingID: request, initialSlotID: slot)
            }
        }
        .fullScreenCover(isPresented: $showingFriendMap, onDismiss: finishFriendMap) {
            FriendsScreen(initialSection: nil) { action in
                afterFriendMap = action
                showingFriendMap = false
            }
        }
        .rollappError($operationError)
    }

    private func finishFriendMap() {
        revision += 1
        if let afterFriendMap {
            self.afterFriendMap = nil
            onShellAction(afterFriendMap)
        }
    }

    @ViewBuilder private var footer: some View {
        if let model {
            RollappSheetFooter(maximumWidth: 720) {
                if section == .preferences {
                    Button { section = .inbox } label: { RollappControl(symbol: "arrow.left") }
                        .buttonStyle(.plain)
                        .accessibilityLabel("Назад к оповещениям")
                    Button("Добавить напоминание") { edit(nil, model: model) }
                        .buttonStyle(RollappPageActionStyle(filled: true, stretches: true))
                        .disabled(!model.preferencesAvailable || store.isSaving || store.isRefreshing)
                } else if model.hasUnread {
                    Button("Прочитать всё") { Task { await markRead() } }
                        .buttonStyle(RollappPageActionStyle(filled: true, stretches: true))
                        .disabled(store.isSaving || store.isRefreshing)
                    Button { section = .preferences } label: { RollappControl(symbol: "gearshape") }
                        .buttonStyle(.plain)
                        .accessibilityLabel("Настройки")
                } else {
                    Button("Настройки") { section = .preferences }
                        .buttonStyle(RollappPageActionStyle(stretches: true))
                }
            }
        }
    }

    @ViewBuilder private func inbox(_ model: NativeNotificationInbox) -> some View {
        if model.notifications.isEmpty && !model.incomplete {
            RollappEmptyState(symbol: "bell", title: "Пока тихо",
                message: "Новые события появятся здесь, а непрочитанные будут отмечены на колокольчике.", compact: true)
        }
        ForEach(model.notifications) { notice in
            VStack(alignment: .leading, spacing: 10) {
                noticeHeader(notice, model: model)
                if notice.kind == "booking_request" {
                    if notice.bookingStatus == "pending", let bookingID = notice.bookingId {
                        Button("Открыть запрос") {
                            destination = .booking(address: account.address, request: bookingID, slot: nil)
                        }
                        .buttonStyle(RollappPageActionStyle())
                        .disabled(store.isSaving || store.isRefreshing)
                    } else {
                        Text(bookingLabel(notice.bookingStatus)).font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
                    }
                }
            }
            .padding(12)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(notice.read ? RollappStyle.card : RollappStyle.secondary, in: RoundedRectangle(cornerRadius: 14))
            .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(RollappStyle.border))
        }
    }

    @ViewBuilder private func noticeHeader(_ notice: NativeNotice, model: NativeNotificationInbox) -> some View {
        switch notice.kind {
        case _ where notice.nearbyFriend == true:
            Button { showingFriendMap = true } label: { noticeContent(notice) }.buttonStyle(.plain)
        case "medication" where canAccessHealth:
            Button { destination = .medications } label: { noticeContent(notice) }.buttonStyle(.plain)
        case "daily_overview":
            Button { destination = .day(notice.localDay) } label: { noticeContent(notice) }.buttonStyle(.plain)
        case "custom":
            if let day = notice.subscriptionDay {
                Button { destination = .subscriptionDay(day) } label: { noticeContent(notice) }.buttonStyle(.plain)
            } else if let id = notice.reminderId.flatMap({ UUID(uuidString: $0) }),
                      let reminder = model.reminders.first(where: { $0.id == id }) {
                Button { edit(reminder, model: model) } label: { noticeContent(notice) }
                    .buttonStyle(.plain)
                    .accessibilityHint("Редактировать напоминание")
                    .disabled(store.isSaving || store.isRefreshing)
            } else {
                noticeContent(notice)
            }
        case "booking_confirmed", "booking_declined", "booking_cancelled":
            if let booking = NativeBookingCalendarRoute.guestDestination(notice.actionPath) {
                Button { destination = .booking(address: booking.address, request: nil, slot: booking.slot) } label: {
                    noticeContent(notice)
                }
                .buttonStyle(.plain)
            } else {
                noticeContent(notice)
            }
        default:
            noticeContent(notice)
        }
    }

    private func noticeContent(_ notice: NativeNotice) -> some View {
        HStack(alignment: .top, spacing: 12) {
            RollappGlyph(symbol: notice.category.symbol)
                .foregroundStyle(RollappStyle.muted).accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 4) {
                Text(notice.category.label).font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
                Text(notice.title).font(RollappStyle.font(18, weight: 600))
                Text("\(notice.localDay) · \(notice.localTime)").font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
                if let preview = notice.preview?.nonempty { Text(preview).font(RollappStyle.font(18)).lineSpacing(6) }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            if !notice.read {
                Circle().fill(RollappStyle.primary).frame(width: 8, height: 8)
                    .accessibilityLabel("Непрочитанное")
            }
        }
        .frame(minHeight: RollappStyle.control)
        .contentShape(Rectangle())
    }

    private func bookingLabel(_ status: String?) -> String {
        switch status {
        case "confirmed": return "Запрос подтверждён"
        case "declined": return "Запрос отклонён"
        default: return "Запрос закрыт"
        }
    }

    @ViewBuilder private func reminders(_ model: NativeNotificationInbox) -> some View {
        if model.reminders.isEmpty {
            ContentUnavailableView("Нет активных напоминаний", systemImage: "alarm",
                description: Text("Добавьте разовое напоминание или расписание на каждый день."))
        }
        ForEach(model.reminders) { reminder in
            Button { edit(reminder, model: model) } label: {
                HStack(spacing: 12) {
                    RollappGlyph(symbol: "alarm").accessibilityHidden(true)
                    VStack(alignment: .leading, spacing: 4) {
                        Text(reminder.title).font(RollappStyle.font(18, weight: 600))
                        Text(scheduleLabel(
                            day: reminder.startOn, time: reminder.remindAt, daily: reminder.repeatsDaily
                        ))
                        .font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    Image(systemName: "chevron.right").foregroundStyle(RollappStyle.muted).accessibilityHidden(true)
                }
                .padding(12)
                .frame(minHeight: RollappStyle.control)
                .background(RollappStyle.card, in: RoundedRectangle(cornerRadius: 14))
                .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(RollappStyle.border))
            }
            .buttonStyle(.plain)
        }
    }

    private func preferences(_ model: NativeNotificationInbox) -> some View {
        let settings = model.preferences ?? .init()
        return VStack(alignment: .leading, spacing: 16) {
            Text("Автоматические напоминания").font(RollappStyle.font(18, weight: 600))
            if canAccessHealth {
                preferenceToggle("Приём препаратов", detail: "По расписанию активных препаратов в «Здоровье».",
                                 key: \.medicationReminders, settings: settings)
            }
            preferenceToggle("Утренний обзор", detail: "Задачи и встречи на текущий день в 08:00.",
                             key: \.dailyOverview, settings: settings)
            Divider()
            Text("Записи на услуги").font(RollappStyle.font(18, weight: 600))
            preferenceToggle("Email", detail: "Письма о новых запросах и изменениях записи.",
                             key: \.bookingEmail, settings: settings, available: model.delivery?.emailEnabled == true)
            Text("Часовой пояс · \(settings.timeZone)")
                .font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
        }
    }

    private func preferenceToggle(_ label: String, detail: String,
        key: WritableKeyPath<NativeNotificationPreferences, Bool>,
        settings: NativeNotificationPreferences, available: Bool = true
    ) -> some View {
        Toggle(isOn: Binding(get: { available && settings[keyPath: key] }, set: { value in
            var updated = settings
            if !canAccessHealth { updated.medicationReminders = false }
            updated[keyPath: key] = value
            Task { await savePreferences(updated) }
        })) {
            VStack(alignment: .leading, spacing: 4) {
                Text(label).font(RollappStyle.font(18))
                Text(detail).font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
            }
        }
        .frame(minHeight: RollappStyle.control)
        .disabled(!available || store.isSaving || store.isRefreshing)
    }

    private func load() async {
        do {
            let inbox = try await NativeNotificationInbox.load(store: store, preview: account.previewSubscriptionNotifications == true)
            try Task.checkCancellation()
            guard !store.isSaving else { return }
            model = inbox
            hasUnread = inbox.hasUnread
            loadError = nil
        } catch is CancellationError {
            return
        } catch {
            if model == nil { loadError = error is DecodingError ? "Сервер вернул неполные данные." : error.localizedDescription }
        }
    }

    private func edit(_ reminder: NativeReminder?, model: NativeNotificationInbox) {
        reminderRoute = .init(reminder: reminder, timeZone: model.preferences?.timeZone ?? TimeZone.current.identifier)
    }

    private func markRead() async {
        let ids = model?.notifications.filter { !$0.read }.map(\.id) ?? []
        guard !ids.isEmpty else { return }
        do {
            _ = try await store.nativeJSON(path: "/api/notifications/read", method: "POST", object: ["ids": ids])
            if let notices = model?.notifications {
                model?.notifications = notices.map {
                    var notice = $0
                    if ids.contains(notice.id) { notice.read = true }
                    return notice
                }
            }
            hasUnread = model?.hasUnread == true
        } catch { operationError = error.localizedDescription }
    }

    private func savePreferences(_ settings: NativeNotificationPreferences) async {
        struct Response: Decodable { let preferences: NativeNotificationPreferences }
        do {
            let data = try await store.nativeJSON(path: "/api/notifications/preferences", method: "PATCH", object: settings.request)
            model?.preferences = try JSONDecoder().decode(Response.self, from: data).preferences
        } catch { operationError = error.localizedDescription }
    }

}

private struct NativeReminderEditor: View {
    @EnvironmentObject private var store: RollappStore
    let reminder: NativeReminder?
    let timeZone: TimeZone
    @State private var title: String
    @State private var scheduled: Date
    @State private var repeatsDaily: Bool
    @State private var requestID = UUID()

    init(reminder: NativeReminder?, timeZoneID: String) {
        self.reminder = reminder
        let zone = TimeZone(identifier: timeZoneID) ?? .current
        timeZone = zone
        let initial = reminder.flatMap {
            Self.formatter("yyyy-MM-dd HH:mm", zone).date(from: "\($0.startOn) \($0.remindAt)")
        }
        let nextQuarterHour = ceil((Date().timeIntervalSince1970 + 30 * 60) / (15 * 60)) * (15 * 60)
        _scheduled = State(initialValue: initial ?? Date(timeIntervalSince1970: nextQuarterHour))
        _repeatsDaily = State(initialValue: reminder?.repeatsDaily ?? false)
        _title = State(initialValue: reminder?.title ?? "")
    }

    var body: some View {
        let future = repeatsDaily || scheduled > Date()
        let valid = !title.trimmed.isEmpty && title.trimmed.count <= 160 && future
        RollappForm(title: reminder == nil ? "Новое напоминание" : "Редактировать напоминание",
                    valid: valid, delete: reminder.map { item in { try await remove(item) } }) {
            Section("О чём напомнить") {
                TextField("Например, полить цветы", text: $title)
            }
            Section("Как повторять") {
                Picker("Режим", selection: $repeatsDaily) {
                    Text("Один раз").tag(false)
                    Text("Каждый день").tag(true)
                }.pickerStyle(.inline)
            }
            Section {
                DatePicker(repeatsDaily ? "Начать с даты" : "Дата", selection: $scheduled, displayedComponents: .date)
                DatePicker("Время", selection: $scheduled, displayedComponents: .hourAndMinute)
            } footer: {
                Text("Часовой пояс · \(timeZone.identifier)")
            }
            .environment(\.timeZone, timeZone)
            Section("Когда напомнить") {
                Text(scheduleLabel(day: day, time: time, daily: repeatsDaily))
                if !future { Text("Для разового напоминания выберите время в будущем.").foregroundStyle(.red) }
            }
        } save: {
            var body: [String: Any] = ["title": title.trimmed, "startOn": day, "remindAt": time,
                                       "repeatsDaily": repeatsDaily]
            if let reminder {
                _ = try await store.nativeJSON(path: "/api/notifications/reminders/\(reminder.id.uuidString.lowercased())",
                                               method: "PATCH", object: body)
            } else {
                body["id"] = requestID.uuidString.lowercased()
                body["timeZone"] = timeZone.identifier
                _ = try await store.nativeJSON(path: "/api/notifications/reminders", method: "POST", object: body)
            }
        }
    }

    private var day: String { Self.formatter("yyyy-MM-dd", timeZone).string(from: scheduled) }
    private var time: String { Self.formatter("HH:mm", timeZone).string(from: scheduled) }

    private func remove(_ reminder: NativeReminder) async throws {
        _ = try await store.nativeJSON(path: "/api/notifications/reminders/\(reminder.id.uuidString.lowercased())",
                                       method: "DELETE", object: nil)
    }

    private static func formatter(_ format: String, _ zone: TimeZone) -> DateFormatter {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.calendar = Calendar(identifier: .gregorian)
        formatter.timeZone = zone
        formatter.dateFormat = format
        return formatter
    }
}

private func scheduleLabel(day: String, time: String, daily: Bool) -> String {
    let formatter = DateFormatter()
    formatter.locale = Locale(identifier: "ru_RU")
    formatter.timeZone = TimeZone(secondsFromGMT: 0)
    formatter.dateFormat = "yyyy-MM-dd"
    let date = formatter.date(from: day)
    formatter.dateFormat = "d MMMM"
    let label = date.map(formatter.string(from:)) ?? day
    return daily ? "Каждый день с \(label) в \(time)" : "\(label) в \(time)"
}

#endif
