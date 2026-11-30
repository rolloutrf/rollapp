import SwiftUI

struct NativePurchaseSubscriptionScreen: View {
    @Environment(\.dismiss) private var dismiss
    @EnvironmentObject private var store: RollappStore
    let accountID: String
    let subscriptionID: String?
    let saved: (Bool) -> Void

    private enum Screen { case details, edit, paid, stop }
    private struct Response: Decodable { let subscription: NativePurchaseSubscription }

    private struct Draft {
        var title = ""
        var amount = ""
        var currency = "RUB"
        var chargeOn = ""
        var intervalMonths = 1
        var leadDays = 3
        var trial = false
        var url = ""

        init(_ subscription: NativePurchaseSubscription? = nil) {
            guard let subscription else { return }
            title = subscription.title
            amount = NativePurchaseMoney.input(subscription.budgetMinor)
            currency = subscription.currency
            chargeOn = subscription.chargeOn
            intervalMonths = subscription.intervalMonths
            leadDays = subscription.leadDays
            trial = subscription.trial
            url = subscription.url
        }

        var payload: [String: Any]? {
            let service = title.trimmed
            let link = url.trimmed
            guard (1...160).contains(service.utf16.count),
                  let budget = NativePurchaseMoney.minor(amount), PlanningDateKey.date(chargeOn) != nil,
                  link.utf16.count <= 2048, link.isEmpty || RollappURL.link(link, allowHTTP: true) != nil else { return nil }
            return ["title": service, "budgetMinor": budget, "currency": currency, "chargeOn": chargeOn,
                    "intervalMonths": intervalMonths, "leadDays": leadDays, "trial": trial, "url": link]
        }
    }

    @State private var newID = UUID().uuidString.lowercased()
    @State private var screen = Screen.details
    @State private var subscription: NativePurchaseSubscription?
    @State private var draft = Draft()
    @State private var paidAmount = ""
    @State private var paidOn = ""
    @State private var busy = false
    @State private var error: String?
    @State private var conflict = false
    @State private var linkCopied = false

    private var currentScreen: Screen { subscriptionID == nil ? .edit : screen }

    private var title: String {
        switch currentScreen {
        case .details: subscription?.title ?? "Подписка"
        case .edit: subscriptionID == nil ? "Новая подписка" : "Изменить подписку"
        case .paid: "Подтверждение списания"
        case .stop: "Остановить напоминания?"
        }
    }

    private var subtitle: String {
        switch currentScreen {
        case .paid: "Запись попадёт в историю покупок. Напоминание перейдёт на следующий период."
        case .stop: "Управление подпиской и её отмена остаются в самом сервисе. История списаний сохранится."
        default: "Напоминание о продлении в To Do."
        }
    }

    var body: some View {
        NativePurchaseForm(title: title, subtitle: subtitle, busy: busy, back: back) {
            if let error {
                Text(error).font(RollappStyle.font(16))
                if subscription == nil && subscriptionID != nil || conflict {
                    Button("Обновить подписку") { Task { await load() } }
                        .buttonStyle(RollappPageActionStyle()).disabled(busy)
                }
            }
            if subscriptionID != nil && subscription == nil {
                if error == nil { ProgressView("Загружаем подписку…") }
            } else {
                Group {
                    switch currentScreen {
                    case .details:
                        if let subscription { details(subscription) }
                    case .edit:
                        fields
                    case .paid:
                        if let subscription { chargeFields(subscription) }
                    case .stop:
                        Button("К подписке") { changeScreen(.details) }.buttonStyle(RollappPageActionStyle())
                    }
                }
                .disabled(busy)
            }
        } footer: {
            switch currentScreen {
            case .edit:
                formButton("Сохранить", enabled: draft.payload != nil) {
                    guard var payload = draft.payload else { return }
                    payload["revision"] = subscription?.revision as Any? ?? NSNull()
                    Task { await submit(payload) }
                }
            case .paid:
                formButton("Сохранить списание", enabled: NativePurchaseMoney.minor(paidAmount) != nil && !paidOn.isEmpty) {
                    guard let amount = NativePurchaseMoney.minor(paidAmount) else { return }
                    review("paid", values: ["amountMinor": amount, "purchasedOn": paidOn])
                }
            case .stop:
                formButton("Остановить", enabled: true, destructive: true) { review("stop") }
            case .details:
                EmptyView()
            }
        }
        .task {
            if subscriptionID != nil { await load() }
        }
    }

    private func formButton(_ label: String, enabled: Bool, destructive: Bool = false, action: @escaping () -> Void) -> some View {
        Button(busy ? "Сохраняем…" : label, role: destructive ? .destructive : nil, action: action)
            .buttonStyle(RollappPageActionStyle(filled: !destructive, stretches: true))
            .disabled(!enabled || busy || conflict)
            .accessibilityLabel(label)
    }

    private func details(_ subscription: NativePurchaseSubscription) -> some View {
        Group {
            if subscription.stopped {
                Text("Напоминания остановлены.")
            } else {
                NativePurchaseField(subscription.trial ? "Первое списание после пробного периода" : "Ближайшее списание") {
                    Text("\(NativePurchaseSchedule.dateLabel(subscription.chargeOn)) · \(subscription.amount)")
                        .font(RollappStyle.font(18, weight: 650))
                }
                NativePurchaseField("Напоминание") {
                    Text("\(NativePurchaseSchedule.dateLabel(subscription.dueOn)) · \(subscription.period)")
                }
                Button("Записать списание") {
                    paidAmount = NativePurchaseMoney.input(subscription.budgetMinor)
                    paidOn = PlanningDateKey.string(Date())
                    changeScreen(.paid)
                }
                .buttonStyle(RollappPageActionStyle(filled: true))
                .disabled(conflict)
            }
            if !subscription.url.isEmpty {
                Button(linkCopied ? "Адрес скопирован" : "Скопировать адрес сервиса") {
                    UIPasteboard.general.string = subscription.url
                    linkCopied = true
                }
                .buttonStyle(RollappPageActionStyle())
            }
            if !subscription.stopped {
                VStack(alignment: .leading, spacing: 8) {
                    Button("Изменить") { draft = Draft(subscription); changeScreen(.edit) }
                    Button("Пропустить период") { review("skip") }
                    Button("Остановить напоминания", role: .destructive) { changeScreen(.stop) }
                }
                .buttonStyle(RollappPageActionStyle())
                .disabled(conflict)
            }
        }
    }

    private var fields: some View {
        Group {
            NativePurchaseField("Сервис") {
                TextField("Название сервиса", text: $draft.title)
                    .rollappPurchaseInput().accessibilityIdentifier("native-subscription-title")
            }
            NativePurchaseField("Ожидаемая сумма") {
                TextField("0", text: $draft.amount)
                    .keyboardType(.numbersAndPunctuation).rollappPurchaseInput()
                    .accessibilityLabel("Ожидаемая сумма")
            }
            NativePurchaseField("Валюта") {
                Picker("Валюта", selection: $draft.currency) {
                    ForEach(currencyChoices, id: \.self) { Text($0).tag($0) }
                }
                .frame(maxWidth: .infinity, alignment: .leading).rollappPurchaseInput()
            }
            NativePurchaseDateField(label: "Дата списания", value: $draft.chargeOn)
            optionsField("Период", options: NativePurchaseSubscription.periods, selection: $draft.intervalMonths)
            optionsField("Напомнить в To Do", options: NativePurchaseSubscription.leads, selection: $draft.leadDays)
            Toggle("Первое списание после пробного периода", isOn: $draft.trial)
                .frame(minHeight: RollappStyle.control)
            NativePurchaseField("Ссылка на управление") {
                TextField("Необязательно", text: $draft.url)
                    .keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled()
                    .rollappPurchaseInput().accessibilityLabel("Ссылка на управление")
            }
            if let amount = NativePurchaseMoney.minor(draft.amount), !draft.chargeOn.isEmpty {
                NativePurchaseLimitPreview(accountID: accountID, dueOn: draft.chargeOn, currency: draft.currency,
                                           minor: amount, previous: subscription.map {
                    .init(dueOn: $0.chargeOn, currency: $0.currency, minor: $0.budgetMinor)
                })
            }
        }
    }

    private var currencyChoices: [String] {
        let currencies = NativePurchaseMoney.currencies
        return currencies.contains(draft.currency) ? currencies : currencies + [draft.currency]
    }

    private func optionsField(_ label: String, options: [Int: String], selection: Binding<Int>) -> some View {
        NativePurchaseField(label) {
            Picker(label, selection: selection) {
                ForEach(options.keys.sorted(), id: \.self) { Text(options[$0] ?? "").tag($0) }
            }
            .frame(maxWidth: .infinity, alignment: .leading).rollappPurchaseInput()
        }
    }

    private func chargeFields(_ subscription: NativePurchaseSubscription) -> some View {
        Group {
            NativePurchaseField("Списали, \(subscription.currency)") {
                TextField("0", text: $paidAmount)
                    .keyboardType(.numbersAndPunctuation).rollappPurchaseInput()
                    .accessibilityLabel("Фактическая сумма списания")
            }
            NativePurchaseDateField(label: "Фактическая дата списания", value: $paidOn)
            Button("К подписке") { changeScreen(.details) }
                .buttonStyle(RollappPageActionStyle())
        }
    }

    private func back() {
        if subscriptionID == nil || currentScreen == .details { dismiss() }
        else { changeScreen(.details) }
    }

    private func changeScreen(_ next: Screen) {
        screen = next
        error = nil
    }

    private func load() async {
        guard !busy, let id = subscriptionID, let path = NativePurchaseSubscription.path(id) else { return }
        busy = true
        defer { busy = false }
        do {
            let bytes = try await store.nativeData(path: path, expectedAccountID: accountID)
            let current = try JSONDecoder().decode(Response.self, from: bytes).subscription
            try Task.checkCancellation()
            guard UUID(uuidString: current.id) == UUID(uuidString: id) else { throw RollappAPIError.invalidResponse }
            subscription = current
            if current.stopped { screen = .details }
            conflict = false
            error = nil
        } catch {
            display(error)
        }
    }

    private func review(_ action: String, values: [String: Any] = [:]) {
        guard let subscription, !subscription.stopped, !conflict else { return }
        var payload = values
        payload["action"] = action
        payload["revision"] = subscription.revision
        Task { await submit(payload, action: action) }
    }

    private func submit(_ payload: [String: Any], action: String? = nil) async {
        guard !busy, !conflict, let path = NativePurchaseSubscription.path(subscriptionID ?? newID) else { return }
        busy = true
        error = nil
        defer { busy = false }
        do {
            _ = try await store.nativeJSON(path: action == nil ? path : path + "/review", method: "POST",
                                           object: payload, expectedAccountID: accountID)
            saved(action == "paid")
            dismiss()
        } catch {
            display(error)
        }
    }

    private func display(_ cause: Error) {
        guard !(cause is CancellationError) else { return }
        if case RollappAPIError.response(409, _) = cause { conflict = true }
        error = cause.localizedDescription
    }
}
