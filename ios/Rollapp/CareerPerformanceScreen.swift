import SwiftUI
import UIKit
import UniformTypeIdentifiers

private struct NativePerformanceBlock: Identifiable {
    let id = UUID()
    var type: String {
        didSet { if type != oldValue { originalItems = nil } }
    }
    var value: String {
        didSet { if value != oldValue { originalItems = nil } }
    }
    var originalItems: [String]? = nil

    var items: [String] { originalItems ?? value.components(separatedBy: "\n") }
}

private struct NativePerformanceSection: Identifiable {
    let id = UUID()
    var label: String
    var blocks: [NativePerformanceBlock]
}

private struct NativePerformanceReviewer: Identifiable {
    let id = UUID()
    var name: String
    var role: String
    var score: String
    var positive: [NativePerformanceBlock]
    var improve: [NativePerformanceBlock]
    var comment: [NativePerformanceBlock]

    static func empty(interaction: Bool) -> Self {
        let paragraph = NativePerformanceBlock(type: "paragraph", value: "")
        return .init(name: "", role: "", score: "", positive: interaction ? [] : [paragraph],
                     improve: [], comment: interaction ? [paragraph] : [])
    }

    var displayedScore: String? {
        let label = score.replacingOccurrences(of: #"\)+$"#, with: "", options: .regularExpression).trimmed
        return ["Супер", "Выше ожиданий", "Соответствует ожиданиям", "Хорошо"].contains(label) ? label : nil
    }

    var excellent: Bool { displayedScore == "Супер" || displayedScore == "Выше ожиданий" }
}

private struct NativePerformanceProject: Identifiable {
    let id: String
    var title: String
    var sections: [NativePerformanceSection]
    var reviewers: [NativePerformanceReviewer]

    var leadingScore: NativePerformanceReviewer? {
        let scored = reviewers.filter { $0.displayedScore != nil }
        let counts = Dictionary(grouping: scored, by: \.displayedScore).mapValues(\.count)
        return scored.max { (counts[$0.displayedScore] ?? 0) < (counts[$1.displayedScore] ?? 0) }
    }
}

private struct NativePerformanceCycle: Identifiable {
    let id: String
    var year: Int
    var season: String
    var projects: [NativePerformanceProject]
    var interaction: [NativePerformanceReviewer]

    var title: String { "\(season) \(year)" }
    var reviewers: [NativePerformanceReviewer] { projects.flatMap(\.reviewers) + interaction }
}

private struct NativePerformanceDocument {
    var heading = "Перфоманс в динамике"
    var description = "Архив рабочих результатов и обратной связи: от продуктовых запусков до развития команды, платформы и стратегического влияния."
    var cycles: [NativePerformanceCycle] = []

    var payload: [String: Any] {
        ["heading": heading, "description": description, "cycles": cycles.map(Self.cycleObject)]
    }

    init(_ data: Data, allowsEmpty: Bool = false) throws {
        let response = try Self.json(data)
        if allowsEmpty, response["content"] is NSNull { return }
        guard let row = response["content"] as? [String: Any],
              let entries = row["cycles"] as? [[String: Any]] else { throw RollappAPIError.invalidResponse }
        let parsed = entries.compactMap(Self.cycle)
        guard parsed.count == entries.count, Set(parsed.map(\.id)).count == entries.count else {
            throw RollappAPIError.invalidResponse
        }
        heading = Self.text(row["heading"])
        description = Self.text(row["description"])
        cycles = parsed
    }

    static func json(_ data: Data) throws -> [String: Any] {
        guard let response = try JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            throw RollappAPIError.invalidResponse
        }
        return response
    }

    mutating func insertImported(_ cycle: NativePerformanceCycle) {
        cycles.removeAll { $0.id == cycle.id }
        cycles.append(cycle)
        let rank = ["Зима": 4, "Осень": 3, "Лето": 2, "Весна": 1]
        cycles = cycles.enumerated().sorted { lhs, rhs in
            if lhs.element.year != rhs.element.year { return lhs.element.year > rhs.element.year }
            let left = rank[lhs.element.season, default: 0]
            let right = rank[rhs.element.season, default: 0]
            return left == right ? lhs.offset < rhs.offset : left > right
        }.map(\.element)
    }

    static func cycle(_ row: [String: Any]) -> NativePerformanceCycle? {
        guard let id = text(row["id"]).nonempty else { return nil }
        return .init(id: id, year: (row["year"] as? NSNumber)?.intValue ?? 2000,
            season: text(row["season"]),
            projects: ((row["projects"] as? [[String: Any]]) ?? []).compactMap(project),
            interaction: ((row["interaction"] as? [[String: Any]]) ?? []).map { reviewer($0, interaction: true) })
    }

    private static func project(_ row: [String: Any]) -> NativePerformanceProject? {
        guard let id = text(row["id"]).nonempty else { return nil }
        return .init(id: id, title: text(row["title"]),
            sections: ((row["sections"] as? [[String: Any]]) ?? []).map {
                .init(label: text($0["label"]), blocks: blocks($0["blocks"]))
            }, reviewers: ((row["reviewers"] as? [[String: Any]]) ?? []).map { reviewer($0, interaction: false) })
    }

    private static func reviewer(_ row: [String: Any], interaction: Bool) -> NativePerformanceReviewer {
        .init(name: text(row["name"]), role: text(row["role"]), score: text(row["score"]),
            positive: interaction ? [] : blocks(row["positive"]),
            improve: interaction ? [] : blocks(row["improve"]),
            comment: interaction ? blocks(row["comment"]) : [])
    }

    private static func blocks(_ value: Any?) -> [NativePerformanceBlock] {
        ((value as? [[String: Any]]) ?? []).map { row in
            let type = text(row["type"])
            let items = type == "paragraph" ? nil : row["items"] as? [String]
            return .init(type: type, value: items?.joined(separator: "\n") ?? text(row["text"]), originalItems: items)
        }
    }

    private static func cycleObject(_ cycle: NativePerformanceCycle) -> [String: Any] {
        ["id": cycle.id, "year": cycle.year, "season": cycle.season,
         "projects": cycle.projects.map(projectObject),
         "interaction": cycle.interaction.map { reviewerObject($0, interaction: true) }]
    }

    private static func projectObject(_ project: NativePerformanceProject) -> [String: Any] {
        ["id": project.id, "title": project.title,
         "sections": project.sections.map { ["label": $0.label, "blocks": $0.blocks.map(blockObject)] },
         "reviewers": project.reviewers.map { reviewerObject($0, interaction: false) }]
    }

    private static func reviewerObject(_ reviewer: NativePerformanceReviewer, interaction: Bool) -> [String: Any] {
        var value: [String: Any] = ["name": reviewer.name, "role": reviewer.role,
                                    "score": reviewer.score]
        if interaction { value["comment"] = reviewer.comment.map(blockObject) }
        else {
            value["positive"] = reviewer.positive.map(blockObject)
            value["improve"] = reviewer.improve.map(blockObject)
        }
        return value
    }

    private static func blockObject(_ block: NativePerformanceBlock) -> [String: Any] {
        if block.type == "paragraph" { return ["type": "paragraph", "text": block.value] }
        return ["type": block.type, "items": block.items]
    }

    private static func text(_ value: Any?) -> String { value as? String ?? "" }
}

struct NativeCareerPerformanceScreen: View {
    @Environment(\.rollappBusinessGrant) private var grant
    @Environment(\.rollappScopeLayout) private var scope
    @Environment(\.rollappCollectionAddAction) private var addAction
    @EnvironmentObject private var store: RollappStore
    let endpoint: String

    private struct Source: Equatable {
        let viewer: String?
        let grant: NativeBusinessGrant?
        let endpoint: String
    }

    private struct LoadRequest: Equatable { let source: Source; let revision: Int }
    private struct EditorRoute: Identifiable {
        let id = UUID()
        let cycleID: String
        let source: Source
    }

    @State private var loadedSource: Source?
    @State private var document: NativePerformanceDocument?
    @State private var loadError: String?
    @State private var revision = 0
    @State private var width: CGFloat = 0
    @State private var selectedCycleID: String?
    @State private var editor: EditorRoute?
    @State private var restoreSettings: String?
    @AccessibilityFocusState private var focusedSettings: String?
    @FocusState private var keyboardSettings: String?
    @State private var restoreKeyboard = false
    @State private var filePickerSource: Source?
    @State private var showingFilePicker = false
    @State private var importing = false
    @State private var feedback: Feedback?
    @State private var pendingImport: ImportedCycle?
    @State private var destination: NativeDocumentDestination?

    private struct Feedback { let message: String; let error: Bool }
    private struct ImportedCycle { let cycle: NativePerformanceCycle; let warning: String? }

    private var source: Source {
        let viewer = if case let .signedIn(account) = store.session { account.id } else { nil as String? }
        return .init(viewer: viewer, grant: grant, endpoint: endpoint)
    }

    private var currentDocument: NativePerformanceDocument? { loadedSource == source ? document : nil }
    private var isOwner: Bool { grant == nil && source.viewer != nil }
    private var busy: Bool { importing || store.isSaving || store.isRefreshing }
    private var canEdit: Bool { isOwner && currentDocument != nil && !busy }
    private var activeCycle: NativePerformanceCycle? {
        let cycles = currentDocument?.cycles ?? []
        return cycles.first { $0.id == selectedCycleID } ?? cycles.first
    }

    var body: some View {
        let request = LoadRequest(source: source, revision: revision)
        let viewport = scope?.width ?? width
        RollappScopeScroll {
            if let content = currentDocument {
                if let feedback {
                    inset(viewport) {
                        VStack(alignment: .leading, spacing: 8) {
                            Label(feedback.message, systemImage: feedback.error ? "exclamationmark.triangle" : "checkmark.circle")
                                .font(RollappStyle.font(18)).foregroundStyle(feedback.error ? Color.red : RollappStyle.muted)
                                .accessibilityIdentifier("native-performance-feedback")
                            if let pendingImport, isOwner {
                                Button("Повторить сохранение") { Task { await retryImport(pendingImport, for: request.source) } }
                                    .buttonStyle(RollappPageActionStyle()).disabled(busy)
                            }
                        }
                    }
                }
                if !content.cycles.isEmpty { rail(content.cycles, viewport: viewport) }
                inset(viewport) {
                    if let activeCycle {
                        NativePerformanceReader(cycle: activeCycle, compact: viewport < 640)
                            .id(activeCycle.id)
                    } else {
                        RollappEmptyState(symbol: "chart.line.uptrend.xyaxis", title: "Циклов ревью пока нет",
                            message: isOwner ? "Импортируйте PDF, и его проекты, результаты и отзывы появятся на этой странице."
                                : "Владелец пока не добавил циклы ревью.")
                    }
                }
            } else if loadedSource == request.source, let loadError {
                ContentUnavailableView {
                    Label("Не удалось загрузить сохранённое содержимое", systemImage: "exclamationmark.triangle")
                } description: { Text(loadError) } actions: {
                    Button("Повторить") { revision += 1 }
                }
            } else {
                ProgressView("Загружаем перфоманс…").frame(maxWidth: .infinity, minHeight: 120)
            }
        }
        .onGeometryChange(for: CGFloat.self, of: { $0.size.width }) { width = $0 }
        .background(RollappStyle.background.ignoresSafeArea())
        .foregroundStyle(RollappStyle.foreground)
        .navigationTitle("Перфоманс")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            if scope == nil && addAction == nil && isOwner {
                ToolbarItem(placement: .primaryAction) {
                    Button("Импортировать PDF") { openFilePicker() }.disabled(!canEdit)
                }
            }
        }
        .preference(key: RollappCollectionAddAvailableKey.self, value: addAction != nil && canEdit)
        .onChange(of: addAction?.wrappedValue) { _, action in
            guard let action else { return }
            addAction?.wrappedValue = nil
            if action == .record { openFilePicker() }
        }
        .onChange(of: request.source) {
            editor = nil
            selectedCycleID = nil
            pendingImport = nil
            filePickerSource = nil
            showingFilePicker = false
            feedback = nil
            restoreSettings = nil
            restoreKeyboard = false
            destination = nil
        }
        .task(id: request) { await load(request.source) }
        .fileImporter(isPresented: $showingFilePicker, allowedContentTypes: [.pdf]) { result in
            let owner = filePickerSource
            filePickerSource = nil
            guard let owner, owner == source else { return }
            Task { await importPDF(result, for: owner) }
        }
        .fullScreenCover(item: $editor, onDismiss: restoreOpener) { route in
            if isOwner, source == route.source, let content = currentDocument,
               let cycle = content.cycles.first(where: { $0.id == route.cycleID }) {
                NativePerformanceCycleEditor(document: content, cycle: cycle) { change in
                    try await commit(change, route: route)
                }
            }
        }
        .environment(\.openURL, OpenURLAction { address in
            if let route = NativeDocumentDestination(address.absoluteString) { destination = route }
            else {
                UIPasteboard.general.url = address
                UIAccessibility.post(notification: .announcement, argument: "Ссылка скопирована")
            }
            return .handled
        })
        .modifier(NativeDocumentDestinationPresenter(destination: $destination, returnLabel: "Назад к перфомансу"))
    }

    private func inset<Content: View>(_ viewport: CGFloat, @ViewBuilder content: () -> Content) -> some View {
        content().frame(maxWidth: RollappStyle.collectionWidth, alignment: .leading)
            .padding(.horizontal, RollappStyle.inset(viewport))
            .frame(maxWidth: .infinity)
    }

    private func rail(_ cycles: [NativePerformanceCycle], viewport: CGFloat) -> some View {
        ScrollViewReader { scroll in
            RollappHorizontalRail(width: viewport, inset: RollappStyle.chromeInset(viewport)) {
                ForEach(cycles) { cycle in
                    let selected = activeCycle?.id == cycle.id
                    Button { selectedCycleID = cycle.id } label: {
                        RollappListTileContent(title: cycle.title, count: cycle.projects.count.formatted(), selected: selected,
                                               trailingTitleInset: isOwner ? 14 : 0)
                            .background { RollappListTileBackground(selected: selected, mood: nil) }
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("\(cycle.title), результатов: \(cycle.projects.count)")
                    .accessibilityAddTraits(selected ? .isSelected : [])
                    .accessibilityIdentifier("native-performance-cycle-" + cycle.id)
                    .overlay(alignment: .topTrailing) {
                        if isOwner {
                            Button {
                                restoreSettings = cycle.id
                                restoreKeyboard = keyboardSettings == cycle.id
                                editor = .init(cycleID: cycle.id, source: source)
                            } label: {
                                RollappListTileSettingsGlyph()
                            }
                            .buttonStyle(.plain)
                            .disabled(!canEdit)
                            .accessibilityLabel("Редактировать цикл «\(cycle.title)»")
                            .accessibilityIdentifier("native-performance-settings-" + cycle.id)
                            .accessibilityFocused($focusedSettings, equals: cycle.id)
                            .focused($keyboardSettings, equals: cycle.id)
                        }
                    }
                    .id(cycle.id)
                }
            }
            .accessibilityLabel("Циклы перфоманс-ревью")
            .onChange(of: activeCycle?.id, initial: true) { _, id in
                if let id { scroll.scrollTo(id) }
            }
        }
    }

    private func restoreOpener() {
        defer { restoreSettings = nil; restoreKeyboard = false }
        guard let id = restoreSettings, currentDocument?.cycles.contains(where: { $0.id == id }) == true else { return }
        focusedSettings = id
        if restoreKeyboard { keyboardSettings = id }
    }

    private func load(_ request: Source) async {
        guard !Task.isCancelled, request == source, let viewer = request.viewer else { return }
        document = nil
        loadedSource = nil
        loadError = nil
        do {
            let path = try request.grant?.scopedPath(request.endpoint) ?? request.endpoint
            let data = try await store.nativeData(path: path, expectedAccountID: viewer)
            let content = try NativePerformanceDocument(data, allowsEmpty: true)
            guard !Task.isCancelled, source == request else { return }
            document = content
            loadedSource = request
            if !content.cycles.contains(where: { $0.id == selectedCycleID }) { selectedCycleID = content.cycles.first?.id }
        } catch is CancellationError {
        } catch {
            guard !Task.isCancelled, source == request else { return }
            loadedSource = request
            loadError = error.localizedDescription
        }
    }

    private func commit(_ change: NativePerformanceCycleEditor.Change, route: EditorRoute) async throws {
        guard source == route.source, isOwner, editor?.id == route.id, var latest = currentDocument,
              let index = latest.cycles.firstIndex(where: { $0.id == route.cycleID }) else { throw CancellationError() }
        var nextSelection = activeCycle?.id
        switch change {
        case let .save(heading, description, cycle):
            guard cycle.id == route.cycleID else { throw RollappAPIError.invalidResponse }
            latest.heading = heading
            latest.description = description
            latest.cycles[index] = cycle
        case .delete:
            let removed = latest.cycles.remove(at: index)
            if nextSelection == removed.id {
                nextSelection = latest.cycles.isEmpty ? nil : latest.cycles[min(index, latest.cycles.count - 1)].id
            }
        }
        let confirmed = try await save(latest, for: route.source)
        guard source == route.source, editor?.id == route.id else { throw CancellationError() }
        document = confirmed
        selectedCycleID = nextSelection
        editor = nil
    }

    private func save(_ candidate: NativePerformanceDocument, for owner: Source) async throws -> NativePerformanceDocument {
        guard owner == source, isOwner, let accountID = owner.viewer else { throw CancellationError() }
        let result = try await store.nativeJSON(path: owner.endpoint, method: "PATCH",
                                                object: ["content": candidate.payload], expectedAccountID: accountID)
        return try NativePerformanceDocument(result)
    }

    private func openFilePicker() {
        guard canEdit, editor == nil else { return }
        guard (currentDocument?.cycles.count ?? 0) < 30 else {
            feedback = .init(message: "Можно хранить не больше 30 циклов ревью. Удалите ненужный цикл и повторите импорт.", error: true)
            return
        }
        filePickerSource = source
        showingFilePicker = true
    }

    private func importPDF(_ result: Result<URL, Error>, for owner: Source) async {
        guard owner == source, canEdit, let viewer = owner.viewer else { return }
        do {
            let url = try result.get()
            importing = true
            defer { importing = false }
            feedback = nil
            pendingImport = nil
            let file = try Self.readPDF(url)
            let data = try await store.uploadPDF(path: "/api/career/performance/import-pdf", data: file.data,
                                                 filename: file.filename, expectedAccountID: viewer)
            let root = try NativePerformanceDocument.json(data)
            guard let row = root["cycle"] as? [String: Any], let cycle = NativePerformanceDocument.cycle(row) else {
                throw RollappAPIError.invalidResponse
            }
            guard owner == source else { return }
            let parsed = ImportedCycle(cycle: cycle, warning: (root["warnings"] as? [String])?.first?.nonempty)
            pendingImport = parsed
            try await finishImport(parsed, for: owner)
        } catch let error as CocoaError where error.code == .userCancelled {
        } catch is CancellationError {
        } catch {
            if source == owner { feedback = .init(message: error.localizedDescription, error: true) }
        }
    }

    private func retryImport(_ parsed: ImportedCycle, for owner: Source) async {
        guard source == owner, canEdit else { return }
        importing = true
        defer { importing = false }
        do { try await finishImport(parsed, for: owner) }
        catch is CancellationError {}
        catch { if source == owner { feedback = .init(message: error.localizedDescription, error: true) } }
    }

    private func finishImport(_ parsed: ImportedCycle, for owner: Source) async throws {
        guard source == owner, var proposed = currentDocument else { throw CancellationError() }
        proposed.insertImported(parsed.cycle)
        let confirmed = try await save(proposed, for: owner)
        guard source == owner else { throw CancellationError() }
        document = confirmed
        selectedCycleID = parsed.cycle.id
        pendingImport = nil
        let notice = parsed.warning.map { "PDF импортирован. \($0)" }
            ?? "Цикл «\(parsed.cycle.title)» импортирован из PDF."
        feedback = .init(message: notice, error: false)
    }

    private static func readPDF(_ url: URL) throws -> (data: Data, filename: String) {
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        let values = try url.resourceValues(forKeys: [.fileSizeKey, .nameKey])
        if let size = values.fileSize, size > 12 * 1024 * 1024 {
            throw RollappAPIError.response(400, "PDF должен быть не больше 12 МБ.")
        }
        let data = try Data(contentsOf: url, options: .mappedIfSafe)
        guard data.count > 5, data.count <= 12 * 1024 * 1024,
              data.starts(with: Data("%PDF-".utf8)) else {
            throw RollappAPIError.response(400, "Выберите корректный PDF-файл.")
        }
        return (data, values.name ?? "Перфоманс-ревью.pdf")
    }

}

private struct NativePerformanceReader: View {
    let cycle: NativePerformanceCycle
    let compact: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 24) {
            VStack(alignment: .leading, spacing: 8) {
                heading("Ключевые результаты")
                Text("Самооценка, подтверждённые результаты и комментарии ревьюеров за период \(cycle.season.lowercased(with: Locale(identifier: "ru_RU"))) \(cycle.year).")
                    .font(RollappStyle.font(18)).foregroundStyle(RollappStyle.muted)
            }
            metrics
            if !cycle.projects.isEmpty {
                VStack(spacing: 0) {
                    ForEach(Array(cycle.projects.enumerated()), id: \.element.id) { index, project in
                        if index > 0 { Divider() }
                        NativePerformanceProjectReader(project: project, compact: compact, expanded: index == 0)
                    }
                }
            }
            if !cycle.interaction.isEmpty {
                VStack(alignment: .leading, spacing: 24) {
                    VStack(alignment: .leading, spacing: 8) {
                        heading("Качество взаимодействия")
                        Text("\(cycle.interaction.count) комментариев о коммуникации, лидерстве и совместной работе.")
                            .font(RollappStyle.font(18)).foregroundStyle(RollappStyle.muted)
                    }
                    VStack(spacing: 0) {
                        ForEach(Array(cycle.interaction.enumerated()), id: \.element.id) { index, reviewer in
                            if index > 0 { Divider() }
                            NativePerformanceReviewerReader(reviewer: reviewer, interaction: true)
                                .padding(.vertical, 20)
                        }
                    }
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityIdentifier("native-performance-reader")
    }

    private var metrics: some View {
        let layout = compact ? AnyLayout(VStackLayout(alignment: .leading, spacing: 12))
            : AnyLayout(HStackLayout(alignment: .top, spacing: 12))
        return layout {
            metric(cycle.projects.count, "направлений")
            metric(cycle.reviewers.count, "отзывов")
            metric(cycle.reviewers.filter(\.excellent).count, "высоких оценок")
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("native-performance-metrics")
    }

    private func metric(_ count: Int, _ label: String) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(count.formatted()).font(RollappStyle.font(24, weight: 500)).monospacedDigit()
            Text(label).font(RollappStyle.font(14)).foregroundStyle(RollappStyle.muted)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(count) \(label)")
    }

    private func heading(_ title: String) -> some View {
        Text(title).font(RollappStyle.font(18, weight: 600)).accessibilityAddTraits(.isHeader)
    }
}

private struct NativePerformanceScore: View {
    let reviewer: NativePerformanceReviewer

    var body: some View {
        if let label = reviewer.displayedScore {
            Text(label).font(RollappStyle.font(13, weight: 600)).padding(.horizontal, 8).padding(.vertical, 4)
                .foregroundStyle(reviewer.excellent ? RollappStyle.card : RollappStyle.foreground)
                .background(reviewer.excellent ? RollappStyle.primary : RollappStyle.secondary, in: Capsule())
        }
    }
}

private struct NativePerformanceProjectReader: View {
    let project: NativePerformanceProject
    let compact: Bool
    @State private var expanded: Bool

    init(project: NativePerformanceProject, compact: Bool, expanded: Bool) {
        self.project = project
        self.compact = compact
        _expanded = State(initialValue: expanded)
    }

    var body: some View {
        DisclosureGroup(isExpanded: $expanded) {
            VStack(alignment: .leading, spacing: 0) {
                ForEach(Array(project.sections.enumerated()), id: \.element.id) { index, section in
                    if index > 0 { Divider() }
                    VStack(alignment: .leading, spacing: 12) {
                        Text(section.label).font(RollappStyle.font(18, weight: 600)).accessibilityAddTraits(.isHeader)
                        NativePerformanceBlocks(blocks: section.blocks)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.vertical, 20)
                }
                if !project.reviewers.isEmpty {
                    Divider()
                    VStack(alignment: .leading, spacing: 4) {
                        Label("Обратная связь", systemImage: "text.bubble")
                            .font(RollappStyle.font(16, weight: 600)).accessibilityAddTraits(.isHeader)
                        Text("Оценки и комментарии коллег по этому результату.")
                            .font(RollappStyle.font(18)).foregroundStyle(RollappStyle.muted)
                    }
                    .padding(.top, 20)
                    ForEach(Array(project.reviewers.enumerated()), id: \.element.id) { index, reviewer in
                        if index > 0 { Divider() }
                        NativePerformanceReviewerReader(reviewer: reviewer, interaction: false)
                            .padding(.vertical, 20)
                    }
                }
            }
        } label: {
            let layout = compact ? AnyLayout(VStackLayout(alignment: .leading, spacing: 8))
                : AnyLayout(HStackLayout(alignment: .center, spacing: 16))
            layout {
                VStack(alignment: .leading, spacing: 4) {
                    Text(project.title).font(RollappStyle.font(18, weight: 550)).lineLimit(1)
                    Text(reviewCaption).font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                if let score = project.leadingScore { NativePerformanceScore(reviewer: score) }
            }
            .frame(minHeight: RollappStyle.control)
            .contentShape(Rectangle())
        }
        .tint(RollappStyle.foreground)
        .accessibilityIdentifier("native-performance-project-" + project.id)
    }

    private var reviewCaption: String {
        let count = project.reviewers.count
        guard count > 0 else { return "Самооценка" }
        let word: String
        if (11...14).contains(count % 100) { word = "отзывов" }
        else if count % 10 == 1 { word = "отзыв" }
        else if (2...4).contains(count % 10) { word = "отзыва" }
        else { word = "отзывов" }
        return "\(count) \(word)"
    }
}

private struct NativePerformanceReviewerReader: View {
    let reviewer: NativePerformanceReviewer
    let interaction: Bool

    private var initials: String {
        reviewer.name.split(whereSeparator: \.isWhitespace).prefix(2)
            .compactMap(\.first).map(String.init).joined()
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            ViewThatFits(in: .horizontal) {
                HStack(alignment: .top, spacing: 16) {
                    identity
                    Spacer(minLength: 0)
                    NativePerformanceScore(reviewer: reviewer)
                }
                VStack(alignment: .leading, spacing: 16) {
                    identity
                    NativePerformanceScore(reviewer: reviewer)
                }
            }
            NativePerformanceBlocks(blocks: interaction ? reviewer.comment : reviewer.positive)
            if !interaction, reviewer.improve.contains(where: { block in
                block.value.contains { !$0.isWhitespace && !".-–—".contains($0) }
            }) {
                VStack(alignment: .leading, spacing: 12) {
                    Text("Что можно улучшить").font(RollappStyle.font(18, weight: 550)).accessibilityAddTraits(.isHeader)
                    NativePerformanceBlocks(blocks: reviewer.improve)
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private var identity: some View {
        HStack(spacing: 12) {
            Text(initials).font(RollappStyle.font(13, weight: 600))
                .frame(width: 32, height: 32).background(RollappStyle.secondary, in: Circle())
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 4) {
                Text(reviewer.name).font(RollappStyle.font(18, weight: 550)).accessibilityAddTraits(.isHeader)
                if !reviewer.role.isEmpty {
                    Text(reviewer.role).font(RollappStyle.font(18)).foregroundStyle(RollappStyle.muted)
                }
            }
        }
    }
}

private struct NativePerformanceBlocks: View {
    let blocks: [NativePerformanceBlock]

    var body: some View {
        if !blocks.isEmpty {
            VStack(alignment: .leading, spacing: 20) {
                ForEach(blocks) { block in
                    if block.type == "paragraph" {
                        Text(Self.formatted(block.value))
                    } else {
                        VStack(alignment: .leading, spacing: 8) {
                            ForEach(Array(block.items.enumerated()), id: \.offset) { index, item in
                                HStack(alignment: .firstTextBaseline, spacing: 8) {
                                    Text(block.type == "ordered-list" ? "\(index + 1)." : "•").accessibilityHidden(true)
                                    Text(Self.formatted(item))
                                }
                            }
                        }
                    }
                }
            }
            .font(RollappStyle.font(18)).lineSpacing(5).textSelection(.enabled).tint(RollappStyle.foreground)
        }
    }

    private static func formatted(_ source: String) -> AttributedString {
        var result = AttributedString()
        var start = source.startIndex
        for token in source.matches(of: #/\[([^\]]+)\]\((https?:\/\/[^)]+)\)|\*\*([^*]+)\*\*/#) {
            result += AttributedString(source[start..<token.range.lowerBound])
            if let caption = token.output.1, let address = token.output.2 {
                var link = AttributedString(caption)
                link.link = RollappURL.link(String(address), allowHTTP: true)
                result += link
            } else if let emphasis = token.output.3 {
                var bold = AttributedString(emphasis)
                bold.font = RollappStyle.font(18, weight: 600)
                result += bold
            }
            start = token.range.upperBound
        }
        result += AttributedString(source[start...])
        return result
    }
}

private struct NativePerformanceCycleEditor: View {
    @Environment(\.dismiss) private var dismiss
    private enum Tab: String, CaseIterable, Identifiable {
        case main = "Основное", projects = "Проекты", interaction = "Взаимодействие"
        var id: Self { self }
    }

    enum Change {
        case save(String, String, NativePerformanceCycle)
        case delete
    }

    let commit: (Change) async throws -> Void
    private let title: String
    @State private var heading: String
    @State private var description: String
    @State private var cycle: NativePerformanceCycle
    @State private var year: String
    @State private var tab: Tab = .main
    @State private var busy = false
    @State private var deleting = false
    @State private var confirmDelete = false
    @State private var error: String?

    init(document: NativePerformanceDocument, cycle: NativePerformanceCycle,
         commit: @escaping (Change) async throws -> Void) {
        self.commit = commit
        title = cycle.title
        _heading = State(initialValue: document.heading)
        _description = State(initialValue: document.description)
        _cycle = State(initialValue: cycle)
        _year = State(initialValue: String(cycle.year))
    }

    var body: some View {
        NativeCollectionFormSurface(title: "Редактировать перфоманс",
            subtitle: "Редактируется выбранный цикл «\(title)», его проекты и обратная связь.",
            busy: busy, closeLabel: "Закрыть редактирование перфоманса", close: { dismiss() },
            identifierPrefix: "native-performance", panelWidth: RollappStyle.collectionWidth) {
            VStack(alignment: .leading, spacing: 16) {
                if let error {
                    Label(error, systemImage: "exclamationmark.triangle").foregroundStyle(.red)
                        .accessibilityIdentifier("native-performance-form-error")
                }
                RollappFlowLayout {
                    ForEach(Tab.allCases) { section in
                        Button(section.rawValue) { tab = section }
                            .buttonStyle(RollappPageActionStyle(secondary: tab == section))
                            .accessibilityAddTraits(tab == section ? .isSelected : [])
                    }
                }
                .accessibilityElement(children: .contain)
                .accessibilityLabel("Содержимое перфоманса")
                switch tab {
                case .main:
                    performanceField("Заголовок страницы", text: $heading)
                    performanceText("Описание страницы", text: $description, lines: 5)
                    ViewThatFits(in: .horizontal) {
                        HStack(alignment: .top, spacing: 16) {
                            performanceField("Название цикла", text: $cycle.season).frame(minWidth: 200)
                            performanceField("Год", text: $year, keyboard: .numberPad).frame(minWidth: 200)
                        }
                        VStack(spacing: 16) {
                            performanceField("Название цикла", text: $cycle.season)
                            performanceField("Год", text: $year, keyboard: .numberPad)
                        }
                    }
                    Text("Чтобы изменить другой цикл, закройте форму и выберите его во вкладках страницы.")
                        .font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
                case .projects: projects
                case .interaction: interaction
                }
            }
            .disabled(busy)
        } actions: { wide in
            Button(busy && !deleting ? "Сохраняем" : wide ? "Сохранить изменения" : "Сохранить") {
                Task { await submit() }
            }
            .buttonStyle(RollappPageActionStyle(filled: true, stretches: true))
            .accessibilityLabel("Сохранить изменения")
            .accessibilityIdentifier("native-performance-form-save")
            .disabled(busy)
            Button(role: .destructive) { confirmDelete = true } label: { RollappControl(symbol: "trash", destructive: true) }
                .buttonStyle(.plain).accessibilityLabel("Удалить цикл").disabled(busy)
        }
        .alert("Удалить цикл ревью?", isPresented: $confirmDelete) {
            Button("Удалить", role: .destructive) { Task { await perform(.delete, deleting: true) } }
            Button("Отмена", role: .cancel) {}
        } message: {
            Text("Цикл «\(title)» вместе со всеми проектами и отзывами будет удалён без возможности восстановления.")
        }
    }

    private var projects: some View {
        VStack(alignment: .leading, spacing: 12) {
            RollappFlowLayout {
                Text("Проектов в цикле: \(cycle.projects.count)")
                    .font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
                Button("Добавить проект") {
                    cycle.projects.append(.init(id: "project-\(UUID().uuidString.lowercased())", title: "Новый проект",
                        sections: [.init(label: "Что сделано?", blocks: [.init(type: "paragraph", value: "")])],
                        reviewers: []))
                }
                .buttonStyle(RollappPageActionStyle())
            }
            ForEach(cycle.projects) { project in
                if let index = cycle.projects.firstIndex(where: { $0.id == project.id }) {
                    DisclosureGroup {
                        projectEditor($cycle.projects[index]) { cycle.projects.removeAll { $0.id == project.id } }
                            .padding(.top, 12)
                    } label: {
                        Text(project.title.nonempty ?? "Проект \(index + 1)").font(RollappStyle.font(18, weight: 600))
                            .frame(minHeight: RollappStyle.control)
                    }
                    .tint(RollappStyle.foreground)
                    Divider()
                }
            }
        }
    }

    private var interaction: some View {
        VStack(alignment: .leading, spacing: 12) {
            RollappFlowLayout {
                Text("Отзывов о взаимодействии: \(cycle.interaction.count)")
                    .font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
                Button("Добавить отзыв") { cycle.interaction.append(.empty(interaction: true)) }
                    .buttonStyle(RollappPageActionStyle())
            }
            ForEach(cycle.interaction) { reviewer in
                if let index = cycle.interaction.firstIndex(where: { $0.id == reviewer.id }) {
                    reviewerEditor($cycle.interaction[index], interaction: true) {
                        cycle.interaction.removeAll { $0.id == reviewer.id }
                    }
                    .padding(16)
                    .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(RollappStyle.border))
                }
            }
        }
    }

    private func submit() async {
        guard !cycle.season.trimmed.isEmpty, let year = Int(year), (1900...2200).contains(year) else {
            error = "Укажите название цикла и год от 1900 до 2200."
            tab = .main
            return
        }
        var candidate = cycle
        candidate.year = year
        await perform(.save(heading, description, candidate))
    }

    private func perform(_ change: Change, deleting: Bool = false) async {
        guard !busy else { return }
        busy = true
        self.deleting = deleting
        error = nil
        defer { busy = false; self.deleting = false }
        do { try await commit(change) }
        catch is CancellationError {}
        catch { self.error = error.localizedDescription }
    }

    @ViewBuilder
    private func projectEditor(_ project: Binding<NativePerformanceProject>, remove: @escaping () -> Void) -> some View {
        VStack(alignment: .leading, spacing: 20) {
            performanceField("Название проекта", text: project.title)
            performanceSection("Секции результата") {
                ForEach(project.wrappedValue.sections) { section in
                    if let index = project.wrappedValue.sections.firstIndex(where: { $0.id == section.id }) {
                        VStack(alignment: .leading, spacing: 12) {
                            HStack(alignment: .bottom, spacing: 8) {
                                performanceField("Заголовок секции", text: project.sections[index].label)
                                Button("Удалить", systemImage: "trash", role: .destructive) {
                                    project.wrappedValue.sections.removeAll { $0.id == section.id }
                                }
                                .labelStyle(.iconOnly).frame(width: 48, height: 48).buttonStyle(.bordered)
                            }
                            blocksEditor("Содержимое секции", blocks: project.sections[index].blocks)
                        }
                    }
                }
                Button("Добавить секцию") {
                    project.wrappedValue.sections.append(.init(label: "Новая секция",
                        blocks: [.init(type: "paragraph", value: "")]))
                }.buttonStyle(.bordered).frame(minHeight: 48)
            }
            performanceSection("Отзывы о проекте") {
                ForEach(project.wrappedValue.reviewers) { reviewer in
                    if let index = project.wrappedValue.reviewers.firstIndex(where: { $0.id == reviewer.id }) {
                        DisclosureGroup {
                            reviewerEditor(project.reviewers[index], interaction: false) {
                                project.wrappedValue.reviewers.removeAll { $0.id == reviewer.id }
                            }
                            .padding(.top, 12)
                        } label: {
                            Text(reviewer.name.nonempty ?? "Новый отзыв").font(RollappStyle.font(18, weight: 600))
                        }
                    }
                }
                Button("Добавить отзыв") {
                    project.wrappedValue.reviewers.append(.empty(interaction: false))
                }.buttonStyle(.bordered).frame(minHeight: 48)
            }
            Button("Удалить проект", role: .destructive, action: remove)
                .buttonStyle(.bordered).frame(minHeight: 48)
        }
    }

    @ViewBuilder
    private func reviewerEditor(_ reviewer: Binding<NativePerformanceReviewer>, interaction: Bool,
                                remove: @escaping () -> Void) -> some View {
        VStack(alignment: .leading, spacing: 16) {
            performanceField("Имя", text: reviewer.name)
            performanceField("Роль", text: reviewer.role)
            performanceField("Оценка", text: reviewer.score)
            if interaction {
                blocksEditor("Комментарий", blocks: reviewer.comment)
            } else {
                blocksEditor("Положительная обратная связь", blocks: reviewer.positive)
                blocksEditor("Что можно улучшить", blocks: reviewer.improve)
            }
            Button("Удалить отзыв", role: .destructive, action: remove)
                .buttonStyle(.bordered).frame(minHeight: 48)
        }
    }

    @ViewBuilder
    private func blocksEditor(_ label: String, blocks: Binding<[NativePerformanceBlock]>) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(label).font(RollappStyle.font(16, weight: 600))
            ForEach(blocks.wrappedValue) { block in
                if let index = blocks.wrappedValue.firstIndex(where: { $0.id == block.id }) {
                    VStack(alignment: .leading, spacing: 8) {
                        HStack(spacing: 8) {
                            Picker("Тип блока", selection: blocks[index].type) {
                                Text("Абзац").tag("paragraph")
                                Text("Маркированный список").tag("unordered-list")
                                Text("Нумерованный список").tag("ordered-list")
                            }
                            .pickerStyle(.menu).frame(maxWidth: .infinity, minHeight: 48, alignment: .leading)
                            Button("Удалить блок", systemImage: "trash", role: .destructive) {
                                blocks.wrappedValue.removeAll { $0.id == block.id }
                            }
                            .labelStyle(.iconOnly).frame(width: 48, height: 48).buttonStyle(.bordered)
                        }
                        TextField(block.type == "paragraph" ? "Текст абзаца" : "Каждый пункт с новой строки",
                                  text: blocks[index].value, axis: .vertical)
                            .font(RollappStyle.font(18)).lineLimit(4...).padding(12)
                            .background(RollappStyle.card, in: RoundedRectangle(cornerRadius: 14))
                            .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(RollappStyle.border))
                    }
                }
            }
            HStack(spacing: 8) {
                Button("Абзац") { blocks.wrappedValue.append(.init(type: "paragraph", value: "")) }
                Button("Список") { blocks.wrappedValue.append(.init(type: "unordered-list", value: "")) }
            }
            .buttonStyle(.bordered).frame(minHeight: 48)
        }
    }

    @ViewBuilder
    private func performanceSection<Content: View>(_ title: String, @ViewBuilder content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 14) {
            Text(title).font(RollappStyle.font(22, weight: 650)); content()
        }
    }

    private func performanceField(_ label: String, text: Binding<String>, keyboard: UIKeyboardType = .default) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(label).font(RollappStyle.font(16, weight: 600))
            TextField("", text: text).font(RollappStyle.font(18))
                .keyboardType(keyboard).accessibilityLabel(label)
                .padding(.horizontal, 14).frame(minHeight: 48)
                .background(RollappStyle.card, in: RoundedRectangle(cornerRadius: 14))
                .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(RollappStyle.border))
        }
    }

    private func performanceText(_ label: String, text: Binding<String>, lines: Int) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(label).font(RollappStyle.font(16, weight: 600))
            TextField("", text: text, axis: .vertical).font(RollappStyle.font(18))
                .lineLimit(lines...).accessibilityLabel(label).padding(12)
                .background(RollappStyle.card, in: RoundedRectangle(cornerRadius: 14))
                .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(RollappStyle.border))
        }
    }

}
