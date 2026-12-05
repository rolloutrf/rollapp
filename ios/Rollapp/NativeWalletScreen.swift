import SwiftUI

private struct NativeWalletTransaction: Identifiable, Decodable {
    struct Person: Decodable {
        let name: String?
        let username: String?
    }

    struct ID: Hashable {
        let kind: String
        let recordID: String
        let direction: NativeRollDirection
    }

    let recordID: String
    let kind: String
    let direction: NativeRollDirection
    let amount: NativeRollAmount
    let note: String?
    let productTitle: String?
    let wishTitle: String?
    let fundraiserTitle: String?
    let createdAt: String
    let person: Person?

    enum CodingKeys: String, CodingKey {
        case recordID = "id", kind, direction, amount, note, productTitle, wishTitle, fundraiserTitle, createdAt, person
    }

    var id: ID { ID(kind: kind, recordID: recordID, direction: direction) }
    var type: NativeRollKind? { NativeRollKind(rawValue: kind) }
    var receipt: NativeReceiptRoute? { type.map { .init(kind: $0, recordID: recordID) } }

    var title: String {
        switch type {
        case .purchase, .refund, .marketReserve, .marketRefund, .marketSale:
            let label = type == .marketSale ? "Продажа" : type == .marketRefund ? "Возврат резерва" : type?.label ?? "Операция"
            return [label, productTitle?.nonempty].compactMap { $0 }.joined(separator: " · ")
        case .welcome:
            return "Добро пожаловать в Rollapp"
        case .wishReward:
            return wishTitle?.nonempty.map { "За желание «" + $0 + "»" } ?? "Награда за желание"
        case .transfer:
            let name = person?.name?.nonempty ?? "Участник"
            return direction == .incoming ? "От " + name : name
        case .needReward:
            return "За закрытую потребность"
        case .fundraiserReserve, .fundraiserRelease:
            return [type?.label, fundraiserTitle?.nonempty].compactMap { $0 }.joined(separator: " · ")
        default:
            return type?.label ?? "Операция"
        }
    }

    var detail: String? {
        if type == .welcome { return "Начисление" }
        if note == "Начисление по запросу пользователя" { return "Начисление по запросу" }
        return note?.nonempty ?? person?.username?.nonempty.map { "@" + $0 }
    }

    var symbol: String {
        switch type {
        case .purchase, .refund, .marketReserve, .marketRefund, .marketSale: "bag"
        case .welcome: "gift"
        case .wishReward, .manualGrant: "sparkles"
        default: direction == .incoming ? "arrow.down.left" : "arrow.up.right"
        }
    }
}

private struct NativeWalletSnapshot: Decodable {
    struct Balances: Decodable {
        let giftCards: NativeRollAmount?
        let reservedRewards: NativeRollAmount?
        let reservedOrders: NativeRollAmount?
        let pendingSales: NativeRollAmount?

        var details: [(String, NativeRollAmount)] {
            [("Подарочные карты", giftCards), ("В резерве для наград", reservedRewards),
             ("В резерве за покупки", reservedOrders), ("Ожидается от продаж", pendingSales)].compactMap { label, amount in
                guard let amount, amount.value > 0 else { return nil }
                return (label, amount)
            }
        }
    }

    let balance: NativeRollAmount
    let balances: Balances?
    let fundraiserAccounts: [NativeFundraiserAccount]?
    var transactions: [NativeWalletTransaction]
    var nextOffset: Int?
}

private struct NativeTransferRecipient: Identifiable, Codable {
    let id: String
    let name: String
    let username: String
    let avatarUrl: String?
}

private struct NativeTransferIntent: Codable {
    let recipient: NativeTransferRecipient
    let amount: Int
    let note: String
    let idempotencyKey: String
}

enum NativeFinanceSection: String, CaseIterable {
    case wallet, purchases

    var title: String { self == .wallet ? "Кошелёк" : "Покупки" }
}

struct NativeWalletScreen: View {
    @Environment(\.dismiss) private var dismiss
    @EnvironmentObject private var store: RollappStore
    @State private var snapshot: NativeWalletSnapshot?
    @State private var loading = true
    @State private var loadingMore = false
    @State private var revision = UUID()
    @State private var transferOpen = false
    @State private var receipt: NativeReceiptRoute?
    @State private var issue: String?
    @State private var pageIssue: String?
    @State private var section: NativeFinanceSection

    init(initialSection: NativeFinanceSection = .wallet) {
        _section = State(initialValue: initialSection)
    }

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                HStack(spacing: 0) {
                    ForEach(NativeFinanceSection.allCases, id: \.self) { tab in
                        Button { section = tab } label: {
                            Text(tab.title)
                                .font(RollappStyle.font(18))
                                .foregroundStyle(section == tab ? RollappStyle.foreground : RollappStyle.muted)
                                .frame(maxWidth: .infinity, minHeight: RollappStyle.control)
                                .background(section == tab ? RollappStyle.secondary : .clear, in: Capsule())
                                .overlay(Capsule().strokeBorder(section == tab ? RollappStyle.border : .clear))
                                .contentShape(Capsule())
                        }
                        .buttonStyle(.plain)
                        .accessibilityAddTraits(section == tab ? .isSelected : [])
                    }
                }
                .background(RollappStyle.card, in: Capsule())
                .frame(maxWidth: 720)
                .padding(.horizontal, 16)
                .padding(.bottom, 8)
                .accessibilityElement(children: .contain)
                .accessibilityLabel("Разделы финансов")
                if section == .purchases, let accountID {
                    NativeFinancePurchases(accountID: accountID).id(accountID)
                } else {
                    wallet
                }
            }
            .background(RollappStyle.background.ignoresSafeArea())
            .foregroundStyle(RollappStyle.foreground)
            .navigationTitle("Финансы")
            .navigationBarTitleDisplayMode(.inline)
            .toolbarBackground(.hidden, for: .navigationBar)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Закрыть", systemImage: "xmark") { dismiss() }
                }
            }
        }
        .preferredColorScheme(.dark)
        .sheet(isPresented: $transferOpen) {
            if let accountID {
                NativeRollTransferScreen(accountID: accountID) {
                    transferOpen = false
                    Task { await load() }
                }
            }
        }
        .fullScreenCover(item: $receipt) { route in
            if let accountID {
                NativeRollReceiptScreen(route: route, source: .wallet, accountID: accountID)
            }
        }
        .onChange(of: accountID) {
            snapshot = nil
            loading = true
        }
    }

    private var wallet: some View {
        GeometryReader { size in
            ScrollView {
                VStack(alignment: .leading, spacing: 24) {
                    if let issue { issueView(issue) { Task { await load() } } }
                    if let snapshot { balance(snapshot) }
                    if let accounts = snapshot?.fundraiserAccounts, !accounts.isEmpty {
                        VStack(alignment: .leading, spacing: 12) {
                            Text("Счета сборов").font(RollappStyle.font(24, weight: 600)).accessibilityAddTraits(.isHeader)
                            ForEach(accounts) { account in
                                VStack(alignment: .leading, spacing: 4) {
                                    Text(account.title).font(RollappStyle.font(18, weight: 600))
                                    Text("\(account.statusLabel) · \(NativeRollAmount(account.balance).text) на счёте")
                                    if let card = account.card { Text("Тестовая карта · \(card.id.suffix(8))") }
                                }
                                .frame(maxWidth: .infinity, alignment: .leading)
                            }
                        }
                    }
                    history(wide: min(720, size.size.width - 32) >= 384)
                }
                .frame(maxWidth: 720, alignment: .leading)
                .padding(16)
                .frame(maxWidth: .infinity)
            }
            .rollappTransparentScrollEdge()
            .refreshable { await load() }
        }
        .task(id: accountID) { await load() }
    }

    private func balance(_ wallet: NativeWalletSnapshot) -> some View {
        VStack(alignment: .leading, spacing: 16) {
            VStack(spacing: 16) {
                Text(wallet.balance.number)
                    .font(RollappStyle.font(52, weight: 650)).monospacedDigit()
                    .multilineTextAlignment(.center)
                    .accessibilityLabel(wallet.balance.text)
                Button { transferOpen = true } label: {
                    RollappControl(symbol: "arrow.up.right", prominent: true, glass: true)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Отправить роллы")
                .disabled(store.isSaving || store.isRefreshing)
            }
            .frame(maxWidth: .infinity)

            if let details = wallet.balances?.details, !details.isEmpty {
                LazyVGrid(columns: [GridItem(.adaptive(minimum: 145), spacing: 16)], alignment: .leading, spacing: 12) {
                    ForEach(details, id: \.0) { label, amount in
                        VStack(alignment: .leading, spacing: 4) {
                            Text(label).font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
                            Text(amount.text).font(RollappStyle.font(18, weight: 500)).monospacedDigit()
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                    }
                }
                .accessibilityElement(children: .contain)
                .accessibilityLabel("Роллы вне доступного баланса")
            }
        }
    }

    private func history(wide: Bool) -> some View {
        VStack(alignment: .leading, spacing: 16) {
            Text("Операции с роллами").font(RollappStyle.font(24, weight: 650))
                .accessibilityAddTraits(.isHeader)
            if let snapshot {
                if snapshot.transactions.isEmpty {
                    RollappEmptyState(symbol: "circle.hexagongrid", title: "Операций пока нет",
                                      message: "Здесь появятся операции с роллами.", compact: true)
                } else {
                    LazyVStack(spacing: 0) {
                        ForEach(snapshot.transactions) { row in transactionRow(row, wide: wide) }
                    }
                    .accessibilityElement(children: .contain)
                    .accessibilityLabel("История операций")
                }
                if let pageIssue {
                    Text(pageIssue).font(RollappStyle.font(16)).foregroundStyle(RollappStyle.muted)
                }
                if let offset = snapshot.nextOffset {
                    Button(loadingMore ? "Загружаем…" : pageIssue == nil ? "Показать ещё" : "Повторить") {
                        Task { await loadMore(offset) }
                    }
                    .buttonStyle(RollappPageActionStyle(stretches: true))
                    .disabled(loading || loadingMore || store.isSaving)
                }
            } else if loading {
                ProgressView("Загружаем операции…")
            }
        }
    }

    @ViewBuilder private func transactionRow(_ entry: NativeWalletTransaction, wide: Bool) -> some View {
        if let route = entry.receipt {
            Button { receipt = route } label: { rowLabel(entry, wide: wide, actionable: true) }
                .buttonStyle(.plain)
                .accessibilityLabel("Квитанция · \(entry.title) · \(entry.direction.sign)\(entry.amount.text) · \(NativeRollDate.history(entry.createdAt))")
                .accessibilityHint("Открыть квитанцию")
        } else {
            rowLabel(entry, wide: wide, actionable: false)
        }
    }

    private func rowLabel(_ entry: NativeWalletTransaction, wide: Bool, actionable: Bool) -> some View {
        let incoming = entry.direction == .incoming
        let accent = Color(red: 252 / 255, green: 211 / 255, blue: 77 / 255)
        let layout = wide ? AnyLayout(HStackLayout(alignment: .top, spacing: 12))
                          : AnyLayout(VStackLayout(alignment: .leading, spacing: 4))
        let rowLayout = wide ? AnyLayout(VStackLayout(alignment: .trailing, spacing: 4))
                             : AnyLayout(HStackLayout(alignment: .firstTextBaseline, spacing: 8))
        return HStack(alignment: .top, spacing: 12) {
            RollappGlyph(symbol: entry.symbol)
                .foregroundStyle(incoming ? accent : RollappStyle.muted)
                .frame(width: RollappStyle.control, height: RollappStyle.control)
                .background(incoming ? accent.opacity(0.10) : RollappStyle.secondary, in: Circle())
            layout {
                VStack(alignment: .leading, spacing: 4) {
                    Text(entry.title).font(RollappStyle.font(18))
                    if let detail = entry.detail {
                        Text(detail).font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                rowLayout {
                    HStack(alignment: .firstTextBaseline, spacing: 4) {
                        Text(entry.direction.sign + entry.amount.text).monospacedDigit()
                            .font(RollappStyle.font(18))
                            .foregroundStyle(incoming ? accent : RollappStyle.foreground)
                        if actionable { RollappGlyph(symbol: "chevron.right").foregroundStyle(RollappStyle.muted) }
                    }
                    if !wide { Spacer(minLength: 0) }
                    Text(NativeRollDate.history(entry.createdAt))
                        .font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
                }
                .frame(maxWidth: .infinity, alignment: wide ? .trailing : .leading)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.vertical, 12)
        .contentShape(Rectangle())
    }

    private func issueView(_ message: String, retry: @escaping () -> Void) -> some View {
        VStack(alignment: .leading, spacing: RollappStyle.gap) {
            Text(message).font(RollappStyle.font(18))
            Button("Повторить", action: retry).buttonStyle(RollappPageActionStyle())
                .disabled(loading)
        }
    }

    private var accountID: String? {
        if case let .signedIn(account) = store.session { return account.id }
        return nil
    }

    private func load() async {
        let request = UUID()
        revision = request
        loading = true
        loadingMore = false
        issue = nil
        pageIssue = nil
        defer { if revision == request { loading = false } }
        guard let accountID else { return }
        do {
            let result = try await readPage(offset: 0, for: accountID)
            guard revision == request, !Task.isCancelled else { return }
            snapshot = result
        } catch is CancellationError {
            return
        } catch {
            if revision == request, !Task.isCancelled { issue = error.localizedDescription }
        }
    }

    private func loadMore(_ offset: Int) async {
        guard let accountID, snapshot?.nextOffset == offset, !loading, !loadingMore else { return }
        let request = revision
        loadingMore = true
        pageIssue = nil
        defer { if revision == request { loadingMore = false } }
        do {
            var result = try await readPage(offset: offset, for: accountID)
            guard revision == request, !Task.isCancelled, let snapshot, snapshot.nextOffset == offset else { return }
            var existing = Set(snapshot.transactions.map(\.id))
            result.transactions = snapshot.transactions + result.transactions.filter { existing.insert($0.id).inserted }
            self.snapshot = result
        } catch is CancellationError {
            return
        } catch {
            if revision == request, !Task.isCancelled { pageIssue = error.localizedDescription }
        }
    }

    private func readPage(offset: Int, for accountID: String) async throws -> NativeWalletSnapshot {
        let data = try await store.nativeData(path: "/api/rolls?offset=\(offset)", expectedAccountID: accountID)
        var page = try JSONDecoder().decode(NativeWalletSnapshot.self, from: data)
        guard page.nextOffset.map({ $0 > offset }) ?? true else { throw RollappAPIError.invalidResponse }
        var seen = Set<NativeWalletTransaction.ID>()
        page.transactions = page.transactions.filter { seen.insert($0.id).inserted }
        return page
    }
}

private struct NativeRollTransferScreen: View {
    @Environment(\.dismiss) private var dismiss
    @EnvironmentObject private var store: RollappStore
    let accountID: String
    let completed: () -> Void

    @State private var query = ""
    @State private var recipients: [NativeTransferRecipient] = []
    @State private var recipient: NativeTransferRecipient?
    @State private var amount = ""
    @State private var note = ""
    @State private var intent: NativeTransferIntent?
    @State private var searching = false
    @State private var error: String?
    @State private var verification: String?

    private var storageKey: String { "rollapp.native.pending-transfer.\(accountID)" }
    private var numericAmount: Int? {
        guard let value = Int(amount), value > 0 else { return nil }
        return value
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 20) {
                    if let intent {
                        confirmation(intent)
                    } else {
                        transferForm
                    }
                    if let verification {
                        Label(verification, systemImage: "info.circle")
                            .font(RollappStyle.font(16)).foregroundStyle(RollappStyle.muted)
                    }
                }
                .frame(maxWidth: 720, alignment: .leading).padding(16).frame(maxWidth: .infinity)
            }
            .background(RollappStyle.background.ignoresSafeArea()).foregroundStyle(RollappStyle.foreground)
            .navigationTitle(intent == nil ? "Перевод" : "Подтверждение")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Закрыть") { dismiss() }.disabled(store.isSaving)
                }
            }
        }
        .preferredColorScheme(.dark)
        .task { restore() }
        .task(id: query) { await search() }
        .rollappError($error)
    }

    private var transferForm: some View {
        VStack(alignment: .leading, spacing: 16) {
            if let recipient {
                HStack(spacing: 12) {
                    NativeRecipientAvatar(recipient: recipient)
                    VStack(alignment: .leading) {
                        Text(recipient.name).font(RollappStyle.font(18, weight: 600))
                        Text("@\(recipient.username)").font(RollappStyle.font(15)).foregroundStyle(RollappStyle.muted)
                    }
                    Spacer()
                    Button("Изменить") { self.recipient = nil; query = "" }
                }
                .padding(16).background(RollappStyle.card, in: RoundedRectangle(cornerRadius: 16))
            } else {
                walletField("Получатель", text: $query, prompt: "Имя или @профиль")
                    .textInputAutocapitalization(.never).autocorrectionDisabled()
                if searching { ProgressView("Ищем…") }
                ForEach(recipients) { person in
                    Button { recipient = person; query = ""; recipients = [] } label: {
                        HStack(spacing: 12) {
                            NativeRecipientAvatar(recipient: person)
                            VStack(alignment: .leading) {
                                Text(person.name).font(RollappStyle.font(18, weight: 600))
                                Text("@\(person.username)").font(RollappStyle.font(15)).foregroundStyle(RollappStyle.muted)
                            }
                            Spacer()
                        }
                        .padding(12).background(RollappStyle.card, in: RoundedRectangle(cornerRadius: 16))
                    }.buttonStyle(.plain)
                }
            }
            walletField("Количество роллов", text: $amount, prompt: "Целое число", keyboard: .numberPad)
            walletText("Комментарий", text: $note)
            Button("Продолжить") {
                guard let recipient, let amount = numericAmount else { return }
                intent = .init(recipient: recipient, amount: amount, note: note.trimmed,
                               idempotencyKey: UUID().uuidString.lowercased())
            }
            .buttonStyle(.borderedProminent).frame(maxWidth: .infinity, minHeight: 48)
            .disabled(recipient == nil || numericAmount == nil || note.count > 280)
        }
    }

    private func confirmation(_ intent: NativeTransferIntent) -> some View {
        VStack(alignment: .leading, spacing: 16) {
            Text("Проверьте перевод").font(RollappStyle.font(26, weight: 680))
            summary("Получатель", "\(intent.recipient.name) · @\(intent.recipient.username)")
            summary("Сумма", "\(intent.amount) роллов")
            if !intent.note.isEmpty { summary("Комментарий", intent.note) }
            if pendingExists {
                Button("Проверить перевод", systemImage: "arrow.clockwise") { Task { await check(intent) } }
                    .buttonStyle(.borderedProminent).frame(maxWidth: .infinity, minHeight: 48)
                Button("Повторить отправку", systemImage: "paperplane") { Task { await send(intent) } }
                    .buttonStyle(.bordered).frame(maxWidth: .infinity, minHeight: 48)
                Button("Отменить восстановление", role: .destructive) { clear(); self.intent = nil }
                    .frame(maxWidth: .infinity, minHeight: 48)
            } else {
                Button("Перевести", systemImage: "paperplane") { Task { await send(intent) } }
                    .buttonStyle(.borderedProminent).frame(maxWidth: .infinity, minHeight: 48)
                Button("Назад") { self.intent = nil }.buttonStyle(.bordered).frame(maxWidth: .infinity, minHeight: 48)
            }
        }
    }

    private var pendingExists: Bool { UserDefaults.standard.data(forKey: storageKey) != nil }

    private func summary(_ label: String, _ value: String) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(label).font(RollappStyle.font(14, weight: 600)).foregroundStyle(RollappStyle.muted)
            Text(value).font(RollappStyle.font(18))
        }
        .padding(16).frame(maxWidth: .infinity, alignment: .leading)
        .background(RollappStyle.card, in: RoundedRectangle(cornerRadius: 16))
        .overlay(RoundedRectangle(cornerRadius: 16).strokeBorder(RollappStyle.border))
    }

    private func restore() {
        guard let data = UserDefaults.standard.data(forKey: storageKey),
              let restored = try? JSONDecoder().decode(NativeTransferIntent.self, from: data) else { return }
        intent = restored; recipient = restored.recipient; amount = String(restored.amount); note = restored.note
    }

    private func persist(_ value: NativeTransferIntent) throws {
        let data = try JSONEncoder().encode(value)
        UserDefaults.standard.set(data, forKey: storageKey)
    }

    private func clear() { UserDefaults.standard.removeObject(forKey: storageKey); verification = nil }

    private func search() async {
        let normalized = query.trimmed.replacingOccurrences(of: "^@", with: "", options: .regularExpression)
        guard recipient == nil, normalized.count >= 2 else { recipients = []; searching = false; return }
        searching = true
        try? await Task.sleep(for: .milliseconds(300))
        guard !Task.isCancelled else { return }
        do {
            var queryCharacters = CharacterSet.alphanumerics
            queryCharacters.insert(charactersIn: "-._~")
            let escaped = normalized.addingPercentEncoding(withAllowedCharacters: queryCharacters) ?? ""
            let data = try await store.nativeData(path: "/api/rolls/recipients?q=\(escaped)")
            guard let root = try JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let rows = root["people"] as? [[String: Any]] else { throw RollappAPIError.invalidResponse }
            recipients = rows.compactMap { row in
                guard let id = row["id"] as? String, let name = row["name"] as? String,
                      let username = row["username"] as? String else { return nil }
                return .init(id: id, name: name, username: username, avatarUrl: row["avatarUrl"] as? String)
            }
        } catch is CancellationError { return }
        catch { self.error = error.localizedDescription }
        searching = false
    }

    private func send(_ value: NativeTransferIntent) async {
        do {
            try persist(value)
            let data = try await store.nativeJSON(path: "/api/rolls/transfers", method: "POST", object: [
                "recipientId": value.recipient.id, "amount": value.amount, "note": value.note,
                "idempotencyKey": value.idempotencyKey,
            ])
            guard let root = try JSONSerialization.jsonObject(with: data) as? [String: Any],
                  (root["transfer"] as? [String: Any])?["id"] as? String != nil else {
                throw RollappAPIError.invalidResponse
            }
            clear(); completed()
        } catch {
            verification = "Ответ о переводе пока не подтверждён. Проверьте проводку перед повтором."
            self.error = error.localizedDescription
        }
    }

    private func check(_ value: NativeTransferIntent) async {
        do {
            let data = try await store.nativeData(path: "/api/rolls/transfers/\(value.idempotencyKey)")
            guard let root = try JSONSerialization.jsonObject(with: data) as? [String: Any] else {
                throw RollappAPIError.invalidResponse
            }
            guard let transfer = root["transfer"] as? [String: Any] else {
                verification = "Проводка пока не найдена. Можно повторить отправку с тем же номером запроса."
                return
            }
            let matches = transfer["recipientId"] as? String == value.recipient.id
                && (transfer["amount"] as? NSNumber)?.intValue == value.amount
                && transfer["note"] as? String == value.note
            guard matches, transfer["id"] as? String != nil else {
                verification = "Номер запроса занят другой операцией. Не повторяйте перевод."
                return
            }
            clear(); completed()
        } catch { self.error = error.localizedDescription }
    }
}

private struct NativeRecipientAvatar: View {
    let recipient: NativeTransferRecipient
    var body: some View {
        ZStack {
            Circle().fill(RollappStyle.secondary)
            if let url = RollappURL.link(recipient.avatarUrl) {
                NativeRemoteImage(url: url) { fallback }
            } else { fallback }
        }
        .frame(width: 48, height: 48).clipShape(Circle())
    }
    private var fallback: some View {
        Text(recipient.name.prefix(1).uppercased()).font(RollappStyle.font(18, weight: 650))
    }
}

private func walletField(_ label: String, text: Binding<String>, prompt: String = "",
                         keyboard: UIKeyboardType = .default) -> some View {
    VStack(alignment: .leading, spacing: 8) {
        Text(label).font(RollappStyle.font(16, weight: 600))
        TextField(prompt, text: text).font(RollappStyle.font(18)).keyboardType(keyboard)
            .padding(.horizontal, 14).frame(minHeight: 48)
            .background(RollappStyle.card, in: RoundedRectangle(cornerRadius: 14))
            .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(RollappStyle.border))
    }
}

private func walletText(_ label: String, text: Binding<String>) -> some View {
    VStack(alignment: .leading, spacing: 8) {
        Text(label).font(RollappStyle.font(16, weight: 600))
        TextEditor(text: text).font(RollappStyle.font(18)).scrollContentBackground(.hidden)
            .padding(10).frame(minHeight: 120)
            .background(RollappStyle.card, in: RoundedRectangle(cornerRadius: 14))
            .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(RollappStyle.border))
    }
}
