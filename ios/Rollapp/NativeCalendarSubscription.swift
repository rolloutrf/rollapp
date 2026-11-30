import SwiftUI
import UIKit

enum NativeCalendarSubscription {
    static let spaceID = "subscriptions"
    static let title = "Подписки"
    static let defaultCurrency = "RUB"
    static let maximumMinor = 999_999_999_999
    static let commonCurrencies = ["RUB", "USD", "EUR", "KZT", "BYN"]

    // The planning API uses the Russian Intl currency list and minor-unit precision.
    private static let zeroDigits = "AFN ALL BIF CLP COP DJF GNF HUF IDR IQD IRR ISK JPY KMF KPW KRW LAK LBP MGA MMK PKR PYG RWF SLL SOS SYP UGX VND VUV XAF XOF XPF YER"
    private static let twoDigits = """
        AED AMD ANG AOA ARS AUD AWG AZN BAM BBD BDT BGN BMD BND BOB BRL BSD BTN BWP BZD CAD CDF CHF CNY CRC CUC CUP
        CVE CZK DKK DOP DZD EGP ERN ETB FJD FKP GBP GEL GHS GIP GMD GTQ GYD HKD HNL HRK HTG ILS INR JMD KES KGS KHR
        KYD LKR LRD LSL MAD MDL MKD MNT MOP MRU MUR MVR MWK MXN MYR MZN NAD NGN NIO NOK NPR NZD PAB PEN PGK PHP PLN
        QAR RON RSD SAR SBD SCR SDG SEK SGD SHP SLE SRD SSP STN SVC SZL THB TJS TMT TOP TRY TTD TWD TZS UAH UYU UZS
        VES WST XCD XCG XDR XSU ZAR ZMW ZWG ZWL
        """
    private static let threeDigits = "BHD JOD KWD LYD OMR TND"
    private static let precision: [String: Int] = {
        var result = Dictionary(uniqueKeysWithValues: commonCurrencies.map { ($0, 2) })
        for (digits, codes) in [(0, zeroDigits), (2, twoDigits), (3, threeDigits)] {
            for code in codes.split(whereSeparator: \.isWhitespace) { result[String(code)] = digits }
        }
        return result
    }()
    static let currencies = commonCurrencies + precision.keys.filter { !commonCurrencies.contains($0) }.sorted()
    private static let russian = Locale(identifier: "ru_RU")

    struct Price: Codable, Equatable {
        let amountMinor: Int
        let currency: String

        var label: String { NativeCalendarSubscription.format(Decimal(amountMinor), currency: currency) }

        var input: String {
            let major = Decimal(amountMinor) / NativeCalendarSubscription.scale(currency)
            return NSDecimalNumber(decimal: major).stringValue.replacingOccurrences(of: ".", with: ",")
        }
    }

    struct Reminder: Codable, Equatable {
        let daysBefore: Int
        let timeZone: String
    }

    struct Payment {
        let price: Price?
        let reminder: Reminder?
    }

    struct Totals {
        let amounts: [String: Decimal]
        let unpriced: Int

        init(_ events: [PlanningCalendarOccurrence]) {
            var amounts: [String: Decimal] = [:]
            var unpriced = 0
            for event in events {
                if let price = event.task?.subscriptionPrice {
                    amounts[price.currency, default: 0] += Decimal(price.amountMinor)
                } else {
                    unpriced += 1
                }
            }
            self.amounts = amounts
            self.unpriced = unpriced
        }

        var codes: [String] {
            commonCurrencies.filter { amounts[$0] != nil } +
                amounts.keys.filter { !commonCurrencies.contains($0) }.sorted()
        }

        var labels: [String] { codes.map { format(amounts[$0, default: 0], currency: $0) } }
        var dayLabel: String {
            (labels + (unpriced > 0 ? ["Без суммы: \(unpriced)"] : [])).joined(separator: " · ")
        }

        var cellLabels: [String] {
            let priced = labels
            if priced.isEmpty { return unpriced > 0 ? ["Без суммы"] : [] }
            if priced.count <= 2 { return priced }
            return Array(priced.prefix(1)) + ["+\(priced.count - 1) вал."]
        }

        func needsRates(to currency: String) -> Bool {
            amounts.contains { $0.key != currency && $0.value != 0 }
        }

        func converted(to currency: String, rates: Rates?) -> Conversion {
            var total = amounts[currency, default: 0]
            var missing = Set<String>()
            var dates = Set<String>()
            let target = rates?.quote(currency) ?? Rates.baseQuote(currency)
            for (code, amount) in amounts where code != currency && amount != 0 {
                let source = rates?.quote(code) ?? Rates.baseQuote(code)
                if source == nil { missing.insert(code) }
                if target == nil { missing.insert(currency) }
                guard let source, let target else { continue }
                total += amount * scale(currency) * target.rate / scale(code) / source.rate
                if let date = source.date { dates.insert(date) }
                if let date = target.date { dates.insert(date) }
            }
            guard missing.isEmpty else { return .missing(missing.sorted()) }
            var rounded = Decimal()
            NSDecimalRound(&rounded, &total, 0, .plain)
            return .amount(format(rounded, currency: currency), dates.sorted())
        }
    }

    enum Conversion {
        case amount(String, [String])
        case missing([String])
    }

    struct Rates: Decodable {
        struct Quote: Decodable { let rate: Decimal; let date: String? }
        let quotes: [String: Quote]
        let stale: Bool

        static func baseQuote(_ currency: String) -> Quote? {
            currency == "USD" ? .init(rate: 1, date: nil) : nil
        }

        func quote(_ currency: String) -> Quote? {
            if let usd = Self.baseQuote(currency) { return usd }
            guard let quote = quotes[currency], quote.rate > 0 else { return nil }
            return quote
        }
    }

    static func currencyName(_ code: String) -> String {
        russian.localizedString(forCurrencyCode: code) ?? code
    }

    static func price(_ input: String, currency: String) -> Price? {
        guard let digits = precision[currency] else { return nil }
        let parts = input.trimmed.replacingOccurrences(of: ",", with: ".")
            .split(separator: ".", omittingEmptySubsequences: false)
        guard (1...2).contains(parts.count), parts.allSatisfy({ part in
            !part.isEmpty && part.utf8.allSatisfy { (48...57).contains($0) }
        }), parts.count == 1 || parts[1].count <= digits else { return nil }
        let fraction = parts.count == 2 ? String(parts[1]) : ""
        let number = String(parts[0]) + fraction + String(repeating: "0", count: digits - fraction.count)
        let significant = number.drop(while: { $0 == "0" })
        guard let minor = Int(significant.isEmpty ? "0"[...] : significant), minor <= maximumMinor else { return nil }
        return .init(amountMinor: minor, currency: currency)
    }

    static func validLink(_ link: String) -> Bool {
        guard !link.isEmpty else { return true }
        guard let url = URLComponents(string: link), let host = url.host, !host.isEmpty,
              let scheme = url.scheme?.lowercased() else { return false }
        return scheme == "http" || scheme == "https"
    }

    static func serviceLabel(_ link: String) -> String { URLComponents(string: link)?.host ?? link }

    private static func scale(_ currency: String) -> Decimal {
        switch precision[currency] {
        case 0: 1
        case 3: 1000
        default: 100
        }
    }

    private static func format(_ minor: Decimal, currency: String) -> String {
        let major = minor / scale(currency)
        let formatter = NumberFormatter()
        formatter.locale = russian
        formatter.numberStyle = .currency
        formatter.currencyCode = currency
        let digits = precision[currency] ?? 2
        var whole = Decimal()
        var value = major
        NSDecimalRound(&whole, &value, 0, .down)
        formatter.minimumFractionDigits = whole == major ? 0 : digits
        formatter.maximumFractionDigits = digits
        return formatter.string(from: NSDecimalNumber(decimal: major)) ?? "\(major) \(currency)"
    }
}

struct NativeCalendarSubscriptionEditor: View {
    @EnvironmentObject private var store: RollappStore
    @Environment(\.dismiss) private var dismiss

    struct Route: Identifiable {
        let id = UUID()
        let accountID: String
        let task: PlanningTask?
        let day: String
    }

    let route: Route
    let saved: (PlanningTask) -> Void
    let deleted: (String) -> Void
    @State private var service: String
    @State private var amount: String
    @State private var currency: String
    @State private var location: String
    @State private var note: String
    @State private var dueOn: String
    @State private var reminderDays: Int
    @State private var frequency: String
    @State private var until: String
    @State private var busy = false
    @State private var choosingReminder = false
    @State private var confirmingRemoval = false
    @State private var copied = false
    @State private var testedReminder = false
    @State private var failure: String?
    @FocusState private var focusedField: TextFieldRole?

    private enum TextFieldRole { case service, amount, location, note }

    private static let repeats = [
        ("none", "Не повторяется"), ("daily", "Каждый день"), ("weekdays", "По будням"),
        ("weekly", "Каждую неделю"), ("monthly", "Каждый месяц"), ("yearly", "Каждый год"),
    ]

    init(route: Route, saved: @escaping (PlanningTask) -> Void, deleted: @escaping (String) -> Void) {
        let task = route.task
        self.route = route
        self.saved = saved
        self.deleted = deleted
        _service = State(initialValue: task?.title ?? "")
        _amount = State(initialValue: task?.subscriptionPrice?.input ?? "")
        _currency = State(initialValue: task?.subscriptionPrice?.currency ?? NativeCalendarSubscription.defaultCurrency)
        _location = State(initialValue: task?.location ?? "")
        _note = State(initialValue: task?.description ?? "")
        _dueOn = State(initialValue: task?.dueOn.nonempty ?? route.day)
        _reminderDays = State(initialValue: task?.subscriptionReminder?.daysBefore ?? -1)
        _frequency = State(initialValue: task?.recurrence?.frequency ?? (task == nil ? "monthly" : "none"))
        _until = State(initialValue: task?.recurrence?.until ?? "")
    }

    private var timeZone: String { route.task?.subscriptionReminder?.timeZone ?? TimeZone.current.identifier }
    private var price: NativeCalendarSubscription.Price? { NativeCalendarSubscription.price(amount, currency: currency) }
    private var canTestReminder: Bool {
        guard case let .signedIn(account) = store.session, account.id == route.accountID,
              account.previewSubscriptionNotifications == true else { return false }
        return route.task?.subscriptionReminder != nil && reminderDays >= 0
    }

    private var validation: String? {
        if !amount.trimmed.isEmpty && price == nil { return "Проверьте сумму и число знаков после запятой." }
        if service.trimmed.utf16.count > 200 { return "Название сервиса должно содержать до 200 символов." }
        if location.trimmed.utf16.count > 500 { return "Ссылка должна содержать до 500 символов." }
        if note.utf16.count > 5000 { return "Заметка должна содержать до 5000 символов." }
        if !NativeCalendarSubscription.validLink(location.trimmed) { return "Укажите полную ссылку на сервис с http:// или https://." }
        if PlanningDateKey.date(dueOn) == nil { return "Укажите дату следующего списания." }
        if frequency != "none", !until.isEmpty, until < dueOn { return "Дата окончания должна быть не раньше следующего списания." }
        return nil
    }

    var body: some View {
        NativePurchaseForm(title: route.task == nil ? "Новая подписка" : "Редактировать подписку",
                           subtitle: "Укажите сервис, ссылку, дату следующего списания и период оплаты.",
                           busy: busy, back: { dismiss() }) {
            fields.disabled(busy)
            if let message = failure ?? validation {
                Text(message).font(RollappStyle.font(13)).foregroundStyle(.red)
            }
        } footer: {
            if route.task != nil {
                Button("Удалить", role: .destructive) { confirmingRemoval = true }
                    .buttonStyle(RollappPageActionStyle()).disabled(busy)
            }
            Button(busy ? "Сохраняем…" : "Сохранить") { Task { await save() } }
                .buttonStyle(RollappPageActionStyle(filled: true, stretches: true))
                .disabled(busy || service.trimmed.isEmpty || validation != nil)
        }
        .confirmationDialog("Удалить подписку?", isPresented: $confirmingRemoval, titleVisibility: .visible) {
            Button("Удалить подписку", role: .destructive) { Task { await remove() } }
        }
        .sheet(isPresented: $choosingReminder) { reminderPicker }
    }

    private var fields: some View {
        Group {
            NativePurchaseField("Сервис") {
                TextField("Например, Яндекс Плюс", text: $service)
                    .focused($focusedField, equals: .service)
                    .rollappPurchaseInput().accessibilityIdentifier("calendar-subscription-service")
            }
            HStack(alignment: .top, spacing: RollappStyle.gap) {
                NativePurchaseField("Сумма списания") {
                    TextField("Не указана", text: $amount).keyboardType(.decimalPad)
                        .focused($focusedField, equals: .amount).rollappPurchaseInput()
                        .accessibilityLabel("Сумма списания").accessibilityIdentifier("calendar-subscription-amount")
                }
                NativePurchaseField("Валюта") {
                    NativeCalendarCurrencyPicker(currency: $currency)
                }
            }
            NativePurchaseField("Ссылка на сервис") {
                TextField("Ссылка на сервис", text: $location, prompt: Text(verbatim: "https://example.com"))
                    .textInputAutocapitalization(.never).autocorrectionDisabled().keyboardType(.URL)
                    .focused($focusedField, equals: .location)
                    .rollappPurchaseInput().accessibilityIdentifier("calendar-subscription-link")
                    .onChange(of: location) { copied = false }
                if !location.trimmed.isEmpty, NativeCalendarSubscription.validLink(location.trimmed) {
                    Button(copied ? "Адрес скопирован" : "Скопировать адрес сервиса") {
                        UIPasteboard.general.string = location.trimmed
                        copied = true
                    }
                    .buttonStyle(RollappPageActionStyle())
                }
            }
            NativePurchaseField("Заметка") {
                TextField("Тариф, стоимость и другие детали", text: $note, axis: .vertical)
                    .lineLimit(4...8).focused($focusedField, equals: .note).rollappPurchaseInput()
                    .accessibilityIdentifier("calendar-subscription-note")
            }
            NativePurchaseDateField(label: "Следующее списание", value: $dueOn)
            NativePurchaseField("Напомнить перед списанием") {
                Button {
                    focusedField = nil
                    choosingReminder = true
                } label: {
                    fieldLabel(Self.reminderLabel(reminderDays))
                }
                .buttonStyle(.plain).accessibilityLabel("Напомнить перед списанием")
                    .accessibilityValue(Self.reminderLabel(reminderDays))
                    .accessibilityIdentifier("calendar-subscription-reminder")
                Text("Во «Входящих» Rollapp в 09:00 (\(timeZone)).")
                    .font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
                if canTestReminder {
                    Button("Проверить напоминание") { Task { await testReminder() } }
                        .buttonStyle(RollappPageActionStyle())
                }
                if testedReminder {
                    Text("Проверочное напоминание во «Входящих»")
                        .font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
                }
            }
            NativePurchaseField("Период оплаты") {
                Menu {
                    Picker("Период оплаты", selection: $frequency) {
                        ForEach(Self.repeats, id: \.0) { item in Text(item.1).tag(item.0) }
                    }
                } label: {
                    fieldLabel(Self.repeats.first { $0.0 == frequency }?.1 ?? "")
                }
                .buttonStyle(.plain).accessibilityLabel("Период оплаты").accessibilityValue(frequency)
                    .accessibilityIdentifier("calendar-subscription-repeat")
            }
            if frequency != "none" {
                NativePurchaseDateField(label: "Повторять до", value: $until, clearable: true)
            }
        }
    }

    private var reminderPicker: some View {
        NavigationStack {
            List(-1...30, id: \.self) { days in
                Button {
                    reminderDays = days
                    choosingReminder = false
                } label: {
                    HStack {
                        Text(Self.reminderLabel(days))
                        Spacer()
                        if days == reminderDays { Image(systemName: "checkmark").accessibilityHidden(true) }
                    }
                    .frame(minHeight: RollappStyle.control)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(days == reminderDays ? .isSelected : [])
            }
            .navigationTitle("Напомнить перед списанием")
            .navigationBarTitleDisplayMode(.inline)
            .toolbarBackground(.hidden, for: .navigationBar)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Назад") { choosingReminder = false } } }
        }
    }

    private static func reminderLabel(_ days: Int) -> String {
        if days < 0 { return "Не напоминать" }
        if days == 0 { return "В день списания" }
        let ending = days % 100
        let unit = (11...14).contains(ending) ? "дней" : (days % 10 == 1 ? "день" : (2...4).contains(days % 10) ? "дня" : "дней")
        return "За \(days) \(unit)"
    }

    private func fieldLabel(_ label: String) -> some View {
        HStack {
            Text(label)
            Spacer()
            Image(systemName: "chevron.down").font(RollappStyle.font(13))
        }
        .rollappPurchaseInput()
    }

    private func save() async {
        guard !busy, !service.trimmed.isEmpty, validation == nil else { return }
        focusedField = nil
        let task = route.task
        let recurrence = frequency == "none" ? nil : PlanningRecurrence(frequency: frequency, until: until)
        let reminder: NativeCalendarSubscription.Reminder? = reminderDays < 0
            ? nil : .init(daysBefore: reminderDays, timeZone: timeZone)
        let draft = PlanningTaskDraft(title: service.trimmed, description: note,
            expectedResult: task?.expectedResult ?? "", actualResult: task?.actualResult ?? "", dueOn: dueOn,
            columnId: task?.columnId ?? "active", completed: task?.completed ?? false, startTime: "",
            durationMinutes: 30, recurrence: recurrence, location: location.trimmed,
            subscription: .init(price: price, reminder: reminder))
        await mutate {
            let task = try await store.savePlanningTask(draft, id: task?.id, space: NativeCalendarSubscription.spaceID,
                expectedAccountID: route.accountID)
            saved(task)
        }
    }

    private func remove() async {
        guard let id = route.task?.id else { return }
        await mutate {
            try await store.deletePlanningTask(id, space: NativeCalendarSubscription.spaceID, expectedAccountID: route.accountID)
            deleted(id)
        }
    }

    private func testReminder() async {
        guard canTestReminder, !busy, let id = route.task?.id, UUID(uuidString: id) != nil else { return }
        busy = true
        failure = nil
        defer { busy = false }
        do {
            _ = try await store.nativeJSON(path: "/api/notifications/preview/subscriptions/\(id)",
                method: "POST", object: [:], expectedAccountID: route.accountID)
            testedReminder = true
        } catch is CancellationError {
            return
        } catch {
            failure = error.localizedDescription
        }
    }

    private func mutate(_ action: () async throws -> Void) async {
        guard !busy else { return }
        busy = true
        failure = nil
        defer { busy = false }
        do {
            try await action()
            dismiss()
        } catch is CancellationError {
            return
        } catch {
            failure = error.localizedDescription
        }
    }
}

private struct NativeCalendarCurrencyPicker: View {
    @Binding var currency: String
    @State private var presented = false
    @State private var query = ""

    private var filtered: [String] {
        let query = query.trimmed
        return NativeCalendarSubscription.currencies.filter {
            query.isEmpty || $0.localizedCaseInsensitiveContains(query) ||
                NativeCalendarSubscription.currencyName($0).localizedCaseInsensitiveContains(query)
        }
    }

    var body: some View {
        Button {
            query = ""
            presented = true
        } label: {
            HStack {
                Text(currency)
                Spacer(minLength: 4)
                Image(systemName: "chevron.down").font(RollappStyle.font(13))
            }
            .rollappPurchaseInput()
        }
        .buttonStyle(.plain).accessibilityLabel("Валюта").accessibilityValue(currency)
        .sheet(isPresented: $presented) {
            NavigationStack {
                List(filtered, id: \.self) { code in
                    Button {
                        currency = code
                        presented = false
                    } label: {
                        HStack {
                            Text(code).font(RollappStyle.font(18, weight: 600)).frame(width: 52, alignment: .leading)
                            Text(NativeCalendarSubscription.currencyName(code))
                            Spacer()
                            if code == currency { Image(systemName: "checkmark") }
                        }
                        .frame(minHeight: RollappStyle.control)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityAddTraits(code == currency ? .isSelected : [])
                    .accessibilityIdentifier("calendar-currency-\(code)")
                }
                .searchable(text: $query, prompt: "Найти валюту")
                .navigationTitle("Валюта")
                .navigationBarTitleDisplayMode(.inline)
                .toolbarBackground(.hidden, for: .navigationBar)
                .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Назад") { presented = false } } }
            }
        }
    }
}

struct NativeCalendarSubscriptionSummary: View {
    @EnvironmentObject private var store: RollappStore
    @Environment(\.scenePhase) private var scenePhase
    let accountID: String
    let month: String
    let totals: NativeCalendarSubscription.Totals
    @AppStorage private var currency: String
    @State private var rates: NativeCalendarSubscription.Rates?
    @State private var failed = false
    @State private var loading = false
    @State private var refreshAt = Date.distantPast

    init(accountID: String, month: String, totals: NativeCalendarSubscription.Totals) {
        self.accountID = accountID
        self.month = month
        self.totals = totals
        _currency = AppStorage(wrappedValue: NativeCalendarSubscription.defaultCurrency,
            "rollapp.native.calendar.subscription.currency.\(accountID)")
    }

    private var needsRates: Bool { totals.needsRates(to: currency) }
    private var refreshesRates: Bool { needsRates && scenePhase == .active }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(alignment: .center, spacing: RollappStyle.gap) {
                VStack(alignment: .leading, spacing: 4) {
                    Text("Списания за месяц").font(RollappStyle.font(18, weight: 600))
                        .accessibilityAddTraits(.isHeader)
                    if let date = PlanningDateKey.date(month + "-01") {
                        Text(date.formatted(.dateTime.month(.wide).year().locale(Locale(identifier: "ru_RU"))))
                            .font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                VStack(alignment: .leading, spacing: 4) {
                    Text("Основная валюта").font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
                    NativeCalendarCurrencyPicker(currency: $currency).frame(width: 100)
                        .accessibilityIdentifier("calendar-subscription-main-currency")
                }
            }
            if totals.amounts.isEmpty {
                if totals.unpriced == 0 {
                    Text("Нет списаний").font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
                }
            } else {
                summaryValue
            }
            if totals.unpriced > 0 {
                Text("Без суммы: \(totals.unpriced)").font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
            }
        }
        .task(id: refreshesRates) {
            guard refreshesRates else { return }
            while !Task.isCancelled {
                if refreshAt <= .now { await loadRates() }
                try? await Task.sleep(for: .seconds(60))
            }
        }
    }

    @ViewBuilder private var summaryValue: some View {
        switch totals.converted(to: currency, rates: rates) {
        case let .amount(label, dates):
            Text(dates.isEmpty ? label : "≈ " + label).font(RollappStyle.font(24, weight: 650))
                .accessibilityIdentifier("calendar-subscription-month-total")
            if !dates.isEmpty {
                let dates = [dates.first, dates.count > 1 ? dates.last : nil].compactMap { $0 }
                    .compactMap(PlanningDateKey.date)
                    .map { $0.formatted(.dateTime.day().month(.abbreviated).year().locale(Locale(identifier: "ru_RU"))) }
                let prefix = rates?.stale == true ? "Последний доступный курс" : "Справочный курс"
                Text("\(prefix) \(dates.joined(separator: " — ")) · Frankfurter")
                    .font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
            }
        case let .missing(currencies):
            Text(totals.labels.joined(separator: " · ")).font(RollappStyle.font(18, weight: 600))
                .accessibilityIdentifier("calendar-subscription-month-total")
            if rates != nil {
                Text("Нет курса: \(currencies.joined(separator: ", "))")
                    .font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
            } else if failed {
                Text("Курсы валют временно недоступны").font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
                Button("Повторить") { Task { await loadRates() } }.buttonStyle(RollappPageActionStyle())
            } else {
                Text("Загружаем курсы…").font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
            }
        }
    }

    private func loadRates() async {
        guard !loading else { return }
        loading = true
        failed = false
        defer { loading = false }
        do {
            let data = try await store.nativeData(path: "/api/planning/subscriptions/exchange-rates", expectedAccountID: accountID)
            let snapshot = try JSONDecoder().decode(NativeCalendarSubscription.Rates.self, from: data)
            if !Task.isCancelled {
                rates = snapshot
                refreshAt = .now.addingTimeInterval(snapshot.stale ? 60 : 3600)
            }
        } catch is CancellationError {
            return
        } catch {
            if !Task.isCancelled {
                rates = nil
                failed = true
                refreshAt = .now.addingTimeInterval(60)
            }
        }
    }
}
