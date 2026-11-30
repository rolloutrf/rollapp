import SwiftUI

struct BusinessOfferItem: Decodable, Identifiable {
    let id: String
    let title: String
    let priceRolls: Int?
    let itemType: String?
}

private enum BusinessOfferSphere: String, CaseIterable, Identifiable {
    case identity, health, education, career
    var id: Self { self }
    var title: String {
        switch self {
        case .identity: NativeSphere.identity.rawValue
        case .health: NativeSphere.health.rawValue
        case .education: NativeSphere.education.rawValue
        case .career: NativeSphere.career.rawValue
        }
    }

    static func allowed(_ category: String?) -> [Self] {
        switch category {
        case nil: allCases
        case "psychologist-coach": [.identity]
        case "doctor": [.health]
        case "teacher": [.education]
        case "career-consultant": [.career]
        default: []
        }
    }
}

struct NativeBusinessOfferComposer: View {
    @EnvironmentObject private var store: RollappStore
    let account: RollappAccount
    let refresh: Int
    let showOffers: () -> Void
    @Binding var creating: Bool
    @Binding var canCreate: Bool
    @State private var items: Result<[BusinessOfferItem], Error>?
    @State private var selected = ""
    @State private var sending: BusinessOfferItem?
    @State private var sent = false
    @State private var revision = 0

    private struct Response: Decodable { let items: [BusinessOfferItem] }
    private var spheres: [BusinessOfferSphere] { BusinessOfferSphere.allowed(account.businessCategory) }

    static func acceptsItems(for account: RollappAccount) -> Bool {
        account.accountType == "business" && !BusinessOfferSphere.allowed(account.businessCategory).isEmpty
    }

    var body: some View {
        if !spheres.isEmpty {
            VStack(alignment: .leading, spacing: 16) {
                switch items {
                case let .success(items):
                    if items.isEmpty {
                        RollappEmptyState(symbol: "shippingbox", title: "У вашего бизнеса пока нет активных товаров или услуг.",
                            message: "Добавьте товар, чтобы отправить персональное предложение.", compact: true)
                    } else {
                        header
                        Picker("Товар или услуга", selection: $selected) {
                            Text("Выберите товар").tag("")
                            ForEach(items) { item in Text(item.title).tag(item.id) }
                        }
                        .pickerStyle(.menu)
                        .tint(RollappStyle.foreground)
                        .frame(minHeight: RollappStyle.control)
                        .onChange(of: selected) { _, _ in sent = false }
                    }
                    if let item = items.first(where: { $0.id == selected }) {
                        if sent {
                            Text("Предложение отправлено. Получатель увидит товар или услугу в разделе «Предложения».")
                                .font(RollappStyle.font(18))
                        }
                        Button(sent ? "Новый оффер" : "Рекомендовать с оффером") {
                            sending = item
                        }
                        .buttonStyle(RollappPageActionStyle())
                    }
                case let .failure(error):
                    header
                    SocialLoadError(title: "Не удалось загрузить товары", error: error) { revision += 1 }
                case nil:
                    header
                    ProgressView("Загружаем товары…")
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .task(id: [refresh, revision]) { await load() }
            .sheet(isPresented: $creating) {
                NativeBusinessOfferItemForm(spheres: spheres) { id in
                    selected = id
                    revision += 1
                }
            }
            .sheet(item: $sending) { item in
                NativeBusinessOfferSendForm(item: item, accountID: account.id) { sent = true }
            }
        }
    }

    private var header: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Рекомендовать товар").font(RollappStyle.font(24, weight: 600)).accessibilityAddTraits(.isHeader)
            Text("Выберите товар, получателя, персональную цену и срок исполнения.").font(RollappStyle.font(18))
            Button("Предложения", action: showOffers).buttonStyle(RollappPageActionStyle())
        }
    }

    private func load() async {
        canCreate = false
        items = nil
        do {
            let data = try await store.nativeData(path: "/api/personal-offers/items")
            let response = try JSONDecoder().decode(Response.self, from: data)
            try Task.checkCancellation()
            if !response.items.contains(where: { $0.id == selected }) { selected = "" }
            items = .success(response.items)
            canCreate = true
        } catch where !Task.isCancelled && !(error is CancellationError) {
            items = .failure(error)
        } catch {}
    }
}

private struct NativeBusinessOfferItemForm: View {
    @EnvironmentObject private var store: RollappStore
    let spheres: [BusinessOfferSphere]
    let created: (String) -> Void
    @State private var title = ""
    @State private var description = ""
    @State private var price = ""
    @State private var itemType = "product"
    @State private var sphere: BusinessOfferSphere
    @State private var request = BusinessOfferRequest()

    init(spheres: [BusinessOfferSphere], created: @escaping (String) -> Void) {
        self.spheres = spheres
        self.created = created
        _sphere = State(initialValue: spheres.contains(.education) ? .education : spheres.first ?? .education)
    }

    var body: some View {
        RollappForm(title: "Новый товар бизнеса", saveLabel: "Сохранить товар", valid: valid) {
            Section {
                TextField("Название", text: $title)
                TextField("Цена магазина в роллах", text: $price).keyboardType(.numberPad)
                TextField("Описание", text: $description, axis: .vertical).lineLimit(3...8)
                Picker("Тип", selection: $itemType) {
                    Text("Товар").tag("product")
                    Text("Услуга").tag("service")
                }
                Picker("Сфера", selection: $sphere) {
                    ForEach(spheres) { sphere in Text(sphere.title).tag(sphere) }
                }
            } footer: {
                Text("Товар появится в магазине бизнеса. Персональную цену и срок вы укажете при создании оффера.")
            }
        } save: {
            guard valid, let price = Int(price) else { throw RollappAPIError.invalidResponse }
            let data = try await store.nativeJSON(path: "/api/personal-offers/items", method: "POST",
                object: request.prepare(["title": title.trimmed, "description": description.trimmed,
                    "priceRolls": price, "sphere": sphere.rawValue, "itemType": itemType]))
            struct Created: Decodable { struct Item: Decodable { let id: String }; let item: Item }
            created(try JSONDecoder().decode(Created.self, from: data).item.id)
        }
    }

    private var valid: Bool {
        !title.trimmed.isEmpty && title.utf16.count <= 160 && description.utf16.count <= 1200 &&
            spheres.contains(sphere) && Int(price).map { (1...1_000_000).contains($0) } == true
    }
}

struct NativeBusinessOfferSendForm: View {
    private struct Recipient: Decodable, Identifiable { let id: String; let name: String; let username: String }
    private struct Recipients: Decodable { let people: [Recipient] }
    private struct Search: Equatable { let text: String; let recipient: String?; let revision: Int }
    private struct NeedRequest: Equatable { let recipient: String?; let revision: Int }

    @EnvironmentObject private var store: RollappStore
    let item: BusinessOfferItem
    let accountID: String
    let sent: () -> Void
    @State private var query = ""
    @State private var recipient: Recipient?
    @State private var people: Result<[Recipient], Error>?
    @State private var needs: Result<[NativeOfferRecipientNeed], Error>?
    @State private var searchRevision = 0
    @State private var needsRevision = 0
    @State private var price: String
    @State private var duration = 24
    @State private var fulfillment = ""
    @State private var request = BusinessOfferRequest()

    init(item: BusinessOfferItem, accountID: String, sent: @escaping () -> Void) {
        self.item = item
        self.accountID = accountID
        self.sent = sent
        _price = State(initialValue: item.priceRolls.map(String.init) ?? "")
    }

    private var search: Search {
        .init(text: String(query.trimmed.prefix(80)), recipient: recipient?.id, revision: searchRevision)
    }

    var body: some View {
        RollappForm(title: item.title, saveLabel: "Отправить предложение", valid: valid) {
            Section("Получатель") {
                if let recipient {
                    Text("\(recipient.name) · @\(recipient.username)")
                    Button("Изменить") { self.recipient = nil }
                } else {
                    TextField("Имя или username", text: $query).textInputAutocapitalization(.never)
                    switch people {
                    case let .success(people):
                        if people.isEmpty {
                            Text("Здесь появятся покупатели, которые разрешили предложения вашему бренду.")
                                .foregroundStyle(RollappStyle.muted)
                        }
                        ForEach(people) { person in
                            Button("\(person.name) · @\(person.username)") { recipient = person }
                        }
                    case let .failure(error):
                        Text(error.localizedDescription)
                        Button("Повторить") { searchRevision += 1 }
                    case nil: ProgressView("Ищем получателей…")
                    }
                }
            }
            if recipient != nil {
                Section("Активные потребности покупателя") {
                    switch needs {
                    case let .success(needs):
                        if needs.isEmpty { Text("Активных потребностей пока нет") }
                        ForEach(needs) { need in
                            VStack(alignment: .leading, spacing: 4) {
                                Text(need.title).fontWeight(.semibold)
                                if let criteria = need.criteria?.nonempty { Text(criteria) }
                                if let date = need.neededBy?.nonempty {
                                    Text("Получить к \(date)").foregroundStyle(RollappStyle.muted)
                                }
                            }
                        }
                    case let .failure(error):
                        Text(error.localizedDescription)
                        Button("Повторить") { needsRevision += 1 }
                    case nil: ProgressView("Загружаем потребности…")
                    }
                }
            }
            Section {
                TextField("Цена в роллах", text: $price).keyboardType(.numberPad)
                let label = item.itemType == "product" ? "Срок доставки" :
                    item.itemType == "service" ? "Срок оказания услуги" : "Срок исполнения"
                TextField(label, text: $fulfillment, prompt: Text("Например, в течение 3 дней после оплаты"))
                    .accessibilityLabel(label)
                Picker("Срок действия цены", selection: $duration) {
                    ForEach(NativePersonalOfferDuration.options, id: \.0) {
                        Text($0.1).tag($0.0)
                    }
                }
            }
            .disabled(store.isSaving)
        } save: {
            guard valid, let recipient, let price = Int(price) else { throw RollappAPIError.invalidResponse }
            _ = try await store.nativeJSON(path: "/api/personal-offers", method: "POST",
                object: request.prepare(["itemId": item.id, "recipientId": recipient.id, "priceRolls": price,
                    "durationHours": duration, "fulfillmentTerms": fulfillment.trimmed]), expectedAccountID: accountID)
            sent()
        }
        .task(id: search) { await loadPeople(search) }
        .task(id: NeedRequest(recipient: recipient?.id, revision: needsRevision)) { await loadNeeds(recipient?.id) }
    }

    private var valid: Bool {
        recipient != nil && !fulfillment.trimmed.isEmpty && fulfillment.utf16.count <= 240 &&
            Int(price).map { (1...1_000_000).contains($0) } == true
    }

    private func loadPeople(_ target: Search) async {
        people = nil
        guard target.recipient == nil else { return }
        do {
            try await Task.sleep(for: .milliseconds(250))
            var path = URLComponents()
            path.path = "/api/personal-offers/recipients"
            path.queryItems = [.init(name: "search", value: target.text)]
            path.percentEncodedQuery = path.percentEncodedQuery?.replacingOccurrences(of: "+", with: "%2B")
            guard let path = path.string else { throw RollappAPIError.invalidResponse }
            let response = try await store.nativeData(path: path, expectedAccountID: accountID)
            try Task.checkCancellation()
            guard target == search else { return }
            people = .success(try JSONDecoder().decode(Recipients.self, from: response).people)
        } catch where !Task.isCancelled && !(error is CancellationError) && target == search {
            people = .failure(error)
        } catch {}
    }

    private func loadNeeds(_ recipientID: String?) async {
        needs = nil
        guard let recipientID else { return }
        do {
            let result = try await NativeOfferRecipientNeed.load(recipientID, store: store, accountID: accountID)
            try Task.checkCancellation()
            guard recipientID == recipient?.id else { return }
            needs = .success(result)
        } catch where !Task.isCancelled && !(error is CancellationError) && recipientID == recipient?.id {
            needs = .failure(error)
        } catch {}
    }
}

enum NativePersonalOfferDuration {
    static let options = [(1, "1 час"), (24, "24 часа"), (72, "3 дня"), (168, "7 дней"), (720, "30 дней")]
}

struct NativeOfferRecipientNeed: Identifiable, Decodable {
    let id: String
    let title: String
    let criteria: String?
    let neededBy: String?

    static func load(_ recipientID: String, store: RollappStore, accountID: String? = nil) async throws -> [Self] {
        struct Response: Decodable { let needs: [NativeOfferRecipientNeed] }
        guard NativeSharedWishlistRoute.isSegment(recipientID) else { throw RollappAPIError.invalidResponse }
        let response = try await store.nativeData(path: "/api/personal-offers/recipients/" + recipientID + "/needs",
                                                   expectedAccountID: accountID)
        return try JSONDecoder().decode(Response.self, from: response).needs
    }
}

struct BusinessOfferRequest {
    private var signature: Data?
    private var id = UUID()

    mutating func prepare(_ terms: [String: Any]) throws -> [String: Any] {
        let next = try JSONSerialization.data(withJSONObject: terms, options: .sortedKeys)
        if next != signature {
            signature = next
            id = UUID()
        }
        return terms.merging(["idempotencyKey": id.uuidString.lowercased()]) { _, value in value }
    }
}
