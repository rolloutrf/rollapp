import PhotosUI
import SwiftUI
import UIKit

enum NativeBookingCalendarRoute {
    static let spaceID = "booking"
    static let title = "Календарь для бронирования"

    static func endpoint(_ address: String) -> String {
        let segment = address.addingPercentEncoding(withAllowedCharacters: .alphanumerics.union(CharacterSet(charactersIn: "-._~"))) ?? address
        return "/api/profile/\(segment)/calendar"
    }

    static func guestDestination(_ path: String?) -> (address: String, slot: UUID)? {
        guard let path, let route = URLComponents(string: path),
              route.scheme == nil, route.host == nil, route.fragment == nil, path.hasPrefix("/") else { return nil }
        let segments = route.path.split(separator: "/", omittingEmptySubsequences: false)
        guard segments.count == 4, segments[0].isEmpty, segments[2] == "calendar", segments[3] == "book",
              !segments[1].isEmpty, segments[1] != ".", segments[1] != "..",
              let query = route.queryItems, query.count == 1, query[0].name == "slot",
              let slot = query[0].value.flatMap(UUID.init(uuidString:)) else { return nil }
        return (String(segments[1]), slot)
    }
}

struct NativeBookingCalendarScreen: View {
    @Environment(\.dismiss) private var dismiss
    let address: String
    var initialBookingID: UUID? = nil
    var initialSlotID: UUID? = nil
    @State private var selectedDate = Date.now
    @State private var period = PlanningCalendarPeriod.month

    var body: some View {
        NavigationStack {
            Group {
                if initialBookingID != nil {
                    NativeBookingCalendar(address: address, revision: 0, initialBookingID: initialBookingID,
                        planner: .init(selectedDate: $selectedDate, period: $period))
                } else {
                    ScrollView {
                        NativeBookingCalendar(address: address, revision: 0, initialSlotID: initialSlotID, publicSchedule: true)
                            .frame(maxWidth: RollappStyle.collectionWidth)
                            .padding(16)
                            .frame(maxWidth: .infinity)
                    }
                }
            }
            .background(RollappStyle.background.ignoresSafeArea())
            .navigationTitle(initialBookingID == nil ? "Календарь" : NativeBookingCalendarRoute.title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Закрыть") { dismiss() } }
            }
        }
    }
}

struct NativeBookingCalendar: View {
    @EnvironmentObject private var store: RollappStore
    @Environment(\.scenePhase) private var scenePhase
    let address: String
    let revision: Int
    var initialBookingID: UUID? = nil
    var initialSlotID: UUID? = nil
    var planner: NativeBookingPlannerContext? = nil
    var publicSchedule = false

    @State private var data: Snapshot?
    @State private var loadError: String?
    @State private var operationError: String?
    @State private var notice: String?
    @State private var preview = false
    @State private var editing: SlotEditorRoute?
    @State private var review: NativeBookingSlot?
    @State private var selectedMeeting: NativeMeetingType?
    @State private var showAllMeetings = false
    @State private var selectedDay: Date?
    @State private var selectedTime: UUID?
    @State private var selectingZone = false
    @State private var zone = TimeZone.current
    @State private var confirmation: HostDialog?
    @State private var confirming = false
    @State private var busy = false
    @State private var loadGeneration = 0
    @State private var handledInitialBooking = false

    private struct Snapshot: Decodable {
        struct Profile: Decodable { let name: String }
        let profile: Profile
        let isOwner: Bool
        let slots: [NativeBookingSlot]
    }

    private enum SlotEditorRoute: Identifiable {
        case batch
        case interval(NativeBookingSchedule.Selection)

        var id: String { selection.map { String($0.start.timeIntervalSince1970) + "/" + String($0.duration) } ?? "batch" }
        var selection: NativeBookingSchedule.Selection? {
            if case let .interval(value) = self { value } else { nil }
        }
    }

    private struct HostDialog {
        let title: String
        let message: String
        let actions: [HostAction]
    }

    private struct HostAction {
        enum Kind: Hashable { case confirm, payment, decline, cancel, remove }
        let kind: Kind
        let slot: NativeBookingSlot

        var title: String {
            switch kind {
            case .confirm: "Подтвердить запись?"
            case .payment: "Перевод получен?"
            case .decline: "Отклонить запрос?"
            case .cancel: "Отменить запись?"
            case .remove: "Убрать слот?"
            }
        }

        var button: String {
            switch kind {
            case .confirm: "Подтвердить"
            case .payment: "Перевод получен"
            case .decline: "Отклонить"
            case .cancel: "Отменить запись"
            case .remove: "Убрать слот"
            }
        }

        var destructive: Bool { kind == .decline || kind == .cancel || kind == .remove }
    }

    private var endpoint: String { NativeBookingCalendarRoute.endpoint(address) }
    private var dates: NativeBookingSchedule { .init(zone: zone) }
    private var blocked: Bool { busy || store.isSaving || store.isRefreshing }
    private var guestPreview: Bool { preview || (publicSchedule && data?.isOwner == true) }

    var body: some View {
        Group {
            if let planner, let data, data.isOwner {
                ownerPlanner(planner, slots: data.slots)
            } else {
                VStack(alignment: .leading, spacing: 24) {
                    if let data {
                        if data.isOwner && !publicSchedule { ownerActions(data.slots) }
                        if let notice { Text(notice).accessibilityAddTraits(.updatesFrequently) }
                        if let loadError { retry(loadError) }
                        if data.isOwner && !guestPreview {
                            ownerSlots(data.slots)
                        } else {
                            guestSlots(data)
                        }
                    } else if let loadError {
                        retry(loadError)
                    } else {
                        ProgressView("Загружаем календарь…").frame(maxWidth: .infinity, minHeight: 100)
                    }
                }
                .font(RollappStyle.font(18))
            }
        }
        .foregroundStyle(RollappStyle.foreground)
        .task(id: revision) { await load() }
        .onChange(of: scenePhase) { _, phase in
            if phase == .active && editing == nil && review == nil { Task { await load() } }
        }
        .onChange(of: planner?.manualScheduleRequest) {
            if !blocked && data?.isOwner == true { editing = .batch }
        }
        .sheet(item: $editing) { route in
            if let data, data.isOwner {
                NativeBookingSlotEditor(address: address, existing: data.slots, selection: route.selection) { count in
                    notice = count == 1 ? "Слот опубликован" : "Слоты опубликованы"
                    await load()
                }
            }
        }
        .sheet(isPresented: planner == nil ? .constant(false) : $preview) {
            if let data, data.isOwner {
                NavigationStack {
                    ScrollView {
                        VStack(alignment: .leading, spacing: 24) { guestSlots(data) }
                            .font(RollappStyle.font(18))
                            .frame(maxWidth: RollappStyle.collectionWidth, alignment: .leading)
                            .padding(16)
                            .frame(maxWidth: .infinity)
                    }
                    .background(RollappStyle.background.ignoresSafeArea())
                    .navigationTitle("Страница бронирования")
                    .navigationBarTitleDisplayMode(.inline)
                    .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Закрыть") { preview = false } } }
                    .sheet(isPresented: $selectingZone) { NativeBookingZoneSelector(zone: $zone) }
                }
            }
        }
        .sheet(item: $review, onDismiss: { Task { await load() } }) { slot in
            NativeBookingGuestReview(address: address, host: data?.profile.name ?? address, slot: slot, zone: zone)
        }
        .sheet(isPresented: planner == nil ? $selectingZone : .constant(false)) { NativeBookingZoneSelector(zone: $zone) }
        .onChange(of: zone) { selectedDay = nil; selectedTime = nil }
        .confirmationDialog(confirmation?.title ?? "Действие с календарём", isPresented: $confirming, titleVisibility: .visible,
                            presenting: confirmation) { dialog in
            ForEach(dialog.actions, id: \.kind) { action in
                Button(action.button, role: action.destructive ? .destructive : nil) {
                    Task { await perform(action) }
                }
            }
            Button("Назад", role: .cancel) { confirmation = nil }
        } message: { dialog in
            Text(dialog.message)
        }
        .rollappError($operationError)
    }

    private func ownerPlanner(_ context: NativeBookingPlannerContext, slots: [NativeBookingSlot]) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            if let loadError {
                retry(loadError).padding(.horizontal, 16).font(RollappStyle.font(18))
            }
            NativeBookingPlannerGrid(slots: slots, selectedDate: context.selectedDate, period: context.period,
                busy: blocked || preview || confirming || editing != nil, openSlot: openPlannerSlot,
                select: { if editing == nil { editing = .interval($0) } },
                reject: { operationError = $0 }, refresh: load, toolbarActions: plannerActions)
        }
        .overlay(alignment: .bottom) {
            if let notice {
                Text(notice).font(RollappStyle.font(15, weight: 600))
                    .padding(.horizontal, 16).padding(.vertical, 12)
                    .background(RollappStyle.secondary, in: Capsule())
                    .overlay(Capsule().strokeBorder(RollappStyle.border))
                    .padding(.bottom, 8)
                    .allowsHitTesting(false)
                    .accessibilityAddTraits(.updatesFrequently)
            }
        }
        .task(id: notice) {
            guard notice != nil else { return }
            try? await Task.sleep(for: .seconds(4))
            if !Task.isCancelled { notice = nil }
        }
    }

    private var plannerActions: some View {
        HStack(spacing: RollappStyle.gap) {
            Button(action: copyLink) { RollappControl(symbol: "doc.on.doc") }
                .accessibilityLabel("Копировать ссылку на бронирование")
            Button(action: togglePreview) { RollappControl(symbol: "arrow.up.right") }
                .accessibilityLabel("Открыть страницу бронирования")
        }
        .buttonStyle(.plain)
    }

    private func copyLink() {
        UIPasteboard.general.url = RollappURL.page("\(address)/calendar/book")
        notice = "Ссылка на бронирование скопирована"
    }

    private func togglePreview() {
        preview.toggle()
        selectedMeeting = nil
        showAllMeetings = false
        selectedDay = nil
        selectedTime = nil
        notice = nil
    }

    private func ownerActions(_ slots: [NativeBookingSlot]) -> some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 8) { ownerButtons(slots) }
            VStack(alignment: .leading, spacing: 8) { ownerButtons(slots) }
        }
        .buttonStyle(RollappPageActionStyle())
        .disabled(blocked)
    }

    @ViewBuilder private func ownerButtons(_ slots: [NativeBookingSlot]) -> some View {
        if !preview {
            Button("Добавить слот") { editing = .batch }
                .disabled(slots.count >= NativeBookingSchedule.maximumSlots)
        }
        if !slots.isEmpty || preview {
            Button(preview ? "К управлению слотами" : "Предпросмотр", action: togglePreview)
            Button("Копировать ссылку", action: copyLink)
        }
    }

    @ViewBuilder private func ownerSlots(_ slots: [NativeBookingSlot]) -> some View {
        let free = slots.filter { $0.bookingId == nil }
        let booked = slots.filter { $0.bookingId != nil && $0.bookingId != initialBookingID }
        let requested = initialBookingID.flatMap { id in slots.first { $0.bookingId == id } }
        if slots.isEmpty {
            RollappEmptyState(symbol: "calendar", title: "Нет опубликованных слотов",
                              message: "Добавьте время, чтобы участники могли записаться на встречу.")
        }
        if let requested { slotList("Запись из оповещения", slots: [requested], owner: true) }
        if !free.isEmpty { slotList("Доступное время", slots: free, owner: true) }
        if !booked.isEmpty { slotList("Предстоящие встречи", slots: booked, owner: true) }
    }

    private func slotList(_ title: String, slots: [NativeBookingSlot], owner: Bool) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(title).font(RollappStyle.font(24, weight: 650)).accessibilityAddTraits(.isHeader)
            ForEach(slots) { slot in
                VStack(alignment: .leading, spacing: 12) {
                    NativeBookingSlotSummary(slot: slot, zone: zone)
                    if let name = slot.guestName, owner { Text(name).foregroundStyle(RollappStyle.muted) }
                    if slot.bookingId != nil {
                        Text(slot.bookingStatus == "pending" ? "Запрос на запись" : "Запись подтверждена")
                    }
                    ViewThatFits(in: .horizontal) {
                        HStack(spacing: 8) { slotActions(slot, owner: owner) }
                        VStack(alignment: .leading, spacing: 8) { slotActions(slot, owner: owner) }
                    }
                    .buttonStyle(RollappPageActionStyle())
                    .disabled(blocked)
                }
                .bookingPanel()
            }
        }
    }

    @ViewBuilder private func slotActions(_ slot: NativeBookingSlot, owner: Bool) -> some View {
        if !owner {
            Button("Детали записи") { review = slot }
        } else if slot.bookingId == nil {
            Button("Убрать слот") { ask(.remove, slot: slot) }
        } else if slot.bookingStatus == "pending" {
            Button(slot.priceRub == nil ? "Подтвердить" : "Перевод получен") {
                ask(slot.priceRub == nil ? .confirm : .payment, slot: slot)
            }
            Button("Отклонить") { ask(.decline, slot: slot) }
        } else {
            Button("Отменить запись") { ask(.cancel, slot: slot) }
        }
    }

    @ViewBuilder private func guestSlots(_ data: Snapshot) -> some View {
        let available = data.slots.filter { $0.bookingId == nil && $0.duration > 0 }
        let booked = data.slots.filter(\.bookedByMe)
        let meetings = available.reduce(into: [NativeMeetingType]()) { types, slot in
            if !types.contains(slot.meeting) { types.append(slot.meeting) }
        }
        let meeting = selectedMeeting.flatMap { meetings.contains($0) ? $0 : nil }
            ?? (!showAllMeetings && meetings.count == 1 ? meetings.first : nil)
        if available.isEmpty {
            RollappEmptyState(symbol: "calendar", title: "Сейчас нет доступных слотов.",
                              message: "Когда появится время для встречи, его можно будет выбрать здесь.")
        } else if let meeting {
            if meetings.count > 1 {
                Button("Все встречи") {
                    showAllMeetings = true
                    choose(nil)
                }
                .buttonStyle(RollappPageActionStyle())
            }
            guestPicker(meeting, host: data.profile.name, slots: available.filter { $0.meeting == meeting })
        } else {
            ForEach(meetings) { meeting in
                VStack(alignment: .leading, spacing: 12) {
                    meetingSummary(meeting, host: data.profile.name)
                    Button("Выбрать") { choose(meeting) }
                        .buttonStyle(RollappPageActionStyle())
                        .accessibilityLabel("Выбрать встречу: \(meeting.title), \(meeting.duration) мин, \(bookingPrice(meeting.price))")
                }
                .bookingPanel()
            }
        }
        if !guestPreview && !booked.isEmpty { slotList("Ваши записи", slots: booked, owner: false) }
    }

    private func meetingSummary(_ meeting: NativeMeetingType, host: String) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(meeting.title).font(RollappStyle.font(24, weight: 650)).accessibilityAddTraits(.isHeader)
            Text(host).foregroundStyle(RollappStyle.muted)
            Text("\(meeting.duration) мин · \(bookingPrice(meeting.price))")
        }
    }

    private func guestPicker(_ meeting: NativeMeetingType, host: String, slots: [NativeBookingSlot]) -> some View {
        let days = Set(slots.compactMap(\.start).map { dates.calendar.startOfDay(for: $0) })
        let daySlots = slots.filter { slot in
            guard let day = selectedDay, let start = slot.start else { return false }
            return dates.calendar.isDate(start, inSameDayAs: day)
        }
        return VStack(alignment: .leading, spacing: 20) {
            meetingSummary(meeting, host: host)
            Text("Выберите дату и время").font(RollappStyle.font(24, weight: 650)).accessibilityAddTraits(.isHeader)
            NativeBookingMonth(day: selectedDay, earliest: days.min() ?? .now, latest: days.max() ?? .now,
                               zone: zone, allowed: days.contains) { day in
                selectedDay = day
                selectedTime = nil
            }
            .id(meeting)
            Button("Часовой пояс: \(zone.identifier.replacingOccurrences(of: "_", with: " "))") { selectingZone = true }
                .buttonStyle(RollappPageActionStyle())
            if let day = selectedDay {
                Text(day.formatted(bookingDateStyle(zone))).font(RollappStyle.font(20, weight: 650))
                ForEach(daySlots) { slot in
                    if let start = slot.start {
                        HStack(spacing: 8) {
                            Button(start.formatted(bookingClockStyle(zone))) { selectedTime = slot.id }
                                .buttonStyle(RollappPageActionStyle(filled: selectedTime == slot.id))
                                .accessibilityAddTraits(selectedTime == slot.id ? .isSelected : [])
                            if selectedTime == slot.id && !guestPreview {
                                Button("Далее") { review = slot }.buttonStyle(RollappPageActionStyle(filled: true))
                            }
                        }
                    }
                }
                if guestPreview { Text("Предпросмотр страницы записи").foregroundStyle(RollappStyle.muted) }
            }
        }
        .disabled(blocked)
        .bookingPanel()
    }

    private func retry(_ failure: String) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(failure)
            Button("Повторить") { Task { await load() } }.buttonStyle(RollappPageActionStyle())
        }
        .bookingPanel()
    }

    private func choose(_ meeting: NativeMeetingType?) {
        selectedMeeting = meeting
        selectedDay = nil
        selectedTime = nil
    }

    private func ask(_ kind: HostAction.Kind, slot: NativeBookingSlot) {
        let action = HostAction(kind: kind, slot: slot)
        let description: String
        switch kind {
        case .payment:
            description = "Подтвердите запись после проверки поступления перевода в банке."
        case .cancel:
            description = slot.priceRub == nil ? "Слот снова станет доступен."
                : "Слот снова станет доступен. Если перевод уже прошёл, договоритесь о возврате напрямую."
        case .remove:
            description = "Это время исчезнет со страницы бронирования."
        default:
            description = ""
        }
        confirmation = .init(title: action.title, message: slotDescription(slot, additional: description), actions: [action])
        confirming = true
    }

    private func openPlannerSlot(_ slot: NativeBookingSlot) {
        guard !blocked, data?.isOwner == true else { return }
        if slot.bookingStatus == "pending", slot.bookingId != nil {
            let accept: HostAction.Kind = slot.priceRub == nil ? .confirm : .payment
            let description = slot.priceRub == nil ? "Подтвердите или отклоните запрос."
                : "Проверьте поступление перевода в банке перед подтверждением встречи."
            confirmation = .init(title: "Запрос на запись", message: slotDescription(slot, additional: description),
                                 actions: [accept, .decline].map { HostAction(kind: $0, slot: slot) })
            confirming = true
        } else {
            ask(slot.bookingId == nil ? .remove : .cancel, slot: slot)
        }
    }

    private func slotDescription(_ slot: NativeBookingSlot, additional: String) -> String {
        var lines = [slot.title]
        if let name = slot.guestName { lines.append(name) }
        if let start = slot.start {
            let displayZone = planner == nil ? zone : PlanningDateKey.calendar.timeZone
            lines.append(start.formatted(bookingDateStyle(displayZone)) + " · " +
                         start.formatted(bookingClockStyle(displayZone)) + " · \(slot.duration) мин")
        }
        lines.append(bookingPrice(slot.priceRub))
        if !additional.isEmpty { lines.append(additional) }
        return lines.joined(separator: "\n")
    }

    private func perform(_ action: HostAction) async {
        guard !busy, data?.isOwner == true else { return }
        busy = true
        defer { busy = false; confirmation = nil }
        do {
            let slotPath = "\(endpoint)/\(action.slot.id.uuidString.lowercased())"
            switch action.kind {
            case .remove:
                _ = try await store.nativeJSON(path: slotPath, method: "DELETE", object: nil)
                notice = "Слот удалён"
            case .cancel:
                guard let id = action.slot.bookingId else { return }
                _ = try await store.nativeJSON(path: "\(slotPath)/bookings/\(id.uuidString.lowercased())", method: "DELETE", object: nil)
                notice = "Запись отменена"
            case .confirm, .payment, .decline:
                guard let id = action.slot.bookingId else { return }
                let accepted = action.kind != .decline
                var fields: [String: Any] = ["decision": accepted ? "confirm" : "decline"]
                if action.kind == .payment { fields["paymentReceived"] = true }
                _ = try await store.nativeJSON(path: "/api/profile-bookings/\(id.uuidString.lowercased())", method: "PATCH", object: fields)
                notice = accepted ? "Запись подтверждена" : "Запрос отклонён"
            }
        } catch { operationError = error.localizedDescription }
        await load()
    }

    private func load() async {
        loadGeneration += 1
        let expected = loadGeneration
        do {
            let payload = try await store.nativeData(path: endpoint + (planner == nil ? "" : "?summary=1"))
            try Task.checkCancellation()
            let snapshot = try JSONDecoder().decode(Snapshot.self, from: payload)
            guard expected == loadGeneration else { return }
            data = snapshot
            loadError = nil
            if !handledInitialBooking {
                handledInitialBooking = true
                if snapshot.isOwner, let planner, let id = initialBookingID,
                   let slot = snapshot.slots.first(where: { $0.bookingId == id && $0.bookingStatus == "pending" }) {
                    if let start = slot.start { planner.selectedDate.wrappedValue = start }
                    planner.period.wrappedValue = .day
                    openPlannerSlot(slot)
                } else if !snapshot.isOwner, let id = initialSlotID,
                   let slot = snapshot.slots.first(where: { $0.id == id }) {
                    if slot.bookedByMe { review = slot }
                    else {
                        choose(slot.meeting)
                        selectedDay = slot.start.map { dates.calendar.startOfDay(for: $0) }
                        selectedTime = slot.id
                    }
                }
            }
        } catch {
            if expected == loadGeneration && !Task.isCancelled { loadError = error.localizedDescription }
        }
    }
}

private func bookingPrice(_ price: Int?) -> String {
    guard let price else { return "Бесплатно" }
    return price.formatted(.currency(code: "RUB").precision(.fractionLength(0)).locale(Locale(identifier: "ru_RU")))
}

private func bookingDateStyle(_ zone: TimeZone) -> Date.FormatStyle {
    Date.FormatStyle(locale: Locale(identifier: "ru_RU"), timeZone: zone)
        .day().month(.wide).year().weekday(.wide)
}

private func bookingClockStyle(_ zone: TimeZone) -> Date.FormatStyle {
    Date.FormatStyle(date: .omitted, time: .shortened, locale: Locale(identifier: "ru_RU"), timeZone: zone)
}

private extension View {
    func bookingPanel() -> some View {
        frame(maxWidth: .infinity, alignment: .leading)
            .padding(16)
            .background(RollappStyle.card, in: RoundedRectangle(cornerRadius: 18))
            .overlay(RoundedRectangle(cornerRadius: 18).strokeBorder(RollappStyle.border))
    }
}

private struct NativeBookingSlotSummary: View {
    let slot: NativeBookingSlot
    let zone: TimeZone

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(slot.title).font(RollappStyle.font(20, weight: 650))
            if let start = slot.start, let end = slot.end {
                Text(start.formatted(bookingDateStyle(zone))).foregroundStyle(RollappStyle.muted)
                Text("\(start.formatted(bookingClockStyle(zone))) – \(end.formatted(bookingClockStyle(zone))) · \(slot.duration) мин")
                    .foregroundStyle(RollappStyle.muted)
            }
            Text(bookingPrice(slot.priceRub))
        }
    }
}

private struct NativeBookingMonth: View {
    let day: Date?
    let earliest: Date
    let latest: Date
    let zone: TimeZone
    let allowed: (Date) -> Bool
    let onSelect: (Date) -> Void

    @State private var month: Date

    init(day: Date?, earliest: Date, latest: Date, zone: TimeZone,
         allowed: @escaping (Date) -> Bool, onSelect: @escaping (Date) -> Void) {
        self.day = day
        self.earliest = earliest
        self.latest = latest
        self.zone = zone
        self.allowed = allowed
        self.onSelect = onSelect
        _month = State(initialValue: day ?? earliest)
    }

    private var schedule: NativeBookingSchedule { .init(zone: zone) }
    private var calendar: Calendar { schedule.calendar }

    var body: some View {
        let first = calendar.startOfDay(for: earliest)
        let last = calendar.startOfDay(for: latest)
        let start = calendar.dateInterval(of: .month, for: month)?.start ?? month
        let format = Date.FormatStyle(locale: Locale(identifier: "ru_RU"), timeZone: zone).month(.wide).year()
        VStack(spacing: 8) {
            HStack(spacing: 8) {
                monthButton(-1, label: "Предыдущий месяц", symbol: "chevron.left")
                    .disabled(start <= first)
                Text(start.formatted(format).capitalizedSentence)
                    .font(RollappStyle.font(18, weight: 650))
                    .frame(maxWidth: .infinity)
                    .accessibilityAddTraits(.isHeader)
                monthButton(1, label: "Следующий месяц", symbol: "chevron.right")
                    .disabled(calendar.date(byAdding: .month, value: 1, to: start).map { $0 > last } ?? true)
            }
            LazyVGrid(columns: Array(repeating: GridItem(.flexible(minimum: 0), spacing: 0), count: 7), spacing: 4) {
                ForEach(["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"], id: \.self) { name in
                    Text(name).font(RollappStyle.font(13, weight: 600)).foregroundStyle(RollappStyle.muted)
                        .accessibilityHidden(true)
                }
                let days = schedule.monthDays(start)
                ForEach(days.indices, id: \.self) { index in
                    if let date = days[index] {
                        let selected = day.map { calendar.isDate($0, inSameDayAs: date) } ?? false
                        let enabled = date >= first && date <= last && allowed(date)
                        Button { onSelect(date) } label: {
                            Text(calendar.component(.day, from: date).formatted(.number.grouping(.never)))
                                .font(RollappStyle.font(16, weight: selected ? 650 : 400))
                                .foregroundStyle(selected ? RollappStyle.card : enabled ? RollappStyle.foreground : RollappStyle.muted)
                                .frame(maxWidth: .infinity, minHeight: 44)
                                .background(selected ? RollappStyle.primary : .clear, in: RoundedRectangle(cornerRadius: 12))
                                .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .disabled(!enabled)
                        .accessibilityLabel(date.formatted(bookingDateStyle(zone)))
                        .accessibilityAddTraits(selected ? .isSelected : [])
                    } else {
                        Color.clear.frame(height: 44).accessibilityHidden(true)
                    }
                }
            }
        }
        .onChange(of: zone) { month = day ?? earliest }
        .onChange(of: day) { if let day { month = day } }
        .onChange(of: earliest) {
            if start > last || (calendar.dateInterval(of: .month, for: month)?.end ?? month) <= first {
                month = day ?? earliest
            }
        }
    }

    private func monthButton(_ amount: Int, label: String, symbol: String) -> some View {
        Button {
            if let anchor = calendar.dateInterval(of: .month, for: month)?.start,
               let next = calendar.date(byAdding: .month, value: amount, to: anchor) { month = next }
        } label: {
            RollappControl(symbol: symbol)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
    }
}

private extension String {
    var capitalizedSentence: String { prefix(1).uppercased() + dropFirst() }
}

private struct NativeBookingZoneSelector: View {
    @Environment(\.dismiss) private var dismiss
    @Binding var zone: TimeZone
    @State private var query = ""

    var body: some View {
        let zones = Set(TimeZone.knownTimeZoneIdentifiers + ["UTC", zone.identifier]).sorted()
            .filter { query.trimmed.isEmpty || $0.replacingOccurrences(of: "_", with: " ").localizedCaseInsensitiveContains(query.trimmed) }
        NavigationStack {
            List(zones, id: \.self) { identifier in
                Button {
                    if let value = TimeZone(identifier: identifier) { zone = value }
                    dismiss()
                } label: {
                    HStack {
                        Text(identifier.replacingOccurrences(of: "_", with: " "))
                        Spacer()
                        if identifier == zone.identifier { Image(systemName: "checkmark") }
                    }
                    .font(RollappStyle.font(18))
                    .foregroundStyle(RollappStyle.foreground)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(identifier == zone.identifier ? .isSelected : [])
            }
            .searchable(text: $query, prompt: "Город или часовой пояс")
            .navigationTitle("Часовой пояс")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Назад") { dismiss() } } }
        }
    }
}

private struct NativeBookingGuestReview: View {
    @Environment(\.dismiss) private var dismiss
    @EnvironmentObject private var store: RollappStore
    let address: String
    let host: String
    let slot: NativeBookingSlot
    let zone: TimeZone

    @State private var receipt: Receipt?
    @State private var saving = false
    @State private var confirmCancellation = false
    @State private var copied = false
    @State private var error: String?

    private struct Receipt: Decodable {
        let bookingId: UUID
        let bookingStatus: String
        let priceRub: Int?
        let paymentUrl: String?
        let paymentQr: String?
    }

    private var bookingID: UUID? { receipt?.bookingId ?? (slot.bookedByMe ? slot.bookingId : nil) }
    private var status: String? { receipt?.bookingStatus ?? slot.bookingStatus }
    private var endpoint: String { NativeBookingCalendarRoute.endpoint(address) + "/" + slot.id.uuidString.lowercased() }
    private var bankLink: String? {
        guard let value = receipt?.paymentUrl ?? slot.paymentUrl, NativeBookingTerms.isPaymentLink(value) else { return nil }
        return value
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 24) {
                    VStack(alignment: .leading, spacing: 12) {
                        NativeBookingSlotSummary(slot: slot, zone: zone)
                        Text("Организатор · \(host)").foregroundStyle(RollappStyle.muted)
                        if case let .signedIn(account) = store.session {
                            Text("Участник · \(account.name)")
                        }
                    }
                    .bookingPanel()
                    if bookingID != nil {
                        Text(status == "confirmed" ? "Запись подтверждена" : "Запрос отправлен")
                            .font(RollappStyle.font(24, weight: 650)).accessibilityAddTraits(.isHeader)
                        if slot.priceRub != nil { payment }
                        Button("Отменить запись", role: .destructive) { confirmCancellation = true }
                            .buttonStyle(RollappPageActionStyle())
                    } else {
                        if slot.priceRub != nil {
                            Text("Реквизиты появятся после отправки запроса. Организатор подтвердит запись после получения перевода.")
                        }
                        Button("Отправить запрос") { Task { await book() } }
                            .buttonStyle(RollappPageActionStyle(filled: true))
                    }
                    if saving { ProgressView() }
                }
                .font(RollappStyle.font(18))
                .frame(maxWidth: 648, alignment: .leading)
                .padding(16)
                .frame(maxWidth: .infinity)
                .disabled(saving || store.isSaving || store.isRefreshing)
            }
            .background(RollappStyle.background.ignoresSafeArea())
            .navigationTitle(bookingID == nil ? "Проверить запись" : "Ваша запись")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Назад") { dismiss() }.disabled(saving) }
            }
            .confirmationDialog("Отменить запись?", isPresented: $confirmCancellation, titleVisibility: .visible) {
                Button("Отменить запись", role: .destructive) { Task { await cancel() } }
                Button("Назад", role: .cancel) {}
            } message: {
                if slot.priceRub != nil {
                    Text("Если перевод уже прошёл, договоритесь о возврате с организатором.")
                }
            }
            .rollappError($error)
        }
        .interactiveDismissDisabled(saving)
    }

    private var payment: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Оплата").font(RollappStyle.font(20, weight: 650)).accessibilityAddTraits(.isHeader)
            if status == "pending" {
                Text("Переведите \(bookingPrice(slot.priceRub)) по реквизитам. Организатор увидит запрос и подтвердит встречу после получения оплаты.")
            }
            if let image = paymentImage {
                Image(uiImage: image).resizable().interpolation(.none).scaledToFit()
                    .padding(12)
                    .frame(maxWidth: 224, maxHeight: 224)
                    .background(.white)
                    .accessibilityLabel("QR-код для оплаты")
            }
            if let bankLink {
                Button(copied ? "Ссылка скопирована" : "Копировать ссылку на оплату") {
                    UIPasteboard.general.string = bankLink
                    copied = true
                }
                .buttonStyle(RollappPageActionStyle())
            }
        }
        .bookingPanel()
    }

    private var paymentImage: UIImage? {
        if let data = NativeBookingTerms.qrData(receipt?.paymentQr ?? slot.paymentQr), let image = UIImage(data: data) {
            return image
        }
        guard let bankLink else { return nil }
        return RollappQRCode.image(for: bankLink, correctionLevel: "L")
    }

    private func book() async {
        guard !saving, bookingID == nil else { return }
        saving = true
        defer { saving = false }
        do {
            let fields = slot.priceRub.map { ["acceptedPriceRub": $0] } ?? [:]
            let data = try await store.nativeJSON(path: endpoint + "/book", method: "POST", object: fields)
            receipt = try JSONDecoder().decode(Receipt.self, from: data)
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func cancel() async {
        guard !saving, let bookingID else { return }
        saving = true
        defer { saving = false }
        do {
            _ = try await store.nativeJSON(path: endpoint + "/bookings/" + bookingID.uuidString.lowercased(),
                                           method: "DELETE", object: nil)
            dismiss()
        } catch {
            self.error = error.localizedDescription
        }
    }
}

private struct NativeBookingSlotEditor: View {
    @Environment(\.dismiss) private var dismiss
    @EnvironmentObject private var store: RollappStore
    let address: String
    let existing: [NativeBookingSlot]
    let selection: NativeBookingSchedule.Selection?
    let onSaved: (Int) async -> Void

    @State private var zone = TimeZone.current
    @State private var choosingZone = false
    @State private var day = Date.now
    @State private var starts: [Date] = []
    @State private var durationChoice = 30
    @State private var customDuration = ""
    @State private var manualTime = ""
    @State private var checkingDetails = false
    @State private var title = ""
    @State private var paid = false
    @State private var price = ""
    @State private var paymentLink = ""
    @State private var photo: PhotosPickerItem?
    @State private var qr: String?
    @State private var loadingPhoto = false
    @State private var saving = false
    @State private var error: String?
    @State private var scheduleMessage: String?
    @State private var publication: NativeBookingPublication?

    private static let durations = [15, 30, 45, 60, 90, 120, 180, 240, 480]

    init(address: String, existing: [NativeBookingSlot], selection: NativeBookingSchedule.Selection?,
         onSaved: @escaping (Int) async -> Void) {
        self.address = address
        self.existing = existing
        self.selection = selection
        self.onSaved = onSaved
        if let selection {
            _day = State(initialValue: selection.start)
            _starts = State(initialValue: [selection.start])
            _durationChoice = State(initialValue: Self.durations.contains(selection.duration) ? selection.duration : 0)
            _customDuration = State(initialValue: String(selection.duration))
            _checkingDetails = State(initialValue: true)
            _title = State(initialValue: "Встреча")
        }
    }

    private var schedule: NativeBookingSchedule { .init(zone: zone) }
    private var duration: Int { durationChoice == 0 ? (Int(customDuration.trimmed) ?? 0) : durationChoice }
    private var remaining: Int { max(0, NativeBookingSchedule.maximumSlots - existing.count) }
    private var canProceed: Bool {
        !starts.isEmpty && starts.count <= remaining &&
            starts.allSatisfy { schedule.canSchedule(start: $0, duration: duration, now: .now, existing: existing, chosen: starts) }
    }
    private var payment: NativeBookingTerms? {
        let link = paymentLink.trimmed
        guard paid, let amount = Int(price.trimmed), (1...NativeBookingSchedule.maximumPrice).contains(amount),
              link.isEmpty || NativeBookingTerms.isPaymentLink(link), !link.isEmpty || qr != nil else { return nil }
        return .init(priceRub: amount, paymentUrl: link.isEmpty ? nil : link, paymentQr: qr)
    }
    private var canPublish: Bool {
        canProceed && (1...160).contains(title.trimmed.utf16.count) && (!paid || payment != nil) &&
            !loadingPhoto && !saving && !store.isSaving && !store.isRefreshing
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 24) {
                    if checkingDetails { details } else { availability }
                }
                .font(RollappStyle.font(18))
                .frame(maxWidth: 648, alignment: .leading)
                .padding(16)
                .padding(.bottom, 12)
                .frame(maxWidth: .infinity)
                .disabled(saving)
            }
            .scrollDismissesKeyboard(.interactively)
            .background(RollappStyle.background.ignoresSafeArea())
            .navigationTitle(selection != nil ? "Новый слот" : checkingDetails ? "Детали встречи" : "Добавить слот")
            .navigationBarTitleDisplayMode(.inline)
            .safeAreaInset(edge: .bottom) {
                HStack(spacing: RollappStyle.gap) {
                    Button {
                        if checkingDetails && selection == nil { checkingDetails = false } else { dismiss() }
                    } label: { RollappControl(symbol: "chevron.left") }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Назад")
                    .disabled(saving)
                    if checkingDetails {
                        Button(saving ? "Публикуем…" : selection == nil ? "Опубликовать" : "Опубликовать слот") {
                            Task { await save() }
                        }
                            .buttonStyle(RollappPageActionStyle(filled: true, stretches: true))
                            .disabled(!canPublish)
                    } else {
                        Button("Далее") { checkingDetails = true }
                            .buttonStyle(RollappPageActionStyle(filled: true, stretches: true))
                            .disabled(!canProceed)
                    }
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 8)
                .frame(maxWidth: 648)
                .frame(maxWidth: .infinity)
            }
            .sheet(isPresented: $choosingZone) { NativeBookingZoneSelector(zone: $zone) }
            .onChange(of: duration) { checkDuration() }
            .task(id: photo) { await readPhoto(photo) }
            .rollappError($error)
        }
        .interactiveDismissDisabled(saving)
    }

    private var availability: some View {
        let now = Date.now
        let chips = NativeBookingSchedule.standardMinutes.compactMap { schedule.date(on: day, minutes: $0) }
        return VStack(alignment: .leading, spacing: 16) {
            Text("Расписание").font(RollappStyle.font(24, weight: 650)).accessibilityAddTraits(.isHeader)
            Picker("Длительность", selection: $durationChoice) {
                ForEach(Self.durations, id: \.self) { Text("\($0) мин").tag($0) }
                Text("Другая…").tag(0)
            }
            .frame(minHeight: RollappStyle.control)
            if durationChoice == 0 {
                TextField("Длительность, от 15 до 480 мин", text: $customDuration)
                    .keyboardType(.numberPad).textFieldStyle(.roundedBorder)
            }
            Button("Часовой пояс: \(zone.identifier.replacingOccurrences(of: "_", with: " "))") { choosingZone = true }
                .buttonStyle(RollappPageActionStyle())
            NativeBookingMonth(day: day, earliest: now, latest: now.addingTimeInterval(NativeBookingSchedule.horizon),
                               zone: zone, allowed: { _ in true }) { day = $0 }
                .id(zone.identifier)
                .bookingPanel()
            Text(day.formatted(bookingDateStyle(zone))).font(RollappStyle.font(20, weight: 650))
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 106), spacing: 8)], spacing: 8) {
                ForEach(chips, id: \.self) { start in
                    let selected = starts.contains(start)
                    Button(start.formatted(bookingClockStyle(zone))) { toggle(start) }
                        .buttonStyle(RollappPageActionStyle(filled: selected, stretches: true))
                        .disabled(!selected && !canAdd(start))
                        .accessibilityAddTraits(selected ? .isSelected : [])
                }
            }
            Button("Выбрать всё доступное") {
                scheduleMessage = nil
                for start in chips where canAdd(start) { starts.append(start) }
            }
            .buttonStyle(RollappPageActionStyle())
            .disabled(!chips.contains(where: canAdd))
            HStack(spacing: 8) {
                TextField("ЧЧ:ММ", text: $manualTime)
                    .keyboardType(.numbersAndPunctuation)
                    .textFieldStyle(.roundedBorder)
                    .accessibilityLabel("Другое время, часы и минуты")
                Button("Добавить время") { addManualTime() }
                    .buttonStyle(RollappPageActionStyle())
                    .disabled(manualTime.trimmed.isEmpty)
            }
            if let scheduleMessage { Text(scheduleMessage).foregroundStyle(RollappStyle.muted) }
            if !starts.isEmpty {
                Text("Выбрано: \(starts.count)").font(RollappStyle.font(20, weight: 650))
                ForEach(starts.sorted(), id: \.self) { start in
                    HStack {
                        Text(start.formatted(bookingDateStyle(zone)) + " · " + start.formatted(bookingClockStyle(zone)))
                            .frame(maxWidth: .infinity, alignment: .leading)
                        Button { toggle(start) } label: { RollappControl(symbol: "xmark") }
                            .buttonStyle(.plain)
                            .accessibilityLabel("Убрать \(start.formatted(bookingDateStyle(zone))) в \(start.formatted(bookingClockStyle(zone)))")
                    }
                }
            }
        }
    }

    private var details: some View {
        VStack(alignment: .leading, spacing: 16) {
            Text("Длительность · \(duration) мин").foregroundStyle(RollappStyle.muted)
            ForEach(starts.sorted(), id: \.self) { start in
                Text(start.formatted(bookingDateStyle(zone)) + " · " + start.formatted(bookingClockStyle(zone)))
            }
            TextField("Название встречи", text: $title).textFieldStyle(.roundedBorder)
            Toggle("Платная встреча", isOn: $paid)
            if paid {
                TextField("Стоимость в рублях", text: $price).keyboardType(.numberPad).textFieldStyle(.roundedBorder)
                TextField("Ссылка на оплату", text: $paymentLink)
                    .keyboardType(.URL).textContentType(.URL)
                    .textInputAutocapitalization(.never).autocorrectionDisabled()
                    .textFieldStyle(.roundedBorder)
                if !paymentLink.trimmed.isEmpty && !NativeBookingTerms.isPaymentLink(paymentLink.trimmed) {
                    Text("Нужна ссылка на оплату от поддерживаемого банка.").foregroundStyle(RollappStyle.muted)
                }
                PhotosPicker(selection: $photo, matching: .images, preferredItemEncoding: .current) {
                    Text(qr == nil ? "Загрузить QR-код" : "Заменить QR-код")
                }
                .buttonStyle(RollappPageActionStyle())
                .disabled(loadingPhoto)
                Text("PNG или JPEG до 256 КБ. Укажите ссылку или QR-код.").foregroundStyle(RollappStyle.muted)
                if loadingPhoto { ProgressView("Загружаем QR-код…") }
                if let qr, let data = NativeBookingTerms.qrData(qr), let image = UIImage(data: data) {
                    Image(uiImage: image).resizable().interpolation(.none).scaledToFit()
                        .frame(maxWidth: 160, maxHeight: 160).accessibilityLabel("QR-код для оплаты")
                    Button("Убрать QR-код") { self.qr = nil; photo = nil }
                        .buttonStyle(RollappPageActionStyle())
                        .disabled(loadingPhoto)
                }
            }
        }
        .bookingPanel()
    }

    private func canAdd(_ start: Date) -> Bool {
        starts.count < remaining && !starts.contains(start) &&
            schedule.canSchedule(start: start, duration: duration, now: .now, existing: existing, chosen: starts)
    }

    private func toggle(_ start: Date) {
        scheduleMessage = nil
        if starts.contains(start) { starts.removeAll { $0 == start } }
        else if canAdd(start) { starts.append(start) }
    }

    private func addManualTime() {
        let parts = manualTime.trimmed.split(separator: ":", omittingEmptySubsequences: false)
        guard parts.count == 2, let hour = Int(parts[0]), let minute = Int(parts[1]),
              (0...23).contains(hour), (0...59).contains(minute), parts[1].count == 2,
              let date = schedule.date(on: day, minutes: hour * 60 + minute), canAdd(date) else {
            scheduleMessage = "Проверьте время в формате ЧЧ:ММ и выберите свободный интервал."
            return
        }
        toggle(date)
        manualTime = ""
    }

    private func checkDuration() {
        guard (15...480).contains(duration) else { return }
        let previous = starts
        var valid: [Date] = []
        for date in previous.sorted() where schedule.canSchedule(start: date, duration: duration, now: .now,
                                                                 existing: existing, chosen: valid) {
            valid.append(date)
        }
        starts = valid
        if valid.count != previous.count { scheduleMessage = "Недоступные интервалы убраны после изменения длительности." }
    }

    private func readPhoto(_ selection: PhotosPickerItem?) async {
        guard let selection else { return }
        loadingPhoto = true
        defer { if selection == photo { loadingPhoto = false } }
        do {
            let data = try await selection.loadTransferable(type: Data.self)
            guard !Task.isCancelled, selection == photo else { return }
            guard let data, let value = NativeBookingTerms.qrPayload(data), UIImage(data: data) != nil else {
                error = "Выберите изображение PNG или JPEG размером до 256 КБ."
                return
            }
            qr = value
        } catch {
            if !Task.isCancelled && selection == photo { self.error = error.localizedDescription }
        }
    }

    private func save() async {
        guard canPublish else { return }
        saving = true
        defer { saving = false }
        let draft = NativeBookingPublication.Draft(starts: starts.sorted(), duration: duration, title: title.trimmed, payment: payment)
        let batch = publication.flatMap { $0.draft == draft ? $0 : nil } ?? NativeBookingPublication(draft: draft)
        publication = batch
        do {
            let fields = try JSONSerialization.jsonObject(with: JSONEncoder().encode(batch))
            _ = try await store.nativeJSON(path: NativeBookingCalendarRoute.endpoint(address), method: "POST", object: fields)
            await onSaved(batch.slots.count)
            dismiss()
        } catch {
            self.error = error.localizedDescription
        }
    }
}
