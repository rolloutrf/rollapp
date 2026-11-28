import Foundation
import SwiftUI

struct PlanningColumn: Decodable, Identifiable {
    let id: String
    let title: String
    let complete: Bool?
    let collapsed: Bool?

    var isComplete: Bool { complete ?? false }
}

struct PlanningRecurrence: Codable, Equatable {
    let frequency: String
    let until: String

    func occurs(from start: String, on date: Date) -> Bool {
        let day = PlanningDateKey.string(date)
        guard day >= start, until.isEmpty || day <= until,
              let startDate = PlanningDateKey.date(start) else { return false }
        let calendar = Calendar(identifier: .gregorian)
        switch frequency {
        case "daily": return true
        case "weekdays": return (2...6).contains(calendar.component(.weekday, from: date))
        case "weekly":
            let difference = calendar.dateComponents([.day], from: calendar.startOfDay(for: startDate),
                                                      to: calendar.startOfDay(for: date)).day
            return difference.map { $0 % 7 == 0 } ?? false
        case "monthly": return day.suffix(2) == start.suffix(2)
        case "yearly": return day.suffix(5) == start.suffix(5)
        default: return false
        }
    }
}

struct PlanningTask: Decodable, Identifiable {
    let id: String
    let title: String
    let description: String
    let expectedResult: String
    let actualResult: String
    let status: String
    let dueOn: String
    let columnId: String
    let completed: Bool
    let archived: Bool
    let startTime: String
    let durationMinutes: Int
    let recurrence: PlanningRecurrence?
    let recurrenceCompletedDates: Set<String>
    let location: String
    let isShared: Bool
    let organizerName: String?
    let hasManagedSource: Bool

    private enum CodingKeys: String, CodingKey {
        case id, title, description, expectedResult, actualResult, status, dueOn, columnId
        case completed, archived, startTime, durationMinutes, recurrence, recurrenceCompletedDates, location
        case shared, organizer, relatedItems
    }

    init(from decoder: Decoder) throws {
        struct Organizer: Decodable { let name: String }
        struct Relation: Decodable {
            let kind: String
            let purchaseBudget: Budget?
            struct Budget: Decodable { let minor: Int? }
        }
        let values = try decoder.container(keyedBy: CodingKeys.self)
        id = try values.decode(String.self, forKey: .id)
        title = try values.decode(String.self, forKey: .title)
        description = try values.decodeIfPresent(String.self, forKey: .description) ?? ""
        expectedResult = try values.decodeIfPresent(String.self, forKey: .expectedResult) ?? ""
        actualResult = try values.decodeIfPresent(String.self, forKey: .actualResult) ?? ""
        status = try values.decodeIfPresent(String.self, forKey: .status) ?? "todo"
        dueOn = try values.decodeIfPresent(String.self, forKey: .dueOn) ?? ""
        columnId = try values.decodeIfPresent(String.self, forKey: .columnId) ?? status
        completed = try values.decodeIfPresent(Bool.self, forKey: .completed) ?? (status == "done")
        archived = try values.decodeIfPresent(Bool.self, forKey: .archived) ?? false
        startTime = try values.decodeIfPresent(String.self, forKey: .startTime) ?? ""
        durationMinutes = try values.decodeIfPresent(Int.self, forKey: .durationMinutes) ?? 60
        recurrence = try values.decodeIfPresent(PlanningRecurrence.self, forKey: .recurrence)
        recurrenceCompletedDates = try values.decodeIfPresent(Set<String>.self, forKey: .recurrenceCompletedDates) ?? []
        location = try values.decodeIfPresent(String.self, forKey: .location) ?? ""
        isShared = try values.decodeIfPresent(Bool.self, forKey: .shared) ?? false
        organizerName = try values.decodeIfPresent(Organizer.self, forKey: .organizer)?.name
        let related = try values.decodeIfPresent([Relation].self, forKey: .relatedItems) ?? []
        hasManagedSource = related.contains {
            $0.kind == "subscription-renewal" || $0.kind == "purchase-care" ||
            ($0.kind == "wishlist" && $0.purchaseBudget != nil)
        }
    }
}

struct PlanningBoard: Decodable {
    var columns: [PlanningColumn]
    var tasks: [PlanningTask]
}

struct PlanningTaskDraft: Encodable {
    let title: String
    let description: String
    let expectedResult: String
    let actualResult: String
    let dueOn: String
    let columnId: String
    let completed: Bool
    let startTime: String
    let durationMinutes: Int
    let recurrence: PlanningRecurrence?
    let location: String

    enum CodingKeys: String, CodingKey {
        case title, description, expectedResult, actualResult, dueOn, columnId, completed,
             startTime, durationMinutes, recurrence, location
    }

    func encode(to encoder: Encoder) throws {
        var fields = encoder.container(keyedBy: CodingKeys.self)
        try fields.encode(title, forKey: .title)
        try fields.encode(description, forKey: .description)
        try fields.encode(expectedResult, forKey: .expectedResult)
        try fields.encode(actualResult, forKey: .actualResult)
        try fields.encode(dueOn, forKey: .dueOn)
        try fields.encode(columnId, forKey: .columnId)
        try fields.encode(completed, forKey: .completed)
        try fields.encode(startTime, forKey: .startTime)
        try fields.encode(durationMinutes, forKey: .durationMinutes)
        try fields.encode(recurrence, forKey: .recurrence)
        try fields.encode(location, forKey: .location)
    }
}

private enum PlanningLoadState {
    case loading
    case ready(PlanningBoard)
    case failed(String)
}

private struct PlanningEditorRoute: Identifiable {
    let task: PlanningTask?
    let defaultDueOn: String?
    var id: String { task?.id ?? "new" }
}

private enum PlanningMode: String, CaseIterable, Decodable {
    case todo, calendar, kanban

    var title: String {
        switch self {
        case .todo: return "To Do"
        case .calendar: return "Календарь"
        case .kanban: return "Kanban"
        }
    }
}

private struct NativePlanningSpace: Decodable, Identifiable {
    let id: String
    let kind: PlanningMode
    let title: String
}

struct PlanningTasksScreen: View {
    @Environment(\.dismiss) private var dismiss
    @EnvironmentObject private var store: RollappStore
    let page: NativeModulePage

    @State private var state = PlanningLoadState.loading
    @State private var editor: PlanningEditorRoute?
    @State private var selectedDate: Date
    @State private var operationError: String?
    @State private var readonlyTask: PlanningTask?
    @State private var mode: PlanningMode
    @State private var spaces: [PlanningMode: [NativePlanningSpace]] = [:]
    @State private var selection: [PlanningMode: String] = [:]
    @State private var spacesError: String?
    @State private var creatingSpace = false
    @State private var loadedScope: String?

    private var switchesMode: Bool { page.title == "Планирование" }
    private var datedMode: Bool { mode != .kanban }
    private var currentSpaces: [NativePlanningSpace] { spaces[mode] ?? [] }
    private var selectedSpace: String? {
        selection[mode] ?? currentSpaces.first?.id ?? (mode == .kanban ? nil : "main")
    }
    private var scope: String { mode.rawValue + "/" + (selectedSpace ?? "") }

    init(page: NativeModulePage, initialDay: String? = nil) {
        self.page = page
        let initialMode: PlanningMode = page.endpoint.contains("view=calendar") ? .calendar : page.title == "To Do" ? .todo : .kanban
        _mode = State(initialValue: initialMode)
        _selectedDate = State(initialValue: initialDay.flatMap(PlanningDateKey.date) ?? Date())
    }

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                if switchesMode {
                    Picker("Раздел планирования", selection: $mode) {
                        ForEach(PlanningMode.allCases, id: \.self) { Text($0.title).tag($0) }
                    }
                    .pickerStyle(.segmented)
                    .frame(minHeight: RollappStyle.control)
                    .padding(.horizontal, 16)
                    .disabled(store.isSaving)
                }
                boardContent
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
            .background(RollappStyle.background.ignoresSafeArea())
            .foregroundStyle(RollappStyle.foreground)
            .navigationTitle(page.title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Закрыть", systemImage: "xmark") { dismiss() }
                }
            }
            .safeAreaInset(edge: .bottom) { spaceActions }
        }
        .preferredColorScheme(.dark)
        .task(id: mode) { await loadSpaces(mode) }
        .task(id: scope) { await load() }
        .sheet(item: $editor) { route in
            if case let .ready(board) = state, loadedScope == scope, let selectedSpace {
                PlanningTaskEditor(task: route.task, defaultDueOn: route.defaultDueOn,
                                   columns: board.columns, space: selectedSpace) { task in
                    accept(task)
                } onDeleted: { id in
                    remove(id)
                }
            }
        }
        .sheet(item: $readonlyTask) { task in
            NavigationStack {
                ScrollView {
                    VStack(alignment: .leading, spacing: 12) {
                        Text(task.title).font(RollappStyle.font(30, weight: 760))
                        if let organizer = task.organizerName { Text("Организатор · \(organizer)") }
                        if let location = task.location.nonempty { Label(location, systemImage: "mappin") }
                        if let description = task.description.nonempty { Text(description).textSelection(.enabled) }
                    }
                    .font(RollappStyle.font(18))
                    .frame(maxWidth: 648, alignment: .leading)
                    .padding(16)
                    .frame(maxWidth: .infinity)
                }
                .background(RollappStyle.background.ignoresSafeArea())
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        Button("Закрыть", systemImage: "xmark") { readonlyTask = nil }
                    }
                }
            }
        }
        .sheet(isPresented: $creatingSpace) {
            PlanningSpaceEditor(mode: mode) { space in
                spaces[space.kind, default: []].append(space)
                selection[space.kind] = space.id
            }
        }
        .rollappError($operationError)
    }

    @ViewBuilder private var boardContent: some View {
        if let spacesError {
            ContentUnavailableView {
                Label("Списки недоступны", systemImage: "wifi.exclamationmark")
            } description: {
                Text(spacesError)
            } actions: {
                Button("Повторить") { Task { await loadSpaces(mode) } }
            }
        } else if selectedSpace == nil, spaces[mode] != nil {
            ContentUnavailableView("Пока нет досок", systemImage: "rectangle.split.3x1")
        } else if loadedScope != scope {
            ProgressView("Загружаем задачи…")
        } else {
            switch state {
            case .loading:
                ProgressView("Загружаем задачи…")
            case let .failed(message):
                ContentUnavailableView {
                    Label("Планирование недоступно", systemImage: "wifi.exclamationmark")
                } description: {
                    Text(message)
                } actions: {
                    Button("Повторить") { Task { await load() } }
                }
            case let .ready(board):
                content(board)
            }
        }
    }

    @ViewBuilder private var spaceActions: some View {
        let selectedTitle = currentSpaces.first(where: { $0.id == selectedSpace })?.title
        HStack(spacing: RollappStyle.gap) {
            if let selectedTitle {
                Menu {
                    ForEach(currentSpaces) { space in
                        Button(space.title, systemImage: space.id == selectedSpace ? "checkmark" : "list.bullet") {
                            selection[mode] = space.id
                        }
                    }
                } label: {
                    Label(selectedTitle, systemImage: "chevron.up")
                        .font(RollappStyle.font(18))
                        .lineLimit(1)
                        .padding(.horizontal, 16)
                        .frame(maxWidth: .infinity, minHeight: RollappStyle.control)
                        .background(RollappStyle.card, in: Capsule())
                        .overlay(Capsule().strokeBorder(RollappStyle.border))
                }
                .accessibilityLabel("Выбрать пространство планирования")
                .accessibilityValue(selectedTitle)
            } else {
                Spacer(minLength: 0)
            }
            Menu {
                if case let .ready(board) = state, loadedScope == scope, !board.columns.isEmpty {
                    Button("Новая задача", systemImage: "plus") {
                        editor = .init(task: nil, defaultDueOn: datedMode ? PlanningDateKey.string(selectedDate) : nil)
                    }
                }
                if spaces[mode] != nil {
                    Button(PlanningSpaceEditor.title(for: mode), systemImage: "plus.rectangle") { creatingSpace = true }
                }
            } label: {
                RollappControl(symbol: "plus", prominent: true, glass: true)
            }
            .disabled(store.isRefreshing || (loadedScope != scope && spaces[mode] == nil))
            .accessibilityLabel("Добавить")
        }
        .buttonStyle(.plain)
        .disabled(store.isSaving)
        .frame(maxWidth: 760)
        .padding(.horizontal, 16)
        .padding(.bottom, 12)
    }

    private func content(_ board: PlanningBoard) -> some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 16) {
                if datedMode { dateControls }
                let tasks = visibleTasks(board)
                if tasks.isEmpty {
                    ContentUnavailableView(datedMode ? "На этот день задач нет" : "Задач пока нет",
                                           systemImage: datedMode ? "calendar" : "checklist")
                        .frame(maxWidth: .infinity).padding(.vertical, 40)
                } else if datedMode {
                    ForEach(tasks) { taskCard($0) }
                } else {
                    ForEach(board.columns) { column in
                        let entries = tasks.filter { $0.columnId == column.id }
                        if !entries.isEmpty {
                            VStack(alignment: .leading, spacing: 10) {
                                Text(column.title).font(RollappStyle.font(20, weight: 600))
                                ForEach(entries) { taskCard($0) }
                            }
                        }
                    }
                }
            }
            .frame(maxWidth: 760, alignment: .leading)
            .padding(16)
            .frame(maxWidth: .infinity)
        }
        .refreshable { await load() }
    }

    private var dateControls: some View {
        HStack(spacing: 8) {
            Button { shiftDay(-1) } label: { RollappControl(symbol: "chevron.left") }
                .accessibilityLabel("Предыдущий день")
            DatePicker("Дата", selection: $selectedDate, displayedComponents: .date)
                .labelsHidden()
                .datePickerStyle(.compact)
                .frame(maxWidth: .infinity, minHeight: RollappStyle.control)
                .accessibilityLabel(selectedDate.formatted(.dateTime.weekday(.wide).day().month().locale(Locale(identifier: "ru_RU"))))
            Button { shiftDay(1) } label: { RollappControl(symbol: "chevron.right") }
                .accessibilityLabel("Следующий день")
        }
        .buttonStyle(.plain)
    }

    private func visibleTasks(_ board: PlanningBoard) -> [PlanningTask] {
        let active = board.tasks.filter { !$0.archived }
        guard datedMode else { return active }
        let key = PlanningDateKey.string(selectedDate)
        return active.filter { task in
            task.recurrence?.occurs(from: task.dueOn, on: selectedDate) ?? (task.dueOn == key)
        }
    }

    private func taskCard(_ task: PlanningTask) -> some View {
        let occurrence = datedMode && task.recurrence != nil ? PlanningDateKey.string(selectedDate) : nil
        let completed = occurrence.map { task.recurrenceCompletedDates.contains($0) } ?? task.completed
        let readOnly = task.isShared || task.hasManagedSource
        return HStack(alignment: .top, spacing: 12) {
            Button {
                setCompleted(task, completed: !completed, occurrence: occurrence)
            } label: {
                Image(systemName: readOnly ? "eye" : completed ? "checkmark.circle.fill" : "circle")
                    .font(.system(size: 24))
                    .frame(width: 48, height: 48)
            }
            .buttonStyle(.plain)
            .disabled(store.isSaving || readOnly)
            .accessibilityLabel(readOnly ? "Только просмотр" : completed ? "Вернуть задачу в работу" : "Выполнить задачу")
            Button {
                if readOnly { readonlyTask = task }
                else { editor = .init(task: task, defaultDueOn: nil) }
            } label: {
                VStack(alignment: .leading, spacing: 5) {
                    Text(task.title)
                        .font(RollappStyle.font(18, weight: 600))
                        .strikethrough(completed)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    let metadata = [occurrence ?? task.dueOn.nonempty, task.startTime.nonempty, task.location.nonempty]
                        .compactMap { $0 }.joined(separator: " · ")
                    if !metadata.isEmpty {
                        Text(metadata).font(RollappStyle.font(14)).foregroundStyle(RollappStyle.muted)
                    }
                    if let detail = task.description.nonempty {
                        Text(detail).font(RollappStyle.font(16)).foregroundStyle(RollappStyle.muted).lineLimit(3)
                    }
                }
                .padding(.vertical, 12).padding(.trailing, 16)
            }
            .buttonStyle(.plain)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(RollappStyle.card, in: RoundedRectangle(cornerRadius: 20))
        .overlay(RoundedRectangle(cornerRadius: 20).strokeBorder(RollappStyle.border))
    }

    private func shiftDay(_ amount: Int) {
        if let value = Calendar.current.date(byAdding: .day, value: amount, to: selectedDate) {
            selectedDate = value
        }
    }

    private func setCompleted(_ task: PlanningTask, completed: Bool, occurrence: String?) {
        guard !task.isShared, !task.hasManagedSource, let selectedSpace else { return }
        Task {
            do { accept(try await store.setPlanningTaskCompleted(task.id, completed: completed,
                                                                occurrence: occurrence, space: selectedSpace)) }
            catch { operationError = error.localizedDescription }
        }
    }

    private func load() async {
        guard let selectedSpace else { return }
        let requestedScope = scope
        loadedScope = requestedScope
        state = .loading
        do {
            let board = try await store.planningBoard(space: selectedSpace, calendar: mode == .calendar)
            try Task.checkCancellation()
            guard scope == requestedScope else { return }
            state = .ready(board)
        } catch is CancellationError {
            return
        } catch {
            if scope == requestedScope { state = .failed(error.localizedDescription) }
        }
    }

    private func loadSpaces(_ requestedMode: PlanningMode) async {
        struct Response: Decodable { let spaces: [NativePlanningSpace] }
        spacesError = nil
        do {
            let data = try await store.nativeData(path: "/api/planning/spaces?kind=\(requestedMode.rawValue)")
            let result = try JSONDecoder().decode(Response.self, from: data)
            guard mode == requestedMode, !Task.isCancelled else { return }
            let available = result.spaces.filter { requestedMode != .kanban || $0.id != "main" }
            spaces[requestedMode] = available
            if let id = selection[requestedMode], !available.contains(where: { $0.id == id }) {
                selection[requestedMode] = nil
            }
        } catch is CancellationError {
            return
        } catch {
            if mode == requestedMode { spacesError = error.localizedDescription }
        }
    }

    private func accept(_ task: PlanningTask) {
        guard case var .ready(board) = state else { return }
        if let index = board.tasks.firstIndex(where: { $0.id == task.id }) {
            board.tasks[index] = task
        } else {
            board.tasks.insert(task, at: 0)
        }
        state = .ready(board)
    }

    private func remove(_ id: String) {
        guard case var .ready(board) = state else { return }
        board.tasks.removeAll { $0.id == id }
        state = .ready(board)
    }
}

private struct PlanningSpaceEditor: View {
    @EnvironmentObject private var store: RollappStore
    let mode: PlanningMode
    let saved: (NativePlanningSpace) -> Void
    @State private var name = ""

    private struct Response: Decodable { let space: NativePlanningSpace }

    static func title(for mode: PlanningMode) -> String {
        switch mode {
        case .todo: return "Новый To Do-лист"
        case .calendar: return "Новый календарь"
        case .kanban: return "Новая доска"
        }
    }

    var body: some View {
        RollappForm(title: Self.title(for: mode), valid: (1...100).contains(name.trimmed.count)) {
            TextField("Название", text: $name)
        } save: {
            let data = try await store.nativeJSON(path: "/api/planning/spaces", method: "POST",
                                                  object: ["title": name.trimmed, "kind": mode.rawValue])
            saved(try JSONDecoder().decode(Response.self, from: data).space)
        }
    }
}

private struct PlanningTaskEditor: View {
    @Environment(\.dismiss) private var dismiss
    @EnvironmentObject private var store: RollappStore

    let task: PlanningTask?
    let defaultDueOn: String?
    let columns: [PlanningColumn]
    let space: String
    let onSaved: (PlanningTask) -> Void
    let onDeleted: (String) -> Void

    @State private var title: String
    @State private var description: String
    @State private var expectedResult: String
    @State private var actualResult: String
    @State private var location: String
    @State private var columnID: String
    @State private var completed: Bool
    @State private var dueEnabled: Bool
    @State private var dueDate: Date
    @State private var timeEnabled: Bool
    @State private var startTime: Date
    @State private var durationMinutes: Int
    @State private var recurrence: String
    @State private var untilEnabled: Bool
    @State private var untilDate: Date
    @State private var error: String?
    @State private var confirmDelete = false

    init(task: PlanningTask?, defaultDueOn: String?, columns: [PlanningColumn], space: String,
         onSaved: @escaping (PlanningTask) -> Void, onDeleted: @escaping (String) -> Void) {
        self.task = task
        self.defaultDueOn = defaultDueOn
        self.columns = columns
        self.space = space
        self.onSaved = onSaved
        self.onDeleted = onDeleted
        let dueKey = task?.dueOn.nonempty ?? defaultDueOn
        let recurrence = task?.recurrence
        _title = State(initialValue: task?.title ?? "")
        _description = State(initialValue: task?.description ?? "")
        _expectedResult = State(initialValue: task?.expectedResult ?? "")
        _actualResult = State(initialValue: task?.actualResult ?? "")
        _location = State(initialValue: task?.location ?? "")
        _columnID = State(initialValue: task?.columnId ?? columns.first(where: { !$0.isComplete })?.id ?? columns.first?.id ?? "todo")
        _completed = State(initialValue: task?.completed ?? false)
        _dueEnabled = State(initialValue: dueKey != nil)
        _dueDate = State(initialValue: dueKey.flatMap(PlanningDateKey.date) ?? Date())
        _timeEnabled = State(initialValue: task?.startTime.nonempty != nil)
        _startTime = State(initialValue: task?.startTime.nonempty.flatMap(PlanningDateKey.time) ?? Date())
        _durationMinutes = State(initialValue: task?.durationMinutes ?? 60)
        _recurrence = State(initialValue: recurrence?.frequency ?? "")
        _untilEnabled = State(initialValue: recurrence?.until.nonempty != nil)
        _untilDate = State(initialValue: recurrence?.until.nonempty.flatMap(PlanningDateKey.date) ?? Date())
    }

    var body: some View {
        NavigationStack {
            Form {
                Section("Задача") {
                    TextField("Название", text: $title, axis: .vertical).lineLimit(1...3)
                    TextField("Описание", text: $description, axis: .vertical).lineLimit(3...8)
                    TextField("Место", text: $location, axis: .vertical).lineLimit(1...3)
                    Picker("Список", selection: $columnID) {
                        ForEach(columns) { Text($0.title).tag($0.id) }
                    }
                    Toggle("Выполнено", isOn: $completed)
                }
                Section("Расписание") {
                    Toggle("Указать дату", isOn: $dueEnabled)
                    if dueEnabled {
                        DatePicker("Дата", selection: $dueDate, displayedComponents: .date)
                        Toggle("Указать время", isOn: $timeEnabled)
                        if timeEnabled {
                            DatePicker("Начало", selection: $startTime, displayedComponents: .hourAndMinute)
                            Stepper("Длительность: \(durationMinutes) мин", value: $durationMinutes,
                                    in: 15...1440, step: 15)
                        }
                        Picker("Повтор", selection: $recurrence) {
                            Text("Не повторять").tag("")
                            Text("Каждый день").tag("daily")
                            Text("По будням").tag("weekdays")
                            Text("Каждую неделю").tag("weekly")
                            Text("Каждый месяц").tag("monthly")
                            Text("Каждый год").tag("yearly")
                        }
                        if !recurrence.isEmpty {
                            Toggle("Ограничить повтор", isOn: $untilEnabled)
                            if untilEnabled {
                                DatePicker("Повторять до", selection: $untilDate, in: dueDate...,
                                           displayedComponents: .date)
                            }
                        }
                    }
                }
                Section("Результат") {
                    TextField("Ожидаемый результат", text: $expectedResult, axis: .vertical).lineLimit(2...6)
                    TextField("Фактический результат", text: $actualResult, axis: .vertical).lineLimit(2...6)
                }
                if let task {
                    Section {
                        Button("Удалить задачу", role: .destructive) { confirmDelete = true }
                            .disabled(store.isSaving)
                    }
                    .accessibilityLabel("Удалить задачу \(task.title)")
                }
            }
            .navigationTitle(task == nil ? "Новая задача" : "Задача")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Отмена") { dismiss() }.disabled(store.isSaving)
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Сохранить", action: save)
                        .disabled(title.trimmed.isEmpty || columnID.isEmpty || store.isSaving)
                }
            }
        }
        .preferredColorScheme(.dark)
        .interactiveDismissDisabled(store.isSaving)
        .rollappError($error)
        .alert("Удалить задачу?", isPresented: $confirmDelete) {
            Button("Отмена", role: .cancel) {}
            Button("Удалить", role: .destructive, action: delete)
        } message: {
            Text(task?.title ?? "")
        }
    }

    private func save() {
        let recurrenceValue = dueEnabled && !recurrence.isEmpty
            ? PlanningRecurrence(frequency: recurrence,
                                 until: untilEnabled ? PlanningDateKey.string(untilDate) : "") : nil
        let draft = PlanningTaskDraft(
            title: title.trimmed, description: description.trimmed,
            expectedResult: expectedResult.trimmed, actualResult: actualResult.trimmed,
            dueOn: dueEnabled ? PlanningDateKey.string(dueDate) : "", columnId: columnID,
            completed: completed, startTime: dueEnabled && timeEnabled ? PlanningDateKey.timeString(startTime) : "",
            durationMinutes: durationMinutes, recurrence: recurrenceValue, location: location.trimmed
        )
        Task {
            do {
                let saved = try await store.savePlanningTask(draft, id: task?.id, space: space)
                onSaved(saved)
                dismiss()
            } catch { self.error = error.localizedDescription }
        }
    }

    private func delete() {
        guard let task else { return }
        Task {
            do {
                try await store.deletePlanningTask(task.id, space: space)
                onDeleted(task.id)
                dismiss()
            } catch { self.error = error.localizedDescription }
        }
    }
}

private enum PlanningDateKey {
    static func string(_ date: Date) -> String {
        let formatter = DateFormatter()
        formatter.calendar = Calendar(identifier: .gregorian)
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = .current
        formatter.dateFormat = "yyyy-MM-dd"
        return formatter.string(from: date)
    }

    static func date(_ value: String) -> Date? {
        let formatter = DateFormatter()
        formatter.calendar = Calendar(identifier: .gregorian)
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = .current
        formatter.dateFormat = "yyyy-MM-dd"
        return formatter.date(from: value)
    }

    static func timeString(_ date: Date) -> String {
        let formatter = DateFormatter()
        formatter.calendar = Calendar(identifier: .gregorian)
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = .current
        formatter.dateFormat = "HH:mm"
        return formatter.string(from: date)
    }

    static func time(_ value: String) -> Date? {
        let formatter = DateFormatter()
        formatter.calendar = Calendar(identifier: .gregorian)
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = .current
        formatter.dateFormat = "HH:mm"
        return formatter.date(from: value)
    }
}
