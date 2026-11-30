import SwiftUI

struct PlanningRelatedItem: Codable, Identifiable, Equatable {
    enum Kind: String, Codable, CaseIterable, Identifiable {
        case wishlist, workout, medication, labResult = "lab-result", course, conference, coaching, contact, note

        var id: String { rawValue }
        var label: String {
            switch self {
            case .wishlist: "Вишлист"
            case .workout: "Здоровье · тренировки"
            case .medication: "Здоровье · лекарства"
            case .labResult: "Здоровье · анализы"
            case .course: "Образование · курсы"
            case .conference: "Образование · конференции"
            case .coaching: "Образование · коучинг"
            case .contact: "Контакты"
            case .note: "Заметки"
            }
        }

        var symbol: String {
            switch self {
            case .wishlist: "gift"
            case .workout: "dumbbell"
            case .medication: "pills"
            case .labResult: "cross.case"
            case .course: "graduationcap"
            case .conference: "ticket"
            case .coaching: "bubble.left.and.bubble.right"
            case .contact: "person.crop.circle"
            case .note: "doc.text"
            }
        }

        fileprivate var source: (path: String, collection: String) {
            switch self {
            case .wishlist: ("/api/dashboard", "wishes")
            case .workout: ("/api/health/workouts", "workouts")
            case .medication: ("/api/health/medications", "medications")
            case .labResult: ("/api/health/lab-results", "reports")
            case .course: ("/api/education/courses", "courses")
            case .conference: ("/api/education/conferences", "conferences")
            case .coaching: ("/api/education/coaching-sessions", "sessions")
            case .contact: ("/api/contacts", "contacts")
            case .note: (NativePlanningNote.endpoint, "notes")
            }
        }
    }

    struct Key: Hashable {
        let kind: Kind
        let id: String
    }

    let kind: Kind
    let id: String
    let title: String
    var key: Key { .init(kind: kind, id: id) }
}

struct NativePlanningRelatedChoice: Identifiable, Equatable {
    let item: PlanningRelatedItem
    var snippet = ""
    var price = ""
    var image: URL? = nil
    var id: PlanningRelatedItem.Key { item.key }

    fileprivate static func decode(_ row: [String: Any], kind: PlanningRelatedItem.Kind) -> Self? {
        func text(_ fields: String...) -> String {
            fields.lazy.compactMap { (row[$0] as? String)?.trimmed.nonempty }.first ?? ""
        }
        func joined(_ parts: String...) -> String { parts.filter { !$0.isEmpty }.joined(separator: " · ") }
        guard let id = text("id").nonempty ?? (row["id"] as? Int).map(String.init),
              id.utf16.count <= 200 else { return nil }

        var title = text("title")
        var details = ""
        var image = ""
        var price = ""
        switch kind {
        case .wishlist:
            details = text("description")
            image = text("imageUrl", "previewImageUrl")
            if let amount = row["price"] as? Double, amount.isFinite {
                price = amount.formatted(.currency(code: text("currency").nonempty ?? "RUB")
                    .precision(.fractionLength(0)).locale(Locale(identifier: "ru_RU")))
            }
        case .workout:
            details = text("notes", "workoutType")
        case .medication:
            title = text("name")
            details = text("purpose", "instructions", "notes").nonempty ?? joined(text("dosage"), text("frequency"))
        case .labResult:
            title = joined(text("dateLabel", "date").nonempty ?? "Анализы", text("lab"))
            details = text("note")
        case .course:
            details = text("description", "provider")
            image = text("logoUrl")
        case .conference:
            details = text("description").nonempty ?? joined(text("role"), text("location"))
            image = text("logoUrl")
        case .coaching:
            details = text("description").nonempty ?? joined(text("coach"), text("location"))
        case .contact:
            title = text("name")
            details = joined(text("role"), text("company"), text("category"))
            image = text("avatarUrl")
        case .note:
            title = title.nonempty ?? NativePlanningNote.untitled
        }
        var remaining = 200
        let limitedTitle = String(title.prefix { character in
            remaining -= String(character).utf16.count
            return remaining >= 0
        }).trimmed
        guard !limitedTitle.isEmpty else { return nil }
        details = details.replacingOccurrences(of: #"\[([^\]]+)\]\([^)]*\)"#, with: "$1", options: .regularExpression)
            .replacingOccurrences(of: #"<[^>]*>|https?://\S+|[#*_\x60>~]"#, with: " ", options: .regularExpression)
            .split(whereSeparator: \.isWhitespace).joined(separator: " ")
        return .init(item: .init(kind: kind, id: id, title: limitedTitle),
                     snippet: String(details.prefix(240)), price: price, image: RollappURL.link(image))
    }
}

struct NativePlanningRelatedPicker: View {
    private typealias Kind = PlanningRelatedItem.Kind
    private typealias Choice = NativePlanningRelatedChoice

    @EnvironmentObject private var store: RollappStore
    @Environment(\.dismiss) private var dismiss
    let accountID: String
    let apply: ([NativePlanningRelatedChoice]) -> Void
    @State private var selected: [Choice]
    @State private var catalog: [Kind: [Choice]] = [:]
    @State private var failures: Set<Kind> = []
    @State private var contactMatches: [Choice]?
    @State private var isLoading = true
    @State private var search = ""
    @State private var kind: Kind?
    @State private var limitReached = false
    @State private var revision = 0

    init(accountID: String, selected: [NativePlanningRelatedChoice],
         apply: @escaping ([NativePlanningRelatedChoice]) -> Void) {
        self.accountID = accountID
        self.apply = apply
        _selected = State(initialValue: selected)
    }

    private var term: String { search.trimmed }
    private var contactQuery: String { kind == nil || kind == .contact ? String(term.prefix(80)) : "" }

    private var choices: [Choice] {
        (kind.map { [$0] } ?? Kind.allCases).flatMap { source in
            if source == .contact, let contactMatches { return contactMatches }
            return (catalog[source] ?? []).filter {
                term.isEmpty || "\($0.item.title) \($0.snippet)".localizedCaseInsensitiveContains(term)
            }
        }
    }

    var body: some View {
        GeometryReader { geometry in
            if geometry.size.width >= 768 {
                RollappMessagePanel(allowsBackgroundDismissal: false) { width in contents(width: width, wide: true) }
            } else {
                contents(width: geometry.size.width, wide: false)
                    .background(RollappStyle.background.ignoresSafeArea())
            }
        }
        .foregroundStyle(RollappStyle.foreground)
        .preferredColorScheme(.dark)
        .task(id: revision) { await load() }
        .task(id: contactQuery) { await searchContacts(contactQuery) }
    }

    private func contents(width: CGFloat, wide: Bool) -> some View {
        let inset = RollappStyle.inset(width)
        return VStack(spacing: 0) {
            HStack(spacing: 12) {
                if wide { back }
                VStack(alignment: .leading, spacing: 4) {
                    Text("Связанные объекты").font(RollappStyle.font(24, weight: 650)).accessibilityAddTraits(.isHeader)
                    Text("Выберите объекты для этой задачи").font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .padding(inset)
            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    HStack(spacing: RollappStyle.gap) {
                        RollappGlyph(symbol: "magnifyingglass")
                        TextField("Найти объект", text: $search)
                            .accessibilityLabel("Поиск по объектам")
                            .accessibilityIdentifier("native-planning-related-search")
                    }
                    .padding(.horizontal, 12).frame(minHeight: RollappStyle.control)
                    .background(RollappStyle.card, in: RoundedRectangle(cornerRadius: 12))
                    RollappFlowLayout {
                        filter("Все", value: nil)
                        ForEach(Kind.allCases) { source in filter(source.label, value: source) }
                    }
                    if limitReached {
                        Text("К задаче можно прикрепить до 30 объектов.").foregroundStyle(.red)
                    }
                    results
                    if !failures.isEmpty {
                        Text("Не удалось загрузить: " + Kind.allCases.filter(failures.contains).map(\.label).joined(separator: ", ")
                             + ". Выбранные связи сохранятся.")
                            .foregroundStyle(RollappStyle.muted)
                        Button("Повторить") { revision += 1 }.buttonStyle(RollappPageActionStyle())
                    }
                }
                .padding(.horizontal, inset)
                .padding(.bottom, 16)
            }
            .scrollDismissesKeyboard(.interactively)
            .rollappTransparentScrollEdge()
            .accessibilityIdentifier("native-planning-related-scroll")
            HStack(spacing: RollappStyle.gap) {
                if !wide { back }
                Button(selected.isEmpty ? "Готово" : "Готово · \(selected.count)") {
                    apply(selected)
                    dismiss()
                }
                .buttonStyle(RollappPageActionStyle(filled: true, stretches: true))
            }
            .padding(.horizontal, inset)
            .padding(.bottom, inset)
        }
        .font(RollappStyle.font(18))
    }

    @ViewBuilder private var results: some View {
        if isLoading {
            ProgressView("Загружаем объекты…")
        } else {
            let visible = choices
            if visible.isEmpty {
                Text("Объекты не найдены.").foregroundStyle(RollappStyle.muted)
            } else {
                let selectedIDs = Set(selected.map(\.id))
                LazyVGrid(columns: [.init(.flexible(), spacing: 12), .init(.flexible())], alignment: .leading, spacing: 24) {
                    ForEach(visible) { choice in
                        let chosen = selectedIDs.contains(choice.id)
                        Button { toggle(choice) } label: {
                            NativePlanningRelatedCard(choice: choice, selected: chosen, preview: false)
                        }
                        .buttonStyle(.plain)
                        .accessibilityAddTraits(chosen ? .isSelected : [])
                        .accessibilityLabel(choice.item.title)
                        .accessibilityIdentifier("native-planning-related-\(choice.item.kind.rawValue)-\(choice.item.id)")
                    }
                }
            }
        }
    }

    private var back: some View {
        Button { dismiss() } label: { RollappControl(symbol: "chevron.left", glass: true) }
            .buttonStyle(.plain).accessibilityLabel("Назад к задаче").keyboardShortcut(.cancelAction)
    }

    private func filter(_ title: String, value: Kind?) -> some View {
        Button(title) { kind = value }
            .buttonStyle(RollappPageActionStyle(filled: kind == value))
            .accessibilityAddTraits(kind == value ? .isSelected : [])
    }

    private func toggle(_ item: Choice) {
        limitReached = false
        if let index = selected.firstIndex(where: { $0.id == item.id }) {
            selected.remove(at: index)
        } else if selected.count < 30 {
            selected.append(item)
        } else {
            limitReached = true
        }
    }

    private func load() async {
        isLoading = true
        let result = await withTaskGroup(of: (Kind, [Choice]?).self, returning: [Kind: [Choice]].self) { group in
            for kind in Kind.allCases {
                group.addTask { (kind, try? await Self.fetch(kind, store: store, accountID: accountID)) }
            }
            var result: [Kind: [Choice]] = [:]
            for await (source, items) in group { result[source] = items }
            return result
        }
        guard !Task.isCancelled else { return }
        catalog = result
        failures = Set(Kind.allCases.filter { catalog[$0] == nil })
        hydrate(catalog.values.flatMap { $0 })
        isLoading = false
    }

    private func searchContacts(_ query: String) async {
        contactMatches = nil
        guard !query.isEmpty else { return }
        do {
            try await Task.sleep(for: .milliseconds(250))
            let items = try await Self.fetch(.contact, store: store, accountID: accountID, search: query)
            guard !Task.isCancelled, query == contactQuery else { return }
            contactMatches = items
            hydrate(items)
        } catch { return }
    }

    private func hydrate(_ choices: [Choice]) {
        let byID = Dictionary(choices.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        selected = selected.map { byID[$0.id] ?? $0 }
    }

    @MainActor private static func fetch(_ kind: Kind, store: RollappStore, accountID: String,
                                         search: String = "") async throws -> [Choice] {
        var page = 1
        var output: [Choice] = []
        var seen: Set<PlanningRelatedItem.Key> = []
        while true {
            var path = kind.source.path
            if kind == .contact {
                var components = URLComponents()
                components.path = path
                components.queryItems = [.init(name: "page", value: String(page)), .init(name: "pageSize", value: "96")]
                if !search.isEmpty { components.queryItems?.append(.init(name: "search", value: search)) }
                components.percentEncodedQuery = components.percentEncodedQuery?.replacingOccurrences(of: "+", with: "%2B")
                guard let target = components.string else { throw RollappAPIError.invalidResponse }
                path = target
            }
            let data = try await store.nativeData(path: path, expectedAccountID: accountID)
            guard let payload = try JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let rows = payload[kind.source.collection] as? [[String: Any]] else { throw RollappAPIError.invalidResponse }
            let items = rows.compactMap { Choice.decode($0, kind: kind) }.filter { seen.insert($0.id).inserted }
            output += items
            guard kind == .contact, payload["hasMore"] as? Bool == true else { return output }
            guard !items.isEmpty else { throw RollappAPIError.invalidResponse }
            page += 1
        }
    }
}

struct NativePlanningRelatedCard: View {
    @EnvironmentObject private var store: RollappStore
    let choice: NativePlanningRelatedChoice
    var selected = false
    var preview: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            cover
            if !preview {
                let detail = choice.price.nonempty ?? choice.snippet.nonempty ?? choice.item.kind.label
                Text(choice.item.title).font(RollappStyle.font(16, weight: 600)).lineLimit(2)
                Text(detail).font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted).lineLimit(2)
                if choice.item.kind != .wishlist, detail != choice.item.kind.label {
                    Text(choice.item.kind.label).font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted).lineLimit(1)
                }
            }
        }
        .frame(width: preview ? RollappStyle.control : nil)
        .contentShape(Rectangle())
    }

    private var imageProvider: ((URL) async throws -> Data)? {
        guard choice.item.kind == .contact, let url = choice.image, RollappURL.isFirstParty(url),
              url.path.hasPrefix("/api/contacts/") else { return nil }
        return { url in try await store.contactAvatar(url: url) }
    }

    private var cover: some View {
        let ratio: CGFloat = preview ? 1 : 236.0 / 286
        let shape = RoundedRectangle(cornerRadius: 16)
        let mode: ContentMode = [.wishlist, .contact].contains(choice.item.kind) ? .fill : .fit
        return Rectangle().fill(RollappStyle.card)
            .aspectRatio(ratio, contentMode: .fit)
            .overlay {
                GeometryReader { geometry in
                    NativeRemoteImage(url: choice.image, privateImage: imageProvider, contentMode: mode) {
                        RollappGlyph(symbol: choice.item.kind.symbol, size: preview ? 20 : 26)
                            .foregroundStyle(RollappStyle.muted)
                            .frame(maxWidth: .infinity, maxHeight: .infinity)
                    }
                    .frame(width: geometry.size.width, height: geometry.size.height, alignment: mode == .fill ? .top : .center)
                }
            }
            .clipShape(shape)
            .overlay {
                if !preview {
                    shape.strokeBorder(selected ? RollappStyle.foreground : RollappStyle.border, lineWidth: selected ? 2 : 1)
                }
            }
            .overlay(alignment: .topTrailing) { marker }
            .accessibilityHidden(true)
    }

    private var marker: some View {
        let symbol = preview ? "xmark" : (selected ? "checkmark" : "plus")
        let size: CGFloat = preview ? 24 : 36
        return RollappGlyph(symbol: symbol, size: preview ? 14 : 20)
            .frame(width: size, height: size)
            .foregroundStyle(preview ? Color.red : RollappStyle.foreground)
            .background(RollappStyle.background, in: RoundedRectangle(cornerRadius: 8))
            .padding(preview ? 0 : 6)
    }
}

struct NativePlanningRelatedPreviews: View {
    @Binding var choices: [NativePlanningRelatedChoice]
    let label: String
    let busy: Bool

    var body: some View {
        RollappFlowLayout {
            ForEach(choices) { choice in
                Button { choices.removeAll { $0.id == choice.id } } label: {
                    NativePlanningRelatedCard(choice: choice, preview: true)
                }
                .buttonStyle(.plain)
                .disabled(busy)
                .accessibilityLabel("Убрать " + choice.item.title)
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel(label)
    }
}
