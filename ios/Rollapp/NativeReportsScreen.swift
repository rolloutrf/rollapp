import PDFKit
import SwiftUI
import UniformTypeIdentifiers

private struct NativePDFDocument: Identifiable {
    let id = UUID()
    let title: String
    let data: Data
}

private struct NativePDFViewer: View {
    @Environment(\.dismiss) private var dismiss
    let document: NativePDFDocument

    var body: some View {
        NavigationStack {
            NativePDFView(data: document.data)
                .background(RollappStyle.background.ignoresSafeArea())
                .navigationTitle(document.title)
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .confirmationAction) {
                        Button("Готово") { dismiss() }
                    }
                }
        }
        .preferredColorScheme(.dark)
    }
}

private struct NativePDFView: UIViewRepresentable {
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

private struct NativeLabResult: Identifiable {
    let id: String
    let date: String
    let dateLabel: String
    let laboratories: [String]
    let groups: [NativeLabGroup]
    let pdfPath: String?
}

private struct NativeLabGroup: Identifiable {
    let id: String
    let title: String
    let items: [NativeLabItem]
}

private struct NativeLabItem: Identifiable {
    let id = UUID()
    let name: String
    let code: String
    let value: String
    let unit: String
    let reference: String
    let status: String
    let note: String
}

struct NativeLabResultsScreen: View {
    @EnvironmentObject private var store: RollappStore
    @State private var reports: [NativeLabResult] = []
    @State private var selectedID = ""
    @State private var loading = true
    @State private var importing = false
    @State private var pdf: NativePDFDocument?
    @State private var error: String?
    @State private var confirmDelete = false

    private var selected: NativeLabResult? {
        reports.first(where: { $0.id == selectedID }) ?? reports.first
    }

    var body: some View {
        Group {
            if loading {
                ProgressView("Загружаем анализы…")
            } else if reports.isEmpty {
                ContentUnavailableView {
                    Label("Анализов пока нет", systemImage: "cross.case")
                } description: {
                    Text("Добавьте PDF, чтобы показатели появились здесь.")
                } actions: {
                    Button("Добавить анализ", systemImage: "doc.badge.plus") { importing = true }
                        .buttonStyle(.borderedProminent)
                }
            } else {
                reportContent
            }
        }
        .background(RollappStyle.background.ignoresSafeArea())
        .foregroundStyle(RollappStyle.foreground)
        .navigationTitle("Анализы")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                Button("Добавить", systemImage: "plus") { importing = true }
                    .disabled(store.isSaving || store.isRefreshing)
            }
        }
        .task { await load() }
        .fileImporter(isPresented: $importing, allowedContentTypes: [.pdf]) { result in
            Task { await importPDF(result) }
        }
        .sheet(item: $pdf) { NativePDFViewer(document: $0) }
        .confirmationDialog("Удалить анализ?", isPresented: $confirmDelete, titleVisibility: .visible) {
            Button("Удалить", role: .destructive) { Task { await removeSelected() } }
            Button("Отмена", role: .cancel) {}
        } message: {
            Text("PDF и извлечённые показатели будут удалены из истории.")
        }
        .rollappError($error)
    }

    private var reportContent: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 20) {
                ScrollView(.horizontal) {
                    HStack(spacing: 8) {
                        ForEach(reports) { report in
                            Button { selectedID = report.id } label: {
                                VStack(alignment: .leading, spacing: 5) {
                                    Text(report.dateLabel).font(RollappStyle.font(18, weight: 650))
                                    Text(report.laboratories.joined(separator: " · ").nonempty ?? "Лаборатория не указана")
                                        .font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted).lineLimit(2)
                                }
                                .frame(width: 150, alignment: .leading)
                                .frame(minHeight: 84, alignment: .leading)
                                .padding(14)
                                .background(selectedID == report.id ? RollappStyle.secondary : RollappStyle.card,
                                            in: RoundedRectangle(cornerRadius: 18))
                                .overlay(RoundedRectangle(cornerRadius: 18).strokeBorder(RollappStyle.border))
                            }
                            .buttonStyle(.plain)
                        }
                    }
                    .padding(.horizontal, 16)
                }
                .scrollIndicators(.hidden)

                if let report = selected {
                    VStack(alignment: .leading, spacing: 12) {
                        HStack(alignment: .firstTextBaseline) {
                            Text(report.dateLabel).font(RollappStyle.font(30, weight: 720))
                            Spacer()
                            Menu {
                                if report.pdfPath != nil {
                                    Button("Открыть исходный PDF", systemImage: "doc.richtext") {
                                        Task { await openPDF(report) }
                                    }
                                }
                                Button("Удалить анализ", systemImage: "trash", role: .destructive) {
                                    confirmDelete = true
                                }
                            } label: {
                                Image(systemName: "ellipsis").frame(width: 48, height: 48)
                            }
                        }
                        ForEach(report.groups) { group in
                            DisclosureGroup {
                                LazyVGrid(columns: [GridItem(.adaptive(minimum: 250), spacing: 8)], spacing: 8) {
                                    ForEach(group.items) { item in labCard(item) }
                                }
                                .padding(.top, 8)
                            } label: {
                                Text(group.title).font(RollappStyle.font(22, weight: 650))
                            }
                            .tint(RollappStyle.foreground)
                            .padding(16)
                            .background(RollappStyle.card, in: RoundedRectangle(cornerRadius: 18))
                            .overlay(RoundedRectangle(cornerRadius: 18).strokeBorder(RollappStyle.border))
                        }
                    }
                    .frame(maxWidth: 840, alignment: .leading)
                    .padding(.horizontal, 16).frame(maxWidth: .infinity)
                }
            }
            .padding(.vertical, 16)
        }
        .refreshable { await load() }
    }

    private func labCard(_ item: NativeLabItem) -> some View {
        let attention = item.status == "low" || item.status == "high"
        return VStack(alignment: .leading, spacing: 9) {
            HStack(alignment: .firstTextBaseline) {
                Text(item.name).font(RollappStyle.font(16, weight: 650))
                Spacer()
                if !item.code.isEmpty { Text(item.code).font(RollappStyle.font(12)).foregroundStyle(RollappStyle.muted) }
            }
            HStack(alignment: .firstTextBaseline, spacing: 5) {
                Text(item.value).font(RollappStyle.font(24, weight: 650)).monospacedDigit()
                Text(item.unit).font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
            }
            Text(item.reference.isEmpty ? "Референс не указан" : "Референс: \(item.reference)")
                .font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
            Text(Self.statusLabel(item.status))
                .font(RollappStyle.font(13, weight: 650))
                .padding(.horizontal, 10).frame(minHeight: 28)
                .background(attention ? Color.red.opacity(0.18) : RollappStyle.secondary, in: Capsule())
            if !item.note.isEmpty { Text(item.note).font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted) }
        }
        .padding(14).frame(maxWidth: .infinity, alignment: .leading)
        .background(attention ? Color.red.opacity(0.05) : RollappStyle.background,
                    in: RoundedRectangle(cornerRadius: 14))
        .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(attention ? Color.red.opacity(0.3) : RollappStyle.border))
    }

    private func load() async {
        loading = true
        defer { loading = false }
        do {
            reports = try Self.parseReports(try await store.nativeData(path: "/api/health/lab-results"))
            if !reports.contains(where: { $0.id == selectedID }) { selectedID = reports.first?.id ?? "" }
        } catch { self.error = error.localizedDescription }
    }

    private func importPDF(_ result: Result<URL, Error>) async {
        do {
            let url = try result.get()
            let imported = try Self.readPDF(url)
            reports = try Self.parseReports(try await store.uploadPDF(path: "/api/health/lab-results/uploads",
                                                                       data: imported.data, filename: imported.filename))
            selectedID = reports.first?.id ?? ""
        } catch { self.error = error.localizedDescription }
    }

    private func openPDF(_ report: NativeLabResult) async {
        guard let path = report.pdfPath else { return }
        do {
            let file = try await store.downloadPDF(path: path)
            pdf = .init(title: file.filename, data: file.data)
        } catch { self.error = error.localizedDescription }
    }

    private func removeSelected() async {
        guard let report = selected, Self.validID(report.id) else { return }
        do {
            reports = try Self.parseReports(try await store.nativeJSON(path: "/api/health/lab-results/\(report.id)",
                                                                        method: "DELETE", object: nil))
            selectedID = reports.first?.id ?? ""
        } catch { self.error = error.localizedDescription }
    }

    private static func parseReports(_ data: Data) throws -> [NativeLabResult] {
        guard let root = try JSONSerialization.jsonObject(with: data) as? [String: Any],
              let rows = root["reports"] as? [[String: Any]] else { throw RollappAPIError.invalidResponse }
        return rows.compactMap { row in
            guard let id = string(row["id"]).nonempty else { return nil }
            let source = row["source"] as? [String: Any]
            let groups = (row["groups"] as? [[String: Any]] ?? []).enumerated().map { index, group in
                let items = (group["items"] as? [[String: Any]] ?? []).compactMap { item -> NativeLabItem? in
                    let result = (item["variants"] as? [[String: Any]])?.first ?? item
                    guard let name = string(item["name"]).nonempty else { return nil }
                    return .init(name: name, code: string(item["code"]), value: string(result["value"]),
                                 unit: string(result["unit"]), reference: string(result["reference"]),
                                 status: string(result["status"]),
                                 note: [string(result["secondary"]), string(result["note"])].filter { !$0.isEmpty }.joined(separator: " · "))
                }
                return NativeLabGroup(id: string(group["id"]).nonempty ?? "group-\(index)",
                                      title: string(group["title"]).nonempty ?? "Показатели", items: items)
            }
            let laboratories = (row["labs"] as? [Any])?.map(string).filter { !$0.isEmpty }
                ?? [string(row["lab"])].filter { !$0.isEmpty }
            return .init(id: id, date: string(row["date"]),
                         dateLabel: string(row["dateLabel"]).nonempty ?? string(row["date"]),
                         laboratories: laboratories, groups: groups,
                         pdfPath: validatedPDFPath(source?["pdfUrl"]))
        }
        .sorted { $0.date > $1.date }
    }

    private static func statusLabel(_ value: String) -> String {
        switch value { case "normal": "В норме"; case "low": "Ниже нормы"; case "high": "Выше нормы"; default: "Определено" }
    }

    fileprivate static func string(_ value: Any?) -> String {
        if let value = value as? String { return value }
        if let value = value as? NSNumber { return value.stringValue }
        return ""
    }

    fileprivate static func validatedPDFPath(_ value: Any?) -> String? {
        guard let path = value as? String, path.hasPrefix("/api/"), !path.contains("#") else { return nil }
        return path
    }

    fileprivate static func validID(_ value: String) -> Bool {
        value.range(of: #"^[A-Za-z0-9_-]{1,200}$"#, options: .regularExpression) != nil
    }

    fileprivate static func readPDF(_ url: URL) throws -> (data: Data, filename: String) {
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

    private var selectedTest: NativeIdentityTest? { tests.first(where: { $0.id == selectedID }) }

    var body: some View {
        Group {
            if loading { ProgressView("Загружаем отчёт…") }
            else { content }
        }
        .background(RollappStyle.background.ignoresSafeArea())
        .foregroundStyle(RollappStyle.foreground)
        .navigationTitle("Тесты")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                Menu {
                    Button("Загрузить PDF", systemImage: "doc.badge.plus") { importing = true }
                        .disabled((payload?.files.count ?? 0) >= 8)
                    Button("Добавить тест", systemImage: "plus.rectangle") { creating = true }
                    if let test = selectedTest, !test.builtin {
                        Button("Переименовать", systemImage: "pencil") { editor = test }
                        Button("Удалить тест", systemImage: "trash", role: .destructive) {
                            deleteTestConfirmation = true
                        }
                    }
                } label: { Image(systemName: "ellipsis.circle").frame(width: 48, height: 48) }
                .disabled(store.isSaving || store.isRefreshing)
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

    private var content: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 20) {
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

                if let payload {
                    VStack(alignment: .leading, spacing: 18) {
                        Text(payload.title.nonempty ?? selectedTest?.title ?? "Отчёт")
                            .font(RollappStyle.font(30, weight: 720))
                        if payload.mode == "default" || payload.mode == "empty" {
                            ContentUnavailableView("Страница пока пустая", systemImage: "doc.badge.plus",
                                                   description: Text("Загрузите один или несколько PDF — здесь появится извлечённое содержимое."))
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
                                    Menu {
                                        if file.pdfPath != nil {
                                            Button("Открыть", systemImage: "doc.text.magnifyingglass") { Task { await openPDF(file) } }
                                        }
                                        Button("Удалить PDF", systemImage: "trash", role: .destructive) {
                                            Task { await removeFile(file) }
                                        }
                                    } label: { Image(systemName: "ellipsis").frame(width: 48, height: 48) }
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
        do {
            let data = try await store.nativeData(path: "/api/identity/reports")
            guard let root = try JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let rows = root["tests"] as? [[String: Any]] else { throw RollappAPIError.invalidResponse }
            tests = Array(tests.prefix(2)) + rows.compactMap { row in
                guard let id = row["id"] as? String, Self.validSection(id) else { return nil }
                return .init(id: id, title: NativeLabResultsScreen.string(row["title"]).nonempty ?? "Тест", builtin: false)
            }
            if !tests.contains(where: { $0.id == selectedID }) { selectedID = "gallup" }
        } catch { self.error = error.localizedDescription }
    }

    private func loadReport() async {
        guard Self.validSection(selectedID) else { return }
        loading = true
        defer { loading = false }
        do { payload = try Self.parsePayload(try await store.nativeData(path: "/api/identity/reports/\(selectedID)")) }
        catch { self.error = error.localizedDescription }
    }

    private func importPDF(_ result: Result<URL, Error>) async {
        guard Self.validSection(selectedID) else { return }
        do {
            let file = try NativeLabResultsScreen.readPDF(try result.get())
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
        guard Self.validSection(selectedID), NativeLabResultsScreen.validID(file.id) else { return }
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
            return .init(id: id, filename: NativeLabResultsScreen.string(file["filename"]).nonempty ?? "Документ.pdf",
                         size: (file["sizeBytes"] as? NSNumber)?.intValue ?? 0,
                         pdfPath: NativeLabResultsScreen.validatedPDFPath(file["pdfUrl"]))
        }
        let report = root["report"] as? [String: Any]
        let title = NativeLabResultsScreen.string(root["title"]).nonempty
            ?? NativeLabResultsScreen.string(report?["title"])
        return .init(mode: NativeLabResultsScreen.string(root["mode"]), title: title,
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
                let joined = array.map(NativeLabResultsScreen.string).filter { !$0.isEmpty }.joined(separator: " · ")
                return joined.isEmpty ? [] : [.init(title: label ?? "Значения", value: joined, level: level)]
            }
            return array.enumerated().flatMap { index, item in flatten(item, label: label ?? "Раздел \(index + 1)", level: level + 1) }
        }
        let rendered = NativeLabResultsScreen.string(value)
        return rendered.isEmpty ? [] : [.init(title: label ?? "Значение", value: rendered, level: level)]
    }

    private static func humanize(_ key: String) -> String {
        let labels = ["person": "Участник", "dateLabel": "Дата", "description": "Описание", "stats": "Состав профиля",
                      "rawLines": "Текст документа", "filename": "Файл", "name": "Название", "score": "Результат",
                      "label": "Показатель", "value": "Значение", "text": "Текст", "rows": "Показатели"]
        return labels[key] ?? key.replacingOccurrences(of: "_", with: " ").capitalized
    }

    private static func validSection(_ value: String) -> Bool {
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
