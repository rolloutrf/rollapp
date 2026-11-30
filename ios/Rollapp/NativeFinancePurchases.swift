import SwiftUI

enum NativePurchaseMoney {
    static let currencies = ["RUB", "USD", "EUR", "KZT", "BYN"]

    static func minor(_ input: String) -> Int? {
        let value = input.trimmingCharacters(in: .whitespacesAndNewlines)
        guard value.range(of: #"^[0-9]{1,9}(?:[,.][0-9]{1,2})?$"#, options: .regularExpression) != nil else { return nil }
        let parts = value.replacingOccurrences(of: ",", with: ".").split(separator: ".")
        guard let whole = Int(parts[0]) else { return nil }
        let decimals = parts.count == 2 ? Int(String(parts[1]).padding(toLength: 2, withPad: "0", startingAt: 0)) ?? 0 : 0
        return whole * 100 + decimals
    }

    static func input(_ amount: Int) -> String {
        let cents = amount % 100
        return cents == 0 ? String(amount / 100) : String(format: "%d,%02d", amount / 100, cents)
    }

    static func format(_ amount: Int, _ currency: String) -> String {
        (Decimal(amount) / Decimal(100)).formatted(
            .currency(code: currency).precision(.fractionLength(amount % 100 == 0 ? 0 : 2))
                .locale(Locale(identifier: "ru_RU")))
    }
}

enum NativePurchasePath {
    static let history = "/api/dashboard/purchase-history"
    static let month = "/api/dashboard/purchase-month"

    static func record(_ id: String) -> String? {
        guard id.hasPrefix("purchase-history:"), id.utf16.count <= 500,
              let segment = id.addingPercentEncoding(withAllowedCharacters:
                .alphanumerics.union(CharacterSet(charactersIn: "-_.~"))) else { return nil }
        return history + "/" + segment
    }

    static func query(_ base: String, name: String, value: String) -> String? {
        guard let url = URL(string: base, relativeTo: RollappURL.origin)?.absoluteURL,
              let target = RollappURL.addingQuery([URLQueryItem(name: name, value: value)], to: url),
              let encoded = URLComponents(url: target, resolvingAgainstBaseURL: false)?.percentEncodedQuery else { return nil }
        return base + "?" + encoded
    }
}

struct NativePurchaseMonth: Decodable {
    struct Total: Decodable, Identifiable {
        let currency: String
        let plannedMinor: Int
        let spentMinor: Int
        let purchaseCount: Int
        let missingAmountCount: Int
        let missingBudgetCount: Int
        var id: String { currency }

        var balance: Int { plannedMinor - spentMinor }
        var incomplete: Bool { missingAmountCount > 0 || missingBudgetCount > 0 }
        var over: Bool { balance < 0 && missingBudgetCount == 0 }
        var planned: String {
            if missingBudgetCount == 0 { return money(plannedMinor) }
            return plannedMinor > 0 ? "От " + money(plannedMinor) : "Не сохранено"
        }
        var spent: String {
            if missingAmountCount == 0 { return money(spentMinor) }
            return missingAmountCount == purchaseCount ? "Не указано" : "От " + money(spentMinor)
        }
        var status: String {
            if over { return "Перерасход " + (missingAmountCount > 0 ? "от " : "") + money(-balance) }
            if incomplete { return "Сравнение неполное" }
            return balance > 0 ? "Осталось " + money(balance) : "Бюджет исчерпан"
        }
        var details: String {
            [missingAmountCount > 0 ? "\(missingAmountCount) без суммы" : nil,
             missingBudgetCount > 0 ? "\(missingBudgetCount) без сохранённого бюджета" : nil]
                .compactMap { $0 }.joined(separator: " · ")
        }

        private func money(_ amount: Int) -> String { NativePurchaseMoney.format(amount, currency) }
    }

    struct Limit: Decodable, Identifiable {
        let currency: String
        let minor: Int
        let openMinor: Int
        let spentMinor: Int
        let missingAmountCount: Int
        var id: String { currency }

        var balance: Int { minor - openMinor - spentMinor }
        var status: String { status(for: balance) }

        func status(for balance: Int) -> String {
            let value = NativePurchaseMoney.format(abs(balance), currency)
            let missing = missingAmountCount > 0
            if balance < 0 { return "Превышение лимита " + (missing ? "от " : "") + value }
            return "Свободно " + (missing ? "до " : "") + value
        }
    }

    let totals: [Total]
    let limits: [Limit]
}

struct NativePurchaseHistoryEntry: Decodable, Identifiable {
    let id: String
    let title: String
    let purchasedOn: String?
    let amountMinor: Int?
    let currency: String
    let changeMinor: Int?
    let needTitle: String?
    let suited: Bool?
    let purchaseType: String?

    var amount: String { amountMinor.map { NativePurchaseMoney.format($0, currency) } ?? "Сумма не указана" }
    var date: String {
        purchasedOn.flatMap(PlanningDateKey.date)?.formatted(
            .dateTime.day().month(.abbreviated).year().locale(Locale(identifier: "ru_RU"))) ?? "Дата не сохранена"
    }
    var change: String? {
        guard let changeMinor else { return nil }
        if changeMinor == 0 { return "Сумма без изменений" }
        return "На \(NativePurchaseMoney.format(abs(changeMinor), currency)) \(changeMinor > 0 ? "дороже" : "дешевле")"
    }
}

private struct NativePurchaseHistoryPage: Decodable {
    let items: [NativePurchaseHistoryEntry]
    let nextCursor: String?
}

struct NativeFinancePurchases: View {
    @Environment(\.horizontalSizeClass) private var horizontalSizeClass
    @Environment(\.scenePhase) private var scenePhase
    @EnvironmentObject private var store: RollappStore
    let accountID: String

    @State private var selectedMonth: String?
    @State private var loadedMonth: String?
    @State private var budget: NativePurchaseMonth?
    @State private var budgetIssue: String?
    @State private var budgetRevision = 0
    @State private var limit: LimitRoute?
    @State private var showingHistory = false
    @State private var history: [NativePurchaseHistoryEntry]?
    @State private var historyLoading = false
    @State private var historyIssue: String?
    @State private var historyRetryStartsOver = false
    @State private var historyRequest = UUID()
    @State private var cursor: String?
    @State private var destination: NativePurchaseDestination?
    @State private var nextDestination: NativePurchaseDestination?
    @State private var importing = false
    @State private var importNotice: String?
    @State private var today = PlanningDateKey.string(Date())
    @State private var schedule: NativePurchaseSchedule?
    @State private var scheduleIssue: String?
    @State private var scheduleRevision = 0
    @State private var scheduleRequest = UUID()

    private struct LimitRoute: Identifiable {
        let id: String
        let budget: NativePurchaseMonth
    }

    private var currentMonth: String { String(today.prefix(7)) }
    private var month: String { min(selectedMonth ?? currentMonth, currentMonth) }

    var body: some View {
        GeometryReader { geometry in
            ScrollView {
                VStack(alignment: .leading, spacing: 24) {
                    Text("Планы, лимиты и траты в валюте покупки.")
                        .font(RollappStyle.font(18)).foregroundStyle(RollappStyle.muted)
                    HStack(spacing: RollappStyle.gap) {
                        Button {
                            showingHistory.toggle()
                            if showingHistory, history == nil { Task { await loadHistory() } }
                        } label: {
                            Text(geometry.size.width < 460 ? "История" : "История покупок")
                                .font(RollappStyle.font(18, weight: 650)).lineLimit(1)
                                .frame(minHeight: RollappStyle.control)
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel("История покупок")
                        .accessibilityAddTraits(showingHistory ? .isSelected : [])
                        Spacer(minLength: 0)
                        Button(geometry.size.width < 460 ? "Импорт" : "Импорт покупок") { importing = true }
                            .buttonStyle(RollappPageActionStyle())
                            .accessibilityLabel("Импорт покупок")
                    }
                    if let importNotice {
                        Text(importNotice).font(RollappStyle.font(16)).foregroundStyle(RollappStyle.muted)
                    }
                    if showingHistory { historyContent(wide: geometry.size.width >= 550) }
                    budgetCard(wide: geometry.size.width >= 550)
                    if let scheduleIssue {
                        Text(scheduleIssue).font(RollappStyle.font(16)).foregroundStyle(RollappStyle.muted)
                        Button("Повторить загрузку покупок") { scheduleRevision += 1 }
                            .buttonStyle(RollappPageActionStyle())
                    } else if schedule == nil {
                        ProgressView("Загружаем покупки…")
                    }
                    if let schedule {
                        NativePurchaseScheduleView(schedule: schedule, today: today, wide: geometry.size.width >= 550) {
                            destination = $0
                        }
                    }
                }
                .frame(maxWidth: 720, alignment: .leading)
                .padding(.horizontal, RollappStyle.inset(geometry.size.width))
                .padding(.top, 8)
                .padding(.bottom, 32)
                .frame(maxWidth: .infinity)
            }
            .rollappTransparentScrollEdge()
            .refreshable {
                await loadBudget(month, revision: budgetRevision)
                if showingHistory { await loadHistory(reset: true) }
                await loadSchedule()
            }
        }
        .task(id: "\(month)/\(budgetRevision)") { [month, budgetRevision] in
            await loadBudget(month, revision: budgetRevision)
        }
        .task(id: scheduleRevision) { await loadSchedule() }
        .task(id: scenePhase) {
            guard scenePhase == .active else { return }
            today = PlanningDateKey.string(Date())
            if schedule?.purchasePlans.contains(where: { $0.priceWatch != nil }) == true {
                await loadSchedule(background: true)
            }
            while !Task.isCancelled {
                do { try await Task.sleep(for: .seconds(60)) }
                catch { break }
                today = PlanningDateKey.string(Date())
                if schedule?.purchasePlans.contains(where: { $0.priceWatch != nil }) == true {
                    await loadSchedule(background: true)
                }
            }
        }
        .sheet(item: $limit) { route in
            NativePurchaseLimitEditor(month: route.id, budget: route.budget, accountID: accountID,
                                      saveInForm: horizontalSizeClass == .regular) {
                limit = nil
                budgetRevision += 1
            }
        }
        .fullScreenCover(item: $destination, onDismiss: openNextDestination) { item in
            NativePurchaseDestinationScreen(destination: item, accountID: accountID,
                saved: purchaseChanged, priceChanged: { scheduleRevision += 1 }) { id, title in
                nextDestination = .review(id: id, title: title)
                destination = nil
            }
        }
        .fullScreenCover(isPresented: $importing) {
            NativePurchaseImportScreen(accountID: accountID) { created, skipped in
                importNotice = created == 0 ? "Такие карточки уже есть в этом списке"
                    : "Создано карточек: \(created)" + (skipped > 0 ? " · Повторов: \(skipped)" : "")
                importing = false
            }
        }
    }

    private func budgetCard(wide: Bool) -> some View {
        VStack(alignment: .leading, spacing: 16) {
            HStack(spacing: RollappStyle.gap) {
                VStack(alignment: .leading, spacing: 4) {
                    Text("Бюджет на").font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
                    Text(Self.monthName(month)).font(RollappStyle.font(24, weight: 650))
                        .accessibilityAddTraits(.isHeader)
                        .accessibilityIdentifier("native-purchase-budget-month")
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                monthButton("Предыдущий месяц", symbol: "chevron.left", offset: -1)
                    .disabled(month <= "1000-01")
                monthButton("Следующий месяц", symbol: "chevron.right", offset: 1)
                    .disabled(month >= currentMonth)
            }
            if let budget, loadedMonth == month {
                if budget.totals.isEmpty {
                    Text("На этот месяц пока нет планов и покупок.")
                        .font(RollappStyle.font(18)).foregroundStyle(RollappStyle.muted)
                } else {
                    ForEach(budget.totals) { total in totalRow(total, wide: wide) }
                }
                ForEach(budget.limits) { item in
                    VStack(alignment: .leading, spacing: 4) {
                        Text("Лимит " + NativePurchaseMoney.format(item.minor, item.currency))
                            .font(RollappStyle.font(18))
                        Text(item.status).font(RollappStyle.font(16))
                            .foregroundStyle(item.balance < 0 ? Color.orange : RollappStyle.muted)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(12)
                    .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(RollappStyle.border).allowsHitTesting(false))
                }
                Button("Настроить лимит") { limit = .init(id: month, budget: budget) }
                    .buttonStyle(RollappPageActionStyle())
            }
            if let budgetIssue {
                Text(budgetIssue).font(RollappStyle.font(16))
                Button("Повторить загрузку бюджета") { budgetRevision += 1 }
                    .buttonStyle(RollappPageActionStyle())
            } else if loadedMonth != month {
                ProgressView("Считаем бюджет и траты…")
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(wide ? 24 : 16)
        .background(RollappStyle.card, in: RoundedRectangle(cornerRadius: 16))
        .overlay(RoundedRectangle(cornerRadius: 16).strokeBorder(RollappStyle.border).allowsHitTesting(false))
    }

    private func monthButton(_ label: String, symbol: String, offset: Int) -> some View {
        Button {
            guard let date = PlanningDateKey.date(month + "-01"),
                  let next = PlanningDateKey.calendar.date(byAdding: .month, value: offset, to: date) else { return }
            let key = String(PlanningDateKey.string(next).prefix(7))
            guard key >= "1000-01" else { return }
            selectedMonth = key < currentMonth ? key : nil
            budgetIssue = nil
        } label: { RollappControl(symbol: symbol) }
        .buttonStyle(.plain).accessibilityLabel(label)
    }

    private func totalRow(_ total: NativePurchaseMonth.Total, wide: Bool) -> some View {
        let layout = wide ? AnyLayout(HStackLayout(alignment: .top, spacing: 16))
            : AnyLayout(VStackLayout(alignment: .leading, spacing: 8))
        return layout {
            Text(total.currency).font(RollappStyle.font(13, weight: 650))
                .foregroundStyle(RollappStyle.muted)
            HStack(alignment: .top, spacing: 12) {
                amountBlock("Запланировали", value: total.planned)
                amountBlock("Потратили", value: total.spent)
            }
            VStack(alignment: .leading, spacing: 4) {
                Text(total.status).font(RollappStyle.font(18))
                    .foregroundStyle(total.over ? Color.orange : RollappStyle.muted)
                if total.incomplete {
                    Text(total.details).font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
                }
            }
            .frame(maxWidth: .infinity, alignment: wide ? .trailing : .leading)
        }
        .padding(.vertical, 8)
        .accessibilityElement(children: .contain)
    }

    private func amountBlock(_ title: String, value: String) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(title).font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
            Text(value).font(RollappStyle.font(18, weight: 650)).monospacedDigit()
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    @ViewBuilder private func historyContent(wide: Bool) -> some View {
        if let history {
            if history.isEmpty {
                RollappEmptyState(symbol: "bag", title: "История пока пуста",
                                  message: "Подтверждённые покупки появятся здесь.", compact: true)
            } else {
                LazyVStack(alignment: .leading, spacing: 0) {
                    ForEach(history) { entry in
                        Button { destination = .care(entry) } label: {
                            purchaseRow(entry, wide: wide)
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel("Открыть покупку: " + entry.title)
                        Divider()
                    }
                }
            }
        }
        if let historyIssue {
            Text(historyIssue).font(RollappStyle.font(16)).foregroundStyle(RollappStyle.muted)
        }
        if historyLoading && history == nil {
            ProgressView("Загружаем историю…")
        } else if historyIssue != nil || cursor != nil {
            Button(historyLoading ? "Загружаем…" : historyIssue == nil ? "Ещё покупки" : "Повторить") {
                Task { await loadHistory(reset: historyIssue != nil && historyRetryStartsOver) }
            }
            .buttonStyle(RollappPageActionStyle())
            .disabled(historyLoading)
        }
    }

    private func purchaseRow(_ entry: NativePurchaseHistoryEntry, wide: Bool) -> some View {
        let layout = wide ? AnyLayout(HStackLayout(alignment: .top, spacing: 16))
            : AnyLayout(VStackLayout(alignment: .leading, spacing: 4))
        return HStack(alignment: .top, spacing: 8) {
            layout {
                VStack(alignment: .leading, spacing: 4) {
                    Text(entry.title).font(RollappStyle.font(18, weight: 500))
                    if entry.purchaseType == "subscription" { historyCaption("Подписка") }
                    if let need = entry.needTitle, need != entry.title { historyCaption("Потребность · " + need) }
                    historyCaption(entry.date)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                VStack(alignment: wide ? .trailing : .leading, spacing: 4) {
                    Text(entry.amount).font(RollappStyle.font(18)).monospacedDigit()
                    if let change = entry.change { historyCaption(change) }
                    if let suited = entry.suited { historyCaption(suited ? "Подошёл" : "Не подошёл") }
                }
                .frame(maxWidth: .infinity, alignment: wide ? .trailing : .leading)
            }
            RollappGlyph(symbol: "chevron.right").foregroundStyle(RollappStyle.muted)
        }
        .padding(.vertical, 12)
        .frame(maxWidth: .infinity, minHeight: RollappStyle.control, alignment: .leading)
        .contentShape(Rectangle())
    }

    private func historyCaption(_ label: String) -> some View {
        Text(label).font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
    }

    private func loadBudget(_ selection: String, revision: Int) async {
        budgetIssue = nil
        do {
            guard let request = NativePurchasePath.query(NativePurchasePath.month, name: "month", value: selection) else {
                throw RollappAPIError.invalidResponse
            }
            let data = try await store.nativeData(path: request, expectedAccountID: accountID)
            let result = try JSONDecoder().decode(NativePurchaseMonth.self, from: data)
            guard selection == month, revision == budgetRevision, !Task.isCancelled else { return }
            budget = result
            loadedMonth = selection
        } catch is CancellationError {
            return
        } catch {
            if selection == month, revision == budgetRevision, !Task.isCancelled {
                budgetIssue = "Не удалось загрузить бюджет и траты. " + error.localizedDescription
            }
        }
    }

    private func loadHistory(reset: Bool = false) async {
        guard reset || !historyLoading else { return }
        let requested = reset ? nil : cursor
        if !reset && history != nil && requested == nil { return }
        let request = UUID()
        historyRequest = request
        historyLoading = true
        historyRetryStartsOver = reset
        historyIssue = nil
        defer { if historyRequest == request { historyLoading = false } }
        do {
            let path: String
            if let requested {
                guard let paged = NativePurchasePath.query(NativePurchasePath.history, name: "cursor", value: requested) else {
                    throw RollappAPIError.invalidResponse
                }
                path = paged
            } else {
                path = NativePurchasePath.history
            }
            let data = try await store.nativeData(path: path, expectedAccountID: accountID)
            let page = try JSONDecoder().decode(NativePurchaseHistoryPage.self, from: data)
            guard historyRequest == request, !Task.isCancelled else { return }
            if let requested, page.nextCursor == requested { throw RollappAPIError.invalidResponse }
            let previous = requested == nil ? [] : history ?? []
            var ids = Set(previous.map(\.id))
            history = previous + page.items.filter { ids.insert($0.id).inserted }
            cursor = page.nextCursor
        } catch is CancellationError {
            return
        } catch {
            if historyRequest == request, !Task.isCancelled {
                historyIssue = "Не удалось загрузить историю покупок. " + error.localizedDescription
            }
        }
    }

    private func loadSchedule(background: Bool = false) async {
        let request = UUID()
        scheduleRequest = request
        if !background { scheduleIssue = nil }
        do {
            let bytes = try await store.nativeData(path: "/api/dashboard/purchases", expectedAccountID: accountID)
            let loaded = try JSONDecoder().decode(NativePurchaseSchedule.self, from: bytes)
            guard scheduleRequest == request, !Task.isCancelled else { return }
            schedule = loaded
            scheduleIssue = nil
        } catch is CancellationError {
            return
        } catch {
            if scheduleRequest == request, !Task.isCancelled, !background {
                scheduleIssue = "Не удалось загрузить покупки. " + error.localizedDescription
            }
        }
    }

    private func purchaseChanged(_ recorded: Bool) {
        scheduleRevision += 1
        budgetRevision += 1
        if recorded {
            Task { await store.refresh() }
            if showingHistory {
                Task { await loadHistory(reset: true) }
            } else {
                historyRequest = UUID()
                historyLoading = false
                history = nil
                cursor = nil
            }
        }
    }

    private func openNextDestination() {
        guard let nextDestination else { return }
        self.nextDestination = nil
        destination = nextDestination
    }

    fileprivate static func monthName(_ value: String) -> String {
        guard let date = PlanningDateKey.date(value + "-01") else { return value }
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "ru_RU")
        formatter.dateFormat = "LLLL yyyy"
        return formatter.string(from: date)
    }
}

private struct NativePurchaseLimitEditor: View {
    @Environment(\.dismiss) private var dismiss
    @EnvironmentObject private var store: RollappStore
    let month: String
    let budget: NativePurchaseMonth
    let accountID: String
    let saveInForm: Bool
    let saved: () -> Void

    @State private var currency: String
    @State private var amount: String
    @State private var saving = false
    @State private var error: String?

    init(month: String, budget: NativePurchaseMonth, accountID: String, saveInForm: Bool,
         saved: @escaping () -> Void) {
        self.month = month
        self.budget = budget
        self.accountID = accountID
        self.saveInForm = saveInForm
        self.saved = saved
        _currency = State(initialValue: budget.limits.first?.currency ?? "RUB")
        _amount = State(initialValue: budget.limits.first.map { NativePurchaseMoney.input($0.minor) } ?? "")
    }

    private var currencies: [String] {
        var seen = Set<String>()
        return (NativePurchaseMoney.currencies + budget.totals.map(\.currency) + budget.limits.map(\.currency))
            .filter { seen.insert($0).inserted }
    }
    private var entered: Int? { NativePurchaseMoney.minor(amount) }
    private var hasLimit: Bool { budget.limits.contains { $0.currency == currency } }
    private var removing: Bool { hasLimit && amount.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    Picker("Валюта лимита", selection: $currency) {
                        ForEach(currencies, id: \.self) { Text($0).tag($0) }
                    }
                    TextField("Сумма лимита", text: $amount)
                        .keyboardType(saveInForm ? .numbersAndPunctuation : .decimalPad)
                        .submitLabel(.done)
                        .accessibilityLabel("Сумма лимита")
                        .onSubmit { Task { await save() } }
                } footer: {
                    if hasLimit { Text("Очистите поле, чтобы убрать лимит.") }
                }
                if let error { Text(error).foregroundStyle(Color.orange) }
                if saveInForm {
                    Section {
                        saveButton.listRowInsets(EdgeInsets()).listRowBackground(Color.clear)
                    }
                }
            }
            .scrollContentBackground(.hidden)
            .background(RollappStyle.background.ignoresSafeArea())
            .navigationTitle("Лимит месяца")
            .navigationBarTitleDisplayMode(.inline)
            .toolbarBackground(.hidden, for: .navigationBar)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Закрыть") { dismiss() }.disabled(saving)
                }
            }
            .safeAreaInset(edge: .bottom, spacing: 0) {
                if !saveInForm { saveButton.padding(16) }
            }
        }
        .preferredColorScheme(.dark)
        .interactiveDismissDisabled(saving)
        .onChange(of: currency) { _, next in
            amount = budget.limits.first(where: { $0.currency == next }).map { NativePurchaseMoney.input($0.minor) } ?? ""
            error = nil
        }
    }

    private var saveButton: some View {
        Button(saving ? "Сохраняем…" : removing ? "Убрать лимит" : "Сохранить") {
            Task { await save() }
        }
        .buttonStyle(RollappPageActionStyle(filled: true, stretches: true))
        .disabled(saving || (!removing && entered == nil))
    }

    private func save() async {
        guard !saving, entered != nil || removing else { return }
        saving = true
        defer { saving = false }
        error = nil
        do {
            let minor: Any = entered.map { $0 as Any } ?? NSNull()
            _ = try await store.nativeJSON(path: NativePurchasePath.month + "/limit", method: "POST",
                object: ["month": month, "currency": currency, "minor": minor], expectedAccountID: accountID)
            saved()
        } catch { self.error = error.localizedDescription }
    }
}
