import SwiftUI
import UniformTypeIdentifiers

private struct NativePerformanceBlock: Identifiable {
    let id = UUID()
    var type: String
    var value: String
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
}

private struct NativePerformanceProject: Identifiable {
    let id: String
    var title: String
    var sections: [NativePerformanceSection]
    var reviewers: [NativePerformanceReviewer]
}

private struct NativePerformanceCycle: Identifiable {
    let id: String
    var year: Int
    var season: String
    var projects: [NativePerformanceProject]
    var interaction: [NativePerformanceReviewer]
}

private enum NativePerformanceState { case loading, ready, failed(String) }

struct NativeCareerPerformanceScreen: View {
    @Environment(\.rollappBusinessGrant) private var grant
    @EnvironmentObject private var store: RollappStore
    @Environment(\.rollappScopeLayout) private var scope
    let endpoint: String

    @State private var state = NativePerformanceState.loading
    @State private var heading = "Перфоманс в динамике"
    @State private var description = "Архив рабочих результатов и обратной связи."
    @State private var cycles: [NativePerformanceCycle] = []
    @State private var selectedCycleID = ""
    @State private var error: String?
    @State private var saved = false
    @State private var savedDraft: Data?
    @State private var importing = false
    @State private var importNotice: String?

    var body: some View {
        Group {
            switch state {
            case .loading:
                RollappScopeScroll { ProgressView("Загружаем перфоманс…") }
            case let .failed(message):
                RollappScopeScroll {
                    ContentUnavailableView {
                        Label("Перфоманс недоступен", systemImage: "wifi.exclamationmark")
                    } description: { Text(message) } actions: {
                        Button("Повторить") { Task { await load() } }
                    }
                }
            case .ready:
                content
            }
        }
        .background(RollappStyle.background.ignoresSafeArea())
        .foregroundStyle(RollappStyle.foreground)
        .navigationTitle("Перфоманс")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            if scope == nil && grant == nil {
                ToolbarItemGroup(placement: .primaryAction) { sectionActions }
            }
        }
        .preference(key: RollappScopeDraftKey.self, value: savedDraft.map { $0 != draftData } ?? false)
        .task(id: endpoint) { await load() }
        .fileImporter(isPresented: $importing, allowedContentTypes: [.pdf]) { result in
            Task { await importPDF(result) }
        }
        .rollappError($error)
    }

    @ViewBuilder private var sectionActions: some View {
        Button("Импортировать PDF") { importing = true }
            .disabled(store.isSaving || store.isRefreshing)
        Button("Сохранить") { Task { await save() } }
            .disabled(store.isSaving || store.isRefreshing)
    }

    private var content: some View {
        RollappScopeScroll {
            if let scope, grant == nil { RollappScopeActions(layout: scope) { sectionActions } }
            VStack(alignment: .leading, spacing: 24) {
                if grant == nil {
                    performanceField("Заголовок страницы", text: $heading)
                    performanceText("Описание страницы", text: $description, height: 120)
                } else {
                    Text(heading).font(RollappStyle.font(30, weight: 600)).accessibilityAddTraits(.isHeader)
                    if !description.isEmpty { Text(description).font(RollappStyle.font(18)).textSelection(.enabled) }
                }
                if let importNotice {
                    Label(importNotice, systemImage: "doc.badge.plus")
                        .font(RollappStyle.font(16)).foregroundStyle(RollappStyle.muted)
                }

                HStack(spacing: 12) {
                    if cycles.isEmpty {
                        Text("Циклов пока нет").font(RollappStyle.font(18)).foregroundStyle(RollappStyle.muted)
                    } else {
                        Picker("Цикл", selection: $selectedCycleID) {
                            ForEach(cycles) { cycle in
                                Text("\(cycle.season) \(cycle.year)").tag(cycle.id)
                            }
                        }
                        .pickerStyle(.menu).frame(maxWidth: .infinity, minHeight: 48, alignment: .leading)
                    }
                    if grant == nil {
                        Button("Добавить цикл", systemImage: "plus") { addCycle() }
                            .labelStyle(.iconOnly).frame(width: 48, height: 48).buttonStyle(.bordered)
                    }
                }

                if let cycle = selectedCycleBinding {
                    if grant == nil { cycleEditor(cycle) }
                    else { cycleReader(cycle.wrappedValue) }
                } else {
                    ContentUnavailableView("Циклов ревью пока нет", systemImage: "chart.line.uptrend.xyaxis",
                        description: grant == nil ? Text("Добавьте цикл, проекты, результаты и обратную связь.") : nil)
                        .frame(maxWidth: .infinity).padding(.vertical, 32)
                }
                if saved {
                    Label("Перфоманс сохранён", systemImage: "checkmark.circle.fill")
                        .font(RollappStyle.font(16, weight: 600)).foregroundStyle(.green)
                }
            }
            .frame(maxWidth: 720, alignment: .leading)
            .padding(16).frame(maxWidth: .infinity)
        }
    }

    private func cycleReader(_ cycle: NativePerformanceCycle) -> some View {
        VStack(alignment: .leading, spacing: 24) {
            HStack(spacing: 12) {
                metric(cycle.projects.count, "направлений")
                metric(feedbackCount(cycle), "отзывов")
            }
            if !cycle.projects.isEmpty {
                performanceSection("Проекты") {
                    ForEach(cycle.projects) { project in
                        DisclosureGroup {
                            VStack(alignment: .leading, spacing: 16) {
                                ForEach(project.sections) { section in
                                    reportBlocks(section.label, section.blocks)
                                }
                                ForEach(project.reviewers) { reviewer in reviewReader(reviewer) }
                            }
                            .padding(.top, 12)
                        } label: {
                            Text(project.title.nonempty ?? "Проект").font(RollappStyle.font(18, weight: 600))
                        }
                        .padding(16).background(RollappStyle.card, in: RoundedRectangle(cornerRadius: 16))
                        .overlay(RoundedRectangle(cornerRadius: 16).strokeBorder(RollappStyle.border))
                    }
                }
            }
            if !cycle.interaction.isEmpty {
                performanceSection("Качество взаимодействия") {
                    ForEach(cycle.interaction) { reviewer in reviewReader(reviewer) }
                }
            }
        }
    }

    private func reviewReader(_ reviewer: NativePerformanceReviewer) -> some View {
        DisclosureGroup {
            VStack(alignment: .leading, spacing: 12) {
                let attribution = [reviewer.role, reviewer.score].filter { !$0.isEmpty }.joined(separator: " · ")
                if !attribution.isEmpty {
                    Text(attribution).font(RollappStyle.font(18)).foregroundStyle(RollappStyle.muted)
                }
                reportBlocks("Комментарий", reviewer.comment)
                reportBlocks("Положительная обратная связь", reviewer.positive)
                reportBlocks("Что можно улучшить", reviewer.improve)
            }
            .padding(.top, 8)
        } label: {
            Text(reviewer.name.nonempty ?? "Отзыв").font(RollappStyle.font(18, weight: 600))
        }
    }

    @ViewBuilder private func reportBlocks(_ label: String, _ blocks: [NativePerformanceBlock]) -> some View {
        if blocks.contains(where: { !$0.value.isEmpty }) {
            VStack(alignment: .leading, spacing: 8) {
                Text(label).font(RollappStyle.font(18, weight: 600)).accessibilityAddTraits(.isHeader)
                ForEach(blocks) { block in
                    if block.type == "paragraph" {
                        Text(block.value)
                    } else {
                        ForEach(Array(block.value.components(separatedBy: .newlines).enumerated()), id: \.offset) { index, line in
                            Text(block.type == "ordered-list" ? "\(index + 1). \(line)" : "• \(line)")
                        }
                    }
                }
            }
            .font(RollappStyle.font(18)).textSelection(.enabled)
        }
    }

    @ViewBuilder
    private func cycleEditor(_ cycle: Binding<NativePerformanceCycle>) -> some View {
        VStack(alignment: .leading, spacing: 24) {
            HStack(alignment: .bottom, spacing: 12) {
                performanceField("Название цикла", text: cycle.season)
                VStack(alignment: .leading, spacing: 8) {
                    Text("Год").font(RollappStyle.font(16, weight: 600))
                    TextField("ГГГГ", value: cycle.year, format: .number.grouping(.never))
                        .font(RollappStyle.font(18)).keyboardType(.numberPad)
                        .padding(.horizontal, 14).frame(minHeight: 48)
                        .background(RollappStyle.card, in: RoundedRectangle(cornerRadius: 14))
                        .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(RollappStyle.border))
                }
                .frame(width: 120)
            }

            HStack(spacing: 12) {
                metric(cycle.wrappedValue.projects.count, "направлений")
                metric(feedbackCount(cycle.wrappedValue), "отзывов")
            }

            performanceSection("Проекты") {
                ForEach(cycle.wrappedValue.projects) { project in
                    if let projectIndex = cycle.wrappedValue.projects.firstIndex(where: { $0.id == project.id }) {
                        DisclosureGroup {
                            projectEditor(cycle.projects[projectIndex]) {
                                cycle.wrappedValue.projects.removeAll { $0.id == project.id }
                                saved = false
                            }
                            .padding(.top, 12)
                        } label: {
                            Text(project.title.nonempty ?? "Новый проект").font(RollappStyle.font(18, weight: 600))
                        }
                        .padding(16).background(RollappStyle.card, in: RoundedRectangle(cornerRadius: 16))
                        .overlay(RoundedRectangle(cornerRadius: 16).strokeBorder(RollappStyle.border))
                    }
                }
                Button("Добавить проект", systemImage: "plus") {
                    cycle.wrappedValue.projects.append(.init(
                        id: "project-\(UUID().uuidString.lowercased())", title: "Новый проект",
                        sections: [.init(label: "Что сделано?", blocks: [.init(type: "paragraph", value: "")])],
                        reviewers: []))
                    saved = false
                }
                .buttonStyle(.bordered).frame(minHeight: 48)
            }

            performanceSection("Качество взаимодействия") {
                ForEach(cycle.wrappedValue.interaction) { reviewer in
                    if let index = cycle.wrappedValue.interaction.firstIndex(where: { $0.id == reviewer.id }) {
                        DisclosureGroup {
                            reviewerEditor(cycle.interaction[index], interaction: true) {
                                cycle.wrappedValue.interaction.removeAll { $0.id == reviewer.id }
                                saved = false
                            }
                            .padding(.top, 12)
                        } label: {
                            Text(reviewer.name.nonempty ?? "Новый отзыв").font(RollappStyle.font(18, weight: 600))
                        }
                        .padding(16).background(RollappStyle.card, in: RoundedRectangle(cornerRadius: 16))
                        .overlay(RoundedRectangle(cornerRadius: 16).strokeBorder(RollappStyle.border))
                    }
                }
                Button("Добавить отзыв", systemImage: "plus") {
                    cycle.wrappedValue.interaction.append(Self.emptyReviewer(interaction: true)); saved = false
                }
                .buttonStyle(.bordered).frame(minHeight: 48)
            }

            Button("Удалить цикл", systemImage: "trash", role: .destructive) {
                cycles.removeAll { $0.id == cycle.wrappedValue.id }
                selectedCycleID = cycles.first?.id ?? ""
                saved = false
            }
            .buttonStyle(.bordered).frame(minHeight: 48)
        }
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
                                    project.wrappedValue.sections.removeAll { $0.id == section.id }; saved = false
                                }
                                .labelStyle(.iconOnly).frame(width: 48, height: 48).buttonStyle(.bordered)
                            }
                            blocksEditor("Содержимое секции", blocks: project.sections[index].blocks)
                        }
                    }
                }
                Button("Добавить секцию", systemImage: "plus") {
                    project.wrappedValue.sections.append(.init(label: "Новая секция",
                        blocks: [.init(type: "paragraph", value: "")]))
                    saved = false
                }.buttonStyle(.bordered).frame(minHeight: 48)
            }
            performanceSection("Отзывы о проекте") {
                ForEach(project.wrappedValue.reviewers) { reviewer in
                    if let index = project.wrappedValue.reviewers.firstIndex(where: { $0.id == reviewer.id }) {
                        DisclosureGroup {
                            reviewerEditor(project.reviewers[index], interaction: false) {
                                project.wrappedValue.reviewers.removeAll { $0.id == reviewer.id }; saved = false
                            }
                            .padding(.top, 12)
                        } label: {
                            Text(reviewer.name.nonempty ?? "Новый отзыв").font(RollappStyle.font(18, weight: 600))
                        }
                    }
                }
                Button("Добавить отзыв", systemImage: "plus") {
                    project.wrappedValue.reviewers.append(Self.emptyReviewer(interaction: false)); saved = false
                }.buttonStyle(.bordered).frame(minHeight: 48)
            }
            Button("Удалить проект", systemImage: "trash", role: .destructive, action: remove)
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
            Button("Удалить отзыв", systemImage: "trash", role: .destructive, action: remove)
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
                                blocks.wrappedValue.removeAll { $0.id == block.id }; saved = false
                            }
                            .labelStyle(.iconOnly).frame(width: 48, height: 48).buttonStyle(.bordered)
                        }
                        TextEditor(text: blocks[index].value)
                            .font(RollappStyle.font(18)).scrollContentBackground(.hidden)
                            .padding(10).frame(minHeight: 120)
                            .background(RollappStyle.card, in: RoundedRectangle(cornerRadius: 14))
                            .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(RollappStyle.border))
                    }
                }
            }
            HStack(spacing: 8) {
                Button("Абзац") { blocks.wrappedValue.append(.init(type: "paragraph", value: "")); saved = false }
                Button("Список") { blocks.wrappedValue.append(.init(type: "unordered-list", value: "")); saved = false }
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

    private func performanceField(_ label: String, text: Binding<String>) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(label).font(RollappStyle.font(16, weight: 600))
            TextField("", text: text).font(RollappStyle.font(18))
                .padding(.horizontal, 14).frame(minHeight: 48)
                .background(RollappStyle.card, in: RoundedRectangle(cornerRadius: 14))
                .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(RollappStyle.border))
        }
    }

    private func performanceText(_ label: String, text: Binding<String>, height: CGFloat) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(label).font(RollappStyle.font(16, weight: 600))
            TextEditor(text: text).font(RollappStyle.font(18)).scrollContentBackground(.hidden)
                .padding(10).frame(minHeight: height)
                .background(RollappStyle.card, in: RoundedRectangle(cornerRadius: 14))
                .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(RollappStyle.border))
        }
    }

    private func metric(_ value: Int, _ label: String) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text("\(value)").font(RollappStyle.font(26, weight: 650)).monospacedDigit()
            Text(label).font(RollappStyle.font(14)).foregroundStyle(RollappStyle.muted)
        }
        .frame(maxWidth: .infinity, alignment: .leading).padding(16)
        .background(RollappStyle.card, in: RoundedRectangle(cornerRadius: 16))
        .overlay(RoundedRectangle(cornerRadius: 16).strokeBorder(RollappStyle.border))
    }

    private var selectedCycleBinding: Binding<NativePerformanceCycle>? {
        guard let index = cycles.firstIndex(where: { $0.id == selectedCycleID }) else { return nil }
        return $cycles[index]
    }

    private func feedbackCount(_ cycle: NativePerformanceCycle) -> Int {
        cycle.interaction.count + cycle.projects.reduce(0) { $0 + $1.reviewers.count }
    }

    private func addCycle() {
        let year = Calendar.current.component(.year, from: Date())
        let id = "cycle-\(UUID().uuidString.lowercased())"
        cycles.insert(.init(id: id, year: year, season: "Новый цикл", projects: [], interaction: []), at: 0)
        selectedCycleID = id; saved = false
    }

    private static func emptyReviewer(interaction: Bool) -> NativePerformanceReviewer {
        .init(name: "", role: "", score: "", positive: interaction ? [] : [.init(type: "paragraph", value: "")],
              improve: [], comment: interaction ? [.init(type: "paragraph", value: "")] : [])
    }

    private func load() async {
        state = .loading
        do {
            let data = try await store.nativeData(path: grant?.scopedPath(endpoint) ?? endpoint)
            try Task.checkCancellation()
            guard let root = try JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let content = root["content"] as? [String: Any] else {
                throw RollappAPIError.invalidResponse
            }
            heading = Self.text(content["heading"]).nonempty ?? "Перфоманс в динамике"
            description = Self.text(content["description"])
            cycles = ((content["cycles"] as? [[String: Any]]) ?? []).compactMap(Self.cycle)
            selectedCycleID = cycles.first?.id ?? ""
            savedDraft = draftData
            state = .ready
        } catch is CancellationError { return }
        catch { state = .failed(error.localizedDescription) }
    }

    private var writePayload: [String: Any] {
        return [
            "heading": heading.trimmed, "description": description.trimmed,
            "cycles": cycles.map(Self.cycleObject),
        ]
    }

    private var draftData: Data? {
        try? JSONSerialization.data(withJSONObject: writePayload, options: .sortedKeys)
    }

    private func save() async {
        guard grant == nil else { return }
        let content = writePayload
        let submitted = try? JSONSerialization.data(withJSONObject: content, options: .sortedKeys)
        do {
            _ = try await store.nativeJSON(path: endpoint, method: "PATCH", object: ["content": content])
            savedDraft = submitted
            saved = true
        } catch { self.error = error.localizedDescription }
    }

    private func importPDF(_ result: Result<URL, Error>) async {
        guard grant == nil else { return }
        do {
            let imported = try Self.readPDF(try result.get())
            let data = try await store.uploadPDF(path: "/api/career/performance/import-pdf",
                                                 data: imported.data, filename: imported.filename)
            guard let root = try JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let row = root["cycle"] as? [String: Any], let cycle = Self.cycle(row) else {
                throw RollappAPIError.invalidResponse
            }
            cycles.removeAll { $0.id == cycle.id }
            cycles.insert(cycle, at: 0)
            selectedCycleID = cycle.id
            saved = false
            let warnings = (root["warnings"] as? [String] ?? []).filter { !$0.trimmed.isEmpty }
            importNotice = warnings.isEmpty
                ? "«\(imported.filename)» импортирован. Проверьте цикл и сохраните изменения."
                : "PDF импортирован с замечаниями: \(warnings.joined(separator: " · "))"
        } catch { self.error = error.localizedDescription }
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

    private static func cycle(_ row: [String: Any]) -> NativePerformanceCycle? {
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
            let content = type == "paragraph" ? text(row["text"])
                : ((row["items"] as? [String]) ?? []).joined(separator: "\n")
            return .init(type: type, value: content)
        }
    }

    private static func cycleObject(_ cycle: NativePerformanceCycle) -> [String: Any] {
        ["id": cycle.id, "year": cycle.year, "season": cycle.season.trimmed,
         "projects": cycle.projects.map(projectObject),
         "interaction": cycle.interaction.map { reviewerObject($0, interaction: true) }]
    }

    private static func projectObject(_ project: NativePerformanceProject) -> [String: Any] {
        ["id": project.id, "title": project.title.trimmed,
         "sections": project.sections.map { ["label": $0.label.trimmed, "blocks": $0.blocks.map(blockObject)] },
         "reviewers": project.reviewers.map { reviewerObject($0, interaction: false) }]
    }

    private static func reviewerObject(_ reviewer: NativePerformanceReviewer, interaction: Bool) -> [String: Any] {
        var value: [String: Any] = ["name": reviewer.name.trimmed, "role": reviewer.role.trimmed,
                                    "score": reviewer.score.trimmed]
        if interaction { value["comment"] = reviewer.comment.map(blockObject) }
        else {
            value["positive"] = reviewer.positive.map(blockObject)
            value["improve"] = reviewer.improve.map(blockObject)
        }
        return value
    }

    private static func blockObject(_ block: NativePerformanceBlock) -> [String: Any] {
        if block.type == "paragraph" { return ["type": "paragraph", "text": block.value] }
        return ["type": block.type, "items": block.value.components(separatedBy: .newlines)]
    }

    private static func text(_ value: Any?) -> String { value as? String ?? "" }
}
