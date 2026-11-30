import SwiftUI
import UniformTypeIdentifiers

private struct NativeLabResult: Identifiable {
    static let endpoint = "/api/health/lab-results"

    let id: String
    let date: String
    let dateLabel: String
    let laboratories: [String]
    let groups: [NativeLabGroup]
    let pdfPath: String?
    let uploadedAt: Date?

    var tileTitle: String {
        guard let day = NativePlanningDateField.display(date) else { return dateLabel }
        let parts = day.split(separator: ".")
        return parts[0] + "." + parts[1] + "\n" + parts[2]
    }

    init?(_ row: [String: Any]) {
        let string = NativeReportFile.string
        guard let id = string(row["id"]).nonempty, NativeReportFile.validID(id) else { return nil }
        let source = row["source"] as? [String: Any]
        self.id = id
        date = string(row["date"])
        dateLabel = string(row["dateLabel"]).nonempty ?? date
        laboratories = (row["labs"] as? [Any])?.map(string).filter { !$0.isEmpty }
            ?? [string(row["lab"])].filter { !$0.isEmpty }
        groups = (row["groups"] as? [[String: Any]] ?? []).enumerated().map { index, group in
            NativeLabGroup(id: string(group["id"]).nonempty ?? "group-\(index)",
                           title: string(group["title"]).nonempty ?? "Показатели",
                           items: (group["items"] as? [[String: Any]] ?? []).compactMap(NativeLabItem.init))
        }
        pdfPath = Self.validatedPDFPath(source?["pdfUrl"])
        let timestamp = string(source?["uploadedAt"])
        uploadedAt = (try? Date(timestamp, strategy: .iso8601)) ??
            (try? Date(timestamp, strategy: .iso8601.time(includingFractionalSeconds: true)))
    }

    private static func validatedPDFPath(_ value: Any?) -> String? {
        guard let path = NativeReportFile.validatedPDFPath(value),
              let components = URLComponents(string: path) else { return nil }
        let pieces = components.path.split(separator: "/")
        guard pieces.count == 6, pieces.prefix(4).joined(separator: "/") == "api/health/lab-results/uploads",
              NativeReportFile.validID(String(pieces[4])), pieces[5] == "pdf" else { return nil }
        return endpoint + "/uploads/\(pieces[4])/pdf"
    }
}

private struct NativeLabHistory {
    let reports: [NativeLabResult]
    let uploaded: NativeLabResult?

    init(_ data: Data, existing: [NativeLabResult]? = nil) throws {
        guard let root = try JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            throw RollappAPIError.invalidResponse
        }
        uploaded = (root["report"] as? [String: Any]).flatMap(NativeLabResult.init)
        let entries: [NativeLabResult]
        if let rows = root["reports"] as? [[String: Any]] {
            entries = rows.compactMap(NativeLabResult.init)
        } else if let uploaded, let existing {
            entries = [uploaded] + existing.filter { $0.id != uploaded.id }
        } else {
            throw RollappAPIError.invalidResponse
        }
        reports = entries.sorted {
            if $0.date != $1.date { return $0.date > $1.date }
            return ($0.uploadedAt ?? .distantPast) > ($1.uploadedAt ?? .distantPast)
        }
    }
}

private struct NativeLabGroup: Identifiable {
    let id: String
    let title: String
    let items: [NativeLabItem]

    var countLabel: String {
        let count = items.count
        let unit = count == 1 ? "показатель" : count < 5 ? "показателя" : "показателей"
        return "\(count) \(unit)"
    }
}

private struct NativeLabItem: Identifiable {
    let id = UUID()
    let name: String
    let code: String
    let value: String
    let unit: String
    let reference: String
    let status: String
    let secondary: String
    let note: String

    init?(_ item: [String: Any]) {
        let string = NativeReportFile.string
        guard let name = string(item["name"]).nonempty else { return nil }
        let result = (item["variants"] as? [[String: Any]])?.first ?? item
        self.name = name
        code = string(item["code"])
        value = string(result["value"])
        unit = string(result["unit"])
        reference = string(result["reference"])
        status = string(result["status"])
        secondary = string(result["secondary"])
        note = string(result["note"])
    }

    var needsAttention: Bool { status == "low" || status == "high" }
    var statusLabel: String {
        switch status {
        case "normal": "В норме"
        case "low": "Ниже нормы"
        case "high": "Выше нормы"
        default: "Определено"
        }
    }
}

struct NativeLabResultsScreen: View {
    @Environment(\.rollappBusinessGrant) private var grant
    @Environment(\.rollappScopeLayout) private var scope
    @Environment(\.rollappCollectionAddAction) private var addAction
    @EnvironmentObject private var store: RollappStore

    @State private var reports: [NativeLabResult]?
    @State private var loadedSubject: [String]?
    @State private var loadRequest: UUID?
    @State private var selectedID = ""
    @State private var nextFocusedSettings: String?
    @State private var importing = false
    @State private var uploading = false
    @State private var readingPDF = false
    @State private var pdf: NativePDFDocument?
    @State private var pdfError: String?
    @State private var loadError: String?
    @State private var uploadNotice: String?
    @State private var uploadError: String?
    @State private var deleteTarget: NativeLabResult?
    @State private var deleting = false
    @State private var deleteError: String?
    @AccessibilityFocusState private var focusedSettings: String?
    @FocusState private var keyboardSettings: String?

    private var subject: [String]? {
        guard case let .signedIn(account) = store.session else { return nil }
        return [account.id] + (grant?.id ?? [])
    }
    private var currentReports: [NativeLabResult]? { subject == loadedSubject ? reports : nil }
    private var canManage: Bool { grant == nil && subject != nil }
    private var tileMood: Int? {
        if let grant { return grant.owner.accountType == "business" ? nil : grant.owner.publicMood }
        guard case let .signedIn(account) = store.session, account.accountType != "business" else { return nil }
        return account.moodLevel ?? account.publicMood
    }
    private var busy: Bool {
        importing || uploading || deleting || readingPDF || loadRequest != nil || store.isSaving || store.isRefreshing
    }

    var body: some View {
        GeometryReader { geometry in
            let width = scope?.width ?? geometry.size.width
            RollappScopeScroll { content(width: width) }
                .rollappTransparentScrollEdge(.vertical)
                .refreshable { if !busy { await load() } }
        }
        .background(RollappStyle.background.ignoresSafeArea())
        .foregroundStyle(RollappStyle.foreground)
        .navigationTitle("Анализы")
        .navigationBarTitleDisplayMode(.inline)
        .toolbarBackground(.hidden, for: .navigationBar)
        .toolbar {
            if scope == nil && canManage && currentReports != nil {
                ToolbarItem(placement: .primaryAction) {
                    Button("Добавить анализ") { importing = true }.disabled(busy)
                }
            }
        }
        .task(id: subject) { await load() }
        .onChange(of: subject) {
            importing = false
            deleteTarget = nil
            pdf = nil
            pdfError = nil
            uploadNotice = nil
            uploadError = nil
        }
        .preference(key: RollappCollectionAddAvailableKey.self,
                    value: scope != nil && canManage && currentReports != nil && !busy)
        .onChange(of: addAction?.wrappedValue) { _, action in
            guard action == .record else { return }
            addAction?.wrappedValue = nil
            if canManage && currentReports != nil && !busy { importing = true }
        }
        .fileImporter(isPresented: $importing, allowedContentTypes: [.pdf]) { result in
            importing = false
            Task { await importPDF(result) }
        }
        .sheet(item: $pdf) { NativePDFViewer(document: $0) }
        .sheet(item: $deleteTarget, onDismiss: restoreSettingsFocus) { report in deleteConfirmation(report) }
        .rollappError($pdfError)
    }

    @ViewBuilder private func content(width: CGFloat) -> some View {
        let inset = RollappStyle.chromeInset(width)
        if let reports = currentReports {
            VStack(spacing: 24) {
                if let selected = reports.first(where: { $0.id == selectedID }) ?? reports.first {
                    history(reports, selected: selected.id, width: width, inset: inset)
                    pageBody(inset: inset) {
                        NativeLabReportPanel(report: selected, twoColumns: width >= 640).id(selected.id)
                        if selected.pdfPath != nil && !canManage {
                            Button("Открыть исходный PDF") { Task { await openPDF(selected) } }
                                .buttonStyle(RollappPageActionStyle())
                                .disabled(busy)
                        }
                        uploadFeedback
                    }
                } else {
                    pageBody(inset: inset) {
                        RollappEmptyState(symbol: "doc.badge.plus", title: "Анализов пока нет",
                            message: canManage ? "Добавьте PDF, чтобы показатели появились здесь." : "Владелец пока не добавил анализы.")
                        uploadFeedback
                    }
                }
            }
            .padding(.bottom, 24)
        } else {
            pageBody(inset: inset) {
                if let loadError, loadedSubject == subject {
                    ContentUnavailableView {
                        Label("Не удалось загрузить анализы", systemImage: "wifi.exclamationmark")
                    } description: {
                        Text(loadError)
                    } actions: {
                        Button("Повторить") { Task { await load() } }.disabled(busy)
                    }
                } else {
                    VStack(spacing: RollappStyle.gap) {
                        ProgressView("Загружаем анализы")
                        Text("Личные данные передаются только после проверки аккаунта.")
                            .font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
                    }
                    .frame(maxWidth: .infinity, minHeight: 224)
                    .multilineTextAlignment(.center)
                    .background(RollappStyle.card, in: RoundedRectangle(cornerRadius: 14))
                }
            }
        }
    }

    private func pageBody<Content: View>(inset: CGFloat, @ViewBuilder content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 24, content: content)
            .frame(maxWidth: RollappStyle.collectionWidth)
            .padding(.horizontal, inset)
            .frame(maxWidth: .infinity)
    }

    private func history(_ reports: [NativeLabResult], selected: String, width: CGFloat, inset: CGFloat) -> some View {
        ScrollViewReader { scroll in
            RollappHorizontalRail(width: width, inset: inset) {
                ForEach(reports) { report in
                    let detail = reports.first?.id == report.id ? "Последний" : report.laboratories.joined(separator: " · ")
                    tile(report, detail: detail, selected: selected == report.id)
                        .id(report.id)
                }
            }
            .accessibilityElement(children: .contain)
            .accessibilityLabel("Дата исследования")
            .accessibilityIdentifier("health-lab-history")
            .onChange(of: selected, initial: true) { _, id in scroll.scrollTo(id, anchor: .center) }
        }
    }

    private func tile(_ report: NativeLabResult, detail: String, selected: Bool) -> some View {
        Button { selectedID = report.id } label: {
            RollappListTileContent(title: report.tileTitle, count: "", selected: selected,
                trailingTitleInset: canManage ? 14 : 0, detail: detail)
                .background { RollappListTileBackground(selected: selected, mood: tileMood) }
        }
        .buttonStyle(.plain)
        .accessibilityLabel(report.dateLabel)
        .accessibilityValue(detail)
        .accessibilityAddTraits(selected ? .isSelected : [])
        .accessibilityIdentifier("health-lab-tile-" + report.id)
        .overlay(alignment: .topTrailing) {
            if canManage {
                Menu {
                    if report.pdfPath != nil {
                        Button("Открыть исходный PDF", systemImage: "doc.richtext") { Task { await openPDF(report) } }
                    }
                    Button("Удалить анализ", systemImage: "trash", role: .destructive) { requestDelete(report) }
                } label: {
                    RollappListTileSettingsGlyph()
                        .foregroundStyle(RollappStyle.foreground)
                }
                .buttonStyle(.plain)
                .disabled(busy)
                .accessibilityLabel("Действия с анализом от " + report.dateLabel)
                .accessibilityIdentifier("health-lab-settings-" + report.id)
                .accessibilityFocused($focusedSettings, equals: report.id)
                .focused($keyboardSettings, equals: report.id)
            }
        }
    }

    @ViewBuilder private var uploadFeedback: some View {
        if uploading {
            ProgressView("Загружаем PDF…").font(RollappStyle.font(18))
        } else if let uploadError {
            VStack(alignment: .leading, spacing: 8) {
                Text("Не удалось добавить PDF").font(RollappStyle.font(18, weight: 600))
                Text(uploadError).font(RollappStyle.font(18))
            }
            .foregroundStyle(.red)
        } else if let uploadNotice {
            VStack(alignment: .leading, spacing: 8) {
                Text("Анализ добавлен").font(RollappStyle.font(18, weight: 600))
                Text(uploadNotice).font(RollappStyle.font(18))
            }
        }
    }

    private func deleteConfirmation(_ report: NativeLabResult) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                Text("Удалить анализ от \(report.dateLabel)?")
                    .font(RollappStyle.font(24, weight: 600)).accessibilityAddTraits(.isHeader)
                Text("Исследование и все прикреплённые к этой дате PDF будут удалены без возможности восстановления.")
                    .font(RollappStyle.font(18)).foregroundStyle(RollappStyle.muted)
                if let deleteError {
                    VStack(alignment: .leading, spacing: 4) {
                        Text("Не удалось удалить анализ").font(RollappStyle.font(16, weight: 600))
                        Text(deleteError).font(RollappStyle.font(16))
                    }
                    .foregroundStyle(.red)
                }
                HStack(spacing: RollappStyle.gap) {
                    Button("Отмена") { deleteTarget = nil }
                        .buttonStyle(RollappPageActionStyle(stretches: true))
                        .keyboardShortcut(.cancelAction)
                    Button(deleting ? "Удаляем…" : "Удалить", role: .destructive) { Task { await remove(report) } }
                        .buttonStyle(RollappPageActionStyle(filled: true, stretches: true))
                }
                .disabled(deleting)
            }
            .frame(maxWidth: 464)
            .padding(24)
            .frame(maxWidth: .infinity)
        }
        .foregroundStyle(RollappStyle.foreground)
        .presentationBackground(RollappStyle.card)
        .presentationDetents([.medium, .large])
        .interactiveDismissDisabled(deleting)
        .accessibilityIdentifier("health-lab-delete-confirmation")
    }

    private func load() async {
        guard let subject, let account = subject.first else { return }
        let request = UUID()
        loadRequest = request
        if loadedSubject != subject {
            loadedSubject = subject
            reports = nil
            selectedID = ""
        }
        loadError = nil
        defer { if loadRequest == request { loadRequest = nil } }
        do {
            let path = try grant?.scopedPath(NativeLabResult.endpoint) ?? NativeLabResult.endpoint
            let history = try NativeLabHistory(await store.nativeData(path: path, expectedAccountID: account))
            guard !Task.isCancelled, loadRequest == request, self.subject == subject else { return }
            reports = history.reports
            if !history.reports.contains(where: { $0.id == selectedID }) { selectedID = history.reports.first?.id ?? "" }
        } catch is CancellationError {
            return
        } catch {
            guard !Task.isCancelled, loadRequest == request, self.subject == subject else { return }
            reports = nil
            loadError = error.localizedDescription
        }
    }

    private func importPDF(_ result: Result<URL, Error>) async {
        guard canManage, !busy, let existing = currentReports, let subject, let account = subject.first else { return }
        uploading = true
        uploadNotice = nil
        uploadError = nil
        defer { uploading = false }
        do {
            let file = try NativeReportFile.readPDF(result.get())
            let payload = try await store.uploadPDF(path: NativeLabResult.endpoint + "/uploads", data: file.data,
                                                    filename: file.filename, expectedAccountID: account)
            let history = try NativeLabHistory(payload, existing: existing)
            guard self.subject == subject else { return }
            reports = history.reports
            let added = history.reports.first { $0.id == history.uploaded?.id }
                ?? history.reports.first { $0.date == history.uploaded?.date }
            selectedID = added?.id ?? history.reports.first?.id ?? ""
            uploadNotice = "«\(file.filename)» добавлен в историю анализов."
        } catch is CancellationError {
            return
        } catch {
            if self.subject == subject { uploadError = error.localizedDescription }
        }
    }

    private func openPDF(_ report: NativeLabResult) async {
        guard !busy, let source = report.pdfPath, let subject, let account = subject.first else { return }
        readingPDF = true
        defer { readingPDF = false }
        do {
            let path = try grant?.scopedPath(source) ?? source
            let file = try await store.downloadPDF(path: path, expectedAccountID: account)
            guard self.subject == subject else { return }
            pdf = .init(title: file.filename, data: file.data)
        } catch is CancellationError {
            return
        } catch {
            if self.subject == subject { pdfError = error.localizedDescription }
        }
    }

    private func requestDelete(_ report: NativeLabResult) {
        guard canManage, !busy else { return }
        uploadError = nil
        uploadNotice = nil
        deleteError = nil
        nextFocusedSettings = report.id
        deleteTarget = report
    }

    private func restoreSettingsFocus() {
        guard let id = nextFocusedSettings else { return }
        nextFocusedSettings = nil
        if currentReports?.contains(where: { $0.id == id }) == true {
            focusedSettings = id
            keyboardSettings = id
        }
    }

    private func remove(_ report: NativeLabResult) async {
        guard canManage, !busy, let reports = currentReports, let subject, let account = subject.first,
              let index = reports.firstIndex(where: { $0.id == report.id }) else { return }
        deleting = true
        deleteError = nil
        defer { deleting = false }
        do {
            let payload = try await store.nativeJSON(path: NativeLabResult.endpoint + "/" + report.id,
                                                     method: "DELETE", object: nil, expectedAccountID: account)
            let history = try NativeLabHistory(payload)
            guard self.subject == subject else { return }
            finishRemoval(history.reports, index: index)
        } catch is CancellationError {
            return
        } catch {
            if let data = try? await store.nativeData(path: NativeLabResult.endpoint, expectedAccountID: account),
               let history = try? NativeLabHistory(data), !history.reports.contains(where: { $0.id == report.id }),
               self.subject == subject {
                finishRemoval(history.reports, index: index)
            } else if self.subject == subject {
                deleteError = error.localizedDescription
            }
        }
    }

    private func finishRemoval(_ reports: [NativeLabResult], index: Int) {
        self.reports = reports
        if !reports.contains(where: { $0.id == selectedID }) {
            selectedID = reports.isEmpty ? "" : reports[min(index, reports.count - 1)].id
        }
        deleteTarget = nil
    }
}

private struct NativeLabReportPanel: View {
    let report: NativeLabResult
    let twoColumns: Bool
    @State private var expanded: String?

    init(report: NativeLabResult, twoColumns: Bool) {
        self.report = report
        self.twoColumns = twoColumns
        _expanded = State(initialValue: report.groups.first?.id)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            ForEach(report.groups) { group in
                Button {
                    expanded = expanded == group.id ? nil : group.id
                } label: {
                    HStack(spacing: 12) {
                        Text(group.title).font(RollappStyle.font(30, weight: 600)).multilineTextAlignment(.leading)
                            .frame(maxWidth: .infinity, alignment: .leading)
                        if twoColumns {
                            Text(group.countLabel).font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
                        }
                        Image(systemName: expanded == group.id ? "chevron.up" : "chevron.down")
                            .font(.system(size: 16)).foregroundStyle(RollappStyle.muted).accessibilityHidden(true)
                    }
                    .padding(.vertical, 16)
                    .frame(minHeight: RollappStyle.control)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(group.title)
                .accessibilityValue(group.countLabel + (expanded == group.id ? ", раскрыто" : ", свёрнуто"))
                .accessibilityIdentifier("health-lab-group-" + group.id)
                if expanded == group.id {
                    LazyVGrid(columns: Array(repeating: GridItem(.flexible(minimum: 0), spacing: 8),
                                             count: twoColumns ? 2 : 1), spacing: 8) {
                        ForEach(group.items) { item in NativeLabResultCard(item: item) }
                    }
                    .padding(1)
                    .padding(.bottom, 8)
                } else if group.id != report.groups.last?.id {
                    Divider().overlay(RollappStyle.border)
                }
            }
        }
        .onChange(of: report.groups.map(\.id)) { _, ids in
            if let expanded, !ids.contains(expanded) { self.expanded = ids.first }
        }
    }
}

private struct NativeLabResultCard: View {
    let item: NativeLabItem

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: 14)
        VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .firstTextBaseline, spacing: RollappStyle.gap) {
                Text(item.name).font(RollappStyle.font(14, weight: 600))
                    .frame(maxWidth: .infinity, alignment: .leading)
                if !item.code.isEmpty { caption(item.code) }
            }
            VStack(alignment: .leading, spacing: RollappStyle.gap) {
                ViewThatFits(in: .horizontal) {
                    HStack(alignment: .firstTextBaseline, spacing: 6) { valueAndUnit }
                    VStack(alignment: .leading, spacing: 4) { valueAndUnit }
                }
                ViewThatFits(in: .horizontal) {
                    HStack(spacing: RollappStyle.gap) { reference; Spacer(minLength: 0); status }
                    VStack(alignment: .leading, spacing: 4) { reference; status }
                }
                if !item.secondary.isEmpty { caption(item.secondary) }
                if !item.note.isEmpty { caption(item.note) }
            }
        }
        .padding(12)
        .frame(maxWidth: .infinity, minHeight: 0, alignment: .topLeading)
        .background(item.needsAttention ? Color.red.opacity(0.05) : RollappStyle.card, in: shape)
        .overlay(shape.strokeBorder(item.needsAttention ? Color.red.opacity(0.3) : RollappStyle.border))
    }

    @ViewBuilder private var valueAndUnit: some View {
        Text(item.value).font(RollappStyle.font(20, weight: 500)).monospacedDigit()
        if !item.unit.isEmpty { caption(item.unit) }
    }

    private var reference: some View {
        caption(item.reference.isEmpty ? "Референс не указан" : "Референс " + item.reference)
    }

    private var status: some View {
        HStack(spacing: 4) {
            if item.status == "normal" { Image(systemName: "checkmark").accessibilityHidden(true) }
            Text(item.statusLabel)
        }
        .font(RollappStyle.font(13, weight: 600))
        .padding(.horizontal, 8).padding(.vertical, 4)
        .foregroundStyle(item.needsAttention ? Color.red : RollappStyle.foreground)
        .background(item.needsAttention ? Color.red.opacity(0.15) : RollappStyle.secondary, in: Capsule())
    }

    private func caption(_ text: String) -> some View {
        Text(text).font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
    }
}
