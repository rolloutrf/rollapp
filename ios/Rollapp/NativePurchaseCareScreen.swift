import SwiftUI
import UniformTypeIdentifiers

private struct NativePurchaseCare: Codable, Equatable {
    var warrantyOn: String
    var warrantyReminderOn: String
    var maintenanceOn: String
    var maintenanceNote: String
}

private struct NativePurchaseReceiptFile: Decodable {
    static let types: [UTType] = [.pdf, .jpeg, .png, .webP]

    let filename: String
    let mimeType: String
    let size: Int
    let version: String

    var type: UTType? {
        Self.types.first { $0.preferredMIMEType == mimeType }
    }
}

private struct NativePurchaseCareResponse: Decodable {
    struct Purchase: Decodable {
        let id: String
        let title: String
        let purchasedOn: String?
        let amountMinor: Int?
        let currency: String?
        let purchaseType: String?
        let care: NativePurchaseCare
        let revision: String?
    }

    enum ReminderKind: String, Decodable {
        case warranty, maintenance

        var label: String {
            self == .warranty ? "Проверить гарантию" : "Обслуживание покупки"
        }
    }

    struct Reminder: Decodable, Identifiable {
        struct Item: Decodable {
            let kind: String
            let type: ReminderKind?
        }

        let id: String
        let dueOn: String?
        let completed: Bool
        let archived: Bool
        let revision: String
        let relatedItems: [Item]
        var kind: ReminderKind? { relatedItems.first { $0.kind == "purchase-care" }?.type }
    }

    let purchase: Purchase
    var receipt: NativePurchaseReceiptFile?
    let reminders: [Reminder]
}

struct NativePurchaseCareScreen: View {
    @Environment(\.dismiss) private var dismiss
    @EnvironmentObject private var store: RollappStore
    let entry: NativePurchaseHistoryEntry
    let accountID: String
    var remindersChanged: () -> Void = {}

    @State private var record: NativePurchaseCareResponse?
    @State private var draft: NativePurchaseCare?
    @State private var issue: String?
    @State private var conflict = false
    @State private var busy = false
    @State private var importing = false
    @State private var deleting = false
    @State private var discarding = false
    @State private var preview: ReceiptPreview?

    private var carePath: String? { NativePurchasePath.record(entry.id).map { $0 + "/care" } }
    private var purchaseSubtitle: String {
        guard let purchase = record?.purchase else { return "\(entry.date) · \(entry.amount)" }
        let date = purchase.purchasedOn.map { NativePurchaseSchedule.dateLabel($0) } ?? "Дата не сохранена"
        let amount = purchase.amountMinor.map { NativePurchaseMoney.format($0, purchase.currency ?? entry.currency) }
            ?? "Сумма не указана"
        return date + " · " + amount
    }
    private var changed: Bool { draft != record?.purchase.care }
    private var draftError: String? {
        guard let draft else { return nil }
        if draft.maintenanceNote.trimmed.utf16.count > 500 { return "Комментарий должен быть не длиннее 500 знаков." }
        if !draft.warrantyReminderOn.isEmpty && (draft.warrantyOn.isEmpty || draft.warrantyReminderOn > draft.warrantyOn) {
            return "Напоминание о гарантии должно быть до или в день её окончания."
        }
        if let date = record?.purchase.purchasedOn,
           [draft.warrantyOn, draft.warrantyReminderOn, draft.maintenanceOn].contains(where: { !$0.isEmpty && $0 < date }) {
            return "Дата должна быть не раньше покупки."
        }
        return nil
    }

    var body: some View {
        GeometryReader { geometry in
            if geometry.size.width >= 768 {
                RollappMessagePanel { width in content(width: width) }
            } else {
                content(width: geometry.size.width)
                    .background(RollappStyle.background.ignoresSafeArea())
            }
        }
        .preferredColorScheme(.dark)
        .foregroundStyle(RollappStyle.foreground)
        .task { await load() }
        .confirmationDialog("Удалить чек?", isPresented: $deleting, titleVisibility: .visible) {
            Button("Удалить чек", role: .destructive) { Task { await updateReceipt() } }
        }
        .confirmationDialog("Закрыть без сохранения?", isPresented: $discarding, titleVisibility: .visible) {
            Button("Закрыть без сохранения", role: .destructive) { dismiss() }
        }
        .fileImporter(isPresented: $importing, allowedContentTypes: NativePurchaseReceiptFile.types) { result in
            Task { await importReceipt(result) }
        }
        .sheet(item: $preview) { ReceiptPreviewScreen(preview: $0) }
    }

    private func content(width: CGFloat) -> some View {
        let inset = RollappStyle.inset(width)
        return VStack(spacing: 0) {
            HStack(spacing: RollappStyle.gap) {
                Button { if changed { discarding = true } else { dismiss() } } label: {
                    RollappControl(symbol: "chevron.left", glass: true)
                }
                .buttonStyle(.plain).accessibilityLabel("Назад").keyboardShortcut(.cancelAction)
                .disabled(busy)
                Text("Карточка покупки").font(RollappStyle.font(24, weight: 650)).accessibilityAddTraits(.isHeader)
                Spacer(minLength: 0)
            }
            .padding(inset)

            ScrollView {
                VStack(alignment: .leading, spacing: 24) {
                    VStack(alignment: .leading, spacing: 6) {
                        Text(record?.purchase.title ?? entry.title).font(RollappStyle.font(24, weight: 650))
                        Text(purchaseSubtitle)
                            .font(RollappStyle.font(18)).foregroundStyle(RollappStyle.muted)
                    }
                    if let issue {
                        Text(issue).font(RollappStyle.font(16))
                            .accessibilityIdentifier("native-purchase-care-error")
                        if conflict || record == nil {
                            Button("Обновить данные") { Task { await load(preservingDraft: changed) } }
                                .buttonStyle(RollappPageActionStyle()).disabled(busy)
                        }
                    }
                    if let record {
                        if record.purchase.purchaseType != "subscription" {
                            careFields
                            reminderRows(record.reminders)
                        }
                        receiptSection(record.receipt)
                    } else if issue == nil {
                        ProgressView("Загружаем покупку…")
                    }
                }
                .frame(maxWidth: 640, alignment: .leading)
                .padding(.horizontal, inset)
                .padding(.bottom, 24)
                .frame(maxWidth: .infinity)
            }
            .rollappTransparentScrollEdge()

            if draft != nil && record?.purchase.purchaseType != "subscription" {
                RollappSheetFooter(inset: inset) {
                    Button("Сохранить") { Task { await saveCare() } }
                        .buttonStyle(RollappPageActionStyle(filled: true, stretches: true))
                        .disabled(busy || conflict || !changed || draftError != nil)
                }
            }
        }
    }

    private var careFields: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Гарантия и обслуживание").font(RollappStyle.font(20, weight: 650)).accessibilityAddTraits(.isHeader)
            dateField("Гарантия до", \.warrantyOn)
            dateField("Напомнить о гарантии", \.warrantyReminderOn)
            dateField("Обслуживание", \.maintenanceOn)
            Text("Заметка об обслуживании").font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
            TextField("Заметка об обслуживании", text: binding(\.maintenanceNote), axis: .vertical)
                .font(RollappStyle.font(18)).lineLimit(2...5)
                .padding(12)
                .background(RollappStyle.card, in: RoundedRectangle(cornerRadius: 16))
                .accessibilityLabel("Заметка об обслуживании")
                .accessibilityIdentifier("native-purchase-maintenance-note")
            if let draftError { Text(draftError).font(RollappStyle.font(16)).foregroundStyle(RollappStyle.muted) }
        }
        .disabled(busy)
    }

    private func binding(_ keyPath: WritableKeyPath<NativePurchaseCare, String>) -> Binding<String> {
        Binding(get: { draft?[keyPath: keyPath] ?? "" }, set: { draft?[keyPath: keyPath] = $0 })
    }

    private func dateField(_ title: String, _ keyPath: WritableKeyPath<NativePurchaseCare, String>) -> some View {
        let field = binding(keyPath)
        let purchasedOn = record?.purchase.purchasedOn.flatMap(PlanningDateKey.date)
        let minimum = PlanningDateKey.calendar.startOfDay(for: purchasedOn ?? .distantPast)
        let initial = max(Date(), minimum)
        return VStack(alignment: .leading, spacing: 4) {
            Text(title).font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
            if PlanningDateKey.date(field.wrappedValue) != nil {
                HStack {
                    DatePicker(title, selection: Binding(
                        get: { max(PlanningDateKey.date(field.wrappedValue) ?? initial, minimum) },
                        set: { field.wrappedValue = PlanningDateKey.string($0) }
                    ), in: minimum..., displayedComponents: .date)
                    .labelsHidden()
                    .environment(\.locale, Locale(identifier: "ru_RU"))
                    Button { field.wrappedValue = "" } label: { RollappControl(symbol: "xmark") }
                        .buttonStyle(.plain).accessibilityLabel("Очистить: \(title)")
                }
            } else {
                Button("Выбрать дату") { field.wrappedValue = PlanningDateKey.string(initial) }
                    .buttonStyle(RollappPageActionStyle())
                    .accessibilityLabel("Выбрать дату: \(title)")
            }
        }
    }

    private func reminderRows(_ reminders: [NativePurchaseCareResponse.Reminder]) -> some View {
        ForEach(reminders.filter { !$0.archived }) { reminder in
            if let kind = reminder.kind, let due = reminder.dueOn, let date = PlanningDateKey.date(due) {
                VStack(alignment: .leading, spacing: 8) {
                    Text(kind.label).font(RollappStyle.font(18, weight: 600))
                    Text(date.formatted(.dateTime.day().month(.wide).year().locale(Locale(identifier: "ru_RU"))))
                        .font(RollappStyle.font(16)).foregroundStyle(RollappStyle.muted)
                    Button(reminder.completed ? "Вернуть напоминание" : "Отметить выполненным") {
                        Task { await toggleReminder(reminder, kind: kind, due: due) }
                    }
                    .buttonStyle(RollappPageActionStyle())
                    .disabled(busy || changed || conflict)
                }
            }
        }
    }

    private func receiptSection(_ receipt: NativePurchaseReceiptFile?) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Чек").font(RollappStyle.font(20, weight: 650)).accessibilityAddTraits(.isHeader)
            if let receipt {
                Button(receipt.filename) { Task { await openReceipt(receipt) } }
                    .buttonStyle(RollappPageActionStyle()).accessibilityLabel("Открыть чек: \(receipt.filename)")
                Button("Заменить чек") { importing = true }.buttonStyle(RollappPageActionStyle()).disabled(conflict)
                Button("Удалить чек", role: .destructive) { deleting = true }
                    .buttonStyle(RollappPageActionStyle()).disabled(conflict)
            } else {
                Text("PDF, JPG, PNG или WebP до 5 МБ.").font(RollappStyle.font(16)).foregroundStyle(RollappStyle.muted)
                Button("Прикрепить чек") { importing = true }.buttonStyle(RollappPageActionStyle()).disabled(conflict)
            }
        }
        .disabled(busy)
    }

    private func load(preservingDraft: Bool = false) async {
        guard !busy else { return }
        busy = true
        defer { busy = false }
        do {
            guard let carePath else { throw RollappAPIError.invalidResponse }
            let data = try await store.nativeData(path: carePath, expectedAccountID: accountID)
            try receive(data, preservingDraft: preservingDraft)
        } catch is CancellationError {
            return
        } catch {
            display(error)
        }
    }

    private func saveCare() async {
        guard let carePath, let draft, let record, changed, draftError == nil, !busy, !conflict else { return }
        busy = true
        defer { busy = false }
        do {
            let payload: [String: Any] = ["warrantyOn": draft.warrantyOn, "warrantyReminderOn": draft.warrantyReminderOn,
                "maintenanceOn": draft.maintenanceOn, "maintenanceNote": draft.maintenanceNote.trimmed,
                "revision": record.purchase.revision as Any? ?? NSNull()]
            let data = try await store.nativeJSON(path: carePath, method: "POST", object: payload, expectedAccountID: accountID)
            try receive(data)
            remindersChanged()
        } catch {
            display(error)
        }
    }

    private func toggleReminder(_ reminder: NativePurchaseCareResponse.Reminder,
                                kind: NativePurchaseCareResponse.ReminderKind, due: String) async {
        guard let carePath, !busy, !changed, !conflict else { return }
        busy = true
        defer { busy = false }
        do {
            let payload: [String: Any] = ["type": kind.rawValue, "dueOn": due,
                                         "completed": !reminder.completed, "revision": reminder.revision]
            let data = try await store.nativeJSON(path: carePath + "/reminder", method: "POST", object: payload,
                                                  expectedAccountID: accountID)
            try receive(data)
            remindersChanged()
        } catch {
            display(error)
        }
    }

    private func receive(_ data: Data, preservingDraft: Bool = false) throws {
        let decoded = try JSONDecoder().decode(NativePurchaseCareResponse.self, from: data)
        guard decoded.purchase.id == entry.id else { throw RollappAPIError.invalidResponse }
        if preservingDraft, let before = record?.purchase.care, var merged = draft {
            let updated = decoded.purchase.care
            if merged.warrantyOn == before.warrantyOn { merged.warrantyOn = updated.warrantyOn }
            if merged.warrantyReminderOn == before.warrantyReminderOn { merged.warrantyReminderOn = updated.warrantyReminderOn }
            if merged.maintenanceOn == before.maintenanceOn { merged.maintenanceOn = updated.maintenanceOn }
            if merged.maintenanceNote == before.maintenanceNote { merged.maintenanceNote = updated.maintenanceNote }
            draft = merged
        } else {
            draft = decoded.purchase.care
        }
        record = decoded
        issue = nil
        conflict = false
    }

    private func openReceipt(_ receipt: NativePurchaseReceiptFile) async {
        guard !busy, let type = receipt.type else { return }
        busy = true
        defer { busy = false }
        do {
            let data = try await store.downloadPurchaseReceipt(id: entry.id, mime: receipt.mimeType, accountID: accountID)
            preview = ReceiptPreview(filename: receipt.filename, type: type, data: data)
            if !conflict { issue = nil }
        } catch {
            display(error)
        }
    }

    private func importReceipt(_ result: Result<URL, Error>) async {
        do {
            let url = try result.get()
            let bytes = try NativePurchaseLocalFile.read(url)
            await updateReceipt(data: bytes, filename: url.lastPathComponent)
        } catch {
            display(error)
        }
    }

    private func updateReceipt(data: Data? = nil, filename: String? = nil) async {
        guard !busy, !conflict, let current = record else { return }
        busy = true
        defer { busy = false }
        do {
            let response = try await store.changePurchaseReceipt(id: entry.id, data: data, filename: filename,
                                                                 version: current.receipt?.version, accountID: accountID)
            struct Update: Decodable { let receipt: NativePurchaseReceiptFile? }
            record?.receipt = try JSONDecoder().decode(Update.self, from: response).receipt
            issue = nil
        } catch {
            display(error)
        }
    }

    private func display(_ error: Error) {
        guard !(error is CancellationError), (error as? CocoaError)?.code != .userCancelled else { return }
        if case RollappAPIError.response(409, _) = error { conflict = true }
        issue = error.localizedDescription
    }
}

enum NativePurchaseLocalFile {
    static func read(_ url: URL) throws -> Data {
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        let maximum = 5 * 1024 * 1024
        let file = try FileHandle(forReadingFrom: url)
        defer { try? file.close() }
        let data = try file.read(upToCount: maximum + 1) ?? Data()
        guard !data.isEmpty else { throw RollappAPIError.response(400, "Файл пуст.") }
        guard data.count <= maximum else { throw RollappAPIError.response(400, "Выберите файл размером до 5 МБ.") }
        return data
    }
}

private struct ReceiptPreview: Identifiable, FileDocument {
    static var readableContentTypes: [UTType] { NativePurchaseReceiptFile.types }

    let filename: String
    let type: UTType
    let data: Data
    var id: String { filename }

    init(filename: String, type: UTType, data: Data) {
        self.filename = filename
        self.type = type
        self.data = data
    }

    init(configuration: ReadConfiguration) throws {
        guard let bytes = configuration.file.regularFileContents else { throw CocoaError(.fileReadCorruptFile) }
        self.init(filename: configuration.file.preferredFilename ?? "Чек", type: configuration.contentType, data: bytes)
    }

    func fileWrapper(configuration: WriteConfiguration) throws -> FileWrapper {
        FileWrapper(regularFileWithContents: data)
    }
}

private struct ReceiptPreviewScreen: View {
    @Environment(\.dismiss) private var dismiss
    let preview: ReceiptPreview
    @State private var exporting = false
    @State private var issue: String?

    var body: some View {
        NavigationStack {
            Group {
                if preview.type == .pdf {
                    NativePDFView(data: preview.data)
                } else if let image = UIImage(data: preview.data) {
                    Image(uiImage: image).resizable().scaledToFit().accessibilityLabel(preview.filename)
                } else {
                    Text("Не удалось открыть чек. Файл можно сохранить.")
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(RollappStyle.background.ignoresSafeArea())
            .navigationTitle(preview.filename)
            .navigationBarTitleDisplayMode(.inline)
            .toolbarBackground(.hidden, for: .navigationBar)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Закрыть") { dismiss() } }
                ToolbarItem(placement: .primaryAction) { Button("Скачать") { exporting = true } }
            }
        }
        .fileExporter(isPresented: $exporting, document: preview, contentType: preview.type,
                      defaultFilename: preview.filename) { result in
            if case let .failure(error) = result { issue = error.localizedDescription }
        }
        .rollappError($issue)
    }
}
