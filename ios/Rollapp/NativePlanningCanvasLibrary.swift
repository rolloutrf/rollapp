import SwiftUI

struct NativePlanningCanvasLibrary: View {
    @EnvironmentObject private var store: RollappStore
    @Environment(\.dismiss) private var dismiss
    let accountID: String
    let planner: RollappPlanningNavigation

    @State private var selection: Selection?
    @State private var canvases: [NativeCanvasSummary]?
    @State private var loading = true
    @State private var loadID: UUID?
    @State private var writing = false
    @State private var loadError: String?
    @State private var actionError: String?
    @State private var scrollAnchor: String?
    @State private var renaming: NativeCanvasSummary?
    @State private var deleting: NativeCanvasSummary?

    private enum Selection: Hashable {
        case document(String), legacy

        var id: String? {
            if case let .document(id) = self { return id }
            return nil
        }
    }

    private struct ListResponse: Decodable {
        let canvases: [NativeCanvasSummary]?
        let canvas: NativeCanvasSnapshot?
    }
    private struct DocumentResponse: Decodable { let canvas: NativeCanvasSummary }
    private let symbol = "point.3.connected.trianglepath.dotted"

    init(accountID: String, initialID: String?, planner: RollappPlanningNavigation) {
        self.accountID = accountID
        self.planner = planner
        _selection = State(initialValue: initialID.map(Selection.document))
    }

    var body: some View {
        Group {
            if let selection {
                NativePlanningCanvasScreen(accountID: accountID, canvasID: selection.id, planner: planner) {
                    if selection == .legacy { dismiss() }
                    else { self.selection = nil }
                }
                .id(selection)
            } else {
                GeometryReader { geometry in
                    if case let .signedIn(account) = store.session, account.id == accountID {
                        library(account: account, width: geometry.size.width)
                    }
                }
                .task { await load() }
            }
        }
        .sheet(item: $renaming) { canvas in
            NativeCanvasRenameForm(canvas: canvas) { title in
                try await rename(canvas, title: title)
            }
        }
        .alert("Удалить холст?", isPresented: Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } })) {
            if let deleting {
                Button("Удалить", role: .destructive) { Task { await remove(deleting) } }
            }
            Button("Отмена", role: .cancel) {}
        } message: {
            if let deleting {
                Text("«\(deleting.title)» будет удалён вместе со всеми элементами и связями. Это действие нельзя отменить.")
            }
        }
    }

    private var blocked: Bool { loading || writing || loadError != nil || canvases == nil }

    private var scope: some View {
        RollappPlanningScopeLabel(title: "Холст", symbol: symbol).accessibilityLabel("Холсты")
    }

    private func library(account: RollappAccount, width: CGFloat) -> some View {
        content(width: width)
            .safeAreaInset(edge: .top, spacing: 0) {
                if width >= 768 {
                    RollappPlanningHeader(account: account, width: width,
                                          destination: NativePlanningFlow.Destination.canvas().url) { scope }
                        .padding(.bottom, RollappStyle.gap)
                }
            }
            .safeAreaInset(edge: .bottom, spacing: 0) {
                Color.clear.frame(height: RollappDockMetrics.rowInset).allowsHitTesting(false)
            }
            .overlay(alignment: .bottom) {
                RollappActionDock(account: account, width: width, planner: planner, hasAdd: true) {
                    Button { dismiss() } label: { RollappControl(symbol: "chevron.left", glass: true) }
                        .accessibilityLabel("Назад")
                    if width < 768 { scope }
                    else { Spacer(minLength: 0) }
                } add: {
                    Button { Task { await create() } } label: {
                        RollappControl(symbol: "plus", prominent: !blocked, glass: true)
                    }
                    .accessibilityLabel("Создать холст")
                    .disabled(blocked)
                }
            }
    }

    private func content(width: CGFloat) -> some View {
        let spacing = width <= 640 ? RollappStyle.gap : 24
        let columns: [GridItem] = width <= 640
            ? Array(repeating: .init(.flexible(minimum: 0), spacing: spacing), count: 2)
            : [.init(.adaptive(minimum: 192), spacing: spacing)]
        return ScrollView {
            VStack(alignment: .leading, spacing: 24) {
                if let loadError {
                    SocialLoadError(title: "Не удалось загрузить холсты", error: RollappAPIError.response(0, loadError)) {
                        Task { await load() }
                    }
                }
                if let actionError {
                    Text(actionError).font(RollappStyle.font(18)).foregroundStyle(.red)
                }
                if loading && canvases == nil {
                    LazyVGrid(columns: columns, spacing: spacing) {
                        ForEach(0..<3) { _ in
                            RoundedRectangle(cornerRadius: 14).fill(RollappStyle.card).frame(height: 128)
                        }
                    }
                    .accessibilityHidden(true)
                    .overlay { ProgressView("Загружаем холсты…") }
                } else if let canvases, canvases.isEmpty {
                    RollappEmptyState(symbol: symbol, title: "Холстов пока нет",
                                      message: "Создайте холст, чтобы свободно раскладывать идеи и связи.")
                } else if let canvases {
                    LazyVGrid(columns: columns, spacing: spacing) {
                        ForEach(canvases) { canvas in
                            tile(canvas).id(canvas.id)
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
        .scrollPosition(id: $scrollAnchor)
        .refreshable { await load() }
        .accessibilityLabel("Холсты")
        .accessibilityIdentifier("native-canvas-library")
    }

    private func tile(_ canvas: NativeCanvasSummary) -> some View {
        Button {
            actionError = nil
            selection = .document(canvas.id)
        } label: {
            VStack(alignment: .leading, spacing: RollappStyle.gap) {
                Image(systemName: symbol).font(.system(size: 24)).foregroundStyle(RollappStyle.muted)
                Spacer(minLength: 0)
                VStack(alignment: .leading, spacing: 4) {
                    Text(canvas.title).font(RollappStyle.font(18, weight: 500)).lineLimit(2)
                    Text(updatedLabel(canvas)).font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted).lineLimit(1)
                }
            }
            .padding(16)
            .frame(maxWidth: .infinity, minHeight: 128, alignment: .leading)
            .background(RollappStyle.card, in: .rect(cornerRadius: 14))
            .overlay { RoundedRectangle(cornerRadius: 14).strokeBorder(RollappStyle.border).allowsHitTesting(false) }
            .contentShape(.rect(cornerRadius: 14))
        }
        .buttonStyle(.plain)
        .accessibilityLabel(canvas.title)
        .accessibilityValue(updatedLabel(canvas))
        .overlay(alignment: .topTrailing) {
            Menu {
                Button("Переименовать", systemImage: "pencil") { renaming = canvas }
                Button("Удалить", systemImage: "trash", role: .destructive) { deleting = canvas }
            } label: {
                RollappControl(symbol: "ellipsis")
            }
            .buttonStyle(.plain)
            .disabled(blocked)
            .accessibilityLabel("Действия: \(canvas.title)")
            .padding(RollappStyle.gap)
        }
    }

    private func updatedLabel(_ canvas: NativeCanvasSummary) -> String {
        guard let raw = canvas.updatedAt ?? canvas.createdAt,
              let date = (try? Date.ISO8601FormatStyle(includingFractionalSeconds: true).parse(raw))
                ?? (try? Date.ISO8601FormatStyle().parse(raw)) else { return "Холст" }
        return "Изменено " + date.formatted(.dateTime.day().month(.abbreviated).year().locale(Locale(identifier: "ru_RU")))
    }

    private func load() async {
        guard selection == nil, loadID == nil, !writing else { return }
        let id = UUID()
        loadID = id
        loading = true
        loadError = nil
        defer {
            if loadID == id {
                loadID = nil
                loading = false
            }
        }
        do {
            let data = try await store.nativeData(path: NativeCanvasSummary.path(), expectedAccountID: accountID)
            try Task.checkCancellation()
            let result = try JSONDecoder().decode(ListResponse.self, from: data)
            guard selection == nil else { return }
            if let items = result.canvases {
                guard items.allSatisfy(\.isValid), Set(items.map(\.id)).count == items.count else {
                    throw RollappAPIError.invalidResponse
                }
                canvases = items
            } else if let legacy = result.canvas, legacy.revision >= 0, legacy.document.isValid {
                selection = .legacy
            } else {
                throw RollappAPIError.invalidResponse
            }
        } catch is CancellationError {
        } catch {
            loadError = error.localizedDescription
        }
    }

    private func create() async {
        guard !blocked, selection == nil else { return }
        writing = true
        actionError = nil
        defer { writing = false }
        do {
            let data = try await store.nativeJSON(path: NativeCanvasSummary.path(), method: "POST", object: [String: String](),
                                                  expectedAccountID: accountID)
            selection = .document(try verifiedSummary(data).id)
        } catch is CancellationError {
        } catch {
            actionError = error.localizedDescription
        }
    }

    private func rename(_ canvas: NativeCanvasSummary, title: String) async throws {
        guard !writing, selection == nil else { throw CancellationError() }
        writing = true
        actionError = nil
        defer { writing = false }
        let data = try await store.nativeJSON(path: NativeCanvasSummary.path(id: canvas.id), method: "PATCH",
                                              object: ["title": title, "revision": canvas.revision], expectedAccountID: accountID)
        let updated = try verifiedSummary(data, id: canvas.id)
        canvases = [updated] + (canvases ?? []).filter { $0.id != canvas.id }
    }

    private func remove(_ canvas: NativeCanvasSummary) async {
        guard !blocked, selection == nil else { return }
        writing = true
        actionError = nil
        defer { writing = false }
        do {
            _ = try await store.nativeJSON(path: NativeCanvasSummary.path(id: canvas.id), method: "DELETE",
                                          object: ["revision": canvas.revision], expectedAccountID: accountID)
            canvases?.removeAll { $0.id == canvas.id }
        } catch is CancellationError {
        } catch {
            actionError = error.localizedDescription
        }
    }

    private func verifiedSummary(_ data: Data, id: String? = nil) throws -> NativeCanvasSummary {
        let canvas = try JSONDecoder().decode(DocumentResponse.self, from: data).canvas
        guard canvas.isValid, id == nil || id == canvas.id else { throw RollappAPIError.invalidResponse }
        return canvas
    }
}

private struct NativeCanvasRenameForm: View {
    @Environment(\.dismiss) private var dismiss
    @State private var title: String
    @State private var saving = false
    @State private var problem: String?
    let save: (String) async throws -> Void

    init(canvas: NativeCanvasSummary, save: @escaping (String) async throws -> Void) {
        _title = State(initialValue: canvas.title)
        self.save = save
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 24) {
            Text("Переименовать холст").font(RollappStyle.font(24, weight: 600)).accessibilityAddTraits(.isHeader)
            TextField("Название холста", text: $title)
                .font(RollappStyle.font(18))
                .textFieldStyle(.roundedBorder)
                .disabled(saving)
            if let problem { Text(problem).foregroundStyle(.red) }
            HStack(spacing: RollappStyle.gap) {
                Button("Отмена") { dismiss() }.buttonStyle(RollappPageActionStyle()).disabled(saving)
                Button("Сохранить") { Task { await submit() } }
                    .buttonStyle(RollappPageActionStyle())
                    .disabled(saving || title.trimmed.isEmpty || title.trimmed.utf16.count > 200)
            }
        }
        .padding(24)
        .presentationDetents([.medium])
        .interactiveDismissDisabled(saving)
    }

    private func submit() async {
        guard !saving else { return }
        saving = true
        defer { saving = false }
        do {
            try await save(title.trimmed)
            dismiss()
        } catch is CancellationError {
        } catch {
            problem = error.localizedDescription
        }
    }
}
