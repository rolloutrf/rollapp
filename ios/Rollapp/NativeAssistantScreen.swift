import SwiftUI

struct NativeNoteAssistantEntry {
    let account: RollappAccount
    let workspace: NativeAssistantWorkspace
    let navigate: (NativeAssistantDestination) -> Void
}

private struct NativeAssistantHostKey: EnvironmentKey {
    static let defaultValue: NativeNoteAssistantEntry? = nil
}

extension EnvironmentValues {
    var nativeAssistantHost: NativeNoteAssistantEntry? {
        get { self[NativeAssistantHostKey.self] }
        set { self[NativeAssistantHostKey.self] = newValue }
    }
}

struct NativeAssistantButton: View {
    let account: RollappAccount
    @ObservedObject var workspace: NativeAssistantWorkspace
    var noteID: String?
    var reopen: UUID?
    let beforeOpening: () -> Void
    let navigate: (NativeAssistantDestination) -> Void
    @State private var showing = false
    @State private var destination: NativeAssistantDestination?

    var body: some View {
        Button {
            beforeOpening()
            workspace.opened()
            showing = true
        } label: { RollappControl(symbol: "bot", glass: true) }
        .buttonStyle(.plain)
        .accessibilityLabel("Ассистент Rollapp")
        .onChange(of: reopen) { _, reopen in
            if reopen != nil {
                workspace.resumed()
                showing = true
            }
        }
        .fullScreenCover(isPresented: $showing, onDismiss: {
            workspace.closed()
            if let destination {
                self.destination = nil
                navigate(destination)
            }
        }) {
            NativeAssistantScreen(account: account, workspace: workspace, noteID: noteID) { target in
                destination = target
                showing = false
            }
        }
    }
}

struct NativeAssistantScreen: View {
    @Environment(\.dismiss) private var dismiss
    let account: RollappAccount
    @ObservedObject var workspace: NativeAssistantWorkspace
    var noteID: String?
    let navigate: (NativeAssistantDestination) -> Void
    @State private var noteReview: NativeNoteTasksScreen.Review?

    var body: some View {
        RollappMessagePanel { width in
            if let chat = workspace.selected {
                NativeAssistantConversation(account: account, chat: chat, workspace: workspace, panelWidth: width,
                                            noteID: noteID, close: { dismiss() }, navigate: navigate,
                                            reviewNote: { noteReview = $0 })
                    .id(chat.id)
            } else {
                directory
            }
        }
        .sheet(item: $noteReview) { review in
            NativeNoteTasksScreen(accountID: account.id, noteID: review.noteId, initialReview: review,
                                  snapshot: workspace.noteReviews[review.batchId]) { snapshot in
                workspace.saveNoteReview(snapshot, id: review.batchId)
            }
        }
    }

    private var directory: some View {
        VStack(spacing: 0) {
            HStack(spacing: RollappStyle.gap) {
                Text("Ассистент Rollapp").font(RollappStyle.font(24, weight: 600))
                    .accessibilityAddTraits(.isHeader)
                Spacer(minLength: 0)
                Button { dismiss() } label: { RollappControl(symbol: "xmark") }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Закрыть ассистента")
                    .keyboardShortcut(.cancelAction)
            }
            .padding(16)
            ScrollView {
                LazyVStack(spacing: RollappStyle.gap) {
                    row(title: "Новый чат", symbol: "plus") { workspace.create() }
                    ForEach(workspace.chats.filter(\.hasContent)) { chat in
                        row(title: chat.title, symbol: "bot", preview: chat.preview,
                            unread: chat.hasNewReply) { workspace.select(chat.id) }
                    }
                }
                .padding(.horizontal, 16)
                .padding(.bottom, 16)
            }
            .rollappTransparentScrollEdge()
            .accessibilityLabel("Чаты ассистента")
        }
    }

    private func row(title: String, symbol: String, preview: String? = nil,
                     unread: Bool = false, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 12) {
                RollappGlyph(symbol: symbol)
                    .frame(width: 40, height: 40)
                    .background(RollappStyle.secondary, in: Circle())
                VStack(alignment: .leading, spacing: 2) {
                    Text(title).lineLimit(1)
                    if let preview {
                        Text(preview).font(RollappStyle.font(13)).lineLimit(1)
                            .foregroundStyle(RollappStyle.muted)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                if unread {
                    Text("1").font(RollappStyle.font(13, weight: 600))
                        .foregroundStyle(RollappStyle.card)
                        .frame(width: 24, height: 24)
                        .background(RollappStyle.primary, in: Circle())
                        .accessibilityHidden(true)
                }
            }
            .padding(8)
            .frame(minHeight: RollappStyle.control)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }
}

private struct NativeAssistantConversation: View {
    @EnvironmentObject private var store: RollappStore
    @Environment(\.scenePhase) private var scenePhase
    let account: RollappAccount
    let chat: NativeAssistantWorkspace.Chat
    @ObservedObject var workspace: NativeAssistantWorkspace
    let panelWidth: CGFloat
    let noteID: String?
    let close: () -> Void
    let navigate: (NativeAssistantDestination) -> Void
    let reviewNote: (NativeNoteTasksScreen.Review) -> Void

    @StateObject private var voice = NativeAssistantDictation()
    @State private var confirmation: NativeAssistantDisclosure?
    @FocusState private var composerFocused: Bool
    @FocusState private var keyboardPanelFocused: Bool
    @State private var measuredEnd: CGFloat?

    private struct HistoryEnd: PreferenceKey {
        static let defaultValue: CGFloat? = nil
        static func reduce(value: inout CGFloat?, nextValue: () -> CGFloat?) { value = nextValue() ?? value }
    }

    private struct HistoryChange: Equatable {
        let count: Int
        let pending: Bool
        let problem: String?
    }

    private var changes: HistoryChange { .init(count: chat.messages.count, pending: chat.pending, problem: chat.error) }
    private var groups: [NativeAssistantPresets.Group] { NativeAssistantPresets.available(for: account, noteID: noteID) }
    private var canSend: Bool { !chat.pending && !voice.busy && !chat.draft.body.trimmed.isEmpty }

    var body: some View {
        VStack(spacing: 0) {
            header.padding(16)
            history
            composer.padding(16)
        }
        .focusable()
        .focusEffectDisabled()
        .focused($keyboardPanelFocused)
        .onKeyPress(.space) {
            guard keyboardPanelFocused, !chat.pending, voice.canToggle else { return .ignored }
            toggleVoice()
            return .handled
        }
        .onChange(of: scenePhase, initial: true) { _, scene in voice.setScene(scene) }
        .assistantConfirmation($confirmation) { request in
            guard canSend, workspace.selectedID == chat.id,
                  (request == .note) == (chat.submittedNoteID != nil) else { return }
            workspace.send(chat: chat.id, store: store, accountID: account.id)
        }
        .onDisappear { confirmation = nil; voice.cancel() }
    }

    private var header: some View {
        HStack(spacing: RollappStyle.gap) {
            Button { workspace.list() } label: { RollappControl(symbol: "arrow.left") }
                .buttonStyle(.plain)
                .accessibilityLabel("Все диалоги")
            Text(chat.title).font(RollappStyle.font(18, weight: 600)).lineLimit(1)
                .accessibilityAddTraits(.isHeader)
                .frame(maxWidth: .infinity, alignment: .leading)
            Menu {
                ForEach(groups, id: \.label) { group in
                    Section(group.label) {
                        ForEach(group.items) { preset in
                            Button(preset.label) { insert(preset) }.disabled(!canInsert(preset))
                        }
                    }
                }
            } label: { RollappControl(symbol: "list-checks") }
            .accessibilityLabel("Пресеты запросов")
            .disabled(!groups.contains { $0.items.contains(where: canInsert) })
            Button(action: close) { RollappControl(symbol: "xmark") }
                .buttonStyle(.plain)
                .accessibilityLabel("Закрыть ассистента")
                .keyboardShortcut(.cancelAction)
        }
    }

    private var history: some View {
        GeometryReader { viewport in
            ScrollViewReader { scroll in
                ScrollView {
                    LazyVStack(spacing: RollappStyle.gap) {
                        if chat.messages.isEmpty { welcome }
                        ForEach(chat.messages) { message in messageRow(message) }
                        if chat.pending {
                            Text("Ассистент готовит ответ…").foregroundStyle(RollappStyle.muted)
                                .frame(maxWidth: .infinity, alignment: .leading)
                        }
                        if let error = chat.error {
                            Text(error + " Черновик остался в поле ввода.")
                                .foregroundStyle(RollappStyle.muted)
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .accessibilityIdentifier("assistant-error")
                        }
                        GeometryReader { marker in
                            let position = marker.frame(in: .named("assistant-history")).maxY - viewport.size.height
                            Color.clear.preference(key: HistoryEnd.self, value: position)
                        }
                        .frame(height: 1)
                        .id("assistant-end")
                        .accessibilityHidden(true)
                    }
                    .padding(.horizontal, 16)
                }
                .coordinateSpace(name: "assistant-history")
                .rollappTransparentScrollEdge()
                .scrollDismissesKeyboard(.interactively)
                .accessibilityLabel("История сообщений")
                .onPreferenceChange(HistoryEnd.self) { measuredEnd = $0 }
                .onChange(of: changes, initial: true) { old, new in
                    if !chat.messages.isEmpty, old == new || old.count == 0 || (measuredEnd ?? .infinity) <= RollappStyle.control {
                        scroll.scrollTo("assistant-end", anchor: .bottom)
                    } else if new.pending && (measuredEnd ?? .infinity) <= RollappStyle.control {
                        scroll.scrollTo("assistant-end", anchor: .bottom)
                    }
                }
            }
        }
    }

    private var welcome: some View {
        VStack(alignment: .leading, spacing: 16) {
            Text("Помогу найти раздел, составить план или подготовить желание, задачу, событие или заметку.")
            if chat.draft.body.isEmpty {
                RollappFlowLayout {
                    ForEach(groups.flatMap(\.items)) { preset in
                        Button(preset.label) { insert(preset) }
                            .buttonStyle(RollappPageActionStyle())
                            .disabled(!canInsert(preset))
                    }
                }
                .accessibilityElement(children: .contain)
                .accessibilityLabel("Примеры запросов")
            }
            Text("Сообщения обрабатывает модель Rollapp в Yandex Cloud или ваша модель OpenRouter.")
                .font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func messageRow(_ message: NativeAssistantWorkspace.Message) -> some View {
        let own = message.role == .user
        let expanded = message.actions.contains { action in
            if case .sort = action.content { return true }
            return false
        }
        let width = max(0, (panelWidth - 32) * (expanded ? 1 : 0.88))
        return VStack(alignment: .leading, spacing: RollappStyle.gap) {
            Text(message.content).textSelection(.enabled)
            ForEach(message.actions) { action in
                actionRow(action)
            }
        }
        .foregroundStyle(own ? RollappStyle.card : RollappStyle.foreground)
        .padding(.horizontal, 16)
        .padding(.vertical, 12)
        .background(own ? RollappStyle.primary : RollappStyle.secondary,
                    in: UnevenRoundedRectangle(topLeadingRadius: 20, bottomLeadingRadius: own ? 20 : 4,
                                               bottomTrailingRadius: own ? 4 : 20, topTrailingRadius: 20))
        .frame(maxWidth: width, alignment: own ? .trailing : .leading)
        .frame(maxWidth: .infinity, alignment: own ? .trailing : .leading)
        .accessibilityElement(children: .contain)
        .accessibilityLabel(own ? "Ваше сообщение" : "Ответ ассистента")
    }

    @ViewBuilder private func actionRow(_ action: NativeAssistantAction) -> some View {
        switch action.content {
        case let .section(key):
            if let section = NativeAssistantSection(key, account: account) {
                Button("Открыть: " + section.title) { navigate(.section(section)) }
                    .buttonStyle(RollappPageActionStyle())
            }
        case let .task(draft, event):
            VStack(alignment: .leading, spacing: RollappStyle.gap) {
                Text(draft.title).font(RollappStyle.font(18, weight: 600))
                let date = PlanningDateKey.date(draft.day)?.formatted(.dateTime.day().month(.wide).year().locale(Locale(identifier: "ru_RU")))
                if let date {
                    Text(date + (draft.startTime.map { " · " + $0 + " · \(draft.durationMinutes ?? 0) мин" } ?? ""))
                        .foregroundStyle(RollappStyle.muted)
                }
                Button(event ? "Проверить событие" : "Проверить задачу") { navigate(.task(draft, event: event)) }
                    .buttonStyle(RollappPageActionStyle())
            }
        case let .note(draft):
            VStack(alignment: .leading, spacing: RollappStyle.gap) {
                Text(draft.title).font(RollappStyle.font(18, weight: 600))
                Button("Проверить заметку") { navigate(.note(draft)) }.buttonStyle(RollappPageActionStyle())
            }
        case let .wish(draft):
            VStack(alignment: .leading, spacing: RollappStyle.gap) {
                Text(draft.title.nonempty ?? "Желание по ссылке").font(RollappStyle.font(18, weight: 600))
                if let host = RollappURL.link(draft.url, allowHTTP: true)?.host { Text(host) }
                if let price = draft.price {
                    Text(price.formatted(.currency(code: draft.currency).locale(Locale(identifier: "ru_RU"))))
                } else if draft.searchResult == true { Text("Цена требует проверки в магазине") }
                if let list = draft.listName { Text("Список «\(list)»") }
                Button("Проверить желание") { navigate(.wish(draft)) }.buttonStyle(RollappPageActionStyle())
            }
        case let .sort(proposal):
            NativeAssistantSortCard(proposal: proposal, accountID: account.id, review: Binding(
                get: { workspace.sorts[action.id] ?? .init() },
                set: { workspace.setSort($0, id: action.id) }
            ))
        case let .noteTasks(review):
            VStack(alignment: .leading, spacing: RollappStyle.gap) {
                Button { navigate(.noteSource(review.noteId)) } label: {
                    Text(review.title).underline().multilineTextAlignment(.leading)
                }
                .buttonStyle(.plain)
                let saved = workspace.noteReviews[review.batchId]?.saved
                Button(saved.map { "Сохранено задач: \($0)" } ?? "Проверить задачи (\(review.tasks.count))") {
                    reviewNote(review)
                }
                .buttonStyle(RollappPageActionStyle())
            }
        case nil: EmptyView()
        }
    }

    private var composer: some View {
        VStack(alignment: .leading, spacing: RollappStyle.gap) {
            VStack(alignment: .leading, spacing: RollappStyle.gap) {
                TextField(chat.messages.isEmpty ? NativeAssistantPresets.bundled?.productExample ?? "Сообщение…" : "Сообщение…",
                          text: Binding(get: { chat.draft.body }, set: { workspace.setDraft($0, chat: chat.id) }),
                          axis: .vertical)
                .lineLimit(1...(composerFocused ? 2 : 5))
                .frame(minHeight: RollappStyle.control)
                .focused($composerFocused)
                .accessibilityLabel("Сообщение")
                .accessibilityIdentifier("assistant-draft")
                .disabled(chat.pending || voice.busy)
                .onKeyPress(keys: [.return], phases: .down) { press in
                    guard press.modifiers.contains(.control) else { return .ignored }
                    send()
                    return .handled
                }
                HStack(spacing: RollappStyle.gap) {
                    Button(action: toggleVoice) {
                        RollappControl(symbol: voice.recording ? "stop.fill" : "mic", prominent: voice.recording)
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Диктовка")
                    .accessibilityAddTraits(voice.recording ? .isSelected : [])
                    .disabled(chat.pending || !voice.canToggle)
                    Spacer(minLength: 0)
                    Button(action: send) { RollappControl(symbol: "arrow.up", prominent: true) }
                        .buttonStyle(.plain)
                        .accessibilityLabel(chat.pending ? "Отправляем сообщение" : "Отправить сообщение")
                        .keyboardShortcut(.return, modifiers: .command)
                        .disabled(!canSend)
                }
            }
            .padding(8)
            .background(RollappStyle.card, in: RoundedRectangle(cornerRadius: 20))
            .overlay(RoundedRectangle(cornerRadius: 20).strokeBorder(RollappStyle.border).allowsHitTesting(false))
            if let status = voice.status {
                Text(status).font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
            }
        }
    }

    private func canInsert(_ preset: NativeAssistantPresets.Preset) -> Bool {
        !chat.pending && !voice.busy && (preset.id != "note-tasks" || (noteID != nil && chat.draft.body.trimmed.isEmpty)) &&
            appended(preset.prompt).utf16.count <= NativeMessengerDraft.maximumLength
    }

    private func insert(_ preset: NativeAssistantPresets.Preset) {
        guard canInsert(preset) else { return }
        workspace.setDraft(appended(preset.prompt), chat: chat.id, noteID: preset.id == "note-tasks" ? noteID : nil)
        composerFocused = true
    }

    private func appended(_ prompt: String) -> String {
        chat.draft.body.trimmed.isEmpty ? prompt : chat.draft.body + "\n\n" + prompt
    }

    private func toggleVoice() {
        if !voice.recording { composerFocused = false }
        voice.toggle { text in
            guard let current = workspace.chats.first(where: { $0.id == chat.id }) else { return }
            let draft = current.draft.body.trimmed.isEmpty ? text : current.draft.body + "\n\n" + text
            workspace.setDraft(draft, chat: chat.id)
        }
    }

    private func send() {
        guard canSend else { return }
        confirmation = chat.submittedNoteID == nil ? .conversation : .note
    }
}

private struct NativeAssistantSortCard: View {
    @EnvironmentObject private var store: RollappStore
    let proposal: NativeAssistantWishSort
    let accountID: String
    @Binding var review: NativeAssistantWishSort.Review

    private var moves: [[String: String]] {
        proposal.items.compactMap { item in
            guard let row = review.rows?[item.id], row.checked, let target = row.listID else { return nil }
            return ["wishId": item.id, "listId": target]
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: RollappStyle.gap) {
            HStack(alignment: .top, spacing: RollappStyle.gap) {
                RollappGlyph(symbol: "list-checks").foregroundStyle(RollappStyle.muted)
                VStack(alignment: .leading, spacing: 4) {
                    Text("Разбор желаний").font(RollappStyle.font(18, weight: 600))
                    Text(wishCountLabel(proposal.items.count) + (proposal.hasMore ? " в этой партии" : ""))
                        .font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
                }
            }
            if let moved = review.moved {
                Text("Перенесено " + wishCountLabel(moved) + ".")
            } else if review.rows == nil {
                Button("Проверить распределение") { review.stage(proposal.items) }
                    .buttonStyle(RollappPageActionStyle())
            } else {
                ForEach(proposal.items) { item in
                    VStack(alignment: .leading, spacing: RollappStyle.gap) {
                        Toggle(item.title, isOn: choice(item.id, \.checked, fallback: false))
                            .disabled(review.rows?[item.id]?.listID == nil)
                        Picker("Список для «\(item.title)»", selection: listChoice(item.id)) {
                            Text("Выбрать список").tag(String?.none).disabled(true)
                            ForEach(proposal.lists) { list in Text(list.label).tag(Optional(list.id)) }
                        }
                        .pickerStyle(.menu)
                        .accessibilityIdentifier("assistant-sort-list-" + item.id)
                        .frame(minHeight: RollappStyle.control)
                    }
                }
                .disabled(review.saving)
                Button(review.saving ? "Переносим…" : "Перенести выбранные (\(moves.count))") {
                    let selected = moves
                    guard !review.saving, !selected.isEmpty else { return }
                    review.saving = true
                    review.error = nil
                    Task { await apply(selected) }
                }
                .buttonStyle(RollappPageActionStyle(filled: true))
                .disabled(review.saving || moves.isEmpty)
            }
            if let error = review.error { Text(error).foregroundStyle(RollappStyle.muted) }
        }
    }

    private func listChoice(_ id: String) -> Binding<String?> {
        Binding(get: { review.rows?[id]?.listID }, set: { selected in
            guard let selected, var row = review.rows?[id] else { return }
            if row.listID == nil { row.checked = true }
            row.listID = selected
            review.rows?[id] = row
            review.error = nil
        })
    }

    private func choice<Value>(_ id: String, _ key: WritableKeyPath<NativeAssistantWishSort.Review.Choice, Value>,
                              fallback: Value) -> Binding<Value> {
        Binding(get: { review.rows?[id]?[keyPath: key] ?? fallback }, set: { value in
            review.rows?[id]?[keyPath: key] = value
            review.error = nil
        })
    }

    private func apply(_ moves: [[String: String]]) async {
        defer { review.saving = false }
        do {
            let response = try await store.nativeJSON(path: "/api/messenger/assistant/wishlist-sort", method: "POST",
                                                      object: ["moves": moves], expectedAccountID: accountID)
            struct Applied: Decodable { let moved: Int }
            let result = try JSONDecoder().decode(Applied.self, from: response)
            guard result.moved == moves.count else { throw RollappAPIError.invalidResponse }
            review.moved = result.moved
            await store.refresh()
        } catch {
            review.error = error.localizedDescription
        }
    }
}
