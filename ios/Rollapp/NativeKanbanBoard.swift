import SwiftUI

struct NativeKanbanBoard: View {
    let board: PlanningBoard
    let width: CGFloat
    let busy: Bool
    let edit: (PlanningTask) -> Void
    let setCompleted: (PlanningTask, Bool) -> Void
    let apply: (PlanningKanbanChange) async throws -> Void
    let refresh: () async -> Void

    @Environment(\.scenePhase) private var scenePhase
    @State private var nameEditor: NameEditor?
    @State private var error: String?
    @State private var dragScope = UUID()

    private var wide: Bool { width >= 768 }

    private enum NameEditor: Equatable {
        case column(String), task(String)
    }

    var body: some View {
        let columns = board.columns
        let tasks = Dictionary(grouping: board.tasks.filter { !$0.archived }, by: \.columnId)
        ScrollView(wide ? [.horizontal, .vertical] : .vertical) {
            let layout = wide ? AnyLayout(HStackLayout(alignment: .top, spacing: 12))
                : AnyLayout(VStackLayout(alignment: .leading, spacing: 32))
            layout {
                ForEach(Array(columns.enumerated()), id: \.element.id) { index, column in
                    columnView(column, index: index, tasks: tasks[column.id, default: []])
                }
            }
            .padding(.horizontal, wide ? RollappStyle.chromeInset(width) : RollappStyle.inset(width))
            .padding(.vertical, 12)
        }
        .refreshable { await refresh() }
        .accessibilityIdentifier("kanban-board")
        .rollappError($error)
        .onChange(of: scenePhase) { dragScope = UUID() }
        .onChange(of: busy) { if busy { dragScope = UUID() } }
        .onChange(of: columns) { dragScope = UUID() }
        .onChange(of: board.tasks) { dragScope = UUID() }
    }

    private func columnView(_ column: PlanningColumn, index: Int, tasks: [PlanningTask]) -> some View {
        let collapsed = column.collapsed ?? false
        return VStack(alignment: .leading, spacing: wide ? 0 : 12) {
            Group {
                if nameEditor == .column(column.id) {
                    KanbanNameEditor(initial: column.title, label: "Название списка", limit: 100, busy: busy,
                        cancel: { nameEditor = nil }) { title in
                        if title != column.title { try await apply(.renameColumn(id: column.id, title: title)) }
                        nameEditor = nil
                    }
                } else {
                    columnHeader(column, index: index, count: tasks.count)
                        .modifier(KanbanDropTarget(types: [.column, .task], horizontal: true) { payload, after in
                            switch payload.kind {
                            case .column:
                                dropColumn(payload, before: after ? board.columns.element(at: index + 1)?.id : column.id)
                            case .task:
                                dropTask(payload, column: column.id, before: nil)
                            }
                        })
                }
            }
            .padding(wide ? 4 : 0)

            if !collapsed {
                VStack(alignment: .leading, spacing: RollappStyle.gap) {
                    ForEach(Array(tasks.enumerated()), id: \.element.id) { index, task in
                        taskView(task, index: index, siblings: tasks)
                            .modifier(KanbanDropTarget(types: [.task]) { payload, after in
                                dropTask(payload, column: column.id, before: after ? tasks.element(at: index + 1)?.id : task.id)
                            })
                    }
                    if tasks.isEmpty {
                        Text("Нет карточек")
                            .font(RollappStyle.font(13))
                            .foregroundStyle(RollappStyle.muted)
                            .frame(maxWidth: .infinity, minHeight: 36, alignment: .leading)
                            .modifier(KanbanDropTarget(types: [.task]) { payload, _ in
                                dropTask(payload, column: column.id, before: nil)
                            })
                    }
                }
                .padding(wide ? 8 : 0)
            }
        }
        .frame(width: wide ? 340 : nil, alignment: .leading)
        .frame(maxWidth: wide ? 340 : .infinity, alignment: .leading)
        .background(wide ? RollappStyle.secondary.opacity(0.55) : .clear, in: RoundedRectangle(cornerRadius: 18))
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("kanban-column-\(column.id)")
    }

    private func columnHeader(_ column: PlanningColumn, index: Int, count: Int) -> some View {
        let collapsed = column.collapsed ?? false
        return HStack(spacing: wide ? 0 : RollappStyle.gap) {
            if wide {
                dragHandle(id: column.id, title: "Перетащить список \(column.title)", kind: .column)
            }
            Button {
                run(.setCollapsedColumn(id: column.id, collapsed: !collapsed))
            } label: {
                HStack(spacing: 4) {
                    Image(systemName: collapsed ? "chevron.right" : "chevron.down")
                        .font(.system(size: 14))
                    Text(column.title).font(RollappStyle.font(wide ? 18 : 24, weight: 600))
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .multilineTextAlignment(.leading)
                    if column.isComplete { Image(systemName: "checkmark").font(.system(size: 16)) }
                }
                .frame(minHeight: RollappStyle.control)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .disabled(busy)
            .accessibilityValue(collapsed ? "Свёрнут" : "Развёрнут")

            Text(count, format: .number)
                .font(RollappStyle.font(13, weight: 600))
                .padding(.horizontal, 8)
                .padding(.vertical, 3)
                .background(RollappStyle.secondary, in: Capsule())
                .accessibilityLabel("Карточек: \(count)")

            Menu {
                Button("Переименовать", systemImage: "pencil") { nameEditor = .column(column.id) }
                Button(column.isComplete ? "Не завершать новые карточки" : "Завершать новые карточки",
                       systemImage: "checkmark") {
                    run(.setCompleteColumn(id: column.id, complete: !column.isComplete))
                }
                Button(wide ? "Сдвинуть влево" : "Сдвинуть выше", systemImage: wide ? "arrow.left" : "arrow.up") {
                    guard let previous = board.columns.element(at: index - 1) else { return }
                    run(.moveColumn(id: column.id, before: previous.id))
                }
                .disabled(index == 0)
                Button(wide ? "Сдвинуть вправо" : "Сдвинуть ниже", systemImage: wide ? "arrow.right" : "arrow.down") {
                    run(.moveColumn(id: column.id, before: board.columns.element(at: index + 2)?.id))
                }
                .disabled(index == board.columns.count - 1)
                Button("Удалить пустой список", systemImage: "trash", role: .destructive) {
                    run(.deleteColumn(id: column.id))
                }
                .disabled(board.columns.count <= 1 || board.tasks.contains { $0.columnId == column.id })
            } label: { RollappControl(symbol: "ellipsis") }
            .buttonStyle(.plain)
            .disabled(busy)
            .accessibilityLabel("Меню списка \(column.title)")
        }
    }

    private func taskView(_ task: PlanningTask, index: Int, siblings: [PlanningTask]) -> some View {
        let readOnly = task.isShared || task.isDeviceEvent || task.hasManagedSource
        let due = PlanningDateKey.date(task.dueOn)
        return VStack(alignment: .leading, spacing: RollappStyle.gap) {
            if nameEditor == .task(task.id) {
                KanbanNameEditor(initial: task.title, label: "Текст карточки", limit: 200, busy: busy,
                    cancel: { nameEditor = nil }) { title in
                    if title != task.title { try await apply(.renameTask(id: task.id, title: title)) }
                    nameEditor = nil
                }
            } else {
                HStack(alignment: .top, spacing: wide ? 4 : RollappStyle.gap) {
                    Button { setCompleted(task, !task.completed) } label: {
                        Image(systemName: readOnly ? "eye" : task.completed ? "checkmark.square.fill" : "square")
                            .font(.system(size: 20))
                            .frame(width: RollappStyle.control, height: RollappStyle.control)
                    }
                    .buttonStyle(.plain)
                    .disabled(busy || readOnly)
                    .accessibilityLabel("Выполнено: \(task.title)")
                    .accessibilityValue(task.completed ? "Да" : "Нет")

                    Button {
                        if readOnly { edit(task) } else { nameEditor = .task(task.id) }
                    } label: {
                        Text(Self.markdown(task.title))
                            .font(RollappStyle.font(18))
                            .strikethrough(task.completed)
                            .foregroundStyle(task.completed ? RollappStyle.muted : RollappStyle.foreground)
                            .multilineTextAlignment(.leading)
                            .frame(maxWidth: .infinity, minHeight: RollappStyle.control, alignment: .leading)
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .disabled(busy)
                    .accessibilityIdentifier("kanban-task-\(task.id)")
                    taskMenu(task, index: index, siblings: siblings, readOnly: readOnly)
                }
                if wide, !task.description.isEmpty {
                    NativeKanbanCardDescription(task: task, disabled: busy || readOnly, inlineText: Self.markdown) { source in
                        run(.updateTaskDescription(id: task.id, expected: task.description, description: source))
                    }
                    .padding(.horizontal, 4)
                }
                if due != nil || (wide && !readOnly) {
                    HStack(spacing: 8) {
                        if let due {
                            Label(due.formatted(.dateTime.day().month(.abbreviated).locale(Locale(identifier: "ru_RU"))),
                                  systemImage: "calendar")
                                .font(RollappStyle.font(13))
                                .foregroundStyle(!task.completed && due < PlanningDateKey.calendar.startOfDay(for: .now)
                                                 ? .red : RollappStyle.muted)
                                .padding(.leading, wide ? 4 : RollappStyle.control)
                        }
                        Spacer(minLength: 0)
                        if wide, !readOnly {
                            dragHandle(id: task.id, title: "Перетащить карточку \(task.title)", kind: .task)
                        }
                    }
                }
            }
        }
        .padding(wide ? 10 : 0)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(wide ? RollappStyle.card : .clear, in: RoundedRectangle(cornerRadius: 12))
        .overlay {
            if wide { RoundedRectangle(cornerRadius: 12).strokeBorder(RollappStyle.border).allowsHitTesting(false) }
        }
    }

    private func taskMenu(_ task: PlanningTask, index: Int, siblings: [PlanningTask], readOnly: Bool) -> some View {
        Menu {
            if !readOnly {
                Button("Изменить текст", systemImage: "pencil") { nameEditor = .task(task.id) }
            }
            Button("Дата и подробности", systemImage: "calendar") { edit(task) }
            if !readOnly {
                Menu("Переместить в список", systemImage: "arrow.right") {
                    ForEach(board.columns) { column in
                        Button(column.title) { run(.moveTask(id: task.id, column: column.id, before: nil)) }
                            .disabled(column.id == task.columnId)
                    }
                }
                Button("Выше", systemImage: "arrow.up") {
                    guard let previous = siblings.element(at: index - 1) else { return }
                    run(.moveTask(id: task.id, column: task.columnId, before: previous.id))
                }
                .disabled(index == 0)
                Button("Ниже", systemImage: "arrow.down") {
                    run(.moveTask(id: task.id, column: task.columnId, before: siblings.element(at: index + 2)?.id))
                }
                .disabled(index == siblings.count - 1)
            }
        } label: { RollappControl(symbol: "ellipsis") }
        .buttonStyle(.plain)
        .disabled(busy)
        .accessibilityLabel("Меню карточки \(task.title)")
    }

    private func dragHandle(id: String, title: String, kind: NativeKanbanDrag.Kind) -> some View {
        RollappControl(symbol: "line.3.horizontal")
            .onDrag { busy ? NSItemProvider() : NativeKanbanDrag(kind: kind, scope: dragScope, id: id).provider() }
            .accessibilityLabel(title)
            .accessibilityIdentifier("kanban-drag-\(id)")
            .help(title)
    }

    private func dropColumn(_ payload: NativeKanbanDrag, before: String?) {
        guard !busy, scenePhase == .active, payload.scope == dragScope,
              let index = board.columns.firstIndex(where: { $0.id == payload.id }),
              before == nil || board.columns.contains(where: { $0.id == before }),
              payload.id != before, board.columns.element(at: index + 1)?.id != before else { return }
        run(.moveColumn(id: payload.id, before: before))
    }

    private func dropTask(_ payload: NativeKanbanDrag, column: String, before: String?) {
        guard !busy, scenePhase == .active, payload.scope == dragScope, payload.id != before,
              let source = board.tasks.first(where: { $0.id == payload.id && !$0.archived }),
              !source.isShared, !source.isDeviceEvent, !source.hasManagedSource,
              board.columns.contains(where: { $0.id == column }) else { return }
        if source.columnId == column {
            let tasks = board.tasks.filter { $0.columnId == column && !$0.archived }
            if let index = tasks.firstIndex(where: { $0.id == payload.id }),
               tasks.element(at: index + 1)?.id == before { return }
        }
        run(.moveTask(id: payload.id, column: column, before: before))
    }

    private func run(_ change: PlanningKanbanChange) {
        guard !busy else { return }
        Task {
            do { try await apply(change) }
            catch is CancellationError { return }
            catch { self.error = error.localizedDescription }
        }
    }

    private static func markdown(_ text: String) -> AttributedString {
        var value = (try? AttributedString(markdown: text, options: .init(
            allowsExtendedAttributes: false, interpretedSyntax: .inlineOnlyPreservingWhitespace))) ?? AttributedString(text)
        // Keep authored labels while preventing system URL handling in board previews.
        for run in value.runs where run.link != nil {
            value[run.range].link = nil
        }
        return value
    }
}

private struct NativeKanbanCardDescription: View {
    let task: PlanningTask
    let disabled: Bool
    let inlineText: (String) -> AttributedString
    let save: (String) -> Void

    var body: some View {
        let description = NativeKanbanDescription(task.description)
        VStack(alignment: .leading, spacing: RollappStyle.gap) {
            ForEach(description.blocks) { block in
                switch block.content {
                case let .prose(markdown):
                    NativeProseEditor(source: markdown, label: "Описание: \(task.title)",
                                      placeholder: "", editable: false, minimumHeight: 0)
                case let .checkbox(item):
                    let title = inlineText(item.title)
                    Button {
                        if let source = description.toggling(item) { save(source) }
                    } label: {
                        HStack(spacing: RollappStyle.gap) {
                            Image(systemName: item.checked ? "checkmark.square.fill" : "square")
                                .font(.system(size: 20))
                                .frame(width: 20, height: 20)
                                .accessibilityHidden(true)
                            Text(title)
                                .font(RollappStyle.font(18))
                                .multilineTextAlignment(.leading)
                                .frame(maxWidth: .infinity, alignment: .leading)
                        }
                        .frame(minHeight: RollappStyle.control)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .disabled(disabled)
                    .accessibilityLabel(title.characters.isEmpty ? "Пункт списка" : String(title.characters))
                    .accessibilityValue(item.checked ? "Отмечено" : "Не отмечено")
                    .accessibilityAddTraits(item.checked ? .isSelected : [])
                    .accessibilityIdentifier("kanban-description-check-\(task.id)-\(item.line)")
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

private struct NativeKanbanDescription {
    enum Content {
        case prose(String), checkbox(Checkbox)
    }

    struct Checkbox {
        let line: Int
        let marker: NSRange
        let title: String
        let checked: Bool
    }

    struct Block: Identifiable {
        let id: Int
        let content: Content
    }

    private static let checkboxMarker = try! NSRegularExpression(pattern: #"^- \[([ xX])\]"#)
    private let lines: [String]
    let blocks: [Block]

    init(_ source: String) {
        let lines = source.components(separatedBy: "\n")
        self.lines = lines
        var blocks: [Block] = []
        var proseStart = 0

        func appendProse(upTo end: Int) {
            guard proseStart < end else { return }
            let prose = lines[proseStart..<end].joined(separator: "\n")
            if !prose.trimmed.isEmpty { blocks.append(.init(id: proseStart, content: .prose(prose))) }
        }

        for block in NativeProseSource.sourceBlocks(lines) {
            let index = block.range.lowerBound
            let original = lines[index]
            guard block.range.count == 1, !block.line.isAttachment,
                  block.line.fenceIn == nil, block.line.fenceOut == nil,
                  let match = Self.checkboxMarker.firstMatch(in: original, range: NSRange(original.startIndex..., in: original)),
                  let prefix = Range(match.range, in: original), let marker = Range(match.range(at: 1), in: original)
            else { continue }
            appendProse(upTo: index)
            let title = String(original[prefix.upperBound...].drop(while: \.isWhitespace))
            blocks.append(.init(id: index,
                content: .checkbox(.init(line: index, marker: match.range(at: 1), title: title,
                                         checked: original[marker] != " "))))
            proseStart = index + 1
        }
        appendProse(upTo: lines.count)
        self.blocks = blocks
    }

    func toggling(_ item: Checkbox) -> String? {
        guard lines.indices.contains(item.line) else { return nil }
        var updated = lines
        updated[item.line] = (updated[item.line] as NSString).replacingCharacters(in: item.marker, with: item.checked ? " " : "x")
        return updated.joined(separator: "\n")
    }
}

private struct KanbanNameEditor: View {
    let initial: String
    let label: String
    let limit: Int
    let busy: Bool
    let cancel: () -> Void
    let save: (String) async throws -> Void
    @State private var draft = ""
    @State private var error: String?
    @FocusState private var focused: Bool

    private var title: String { draft.trimmingCharacters(in: .whitespacesAndNewlines) }
    private var canSave: Bool { !title.isEmpty && title.utf16.count <= limit && !busy }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            TextField(label, text: $draft, axis: .vertical)
                .font(RollappStyle.font(18))
                .lineLimit(1...4)
                .padding(12)
                .background(RollappStyle.card, in: RoundedRectangle(cornerRadius: 12))
                .focused($focused)
                .disabled(busy)
                .accessibilityIdentifier("kanban-name-field")
            if let error { Text(error).foregroundStyle(.red) }
            HStack(spacing: 8) {
                Button("Отмена", action: cancel).buttonStyle(RollappPageActionStyle())
                    .keyboardShortcut(.escape, modifiers: []).disabled(busy)
                Button("Сохранить") {
                    let submitted = title
                    Task {
                        do { try await save(submitted) }
                        catch { self.error = error.localizedDescription }
                    }
                }
                .buttonStyle(RollappPageActionStyle())
                .keyboardShortcut(.defaultAction)
                .disabled(!canSave)
            }
        }
        .onAppear { draft = initial; focused = true }
    }
}

struct NativeKanbanColumnSheet: View {
    @Environment(\.dismiss) private var dismiss
    let busy: Bool
    let save: (String) async throws -> Void

    var body: some View {
        NavigationStack {
            ScrollView {
                KanbanNameEditor(initial: "", label: "Название списка", limit: 100, busy: busy,
                    cancel: { dismiss() }) { title in
                    try await save(title)
                    dismiss()
                }
                .frame(maxWidth: 648)
                .padding(16)
                .frame(maxWidth: .infinity)
            }
            .background(RollappStyle.background.ignoresSafeArea())
            .navigationTitle("Добавить список")
            .navigationBarTitleDisplayMode(.inline)
            .toolbarBackground(.hidden, for: .navigationBar)
        }
        .interactiveDismissDisabled(busy)
    }
}

private struct NativeKanbanDrag: Codable, Sendable {
    enum Kind: String, Codable, Sendable {
        case column = "rf.rollapp.kanban-column"
        case task = "rf.rollapp.kanban-task"
    }

    let kind: Kind
    let scope: UUID
    let id: String

    func provider() -> NSItemProvider {
        let provider = NSItemProvider()
        guard let data = try? JSONEncoder().encode(self) else { return provider }
        provider.registerDataRepresentation(forTypeIdentifier: kind.rawValue, visibility: .ownProcess) { completion in
            completion(data, nil)
            return nil
        }
        return provider
    }
}

private struct KanbanDropTarget: ViewModifier {
    let types: [NativeKanbanDrag.Kind]
    var horizontal = false
    let apply: @MainActor (NativeKanbanDrag, Bool) -> Void
    @State private var targeted = false
    @State private var size: CGSize = .zero

    func body(content: Content) -> some View {
        content
            .contentShape(Rectangle())
            .overlay {
                if targeted {
                    RoundedRectangle(cornerRadius: 10).strokeBorder(RollappStyle.primary, lineWidth: 2)
                        .allowsHitTesting(false)
                }
            }
            .onGeometryChange(for: CGSize.self, of: { $0.size }, action: { size = $0 })
            .onDrop(of: types.map(\.rawValue), isTargeted: $targeted) { providers, point in
                guard let provider = providers.first, providers.count == 1,
                      let kind = types.first(where: { provider.hasItemConformingToTypeIdentifier($0.rawValue) }) else {
                    return false
                }
                let after = horizontal ? point.x >= size.width / 2 : point.y >= size.height / 2
                _ = provider.loadDataRepresentation(forTypeIdentifier: kind.rawValue) { data, _ in
                    guard let data, let payload = try? JSONDecoder().decode(NativeKanbanDrag.self, from: data),
                          payload.kind == kind else { return }
                    Task { @MainActor in apply(payload, after) }
                }
                return true
            }
    }
}

private extension Array {
    func element(at index: Int) -> Element? {
        indices.contains(index) ? self[index] : nil
    }
}
