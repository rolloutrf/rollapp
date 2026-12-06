import SwiftUI

private enum WishMutation { case saving, deleting }

private struct MacWishlistDrawerForm<Fields: View, Actions: View>: View {
    let title: String
    let subtitle: String
    let busy: Bool
    let error: String?
    let close: () -> Void
    @ViewBuilder let fields: () -> Fields
    @ViewBuilder let actions: () -> Actions

    var body: some View {
        VStack(spacing: 0) {
            HStack(alignment: .top, spacing: 16) {
                VStack(alignment: .leading, spacing: 4) {
                    Text(title).font(MacRollappStyle.font(20, weight: 600))
                        .accessibilityAddTraits(.isHeader)
                    Text(subtitle).font(MacRollappStyle.font(14)).foregroundStyle(MacRollappStyle.muted)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                Button(action: close) { MacRollappControl(symbol: "xmark") }
                    .buttonStyle(.plain)
                    .keyboardShortcut(.cancelAction)
                    .accessibilityLabel("Закрыть")
            }
            .padding(16)
            ScrollView {
                VStack(alignment: .leading, spacing: 16, content: fields)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(16)
            }
            if let error {
                Text(error).font(MacRollappStyle.font(14))
                    .foregroundStyle(MacRollappStyle.destructive)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, 16)
            }
            HStack(spacing: MacRollappStyle.gap, content: actions).padding(16)
        }
        .disabled(busy)
    }
}

private struct MacWishlistField: View {
    let title: String
    @Binding var value: String

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(title).font(MacRollappStyle.font(16, weight: 600)).accessibilityHidden(true)
            TextField(title, text: $value).textFieldStyle(.plain)
                .padding(.horizontal, 14)
                .frame(minHeight: 48)
                .background(MacRollappStyle.background, in: RoundedRectangle(cornerRadius: 12))
                .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(MacRollappStyle.border).allowsHitTesting(false))
        }
    }
}

struct MacWishListEditor: View {
    let list: MacWishList?
    let space: MacWishSpace
    let canDelete: Bool
    let close: () -> Void
    let delete: (String) async throws -> Void
    let save: (MacWishListDraft) async throws -> Void
    @State private var title: String
    @State private var description: String
    @State private var visibility: MacWishListVisibility?
    @State private var mutation: WishMutation?
    private var busy: Bool { mutation != nil }
    @State private var confirmingDelete = false
    @State private var error: String?

    init(list: MacWishList?, space: MacWishSpace, canDelete: Bool,
         close: @escaping () -> Void,
         delete: @escaping (String) async throws -> Void, save: @escaping (MacWishListDraft) async throws -> Void) {
        self.list = list
        self.space = space
        self.canDelete = canDelete
        self.close = close
        self.delete = delete
        self.save = save
        _title = State(initialValue: list?.title ?? "")
        _description = State(initialValue: list?.description ?? "")
        _visibility = State(initialValue: list == nil ? .private : list?.privacy.flatMap(MacWishListVisibility.init(rawValue:)))
    }

    var body: some View {
        MacWishlistDrawerForm(title: list == nil ? "Создать список" : "Изменить список",
            subtitle: list == nil ? "Задайте название, описание и приватность нового списка."
                : "Измените название, описание и приватность списка.",
            busy: busy, error: error, close: close) {
            MacWishlistField(title: "Название", value: $title)
            MacWishlistField(title: "Описание", value: $description)
            if visibility != nil {
                Picker("Кто видит список", selection: $visibility) {
                    ForEach(MacWishListVisibility.allCases) { option in
                        Text(option.title).tag(Optional(option))
                    }
                }
            }
        } actions: {
            Button(mutation == .saving ? "Сохраняем…" : list == nil ? "Создать список" : "Сохранить", action: submit)
                .buttonStyle(MacRollappAction(primary: true, expands: true))
                .keyboardShortcut(.defaultAction)
                .disabled(title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            if list != nil {
                Button { confirmingDelete = true } label: { MacRollappControl(symbol: "trash", destructive: true) }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Удалить список")
                    .help(canDelete ? "Удалить список" : "Нельзя удалить единственный список")
                    .disabled(!canDelete)
            }
        }
        .alert("Удалить список?", isPresented: $confirmingDelete, presenting: list) { list in
            Button("Отмена", role: .cancel) {}
            Button("Удалить", role: .destructive) {
                if canDelete { perform(.deleting) { try await delete(list.id) } }
            }
        } message: { list in
            Text("Желания из списка «\(list.title)» останутся в вашем вишлисте. Отменить удаление списка не получится.")
        }
    }

    private func submit() {
        let name = title.trimmingCharacters(in: .whitespacesAndNewlines)
        let details = description.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !busy, !name.isEmpty else { return }
        guard name.utf16.count <= 80, details.utf16.count <= 300 else {
            error = "Название должно быть не длиннее 80 знаков, описание — не длиннее 300."
            return
        }
        if name == "Мои желания" && details == "Всё, чему я буду рад" {
            error = "Выберите другое название или описание для своего списка."
            return
        }
        let draft = MacWishListDraft.editing(list, in: space, title: name, description: details, visibility: visibility)
        perform(.saving) { try await save(draft) }
    }

    private func perform(_ kind: WishMutation, operation: @escaping () async throws -> Void) {
        guard !busy else { return }
        mutation = kind
        error = nil
        Task {
            defer { mutation = nil }
            do { try await operation(); close() }
            catch { self.error = error.localizedDescription }
        }
    }
}

struct MacWishEditor: View {
    let wish: MacWish?
    let space: MacWishSpace
    let listID: String?
    let availableLists: [MacWishList]
    let close: () -> Void
    let delete: (String) async throws -> Void
    let save: (MacWishDraft) async throws -> Void
    @State private var title: String
    @State private var description: String
    @State private var url: String
    @State private var fundraisingURL: String
    @State private var price: String
    @State private var currency: String
    @State private var privateWish: Bool
    @State private var hasEventDate: Bool
    @State private var eventDate: Date
    @State private var selectedLists: Set<String>
    @State private var mutation: WishMutation?
    private var busy: Bool { mutation != nil }
    @State private var confirmingDelete = false
    @State private var error: String?
    private static let currencies = ["RUB", "USD", "EUR", "KZT", "BYN"]

    init(wish: MacWish?, space: MacWishSpace, listID: String?, availableLists: [MacWishList],
         close: @escaping () -> Void,
         delete: @escaping (String) async throws -> Void,
         save: @escaping (MacWishDraft) async throws -> Void) {
        self.wish = wish
        self.space = space
        self.listID = listID
        self.availableLists = availableLists
        self.close = close
        self.delete = delete
        self.save = save
        _title = State(initialValue: wish?.title ?? "")
        _description = State(initialValue: wish?.description ?? "")
        _url = State(initialValue: wish?.url ?? "")
        _fundraisingURL = State(initialValue: wish?.fundraisingUrl ?? "")
        _price = State(initialValue: wish?.price.map { NSDecimalNumber(decimal: $0).stringValue } ?? "")
        _currency = State(initialValue: wish?.currency ?? "RUB")
        _privateWish = State(initialValue: wish == nil || wish?.privacy == "private")
        let initialDate = wish?.eventDate.flatMap(MacWishEventDate.date(from:))
        _hasEventDate = State(initialValue: initialDate != nil)
        _eventDate = State(initialValue: initialDate ?? Date())
        _selectedLists = State(initialValue: Set(wish?.listIds ?? []))
    }

    var body: some View {
        MacWishlistDrawerForm(title: wish == nil ? "Добавить желание" : "Редактирование желания",
            subtitle: wish == nil ? "Заполните основную информацию о желании."
                : "Обновите информацию и списки желания.",
            busy: busy, error: error, close: close) {
                if let cover = wish?.cover {
                    MacRollappStyle.background.aspectRatio(4.0 / 3, contentMode: .fit)
                        .overlay {
                            MacRollappImage(address: cover) {
                                Image(systemName: space.symbol).font(.system(size: 28))
                            }
                        }
                        .clipShape(RoundedRectangle(cornerRadius: 12))
                }
                MacWishlistField(title: "Название", value: $title)
                MacWishlistField(title: "Ссылка", value: $url)
                if showsFundraisingURL {
                    MacWishlistField(title: "Ссылка на сбор", value: $fundraisingURL)
                }
                MacWishlistField(title: "Цена", value: $price)
                Picker("Валюта", selection: $currency) {
                    if !Self.currencies.contains(currency) { Text(currency).tag(currency) }
                    ForEach(Self.currencies, id: \.self) { code in Text(code).tag(code) }
                }
                Toggle("Секретное желание", isOn: $privateWish)
                if space == .events || wish?.eventDate != nil {
                    Toggle("Указать дату события", isOn: $hasEventDate)
                    if hasEventDate {
                        DatePicker("Дата события", selection: $eventDate, displayedComponents: .date)
                            .environment(\.calendar, MacWishEventDate.calendar)
                            .environment(\.locale, Locale(identifier: "ru_RU"))
                    }
                }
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
        } actions: {
            Button(mutation == .saving ? "Сохраняем…" : wish == nil ? "Загадать желание" : "Сохранить", action: submit)
                .buttonStyle(MacRollappAction(primary: true, expands: true))
                .keyboardShortcut(.defaultAction)
                .disabled(title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            if wish != nil {
                Button { confirmingDelete = true } label: { MacRollappControl(symbol: "trash", destructive: true) }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Удалить желание")
                    .help("Удалить желание")
            }
        }
        .alert("Удалить желание?", isPresented: $confirmingDelete, presenting: wish) { wish in
            Button("Отмена", role: .cancel) {}
            Button("Удалить", role: .destructive) { perform(.deleting) { try await delete(wish.id) } }
        } message: { wish in
            Text("«\(wish.title)» будет удалено из всех списков. Отменить удаление не получится.")
        }
    }

    private func submit() {
        let name = title.trimmingCharacters(in: .whitespacesAndNewlines)
        let address = url.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !busy, !name.isEmpty else { return }
        guard name.utf16.count <= 160, description.utf16.count <= 1000, address.utf16.count <= 2000 else {
            error = "Проверьте длину названия, описания и ссылки."
            return
        }
        if !address.isEmpty && address != wish?.url && !MacWishDraft.isCompleteWebAddress(address) {
            error = "Введите полную ссылку, начинающуюся с https:// или http://."
            return
        }
        let fundraiser = showsFundraisingURL
            ? MacWishDraft.editedFundraisingURL(fundraisingURL, original: wish?.fundraisingUrl) : nil
        if let fundraiser, !fundraiser.isEmpty,
           fundraiser.utf16.count > 2000 || !MacWishDraft.isCompleteWebAddress(fundraiser) {
            error = "Проверьте ссылку на сбор. Укажите полный адрес, начинающийся с https:// или http://."
            return
        }
        let memberships: [String]?
        if let wish {
            memberships = MacWishDraft.editedMemberships(original: wish.listIds ?? [], selected: selectedLists,
                                                          editableIDs: availableLists.map(\.id))
        } else {
            memberships = listID.map { [$0] } ?? []
        }
        let amount: Decimal?
        do { amount = try MacWishDraft.parsedPrice(price) }
        catch { self.error = error.localizedDescription; return }
        var draft = MacWishDraft(title: name, description: description, url: address,
                                 space: wish == nil ? space.rawValue : nil, listIds: memberships,
                                 privacy: MacWishDraft.editedPrivacy(isPrivate: privateWish, original: wish?.privacy,
                                                                     creating: wish == nil))
        draft.price = amount
        draft.changesPrice = amount != wish?.price
        draft.currency = currency == (wish?.currency ?? "RUB") ? nil : currency
        draft.fundraisingUrl = fundraiser
        if space == .events || wish?.eventDate != nil {
            draft.eventDate = hasEventDate ? MacWishEventDate.key(from: eventDate) : nil
            draft.changesEventDate = draft.eventDate != wish?.eventDate
        }
        perform(.saving) { try await save(draft) }
    }

    private func perform(_ kind: WishMutation, operation: @escaping () async throws -> Void) {
        guard !busy else { return }
        mutation = kind
        error = nil
        Task {
            defer { mutation = nil }
            do { try await operation(); close() }
            catch { self.error = error.localizedDescription }
        }
    }

    private var showsFundraisingURL: Bool {
        space == .products || !(wish?.fundraisingUrl ?? "").isEmpty
    }
}
