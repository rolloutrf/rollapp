import Foundation

struct NativeFundraiserDemoPurchase: Codable, Identifiable {
    let id: UUID
    let merchant: String
    let amount: UInt64

    var valid: Bool {
        merchant.trimmed == merchant && !merchant.isEmpty && merchant.utf16.count <= 100 && amount > 0
    }
}

struct NativeFundraiserDemoCard: Codable, Identifiable {
    let version: Int
    let id: UUID
    let accountID: String
    let fundraiserID: String
    var title: String
    var funded: UInt64
    var balance: UInt64
    var purchases: [NativeFundraiserDemoPurchase]

    func valid(accountID: String, fundraiserID: String) -> Bool {
        guard version == 1, self.accountID == accountID, self.fundraiserID == fundraiserID,
              NativeSharedWishlistRoute.isSegment(fundraiserID), funded <= NativeWishFundraiser.maximumTransfer,
              balance <= funded else { return false }
        var available = funded
        var ids = Set<UUID>()
        for purchase in purchases {
            guard purchase.valid, ids.insert(purchase.id).inserted, purchase.amount <= available else { return false }
            available -= purchase.amount
        }
        return balance == available
    }
}

@MainActor
enum NativeFundraiserCardSandbox {
    private static let storage = "FundraiserCards"

    enum Failure: LocalizedError {
        case unreadable, missing, conflict, invalid, balance, unfunded

        var errorDescription: String? {
            switch self {
            case .unreadable: "Не удалось прочитать сохранённую тестовую карту."
            case .missing: "Сначала выпустите тестовую карту."
            case .conflict: "Запрос уже использован для другой тестовой покупки."
            case .invalid: "Укажите магазин и целую положительную сумму."
            case .balance: "Недостаточно тестовых средств на карте."
            case .unfunded: "Карта доступна после полного зачисления на счёт сбора."
            }
        }
    }

    private static func sync(accountID: String, fund: NativeWishFundraiser, title: String) throws -> NativeFundraiserDemoCard? {
        let file = try NativeRollOperationStorage.file(for: fund.id, accountID: accountID, kind: storage)
        guard var card = try read(file: file, accountID: accountID, fundraiserID: fund.id) else { return nil }
        guard fund.raised <= NativeWishFundraiser.maximumTransfer else { throw Failure.unreadable }
        if fund.raised > card.funded || title != card.title {
            card.balance += max(card.funded, fund.raised) - card.funded
            card.funded = max(card.funded, fund.raised)
            card.title = title
            try write(card, at: file)
        }
        return card
    }

    static func issue(accountID: String, fund: NativeWishFundraiser, account: NativeFundraiserAccount, title: String) throws -> NativeFundraiserDemoCard {
        guard account.id == fund.id, account.status == "funded", account.card?.provider == "emulator",
              fund.status == .completed, !fund.accepting, fund.raised == fund.target,
              account.balance == fund.target else { throw Failure.unfunded }
        if let card = try sync(accountID: accountID, fund: fund, title: title) { return card }
        let card = NativeFundraiserDemoCard(version: 1, id: UUID(), accountID: accountID, fundraiserID: fund.id,
                                            title: title, funded: fund.raised, balance: fund.raised, purchases: [])
        guard card.valid(accountID: accountID, fundraiserID: fund.id) else { throw Failure.unreadable }
        let file = try NativeRollOperationStorage.file(for: fund.id, accountID: accountID, kind: storage)
        try write(card, at: file)
        return card
    }

    static func purchase(accountID: String, fundraiserID: String, intent: NativeFundraiserDemoPurchase) throws -> NativeFundraiserDemoCard {
        let file = try NativeRollOperationStorage.file(for: fundraiserID, accountID: accountID, kind: storage)
        guard var card = try read(file: file, accountID: accountID, fundraiserID: fundraiserID) else { throw Failure.missing }
        if let previous = card.purchases.first(where: { $0.id == intent.id }) {
            guard previous.amount == intent.amount, previous.merchant == intent.merchant else { throw Failure.conflict }
            return card
        }
        guard intent.valid else { throw Failure.invalid }
        guard intent.amount <= card.balance else { throw Failure.balance }
        card.balance -= intent.amount
        card.purchases.insert(intent, at: 0)
        try write(card, at: file)
        return card
    }

    private static func read(file: URL, accountID: String, fundraiserID: String) throws -> NativeFundraiserDemoCard? {
        guard let card = try NativeRollOperationStorage.read(NativeFundraiserDemoCard.self, at: file) else { return nil }
        guard card.valid(accountID: accountID, fundraiserID: fundraiserID) else { throw Failure.unreadable }
        return card
    }

    private static func write(_ card: NativeFundraiserDemoCard, at file: URL) throws {
        try NativeRollOperationStorage.write(card, at: file)
    }
}
