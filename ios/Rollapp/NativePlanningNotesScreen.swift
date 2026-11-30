import SwiftUI

struct NativePlanningNotesScreen: View {
    @EnvironmentObject private var store: RollappStore
    @Environment(\.dismiss) private var dismiss
    @Environment(\.scenePhase) private var scenePhase

    let accountID: String
    var initialNoteID: String?
    var initialGroupID: String?
    var initialAssistantDraft: NativeAssistantNoteDraft?
    var assistant: NativeNoteAssistantEntry?
    var planner: RollappPlanningNavigation?

    @State private var route = Route()
    @State private var navigation = UUID()
    @State private var loadedInitialRoute = false
    @State private var library: NativePlanningNoteLibrary?
    @State private var problem: String?
    @State private var layoutProblem: String?
    @State private var loading = true
    @State private var creating = false
    @State private var savingLayout = false
    @State private var request = UUID()
    @State private var scrollAnchors: [String: String] = [:]
    @State private var rename: NativePlanningNoteGroup?
    @State private var disband: NativePlanningNoteGroup?
    @State private var assistantDraft: NativeAssistantNoteDraft?
    @StateObject private var drag = NativeNoteDragSession()

    private struct Route: Equatable {
        var group: String?
        var note: String?
    }

    private var libraryScope: String { route.group ?? "" }
    private var blocked: Bool {
        loading || creating || savingLayout || problem != nil || store.isSaving || store.isRefreshing
    }

    var body: some View {
        GeometryReader { geometry in
            let width = geometry.size.width
            Group {
                if let note = route.note {
                    NativePlanningNoteScreen(accountID: accountID, noteID: note, width: width, assistant: assistant) {
                        navigate(to: Route(group: route.group))
                    }
                    .id(navigation)
                } else {
                    libraryPage(width: width)
                }
            }
            .safeAreaInset(edge: .top, spacing: 0) {
                if planner != nil, width >= 768, case let .signedIn(account) = store.session {
                    let destination = NativePlanningFlow.Destination.notes(note: route.note, group: route.group)
                    RollappPlanningHeader(account: account, width: width, destination: destination.url,
                                          beforeLeaving: { action in drag.cancel(); action() }) {
                        notesIndexButton
                    }
                    .padding(.bottom, RollappStyle.gap)
                }
            }
            .safeAreaInset(edge: .bottom, spacing: 0) {
                if planner != nil {
                    Color.clear.frame(height: RollappDockMetrics.rowInset).allowsHitTesting(false)
                } else {
                    standaloneControls(width: width)
                }
            }
            .overlay(alignment: .bottom) {
                if let planner, case let .signedIn(account) = store.session {
                    RollappActionDock(account: account, width: width, planner: planner, hasAdd: canCreateHere,
                                      noteID: route.note, beforeOpening: { drag.cancel() }) {
                        backButton
                        if width < 768 { notesIndexButton }
                        else { Spacer(minLength: 0) }
                    } add: {
                        addButton
                    }
                }
            }
        }
        .background(RollappStyle.background.ignoresSafeArea())
        .foregroundStyle(RollappStyle.foreground)
        .task {
            guard !loadedInitialRoute else { return }
            loadedInitialRoute = true
            navigate(to: .init(group: initialGroupID, note: initialNoteID))
            assistantDraft = initialAssistantDraft
        }
        .task(id: navigation) {
            if loadedInitialRoute, route.note == nil { await loadLibrary() }
        }
        .onDisappear {
            navigation = UUID()
            drag.cancel()
        }
        .onChange(of: scenePhase) { _, phase in
            if phase != .active { drag.cancel() }
        }
        .onChange(of: blocked) { _, value in
            if value { drag.cancel() }
        }
        .sheet(item: $rename) { group in
            NativeNoteGroupRename(group: group) { title in
                try await save(.renameGroup(group.id, title))
            }
        }
        .sheet(item: $assistantDraft) { draft in
            NativeAssistantNoteForm(draft: draft) { title, content in
                try await insertNote(title: title, content: content, navigation: navigation)
            }
        }
        .confirmationDialog("Расформировать группу?", isPresented: disbandPresented, titleVisibility: .visible) {
            if let group = disband {
                Button("Расформировать", role: .destructive) { run(.disbandGroup(group.id)) }
            }
            Button("Отмена", role: .cancel) { disband = nil }
        } message: {
            if let group = disband { Text("Заметки из «\(group.title)» снова будут показаны отдельно.") }
        }
    }

    private var disbandPresented: Binding<Bool> {
        Binding(get: { disband != nil }, set: { if !$0 { disband = nil } })
    }

    private func navigate(to destination: Route) {
        route = destination
        navigation = UUID()
        problem = nil
        layoutProblem = nil
        drag.cancel()
    }

    private func back() {
        if drag.target != nil {
            drag.cancel()
            return
        }
        if let note = route.note {
            if note == initialNoteID {
                dismiss()
                return
            }
            navigate(to: .init(group: route.group))
        } else if route.group != nil {
            navigate(to: .init())
        } else {
            dismiss()
        }
    }

    private var canCreateHere: Bool { route.note == nil && route.group == nil }

    private var notesIndexButton: some View {
        Button {
            if route != Route() { navigate(to: .init()) }
        } label: {
            RollappPlanningScopeLabel(title: "Заметки", symbol: "doc.text")
        }
        .buttonStyle(.plain)
        .accessibilityLabel("К списку заметок")
    }

    private var backButton: some View {
        Button(action: back) { RollappControl(symbol: "chevron.left", glass: true) }
            .accessibilityLabel("Назад")
            .keyboardShortcut(.cancelAction)
    }

    private var addButton: some View {
        Button { Task { await createNote() } } label: {
            RollappControl(symbol: "plus", prominent: !blocked, glass: true)
        }
        .disabled(blocked || drag.target != nil)
        .accessibilityLabel("Создать заметку")
    }

    private func standaloneControls(width: CGFloat) -> some View {
        HStack(spacing: RollappStyle.gap) {
            backButton
            Spacer(minLength: 0)
            if let assistant {
                NativeAssistantButton(account: assistant.account, workspace: assistant.workspace,
                                      noteID: route.note, beforeOpening: { drag.cancel() },
                                      navigate: assistant.navigate)
            }
            if canCreateHere { addButton }
        }
        .buttonStyle(.plain)
        .padding(.horizontal, RollappStyle.chromeInset(width))
        .padding(.vertical, RollappStyle.gap)
    }

    private func libraryPage(width: CGFloat) -> some View {
        let scope = libraryScope
        let items = library?.items(in: route.group) ?? []
        let columns: [GridItem] = width <= 640 ?
            Array(repeating: .init(.flexible(minimum: 0), spacing: RollappStyle.gap), count: 2) :
            [.init(.adaptive(minimum: 192), spacing: 24)]
        let group = route.group.flatMap { library?.group(id: $0) }
        return ScrollView {
            VStack(alignment: .leading, spacing: 24) {
                if let problem {
                    SocialLoadError(title: "Не удалось загрузить заметки",
                        error: RollappAPIError.response(0, problem)) { Task { await loadLibrary() } }
                }
                if let layoutProblem { Text(layoutProblem).foregroundStyle(.red).font(RollappStyle.font(18)) }
                if let group { groupHeader(group) }

                if loading && library == nil {
                    LazyVGrid(columns: columns, spacing: width <= 640 ? RollappStyle.gap : 24) {
                        ForEach(0..<3) { _ in
                            RoundedRectangle(cornerRadius: 16).fill(RollappStyle.card).frame(height: 128)
                        }
                    }
                    .accessibilityHidden(true)
                    .overlay { ProgressView("Загружаем заметки…") }
                } else if problem == nil && items.isEmpty {
                    RollappEmptyState(symbol: group == nil ? "doc.text" : "folder",
                        title: group == nil ? "Заметок пока нет" : "В этой группе пока пусто",
                        message: group == nil ? "Создайте заметку, чтобы сохранить мысли и идеи." :
                            "Здесь появятся заметки, которые вы добавите в группу.")
                } else if problem == nil {
                    LazyVGrid(columns: columns, spacing: width <= 640 ? RollappStyle.gap : 24) {
                        ForEach(Array(items.enumerated()), id: \.element.id) { index, item in
                            card(item, index: index, siblings: items, group: group)
                                .id(item.id)
                        }
                    }
                    .scrollTargetLayout()
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, RollappStyle.inset(width))
            .frame(maxWidth: RollappStyle.pageWidth)
            .frame(maxWidth: .infinity)
            .padding(.horizontal, width > 820 ? 16 : 0)
            .padding(.top, width < 768 ? RollappStyle.gap : 24)
            .padding(.bottom, 24)
        }
        .scrollPosition(id: Binding(get: { scrollAnchors[scope] }, set: { scrollAnchors[scope] = $0 }))
        .id(scope)
        .refreshable { await loadLibrary() }
        .accessibilityLabel(group?.title ?? "Заметки")
    }

    private func groupHeader(_ group: NativePlanningNoteGroup) -> some View {
        HStack(spacing: RollappStyle.gap) {
            VStack(alignment: .leading, spacing: 4) {
                Text(group.title).font(RollappStyle.font(24, weight: 600)).lineLimit(1)
                    .accessibilityAddTraits(.isHeader)
                Text(group.countLabel).font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
            }
            Spacer()
            Menu { groupActions(group) } label: { RollappControl(symbol: "ellipsis") }
                .buttonStyle(.plain)
                .accessibilityLabel("Действия: \(group.title)")
                .disabled(blocked || drag.target != nil)
        }
    }

    private func card(_ item: NativePlanningNoteLibrary.Item, index: Int,
                      siblings: [NativePlanningNoteLibrary.Item], group: NativePlanningNoteGroup?) -> some View {
        ZStack(alignment: .top) {
            Button {
                scrollAnchors[libraryScope] = item.id
                if item.isGroup { navigate(to: .init(group: item.id)) }
                else { navigate(to: .init(group: group?.id, note: item.id)) }
            } label: {
                VStack(alignment: .leading, spacing: 4) {
                    Spacer(minLength: 48)
                    Text(item.title)
                        .font(RollappStyle.font(18, weight: 500))
                        .lineLimit(item.isGroup ? 1 : 2)
                    Text(caption(item))
                        .font(RollappStyle.font(13))
                        .foregroundStyle(RollappStyle.muted)
                }
                .frame(maxWidth: .infinity, minHeight: 98, alignment: .leading)
                .padding(16)
                .frame(minHeight: 128)
                .background(item.isGroup ? RollappStyle.secondary : RollappStyle.card, in: RoundedRectangle(cornerRadius: 16))
                .overlay(RoundedRectangle(cornerRadius: 16).strokeBorder(RollappStyle.border))
                .contentShape(RoundedRectangle(cornerRadius: 16))
            }
            .buttonStyle(.plain)
            .accessibilityLabel(item.title)
            .accessibilityValue(caption(item))
            HStack {
                dragHandle(item)
                Spacer(minLength: 0)
                Menu {
                    if case let .group(value) = item { groupActions(value) }
                    if !item.isGroup, let group {
                        Button("Убрать из группы", systemImage: "folder.badge.minus") {
                            run(.removeNote(item.id, from: group.id))
                        }
                    } else if !item.isGroup {
                        Button("Создать группу", systemImage: "folder.badge.plus") { run(.createGroup([item.id])) }
                        ForEach(library?.layout.groups ?? []) { target in
                            Button("Добавить в «\(target.title)»", systemImage: "folder") {
                                run(.addNote(item.id, to: target.id))
                            }
                        }
                    }
                    if index > 0 {
                        Button("Переместить раньше", systemImage: "arrow.up") {
                            run(.move(item.id, beside: siblings[index - 1].id, after: false, group: group?.id))
                        }
                    }
                    if index + 1 < siblings.count {
                        Button("Переместить позже", systemImage: "arrow.down") {
                            run(.move(item.id, beside: siblings[index + 1].id, after: true, group: group?.id))
                        }
                    }
                } label: { RollappControl(symbol: "ellipsis") }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Действия: \(item.title)")
                    .disabled(blocked || drag.target != nil)
            }
            .padding(RollappStyle.gap)
        }
        .modifier(NativeNoteDropTarget(session: drag, item: item, groupID: group?.id,
            navigation: navigation, enabled: !blocked && rename == nil && disband == nil, apply: run))
    }

    private func dragHandle(_ item: NativePlanningNoteLibrary.Item) -> some View {
        let symbol = item.isGroup ? "folder" : "doc.text"
        return RollappControl(symbol: symbol)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("Перетащить \(item.title)")
            .whenNoteDragEnabled(!blocked && rename == nil && disband == nil) {
                drag.begin(item, navigation: navigation)
            }
    }

    private func caption(_ item: NativePlanningNoteLibrary.Item) -> String {
        switch item {
        case let .group(group): return group.countLabel
        case let .note(note):
            guard let date = note.date else { return "Заметка" }
            return "Изменено " + date.formatted(.dateTime.day().month(.abbreviated).year().locale(Locale(identifier: "ru_RU")))
        }
    }

    @ViewBuilder private func groupActions(_ group: NativePlanningNoteGroup) -> some View {
        Button("Переименовать", systemImage: "pencil") { rename = group; drag.cancel() }
        Button("Расформировать", systemImage: "folder.badge.minus", role: .destructive) { disband = group; drag.cancel() }
    }

    private func loadLibrary() async {
        let request = UUID()
        self.request = request
        let navigation = navigation
        loading = true
        problem = nil
        defer { if self.request == request { loading = false } }
        do {
            let data = try await store.nativeData(path: NativePlanningNote.endpoint, expectedAccountID: accountID)
            let result = try JSONDecoder().decode(NativePlanningNoteLibrary.self, from: data)
            try Task.checkCancellation()
            guard self.request == request, navigation == self.navigation else { return }
            install(result)
        } catch is CancellationError { return }
        catch {
            guard self.request == request, navigation == self.navigation else { return }
            problem = error.localizedDescription
        }
    }

    private func install(_ result: NativePlanningNoteLibrary) {
        guard result.layout.revision >= (library?.layout.revision ?? 0) else { return }
        library = result
        drag.cancel()
        if route.note == nil, let id = route.group, result.group(id: id) == nil {
            navigate(to: .init())
        }
    }

    private func createNote() async {
        guard !blocked else { return }
        let navigation = navigation
        creating = true
        defer { creating = false }
        do {
            try await insertNote(title: NativePlanningNote.untitled, content: "", navigation: navigation)
        } catch {
            guard !Task.isCancelled, navigation == self.navigation, !(error is CancellationError) else { return }
            layoutProblem = error.localizedDescription
        }
    }

    private func insertNote(title: String, content: String, navigation: UUID) async throws {
        let data = try await store.nativeJSON(path: NativePlanningNote.endpoint, method: "POST",
            object: ["title": title, "content": content], expectedAccountID: accountID)
        let response = try JSONDecoder().decode(NativePlanningNoteDetail.Response.self, from: data)
        _ = try NativePlanningNote.path(response.note.id)
        guard !Task.isCancelled, navigation == self.navigation else { return }
        navigate(to: .init(note: response.note.id))
    }

    private func run(_ edit: NativePlanningNoteLibrary.Edit) {
        let navigation = navigation
        Task {
            do { try await save(edit) }
            catch {
                if self.navigation == navigation, !(error is CancellationError) { layoutProblem = error.localizedDescription }
            }
        }
    }

    private func save(_ edit: NativePlanningNoteLibrary.Edit) async throws {
        guard !blocked, let library, let next = library.applying(edit) else { return }
        let navigation = navigation
        savingLayout = true
        layoutProblem = nil
        defer { savingLayout = false }
        do {
            let data = try await store.nativeJSON(path: NativePlanningNote.endpoint + "/layout", method: "PATCH",
                object: next.requestObject(), expectedAccountID: accountID)
            let response = try JSONDecoder().decode(NativePlanningNoteLayout.Response.self, from: data)
            guard !Task.isCancelled, response.layout.revision > next.revision else { throw RollappAPIError.invalidResponse }
            install(.init(notes: self.library?.notes ?? library.notes, layout: response.layout))
        } catch let RollappAPIError.response(code, _) where code == 409 {
            if navigation == self.navigation { await loadLibrary() }
            throw RollappAPIError.response(409, "Список заметок изменился. Проверьте текущий порядок и повторите действие.")
        }
    }
}

private extension NativePlanningNoteLayout {
    func requestObject() -> [String: Any] {
        ["revision": revision, "order": order, "groups": groups.map {
            ["id": $0.id, "title": $0.title, "noteIds": $0.noteIds]
        }]
    }
}

private struct NativeNoteGroupRename: View {
    let group: NativePlanningNoteGroup
    let save: (String) async throws -> Void
    @State private var title: String

    init(group: NativePlanningNoteGroup, save: @escaping (String) async throws -> Void) {
        self.group = group
        self.save = save
        _title = State(initialValue: group.title)
    }

    var body: some View {
        RollappForm(title: "Переименовать группу", valid: !title.trimmed.isEmpty && title.utf16.count <= 60) {
            TextField("Название группы", text: $title)
        } save: { try await save(title) }
    }
}

private struct NativeAssistantNoteForm: View {
    let save: (String, String) async throws -> Void
    @State private var title: String
    @State private var content: String

    init(draft: NativeAssistantNoteDraft, save: @escaping (String, String) async throws -> Void) {
        self.save = save
        _title = State(initialValue: draft.title)
        _content = State(initialValue: draft.content)
    }

    var body: some View {
        RollappForm(title: "Новая заметка", saveLabel: "Сохранить",
                    valid: !title.trimmed.isEmpty && title.utf16.count <= 200 &&
                        !content.trimmed.isEmpty && content.utf16.count <= 5_000) {
            Section("Заметка") {
                TextField("Название", text: $title, axis: .vertical).lineLimit(1...3)
                TextEditor(text: $content).frame(minHeight: 160)
                    .accessibilityLabel("Текст заметки")
            }
        } save: {
            try await save(title.trimmed, content.trimmed)
        }
    }
}
