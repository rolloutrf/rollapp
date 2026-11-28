import SwiftUI

private struct NativeWalletTransaction: Identifiable {
    let id: String
    let kind: String
    let direction: String
    let amount: Int
    let note: String
    let subject: String
    let createdAt: String
    let personName: String?
}

private struct NativeWalletSnapshot {
    let balance: Int
    let balances: [(String, Int)]
    let transactions: [NativeWalletTransaction]
    let nextOffset: Int?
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

private enum NativeWalletState { case loading, ready(NativeWalletSnapshot), failed(String) }

struct NativeWalletScreen: View {
    @Environment(\.dismiss) private var dismiss
    @EnvironmentObject private var store: RollappStore
    @State private var state = NativeWalletState.loading
    @State private var transferOpen = false
    @State private var error: String?

    var body: some View {
        NavigationStack {
            Group {
                switch state {
                case .loading:
                    ProgressView("Загружаем кошелёк…")
                case let .failed(message):
                    ContentUnavailableView {
                        Label("Кошелёк недоступен", systemImage: "wifi.exclamationmark")
                    } description: { Text(message) } actions: {
                        Button("Повторить") { Task { await load() } }
                    }
                case let .ready(wallet):
                    walletView(wallet)
                }
            }
            .background(RollappStyle.background.ignoresSafeArea())
            .foregroundStyle(RollappStyle.foreground)
            .navigationTitle("Финансы")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Закрыть", systemImage: "xmark") { dismiss() }
                }
            }
        }
        .preferredColorScheme(.dark)
        .sheet(isPresented: $transferOpen) {
            NativeRollTransferScreen(accountID: accountID) {
                transferOpen = false
                Task { await load() }
            }
        }
        .task { await load() }
        .rollappError($error)
    }

    private func walletView(_ wallet: NativeWalletSnapshot) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 24) {
                VStack(spacing: 10) {
                    Text(wallet.balance.formatted(.number.locale(Locale(identifier: "ru_RU"))))
                        .font(RollappStyle.font(52, weight: 720)).monospacedDigit()
                        .multilineTextAlignment(.center)
                    Text("роллов").font(RollappStyle.font(18)).foregroundStyle(RollappStyle.muted)
                    Button("Перевести", systemImage: "arrow.up.right") { transferOpen = true }
                        .labelStyle(.iconOnly).frame(width: 48, height: 48)
                        .buttonStyle(.borderedProminent).accessibilityLabel("Перевести роллы")
                }
                .frame(maxWidth: .infinity)

                if !wallet.balances.isEmpty {
                    VStack(alignment: .leading, spacing: 12) {
                        Text("Остатки").font(RollappStyle.font(22, weight: 650))
                        ForEach(wallet.balances, id: \.0) { label, amount in
                            HStack {
                                Text(label).font(RollappStyle.font(16)).foregroundStyle(RollappStyle.muted)
                                Spacer()
                                Text(amount.formatted(.number.locale(Locale(identifier: "ru_RU"))))
                                    .font(RollappStyle.font(18, weight: 600)).monospacedDigit()
                            }
                            .frame(minHeight: 48)
                        }
                    }
                    .padding(16).background(RollappStyle.card, in: RoundedRectangle(cornerRadius: 18))
                    .overlay(RoundedRectangle(cornerRadius: 18).strokeBorder(RollappStyle.border))
                }

                VStack(alignment: .leading, spacing: 12) {
                    Text("Операции").font(RollappStyle.font(24, weight: 650))
                    if wallet.transactions.isEmpty {
                        ContentUnavailableView("Операций пока нет", systemImage: "clock.arrow.circlepath")
                            .frame(maxWidth: .infinity).padding(.vertical, 24)
                    } else {
                        ForEach(wallet.transactions) { transaction in transactionRow(transaction) }
                    }
                    if wallet.nextOffset != nil {
                        Button("Загрузить ещё") { Task { await loadMore(wallet) } }
                            .buttonStyle(.bordered).frame(maxWidth: .infinity, minHeight: 48)
                            .disabled(store.isRefreshing || store.isSaving)
                    }
                }
            }
            .frame(maxWidth: 720, alignment: .leading)
            .padding(16).frame(maxWidth: .infinity)
        }
        .refreshable { await load() }
    }

    private func transactionRow(_ transaction: NativeWalletTransaction) -> some View {
        HStack(alignment: .top, spacing: 14) {
            Image(systemName: transaction.direction == "debit" ? "arrow.up.right" : "arrow.down.left")
                .font(.system(size: 18, weight: .semibold)).frame(width: 48, height: 48)
                .background(RollappStyle.secondary, in: Circle())
            VStack(alignment: .leading, spacing: 4) {
                Text(transactionTitle(transaction)).font(RollappStyle.font(18, weight: 600))
                if let detail = [transaction.personName, transaction.subject.nonempty, transaction.note.nonempty]
                    .compactMap({ $0 }).first {
                    Text(detail).font(RollappStyle.font(15)).foregroundStyle(RollappStyle.muted).lineLimit(3)
                }
                Text(Self.dateText(transaction.createdAt)).font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            Text("\(transaction.direction == "debit" ? "−" : "+")\(transaction.amount)")
                .font(RollappStyle.font(18, weight: 650)).monospacedDigit()
        }
        .padding(16).background(RollappStyle.card, in: RoundedRectangle(cornerRadius: 18))
        .overlay(RoundedRectangle(cornerRadius: 18).strokeBorder(RollappStyle.border))
    }

    private func transactionTitle(_ transaction: NativeWalletTransaction) -> String {
        switch transaction.kind {
        case "welcome": "Приветственные роллы"
        case "transfer": transaction.direction == "debit" ? "Перевод" : "Получено"
        case "wish_reward": "Награда за желание"
        case "purchase", "market_reserve": "Покупка"
        case "refund", "market_refund": "Возврат"
        case "market_sale": "Продажа"
        case "stars_topup": "Пополнение Stars"
        case "ton_topup": "Пополнение TON"
        default: "Операция"
        }
    }

    private var accountID: String {
        if case let .signedIn(account) = store.session { return account.id }
        return "signed-out"
    }

    private func load() async {
        state = .loading
        do {
            state = .ready(try Self.parse(try await store.nativeData(path: "/api/rolls?offset=0")))
        } catch is CancellationError { return }
        catch { state = .failed(error.localizedDescription) }
    }

    private func loadMore(_ current: NativeWalletSnapshot) async {
        guard let offset = current.nextOffset else { return }
        do {
            let next = try Self.parse(try await store.nativeData(path: "/api/rolls?offset=\(offset)"))
            let existing = Set(current.transactions.map(\.id))
            state = .ready(.init(balance: next.balance, balances: next.balances,
                transactions: current.transactions + next.transactions.filter { !existing.contains($0.id) },
                nextOffset: next.nextOffset))
        } catch { self.error = error.localizedDescription }
    }

    private static func parse(_ data: Data) throws -> NativeWalletSnapshot {
        guard let root = try JSONSerialization.jsonObject(with: data) as? [String: Any],
              let balance = (root["balance"] as? NSNumber)?.intValue,
              let rows = root["transactions"] as? [[String: Any]] else { throw RollappAPIError.invalidResponse }
        let balanceLabels = [
            ("giftCards", "Подарочные карты"), ("reservedRewards", "В резерве для наград"),
            ("reservedOrders", "В резерве за покупки"), ("pendingSales", "Ожидается от продаж"),
        ]
        let breakdown = root["balances"] as? [String: Any] ?? [:]
        let balances = balanceLabels.compactMap { key, label -> (String, Int)? in
            guard let value = (breakdown[key] as? NSNumber)?.intValue, value != 0 else { return nil }
            return (label, value)
        }
        let transactions = rows.compactMap { row -> NativeWalletTransaction? in
            guard let id = row["id"] as? String,
                  let kind = row["kind"] as? String,
                  let direction = row["direction"] as? String,
                  let amount = (row["amount"] as? NSNumber)?.intValue else { return nil }
            let person = row["person"] as? [String: Any]
            return .init(id: id, kind: kind, direction: direction, amount: amount,
                note: row["note"] as? String ?? "",
                subject: row["wishTitle"] as? String ?? row["productTitle"] as? String ?? "",
                createdAt: row["createdAt"] as? String ?? "", personName: person?["name"] as? String)
        }
        let nextOffset = (root["nextOffset"] as? NSNumber)?.intValue
        return .init(balance: balance, balances: balances, transactions: transactions, nextOffset: nextOffset)
    }

    private static func dateText(_ value: String) -> String {
        guard let date = ISO8601DateFormatter().date(from: value) else { return value }
        return date.formatted(.dateTime.day().month(.wide).year().hour().minute().locale(Locale(identifier: "ru_RU")))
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
            let escaped = normalized.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? ""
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
                AsyncImage(url: url) { phase in
                    if case let .success(image) = phase { image.resizable().scaledToFill() }
                    else { fallback }
                }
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
