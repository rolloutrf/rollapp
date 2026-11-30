import SwiftUI

struct NativeWishPurchasePlanScreen: View {
    private struct Loaded: Decodable {
        struct Plan: Decodable {
            let dueOn: String
            let budgetMinor: Int?
            let currency: String?
            let priceWatch: NativePurchasePriceWatch?
        }

        let plan: Plan
        let revision: String?
        let isOpen: Bool
    }

    @Environment(\.dismiss) private var dismiss
    @EnvironmentObject private var store: RollappStore
    let wish: RollappWish
    let accountID: String
    let saved: (String) -> Void

    @State private var loaded: Loaded?
    @State private var budget = ""
    @State private var dueOn = ""
    @State private var watchesPrice = false
    @State private var country = "RU"
    @State private var busy = false
    @State private var conflict = false
    @State private var error: String?

    private var amount: Int? { NativePurchaseMoney.minor(budget).flatMap { $0 > 0 ? $0 : nil } }
    private var currency: String { loaded?.plan.currency ?? wish.currency ?? "RUB" }
    private var sourceAvailable: Bool { RollappURL.link(wish.url, allowHTTP: true) != nil }

    var body: some View {
        NativePurchaseForm(title: "Запланировать покупку", subtitle: wish.title, busy: busy, back: { dismiss() }) {
            if let error {
                Text(error).font(RollappStyle.font(16))
                if loaded == nil || conflict {
                    Button("Обновить план") { Task { await load() } }
                        .buttonStyle(RollappPageActionStyle()).disabled(busy)
                }
            }
            if let loaded {
                fields(loaded).disabled(busy)
            } else if error == nil {
                ProgressView("Загружаем план…")
            }
        } footer: {
            Button(busy ? "Сохраняем…" : "Сохранить") { Task { await submit() } }
                .buttonStyle(RollappPageActionStyle(filled: true, stretches: true))
                .disabled(busy || conflict || loaded == nil || amount == nil || dueOn.isEmpty)
                .accessibilityLabel("Сохранить план покупки")
        }
        .task { await load() }
    }

    private func fields(_ loaded: Loaded) -> some View {
        Group {
            NativePurchaseField("Бюджет, \(currency)") {
                TextField("Сумма", text: $budget)
                    .keyboardType(.numbersAndPunctuation).rollappPurchaseInput()
                    .accessibilityLabel("Бюджет покупки")
            }
            if !budget.trimmed.isEmpty && amount == nil {
                Text("Укажите сумму больше нуля, до двух знаков после запятой.")
                    .font(RollappStyle.font(13)).foregroundStyle(.orange)
            }
            NativePurchaseDateField(label: "Дата пересмотра", value: $dueOn)
            if let amount, !dueOn.isEmpty {
                NativePurchaseLimitPreview(accountID: accountID, dueOn: dueOn, currency: currency,
                                            minor: amount, previous: previousLimit(loaded))
            }
            Toggle("Сообщить, когда цена с доставкой уложится в бюджет", isOn: $watchesPrice)
                .frame(minHeight: RollappStyle.control).disabled(!sourceAvailable && !watchesPrice)
            Text(sourceAvailable
                 ? "Уведомление появится в «Финансах», в разделе «Покупки»."
                 : "Для проверки добавьте ссылку на товар в желание.")
                .font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
            if watchesPrice {
                NativePurchaseField("Страна доставки") {
                    Picker("Страна доставки", selection: $country) {
                        ForEach(NativePurchaseSchedule.deliveryCountries, id: \.self) { code in
                            Text(NativePurchaseSchedule.locale.localizedString(forRegionCode: code) ?? code).tag(code)
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading).rollappPurchaseInput()
                }
            }
            Text("Появится в основном списке To Do.").foregroundStyle(RollappStyle.muted)
        }
    }

    private func previousLimit(_ loaded: Loaded) -> NativePurchaseLimitPreview.Previous? {
        guard loaded.isOpen, let amount = loaded.plan.budgetMinor, let currency = loaded.plan.currency else { return nil }
        return .init(dueOn: loaded.plan.dueOn, currency: currency, minor: amount)
    }

    private func load() async {
        guard !busy, let path = NativePurchaseSchedule.wishPath(wish.id) else { return }
        busy = true
        defer { busy = false }
        do {
            let bytes = try await store.nativeData(path: path, expectedAccountID: accountID)
            let result = try JSONDecoder().decode(Loaded.self, from: bytes)
            try Task.checkCancellation()
            let hasDraft = loaded != nil && conflict
            loaded = result
            if !hasDraft {
                dueOn = result.plan.dueOn
                budget = result.plan.budgetMinor.map(NativePurchaseMoney.input) ?? ""
                watchesPrice = result.plan.priceWatch != nil
                country = result.plan.priceWatch?.country ?? "RU"
            }
            conflict = false
            error = nil
        } catch {
            if !(error is CancellationError) { self.error = error.localizedDescription }
        }
    }

    private func submit() async {
        guard let loaded, !busy, !conflict, let path = NativePurchaseSchedule.wishPath(wish.id),
              let amount, PlanningDateKey.date(dueOn) != nil else { return }
        busy = true
        error = nil
        defer { busy = false }
        do {
            let payload: [String: Any] = ["dueOn": dueOn, "budgetMinor": amount, "currency": currency,
                "revision": loaded.revision as Any? ?? NSNull(), "priceWatchCountry": watchesPrice ? country as Any : NSNull()]
            let bytes = try await store.nativeJSON(path: path, method: "POST", object: payload, expectedAccountID: accountID)
            struct Result: Decodable { let plan: Loaded.Plan }
            let plan = try JSONDecoder().decode(Result.self, from: bytes).plan
            saved(plan.dueOn)
            dismiss()
        } catch {
            if case RollappAPIError.response(409, _) = error { conflict = true }
            if !(error is CancellationError) { self.error = error.localizedDescription }
        }
    }
}
