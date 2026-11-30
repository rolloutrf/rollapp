import SwiftUI

struct NativePurchaseCollaboration: Decodable, Identifiable {
    enum Role: String, Decodable { case owner, household, seller }

    struct Offer: Decodable {
        let product: String
        let totalMinor: Int
        let deliveryOn: String
        let url: String
    }

    struct Recipient: Decodable, Identifiable {
        let id: String
        let username: String
        let role: Role
        let city: String?
        let pledgeMinor: Int?
        let offer: Offer?
    }

    let id: String
    let role: Role
    let ownerUsername: String
    let title: String
    let criteria: String
    let neededBy: String
    let currency: String
    let budgetMinor: Int?
    let assignedTo: String?
    let bought: Bool?
    let recipients: [Recipient]?
    let ownOffer: Offer?
    let city: String?

    var summary: String {
        switch role {
        case .owner:
            "Приглашено: \(recipients?.count ?? 0) · Предложений: \(recipients?.filter { $0.offer != nil }.count ?? 0)"
        case .household:
            "Общая покупка с @\(ownerUsername)"
        case .seller:
            "Запрос продавцу от @\(ownerUsername)"
        }
    }

    var rankedOffers: [Recipient] {
        guard role == .owner, let budgetMinor else { return [] }
        let offers = (recipients ?? []).compactMap { recipient in recipient.offer.map { (recipient, $0) } }
        func rank(_ offer: Offer) -> Int {
            (offer.totalMinor > budgetMinor ? 1 : 0) + (!neededBy.isEmpty && offer.deliveryOn > neededBy ? 1 : 0)
        }
        return offers.sorted { left, right in
            if rank(left.1) != rank(right.1) { return rank(left.1) < rank(right.1) }
            if left.1.totalMinor != right.1.totalMinor { return left.1.totalMinor < right.1.totalMinor }
            return left.1.deliveryOn < right.1.deliveryOn
        }.map(\.0)
    }
}

struct NativePurchaseCollaborationRoute: Identifiable {
    let id: String
    let title: String
    let criteria: String?
    let neededBy: String?
    let canReview: Bool

    init(plan: NativeScheduledPurchase) {
        id = plan.id
        title = plan.title
        criteria = plan.need?.criteria
        neededBy = plan.need?.neededBy
        canReview = true
    }

    init(record: NativePurchaseCollaboration, canReview: Bool) {
        id = record.id
        title = record.title
        criteria = record.criteria
        neededBy = record.neededBy
        self.canReview = canReview && record.role == .owner
    }
}

struct NativePurchaseCollaborationScreen: View {
    private struct Response: Decodable { let collaboration: NativePurchaseCollaboration? }

    private enum InviteRole: String, CaseIterable {
        case household, seller
        var title: String { self == .household ? "Участник общей покупки" : "Продавец" }
    }

    @Environment(\.dismiss) private var dismiss
    @EnvironmentObject private var store: RollappStore
    let route: NativePurchaseCollaborationRoute
    let accountID: String
    let saved: () -> Void
    var openReview: (() -> Void)?

    @State private var record: NativePurchaseCollaboration?
    @State private var loaded = false
    @State private var busy = false
    @State private var error: String?
    @State private var refreshRequired = false

    @State private var username = ""
    @State private var inviteRole = InviteRole.household
    @State private var city = ""
    @State private var amount = ""
    @State private var product = ""
    @State private var productURL = ""
    @State private var deliveryDate = ""
    @State private var copiedOfferID: String?

    private var role: NativePurchaseCollaboration.Role? { loaded ? record?.role ?? .owner : nil }
    private var path: String { "/api/dashboard/purchase-collaborations/" + route.id }

    var body: some View {
        NativePurchaseForm(title: record?.title ?? route.title,
                           subtitle: role == .seller ? "Ответ на запрос покупателя" : "Общая покупка и предложения продавцов",
                           busy: busy, back: { dismiss() }) {
            if let error {
                Text(error).font(RollappStyle.font(16)).foregroundStyle(.orange)
                    .accessibilityIdentifier("native-purchase-collaboration-error")
                if !loaded || refreshRequired {
                    Button(loaded ? "Обновить покупку" : "Повторить") { Task { await load() } }
                        .buttonStyle(RollappPageActionStyle()).disabled(busy)
                }
            }
            if let role {
                Group {
                    context
                    if role == .owner {
                        ownerDetails
                        inviteFields
                    } else if let record {
                        recipientFields(record)
                    }
                }
                .disabled(busy || refreshRequired)
            } else if error == nil {
                ProgressView("Загружаем покупку…")
            }
        } footer: {
            if let role {
                let label = role == .owner ? "Пригласить" : role == .seller ? "Сохранить предложение" : "Сохранить долю"
                Button(busy ? "Сохраняем…" : label) {
                    guard let payload else { return }
                    Task { await submit(payload) }
                }
                .buttonStyle(RollappPageActionStyle(filled: true, stretches: true))
                .accessibilityLabel(label)
                .disabled(busy || refreshRequired || payload == nil)
            }
        }
        .task { await load() }
    }

    private var context: some View {
        Group {
            if let criteria = (record?.criteria ?? route.criteria)?.nonempty {
                Text(criteria).textSelection(.enabled)
            }
            if let city = record?.city?.nonempty { Text("Город доставки: " + city) }
            if let date = (record?.neededBy ?? route.neededBy)?.nonempty {
                Text("Получить к " + NativePurchaseSchedule.dateLabel(date))
            }
            if role == .seller {
                if record?.ownOffer != nil { badge("Предложение сохранено") }
            } else if let record {
                if let budget = record.budgetMinor {
                    let pledged = (record.recipients ?? []).reduce(0) { $0 + ($1.pledgeMinor ?? 0) }
                    let contributions = pledged > 0 ? " · Участники готовы внести " + money(pledged, record) : ""
                    Text("Бюджет " + money(budget, record) + contributions)
                }
                if record.bought == true {
                    badge("Участник сообщил о покупке")
                } else if let member = record.recipients?.first(where: { $0.id == record.assignedTo }) {
                    Text("Покупку взял @\(member.username)")
                }
            }
        }
    }

    @ViewBuilder private var ownerDetails: some View {
        if let record, record.role == .owner {
            if record.bought == true, route.canReview, let openReview {
                Button("К пересмотру покупки", action: openReview).buttonStyle(RollappPageActionStyle())
            }
            if let recipients = record.recipients, !recipients.isEmpty {
                VStack(alignment: .leading, spacing: 8) {
                    ForEach(recipients) { recipient in
                        HStack(spacing: RollappStyle.gap) {
                            VStack(alignment: .leading, spacing: 4) {
                                Text("@\(recipient.username)")
                                Text(recipientDescription(recipient, record: record))
                                    .font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
                            }
                            .frame(maxWidth: .infinity, alignment: .leading)
                            Button { action("revoke", extra: ["recipientId": recipient.id]) } label: {
                                RollappControl(symbol: "xmark")
                            }
                            .buttonStyle(.plain)
                            .accessibilityLabel("Отозвать приглашение для @" + recipient.username)
                        }
                        .padding(12).collaborationCard()
                    }
                }
                .accessibilityElement(children: .contain)
                .accessibilityLabel("Приглашённые участники")
            }
            if !record.rankedOffers.isEmpty {
                Text("Ответы продавцов").font(RollappStyle.font(20, weight: 650)).accessibilityAddTraits(.isHeader)
                Text("Сумму и дату доставки указал продавец.").font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
                ForEach(record.rankedOffers) { recipient in
                    if let offer = recipient.offer { offerCard(offer, recipient: recipient, record: record) }
                }
            }
        }
    }

    private func recipientDescription(_ recipient: NativePurchaseCollaboration.Recipient,
                                      record: NativePurchaseCollaboration) -> String {
        if recipient.role == .seller { return "Продавец · " + (recipient.city ?? "") }
        if let minor = recipient.pledgeMinor, minor > 0 { return "Готов внести " + money(minor, record) }
        return "Участник общей покупки"
    }

    private func offerCard(_ offer: NativePurchaseCollaboration.Offer,
                           recipient: NativePurchaseCollaboration.Recipient, record: NativePurchaseCollaboration) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(offer.product).font(RollappStyle.font(18, weight: 650))
            Text(money(offer.totalMinor, record) + " с доставкой · до " + NativePurchaseSchedule.dateLabel(offer.deliveryOn))
            if let budget = record.budgetMinor {
                badge(offer.totalMinor <= budget ? "В бюджете" : "Дороже бюджета")
            }
            if !record.neededBy.isEmpty {
                badge(offer.deliveryOn <= record.neededBy ? "К нужной дате" : "Позже нужной даты")
            }
            if RollappURL.link(offer.url, allowHTTP: true) != nil {
                Button(copiedOfferID == recipient.id ? "Адрес скопирован" : "Скопировать адрес предложения") {
                    UIPasteboard.general.string = offer.url
                    copiedOfferID = recipient.id
                }
                .buttonStyle(RollappPageActionStyle())
                .accessibilityLabel(copiedOfferID == recipient.id ? "Адрес скопирован" : "Скопировать предложение @" + recipient.username)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(12).collaborationCard()
    }

    private var inviteFields: some View {
        Group {
            NativePurchaseField("Кого пригласить") {
                Picker("Кого пригласить", selection: $inviteRole) {
                    ForEach(InviteRole.allCases, id: \.self) { Text($0.title).tag($0) }
                }
                .frame(maxWidth: .infinity, alignment: .leading).rollappPurchaseInput()
            }
            let label = inviteRole == .seller ? "Имя бизнес-аккаунта" : "Имя пользователя"
            NativePurchaseField(label) {
                TextField("@имя", text: $username).textInputAutocapitalization(.never).autocorrectionDisabled()
                    .rollappPurchaseInput().accessibilityLabel(label)
                Text(inviteRole == .seller ? "Продавец увидит требования, город и нужную дату."
                     : "Участник увидит требования, бюджет и статус этой покупки.")
                    .font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
            }
            if inviteRole == .seller {
                NativePurchaseField("Город доставки") {
                    TextField("Город", text: $city).rollappPurchaseInput().accessibilityLabel("Город доставки")
                }
            }
        }
    }

    private func recipientFields(_ record: NativePurchaseCollaboration) -> some View {
        let seller = record.role == .seller
        return Group {
            if !seller, record.bought != true {
                if record.assignedTo == nil {
                    Button("Взять покупку") { action("claim") }.buttonStyle(RollappPageActionStyle())
                } else if record.assignedTo == accountID {
                    Button("Сообщить, что куплено") { action("bought") }.buttonStyle(RollappPageActionStyle())
                    Button("Освободить покупку") { action("release") }.buttonStyle(RollappPageActionStyle())
                }
            }
            if seller {
                NativePurchaseField("Товар") {
                    TextField("Название товара", text: $product).rollappPurchaseInput().accessibilityLabel("Товар")
                }
                NativePurchaseField("Ссылка на товар") {
                    TextField("Адрес", text: $productURL).keyboardType(.URL).textInputAutocapitalization(.never)
                        .autocorrectionDisabled().rollappPurchaseInput().accessibilityLabel("Ссылка на товар")
                }
                NativePurchaseDateField(label: "Дата доставки", value: $deliveryDate)
            }
            let label = seller ? "Итого с доставкой" : "Готов внести"
            NativePurchaseField(label + ", " + record.currency) {
                TextField("Сумма", text: $amount).keyboardType(.numbersAndPunctuation).rollappPurchaseInput()
                    .accessibilityLabel(label)
                if !seller {
                    Text("Это обещанная доля. Для её отмены укажите 0.")
                        .font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
                }
            }
            Button("Отклонить приглашение") { action("decline") }.buttonStyle(RollappPageActionStyle())
        }
    }

    private func badge(_ title: String) -> some View {
        Text(title).font(RollappStyle.font(13, weight: 600))
            .padding(.horizontal, 10).padding(.vertical, 6)
            .background(RollappStyle.secondary, in: Capsule())
    }

    private func money(_ minor: Int, _ record: NativePurchaseCollaboration) -> String {
        NativePurchaseMoney.format(minor, record.currency)
    }

    private var payload: [String: Any]? {
        switch role {
        case .owner:
            let handle = username.trimmed
            let deliveryCity = inviteRole == .seller ? city.trimmed : ""
            guard handle.range(of: #"^@?[\p{L}0-9_.-]{1,80}$"#, options: .regularExpression) != nil,
                  inviteRole != .seller || (1...100).contains(deliveryCity.utf16.count) else { return nil }
            return ["action": "invite", "username": handle, "role": inviteRole.rawValue, "city": deliveryCity]
        case .seller:
            let name = product.trimmed
            let address = productURL.trimmed
            guard (1...160).contains(name.utf16.count), (1...2048).contains(address.utf16.count),
                  RollappURL.link(address, allowHTTP: true) != nil, PlanningDateKey.date(deliveryDate) != nil,
                  let minor = NativePurchaseMoney.minor(amount), minor > 0 else { return nil }
            return ["action": "offer", "product": name, "url": address, "deliveryOn": deliveryDate, "totalMinor": minor]
        case .household:
            guard let budget = record?.budgetMinor, let minor = NativePurchaseMoney.minor(amount), minor <= budget else { return nil }
            return ["action": "pledge", "minor": minor]
        case nil:
            return nil
        }
    }

    private func action(_ action: String, extra: [String: Any] = [:]) {
        var body = extra
        body["action"] = action
        Task { await submit(body) }
    }

    private func load() async {
        guard !busy else { return }
        busy = true
        defer { busy = false }
        do {
            guard NativePurchaseSchedule.needID(route.id) else { throw RollappAPIError.invalidResponse }
            let data = try await store.nativeData(path: path, expectedAccountID: accountID)
            let current = try decode(data)
            try Task.checkCancellation()
            record = current
            if !loaded {
                if let offer = current?.ownOffer {
                    product = offer.product
                    productURL = offer.url
                    deliveryDate = offer.deliveryOn
                    amount = NativePurchaseMoney.input(offer.totalMinor)
                } else if let pledge = current?.recipients?.first(where: { $0.id == accountID })?.pledgeMinor {
                    amount = NativePurchaseMoney.input(pledge)
                }
            }
            loaded = true
            refreshRequired = false
            error = nil
        } catch { display(error) }
    }

    private func submit(_ payload: [String: Any]) async {
        guard loaded, !busy, !refreshRequired, NativePurchaseSchedule.needID(route.id) else { return }
        busy = true
        error = nil
        defer { busy = false }
        do {
            let data = try await store.nativeJSON(path: path, method: "POST", object: payload, expectedAccountID: accountID)
            record = try decode(data)
            if payload["action"] as? String == "invite" { username = "" }
            saved()
            if record == nil { dismiss() }
        } catch { display(error) }
    }

    private func decode(_ data: Data) throws -> NativePurchaseCollaboration? {
        let item = try JSONDecoder().decode(Response.self, from: data).collaboration
        guard item == nil || item?.id == route.id else { throw RollappAPIError.invalidResponse }
        return item
    }

    private func display(_ cause: Error) {
        guard !(cause is CancellationError) else { return }
        if case RollappAPIError.response(409, _) = cause { refreshRequired = true }
        if case let RollappAPIError.response(code, _) = cause, code == 403 || code == 404 {
            record = nil
            loaded = false
            refreshRequired = true
        }
        error = cause.localizedDescription
    }
}

private extension View {
    func collaborationCard() -> some View {
        background(RollappStyle.card, in: RoundedRectangle(cornerRadius: 12))
            .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(RollappStyle.border).allowsHitTesting(false))
    }
}
