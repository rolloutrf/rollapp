import Foundation
import SwiftUI

struct MacPlanningColumn: Decodable, Identifiable {
    let id: String
    let title: String
    let complete: Bool?
    var isComplete: Bool { complete ?? false }
}

struct MacPlanningRecurrence: Codable, Equatable {
    let frequency: String
    let until: String
}

struct MacPlanningTask: Decodable, Identifiable {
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
    let recurrence: MacPlanningRecurrence?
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
        recurrence = try values.decodeIfPresent(MacPlanningRecurrence.self, forKey: .recurrence)
        location = try values.decodeIfPresent(String.self, forKey: .location) ?? ""
    }
}

struct MacPlanningBoard: Decodable {
    var columns: [MacPlanningColumn]
    var tasks: [MacPlanningTask]
}

struct MacPlanningTaskDraft: Encodable {
    let title: String
    let description: String
    let expectedResult: String
    let actualResult: String
    let dueOn: String
    let columnId: String
    let completed: Bool
    let startTime: String
    let durationMinutes: Int
    let recurrence: MacPlanningRecurrence?
    let location: String
}

private enum MacPlanningState {
    case loading
    case ready(MacPlanningBoard)
    case failed(String)
}

private struct MacPlanningEditorRoute: Identifiable {
    let task: MacPlanningTask?
    let dueOn: String?
    var id: String { task?.id ?? "new" }
}

@MainActor
struct MacPlanningView: View {
    @ObservedObject var store: NativeStore
    @State private var state = MacPlanningState.loading
    @State private var editor: MacPlanningEditorRoute?
    @State private var calendarMode = false
    @State private var selectedDate = Date()

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 12) {
                VStack(alignment: .leading, spacing: 3) {
                    Text("Планирование").font(MacRollappStyle.font(36, weight: 600))
                        .accessibilityAddTraits(.isHeader)
                }
                Spacer()
                HStack(spacing: MacRollappStyle.gap) {
                    Button("Доска") { calendarMode = false }
                        .buttonStyle(MacRollappAction(primary: !calendarMode))
                        .accessibilityAddTraits(!calendarMode ? .isSelected : [])
                    Button("Календарь") { calendarMode = true }
                        .buttonStyle(MacRollappAction(primary: calendarMode))
                        .accessibilityAddTraits(calendarMode ? .isSelected : [])
                }
                Button("Добавить") {
                    editor = .init(task: nil, dueOn: calendarMode ? MacPlanningDate.string(selectedDate) : nil)
                }
                .buttonStyle(MacRollappAction(primary: true))
                .disabled(columns.isEmpty)
            }
            .padding(28)
            switch state {
            case .loading:
                ProgressView("Загружаем задачи…").frame(maxWidth: .infinity, maxHeight: .infinity)
            case let .failed(message):
                VStack(spacing: 12) {
                    Image(systemName: "wifi.exclamationmark").font(.system(size: 32)).foregroundStyle(.secondary)
                    Text("Не удалось открыть планирование").font(.title2.weight(.semibold))
                    Text(message).foregroundStyle(.secondary)
                    Button("Повторить") { Task { await load() } }.buttonStyle(MacRollappAction())
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity).padding(28)
            case let .ready(board):
                planningContent(board)
            }
        }
        .task(id: calendarMode) { await load() }
        .sheet(item: $editor) { route in
            MacPlanningTaskEditor(store: store, task: route.task, defaultDueOn: route.dueOn,
                                  columns: columns) { accept($0) } onDeleted: { remove($0) }
        }
    }

    private var columns: [MacPlanningColumn] {
        guard case let .ready(board) = state else { return [] }
        return board.columns
    }

    private func planningContent(_ board: MacPlanningBoard) -> some View {
        VStack(spacing: 0) {
            if calendarMode {
                HStack(spacing: 10) {
                    Button { shift(-1) } label: { MacRollappControl(symbol: "chevron.left") }
                        .buttonStyle(.plain).accessibilityLabel("Предыдущий день")
                    DatePicker("Дата", selection: $selectedDate, displayedComponents: .date).labelsHidden()
                    Button { shift(1) } label: { MacRollappControl(symbol: "chevron.right") }
                        .buttonStyle(.plain).accessibilityLabel("Следующий день")
                    Spacer()
                }
                .padding(.horizontal, 28).padding(.vertical, 14)
                Divider()
            }
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 18) {
                    let active = board.tasks.filter { !$0.archived }
                    let tasks = calendarMode
                        ? active.filter { $0.dueOn == MacPlanningDate.string(selectedDate) }
                        : active
                    if tasks.isEmpty {
                        VStack(spacing: 10) {
                            Image(systemName: calendarMode ? "calendar" : "checklist").font(.system(size: 32))
                            Text(calendarMode ? "На этот день задач нет" : "Задач пока нет")
                                .font(.title2.weight(.semibold))
                        }
                        .foregroundStyle(.secondary).frame(maxWidth: .infinity).padding(60)
                    } else if calendarMode {
                        ForEach(tasks) { taskCard($0) }
                    } else {
                        ForEach(board.columns) { column in
                            let entries = tasks.filter { $0.columnId == column.id }
                            if !entries.isEmpty {
                                VStack(alignment: .leading, spacing: 10) {
                                    Text(column.title).font(.title3.weight(.semibold))
                                    ForEach(entries) { taskCard($0) }
                                }
                            }
                        }
                    }
                }
                .frame(maxWidth: 820, alignment: .leading).padding(28).frame(maxWidth: .infinity)
            }
        }
    }

    private func taskCard(_ task: MacPlanningTask) -> some View {
        HStack(alignment: .top, spacing: 12) {
            Button {
                Task {
                    do { accept(try await store.setPlanningCompleted(task.id, completed: !task.completed)) }
                    catch { store.operationError = error.localizedDescription }
                }
            } label: {
                Image(systemName: task.completed ? "checkmark.circle.fill" : "circle").font(.system(size: 22))
            }
            .buttonStyle(.plain).accessibilityLabel(task.completed ? "Вернуть задачу в работу" : "Выполнить задачу")
            Button { editor = .init(task: task, dueOn: nil) } label: {
                VStack(alignment: .leading, spacing: 5) {
                    Text(task.title).font(.title3.weight(.semibold)).strikethrough(task.completed)
                    let metadata = [task.dueOn.nilIfEmpty, task.startTime.nilIfEmpty, task.location.nilIfEmpty]
                        .compactMap { $0 }.joined(separator: " · ")
                    if !metadata.isEmpty { Text(metadata).foregroundStyle(.secondary) }
                    if let detail = task.description.nilIfEmpty {
                        Text(detail).foregroundStyle(.secondary).lineLimit(3)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .buttonStyle(.plain)
        }
        .padding(16).frame(maxWidth: .infinity, alignment: .leading)
        .background(Color(nsColor: .controlBackgroundColor), in: RoundedRectangle(cornerRadius: 14))
    }

    private func shift(_ days: Int) {
        if let value = Calendar.current.date(byAdding: .day, value: days, to: selectedDate) { selectedDate = value }
    }

    private func load() async {
        state = .loading
        do {
            let board = try await store.planningBoard(calendar: calendarMode)
            try Task.checkCancellation()
            state = .ready(board)
        } catch is CancellationError {
            return
        } catch {
            state = .failed(error.localizedDescription)
        }
    }

    private func accept(_ task: MacPlanningTask) {
        guard case var .ready(board) = state else { return }
        if let index = board.tasks.firstIndex(where: { $0.id == task.id }) { board.tasks[index] = task }
        else { board.tasks.insert(task, at: 0) }
        state = .ready(board)
    }

    private func remove(_ id: String) {
        guard case var .ready(board) = state else { return }
        board.tasks.removeAll { $0.id == id }
        state = .ready(board)
    }
}

@MainActor
private struct MacPlanningTaskEditor: View {
    @Environment(\.dismiss) private var dismiss
    @ObservedObject var store: NativeStore
    let task: MacPlanningTask?
    let defaultDueOn: String?
    let columns: [MacPlanningColumn]
    let onSaved: (MacPlanningTask) -> Void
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
    @State private var duration: Int
    @State private var recurrence: String
    @State private var untilEnabled: Bool
    @State private var untilDate: Date
    @State private var busy = false
    @State private var confirmDelete = false

    init(store: NativeStore, task: MacPlanningTask?, defaultDueOn: String?, columns: [MacPlanningColumn],
         onSaved: @escaping (MacPlanningTask) -> Void, onDeleted: @escaping (String) -> Void) {
        self.store = store; self.task = task; self.defaultDueOn = defaultDueOn; self.columns = columns
        self.onSaved = onSaved; self.onDeleted = onDeleted
        let due = task?.dueOn.nilIfEmpty ?? defaultDueOn
        _title = State(initialValue: task?.title ?? "")
        _description = State(initialValue: task?.description ?? "")
        _expectedResult = State(initialValue: task?.expectedResult ?? "")
        _actualResult = State(initialValue: task?.actualResult ?? "")
        _location = State(initialValue: task?.location ?? "")
        _columnID = State(initialValue: task?.columnId ?? columns.first(where: { !$0.isComplete })?.id ?? columns.first?.id ?? "todo")
        _completed = State(initialValue: task?.completed ?? false)
        _dueEnabled = State(initialValue: due != nil)
        _dueDate = State(initialValue: due.flatMap(MacPlanningDate.date) ?? Date())
        _timeEnabled = State(initialValue: task?.startTime.nilIfEmpty != nil)
        _startTime = State(initialValue: task?.startTime.nilIfEmpty.flatMap(MacPlanningDate.time) ?? Date())
        _duration = State(initialValue: task?.durationMinutes ?? 60)
        _recurrence = State(initialValue: task?.recurrence?.frequency ?? "")
        _untilEnabled = State(initialValue: task?.recurrence?.until.nilIfEmpty != nil)
        _untilDate = State(initialValue: task?.recurrence?.until.nilIfEmpty.flatMap(MacPlanningDate.date) ?? Date())
    }

    var body: some View {
        VStack(spacing: 0) {
            HStack {
                Text(task == nil ? "Новая задача" : "Задача").font(.title2.weight(.semibold))
                Spacer()
                Button("Отмена") { dismiss() }.disabled(busy)
                Button("Сохранить", action: save).buttonStyle(MacRollappAction(primary: true))
                    .disabled(title.trimmed.isEmpty || columnID.isEmpty || busy)
            }
            .padding(20)
            Divider()
            Form {
                TextField("Название", text: $title)
                VStack(alignment: .leading) {
                    Text("Описание").foregroundStyle(.secondary)
                    TextEditor(text: $description).frame(minHeight: 80)
                }
                TextField("Место", text: $location)
                Picker("Список", selection: $columnID) { ForEach(columns) { Text($0.title).tag($0.id) } }
                Toggle("Выполнено", isOn: $completed)
                Divider()
                Toggle("Указать дату", isOn: $dueEnabled)
                if dueEnabled {
                    DatePicker("Дата", selection: $dueDate, displayedComponents: .date)
                    Toggle("Указать время", isOn: $timeEnabled)
                    if timeEnabled {
                        DatePicker("Начало", selection: $startTime, displayedComponents: .hourAndMinute)
                        Stepper("Длительность: \(duration) мин", value: $duration, in: 15...1440, step: 15)
                    }
                    Picker("Повтор", selection: $recurrence) {
                        Text("Не повторять").tag(""); Text("Каждый день").tag("daily")
                        Text("По будням").tag("weekdays"); Text("Каждую неделю").tag("weekly")
                        Text("Каждый месяц").tag("monthly"); Text("Каждый год").tag("yearly")
                    }
                    if !recurrence.isEmpty {
                        Toggle("Ограничить повтор", isOn: $untilEnabled)
                        if untilEnabled { DatePicker("Повторять до", selection: $untilDate, in: dueDate..., displayedComponents: .date) }
                    }
                }
                Divider()
                TextField("Ожидаемый результат", text: $expectedResult)
                TextField("Фактический результат", text: $actualResult)
                if task != nil {
                    Button("Удалить задачу", role: .destructive) { confirmDelete = true }.disabled(busy)
                }
            }
            .padding(20)
        }
        .frame(width: 620, height: 700)
        .interactiveDismissDisabled(busy)
        .alert("Удалить задачу?", isPresented: $confirmDelete) {
            Button("Отмена", role: .cancel) {}
            Button("Удалить", role: .destructive, action: delete)
        } message: { Text(task?.title ?? "") }
    }

    private func save() {
        busy = true
        let repeatValue = dueEnabled && !recurrence.isEmpty
            ? MacPlanningRecurrence(frequency: recurrence,
                                    until: untilEnabled ? MacPlanningDate.string(untilDate) : "") : nil
        let draft = MacPlanningTaskDraft(title: title.trimmed, description: description.trimmed,
            expectedResult: expectedResult.trimmed, actualResult: actualResult.trimmed,
            dueOn: dueEnabled ? MacPlanningDate.string(dueDate) : "", columnId: columnID,
            completed: completed, startTime: dueEnabled && timeEnabled ? MacPlanningDate.timeString(startTime) : "",
            durationMinutes: duration, recurrence: repeatValue, location: location.trimmed)
        Task {
            do {
                let value = try await store.savePlanningTask(draft, id: task?.id)
                onSaved(value); dismiss()
            } catch { busy = false; store.operationError = error.localizedDescription }
        }
    }

    private func delete() {
        guard let task else { return }
        busy = true
        Task {
            do { try await store.deletePlanningTask(task.id); onDeleted(task.id); dismiss() }
            catch { busy = false; store.operationError = error.localizedDescription }
        }
    }
}

private enum MacPlanningDate {
    static func formatter(_ pattern: String) -> DateFormatter {
        let value = DateFormatter()
        value.calendar = Calendar(identifier: .gregorian)
        value.locale = Locale(identifier: "en_US_POSIX")
        value.timeZone = .current
        value.dateFormat = pattern
        return value
    }
    static func string(_ date: Date) -> String { formatter("yyyy-MM-dd").string(from: date) }
    static func date(_ value: String) -> Date? { formatter("yyyy-MM-dd").date(from: value) }
    static func timeString(_ date: Date) -> String { formatter("HH:mm").string(from: date) }
    static func time(_ value: String) -> Date? { formatter("HH:mm").date(from: value) }
}

private extension String {
    var trimmed: String { trimmingCharacters(in: .whitespacesAndNewlines) }
    var nilIfEmpty: String? { trimmed.isEmpty ? nil : trimmed }
}
