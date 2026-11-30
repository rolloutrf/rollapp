import SwiftUI
import UniformTypeIdentifiers

struct NativeExternalWishlistsScreen: View {
    @EnvironmentObject private var store: RollappStore
    @Environment(\.dismiss) private var dismiss
    @FocusState private var focusedProvider: NativeWishlistProvider?
    @State private var saved: [String: String]
    @State private var draft: [String: String]
    @State private var showErrors = false
    @State private var status: [NativeWishlistProvider: Status] = [:]
    @State private var clipboardStatus: [NativeWishlistProvider: Status] = [:]
    @State private var saveError: String?
    @State private var operation: Task<Void, Never>?
    @State private var expanded: ImportSection?
    private let accountID: String

    private enum ImportSection { case ozon, marketplace }

    private struct Status {
        let message: String
        var isError = false
    }

    private struct ImportResult: Decodable {
        let added: Int
        let skipped: Int
        let partial: Bool?

        var status: Status {
            let summary = "Добавлено: \(added). Уже в вишлисте: \(skipped)."
            return Status(message: partial == true ? "\(summary) Источник загрузил часть списка." : summary)
        }
    }

    init(account: RollappAccount) {
        accountID = account.id
        _saved = State(initialValue: account.wishlistLinks ?? [:])
        _draft = State(initialValue: account.wishlistLinks ?? [:])
    }

    private var busy: Bool { operation != nil }
    private var savedProviders: [NativeWishlistProvider] {
        NativeWishlistProvider.allCases.filter { saved[$0.rawValue]?.isEmpty == false }
    }
    private var changedProviders: [NativeWishlistProvider] {
        NativeWishlistProvider.allCases.filter { value(for: $0) != (saved[$0.rawValue] ?? "") }
    }

    var body: some View {
        GeometryReader { geometry in
            let inset = RollappStyle.inset(geometry.size.width)
            VStack(spacing: 0) {
                Text("Внешние вишлисты")
                    .font(RollappStyle.font(24, weight: 600))
                    .accessibilityAddTraits(.isHeader)
                    .frame(maxWidth: 688, alignment: .leading)
                    .padding(.horizontal, inset)
                    .padding(.top, 16)
                    .padding(.bottom, 8)
                    .frame(maxWidth: .infinity)
                ScrollView {
                    VStack(alignment: .leading, spacing: 24) {
                        linkFields
                        clipboardSections
                    }
                    .frame(maxWidth: 688)
                    .padding(.horizontal, inset)
                    .padding(.vertical, 16)
                    .frame(maxWidth: .infinity)
                }
                .scrollDismissesKeyboard(.interactively)
                .clipped()
                .accessibilityIdentifier("native-external-wishlists-scroll")
                footer
                    .frame(maxWidth: 688)
                    .padding(.horizontal, inset)
                    .padding(.vertical, 8)
                    .frame(maxWidth: .infinity)
            }
        }
        .background(RollappStyle.background.ignoresSafeArea())
        .foregroundStyle(RollappStyle.foreground)
        .navigationBarBackButtonHidden()
        .toolbar(.hidden, for: .navigationBar)
        .interactiveDismissDisabled(busy)
        .onDisappear {
            operation?.cancel()
            operation = nil
        }
    }

    private var linkFields: some View {
        VStack(alignment: .leading, spacing: 16) {
            VStack(alignment: .leading, spacing: 4) {
                Text("Ссылки на вишлисты").font(RollappStyle.font(24, weight: 600))
                    .accessibilityAddTraits(.isHeader)
                Text("Вставьте публичные ссылки из меню «Поделиться». Для импорта по ссылке расширение не нужно.")
                    .font(RollappStyle.font(18)).foregroundStyle(RollappStyle.muted)
            }
            ForEach(NativeWishlistProvider.allCases) { provider in
                let invalid = showErrors && isInvalid(provider)
                VStack(alignment: .leading, spacing: 8) {
                    Text(provider.title).font(RollappStyle.font(14, weight: 600))
                        .accessibilityHidden(true)
                    TextField("https://", text: linkBinding(provider))
                        .font(RollappStyle.font(18))
                        .keyboardType(.URL)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .focused($focusedProvider, equals: provider)
                        .padding(.horizontal, 12)
                        .frame(minHeight: RollappStyle.control)
                        .background(RollappStyle.card, in: RoundedRectangle(cornerRadius: 12))
                        .overlay(RoundedRectangle(cornerRadius: 12)
                            .strokeBorder(invalid ? .red : focusedProvider == provider ? RollappStyle.primary : RollappStyle.border))
                        .accessibilityLabel(provider.title)
                        .accessibilityIdentifier("native-wishlist-link-\(provider.rawValue)")
                        .disabled(busy)
                        .onSubmit(saveLinks)
                    if invalid {
                        statusText(.init(message: "Вставьте HTTPS-ссылку на вишлист \(provider.title).", isError: true))
                    }
                    if let result = status[provider] {
                        statusText(result).accessibilityIdentifier("native-wishlist-result-\(provider.rawValue)")
                    }
                }
            }
            Text("Новые позиции добавляются в «Товары» как приватные. Кнопка обновления перечитывает сохранённые ссылки.")
                .font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
            if let saveError { statusText(.init(message: saveError, isError: true)) }
        }
    }

    private var clipboardSections: some View {
        VStack(alignment: .leading, spacing: 0) {
            disclosure("Открытый список Ozon", section: .ozon) {
                Text("Выделите и скопируйте карточки товаров из открытого списка Ozon.")
                    .font(RollappStyle.font(18)).foregroundStyle(RollappStyle.muted)
                Text("Скопированные карточки").font(RollappStyle.font(14, weight: 600)).accessibilityHidden(true)
                ViewThatFits(in: .horizontal) {
                    HStack(spacing: 8) { ozonPasteField; ozonPasteButton }
                    VStack(alignment: .leading, spacing: 8) { ozonPasteField; ozonPasteButton }
                }
                if let result = clipboardStatus[.ozon] {
                    statusText(result).accessibilityIdentifier("native-wishlist-ozon-clipboard-result")
                }
            }
            Divider()
            disclosure("Импорт из браузера", section: .marketplace) {
                Text("Скопируйте нужные карточки из личного списка или избранного и выберите магазин для вставки.")
                    .font(RollappStyle.font(18)).foregroundStyle(RollappStyle.muted)
                ForEach([NativeWishlistProvider.ozon, .wb, .yandexMarket]) { provider in
                    Button(provider.title) { paste(provider) }
                        .buttonStyle(RollappPageActionStyle())
                        .accessibilityLabel("Импортировать из буфера · \(provider.title)")
                        .disabled(busy)
                    if let result = clipboardStatus[provider] {
                        statusText(result).accessibilityIdentifier("native-wishlist-marketplace-result-\(provider.rawValue)")
                    }
                }
            }
        }
        .padding(.horizontal, 12)
        .background(RollappStyle.card, in: RoundedRectangle(cornerRadius: 12))
        .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(RollappStyle.border).allowsHitTesting(false))
    }

    private var ozonPasteField: some View {
        NativeWishlistPasteField { paste(.ozon) }
            .frame(minWidth: 128, minHeight: RollappStyle.control, maxHeight: RollappStyle.control)
            .padding(.horizontal, 12)
            .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(RollappStyle.border).allowsHitTesting(false))
            .disabled(busy)
    }

    private var ozonPasteButton: some View {
        Button("Из буфера") { paste(.ozon) }
            .buttonStyle(RollappPageActionStyle())
            .accessibilityLabel("Импортировать из буфера")
            .fixedSize(horizontal: true, vertical: false)
            .disabled(busy)
    }

    private func disclosure<Content: View>(_ title: String, section: ImportSection,
                                           @ViewBuilder content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            Button {
                expanded = expanded == section ? nil : section
            } label: {
                HStack {
                    Text(title).font(RollappStyle.font(18))
                    Spacer(minLength: 8)
                    RollappGlyph(symbol: expanded == section ? "chevron.up" : "chevron.down")
                        .accessibilityHidden(true)
                }
                .frame(minHeight: RollappStyle.control)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityValue(expanded == section ? "Развёрнуто" : "Свёрнуто")
            if expanded == section { content().padding(.bottom, 12) }
        }
    }

    private var footer: some View {
        HStack(spacing: 8) {
            Button { dismiss() } label: {
                RollappControl(symbol: "chevron.left", glass: true)
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Назад")
            .disabled(busy)
            Button("Сохранить", action: saveLinks)
                .buttonStyle(RollappPageActionStyle(filled: true, stretches: true))
                .disabled(busy || changedProviders.isEmpty)
            Button {
                let selected = savedProviders
                start { await importLinks(selected) }
            } label: {
                RollappControl(symbol: "arrow.counterclockwise", glass: true)
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Обновить все сохранённые вишлисты")
            .disabled(busy || savedProviders.isEmpty)
        }
    }

    private func statusText(_ status: Status) -> some View {
        Text(status.message).font(RollappStyle.font(13))
            .foregroundStyle(status.isError ? Color.red : RollappStyle.muted)
            .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func linkBinding(_ provider: NativeWishlistProvider) -> Binding<String> {
        Binding(get: { draft[provider.rawValue] ?? "" }, set: {
            draft[provider.rawValue] = String(decoding: $0.utf16.prefix(2048), as: UTF16.self)
            status[provider] = nil
            saveError = nil
        })
    }

    private func value(for provider: NativeWishlistProvider) -> String {
        let value = draft[provider.rawValue, default: ""].trimmingCharacters(in: .whitespacesAndNewlines)
        return provider.publicLink(value) ?? value
    }

    private func isInvalid(_ provider: NativeWishlistProvider) -> Bool {
        let value = value(for: provider)
        return !value.isEmpty && provider.publicLink(value) == nil
    }

    private func saveLinks() {
        let changed = changedProviders
        guard !busy, !changed.isEmpty else { return }
        if let invalid = changed.first(where: isInvalid) {
            showErrors = true
            focusedProvider = invalid
            return
        }
        let patch: [String: Any] = Dictionary(uniqueKeysWithValues: changed.map { provider in
            let value = value(for: provider)
            return (provider.rawValue, value.isEmpty ? NSNull() as Any : value as Any)
        })
        start {
            do {
                let canonical = try await store.saveNativeWishlistLinks(patch, accountID: accountID)
                try Task.checkCancellation()
                saved = canonical
                draft = canonical
                showErrors = false
                await importLinks(changed.filter { canonical[$0.rawValue] != nil })
            } catch {
                if !Task.isCancelled { saveError = error.localizedDescription }
            }
        }
    }

    private func importLinks(_ providers: [NativeWishlistProvider]) async {
        var added = false
        for provider in providers where !Task.isCancelled {
            status[provider] = .init(message: "Импортируем…")
            do {
                let data = try await store.nativeJSON(path: "/api/me/wishlist-import/\(provider.rawValue)", method: "POST",
                                                      object: nil, expectedAccountID: accountID)
                try Task.checkCancellation()
                let result = try JSONDecoder().decode(ImportResult.self, from: data)
                status[provider] = result.status
                added = added || result.added > 0
            } catch {
                if !Task.isCancelled { status[provider] = .init(message: error.localizedDescription, isError: true) }
            }
        }
        if added && !Task.isCancelled { await store.refresh() }
    }

    private func paste(_ provider: NativeWishlistProvider) {
        guard !busy else { return }
        let pasteboard = UIPasteboard.general
        let text = provider == .ozon ? pasteboard.string : nil
        let html = pasteboard.data(forPasteboardType: UTType.html.identifier)
        start {
            clipboardStatus[provider] = .init(message: "Импортируем…")
            do {
                let products = try await Task.detached(priority: .userInitiated) {
                    try NativeWishlistClipboard.products(provider: provider, text: text, html: html)
                }.value
                try Task.checkCancellation()
                let data = try await store.nativeJSON(path: "/api/me/browser-wishlist-import/\(provider.rawValue)", method: "POST",
                                                      object: ["ownerId": accountID, "items": products.map(\.payload)],
                                                      expectedAccountID: accountID)
                try Task.checkCancellation()
                let result = try JSONDecoder().decode(ImportResult.self, from: data)
                clipboardStatus[provider] = result.status
                if result.added > 0 { await store.refresh() }
            } catch {
                if !Task.isCancelled { clipboardStatus[provider] = .init(message: error.localizedDescription, isError: true) }
            }
        }
    }

    private func start(_ action: @escaping () async -> Void) {
        guard operation == nil else { return }
        focusedProvider = nil
        saveError = nil
        operation = Task {
            await action()
            if !Task.isCancelled { operation = nil }
        }
    }
}

private struct NativeWishlistPasteField: UIViewRepresentable {
    @Environment(\.isEnabled) private var enabled
    let onPaste: () -> Void

    final class PasteField: UITextField {
        var onPaste: (() -> Void)?

        override func paste(_ sender: Any?) {
            guard isEnabled else { return }
            resignFirstResponder()
            onPaste?()
        }
    }

    func makeUIView(context: Context) -> PasteField {
        let field = PasteField()
        field.font = RollappStyle.proseFont(18)
        field.placeholder = "Вставьте карточки"
        field.accessibilityLabel = "Скопированные карточки"
        field.setContentHuggingPriority(.defaultLow, for: .horizontal)
        field.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        return field
    }

    func updateUIView(_ field: PasteField, context: Context) {
        field.isEnabled = enabled
        field.onPaste = onPaste
    }
}
