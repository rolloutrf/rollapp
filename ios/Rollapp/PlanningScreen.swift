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
    let location: String

    private enum CodingKeys: String, CodingKey {
        case id, title, description, expectedResult, actualResult, status, dueOn, columnId
        case completed, archived, startTime, durationMinutes, recurrence, location
    }

    init(from decoder: Decoder) throws {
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
        location = try values.decodeIfPresent(String.self, forKey: .location) ?? ""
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

struct PlanningTasksScreen: View {
    @Environment(\.dismiss) private var dismiss
    @EnvironmentObject private var store: RollappStore
    let page: NativeModulePage

    @State private var state = PlanningLoadState.loading
    @State private var editor: PlanningEditorRoute?
    @State private var selectedDate: Date
    @State private var operationError: String?

    private var calendarMode: Bool { page.endpoint.contains("view=calendar") || page.title == "Календарь" }

    init(page: NativeModulePage, initialDay: String? = nil) {
        self.page = page
        _selectedDate = State(initialValue: initialDay.flatMap(PlanningDateKey.date) ?? Date())
    }

    var body: some View {
        NavigationStack {
            Group {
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
            .background(RollappStyle.background.ignoresSafeArea())
            .foregroundStyle(RollappStyle.foreground)
            .navigationTitle(page.title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Закрыть", systemImage: "xmark") { dismiss() }
                }
                if case let .ready(board) = state {
                    ToolbarItem(placement: .primaryAction) {
                        Button("Добавить", systemImage: "plus") {
                            editor = .init(task: nil,
                                           defaultDueOn: calendarMode ? PlanningDateKey.string(selectedDate) : nil)
                        }
                        .disabled(board.columns.isEmpty || store.isSaving)
                    }
                }
            }
        }
        .preferredColorScheme(.dark)
        .task(id: page.id) { await load() }
        .sheet(item: $editor) { route in
            if case let .ready(board) = state {
                PlanningTaskEditor(task: route.task, defaultDueOn: route.defaultDueOn,
                                   columns: board.columns, space: "main") { task in
                    accept(task)
                } onDeleted: { id in
                    remove(id)
                }
            }
        }
        .rollappError($operationError)
    }

    private func content(_ board: PlanningBoard) -> some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 16) {
                VStack(alignment: .leading, spacing: 8) {
                    Text(page.title).font(RollappStyle.font(30, weight: 760))
                    Text(page.intro).font(RollappStyle.font(18)).foregroundStyle(RollappStyle.muted)
                }
                if calendarMode { dateControls }
                let tasks = visibleTasks(board)
                if tasks.isEmpty {
                    ContentUnavailableView(calendarMode ? "На этот день задач нет" : "Задач пока нет",
                                           systemImage: calendarMode ? "calendar" : "checklist")
                        .frame(maxWidth: .infinity).padding(.vertical, 40)
                } else if calendarMode {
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
                .frame(maxWidth: .infinity)
            Button { shiftDay(1) } label: { RollappControl(symbol: "chevron.right") }
                .accessibilityLabel("Следующий день")
        }
        .buttonStyle(.plain)
    }

    private func visibleTasks(_ board: PlanningBoard) -> [PlanningTask] {
        let active = board.tasks.filter { !$0.archived }
        guard calendarMode else { return active }
        let key = PlanningDateKey.string(selectedDate)
        return active.filter { $0.dueOn == key }
    }

    private func taskCard(_ task: PlanningTask) -> some View {
        HStack(alignment: .top, spacing: 12) {
            Button {
                setCompleted(task, completed: !task.completed)
            } label: {
                Image(systemName: task.completed ? "checkmark.circle.fill" : "circle")
                    .font(.system(size: 24))
                    .frame(width: 48, height: 48)
            }
            .buttonStyle(.plain)
            .disabled(store.isSaving)
            .accessibilityLabel(task.completed ? "Вернуть задачу в работу" : "Выполнить задачу")
            Button {
                editor = .init(task: task, defaultDueOn: nil)
            } label: {
                VStack(alignment: .leading, spacing: 5) {
                    Text(task.title)
                        .font(RollappStyle.font(18, weight: 600))
                        .strikethrough(task.completed)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    let metadata = [task.dueOn.nonempty, task.startTime.nonempty, task.location.nonempty]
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

    private func setCompleted(_ task: PlanningTask, completed: Bool) {
        Task {
            do { accept(try await store.setPlanningTaskCompleted(task.id, completed: completed, space: "main")) }
            catch { operationError = error.localizedDescription }
        }
    }

    private func load() async {
        state = .loading
        do {
            let board = try await store.planningBoard(space: "main", calendar: calendarMode)
            try Task.checkCancellation()
            state = .ready(board)
        } catch is CancellationError {
            return
        } catch {
            state = .failed(error.localizedDescription)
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
