import SwiftUI
import UniformTypeIdentifiers

private struct NativeDiskNote: Decodable, Identifiable {
    static let path = "/api/private-notes"
    static let maximumBytes = 180_000
    let markdown: String
    let revision: String

    var id: String { revision }

    static func decode(_ data: Data) throws -> Self {
        let note = try JSONDecoder().decode(Self.self, from: data)
        guard note.markdown.utf8.count <= maximumBytes,
              note.revision.range(of: #"^(empty|[0-9]{17}-[0-9a-f-]{36}):[0-9a-f]{64}$"#,
                                  options: .regularExpression) != nil else { throw RollappAPIError.invalidResponse }
        return note
    }

    static func read(store: RollappStore, accountID: String) async throws -> Self {
        var components = URLComponents()
        components.path = path
        components.queryItems = [URLQueryItem(name: "ownerId", value: accountID)]
        guard let address = components.string else { throw RollappAPIError.invalidResponse }
        let data = try await store.nativeData(path: address, expectedAccountID: accountID, keepRejectionCode: true)
        return try decode(data)
    }
}

struct NativeDiskNoteScreen: View {
    @EnvironmentObject private var store: RollappStore
    let accountID: String

    @State private var loaded: Load = .loading
    @State private var attempt = 0
    @State private var exportDraft: DiskMarkdownFile?
    @State private var exporting = false
    @State private var exportError: String?

    private enum Load {
        case loading, unavailable(String), ready(NativeDiskNote, NativeDocumentDraft)
    }

    private var source: NativeDocumentDraft.Source {
        .init(accountID: accountID, path: NativeDiskNote.path)
    }

    var body: some View {
        GeometryReader { geometry in
            NativeProfileSectionSurface(title: "Личные заметки", identifier: "native-disk-notes",
                                        busy: false, showsFooter: false) {
                switch loaded {
                case .loading:
                    ProgressView("Загружаем заметки…")
                case let .unavailable(message):
                    Text(message)
                    Button("Повторить загрузку") { attempt += 1 }.buttonStyle(RollappPageActionStyle())
                    if let draft = NativeDocumentDraft.recoveredMarkdown(for: source) {
                        Button("Скачать черновик") { export(draft) }.buttonStyle(RollappPageActionStyle())
                    }
                case let .ready(note, draft):
                    NativeDiskNoteEditor(draft: draft, note: note, source: source, export: export)
                }
            } footer: {
                EmptyView()
            }
            .environment(\.rollappTemporalFieldLayout,
                         .init(compact: geometry.size.width < 768, viewport: geometry.frame(in: .global)))
        }
        .font(RollappStyle.font(18))
        .task(id: attempt) { await load() }
        .fileExporter(isPresented: $exporting, document: exportDraft, contentType: DiskMarkdownFile.type,
                      defaultFilename: "Личные заметки — черновик") { result in
            if case let .failure(error) = result { exportError = error.localizedDescription }
            exportDraft = nil
        }
        .rollappError($exportError)
    }

    private func load() async {
        loaded = .loading
        do {
            let response = try await store.nativeData(path: "/api/private-notes/connection", expectedAccountID: accountID)
            let connection = try JSONDecoder().decode(NativeDiskConnection.self, from: response)
            guard connection.enabled else {
                loaded = .unavailable("Подключение Яндекс Диска пока недоступно.")
                return
            }
            guard connection.connected else {
                loaded = .unavailable("Для личных заметок требуется доступ к папке Rollapp на Яндекс Диске.")
                return
            }
            let note = try await NativeDiskNote.read(store: store, accountID: accountID)
            try Task.checkCancellation()
            let draft = store.documentDraft(.markdown(note.markdown), source: source)
            loaded = .ready(note, draft)
        } catch is CancellationError { return }
        catch { loaded = .unavailable(error.localizedDescription) }
    }

    private func export(_ markdown: String) {
        exportDraft = .init(markdown: markdown)
        exporting = true
    }
}

private struct NativeDiskNoteEditor: View {
    @EnvironmentObject private var store: RollappStore
    @Environment(\.scenePhase) private var scenePhase
    @ObservedObject var draft: NativeDocumentDraft
    let source: NativeDocumentDraft.Source
    let export: (String) -> Void

    @State private var revision: String
    @State private var conflict: Bool
    @State private var reviewing = false
    @State private var reviewError: String?
    @State private var comparison: NativeDiskNote?
    @State private var link: NativeDocumentDestination?

    init(draft: NativeDocumentDraft, note: NativeDiskNote, source: NativeDocumentDraft.Source, export: @escaping (String) -> Void) {
        self.draft = draft
        self.source = source
        self.export = export
        _revision = State(initialValue: note.revision)
        _conflict = State(initialValue: draft.hasRecoveredConflict)
    }

    var body: some View {
        if case let .markdown(markdown) = draft.content {
            VStack(alignment: .leading, spacing: 16) {
                Text("Заметки и история изменений хранятся в вашей папке на Яндекс Диске.")
                NativeProseEditor(source: markdown, label: "Личные заметки", placeholder: "О чём хотите написать?",
                                  destination: linkAction, imageEditingEnabled: false,
                                  changed: { draft.changeMarkdown($0, save: save) },
                                  ended: { flush() }, saveWithKeyboard: { flush(force: true) })
                if conflict {
                    Text("На Диске уже есть другая версия. Ваш черновик остался в редакторе.")
                        .accessibilityIdentifier("native-disk-note-conflict")
                    if let reviewError { Text(reviewError).foregroundStyle(.red) }
                    Button("Версия с Диска") { Task { await compare() } }
                        .buttonStyle(RollappPageActionStyle()).disabled(reviewing)
                } else {
                    NativeDocumentSaveFeedback(status: draft.status) { flush(force: true) }
                }
                if conflict || isSaveFailed {
                    Button("Скачать черновик") { export(markdown) }.buttonStyle(RollappPageActionStyle())
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .onDisappear { flush() }
            .onChange(of: scenePhase) { _, phase in if phase == .background { flush() } }
            .modifier(NativeDocumentDestinationPresenter(destination: $link))
            .sheet(item: $comparison) { snapshot in
                NativeDiskNoteComparison(snapshot: snapshot) {
                    let local = draft.content
                    revision = snapshot.revision
                    conflict = false
                    comparison = nil
                    draft.load(.markdown(snapshot.markdown), source: source)
                    if case let .markdown(text) = local, draft.content != local {
                        draft.changeMarkdown(text, save: save)
                    }
                    flush(force: true)
                }
            }
        }
    }

    private var isSaveFailed: Bool {
        if case .failed = draft.status { return true }
        return false
    }

    private func linkAction(_ address: String) -> (() -> Void)? {
        guard let destination = NativeDocumentDestination(address), destination != .platform(.privateNotes) else { return nil }
        return { flush(); link = destination }
    }

    private func flush(force: Bool = false) {
        guard !conflict else { return }
        draft.flush(force: force, save: save)
    }

    private func save(_ content: NativeDocumentContent, source: NativeDocumentDraft.Source) async throws {
        guard !conflict else {
            throw RollappAPIError.response(409, "Сначала проверьте версию с Диска.")
        }
        guard case let .markdown(text) = content, text.utf8.count <= NativeDiskNote.maximumBytes else {
            throw RollappAPIError.response(400, "Заметки занимают больше 180 КБ. Сократите текст и повторите сохранение.")
        }
        do {
            let data = try await store.nativeJSON(path: NativeDiskNote.path, method: "PATCH",
                object: ["ownerId": source.accountID, "markdown": text, "revision": revision],
                expectedAccountID: source.accountID, keepRejectionCode: true)
            let saved = try NativeDiskNote.decode(data)
            guard saved.markdown.utf8.elementsEqual(text.utf8) else { throw RollappAPIError.invalidResponse }
            revision = saved.revision
        } catch let error as RollappAPIRejection where error.code == "DISK_NOTE_CONFLICT" {
            conflict = true
            throw error
        }
    }

    private func compare() async {
        guard conflict, !reviewing else { return }
        reviewing = true
        reviewError = nil
        defer { reviewing = false }
        do { comparison = try await NativeDiskNote.read(store: store, accountID: source.accountID) }
        catch is CancellationError { return }
        catch { reviewError = error.localizedDescription }
    }
}

private struct NativeDiskNoteComparison: View {
    @Environment(\.dismiss) private var dismiss
    let snapshot: NativeDiskNote
    let saveDraft: () -> Void

    var body: some View {
        NativeProfileSectionSurface(title: "Версия с Диска", identifier: "native-disk-note-comparison",
                                    busy: false, showsFooter: true) {
            if snapshot.markdown.isEmpty { Text("На Диске пустая заметка.") }
            else {
                NativeProseEditor(source: snapshot.markdown, label: "Текст версии с Диска", editable: false,
                                  imageEditingEnabled: false)
            }
            Text("Если сохранить черновик, он заменит показанную версию на Диске.")
        } footer: {
            Button("Сохранить черновик") { dismiss(); saveDraft() }
                .buttonStyle(RollappPageActionStyle(filled: true, stretches: true))
        }
        .font(RollappStyle.font(18))
    }
}

private struct DiskMarkdownFile: FileDocument {
    static let type = UTType(filenameExtension: "md") ?? .plainText
    static let readableContentTypes = [type]
    let markdown: String

    init(markdown: String) { self.markdown = markdown }

    init(configuration: ReadConfiguration) throws {
        guard let data = configuration.file.regularFileContents, let text = String(data: data, encoding: .utf8) else {
            throw CocoaError(.fileReadCorruptFile)
        }
        markdown = text
    }

    func fileWrapper(configuration: WriteConfiguration) throws -> FileWrapper {
        FileWrapper(regularFileWithContents: Data(markdown.utf8))
    }
}
