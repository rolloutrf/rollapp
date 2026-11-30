import SwiftUI

enum NativeHealthTracker: String {
    case sleep, nutrition

    init?(endpoint: String) {
        for tracker in [Self.sleep, .nutrition] where tracker.endpoint == endpoint {
            self = tracker
            return
        }
        return nil
    }

    var endpoint: String { "/api/health/trackers/" + rawValue }
    var identifier: String { "health-" + rawValue }
    var dateLabel: String { self == .sleep ? "День сна" : "День питания" }
    var addLabel: String { self == .sleep ? "Записать сон" : "Добавить приём пищи" }
    var description: String {
        switch self {
        case .sleep: "Дата относится к дню пробуждения. Время засыпания позже подъёма означает сон через полночь."
        case .nutrition: "Запланируйте приём пищи или отметьте, что уже съели. Калории и БЖУ необязательны."
        }
    }

    static let qualities = [("1", "Очень плохо"), ("2", "Плохо"), ("3", "Нормально"),
                            ("4", "Хорошо"), ("5", "Отлично")]
    static let meals = [("breakfast", "Завтрак"), ("lunch", "Обед"), ("dinner", "Ужин"), ("snack", "Перекус")]
    static let nutrients = [("calories", "Калории, ккал"), ("protein", "Белки, г"),
                            ("fat", "Жиры, г"), ("carbs", "Углеводы, г")]

    var configuration: NativeCollectionConfiguration {
        switch self {
        case .sleep:
            .init(collection: "entries", singular: "запись сна", titleKey: "date", subtitleKeys: [],
                  fields: [
                    .init("date", "Дата", .date, required: true),
                    .init("bedtime", "Заснули", .time, required: true, initial: "23:00"),
                    .init("wakeTime", "Проснулись", .time, required: true, initial: "07:00"),
                    .init("quality", "Качество сна", .choice(Self.qualities), initial: "3"),
                    .init("notes", "Заметки", .multiline),
                  ], allowsDelete: true)
        case .nutrition:
            .init(collection: "entries", singular: "приём пищи", titleKey: "title", subtitleKeys: [],
                  fields: [
                    .init("date", "Дата приёма пищи", .date, required: true),
                    .init("completed", "Приём пищи состоялся", .toggle, initial: true),
                    .init("mealType", "Приём пищи", .choice(Self.meals), initial: "lunch"),
                    .init("title", "Блюдо или продукты", required: true),
                    .init("time", "Время", .time, required: true, initial: "12:00"),
                  ] + Self.nutrients.map { .init($0.0, $0.1, .number) } + [.init("notes", "Заметки", .multiline)],
                  allowsDelete: false)
        }
    }

    func newValues(day: String, title: String = "") -> [String: Any] {
        if self == .sleep { return ["date": day] }
        return ["date": day, "title": title, "completed": false]
    }

    func nutritionPayload(_ values: [String: Any], completed: Bool) -> [String: Any] {
        var payload = [String: Any]()
        for field in configuration.fields {
            payload[field.key] = values[field.key] ?? field.initial
        }
        for (key, _) in Self.nutrients where values[key] == nil { payload[key] = NSNull() }
        payload["completed"] = completed
        return payload
    }

    static func dateLabel(_ value: String) -> String {
        PlanningDateKey.date(value)?.formatted(.dateTime.weekday(.wide).day().month(.wide)
            .locale(Locale(identifier: "ru_RU"))) ?? value
    }

    static func duration(_ bedtime: String?, _ wakeTime: String?) -> Int? {
        guard let start = bedtime.flatMap(PlanningDateKey.minutes),
              let end = wakeTime.flatMap(PlanningDateKey.minutes) else { return nil }
        return (end - start + 1440) % 1440
    }

    static func durationLabel(_ minutes: Int) -> String {
        let hours = "\(minutes / 60) ч"
        return minutes % 60 == 0 ? hours : "\(hours) \(minutes % 60) мин"
    }

    static func nutrient(_ value: String) -> Double? {
        guard let number = Double(value.trimmed.replacingOccurrences(of: ",", with: ".")),
              (0...20_000).contains(number) else { return nil }
        return number
    }
}

private struct NativeHealthTrackerEntry: Identifiable {
    let id: String
    let day: String
    let values: [String: Any]

    init?(_ values: [String: Any]) {
        guard let id = values["id"] as? String, id.range(of: #"^[A-Za-z0-9_-]{1,200}$"#, options: .regularExpression) != nil,
              let day = values["date"] as? String, PlanningDateKey.date(day) != nil else { return nil }
        self.id = id
        self.day = day
        self.values = values
    }

    var title: String { text("title") }
    var notes: String { text("notes") }
    var completed: Bool { (values["completed"] as? Bool) ?? true }
    var sleepTimes: String { text("bedtime") + " — " + text("wakeTime") }
    var editor: NativeEditableRecord { .init(recordID: id, values: values) }

    func text(_ key: String) -> String {
        (values[key] as? String) ?? (values[key] as? NSNumber)?.stringValue ?? ""
    }

    var mealDetails: String {
        let label = NativeHealthTracker.meals.first { $0.0 == text("mealType") }?.1 ?? "Приём пищи"
        let calories = NativeHealthTracker.nutrient(text("calories"))?.formatted(
            .number.precision(.fractionLength(0...1)).locale(Locale(identifier: "ru_RU")))
        return "\(label) · \(calories ?? "—") ккал"
    }

    static func fromResponse(_ data: Data) throws -> Self {
        guard let object = try JSONSerialization.jsonObject(with: data) as? [String: Any],
              let values = object["entry"] as? [String: Any], let entry = Self(values) else {
            throw RollappAPIError.invalidResponse
        }
        return entry
    }
}

struct NativeHealthTrackerScreen: View {
    @EnvironmentObject private var store: RollappStore
    @Environment(\.rollappScopeLayout) private var scope
    @Environment(\.rollappBusinessGrant) private var grant
    @Environment(\.scenePhase) private var scenePhase
    let page: NativeModulePage
    let tracker: NativeHealthTracker

    @State private var entries: [NativeHealthTrackerEntry]?
    @State private var loadedSubject: [String]?
    @State private var request: UUID?
    @State private var loadError: String?
    @State private var today = PlanningDateKey.string(Date())
    @State private var chosenDay: String?
    @State private var editor: NativeEditableRecord?
    @State private var pendingDeletion: NativeHealthTrackerEntry?
    @State private var operation = false
    @State private var error: String?
    @State private var rowErrors: [String: String] = [:]
    @State private var draftDay: String?
    @State private var draftTitle = ""
    @State private var composerError: String?

    private var subject: [String]? {
        guard case let .signedIn(account) = store.session else { return nil }
        return [account.id] + (grant?.id ?? [])
    }
    private var currentEntries: [NativeHealthTrackerEntry]? { loadedSubject == subject ? entries : nil }
    private var selected: String { chosenDay ?? today }
    private var canEdit: Bool { grant == nil }
    private var busy: Bool { operation || request != nil || store.isSaving || store.isRefreshing }

    var body: some View {
        GeometryReader { geometry in
            let width = scope?.width ?? geometry.size.width
            let inset = RollappStyle.chromeInset(width)
            RollappScopeScroll {
                section(width: width, inset: inset, viewport: geometry.frame(in: .global))
            }
            .rollappTransparentScrollEdge(.vertical)
            .refreshable { if !busy { await load() } }
            .safeAreaInset(edge: .bottom, spacing: 0) {
                if width >= 768, tracker == .nutrition, canEdit, currentEntries != nil {
                    composer(inset: inset)
                }
            }
        }
        .background(RollappStyle.background.ignoresSafeArea())
        .foregroundStyle(RollappStyle.foreground)
        .navigationTitle(page.title)
        .navigationBarTitleDisplayMode(.inline)
        .toolbarBackground(.hidden, for: .navigationBar)
        .task(id: subject) { await load() }
        .onChange(of: subject) {
            editor = nil
            pendingDeletion = nil
            chosenDay = nil
            draftTitle = ""
            draftDay = nil
            composerError = nil
            rowErrors.removeAll()
        }
        .onReceive(NotificationCenter.default.publisher(for: .NSCalendarDayChanged)) { _ in refreshToday() }
        .onChange(of: scenePhase) { if scenePhase == .active { refreshToday() } }
        .fullScreenCover(item: $editor) { route in
            let owner = subject
            NativeRecordForm(page: page, configuration: tracker.configuration, route: route,
                             expectedAccountID: owner?.first) { response in
                guard subject == owner else { return }
                editor = nil
                if let response, let entry = try? NativeHealthTrackerEntry.fromResponse(response) {
                    accept(entry)
                } else {
                    Task { await load() }
                }
            }
        }
        .alert("Удалить запись?", isPresented: Binding(get: { pendingDeletion != nil }, set: {
            if !$0 { pendingDeletion = nil }
        }), presenting: pendingDeletion) { meal in
            Button("Отмена", role: .cancel) {}
            Button("Удалить", role: .destructive) { delete(meal) }
        } message: { _ in Text("Запись будет удалена из трекера без возможности восстановления.") }
        .rollappError($error)
    }

    @ViewBuilder private func section(width: CGFloat, inset: CGFloat, viewport: CGRect) -> some View {
        if let currentEntries {
            VStack(spacing: 24) {
                days(width: width, inset: inset, viewport: viewport, entries: currentEntries)
                let todayEntries = currentEntries.filter { $0.day == selected }
                VStack(spacing: 24) {
                    if tracker == .sleep { sleepEntries(todayEntries, wide: width >= 768) }
                    else { nutritionEntries(todayEntries) }
                }
                .frame(maxWidth: 576)
                .padding(.horizontal, inset)
                .frame(maxWidth: .infinity)
            }
            .padding(.bottom, 24)
        } else if loadedSubject == subject, let loadError {
            ContentUnavailableView {
                Label("Не удалось загрузить трекер", systemImage: "wifi.exclamationmark")
            } description: {
                Text(loadError)
            } actions: {
                Button("Повторить") { Task { await load() } }
            }
        } else {
            ProgressView("Загружаем записи…").padding(.vertical, 24)
        }
    }

    @ViewBuilder private func days(width: CGFloat, inset: CGFloat, viewport: CGRect,
                                    entries: [NativeHealthTrackerEntry]) -> some View {
        if width >= 768 {
            let markers = tracker == .sleep
                ? Dictionary(Set(entries.map(\.day)).map { ($0, "Есть запись сна") }, uniquingKeysWith: { left, _ in left })
                : [:]
            NativePlanningDayRibbon(selection: .init(get: { PlanningDateKey.date(selected) ?? Date() },
                set: { select(PlanningDateKey.string($0)) }), width: width, inset: inset, today: today,
                dayHints: markers, identifierPrefix: tracker.identifier)
        } else {
            HStack(spacing: RollappStyle.gap) {
                Button { shiftDay(-1) } label: { RollappControl(symbol: "chevron.left") }
                    .accessibilityLabel("Предыдущий день")
                    .accessibilityIdentifier(tracker.identifier + "-previous")
                NativePlanningDateField(label: tracker.dateLabel, identifier: tracker.identifier + "-date",
                    value: .init(get: { selected }, set: select), navigation: true)
                    .environment(\.rollappTemporalFieldLayout, .init(compact: true, viewport: viewport))
                Button { shiftDay(1) } label: { RollappControl(symbol: "chevron.right") }
                    .accessibilityLabel("Следующий день")
                    .accessibilityIdentifier(tracker.identifier + "-next")
                if canEdit {
                    Button { openNew() } label: { RollappControl(symbol: "plus") }
                        .accessibilityLabel(tracker.addLabel)
                        .accessibilityIdentifier(tracker.identifier + "-add")
                        .disabled(busy)
                }
            }
            .buttonStyle(.plain)
            .padding(.horizontal, inset)
            .accessibilityElement(children: .contain)
            .accessibilityLabel(tracker.dateLabel)
            .accessibilityIdentifier(tracker.identifier + "-date-controls")
        }
    }

    @ViewBuilder private func sleepEntries(_ entries: [NativeHealthTrackerEntry], wide: Bool) -> some View {
        if entries.isEmpty {
            if canEdit {
                Button { openNew() } label: {
                    RollappEmptyState(symbol: "moon", title: "Как вы спали?", message: "Нажмите, чтобы записать сон.")
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Записать сон: " + selected)
                .accessibilityIdentifier(tracker.identifier + "-empty-add")
                .disabled(busy)
            } else {
                RollappEmptyState(symbol: "moon", title: "Нет записей о сне",
                                  message: "На этот день записи сна не добавлены.")
            }
        } else {
            LazyVStack(alignment: .leading, spacing: 16) {
                ForEach(entries.sorted { $0.text("wakeTime") < $1.text("wakeTime") }) { entry in
                    if canEdit {
                        Button { editor = entry.editor } label: { sleepCard(entry) }
                            .buttonStyle(.plain)
                            .accessibilityLabel("Открыть запись сна: " + entry.sleepTimes)
                            .accessibilityValue([sleepDuration(entry), sleepDetails(entry), entry.notes.nonempty]
                                .compactMap { $0 }.joined(separator: " · "))
                            .accessibilityIdentifier(tracker.identifier + "-record-" + entry.id)
                            .disabled(busy)
                    } else {
                        sleepCard(entry)
                    }
                }
            }
            if wide && canEdit {
                Button(tracker.addLabel) { openNew() }
                    .buttonStyle(RollappPageActionStyle())
                    .accessibilityIdentifier(tracker.identifier + "-add")
                    .disabled(busy)
            }
        }
    }

    private func sleepDetails(_ entry: NativeHealthTrackerEntry) -> String {
        let quality = NativeHealthTracker.qualities.first { $0.0 == entry.text("quality") }?.1
        return [entry.sleepTimes, quality].compactMap { $0 }.joined(separator: " · ")
    }

    private func sleepDuration(_ entry: NativeHealthTrackerEntry) -> String? {
        NativeHealthTracker.duration(entry.text("bedtime"), entry.text("wakeTime")).map(NativeHealthTracker.durationLabel)
    }

    private func sleepCard(_ entry: NativeHealthTrackerEntry) -> some View {
        let shape = RoundedRectangle(cornerRadius: 14)
        return VStack(alignment: .leading, spacing: 12) {
            Text(sleepDuration(entry) ?? "Запись сна").font(RollappStyle.font(18, weight: 600))
                .accessibilityAddTraits(.isHeader)
            Text(sleepDetails(entry))
            if !entry.notes.isEmpty { Text(entry.notes) }
        }
        .font(RollappStyle.font(18)).multilineTextAlignment(.leading)
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(RollappStyle.card, in: shape)
        .overlay(shape.strokeBorder(RollappStyle.border))
        .contentShape(shape)
    }

    @ViewBuilder private func nutritionEntries(_ entries: [NativeHealthTrackerEntry]) -> some View {
        if entries.isEmpty {
            RollappEmptyState(symbol: "fork.knife", title: "Нет записей о питании",
                message: canEdit ? "Добавьте приём пищи на этот день." : "На этот день приёмы пищи не добавлены.")
        } else {
            let ordered = entries.sorted { $0.text("time") < $1.text("time") }
            mealGroup(ordered.filter { !$0.completed }, label: "Запланировано")
            mealGroup(ordered.filter(\.completed), label: "Съедено")
        }
    }

    @ViewBuilder private func mealGroup(_ entries: [NativeHealthTrackerEntry], label: String) -> some View {
        if !entries.isEmpty {
            LazyVStack(alignment: .leading, spacing: 2) {
                ForEach(entries) { entry in
                    VStack(alignment: .leading, spacing: RollappStyle.gap) {
                        HStack(spacing: 10) {
                            Button { mark(entry) } label: {
                                Image(systemName: entry.completed ? "checkmark.square.fill" : "square")
                                    .font(.system(size: 22)).frame(width: 32, height: 44)
                                    .contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                            .accessibilityLabel("Съедено: " + entry.title)
                            .accessibilityValue(entry.completed ? "Да" : "Нет")
                            .accessibilityAddTraits(entry.completed ? .isSelected : [])
                            .accessibilityIdentifier(tracker.identifier + "-completion-" + entry.id)
                            .disabled(!canEdit || busy)
                            if canEdit {
                                Button { editor = entry.editor } label: { mealLabel(entry) }
                                    .buttonStyle(.plain)
                                    .accessibilityLabel("Редактировать приём пищи: " + entry.title)
                                    .accessibilityValue(entry.mealDetails + " · " + entry.text("time"))
                                    .accessibilityIdentifier(tracker.identifier + "-record-" + entry.id)
                                    .disabled(busy)
                                Button(role: .destructive) { pendingDeletion = entry } label: {
                                    RollappControl(symbol: "trash", destructive: true)
                                }
                                .buttonStyle(.plain)
                                .accessibilityLabel("Удалить: " + entry.title)
                                .accessibilityIdentifier(tracker.identifier + "-delete-" + entry.id)
                                .disabled(busy)
                            } else { mealLabel(entry) }
                        }
                        if !entry.notes.isEmpty {
                            Text(entry.notes).font(RollappStyle.font(18)).foregroundStyle(RollappStyle.muted)
                        }
                        if let error = rowErrors[entry.id] {
                            Text(error).font(RollappStyle.font(16)).foregroundStyle(.red)
                        }
                    }
                }
            }
            .accessibilityElement(children: .contain)
            .accessibilityLabel(label)
        }
    }

    private func mealLabel(_ entry: NativeHealthTrackerEntry) -> some View {
        HStack(spacing: 12) {
            VStack(alignment: .leading, spacing: 2) {
                Text(entry.title).font(RollappStyle.font(18)).strikethrough(entry.completed)
                    .foregroundStyle(entry.completed ? RollappStyle.muted : RollappStyle.foreground)
                Text(entry.mealDetails).font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            Text(entry.text("time")).font(RollappStyle.font(18)).monospacedDigit().foregroundStyle(RollappStyle.muted)
        }
        .multilineTextAlignment(.leading)
        .padding(.vertical, 8)
        .frame(minHeight: 52)
        .contentShape(Rectangle())
    }

    private func composer(inset: CGFloat) -> some View {
        let day = selected
        return NativeDailyComposer(title: .init(get: { draftDay == day ? draftTitle : "" }, set: { text in
                    draftTitle = text
                    draftDay = day
                    composerError = nil
                }), related: .constant([]), error: draftDay == day ? composerError : nil, busy: busy,
            openAuxiliary: { openNew() }, submit: { quickAdd() },
            placeholder: "Новый приём пищи на этот день", auxiliaryLabel: tracker.addLabel,
            submitLabel: "Добавить в список питания", identifierPrefix: tracker.identifier)
            .id(day)
            .frame(maxWidth: 576)
            .padding(.horizontal, inset)
            .padding(.vertical, 8)
            .frame(maxWidth: .infinity)
    }

    private func openNew() {
        guard canEdit, !busy else { return }
        let title = draftDay == selected ? draftTitle.trimmed : ""
        editor = .init(recordID: nil, values: tracker.newValues(day: selected, title: title))
    }

    private func refreshToday() { today = PlanningDateKey.string(Date()) }

    private func select(_ key: String) { chosenDay = key == today ? nil : key }

    private func shiftDay(_ offset: Int) {
        guard let day = PlanningDateKey.date(selected) else { return }
        select(PlanningDateKey.string(PlanningCalendarPeriod.day.shifted(day, by: offset)))
    }

    private func load() async {
        guard let owner = subject, let account = owner.first else { return }
        let id = UUID()
        request = id
        if loadedSubject != owner {
            entries = nil
            loadError = nil
            loadedSubject = owner
        }
        defer { if request == id { request = nil } }
        do {
            let path = try grant?.scopedPath(tracker.endpoint) ?? tracker.endpoint
            let data = try await store.nativeData(path: path, expectedAccountID: account)
            guard let object = try JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let rows = object["entries"] as? [[String: Any]] else { throw RollappAPIError.invalidResponse }
            guard !Task.isCancelled, request == id, subject == owner else { return }
            entries = rows.compactMap(NativeHealthTrackerEntry.init)
            loadError = nil
        } catch is CancellationError {
            return
        } catch {
            guard request == id, subject == owner else { return }
            if entries == nil { loadError = error.localizedDescription }
            else { self.error = error.localizedDescription }
        }
    }

    private func accept(_ entry: NativeHealthTrackerEntry) {
        guard let currentEntries else { return }
        entries = [entry] + currentEntries.filter { $0.id != entry.id }
    }

    private func quickAdd() {
        let day = selected
        let title = draftDay == day ? draftTitle.trimmed : ""
        guard (1...200).contains(title.utf16.count) else { return }
        composerError = nil
        let values = tracker.newValues(day: day, title: title)
        writeMeal(tracker.nutritionPayload(values, completed: false), id: nil, saved: {
            if draftDay == day { draftTitle = "" }
        }, failed: { message in
            if draftDay == day { composerError = message }
        })
    }

    private func mark(_ entry: NativeHealthTrackerEntry) {
        rowErrors[entry.id] = nil
        writeMeal(tracker.nutritionPayload(entry.values, completed: !entry.completed), id: entry.id,
                  saved: {}, failed: { rowErrors[entry.id] = $0 })
    }

    private func writeMeal(_ values: [String: Any], id: String?, saved: @escaping () -> Void,
                           failed: @escaping (String) -> Void) {
        guard canEdit, !busy, let owner = subject, let account = owner.first else { return }
        operation = true
        Task {
            defer { operation = false }
            do {
                let path = tracker.endpoint + (id.map { "/" + $0 } ?? "")
                let response = try await store.nativeJSON(path: path, method: id == nil ? "POST" : "PATCH",
                                                           object: values, expectedAccountID: account)
                let entry = try NativeHealthTrackerEntry.fromResponse(response)
                guard subject == owner else { return }
                accept(entry)
                saved()
            } catch is CancellationError {
                return
            } catch {
                if subject == owner { failed(error.localizedDescription) }
            }
        }
    }

    private func delete(_ entry: NativeHealthTrackerEntry) {
        guard canEdit, !busy, let owner = subject, let account = owner.first else { return }
        operation = true
        Task {
            defer { operation = false }
            do {
                _ = try await store.nativeJSON(path: tracker.endpoint + "/" + entry.id, method: "DELETE", object: nil,
                                                expectedAccountID: account)
                if subject == owner { entries?.removeAll { $0.id == entry.id } }
            } catch is CancellationError {
                return
            } catch {
                if subject == owner { self.error = error.localizedDescription }
            }
        }
    }
}
