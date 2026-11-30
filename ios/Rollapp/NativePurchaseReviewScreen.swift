import SwiftUI

struct NativePurchaseReviewScreen: View {
    private struct Need: Decodable {
        let criteria: String
        let neededBy: String?
        let preferredWishId: String?
        let variants: [NativePurchaseWishChoice]
    }

    private struct Plan: Decodable {
        struct Replenishment: Decodable { let intervalDays: Int }

        let dueOn: String
        let budgetMinor: Int?
        let currency: String
        let replenishment: Replenishment?
        var priceWatch: NativePurchasePriceWatch?
    }

    private struct Loaded: Decodable {
        struct Decision: Decodable { let outcome: String; let amountMinor: Int? }

        let wish: NativePurchaseWishChoice?
        let need: Need?
        var plan: Plan
        let review: Decision?
        let revision: String
    }

    private enum Choice: String {
        case bought, postpone, declined, skip, replace

        var confirmation: String {
            switch self {
            case .bought: "Подтвердить покупку"
            case .postpone: "Сохранить дату"
            case .declined: "Подтвердить отказ"
            case .skip: "Пропустить пополнение"
            case .replace: "Заменить товар"
            }
        }

        var compactConfirmation: String {
            switch self {
            case .bought, .declined: "Подтвердить"
            case .skip: "Пропустить"
            case .replace: "Заменить"
            case .postpone: "Сохранить дату"
            }
        }
    }

    private enum Feedback: String, CaseIterable {
        case unset = "Пока не оценивать"
        case suited = "Да, запомнить вариант"
        case unsuited = "Нет"
    }

    @Environment(\.dismiss) private var dismiss
    @EnvironmentObject private var store: RollappStore
    let id: String
    let sourceTitle: String
    let accountID: String
    let saved: (Bool) -> Void
    var priceChanged: () -> Void = {}

    @State private var data: Loaded?
    @State private var choice: Choice?
    @State private var decisionDate = PlanningDateKey.string(Date())
    @State private var amount = ""
    @State private var dueOn = ""
    @State private var recurring = false
    @State private var interval = ""
    @State private var variantID = ""
    @State private var feedback = Feedback.unset
    @State private var replacementID = ""
    @State private var alternatives: [NativePurchaseWishChoice]?
    @State private var error: String?
    @State private var conflict = false
    @State private var busy = false
    @State private var checkingPrice = false
    @State private var priceError: String?

    private var title: String { data?.need == nil ? data?.wish?.title ?? sourceTitle : sourceTitle }
    private var today: String { decisionDate }
    private var path: String? { NativePurchaseSchedule.wishPath(id) }

    private var subtitle: String? {
        guard let plan = data?.plan else { return nil }
        return [plan.budgetMinor.map { "Бюджет " + NativePurchaseMoney.format($0, plan.currency) },
                plan.dueOn.isEmpty ? nil : NativePurchaseSchedule.dateLabel(plan.dueOn),
                plan.replenishment.map { "Интервал \($0.intervalDays) дн." }]
            .compactMap { $0 }.joined(separator: " · ")
    }

    private var intervalDays: Int? {
        guard let days = Int(interval), (1...365).contains(days),
              NativePurchaseSchedule.nextReplenishment(from: today, every: days, after: today) != nil else { return nil }
        return days
    }

    var body: some View {
        NativePurchaseForm(title: title, subtitle: subtitle, busy: busy, back: back) {
            if let error {
                Text(error).font(RollappStyle.font(16)).accessibilityIdentifier("native-purchase-review-error")
                if data == nil || conflict {
                    Button("Обновить план") { Task { await load(refreshing: true) } }
                        .buttonStyle(RollappPageActionStyle()).disabled(busy)
                }
            }
            if let data {
                Group {
                    if let choice { decisionFields(choice, data) }
                    else { overview(data) }
                }
                .disabled(busy)
            } else if error == nil {
                ProgressView("Загружаем покупку…")
            }
        } footer: {
            if let data, data.review == nil {
                footer(data)
            }
        }
        .task { await load() }
        .task(id: choice) {
            if choice == .replace { await loadAlternatives() }
        }
    }

    private func overview(_ data: Loaded) -> some View {
        Group {
            if let review = data.review {
                let label = review.outcome == "bought" ? "Куплено" : "Отказ от покупки"
                Text(label + (review.amountMinor.map { " · " + NativePurchaseMoney.format($0, data.plan.currency) } ?? ""))
                    .font(RollappStyle.font(18, weight: 650))
            } else if let need = data.need {
                NativePurchaseNeedVariants(accountID: accountID, needID: id, wishes: need.variants,
                    criteria: need.criteria, neededBy: need.neededBy ?? "", preferredWishID: need.preferredWishId,
                    budget: data.plan.budgetMinor, selectedWishID: variantID) { next in
                    variantID = next
                    feedback = .unset
                }
                .id(data.revision)
                if let wish = need.variants.first(where: { $0.id == variantID }) {
                    NativePurchaseMarketplaceReview(accountID: accountID, wish: wish).id(wish.id)
                }
            } else if let wish = data.wish {
                if let description = wish.description?.nonempty { Text(description).textSelection(.enabled) }
            } else {
                Text("Связанное желание больше недоступно.")
            }
            if data.review == nil, let watch = data.plan.priceWatch {
                watchStatus(watch)
            }
            if data.review == nil, data.need == nil, let wish = data.wish {
                NativePurchaseMarketplaceReview(accountID: accountID, wish: wish).id(wish.id)
            }
        }
    }

    private func watchStatus(_ watch: NativePurchasePriceWatch) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Доставка · " + (NativePurchaseSchedule.locale.localizedString(forRegionCode: watch.country) ?? watch.country))
            if let notice = watch.notice {
                NativePurchasePriceNotice(quote: notice)
            }
            if let check = watch.result {
                if watch.notice == nil || check.status != "within_budget" {
                    Text(check.message).foregroundStyle(RollappStyle.muted)
                }
                if check.status == "above_budget", let quote = check.quote {
                    Text("\(quote.amount) с доставкой · \(quote.store)")
                }
                if check.checkedAt != watch.notice?.checkedAt, let label = NativePurchaseSchedule.checkedAt(check.checkedAt) {
                    Text("Проверено " + label).font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
                }
            } else {
                Text("Ожидается первая проверка цены").foregroundStyle(RollappStyle.muted)
            }
            if let priceError { Text(priceError).font(RollappStyle.font(16)).foregroundStyle(.orange) }
            Button(checkingPrice ? "Проверяем цену…" : "Проверить цену") { Task { await checkPrice() } }
                .buttonStyle(RollappPageActionStyle()).disabled(checkingPrice || conflict)
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Отслеживание цены")
    }

    private func decisionFields(_ choice: Choice, _ data: Loaded) -> some View {
        Group {
            switch choice {
            case .bought:
                if data.need != nil {
                    Text(data.need?.variants.first(where: { $0.id == variantID }).map { "Товар · " + $0.title }
                         ?? "Покупка по потребности").font(RollappStyle.font(16))
                }
                NativePurchaseField("Фактическая сумма, \(data.plan.currency)") {
                    TextField("Необязательно", text: $amount)
                        .keyboardType(.numbersAndPunctuation).rollappPurchaseInput()
                        .accessibilityLabel("Фактическая сумма")
                }
                if !amount.trimmed.isEmpty, NativePurchaseMoney.minor(amount) == nil {
                    Text("Введите сумму с точностью до двух знаков после запятой.")
                        .font(RollappStyle.font(13)).foregroundStyle(.orange)
                }
                if !variantID.isEmpty {
                    NativePurchaseField("Товар подошёл?") {
                        Picker("Товар подошёл?", selection: $feedback) {
                            ForEach(Feedback.allCases, id: \.self) { Text($0.rawValue).tag($0) }
                        }
                        .frame(maxWidth: .infinity, alignment: .leading).rollappPurchaseInput()
                    }
                }
                Toggle("Регулярная покупка", isOn: $recurring)
                    .frame(minHeight: RollappStyle.control)
                if recurring {
                    NativePurchaseField("Интервал пополнения, дней") {
                        TextField("Дни", text: $interval).keyboardType(.numberPad).rollappPurchaseInput()
                            .accessibilityLabel("Интервал пополнения, дней")
                    }
                    if let days = intervalDays, let next = NativePurchaseSchedule.add(days: days, to: today) {
                        Text("Следующее пополнение " + NativePurchaseSchedule.dateLabel(next))
                            .font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
                    } else {
                        Text("Введите целое число от 1 до 365.").font(RollappStyle.font(13)).foregroundStyle(.orange)
                    }
                }
            case .postpone:
                NativePurchaseDateField(label: "Новая дата пересмотра", value: $dueOn)
            case .declined:
                Text("Закрыть этот план покупки?")
            case .skip:
                if let replenishment = data.plan.replenishment,
                   let next = NativePurchaseSchedule.nextReplenishment(from: data.plan.dueOn, every: replenishment.intervalDays, after: today) {
                    Text("Следующее пополнение появится в To Do " + NativePurchaseSchedule.dateLabel(next) + ".")
                }
            case .replace:
                if let alternatives {
                    if alternatives.isEmpty {
                        Text("Добавьте в «Мои желания» другой товар с валютой \(data.plan.currency), чтобы выбрать его здесь.")
                    } else {
                        NativePurchaseField("Товар из «Моих желаний»") {
                            Picker("Товар из «Моих желаний»", selection: $replacementID) {
                                Text("Выбрать желание").tag("")
                                ForEach(alternatives) { Text($0.title).tag($0.id) }
                            }
                            .frame(maxWidth: .infinity, alignment: .leading).rollappPurchaseInput()
                        }
                        Text("Выбранный товар появится в последующих пополнениях. Дата, бюджет и интервал сохранятся.")
                            .font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
                    }
                } else if error == nil {
                    ProgressView("Загружаем желания…")
                } else {
                    Button("Повторить загрузку желаний") { Task { await loadAlternatives() } }
                        .buttonStyle(RollappPageActionStyle())
                }
            }
        }
    }

    private func footer(_ data: Loaded) -> some View {
        Group {
            if let choice {
                Button(busy ? "Сохраняем…" : choice.compactConfirmation, role: choice == .declined ? .destructive : nil) {
                    Task { await submit(choice) }
                }
                .buttonStyle(RollappPageActionStyle(filled: choice != .declined, stretches: true))
                .disabled(busy || checkingPrice || conflict || payload(choice, data: data) == nil)
                .accessibilityLabel(choice.confirmation)
                Button { choose(nil) } label: { RollappControl(symbol: "arrow.counterclockwise") }
                    .buttonStyle(.plain).disabled(busy).accessibilityLabel("Вернуться к покупке")
            } else {
                let hasProduct = data.wish != nil || data.need != nil
                let replenishing = data.plan.replenishment != nil
                Button(hasProduct ? (replenishing ? "Повторить" : "Купил") : (replenishing ? "Заменить" : "Отказаться")) {
                    choose(hasProduct ? .bought : replenishing ? .replace : .declined)
                }
                .buttonStyle(RollappPageActionStyle(filled: true, stretches: true))
                .disabled(busy || conflict || checkingPrice)
                if hasProduct || replenishing {
                    Menu {
                        if replenishing {
                            Button("Пропустить", systemImage: "forward.end") { choose(.skip) }
                            if data.wish != nil && data.need == nil {
                                Button("Заменить", systemImage: "arrow.left.arrow.right") { choose(.replace) }
                            }
                            if data.need != nil {
                                Button("Перенести", systemImage: "calendar") { choose(.postpone) }
                            }
                            if data.wish == nil || data.need != nil {
                                Button("Остановить пополнения", systemImage: "xmark", role: .destructive) { choose(.declined) }
                            }
                        } else {
                            Button("Перенести", systemImage: "calendar") { choose(.postpone) }
                            Button("Отказаться", systemImage: "xmark", role: .destructive) { choose(.declined) }
                        }
                    } label: { RollappControl(symbol: "ellipsis") }
                    .buttonStyle(.plain).disabled(busy || conflict || checkingPrice)
                    .accessibilityLabel("Другие действия с покупкой")
                }
            }
        }
    }

    private func payload(_ choice: Choice, data: Loaded) -> [String: Any]? {
        var body: [String: Any] = ["action": choice.rawValue, "revision": data.revision]
        switch choice {
        case .bought:
            let minor = NativePurchaseMoney.minor(amount)
            guard amount.trimmed.isEmpty || minor != nil, !recurring || intervalDays != nil else { return nil }
            body["amountMinor"] = minor as Any? ?? NSNull()
            body["purchasedOn"] = today
            if recurring { body["intervalDays"] = intervalDays }
            else if data.plan.replenishment != nil { body["intervalDays"] = NSNull() }
            if data.need?.variants.contains(where: { $0.id == variantID }) == true {
                body["wishId"] = variantID
                if feedback != .unset { body["suited"] = feedback == .suited }
            }
        case .postpone:
            guard !dueOn.isEmpty, dueOn != data.plan.dueOn else { return nil }
            body["dueOn"] = dueOn
        case .skip:
            guard let days = data.plan.replenishment?.intervalDays,
                  NativePurchaseSchedule.nextReplenishment(from: data.plan.dueOn, every: days, after: today) != nil else { return nil }
            body["skippedOn"] = today
        case .replace:
            guard alternatives?.contains(where: { $0.id == replacementID }) == true else { return nil }
            body["wishId"] = replacementID
        case .declined:
            break
        }
        return body
    }

    private func choose(_ next: Choice?) {
        choice = next
        decisionDate = PlanningDateKey.string(Date())
        error = nil
        dueOn = data?.plan.dueOn ?? ""
        if next == .bought {
            recurring = data?.plan.replenishment != nil
            interval = String(data?.plan.replenishment?.intervalDays ?? 30)
        } else if next == .replace {
            alternatives = nil
            replacementID = ""
        }
    }

    private func back() {
        if choice != nil { choose(nil) } else { dismiss() }
    }

    private func load(refreshing: Bool = false) async {
        guard !busy else { return }
        busy = true
        defer { busy = false }
        do {
            try await readReview()
            if refreshing { choose(nil) }
        } catch { display(error) }
    }

    private func readReview() async throws {
        guard let path else { throw RollappAPIError.invalidResponse }
        let bytes = try await store.nativeData(path: path + "/review", expectedAccountID: accountID)
        let loaded = try JSONDecoder().decode(Loaded.self, from: bytes)
        try Task.checkCancellation()
        data = loaded
        let preferred = loaded.need?.preferredWishId
        variantID = loaded.need?.variants.first(where: { $0.id == preferred })?.id ?? ""
        feedback = .unset
        conflict = false
        error = nil
        priceError = nil
    }

    private func loadAlternatives() async {
        guard choice == .replace, let plan = data?.plan else { return }
        error = nil
        do {
            struct Choices: Decodable { let wishes: [NativePurchaseWishChoice] }
            let bytes = try await store.nativeData(path: "/api/dashboard/purchases", expectedAccountID: accountID)
            let choices = try JSONDecoder().decode(Choices.self, from: bytes)
            guard choice == .replace, !Task.isCancelled else { return }
            alternatives = choices.wishes.filter { $0.id != data?.wish?.id && $0.currency == plan.currency }
        } catch { if choice == .replace { display(error) } }
    }

    private func checkPrice() async {
        guard let path, !checkingPrice, !busy, !conflict else { return }
        checkingPrice = true
        defer { checkingPrice = false }
        priceError = nil
        do {
            struct Result: Decodable { let priceWatch: NativePurchasePriceWatch? }
            let bytes = try await store.nativeJSON(path: path + "/price-check", method: "POST", object: [:], expectedAccountID: accountID)
            data?.plan.priceWatch = try JSONDecoder().decode(Result.self, from: bytes).priceWatch
            priceChanged()
        } catch {
            if !(error is CancellationError) { priceError = error.localizedDescription }
        }
    }

    private func submit(_ choice: Choice) async {
        guard let path, let data, data.review == nil, !busy, !checkingPrice, !conflict,
              let body = payload(choice, data: data) else { return }
        busy = true
        defer { busy = false }
        error = nil
        do {
            _ = try await store.nativeJSON(path: path + "/review", method: "POST", object: body, expectedAccountID: accountID)
            saved(choice == .bought)
            if choice == .replace {
                try await readReview()
                choose(nil)
            } else {
                dismiss()
            }
        } catch { display(error) }
    }

    private func display(_ cause: Error) {
        guard !(cause is CancellationError) else { return }
        if case RollappAPIError.response(409, _) = cause { conflict = true }
        error = cause.localizedDescription
    }
}
