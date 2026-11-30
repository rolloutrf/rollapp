import SwiftUI
import UniformTypeIdentifiers

struct NativePurchaseImportScreen: View {
    private typealias Parser = NativePurchaseImportParser

    private struct Row: Identifiable {
        let id: Int
        var item: Parser.Item
        var selected: Bool
    }

    private struct Destination: Hashable {
        let space: WishSpace
        let listID: String?
    }

    private struct Lists: Decodable { let lists: [WishListInfo] }
    private struct Saved: Decodable { let created: Int; let skipped: Int }

    @Environment(\.dismiss) private var dismiss
    @EnvironmentObject private var store: RollappStore
    let accountID: String
    let onSaved: (Int, Int) -> Void

    @State private var source = Parser.Source.bank
    @State private var sourceText = ""
    @State private var filename: String?
    @State private var lists: [WishListInfo]?
    @State private var destinationsError: String?
    @State private var destination: Destination?
    @State private var rows: [Row]?
    @State private var duplicates = 0
    @State private var choosingFile = false
    @State private var reading = false
    @State private var saving = false
    @State private var issue: String?
    @State private var retryLists = 0
    @FocusState private var focusedTitle: Int?

    private var busy: Bool { reading || saving }
    private var selected: [Row] { rows?.filter(\.selected) ?? [] }
    private var canSubmit: Bool {
        guard let rows else { return source == .goods && !sourceText.trimmed.isEmpty }
        return !rows.isEmpty && destination != nil && (1...100).contains(selected.count)
            && selected.allSatisfy { (1...160).contains($0.item.title.trimmed.utf16.count) }
    }

    private var allowedTypes: [UTType] { source.extensions.sorted().compactMap { UTType(filenameExtension: $0) } }

    private var footerTitle: String {
        if reading { return "Читаем файл…" }
        if saving { return "Сохраняем…" }
        if rows != nil {
            return selected.isEmpty ? "Создать карточки" : "Создать карточки · \(selected.count)"
        }
        return source == .bank ? "Выбрать файл" : "Найти товары"
    }

    var body: some View {
        NativePurchaseForm(title: "Импорт покупок", subtitle: nil, busy: busy, back: {
            if rows == nil { dismiss() } else { resetReview() }
        }) {
            Text("Из банковской выписки, заказов или чеков в Вишлист.")
                .font(RollappStyle.font(18)).foregroundStyle(RollappStyle.muted)
            destinationPicker
            if let issue {
                Text(issue).font(RollappStyle.font(16))
                    .accessibilityIdentifier("native-purchase-import-error")
            }
            if rows == nil { sources } else { review }
        } footer: {
            Button(footerTitle) {
                if rows != nil { Task { await save() } }
                else if source == .bank { choosingFile = true }
                else { prepareText() }
            }
            .buttonStyle(RollappPageActionStyle(filled: true, stretches: true))
            .disabled(busy || ((rows != nil || source == .goods) && !canSubmit))
        }
        .task(id: retryLists) { await loadLists() }
        .fileImporter(isPresented: $choosingFile, allowedContentTypes: allowedTypes) { result in
            Task { await prepareFile(result) }
        }
    }

    private var destinationPicker: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text("Список в Вишлисте").font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
            if let lists {
                Menu {
                    ForEach([WishSpace.products, .food]) { space in
                        Section(space.title) {
                            destinationButton(space, nil, "Не отсортированные")
                            ForEach(lists.filter { !$0.isGeneral && $0.category == space }) { list in
                                destinationButton(space, list.id, list.title)
                            }
                        }
                    }
                } label: {
                    HStack {
                        Text(destination.map { value in
                            value.space.title + " · " + (lists.first { $0.id == value.listID }?.title ?? "Не отсортированные")
                        } ?? "Выбрать список").lineLimit(1)
                        Spacer(minLength: RollappStyle.gap)
                        Image(systemName: "chevron.down").font(.system(size: 15))
                    }
                    .font(RollappStyle.font(18))
                    .padding(.horizontal, 16).frame(minHeight: RollappStyle.control)
                    .background(RollappStyle.card, in: Capsule())
                }
                .buttonStyle(.plain).disabled(busy)
                .accessibilityLabel(destination == nil ? "Выбрать список" : "Куда сохранить")
            } else if let destinationsError {
                Text(destinationsError).font(RollappStyle.font(16))
                Button("Повторить загрузку списков") { retryLists += 1 }.buttonStyle(RollappPageActionStyle())
            } else {
                ProgressView("Загружаем списки…")
            }
        }
    }

    private func destinationButton(_ space: WishSpace, _ listID: String?, _ label: String) -> some View {
        let value = Destination(space: space, listID: listID)
        return Button {
            destination = value
        } label: {
            if destination == value { Label(label, systemImage: "checkmark") } else { Text(label) }
        }
    }

    private var sources: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: RollappStyle.gap) {
                ForEach(Parser.Source.allCases, id: \.self) { mode in
                    Button(mode.title) {
                        source = mode
                        issue = nil
                    }
                    .buttonStyle(RollappPageActionStyle(filled: source == mode, stretches: true))
                    .accessibilityAddTraits(source == mode ? .isSelected : [])
                }
            }
            VStack(alignment: .leading, spacing: 8) {
                Text(source == .bank
                     ? "В личном кабинете Т‑Банка откройте «Операции», выберите период и скачайте выгрузку."
                     : "Выберите чек или выгрузку с товарами. Можно также вставить текст.")
                    .font(RollappStyle.font(18))
                if source == .goods {
                    Button("Выбрать файл") { choosingFile = true }.buttonStyle(RollappPageActionStyle())
                }
                Text(source == .bank ? "CSV, XLSX, TSV или текстовый PDF · до 5 МБ"
                     : "TXT, CSV, TSV, JSON или текстовый PDF · до 5 МБ")
                    .font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(16)
            .background(RollappStyle.card, in: RoundedRectangle(cornerRadius: 12))
            .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(RollappStyle.border).allowsHitTesting(false))
            if source == .goods {
                TextField("Текст чека или заказа", text: $sourceText, axis: .vertical)
                    .font(RollappStyle.font(18)).lineLimit(4...10)
                    .padding(12)
                    .background(RollappStyle.card, in: RoundedRectangle(cornerRadius: 16))
                    .accessibilityLabel("Текст чека или заказа")
                    .accessibilityIdentifier("native-purchase-import-source")
            }
            Label("Файл разбирается на вашем устройстве. Сохраняются только выбранные карточки.", systemImage: "lock")
                .font(RollappStyle.font(16)).foregroundStyle(RollappStyle.muted)
        }
        .disabled(busy)
    }

    private var review: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("\(source == .bank ? "Покупки из выписки" : "Найденные товары"): \(rows?.count ?? 0)")
                .font(RollappStyle.font(24, weight: 650)).accessibilityAddTraits(.isHeader)
            if let filename { Text(filename).font(RollappStyle.font(16)).foregroundStyle(RollappStyle.muted) }
            Text(source == .bank
                 ? "Отметьте нужные покупки и впишите названия товаров. Для точного состава покупки выберите чек."
                 : "Проверьте названия и снимите отметки с лишних товаров.")
                .font(RollappStyle.font(18))
            if duplicates > 0 {
                Text("Повторы в файле: \(duplicates)")
                    .font(RollappStyle.font(16)).foregroundStyle(RollappStyle.muted)
            }
            Button("Изменить источник", action: resetReview).buttonStyle(RollappPageActionStyle())
            VStack(alignment: .leading, spacing: 12) {
                ForEach(rows ?? []) { row in
                    reviewRow(row)
                }
            }
            Text(reviewStatus).font(RollappStyle.font(16)).foregroundStyle(RollappStyle.muted)
        }
        .disabled(busy)
    }

    private var reviewStatus: String {
        if selected.count > 100 { return "За один раз можно создать не больше 100 карточек." }
        if selected.contains(where: { $0.item.title.trimmed.isEmpty }) { return "Заполните названия отмеченных товаров." }
        return "Выбрано: \(selected.count). Карточки будут видны только вам."
    }

    private func reviewRow(_ row: Row) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Button {
                rowBinding(row.id, \.selected, fallback: false).wrappedValue.toggle()
            } label: {
                HStack(spacing: 12) {
                    Image(systemName: row.selected ? "checkmark.square.fill" : "square")
                        .font(.system(size: 20))
                        .accessibilityHidden(true)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(row.item.operation?.description.nonempty ?? row.item.title.nonempty ?? "Товар без названия")
                            .font(RollappStyle.font(18, weight: 600))
                        if let operation = row.item.operation {
                            Text(operation.summary)
                                .font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
                        } else if let amount = row.item.minor {
                            Text(NativePurchaseMoney.format(amount, row.item.currency))
                                .font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
                        }
                    }
                }
                .frame(maxWidth: .infinity, minHeight: RollappStyle.control, alignment: .leading)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityAddTraits(row.selected ? .isSelected : [])
            .accessibilityIdentifier("native-purchase-import-selection-\(row.id)")
            if row.selected {
                TextField("Название товара", text: rowBinding(row.id, \.item.title, fallback: ""))
                    .font(RollappStyle.font(18))
                    .focused($focusedTitle, equals: row.id)
                    .padding(.horizontal, 12)
                    .frame(minHeight: RollappStyle.control)
                    .background(RollappStyle.background, in: RoundedRectangle(cornerRadius: 8))
                    .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(RollappStyle.border).allowsHitTesting(false))
                    .contentShape(Rectangle())
                    .simultaneousGesture(TapGesture().onEnded { focusedTitle = row.id })
                    .accessibilityLabel("Название товара \(row.id + 1)")
                    .accessibilityIdentifier("native-purchase-import-title-\(row.id)")
            }
        }
        .padding(12)
        .background(RollappStyle.card, in: RoundedRectangle(cornerRadius: 16))
    }

    private func rowBinding<T>(_ id: Int, _ path: WritableKeyPath<Row, T>, fallback: T) -> Binding<T> {
        Binding {
            rows?.first { $0.id == id }?[keyPath: path] ?? fallback
        } set: { value in
            guard let index = rows?.firstIndex(where: { $0.id == id }) else { return }
            rows?[index][keyPath: path] = value
        }
    }

    private func resetReview() {
        focusedTitle = nil
        rows = nil
        filename = nil
        issue = nil
    }

    private func loadLists() async {
        lists = nil
        destinationsError = nil
        do {
            let data = try await store.nativeData(path: "/api/dashboard", expectedAccountID: accountID)
            lists = try JSONDecoder().decode(Lists.self, from: data).lists
        } catch is CancellationError {
            return
        } catch {
            if !Task.isCancelled { destinationsError = error.localizedDescription }
        }
    }

    private func prepareText() {
        guard !busy else { return }
        do { try prepare(Parser.parse(sourceText, source: .goods), name: nil, mode: .goods) }
        catch { issue = error.localizedDescription }
    }

    private func prepareFile(_ result: Result<URL, Error>) async {
        guard !busy else { return }
        reading = true
        issue = nil
        defer { reading = false }
        do {
            let url = try result.get()
            let mode = source
            let parsed = try await Task.detached(priority: .userInitiated) {
                let data = try NativePurchaseLocalFile.read(url)
                return try Parser.read(data, format: url.pathExtension.lowercased(), source: mode)
            }.value
            try Task.checkCancellation()
            try prepare(parsed, name: url.lastPathComponent, mode: mode)
        } catch is CancellationError {
            return
        } catch {
            if (error as? CocoaError)?.code != .userCancelled { issue = error.localizedDescription }
        }
    }

    private func prepare(_ parsed: Parser.Review, name: String?, mode: Parser.Source) throws {
        guard !parsed.items.isEmpty else {
            throw RollappAPIError.response(400, mode == .bank
                ? "Покупки не найдены. Проверьте период или выберите выгрузку CSV или XLSX."
                : "Товары не найдены. Нужны названия и цены позиций.")
        }
        filename = name
        duplicates = parsed.duplicates
        issue = nil
        rows = parsed.items.enumerated().map { Row(id: $0.offset, item: $0.element, selected: mode == .goods) }
    }

    private func save() async {
        guard canSubmit, !busy, let destination else { return }
        saving = true
        issue = nil
        defer { saving = false }
        do {
            let items: [[String: Any]] = selected.map { row in
                ["title": row.item.title.trimmed,
                 "price": row.item.minor.map { NSDecimalNumber(value: $0).dividing(by: 100) } as Any? ?? NSNull(),
                 "currency": row.item.currency]
            }
            let payload: [String: Any] = ["space": destination.space.rawValue, "listId": destination.listID as Any? ?? NSNull(), "items": items]
            let data = try await store.nativeJSON(path: "/api/wishes/import-history", method: "POST", object: payload,
                                                  expectedAccountID: accountID)
            let saved = try JSONDecoder().decode(Saved.self, from: data)
            onSaved(saved.created, saved.skipped)
            Task { await store.refresh() }
        } catch is CancellationError {
            return
        } catch {
            issue = error.localizedDescription
        }
    }
}
