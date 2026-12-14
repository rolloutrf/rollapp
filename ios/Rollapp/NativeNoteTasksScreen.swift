import SwiftUI

struct NativeNoteTasksScreen: View {
    @EnvironmentObject private var store: RollappStore
    @Environment(\.dismiss) private var dismiss
    let accountID: String
    let noteID: String
    private let onSnapshot: ((Snapshot) -> Void)?

    @State private var review: Review?
    @State private var rows: [Row] = []
    @State private var status: String?
    @State private var problem: String?
    @State private var loading = true
    @State private var extractionRequested: Bool
    @State private var confirmation: NativeAssistantDisclosure?
    @State private var instruction = ""
    @State private var revising = false
    @State private var saving = false
    @State private var attempted: [[String: Any]]?
    @State private var stale = false
    @State private var saved: Int?
    @State private var showToDo = false

    struct Review: Decodable, Identifiable {
        let noteId: String
        let title: String
        let revision: String
        let batchId: String
        let truncated: Bool
        let tasks: [Suggestion]

        var id: String { batchId }

        var valid: Bool {
            !noteId.isEmpty && noteId.utf16.count <= 200 && !title.trimmed.isEmpty && title.utf16.count <= 200 &&
                (1...8).contains(tasks.count) && UUID(uuidString: batchId) != nil &&
                revision.range(of: #"^[a-f0-9]{64}$"#, options: .regularExpression) != nil &&
                tasks.allSatisfy { task in
                    !task.title.trimmed.isEmpty && task.title.utf16.count <= 200 && task.description.utf16.count <= 1000 &&
                        task.excerpt.utf16.count <= 350 && (task.dueOn.isEmpty || PlanningDateKey.date(task.dueOn) != nil)
                }
        }
    }

    struct Suggestion: Decodable {
        let title: String
        let description: String
        let dueOn: String
        let excerpt: String
    }

    private struct Reply: Decodable {
        struct Action: Decodable { let type: String; let value: Review }
        let reply: String
        let actions: [Action]
    }

    private struct Revision: Decodable {
        struct Change: Decodable {
            struct Fields: Decodable {
                let checked: Bool?
                let title: String?
                let description: String?
                let dueOn: String?
            }
            let row: Int
            let change: Fields
        }
        let changes: [Change]
    }

    struct Row: Identifiable {
        let id: Int
        var title: String
        var description: String
        var dueOn: String
        let excerpt: String
        var checked = true

        var fields: [String: Any] {
            ["row": id, "title": title.trimmed, "description": description.trimmed, "dueOn": dueOn]
        }

        var valid: Bool {
            !title.trimmed.isEmpty && title.utf16.count <= 200 && description.utf16.count <= 1000 &&
                (dueOn.isEmpty || PlanningDateKey.date(dueOn) != nil)
        }
    }

    struct Snapshot {
        let review: Review
        let rows: [Row]
        let status: String?
        let problem: String?
        let instruction: String
        let attempted: [[String: Any]]?
        let stale: Bool
        let saved: Int?
    }

    init(accountID: String, noteID: String, initialReview: Review? = nil, snapshot: Snapshot? = nil,
         onSnapshot: ((Snapshot) -> Void)? = nil) {
        self.accountID = accountID
        self.noteID = noteID
        self.onSnapshot = onSnapshot
        let initial = { () -> Review? in
            let value = snapshot?.review ?? initialReview
            return value?.valid == true && value?.noteId == noteID ? value : nil
        }()
        // Only the confirmed action in the note editor can request initial extraction.
        // Opening an existing review (even invalid) must not send the note again.
        _extractionRequested = State(initialValue: initialReview == nil && snapshot == nil)
        if initial == nil && (initialReview != nil || snapshot != nil) {
            _loading = State(initialValue: false)
            _problem = State(initialValue: "Не удалось открыть черновик задач.")
        }
        if let initial {
            _review = State(initialValue: initial)
            _rows = State(initialValue: snapshot?.rows ?? Self.reviewRows(initial))
            _status = State(initialValue: snapshot?.status)
            _problem = State(initialValue: snapshot?.problem)
            _loading = State(initialValue: false)
            _instruction = State(initialValue: snapshot?.instruction ?? "")
            _attempted = State(initialValue: snapshot?.attempted)
            _stale = State(initialValue: snapshot?.stale ?? false)
            _saved = State(initialValue: snapshot?.saved)
        }
    }

    private var selected: [Row] { rows.filter(\.checked) }
    private var canEdit: Bool { !revising && !saving && attempted == nil && !stale }

    var body: some View {
        NavigationStack {
            Form {
                if let review {
                    Section {
                        Text("\(review.title) → Основной To Do-лист")
                        if review.truncated && saved == nil {
                            Text("Ассистент обработал начало длинной заметки.").foregroundStyle(RollappStyle.muted)
                        }
                    }
                }
                if let saved {
                    Section { Text("Сохранено задач: \(saved).") }
                } else if loading {
                    Section { ProgressView("Готовим задачи из заметки…") }
                } else if review != nil {
                    ForEach($rows) { $row in
                        Section {
                            Toggle("Задача \(row.id)", isOn: $row.checked)
                            if !row.excerpt.isEmpty { Text(row.excerpt).foregroundStyle(RollappStyle.muted) }
                            TextField("Название", text: $row.title)
                                .accessibilityLabel("Название задачи \(row.id)")
                            TextField("Описание", text: $row.description, axis: .vertical).lineLimit(2...6)
                            Toggle("Назначить срок", isOn: Binding(
                                get: { !row.dueOn.isEmpty },
                                set: { row.dueOn = $0 ? PlanningDateKey.string(Date()) : "" }))
                            if let date = PlanningDateKey.date(row.dueOn) {
                                DatePicker("Срок задачи \(row.id)", selection: Binding(
                                    get: { PlanningDateKey.date(row.dueOn) ?? date },
                                    set: { row.dueOn = PlanningDateKey.string($0) }), displayedComponents: .date)
                            }
                        }
                        .disabled(!canEdit)
                    }
                    if attempted == nil && !stale {
                        Section("Что изменить в черновике?") {
                            TextField("У второй задачи поставь срок на пятницу", text: $instruction)
                                .accessibilityLabel("Что изменить в черновике?")
                                .onSubmit { if canEdit && !instruction.trimmed.isEmpty { confirmation = .revision } }
                            Button(revising ? "Уточняем…" : "Уточнить через ассистента") {
                                confirmation = .revision
                            }
                            .disabled(!canEdit || instruction.trimmed.isEmpty || instruction.utf16.count > 500)
                        }
                    }
                } else if let status {
                    Section { Text(status) }
                }
                if let problem {
                    Section {
                        Text(problem).foregroundStyle(.red)
                        if review == nil {
                            Button("Повторить") { confirmation = .note }
                        }
                    }
                } else if review != nil && saved == nil, let status {
                    Section { Text(status).foregroundStyle(RollappStyle.muted) }
                }
            }
            .font(RollappStyle.font(18))
            .scrollContentBackground(.hidden)
            .background(RollappStyle.background.ignoresSafeArea())
            .navigationTitle("Задачи из заметки")
            .navigationBarTitleDisplayMode(.inline)
            .safeAreaInset(edge: .bottom, spacing: 0) {
                HStack(spacing: RollappStyle.gap) {
                    Button { dismiss() } label: { RollappControl(symbol: "chevron.left") }
                        .buttonStyle(.plain).accessibilityLabel("Назад").disabled(saving)
                    if saved != nil {
                        Button("Открыть To Do") { showToDo = true }
                            .buttonStyle(RollappPageActionStyle(filled: true, stretches: true))
                    } else if stale {
                        Button("Подготовить заново") { confirmation = .note }
                            .buttonStyle(RollappPageActionStyle(filled: true, stretches: true))
                    } else if review != nil {
                        let label = saving ? "Сохраняем…" : attempted != nil ? "Повторить сохранение" :
                            "Сохранить выбранные (\(selected.count))"
                        Button(label) { Task { await apply() } }
                            .buttonStyle(RollappPageActionStyle(filled: true, stretches: true))
                            .disabled(revising || saving || store.isSaving || selected.isEmpty ||
                                !selected.allSatisfy(\.valid))
                    } else {
                        Spacer(minLength: 0)
                    }
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 8)
            }
        }
        .interactiveDismissDisabled(saving)
        .assistantConfirmation($confirmation) { request in
            if request == .revision { Task { await revise() } }
            else if request == .note { extractionRequested = true }
        }
        .task(id: extractionRequested) {
            guard extractionRequested else { return }
            await load()
            extractionRequested = false
        }
        .onDisappear {
            if let review, let onSnapshot {
                onSnapshot(.init(review: review, rows: rows, status: status, problem: problem,
                                 instruction: instruction, attempted: attempted, stale: stale, saved: saved))
            }
        }
        .fullScreenCover(isPresented: $showToDo) {
            PlanningTasksScreen(page: PlanningTasksScreen.todoPage)
        }
    }

    private func load() async {
        loading = true
        defer { loading = false }
        review = nil
        attempted = nil
        stale = false
        problem = nil
        status = nil
        do {
            let response = try await store.nativeAssistantReply([
                "noteId": noteID,
                "messages": [["role": "user", "content": NativeAssistantPresets.notePrompt]],
                "timeZone": TimeZone.current.identifier,
            ], accountID: accountID)
            let reply = try JSONDecoder().decode(Reply.self, from: response)
            try Task.checkCancellation()
            if let draft = reply.actions.first(where: { $0.type == "review_note_tasks" })?.value {
                guard draft.noteId == noteID, draft.valid else {
                    throw RollappAPIError.invalidResponse
                }
                review = draft
                rows = Self.reviewRows(draft)
            } else {
                status = reply.reply
            }
        } catch {
            if !Task.isCancelled, !(error is CancellationError) { problem = error.localizedDescription }
        }
    }

    private static func reviewRows(_ review: Review) -> [Row] {
        review.tasks.enumerated().map { index, task in
            .init(id: index + 1, title: task.title, description: task.description, dueOn: task.dueOn, excerpt: task.excerpt)
        }
    }

    private func revise() async {
        let prompt = instruction.trimmed
        guard canEdit, !prompt.isEmpty, prompt.utf16.count <= 500,
              rows.allSatisfy({ $0.title.utf16.count <= 200 && $0.description.utf16.count <= 1000 }) else { return }
        revising = true
        defer { revising = false }
        problem = nil
        status = nil
        do {
            let response = try await store.nativeAssistantReply([
                "messages": [["role": "user", "content": prompt]],
                "timeZone": TimeZone.current.identifier,
                "noteTaskRevision": ["instruction": prompt, "rows": rows.map {
                    $0.fields.merging(["checked": $0.checked]) { _, checked in checked }
                }],
            ], accountID: accountID)
            try Task.checkCancellation()
            let changes = try JSONDecoder().decode(Revision.self, from: response).changes
            for change in changes {
                guard let index = rows.firstIndex(where: { $0.id == change.row }) else { continue }
                if let value = change.change.checked { rows[index].checked = value }
                if let value = change.change.title { rows[index].title = value }
                if let value = change.change.description { rows[index].description = value }
                if let value = change.change.dueOn { rows[index].dueOn = value }
            }
            instruction = ""
            status = changes.isEmpty ? "Подходящих изменений нет." : "Черновик уточнён."
        } catch {
            if !Task.isCancelled, !(error is CancellationError) { problem = error.localizedDescription }
        }
    }

    private func apply() async {
        guard let review, !saving, !revising, !stale, !selected.isEmpty, selected.allSatisfy(\.valid) else { return }
        let tasks = attempted ?? selected.map(\.fields)
        attempted = tasks
        saving = true
        defer { saving = false }
        problem = nil
        do {
            let response = try await store.nativeJSON(path: "/api/planning/tasks/from-note", method: "POST",
                object: ["noteId": noteID, "revision": review.revision, "batchId": review.batchId, "tasks": tasks],
                expectedAccountID: accountID)
            struct Saved: Decodable { let saved: Int }
            let result = try JSONDecoder().decode(Saved.self, from: response)
            guard result.saved == tasks.count else { throw RollappAPIError.invalidResponse }
            saved = result.saved
        } catch let RollappAPIError.response(code, message) where code == 409 {
            stale = true
            problem = message ?? "Заметка изменилась. Подготовьте задачи заново."
        } catch {
            if !Task.isCancelled, !(error is CancellationError) { problem = error.localizedDescription }
        }
    }
}
