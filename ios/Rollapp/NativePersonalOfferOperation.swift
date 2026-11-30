import Combine
import SwiftUI

struct NativePersonalInvoice: Codable, Identifiable {
    struct Participant: Codable {
        let id: String
        let name: String
    }

    let id: String
    let title: String
    let priceRolls: Int
    let expiresAt: String
    let fulfillmentTerms: String
    let itemType: String?
    let imageUrl: String?
    let description: String?
    var status: String
    var purchaseId: String?
    let business: Participant
    let recipient: Participant

    var expiry: Date? {
        (try? Date(expiresAt, strategy: Date.ISO8601FormatStyle(includingFractionalSeconds: true)))
            ?? (try? Date(expiresAt, strategy: .iso8601))
    }

    var termsLabel: String {
        switch itemType {
        case "product": "Срок доставки"
        case "service": "Срок оказания услуги"
        default: "Срок исполнения"
        }
    }

    var terms: String { fulfillmentTerms.nonempty ?? "уточняется у продавца" }
    var price: String { NativeRollAmount(UInt64(clamping: priceRolls)).text }
    var hasValidPrice: Bool { (1...1_000_000).contains(priceRolls) }
}

enum NativePersonalOfferAction: String, Codable {
    case pay, refund

    var title: String { self == .pay ? "Оформление покупки" : "Вернуть роллы покупателю?" }
    var confirm: String { self == .pay ? "Подтвердить оплату" : "Подтвердить возврат" }
    var sending: String { self == .pay ? "Оплачиваем…" : "Возвращаем…" }
    var retry: String { self == .pay ? "Повторить оплату" : "Повторить возврат" }

    func allows(_ offer: NativePersonalInvoice, accountID: String) -> Bool {
        guard !offer.business.id.isEmpty, !offer.recipient.id.isEmpty, offer.business.id != offer.recipient.id,
              offer.hasValidPrice, UUID(uuidString: offer.id) != nil else { return false }
        return accountID == (self == .pay ? offer.recipient.id : offer.business.id)
    }

    func expired(_ offer: NativePersonalInvoice, now: Date = .now) -> Bool {
        self == .pay && (offer.status == "expired" || offer.expiry.map { $0 <= now } != false)
    }

    func canStart(_ offer: NativePersonalInvoice, accountID: String) -> Bool {
        allows(offer, accountID: accountID) && !expired(offer) && offer.status == (self == .pay ? "active" : "paid")
    }
}

struct NativePersonalOfferRoute: Identifiable {
    let offer: NativePersonalInvoice
    let action: NativePersonalOfferAction
    let sphere: String?
    var recovering = false

    var id: String { offer.id + ":" + action.rawValue }
}

struct NativePersonalOfferIntent: Codable, Identifiable {
    let id: UUID
    let accountID: String
    let offer: NativePersonalInvoice
    let action: NativePersonalOfferAction
    let sphere: String?

    var route: NativePersonalOfferRoute { .init(offer: offer, action: action, sphere: sphere, recovering: true) }
    var path: String { "/api/personal-offers/\(offer.id)/\(action.rawValue)" }
}

enum NativePersonalOfferJournal {
    private static let kind = "PersonalOfferRequests"

    static func file(accountID: String, route: NativePersonalOfferRoute) throws -> URL {
        try NativeRollOperationStorage.file(for: route.id, accountID: accountID, kind: kind)
    }

    static func read(accountID: String, route: NativePersonalOfferRoute) throws -> NativePersonalOfferIntent? {
        try read(at: file(accountID: accountID, route: route), accountID: accountID)
    }

    static func list(accountID: String) throws -> [NativePersonalOfferIntent] {
        try NativeRollOperationStorage.files(for: accountID, kind: kind)
            .compactMap { try read(at: $0, accountID: accountID) }
            .sorted { $0.route.id < $1.route.id }
    }

    private static func read(at url: URL, accountID: String) throws -> NativePersonalOfferIntent? {
        guard let intent = try NativeRollOperationStorage.read(NativePersonalOfferIntent.self, at: url) else { return nil }
        guard intent.accountID == accountID, intent.action.allows(intent.offer, accountID: accountID),
              try file(accountID: accountID, route: intent.route) == url else { throw RollappAPIError.invalidResponse }
        return intent
    }
}

struct NativePersonalOfferResult {
    let offer: NativePersonalInvoice
    let orderID: String
    let refunded: Bool
}

@MainActor
private final class NativePersonalOfferOperationState: ObservableObject {
    enum Status { case unchecked, missing, conflict }

    let accountID: String
    let route: NativePersonalOfferRoute
    @Published private(set) var pending: NativePersonalOfferIntent?
    @Published private(set) var status = Status.unchecked
    @Published private(set) var storageError: String?
    @Published private(set) var error: String?
    @Published private(set) var busy = false
    @Published private(set) var checking = false
    @Published private(set) var needsRefresh = false

    private static var inFlight = Set<URL>()
    private let definiteRejections: Set<String> = [
        "OFFER_NOT_FOUND", "OFFER_EXPIRED", "OFFER_ACCESS_REVOKED", "OFFER_NOT_PAID", "OFFER_PRICE_CHANGED",
        "INVALID_OFFER_TERMS", "INSUFFICIENT_ROLLS", "RECIPIENT_BALANCE_LIMIT",
    ]

    private struct Purchase: Decodable {
        let id: String
        let offerId: String?
        let businessId: String?
        let recipientId: String?
        let priceRolls: Int?
        let refundedAt: String?

        func matchesOrder(_ intent: NativePersonalOfferIntent) -> Bool {
            UUID(uuidString: id) != nil &&
                (intent.offer.purchaseId == nil || intent.offer.purchaseId == id) &&
                (intent.action != .refund || refundedAt?.nonempty != nil)
        }

        func matchesTerms(_ intent: NativePersonalOfferIntent) -> Bool {
            matchesOrder(intent) && offerId == intent.offer.id && businessId == intent.offer.business.id &&
                recipientId == intent.offer.recipient.id && priceRolls == intent.offer.priceRolls
        }
    }

    private struct Response: Decodable {
        private enum CodingKeys: String, CodingKey { case purchase }
        let purchase: Purchase?

        init(from decoder: Decoder) throws {
            purchase = try decoder.container(keyedBy: CodingKeys.self).decode(Purchase?.self, forKey: .purchase)
        }
    }

    init(accountID: String, route: NativePersonalOfferRoute) {
        self.accountID = accountID
        self.route = route
        restore()
    }

    func restore() {
        do {
            let updated = try NativePersonalOfferJournal.read(accountID: accountID, route: route)
            if updated?.id != pending?.id { status = .unchecked }
            pending = updated
            storageError = nil
        } catch {
            storageError = "Не удалось прочитать сохранённый запрос по счёту."
        }
    }

    func submit(store: RollappStore, retry: Bool) async -> NativePersonalOfferResult? {
        guard !store.isSaving, !store.isRefreshing, let url = lock(store: store) else { return nil }
        defer { unlock(url) }
        restore()
        guard storageError == nil else { return nil }
        if retry {
            guard let pending, status == .missing, !pending.action.expired(pending.offer) else { return nil }
        } else {
            guard pending == nil, !route.recovering, !needsRefresh,
                  route.action.canStart(route.offer, accountID: accountID) else { return nil }
            let intent = NativePersonalOfferIntent(id: UUID(), accountID: accountID, offer: route.offer, action: route.action, sphere: route.sphere)
            do {
                try NativeRollOperationStorage.write(intent, at: url)
                pending = intent
            } catch {
                storageError = "Не удалось сохранить запрос по счёту."
                return nil
            }
        }
        guard let pending else { return nil }
        status = .unchecked
        error = nil
        do {
            let data = try await store.nativeJSON(path: pending.path, method: "POST", object: ["expectedPriceRolls": pending.offer.priceRolls],
                                                  expectedAccountID: accountID, keepRejectionCode: true)
            try Task.checkCancellation()
            guard current(store) else { return nil }
            guard let purchase = try JSONDecoder().decode(Response.self, from: data).purchase, purchase.matchesOrder(pending) else {
                throw RollappAPIError.invalidResponse
            }
            return complete(purchase, pending: pending, url: url)
        } catch let rejection as RollappAPIRejection where definiteRejections.contains(rejection.code) {
            if remove(pending, at: url) {
                needsRefresh = !["INSUFFICIENT_ROLLS", "RECIPIENT_BALANCE_LIMIT"].contains(rejection.code)
            }
            error = rejection.localizedDescription
        } catch let rejection as RollappAPIRejection where rejection.code == "IDEMPOTENCY_CONFLICT" {
            status = .conflict
        } catch is CancellationError {
            return nil
        } catch {
            self.error = "Ответ потерян. Проверьте результат операции по этому счёту."
        }
        return nil
    }

    func verify(store: RollappStore) async -> NativePersonalOfferResult? {
        guard let url = lock(store: store) else { return nil }
        defer { unlock(url) }
        restore()
        guard storageError == nil, let pending else { return nil }
        status = .unchecked
        error = nil
        checking = true
        do {
            let data = try await store.nativeData(path: pending.path + "/status", expectedAccountID: accountID, keepRejectionCode: true)
            try Task.checkCancellation()
            guard current(store) else { return nil }
            guard let purchase = try JSONDecoder().decode(Response.self, from: data).purchase else {
                status = .missing
                return nil
            }
            guard purchase.matchesTerms(pending) else { status = .conflict; return nil }
            return complete(purchase, pending: pending, url: url)
        } catch let rejection as RollappAPIRejection where rejection.code == "IDEMPOTENCY_CONFLICT" {
            status = .conflict
        } catch is CancellationError {
            return nil
        } catch {
            self.error = error.localizedDescription
        }
        return nil
    }

    func closeRequest(store: RollappStore) -> Bool {
        guard let pending, (status == .conflict || status == .missing && pending.action.expired(pending.offer)),
              let url = lock(store: store) else { return false }
        defer { unlock(url) }
        return remove(pending, at: url)
    }

    private func current(_ store: RollappStore) -> Bool {
        if case let .signedIn(account) = store.session { return account.id == accountID }
        return false
    }

    private func lock(store: RollappStore) -> URL? {
        guard !busy, storageError == nil, current(store), route.action.allows(route.offer, accountID: accountID) else { return nil }
        guard let url = try? NativePersonalOfferJournal.file(accountID: accountID, route: route) else {
            storageError = "Не удалось открыть хранилище операций по счетам."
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

    private func remove(_ intent: NativePersonalOfferIntent, at url: URL) -> Bool {
        restore()
        guard storageError == nil, pending?.id == intent.id else { return false }
        do {
            try FileManager.default.removeItem(at: url)
            pending = nil
            status = .unchecked
            return true
        } catch {
            storageError = "Не удалось закрыть сохранённый запрос по счёту."
            return false
        }
    }

    private func complete(_ purchase: Purchase, pending: NativePersonalOfferIntent, url: URL) -> NativePersonalOfferResult? {
        guard remove(pending, at: url) else { return nil }
        return .init(offer: pending.offer, orderID: purchase.id, refunded: purchase.refundedAt?.nonempty != nil)
    }
}

struct NativePersonalOfferOperation: View {
    @EnvironmentObject private var store: RollappStore
    let route: NativePersonalOfferRoute
    let accountID: String
    let completed: (NativePersonalOfferResult) -> Void
    let closed: (Bool) -> Void
    @StateObject private var state: NativePersonalOfferOperationState

    init(route: NativePersonalOfferRoute, accountID: String, completed: @escaping (NativePersonalOfferResult) -> Void,
         closed: @escaping (Bool) -> Void) {
        self.route = route
        self.accountID = accountID
        self.completed = completed
        self.closed = closed
        _state = StateObject(wrappedValue: NativePersonalOfferOperationState(accountID: accountID, route: route))
    }

    private var review: NativePersonalInvoice { state.pending?.offer ?? route.offer }
    private var locked: Bool { state.busy || state.storageError != nil }

    var body: some View {
        TimelineView(.periodic(from: .now, by: 10)) { context in
            let expired = route.action.expired(review, now: context.date)
            NativeRollConfirmation(identifier: "native-personal-operation", busy: state.busy, close: close) {
                Text(route.action.title).font(RollappStyle.font(20, weight: 600)).accessibilityAddTraits(.isHeader)
                    .accessibilityIdentifier("native-personal-operation-title")
            } details: {
                content(expired: expired)
            } actions: {
                actions(expired: expired)
            }
        }
    }

    private func content(expired: Bool) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(review.title + " · " + review.price).font(RollappStyle.font(18, weight: 600))
                .accessibilityIdentifier("native-personal-operation-summary")
            Text(route.action == .pay
                ? "Роллы будут переведены бизнесу \(review.business.name)."
                : "Сумма будет списана с вашего баланса и вернётся покупателю (\(review.recipient.name)).")
                .font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
            if route.action == .pay {
                Text(review.termsLabel + ": " + review.terms)
                    .accessibilityIdentifier("native-personal-operation-terms")
                if state.pending == nil, let description = review.description?.nonempty { Text(description) }
            }
            if let error = state.error { Text(error).foregroundStyle(.red) }
            if let error = state.storageError {
                Text(error).foregroundStyle(.red)
                Button("Повторить чтение") { state.restore() }.buttonStyle(RollappPageActionStyle()).disabled(state.busy)
            }
            if state.pending != nil {
                if state.status != .conflict {
                    Text("Операция ожидает проверки.").accessibilityIdentifier("native-personal-pending")
                }
                if state.status == .missing {
                    Text("Операция пока не записана.")
                    Button(expired ? "Закрыть истёкший запрос" : route.action.retry) {
                        if expired { closeRequest() }
                        else { submit(retry: true) }
                    }
                    .buttonStyle(RollappPageActionStyle())
                    .accessibilityIdentifier(expired ? "native-personal-expired-close" : "native-personal-retry")
                    .disabled(locked || !expired && (store.isSaving || store.isRefreshing))
                }
                if state.status == .conflict {
                    Text("Реквизиты операции расходятся. Сверьте историю или обратитесь в поддержку.")
                    Button("Закрыть запрос", action: closeRequest).buttonStyle(RollappPageActionStyle())
                        .disabled(locked).accessibilityIdentifier("native-personal-conflict-close")
                }
            } else if route.recovering && state.storageError == nil {
                Text("Сохранённый запрос уже закрыт.")
            } else if expired && !state.needsRefresh {
                Text("Срок счёта истёк.").foregroundStyle(RollappStyle.muted)
            }
        }
        .font(RollappStyle.font(16)).frame(maxWidth: .infinity, alignment: .leading)
    }

    @ViewBuilder private func actions(expired: Bool) -> some View {
        Button(state.pending == nil ? "Отмена" : "Позже", action: close)
            .buttonStyle(RollappPageActionStyle()).disabled(state.busy).keyboardShortcut(.cancelAction)
            .accessibilityIdentifier("native-personal-close")
        if state.pending != nil, state.status != .conflict {
            Button(state.busy ? (state.checking ? "Проверяем…" : route.action.sending) : "Проверить результат") {
                Task { if let result = await state.verify(store: store) { completed(result) } }
            }
            .buttonStyle(RollappPageActionStyle(filled: true)).disabled(locked)
            .accessibilityIdentifier("native-personal-verify")
        } else if !route.recovering && state.pending == nil {
            Button(route.action.confirm) { submit(retry: false) }
                .buttonStyle(RollappPageActionStyle(filled: true))
                .disabled(locked || expired || state.needsRefresh || store.isSaving || store.isRefreshing ||
                    !route.action.canStart(review, accountID: accountID))
                .accessibilityIdentifier("native-personal-confirm")
        }
    }

    private func submit(retry: Bool) {
        Task { if let result = await state.submit(store: store, retry: retry) { completed(result) } }
    }

    private func closeRequest() { if state.closeRequest(store: store) { close() } }

    private func close() { if !state.busy { closed(state.needsRefresh) } }
}
