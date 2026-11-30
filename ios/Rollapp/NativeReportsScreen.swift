import PDFKit
import SwiftUI
import UniformTypeIdentifiers

struct NativePDFDocument: Identifiable {
    let id = UUID()
    let title: String
    let data: Data
}

struct NativePDFViewer: View {
    @Environment(\.dismiss) private var dismiss
    let document: NativePDFDocument

    var body: some View {
        NavigationStack {
            NativePDFView(data: document.data)
                .background(RollappStyle.background.ignoresSafeArea())
                .navigationTitle(document.title)
                .navigationBarTitleDisplayMode(.inline)
                .toolbarBackground(.hidden, for: .navigationBar)
                .toolbar {
                    ToolbarItem(placement: .confirmationAction) {
                        Button("Готово") { dismiss() }
                    }
                }
        }
        .preferredColorScheme(.dark)
    }
}

struct NativePDFView: UIViewRepresentable {
    let data: Data

    final class Coordinator: NSObject, PDFViewDelegate {
        var displayedData: Data?

        func pdfViewWillClick(onLink sender: PDFView, with url: URL) {}
    }

    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeUIView(context: Context) -> PDFView {
        let view = PDFView()
        view.delegate = context.coordinator
        view.autoScales = true
        view.displayMode = .singlePageContinuous
        view.displayDirection = .vertical
        view.backgroundColor = UIColor(RollappStyle.background)
        return view
    }

    func updateUIView(_ view: PDFView, context: Context) {
        guard context.coordinator.displayedData != data else { return }
        context.coordinator.displayedData = data
        let document = PDFDocument(data: data)
        if let document {
            for index in 0..<document.pageCount {
                guard let page = document.page(at: index) else { continue }
                for annotation in page.annotations where annotation.action != nil {
                    annotation.action = nil
                }
            }
        }
        view.document = document
    }
}

enum NativeReportFile {
    static func string(_ value: Any?) -> String {
        if let value = value as? String { return value }
        if let value = value as? NSNumber { return value.stringValue }
        return ""
    }

    static func validatedPDFPath(_ value: Any?) -> String? {
        guard let path = value as? String, path.hasPrefix("/api/"), !path.contains("#") else { return nil }
        return path
    }

    static func validID(_ value: String) -> Bool {
        value.range(of: #"^[A-Za-z0-9_-]{1,200}$"#, options: .regularExpression) != nil
    }

    static func readPDF(_ url: URL) throws -> (data: Data, filename: String) {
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
        return (data, values.name ?? "Документ.pdf")
    }
}

private struct NativeIdentityTest: Identifiable {
    let id: String
    var title: String
    let builtin: Bool
}

private struct NativeIdentityFile: Identifiable {
    let id: String
    let filename: String
    let size: Int
    let pdfPath: String?
}

private struct NativeReportLine: Identifiable {
    let id = UUID()
    let title: String
    let value: String?
    let level: Int
}

private struct NativeIdentityReportPayload {
    let mode: String
    let title: String
    let files: [NativeIdentityFile]
    let lines: [NativeReportLine]
}

struct NativeIdentityReportsScreen: View {
    @EnvironmentObject private var store: RollappStore
    @Environment(\.rollappScopeLayout) private var scope
    @Environment(\.rollappBusinessGrant) private var grant
    @State private var tests: [NativeIdentityTest] = [
        .init(id: "gallup", title: "Gallup", builtin: true),
        .init(id: "hogan", title: "Hogan", builtin: true),
    ]
    @State private var selectedID = "gallup"
    @State private var payload: NativeIdentityReportPayload?
    @State private var loading = true
    @State private var importing = false
    @State private var editor: NativeIdentityTest?
    @State private var creating = false
    @State private var pdf: NativePDFDocument?
    @State private var error: String?
    @State private var deleteTestConfirmation = false

    init(initialReport: String? = nil) {
        if let initialReport { _selectedID = State(initialValue: initialReport) }
    }

    private var selectedTest: NativeIdentityTest? { tests.first(where: { $0.id == selectedID }) }

    var body: some View {
        Group {
            if loading { RollappScopeScroll { ProgressView("Загружаем отчёт…") } }
            else { content }
        }
        .background(RollappStyle.background.ignoresSafeArea())
        .foregroundStyle(RollappStyle.foreground)
        .navigationTitle(grant?.title ?? "Тесты")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            if scope == nil && grant == nil {
                ToolbarItemGroup(placement: .primaryAction) { sectionActions }
            }
        }
        .task { await loadTests() }
        .task(id: selectedID) { await loadReport() }
        .fileImporter(isPresented: $importing, allowedContentTypes: [.pdf]) { result in
            Task { await importPDF(result) }
        }
        .sheet(item: $pdf) { NativePDFViewer(document: $0) }
        .sheet(item: $editor) { test in
            NativeIdentityTestEditor(test: test) { title in await saveTest(test, title: title) }
        }
        .sheet(isPresented: $creating) {
            NativeIdentityTestEditor(test: nil) { title in await createTest(title: title) }
        }
        .confirmationDialog("Удалить тест?", isPresented: $deleteTestConfirmation, titleVisibility: .visible) {
            Button("Удалить", role: .destructive) { Task { await removeTest() } }
            Button("Отмена", role: .cancel) {}
        } message: { Text("Все загруженные PDF и результаты этого теста будут удалены.") }
        .rollappError($error)
    }

    private var sectionActions: some View {
        Menu("Действия") {
            Button("Загрузить PDF", systemImage: "doc.badge.plus") { importing = true }
                .disabled((payload?.files.count ?? 0) >= 8)
            Button("Добавить тест", systemImage: "plus.rectangle") { creating = true }
            if let test = selectedTest, !test.builtin {
                Button("Переименовать", systemImage: "pencil") { editor = test }
                Button("Удалить тест", systemImage: "trash", role: .destructive) { deleteTestConfirmation = true }
            }
        }
        .disabled(store.isSaving || store.isRefreshing)
    }

    private var content: some View {
        RollappScopeScroll {
            if let scope, grant == nil { RollappScopeActions(layout: scope) { sectionActions } }
            LazyVStack(alignment: .leading, spacing: 20) {
                if grant == nil {
                    ScrollView(.horizontal) {
                        HStack(spacing: 8) {
                            ForEach(tests) { test in
                                Button(test.title) { selectedID = test.id }
                                    .font(RollappStyle.font(18, weight: 600)).padding(.horizontal, 20)
                                    .frame(minHeight: 48)
                                    .background(selectedID == test.id ? RollappStyle.secondary : RollappStyle.card, in: Capsule())
                                    .overlay(Capsule().strokeBorder(RollappStyle.border)).buttonStyle(.plain)
                            }
                        }.padding(.horizontal, 16)
                    }.scrollIndicators(.hidden)
                }

                if let payload {
                    VStack(alignment: .leading, spacing: 18) {
                        Text(payload.title.nonempty ?? selectedTest?.title ?? "Отчёт")
                            .font(RollappStyle.font(30, weight: 720))
                        if payload.mode == "default" || payload.mode == "empty" {
                            ContentUnavailableView("Страница пока пустая", systemImage: "doc.badge.plus",
                                description: grant == nil ? Text("Загрузите один или несколько PDF — здесь появится извлечённое содержимое.") : nil)
                                .frame(maxWidth: .infinity).padding(.vertical, 24)
                        } else {
                            ForEach(payload.lines) { line in
                                VStack(alignment: .leading, spacing: 4) {
                                    Text(line.title).font(RollappStyle.font(line.level == 0 ? 22 : 17,
                                                                           weight: line.level <= 1 ? 650 : 500))
                                    if let value = line.value?.nonempty {
                                        Text(value).font(RollappStyle.font(17)).foregroundStyle(RollappStyle.muted)
                                    }
                                }
                                .padding(.leading, CGFloat(min(line.level, 3)) * 10)
                            }
                        }
                        if !payload.files.isEmpty {
                            Text("Исходные PDF").font(RollappStyle.font(22, weight: 650))
                            ForEach(payload.files) { file in
                                HStack(spacing: 12) {
                                    Image(systemName: "doc.richtext").frame(width: 40, height: 40)
                                    VStack(alignment: .leading) {
                                        Text(file.filename).font(RollappStyle.font(16, weight: 600)).lineLimit(2)
                                        Text(ByteCountFormatter.string(fromByteCount: Int64(file.size), countStyle: .file))
                                            .font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
                                    }
                                    Spacer()
                                    if grant == nil || file.pdfPath != nil {
                                        Menu {
                                            if file.pdfPath != nil {
                                                Button("Открыть", systemImage: "doc.text.magnifyingglass") { Task { await openPDF(file) } }
                                            }
                                            if grant == nil {
                                                Button("Удалить PDF", systemImage: "trash", role: .destructive) {
                                                    Task { await removeFile(file) }
                                                }
                                            }
                                        } label: { Image(systemName: "ellipsis").frame(width: 48, height: 48) }
                                    }
                                }
                                .padding(12).background(RollappStyle.card, in: RoundedRectangle(cornerRadius: 16))
                                .overlay(RoundedRectangle(cornerRadius: 16).strokeBorder(RollappStyle.border))
                            }
                        }
                    }
                    .frame(maxWidth: 820, alignment: .leading).padding(.horizontal, 16).frame(maxWidth: .infinity)
                }
            }.padding(.vertical, 16)
        }
        .refreshable { await loadTests(); await loadReport() }
    }

    private func loadTests() async {
        guard grant == nil else { return }
        do {
            let data = try await store.nativeData(path: "/api/identity/reports")
            guard let root = try JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let rows = root["tests"] as? [[String: Any]] else { throw RollappAPIError.invalidResponse }
            tests = Array(tests.prefix(2)) + rows.compactMap { row in
                guard let id = row["id"] as? String, Self.validSection(id) else { return nil }
                return .init(id: id, title: NativeReportFile.string(row["title"]).nonempty ?? "Тест", builtin: false)
            }
            if !tests.contains(where: { $0.id == selectedID }) { selectedID = "gallup" }
        } catch { self.error = error.localizedDescription }
    }

    private func loadReport() async {
        guard Self.validSection(selectedID), grant == nil || grant?.section == selectedID else { return }
        loading = true
        defer { loading = false }
        do {
            let endpoint = "/api/identity/reports/\(selectedID)"
            payload = try Self.parsePayload(try await store.nativeData(path: grant?.scopedPath(endpoint) ?? endpoint))
        }
        catch { self.error = error.localizedDescription }
    }

    private func importPDF(_ result: Result<URL, Error>) async {
        guard grant == nil else { return }
        guard Self.validSection(selectedID) else { return }
        do {
            let file = try NativeReportFile.readPDF(try result.get())
            payload = try Self.parsePayload(try await store.uploadPDF(path: "/api/identity/reports/\(selectedID)/files",
                                                                      data: file.data, filename: file.filename))
        } catch { self.error = error.localizedDescription }
    }

    private func openPDF(_ file: NativeIdentityFile) async {
        guard let path = file.pdfPath else { return }
        do {
            let downloaded = try await store.downloadPDF(path: path)
            pdf = .init(title: downloaded.filename, data: downloaded.data)
        } catch { self.error = error.localizedDescription }
    }

    private func removeFile(_ file: NativeIdentityFile) async {
        guard grant == nil, Self.validSection(selectedID), NativeReportFile.validID(file.id) else { return }
        do {
            payload = try Self.parsePayload(try await store.nativeJSON(
                path: "/api/identity/reports/\(selectedID)/files/\(file.id)", method: "DELETE", object: nil))
        } catch { self.error = error.localizedDescription }
    }

    private func createTest(title: String) async -> Bool {
        do {
            let data = try await store.nativeJSON(path: "/api/identity/reports", method: "POST", object: ["title": title])
            guard let root = try JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let test = root["test"] as? [String: Any], let id = test["id"] as? String,
                  Self.validSection(id) else { throw RollappAPIError.invalidResponse }
            tests.append(.init(id: id, title: title, builtin: false)); selectedID = id; creating = false
            return true
        } catch { self.error = error.localizedDescription; return false }
    }

    private func saveTest(_ test: NativeIdentityTest, title: String) async -> Bool {
        guard Self.validSection(test.id) else { return false }
        do {
            _ = try await store.nativeJSON(path: "/api/identity/reports/\(test.id)", method: "PATCH", object: ["title": title])
            if let index = tests.firstIndex(where: { $0.id == test.id }) { tests[index].title = title }
            editor = nil
            return true
        } catch { self.error = error.localizedDescription; return false }
    }

    private func removeTest() async {
        guard let test = selectedTest, !test.builtin, Self.validSection(test.id) else { return }
        do {
            _ = try await store.nativeJSON(path: "/api/identity/reports/\(test.id)/test", method: "DELETE", object: nil)
            tests.removeAll { $0.id == test.id }; selectedID = "gallup"
        } catch { self.error = error.localizedDescription }
    }

    private static func parsePayload(_ data: Data) throws -> NativeIdentityReportPayload {
        guard let root = try JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            throw RollappAPIError.invalidResponse
        }
        let files = (root["files"] as? [[String: Any]] ?? []).compactMap { file -> NativeIdentityFile? in
            guard let id = file["id"] as? String else { return nil }
            return .init(id: id, filename: NativeReportFile.string(file["filename"]).nonempty ?? "Документ.pdf",
                         size: (file["sizeBytes"] as? NSNumber)?.intValue ?? 0,
                         pdfPath: NativeReportFile.validatedPDFPath(file["pdfUrl"]))
        }
        let report = root["report"] as? [String: Any]
        let title = NativeReportFile.string(root["title"]).nonempty
            ?? NativeReportFile.string(report?["title"])
        return .init(mode: NativeReportFile.string(root["mode"]), title: title,
                     files: files, lines: flatten(report, label: nil, level: 0))
    }

    private static func flatten(_ value: Any?, label: String?, level: Int) -> [NativeReportLine] {
        if let object = value as? [String: Any] {
            return object.keys.sorted().flatMap { key in
                let child = object[key]
                guard !["id", "title", "layout", "documents"].contains(key) else {
                    if key == "documents" { return flatten(child, label: "Содержание", level: level) }
                    return []
                }
                return flatten(child, label: humanize(key), level: level)
            }
        }
        if let array = value as? [Any] {
            if array.allSatisfy({ $0 is String || $0 is NSNumber }) {
                let joined = array.map(NativeReportFile.string).filter { !$0.isEmpty }.joined(separator: " · ")
                return joined.isEmpty ? [] : [.init(title: label ?? "Значения", value: joined, level: level)]
            }
            return array.enumerated().flatMap { index, item in flatten(item, label: label ?? "Раздел \(index + 1)", level: level + 1) }
        }
        let rendered = NativeReportFile.string(value)
        return rendered.isEmpty ? [] : [.init(title: label ?? "Значение", value: rendered, level: level)]
    }

    private static func humanize(_ key: String) -> String {
        let labels = ["person": "Участник", "dateLabel": "Дата", "description": "Описание", "stats": "Состав профиля",
                      "rawLines": "Текст документа", "filename": "Файл", "name": "Название", "score": "Результат",
                      "label": "Показатель", "value": "Значение", "text": "Текст", "rows": "Показатели"]
        return labels[key] ?? key.replacingOccurrences(of: "_", with: " ").capitalized
    }

    static func validSection(_ value: String) -> Bool {
        value == "gallup" || value == "hogan"
            || value.range(of: #"^custom-[0-9a-f-]{36}$"#, options: .regularExpression) != nil
    }
}

private struct NativeIdentityTestEditor: View {
    @Environment(\.dismiss) private var dismiss
    let test: NativeIdentityTest?
    let save: (String) async -> Bool
    @State private var title: String
    @State private var saving = false

    init(test: NativeIdentityTest?, save: @escaping (String) async -> Bool) {
        self.test = test; self.save = save
        _title = State(initialValue: test?.title ?? "")
    }

    var body: some View {
        NavigationStack {
            Form {
                TextField("Название теста", text: $title).font(RollappStyle.font(18))
            }
            .scrollContentBackground(.hidden).background(RollappStyle.background)
            .navigationTitle(test == nil ? "Новый тест" : "Название теста")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Отмена") { dismiss() }.disabled(saving) }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Сохранить") {
                        saving = true
                        Task { if await save(title.trimmed) { dismiss() }; saving = false }
                    }
                    .disabled(title.trimmed.isEmpty || title.trimmed.count > 80 || saving)
                }
            }
        }
        .preferredColorScheme(.dark)
    }
}
