import Combine
import Foundation

struct NativeGiftIssuer: Codable, Hashable, Identifiable {
    let id: String
    let name: String
    let username: String?
    var profileSlug: String? = nil

    var address: String? { profileSlug?.nonempty ?? username?.nonempty }
}

struct NativeGiftCard: Decodable, Identifiable {
    let id: String
    let balance: UInt64
    let business: NativeGiftIssuer

    var reference: String { String(id.suffix(6)).uppercased() }
    var value: String { NativeRollAmount(balance).text }

    static let endpoint = "/api/rolls/gift-cards"
    static let maximumBalance: UInt64 = 1_000_000_000

    static func list(store: RollappStore, accountID: String) async throws -> [Self] {
        struct Response: Decodable { let cards: [NativeGiftCard] }
        let data = try await store.nativeData(path: endpoint, expectedAccountID: accountID)
        let result = try JSONDecoder().decode(Response.self, from: data)
        var seen = Set<String>()
        guard result.cards.allSatisfy({ UUID(uuidString: $0.id) != nil && $0.balance <= maximumBalance && seen.insert($0.id).inserted }) else {
            throw RollappAPIError.invalidResponse
        }
        return result.cards
    }
}

struct NativeGiftRecipient: Codable, Identifiable {
    let id: String
    let name: String
    let username: String
    let avatarUrl: String?
}

struct NativeGiftIntent: Codable, Identifiable {
    enum Kind: String, Codable { case issue, topup, send }

    let accountID: String
    let issuer: NativeGiftIssuer
    let kind: Kind
    var cardID: String? = nil
    var amount: UInt64? = nil
    var recipient: NativeGiftRecipient? = nil
    let id: UUID

    var description: String {
        switch kind {
        case .issue: "Выпуск карты"
        case .topup: "Пополнение карты · \(value)"
        case .send: "Отправка карты · \(recipient?.name ?? "") · \(value)"
        }
    }

    var value: String { NativeRollAmount(amount ?? 0).text }

    func payload() throws -> (path: String, fields: [String: Any]) {
        let path = NativeGiftCard.endpoint
        let key = id.uuidString.lowercased()
        guard !accountID.isEmpty, (1...200).contains(issuer.id.count) else { throw RollappAPIError.invalidResponse }
        if kind == .issue, cardID == nil, amount == nil, recipient == nil {
            return (path, ["businessId": issuer.id, "idempotencyKey": key])
        }
        guard let cardID, UUID(uuidString: cardID) != nil, let amount,
              (1...NativeGiftCard.maximumBalance).contains(amount) else { throw RollappAPIError.invalidResponse }
        if kind == .topup, recipient == nil {
            return (path + "/" + cardID + "/topup", ["amount": amount, "idempotencyKey": key])
        }
        guard kind == .send, let recipient, recipient.id != accountID, (1...200).contains(recipient.id.count) else {
            throw RollappAPIError.invalidResponse
        }
        return (path + "/" + cardID + "/send", ["recipientId": recipient.id, "expectedBalance": amount, "idempotencyKey": key])
    }
}

enum NativeGiftIntentJournal {
    private static let kind = "GiftCardRequests"

    static func file(accountID: String, issuerID: String) throws -> URL {
        try NativeRollOperationStorage.file(for: issuerID, accountID: accountID, kind: kind)
    }

    static func read(accountID: String, issuerID: String) throws -> NativeGiftIntent? {
        try read(at: file(accountID: accountID, issuerID: issuerID), accountID: accountID)
    }

    static func list(accountID: String) throws -> [NativeGiftIntent] {
        try NativeRollOperationStorage.files(for: accountID, kind: kind)
            .compactMap { try read(at: $0, accountID: accountID) }
            .sorted { $0.issuer.name.localizedStandardCompare($1.issuer.name) == .orderedAscending }
    }

    private static func read(at url: URL, accountID: String) throws -> NativeGiftIntent? {
        guard let saved = try NativeRollOperationStorage.read(NativeGiftIntent.self, at: url) else { return nil }
        guard saved.accountID == accountID, try file(accountID: accountID, issuerID: saved.issuer.id) == url else {
            throw RollappAPIError.invalidResponse
        }
        _ = try saved.payload()
        return saved
    }

    static func write(_ intent: NativeGiftIntent, to file: URL) throws {
        _ = try intent.payload()
        try NativeRollOperationStorage.write(intent, at: file)
    }
}

@MainActor
final class NativeGiftOperationState: ObservableObject {
    struct Completion { let intent: NativeGiftIntent; let cardID: String }
    enum Result { case completed(Completion), rejected }
    enum Check { case unchecked, missing, conflict }

    @Published private(set) var pending: NativeGiftIntent?
    @Published private(set) var check = Check.unchecked
    @Published private(set) var busy = false
    @Published private(set) var checking = false
    @Published private(set) var storageError: String?
    @Published private(set) var error: String?

    private static var inFlightFiles = Set<URL>()
    private static let rejections: Set<String> = [
        "INVALID_GIFT_CARD", "BUSINESS_NOT_FOUND", "GIFT_CARD_NOT_FOUND", "GIFT_CARD_LIMIT", "INSUFFICIENT_ROLLS",
        "SELF_TRANSFER", "EMPTY_GIFT_CARD", "RECIPIENT_NOT_FOUND", "GIFT_BALANCE_CHANGED", "GIFT_BALANCE_CONFIRMATION_REQUIRED",
        "GIFT_CARD_OWNERSHIP_LIMIT", "GIFT_CARD_ISSUE_LIMIT", "RECIPIENT_GIFT_CARD_LIMIT",
    ]

    private struct StatusResponse: Decodable {
        struct Card: Decodable {
            let id: String
            let kind: NativeGiftIntent.Kind
            let businessId: String
            let amount: UInt64?
            let recipientId: String?

            func matches(_ intent: NativeGiftIntent) -> Bool {
                guard UUID(uuidString: id) != nil, businessId == intent.issuer.id, kind == intent.kind else { return false }
                switch kind {
                case .issue: return true
                case .topup: return id == intent.cardID && amount == intent.amount
                case .send: return id == intent.cardID && recipientId == intent.recipient?.id
                }
            }
        }
        let card: Card?

        private enum CodingKeys: String, CodingKey { case card }

        init(from decoder: Decoder) throws {
            let values = try decoder.container(keyedBy: CodingKeys.self)
            card = try values.decode(Card?.self, forKey: .card)
        }
    }

    func restore(accountID: String, issuerID: String) {
        do {
            pending = try NativeGiftIntentJournal.read(accountID: accountID, issuerID: issuerID)
            storageError = nil
        } catch {
            storageError = "Не удалось прочитать сохранённую операцию с картой."
        }
    }

    func clearNotice() { error = nil }

    func verify(using store: RollappStore) async -> Result? {
        guard let intent = pending, let file = lock(for: intent, using: store) else { return nil }
        defer { unlock(file) }
        guard isStillPending(intent) else { return nil }
        checking = true
        check = .unchecked
        error = nil
        do {
            let path = NativeGiftCard.endpoint + "/operations/" + intent.kind.rawValue + "/" + intent.id.uuidString.lowercased()
            let data = try await store.nativeData(path: path, expectedAccountID: intent.accountID, keepRejectionCode: true)
            try Task.checkCancellation()
            guard currentAccount(intent, store: store) else { return nil }
            guard let card = try JSONDecoder().decode(StatusResponse.self, from: data).card else {
                check = .missing
                return nil
            }
            guard card.matches(intent) else { check = .conflict; return nil }
            return finish(intent, cardID: card.id, at: file)
        } catch let rejection as RollappAPIRejection where rejection.code == "IDEMPOTENCY_CONFLICT" {
            check = .conflict
        } catch is CancellationError {
            return nil
        } catch {
            self.error = error.localizedDescription
        }
        return nil
    }

    func submit(_ intent: NativeGiftIntent, isRetry: Bool = false, using store: RollappStore) async -> Result? {
        guard !store.isSaving, !store.isRefreshing, let file = lock(for: intent, using: store) else { return nil }
        defer { unlock(file) }
        do {
            let saved = try NativeGiftIntentJournal.read(accountID: intent.accountID, issuerID: intent.issuer.id)
            if isRetry {
                guard check == .missing, saved?.id == intent.id else { return nil }
            } else {
                if let saved { pending = saved; check = .unchecked; return nil }
                try NativeGiftIntentJournal.write(intent, to: file)
            }
            pending = intent
        } catch {
            storageError = "Не удалось сохранить запрос с картой."
            return nil
        }
        check = .unchecked
        error = nil
        do {
            struct Response: Decodable { struct Card: Decodable { let id: String }; let card: Card }
            let request = try intent.payload()
            let data = try await store.nativeJSON(path: request.path, method: "POST", object: request.fields,
                                                  expectedAccountID: intent.accountID, keepRejectionCode: true)
            try Task.checkCancellation()
            guard currentAccount(intent, store: store) else { return nil }
            let card = try JSONDecoder().decode(Response.self, from: data).card
            guard UUID(uuidString: card.id) != nil, intent.cardID.map({ $0 == card.id }) != false else {
                throw RollappAPIError.invalidResponse
            }
            return finish(intent, cardID: card.id, at: file)
        } catch let rejection as RollappAPIRejection where rejection.code == "IDEMPOTENCY_CONFLICT" {
            check = .conflict
        } catch let rejection as RollappAPIRejection where Self.rejections.contains(rejection.code) {
            if isStillPending(intent) { remove(file) }
            error = rejection.localizedDescription
            return .rejected
        } catch is CancellationError {
            return nil
        } catch {
            self.error = error.localizedDescription
        }
        return nil
    }

    func closeConflict(using store: RollappStore) -> Bool {
        guard check == .conflict, let intent = pending, let file = lock(for: intent, using: store) else { return false }
        defer { unlock(file) }
        guard isStillPending(intent) else { return false }
        return remove(file)
    }

    private func currentAccount(_ intent: NativeGiftIntent, store: RollappStore) -> Bool {
        if case let .signedIn(account) = store.session { return account.id == intent.accountID }
        return false
    }

    private func lock(for intent: NativeGiftIntent, using store: RollappStore) -> URL? {
        guard !busy, storageError == nil, currentAccount(intent, store: store) else { return nil }
        guard let file = try? NativeGiftIntentJournal.file(accountID: intent.accountID, issuerID: intent.issuer.id) else {
            storageError = "Не удалось открыть хранилище операций с картами."
            return nil
        }
        guard Self.inFlightFiles.insert(file).inserted else { return nil }
        busy = true
        return file
    }

    private func isStillPending(_ intent: NativeGiftIntent) -> Bool {
        restore(accountID: intent.accountID, issuerID: intent.issuer.id)
        guard pending?.id == intent.id && storageError == nil else {
            check = .unchecked
            return false
        }
        return true
    }

    private func unlock(_ file: URL) {
        Self.inFlightFiles.remove(file)
        checking = false
        busy = false
    }

    @discardableResult private func remove(_ file: URL) -> Bool {
        do {
            try FileManager.default.removeItem(at: file)
            pending = nil
            check = .unchecked
            return true
        } catch {
            storageError = "Не удалось закрыть сохранённую операцию с картой."
            return false
        }
    }

    private func finish(_ intent: NativeGiftIntent, cardID: String, at file: URL) -> Result? {
        guard isStillPending(intent), remove(file) else { return nil }
        return .completed(.init(intent: intent, cardID: cardID))
    }
}
