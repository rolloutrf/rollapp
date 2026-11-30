import Combine
import Foundation

struct NativeBusinessMarketItem: Codable, Identifiable {
    enum Sphere: String, Codable { case career, contacts }

    struct Business: Codable {
        let id: String
        let name: String
        let username: String
        let avatarUrl: String?
    }

    let id: String
    let sphere: Sphere
    let kind: String
    let itemType: String
    let title: String
    let category: String?
    let description: String?
    let imageUrl: String?
    let priceRolls: UInt64?
    let business: Business

    var price: UInt64? { priceRolls.flatMap { (1...1_000_000).contains($0) ? $0 : nil } }
    var purchasePath: String { "/api/business-marketplace/\(sphere.rawValue)/purchases" }
}

struct NativeBusinessPurchaseIntent: Codable, Identifiable {
    let id: UUID
    let accountID: String
    let item: NativeBusinessMarketItem
    let expectedPrice: UInt64
    let giftCardID: String?

    var key: String { id.uuidString.lowercased() }

    func payload() throws -> [String: Any] {
        guard !accountID.isEmpty, !item.business.id.isEmpty, item.business.id != accountID,
              !item.id.isEmpty, item.id.count <= 200, item.id == item.id.trimmed, item.kind == "store",
              item.price == expectedPrice, giftCardID.map({ UUID(uuidString: $0) != nil }) != false else {
            throw RollappAPIError.invalidResponse
        }
        var fields: [String: Any] = ["itemId": item.id, "expectedPrice": expectedPrice, "idempotencyKey": key]
        if let giftCardID { fields["giftCardId"] = giftCardID }
        return fields
    }
}

@MainActor
final class NativeBusinessPurchaseState: ObservableObject {
    struct Result {
        let intent: NativeBusinessPurchaseIntent
        let protected: Bool
        let status: String?

        var title: String {
            switch status {
            case "refunded": "Роллы возвращены"
            case "released": "Расчёт завершён"
            case "disputed": "Покупка найдена · открыт спор"
            default: protected ? "Роллы зарезервированы" : "Покупка оформлена"
            }
        }
    }

    enum Verification { case unchecked, missing, conflict }

    @Published private(set) var pending: NativeBusinessPurchaseIntent?
    @Published private(set) var verification = Verification.unchecked
    @Published private(set) var storageError: String?
    @Published private(set) var error: String?
    @Published private(set) var busy = false
    @Published private(set) var checking = false
    @Published private(set) var rejectedCode: String?

    private static var inFlight = Set<URL>()
    private let definitiveRejections: Set<String> = [
        "INVALID_PURCHASE", "PRODUCT_NOT_FOUND", "PRICE_CHANGED", "PRICE_CONFIRMATION_REQUIRED", "SELF_PURCHASE",
        "GIFT_CARD_NOT_FOUND", "GIFT_CARD_BUSINESS_MISMATCH", "INSUFFICIENT_ROLLS", "INSUFFICIENT_GIFT_ROLLS",
    ]

    private struct Receipt: Decodable {
        let id: String
        let status: String?
        let amount: UInt64?
        let protected: Bool?
    }

    private struct Recorded: Decodable {
        private enum CodingKeys: String, CodingKey { case itemId, sphere, giftCardId }

        let receipt: Receipt
        let itemID: String
        let sphere: NativeBusinessMarketItem.Sphere
        let giftCardID: String?

        init(from decoder: Decoder) throws {
            let fields = try decoder.container(keyedBy: CodingKeys.self)
            receipt = try Receipt(from: decoder)
            itemID = try fields.decode(String.self, forKey: .itemId)
            sphere = try fields.decode(NativeBusinessMarketItem.Sphere.self, forKey: .sphere)
            giftCardID = try fields.decode(String?.self, forKey: .giftCardId)
        }

        func matches(_ intent: NativeBusinessPurchaseIntent) -> Bool {
            itemID == intent.item.id && sphere == intent.item.sphere && giftCardID == intent.giftCardID &&
                receipt.amount == intent.expectedPrice && receipt.status?.nonempty != nil
        }
    }

    private struct StatusResponse: Decodable {
        private enum CodingKeys: String, CodingKey { case purchase }
        let purchase: Recorded?

        init(from decoder: Decoder) throws {
            purchase = try decoder.container(keyedBy: CodingKeys.self).decode(Recorded?.self, forKey: .purchase)
        }
    }

    func restore(accountID: String, businessID: String) {
        do {
            let url = try file(accountID: accountID, businessID: businessID)
            let record = try NativeRollOperationStorage.read(NativeBusinessPurchaseIntent.self, at: url)
            if let record {
                guard record.accountID == accountID, record.item.business.id == businessID else { throw RollappAPIError.invalidResponse }
                _ = try record.payload()
            }
            if pending?.id != record?.id { resetNotice() }
            pending = record
            storageError = nil
        } catch {
            storageError = "Не удалось прочитать сохранённую покупку."
        }
    }

    func resetNotice() {
        error = nil
        rejectedCode = nil
        verification = .unchecked
    }

    func submit(_ intent: NativeBusinessPurchaseIntent, retry: Bool, store: RollappStore) async -> Result? {
        guard !store.isSaving, !store.isRefreshing, let url = lock(intent, store: store) else { return nil }
        defer { unlock(url) }
        restore(accountID: intent.accountID, businessID: intent.item.business.id)
        guard storageError == nil else { return nil }
        if retry {
            guard pending?.id == intent.id, verification == .missing else { return nil }
        } else {
            guard pending == nil else { return nil }
            do {
                _ = try intent.payload()
                try NativeRollOperationStorage.write(intent, at: url)
                pending = intent
            } catch {
                storageError = "Не удалось сохранить запрос на покупку."
                return nil
            }
        }
        resetNotice()
        do {
            struct Response: Decodable { let purchase: Receipt }
            let data = try await store.nativeJSON(path: intent.item.purchasePath, method: "POST", object: intent.payload(),
                                                  expectedAccountID: intent.accountID, keepRejectionCode: true)
            try Task.checkCancellation()
            guard current(intent, store: store) else { return nil }
            let receipt = try JSONDecoder().decode(Response.self, from: data).purchase
            guard receipt.amount.map({ $0 == intent.expectedPrice }) != false else { throw RollappAPIError.invalidResponse }
            return finish(receipt, intent: intent, url: url)
        } catch let rejection as RollappAPIRejection where rejection.code == "IDEMPOTENCY_CONFLICT" {
            verification = .conflict
        } catch let rejection as RollappAPIRejection where definitiveRejections.contains(rejection.code) {
            if remove(intent, url: url) { rejectedCode = rejection.code }
            error = rejection.localizedDescription
        } catch is CancellationError {
            return nil
        } catch {
            self.error = error.localizedDescription
        }
        return nil
    }

    func verify(store: RollappStore) async -> Result? {
        guard let intent = pending, let url = lock(intent, store: store) else { return nil }
        defer { unlock(url) }
        restore(accountID: intent.accountID, businessID: intent.item.business.id)
        guard storageError == nil, pending?.id == intent.id else { return nil }
        resetNotice()
        checking = true
        do {
            let data = try await store.nativeData(path: intent.item.purchasePath + "/" + intent.key,
                                                 expectedAccountID: intent.accountID, keepRejectionCode: true)
            try Task.checkCancellation()
            guard current(intent, store: store) else { return nil }
            guard let record = try JSONDecoder().decode(StatusResponse.self, from: data).purchase else {
                verification = .missing
                return nil
            }
            guard record.matches(intent) else { verification = .conflict; return nil }
            return finish(record.receipt, intent: intent, url: url)
        } catch let rejection as RollappAPIRejection where rejection.code == "IDEMPOTENCY_CONFLICT" {
            verification = .conflict
        } catch is CancellationError {
            return nil
        } catch {
            self.error = error.localizedDescription
        }
        return nil
    }

    func closeConflict(store: RollappStore) -> Bool {
        guard let intent = pending, verification == .conflict, let url = lock(intent, store: store) else { return false }
        defer { unlock(url) }
        return remove(intent, url: url)
    }

    private func current(_ intent: NativeBusinessPurchaseIntent, store: RollappStore) -> Bool {
        if case let .signedIn(account) = store.session { return account.id == intent.accountID }
        return false
    }

    private func file(accountID: String, businessID: String) throws -> URL {
        try NativeRollOperationStorage.file(for: businessID, accountID: accountID, kind: "BusinessPurchaseRequests")
    }

    private func lock(_ intent: NativeBusinessPurchaseIntent, store: RollappStore) -> URL? {
        guard !busy, storageError == nil, current(intent, store: store) else { return nil }
        guard let url = try? file(accountID: intent.accountID, businessID: intent.item.business.id) else {
            storageError = "Не удалось открыть хранилище покупок."
            return nil
        }
        guard Self.inFlight.insert(url).inserted else { return nil }
        busy = true
        return url
    }

    private func unlock(_ url: URL) {
        Self.inFlight.remove(url)
        busy = false
        checking = false
    }

    private func remove(_ intent: NativeBusinessPurchaseIntent, url: URL) -> Bool {
        restore(accountID: intent.accountID, businessID: intent.item.business.id)
        guard storageError == nil, pending?.id == intent.id else { return false }
        do {
            try FileManager.default.removeItem(at: url)
            pending = nil
            resetNotice()
            return true
        } catch {
            storageError = "Не удалось закрыть сохранённую покупку."
            return false
        }
    }

    private func finish(_ receipt: Receipt, intent: NativeBusinessPurchaseIntent, url: URL) -> Result? {
        guard UUID(uuidString: receipt.id) != nil else {
            error = RollappAPIError.invalidResponse.localizedDescription
            return nil
        }
        guard remove(intent, url: url) else { return nil }
        return .init(intent: intent, protected: receipt.protected == true, status: receipt.status)
    }
}
