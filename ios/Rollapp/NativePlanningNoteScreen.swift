import SwiftUI
import UIKit

struct NativePlanningNoteScreen: View {
    @EnvironmentObject private var store: RollappStore
    let accountID: String
    let noteID: String
    let width: CGFloat
    var assistant: NativeNoteAssistantEntry?
    let removed: () -> Void

    @State private var loaded: Result<Ready, Error>?
    @State private var revision = 0

    private struct Ready {
        let source: NativeDocumentDraft.Source
        let draft: NativeDocumentDraft
    }

    var body: some View {
        ScrollView {
            Group {
                switch loaded {
                case let .success(ready):
                    NativePlanningNoteDocument(id: noteID, source: ready.source, draft: ready.draft,
                                               assistant: assistant, removed: removed)
                case let .failure(error):
                    SocialLoadError(title: "Заметка недоступна", error: error) { revision += 1 }
                case nil:
                    ProgressView("Загружаем заметку…")
                }
            }
            .frame(maxWidth: 896, alignment: .leading)
            .padding(.horizontal, RollappStyle.chromeInset(width))
            .frame(maxWidth: .infinity)
            .padding(.top, width < 768 ? RollappStyle.gap : 24)
            .padding(.bottom, 24)
        }
        .scrollDismissesKeyboard(.interactively)
        .task(id: revision) { await load() }
    }

    private func load() async {
        loaded = nil
        do {
            let path = try NativePlanningNote.path(noteID)
            let data = try await store.nativeData(path: path, expectedAccountID: accountID)
            let note = try JSONDecoder().decode(NativePlanningNoteDetail.Response.self, from: data).note
            try Task.checkCancellation()
            guard note.id == noteID else { throw RollappAPIError.invalidResponse }
            let source = NativeDocumentDraft.Source(accountID: accountID, path: path)
            let draft = store.documentDraft(.note(title: note.title, markdown: note.content), source: source)
            loaded = .success(.init(source: source, draft: draft))
        } catch is CancellationError { return }
        catch {
            if !Task.isCancelled { loaded = .failure(error) }
        }
    }
}

private struct NativePlanningNoteDocument: View {
    @EnvironmentObject private var store: RollappStore
    @Environment(\.scenePhase) private var scenePhase
    @ObservedObject var draft: NativeDocumentDraft
    let id: String
    let source: NativeDocumentDraft.Source
    let removed: () -> Void
    let assistant: NativeNoteAssistantEntry?

    @FocusState private var titleFocused: Bool
    @State private var prose: NativeProseTextView?
    @State private var confirmDelete = false
    @State private var busy = false
    @State private var visible = false
    @State private var showingNoteTasks = false
    @State private var confirmation: NativeAssistantDisclosure?
    @State private var showingAssistant = false
    @State private var assistantDestination: NativeAssistantDestination?
    @State private var link: NativeDocumentDestination?
    @State private var error: String?

    init(id: String, source: NativeDocumentDraft.Source, draft: NativeDocumentDraft,
         assistant: NativeNoteAssistantEntry?, removed: @escaping () -> Void) {
        self.id = id
        self.source = source
        self.draft = draft
        self.assistant = assistant
        self.removed = removed
    }

    var body: some View {
        if case let .note(title, markdown) = draft.content {
            VStack(alignment: .leading, spacing: 24) {
                HStack(spacing: RollappStyle.gap) {
                    TextField(NativePlanningNote.untitled, text: Binding(get: { title }, set: changeTitle))
                        .font(RollappStyle.font(36, weight: 600))
                        .frame(maxWidth: .infinity, minHeight: RollappStyle.control)
                        .focused($titleFocused)
                        .accessibilityLabel("Название заметки").accessibilityAddTraits(.isHeader)
                        .submitLabel(.done)
                        .onSubmit { titleFocused = false; flush() }
                        .onKeyPress("s", phases: .down) { press in
                            guard press.modifiers == .command else { return .ignored }
                            flush(force: true)
                            return .handled
                        }
                        .disabled(busy)
                    Button { confirmation = .note } label: { RollappControl(symbol: "checklist") }
                        .accessibilityLabel("Сделать задачи из заметки")
                        .disabled(busy || markdown.trimmed.isEmpty)
                    Button(role: .destructive) {
                        confirmDelete = true
                    } label: {
                        RollappControl(symbol: "trash", destructive: true)
                    }
                    .accessibilityLabel("Удалить заметку")
                    .disabled(busy)
                }
                .buttonStyle(.plain)
                NativeProseEditor(source: markdown, label: "Текст заметки",
                    placeholder: "Напишите что-нибудь или введите / для выбора блока…",
                    editable: !busy, focusChanged: { prose = $0 }, destination: linkDestination,
                    uploadImage: { [store] file in try await store.uploadDocumentImage(file, source: source) },
                    changed: { draft.changeNote(markdown: $0, save: save) },
                    ended: { flush() }, saveWithKeyboard: { flush(force: true) })
                NativeDocumentSaveFeedback(status: draft.status) { flush(force: true) }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .onAppear { visible = true }
            .onDisappear { visible = false; prose = nil; flush() }
            .onChange(of: titleFocused) { _, focused in if !focused { flush() } }
            .onChange(of: scenePhase) { _, phase in if phase != .active { flush() } }
            .modifier(NativeDocumentDestinationPresenter(destination: $link))
            .assistantConfirmation($confirmation) { _ in
                Task { await prepareTasks() }
            }
            .sheet(isPresented: $showingNoteTasks) {
                NativeNoteTasksScreen(accountID: source.accountID, noteID: id)
            }
            .fullScreenCover(isPresented: $showingAssistant, onDismiss: {
                assistant?.workspace.closed()
                if let destination = assistantDestination {
                    assistantDestination = nil
                    assistant?.navigate(destination)
                }
            }) {
                if let assistant {
                    NativeAssistantScreen(account: assistant.account, workspace: assistant.workspace, noteID: id) { target in
                        assistantDestination = target
                        showingAssistant = false
                    }
                }
            }
            .alert("Удалить заметку?", isPresented: $confirmDelete) {
                Button("Отмена", role: .cancel) {}
                Button("Удалить", role: .destructive) { Task { await delete() } }
            } message: {
                Text("«\(title.nonempty ?? NativePlanningNote.untitled)» будет удалена. Это действие нельзя отменить.")
            }
            .rollappError($error)
        }
    }

    private var save: NativeDocumentDraft.Save {
        { [store] content, source in try await store.saveDocument(content, source: source) }
    }

    private func flush(force: Bool = false) {
        draft.flush(force: force, save: save)
    }

    private func changeTitle(_ value: String) {
        var remaining = 200
        let limited = value.prefix { character in
            remaining -= character.utf16.count
            return remaining >= 0
        }
        draft.changeNote(title: String(limited), save: save)
    }

    private func linkDestination(_ address: String) -> (() -> Void)? {
        guard let destination = NativeDocumentDestination(address) else { return nil }
        return { link = destination }
    }

    private func finishInput() -> Bool {
        guard prose?.markedTextRange == nil else {
            error = "Завершите ввод текста и повторите действие."
            return false
        }
        titleFocused = false
        prose?.resignFirstResponder()
        return true
    }

    private func prepareTasks() async {
        guard !busy, finishInput() else { return }
        busy = true
        defer { busy = false }
        guard await draft.flushAndWait(save: save) else {
            if visible { error = "Сначала сохраните изменения заметки." }
            return
        }
        guard visible else { return }
        if let assistant {
            assistant.workspace.opened()
            assistant.workspace.create(noteID: id, prompt: NativeAssistantPresets.notePrompt)
            if let chat = assistant.workspace.selected {
                assistant.workspace.send(chat: chat.id, store: store, accountID: source.accountID)
                showingAssistant = true
            }
        } else {
            showingNoteTasks = true
        }
    }

    private func delete() async {
        guard !busy, finishInput() else { return }
        busy = true
        defer { busy = false }
        guard await draft.flushAndWait(save: save) else {
            if visible { error = "Сначала сохраните изменения заметки." }
            return
        }
        do {
            let data = try await store.nativeJSON(path: source.path, method: "DELETE", object: nil,
                expectedAccountID: source.accountID)
            struct Deleted: Decodable { let ok: Bool }
            guard try JSONDecoder().decode(Deleted.self, from: data).ok else { throw RollappAPIError.invalidResponse }
            store.discardDocumentDraft(source: source)
            if visible { removed() }
        } catch {
            if visible, !(error is CancellationError) { self.error = error.localizedDescription }
        }
    }
}
