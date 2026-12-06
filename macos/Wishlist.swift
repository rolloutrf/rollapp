import SwiftUI

struct MacWish: Decodable, Identifiable {
    let id: String
    let title: String
    let description: String?
    let url: String?
    let status: String
    let space: String?
    let listIds: [String]?
}

enum MacWishSpace: String, CaseIterable, Decodable, Identifiable {
    case products, places, events, media, food, transport, property
    var id: Self { self }
    var title: String {
        switch self {
        case .products: "Товары"
        case .places: "Места"
        case .events: "События"
        case .media: "Медиа"
        case .food: "Еда"
        case .transport: "Транспорт"
        case .property: "Пространство"
        }
    }
}

struct MacWishList: Decodable, Identifiable {
    let id: String
    let title: String
    let description: String?
    let space: String?
    let privacy: String?

    var isGeneral: Bool { title == "Мои желания" && description == "Всё, чему я буду рад" }
    var category: MacWishSpace { space.flatMap(MacWishSpace.init(rawValue:)) ?? .products }
}

enum MacWishListVisibility: String, CaseIterable, Identifiable {
    case `private`, link, followers, `public`
    var id: Self { self }
    var title: String {
        switch self {
        case .private: "Только я"
        case .link: "По ссылке"
        case .followers: "Подписчики"
        case .public: "Все"
        }
    }
}

struct MacWishlist: Decodable {
    let wishes: [MacWish]
    let lists: [MacWishList]

    func lists(in space: MacWishSpace) -> [MacWishList] {
        lists.filter { !$0.isGeneral && $0.category == space }
    }

    func wishes(in space: MacWishSpace, listID: String?) -> [MacWish] {
        let categoryLists = Dictionary(lists.filter { !$0.isGeneral }.map { ($0.id, $0.category) },
                                       uniquingKeysWith: { first, _ in first })
        return wishes.filter { wish in
            let ids = wish.listIds ?? []
            let category = wish.space.flatMap(MacWishSpace.init(rawValue:))
                ?? ids.lazy.compactMap { categoryLists[$0] }.first ?? .products
            guard category == space else { return false }
            if let listID { return ids.contains(listID) }
            return !ids.contains { categoryLists[$0] != nil }
        }
    }
}

struct MacWishDraft: Encodable {
    let title: String
    let description: String
    let url: String
    let space: String?
    let listIds: [String]?
    let privacy: String?

    static func editedMemberships(original: [String], selected: Set<String>, editableIDs: [String]) -> [String]? {
        let editable = Set(editableIDs)
        let retained = original.filter { !editable.contains($0) || selected.contains($0) }
        let previous = Set(original)
        let added = editableIDs.filter { !previous.contains($0) && selected.contains($0) }
        let updated = retained + added
        return updated == original ? nil : updated
    }
}

struct MacWishListDraft: Encodable {
    let title: String
    let description: String
    let space: String?
    let privacy: String?

    static func editing(_ list: MacWishList?, in space: MacWishSpace, title: String, description: String,
                        visibility: MacWishListVisibility?) -> Self {
        let changedVisibility = visibility?.rawValue
        let privacy = list == nil ? (changedVisibility ?? "private")
            : (changedVisibility == list?.privacy ? nil : changedVisibility)
        return Self(title: title, description: description, space: list == nil ? space.rawValue : nil,
                    privacy: privacy)
    }
}

struct MacWishListEditor: View {
    @Environment(\.dismiss) private var dismiss
    let list: MacWishList?
    let space: MacWishSpace
    let save: (MacWishListDraft) async throws -> Void
    @State private var title: String
    @State private var description: String
    @State private var visibility: MacWishListVisibility?
    @State private var saving = false
    @State private var error: String?

    init(list: MacWishList?, space: MacWishSpace, save: @escaping (MacWishListDraft) async throws -> Void) {
        self.list = list
        self.space = space
        self.save = save
        _title = State(initialValue: list?.title ?? "")
        _description = State(initialValue: list?.description ?? "")
        _visibility = State(initialValue: list == nil ? .private : list?.privacy.flatMap(MacWishListVisibility.init(rawValue:)))
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            Text(list == nil ? "Новый список" : "Настройки списка").font(.title2.weight(.semibold))
            Form {
                TextField("Название", text: $title)
                TextField("Описание", text: $description)
                if visibility != nil {
                    Picker("Кто видит список", selection: $visibility) {
                        ForEach(MacWishListVisibility.allCases) { option in
                            Text(option.title).tag(Optional(option))
                        }
                    }
                }
            }
            if let error { Text(error).foregroundStyle(.secondary) }
            HStack {
                Spacer()
                Button("Отмена") { dismiss() }.keyboardShortcut(.cancelAction)
                Button(saving ? "Сохраняем…" : "Сохранить", action: submit)
                    .keyboardShortcut(.defaultAction)
                    .disabled(title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            }
        }
        .padding(24)
        .frame(width: 440)
        .disabled(saving)
        .interactiveDismissDisabled(saving)
    }

    private func submit() {
        let name = title.trimmingCharacters(in: .whitespacesAndNewlines)
        let details = description.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !saving, !name.isEmpty else { return }
        guard name.utf16.count <= 80, details.utf16.count <= 300 else {
            error = "Название должно быть не длиннее 80 знаков, описание — не длиннее 300."
            return
        }
        if name == "Мои желания" && details == "Всё, чему я буду рад" {
            error = "Выберите другое название или описание для своего списка."
            return
        }
        let draft = MacWishListDraft.editing(list, in: space, title: name, description: details, visibility: visibility)
        saving = true
        error = nil
        Task {
            defer { saving = false }
            do { try await save(draft); dismiss() }
            catch { self.error = error.localizedDescription }
        }
    }
}

struct MacWishEditor: View {
    @Environment(\.dismiss) private var dismiss
    let wish: MacWish?
    let space: MacWishSpace
    let listID: String?
    let availableLists: [MacWishList]
    let save: (MacWishDraft) async throws -> Void
    @State private var title: String
    @State private var description: String
    @State private var url: String
    @State private var selectedLists: Set<String>
    @State private var saving = false
    @State private var error: String?

    init(wish: MacWish?, space: MacWishSpace, listID: String?, availableLists: [MacWishList],
         save: @escaping (MacWishDraft) async throws -> Void) {
        self.wish = wish
        self.space = space
        self.listID = listID
        self.availableLists = availableLists
        self.save = save
        _title = State(initialValue: wish?.title ?? "")
        _description = State(initialValue: wish?.description ?? "")
        _url = State(initialValue: wish?.url ?? "")
        _selectedLists = State(initialValue: Set(wish?.listIds ?? []))
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            Text(wish == nil ? "Добавить желание" : "Редактировать желание")
                .font(.title2.weight(.semibold))
            Form {
                TextField("Название", text: $title)
                TextField("Ссылка", text: $url)
                VStack(alignment: .leading, spacing: 6) {
                    Text("Описание")
                    TextEditor(text: $description).frame(minHeight: 100)
                        .accessibilityLabel("Описание")
                }
                if wish != nil && !availableLists.isEmpty {
                    Menu("Списки") {
                        ForEach(availableLists) { list in
                            Toggle(list.title, isOn: Binding(get: {
                                selectedLists.contains(list.id)
                            }, set: { enabled in
                                if enabled { selectedLists.insert(list.id) }
                                else { selectedLists.remove(list.id) }
                            }))
                        }
                    }
                }
            }
            if let error { Text(error).foregroundStyle(.secondary) }
            HStack {
                Spacer()
                Button("Отмена") { dismiss() }.keyboardShortcut(.cancelAction)
                Button(saving ? "Сохраняем…" : "Сохранить", action: submit)
                    .keyboardShortcut(.defaultAction)
                    .disabled(title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            }
        }
        .padding(24)
        .frame(width: 440)
        .disabled(saving)
        .interactiveDismissDisabled(saving)
    }

    private func submit() {
        let name = title.trimmingCharacters(in: .whitespacesAndNewlines)
        let address = url.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !saving, !name.isEmpty else { return }
        guard name.utf16.count <= 160, description.utf16.count <= 1000, address.utf16.count <= 2000 else {
            error = "Проверьте длину названия, описания и ссылки."
            return
        }
        if !address.isEmpty && address != wish?.url {
            guard let components = URLComponents(string: address),
                  ["https", "http"].contains(components.scheme?.lowercased() ?? ""),
                  components.host?.isEmpty == false, components.user == nil, components.password == nil else {
                error = "Введите полную ссылку, начинающуюся с https:// или http://."
                return
            }
        }
        let memberships: [String]?
        if let wish {
            memberships = MacWishDraft.editedMemberships(original: wish.listIds ?? [], selected: selectedLists,
                                                          editableIDs: availableLists.map(\.id))
        } else {
            memberships = listID.map { [$0] } ?? []
        }
        let draft = MacWishDraft(title: name, description: description, url: address,
                                 space: wish == nil ? space.rawValue : nil,
                                 listIds: memberships,
                                 privacy: wish == nil ? "private" : nil)
        saving = true
        error = nil
        Task {
            defer { saving = false }
            do { try await save(draft); dismiss() }
            catch { self.error = error.localizedDescription }
        }
    }
}
