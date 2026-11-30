import SwiftUI

struct NativePurchaseNeedScreen: View {
    @Environment(\.dismiss) private var dismiss
    @EnvironmentObject private var store: RollappStore

    let accountID: String
    let initialPlan: NativeScheduledPurchase?
    let saved: () -> Void

    private struct Draft {
        var title = ""
        var criteria = ""
        var budget = ""
        var saved = ""
        var currency = "RUB"
        var dueOn = ""
        var neededBy = ""
        var country = "RU"
        var variants: [String] = []

        init(_ plan: NativeScheduledPurchase?) {
            guard let plan else { return }
            title = plan.title
            criteria = plan.need?.criteria ?? ""
            budget = NativePurchaseMoney.input(plan.purchaseBudget.minor)
            if let amount = plan.need?.savedMinor, amount > 0 { saved = NativePurchaseMoney.input(amount) }
            currency = plan.purchaseBudget.currency
            dueOn = plan.dueOn
            neededBy = plan.need?.neededBy ?? ""
            country = plan.need?.country ?? "RU"
            variants = plan.need?.variantIds ?? []
        }

        var budgetMinor: Int? { NativePurchaseMoney.minor(budget).flatMap { $0 > 0 ? $0 : nil } }
        var savedMinor: Int? { saved.trimmed.isEmpty ? 0 : NativePurchaseMoney.minor(saved) }
        var invalidSavings: Bool {
            guard let savedMinor else { return true }
            return budgetMinor.map { savedMinor > $0 } ?? false
        }
    }

    @State private var draft: Draft
    @State private var plan: NativeScheduledPurchase?
    @State private var id: String
    @State private var wishes: [NativePurchaseWishChoice]?
    @State private var error: String?
    @State private var conflict = false
    @State private var busy = false

    init(accountID: String, plan: NativeScheduledPurchase?, saved: @escaping () -> Void) {
        self.accountID = accountID
        self.initialPlan = plan
        self.saved = saved
        _plan = State(initialValue: plan)
        _draft = State(initialValue: Draft(plan))
        _id = State(initialValue: plan?.id ?? "need-" + UUID().uuidString.lowercased())
    }

    private var eligible: [NativePurchaseWishChoice] { wishes?.filter { $0.currency == draft.currency } ?? [] }
    private var choices: [NativePurchaseWishChoice] { eligible.filter { !draft.variants.contains($0.id) } }

    private var payload: [String: Any]? {
        guard wishes != nil, let budget = draft.budgetMinor, let postponed = draft.savedMinor,
              !draft.invalidSavings, !conflict, (1...160).contains(draft.title.trimmed.utf16.count),
              draft.criteria.trimmed.utf16.count <= 500, PlanningDateKey.date(draft.dueOn) != nil,
              draft.neededBy.isEmpty || PlanningDateKey.date(draft.neededBy) != nil,
              draft.variants.allSatisfy({ id in eligible.contains { $0.id == id } }),
              initialPlan == nil || plan?.revision != nil else { return nil }
        return ["title": draft.title.trimmed, "criteria": draft.criteria.trimmed, "budgetMinor": budget,
                "currency": draft.currency, "dueOn": draft.dueOn, "neededBy": draft.neededBy, "country": draft.country,
                "variantIds": draft.variants, "savedMinor": postponed, "revision": plan?.revision as Any? ?? NSNull()]
    }

    var body: some View {
        NativePurchaseForm(title: plan == nil ? "Новая потребность" : "Изменить потребность",
                           subtitle: "Один бюджет и один пересмотр в To Do для всех вариантов.",
                           busy: busy, back: { dismiss() }) {
            if let error {
                Text(error).font(RollappStyle.font(16)).foregroundStyle(.orange)
                if wishes == nil || conflict {
                    Button(conflict ? "Обновить данные" : "Повторить") { Task { await load() } }
                        .buttonStyle(RollappPageActionStyle()).disabled(busy)
                }
            }
            if wishes != nil {
                fields.disabled(busy)
            } else if error == nil {
                ProgressView("Загружаем желания…")
            }
        } footer: {
            Button(busy ? "Сохраняем…" : "Сохранить") { Task { await submit() } }
                .buttonStyle(RollappPageActionStyle(filled: true, stretches: true))
                .disabled(busy || payload == nil)
                .accessibilityLabel("Сохранить потребность")
        }
        .task { await load() }
    }

    private var fields: some View {
        Group {
            NativePurchaseField("Что нужно") {
                TextField("Название потребности", text: $draft.title)
                    .rollappPurchaseInput().accessibilityLabel("Что нужно")
            }
            NativePurchaseField("Требования к товару") {
                TextField("Необязательно", text: $draft.criteria, axis: .vertical)
                    .lineLimit(2...5)
                    .padding(.vertical, 8).rollappPurchaseInput()
                    .accessibilityLabel("Требования к товару")
                hint("Например, совместимая модель или объём упаковки.")
            }
            NativePurchaseField("Бюджет с доставкой") {
                number("Бюджет с доставкой", value: $draft.budget)
            }
            NativePurchaseField("Валюта") {
                Picker("Валюта", selection: Binding(get: { draft.currency }, set: changeCurrency)) {
                    ForEach(currencies, id: \.self) { Text($0).tag($0) }
                }
                .frame(maxWidth: .infinity, alignment: .leading).rollappPurchaseInput()
                .disabled(plan?.replenishment != nil)
            }
            NativePurchaseField("Уже отложили") {
                number("Уже отложили", value: $draft.saved)
                hint(draft.invalidSavings ? "Введите сумму в пределах бюджета потребности."
                     : "Укажите сумму, которую уже отложили на эту покупку.", invalid: draft.invalidSavings)
            }
            NativePurchaseDateField(label: "Дата пересмотра в To Do", value: $draft.dueOn)
            NativePurchaseDateField(label: "Получить к дате", value: $draft.neededBy, clearable: true)
            if let budget = draft.budgetMinor, !draft.dueOn.isEmpty {
                NativePurchaseLimitPreview(accountID: accountID, dueOn: draft.dueOn, currency: draft.currency,
                                           minor: budget, previous: plan.map {
                    .init(dueOn: $0.dueOn, currency: $0.purchaseBudget.currency, minor: $0.purchaseBudget.minor)
                })
            }
            NativePurchaseField("Страна доставки") {
                Picker("Страна доставки", selection: $draft.country) {
                    ForEach(NativePurchaseSchedule.deliveryCountries, id: \.self) { code in
                        Text(NativePurchaseSchedule.locale.localizedString(forRegionCode: code) ?? code).tag(code)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading).rollappPurchaseInput()
            }
            variants
        }
    }

    private var variants: some View {
        NativePurchaseField("Варианты из «Моих желаний»") {
            Menu {
                ForEach(choices) { wish in
                    Button(wish.title) {
                        guard draft.variants.count < 3, !draft.variants.contains(wish.id) else { return }
                        draft.variants.append(wish.id)
                    }
                }
            } label: {
                HStack {
                    Text("Добавить вариант")
                    Spacer(minLength: 0)
                    RollappGlyph(symbol: "chevron.down")
                }
                .rollappPurchaseInput()
            }
            .buttonStyle(.plain)
            .disabled(choices.isEmpty || draft.variants.count >= 3)
            hint("Можно добавить до 3 товаров в этой валюте.")
            ForEach(draft.variants, id: \.self) { id in
                let title = eligible.first(where: { $0.id == id })?.title ?? "Недоступный товар"
                HStack(spacing: RollappStyle.gap) {
                    Text(title).frame(maxWidth: .infinity, alignment: .leading)
                    Button { draft.variants.removeAll { $0 == id } } label: {
                        RollappControl(symbol: "xmark")
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Убрать " + title)
                }
            }
        }
    }

    private var currencies: [String] {
        let defaults = NativePurchaseMoney.currencies
        return defaults.contains(draft.currency) ? defaults : defaults + [draft.currency]
    }

    private func changeCurrency(_ currency: String) {
        guard draft.currency != currency else { return }
        draft.currency = currency
        draft.saved = ""
        draft.variants = []
    }

    private func number(_ label: String, value: Binding<String>) -> some View {
        TextField("Сумма", text: value).keyboardType(.numbersAndPunctuation).rollappPurchaseInput()
            .accessibilityLabel(label)
    }

    private func hint(_ text: String, invalid: Bool = false) -> some View {
        Text(text).font(RollappStyle.font(13)).foregroundStyle(invalid ? .orange : RollappStyle.muted)
    }

    private func load() async {
        guard !busy else { return }
        busy = true
        defer { busy = false }
        do {
            let bytes = try await store.nativeData(path: "/api/dashboard/purchases", expectedAccountID: accountID)
            let data = try JSONDecoder().decode(NativePurchaseSchedule.self, from: bytes)
            try Task.checkCancellation()
            if initialPlan != nil {
                guard let current = data.purchasePlans.first(where: { $0.id == id && $0.need != nil && $0.revision != nil }) else {
                    throw RollappAPIError.response(409, "Этот план уже закрыт")
                }
                plan = current
                if wishes == nil { draft = Draft(current) }
            }
            wishes = data.wishes ?? []
            conflict = false
            error = nil
        } catch {
            display(error)
        }
    }

    private func submit() async {
        guard !busy, NativePurchaseSchedule.needID(id), let payload else { return }
        busy = true
        error = nil
        defer { busy = false }
        do {
            _ = try await store.nativeJSON(path: "/api/dashboard/purchase-needs/" + id, method: "POST",
                                           object: payload, expectedAccountID: accountID)
            saved()
            dismiss()
        } catch { display(error) }
    }

    private func display(_ cause: Error) {
        guard !(cause is CancellationError) else { return }
        if case RollappAPIError.response(409, _) = cause { conflict = true }
        error = cause.localizedDescription
    }
}
