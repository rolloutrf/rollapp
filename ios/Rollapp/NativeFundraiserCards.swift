import SwiftUI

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

    var code: String { String(id.uuidString.suffix(8)).lowercased() }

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
    static let changes = Notification.Name("Rollapp.native.fundraiserCardsChanged")
    private static let storage = "FundraiserCards"

    enum Failure: LocalizedError {
        case unreadable, missing, conflict, invalid, balance

        var errorDescription: String? {
            switch self {
            case .unreadable: "Не удалось прочитать сохранённую тестовую карту."
            case .missing: "Сначала выпустите тестовую карту."
            case .conflict: "Запрос уже использован для другой тестовой покупки."
            case .invalid: "Укажите магазин и целую положительную сумму."
            case .balance: "Недостаточно тестовых средств на карте."
            }
        }
    }

    struct Listing {
        var cards: [NativeFundraiserDemoCard] = []
        var hasUnreadableCards = false
    }

    static func sync(accountID: String, fund: NativeWishFundraiser, title: String) throws -> NativeFundraiserDemoCard? {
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

    static func issue(accountID: String, fund: NativeWishFundraiser, title: String) throws -> NativeFundraiserDemoCard {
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

    static func list(accountID: String) -> Listing {
        var listing = Listing()
        do {
            let directory = try NativeRollOperationStorage.directory(for: accountID, kind: storage)
            let files = try FileManager.default.contentsOfDirectory(at: directory, includingPropertiesForKeys: nil,
                                                                    options: .skipsHiddenFiles)
            for file in files where file.pathExtension == "json" {
                do {
                    guard let card = try NativeRollOperationStorage.read(NativeFundraiserDemoCard.self, at: file),
                          card.valid(accountID: accountID, fundraiserID: card.fundraiserID),
                          file.lastPathComponent == (try NativeRollOperationStorage.file(for: card.fundraiserID, accountID: accountID,
                                                                                     kind: storage)).lastPathComponent else {
                        throw Failure.unreadable
                    }
                    listing.cards.append(card)
                } catch { listing.hasUnreadableCards = true }
            }
            listing.cards.sort { $0.title.localizedStandardCompare($1.title) == .orderedAscending }
        } catch CocoaError.fileNoSuchFile {
            return listing
        } catch CocoaError.fileReadNoSuchFile {
            return listing
        } catch { listing.hasUnreadableCards = true }
        return listing
    }

    private static func read(file: URL, accountID: String, fundraiserID: String) throws -> NativeFundraiserDemoCard? {
        guard let card = try NativeRollOperationStorage.read(NativeFundraiserDemoCard.self, at: file) else { return nil }
        guard card.valid(accountID: accountID, fundraiserID: fundraiserID) else { throw Failure.unreadable }
        return card
    }

    private static func write(_ card: NativeFundraiserDemoCard, at file: URL) throws {
        try NativeRollOperationStorage.write(card, at: file)
        NotificationCenter.default.post(name: changes, object: nil)
    }
}

struct NativeFinanceFundraiserCards: View {
    let listing: NativeFundraiserCardSandbox.Listing

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Карты сборов").font(RollappStyle.font(24, weight: 600)).accessibilityAddTraits(.isHeader)
            ForEach(listing.cards) { card in
                HStack(alignment: .top, spacing: 12) {
                    RollappGlyph(symbol: "creditcard").padding(.top, 3)
                    VStack(alignment: .leading, spacing: 4) {
                        Text(card.title.nonempty ?? "Карта сбора").font(RollappStyle.font(18, weight: 600))
                        Text("\(NativeRollAmount(card.balance).text) · тестовый баланс").font(RollappStyle.font(18))
                            .accessibilityIdentifier("native-wallet-demo-balance")
                        Text("Тестовая карта · \(card.code)").font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
                    }
                }
                .padding(16).frame(maxWidth: .infinity, alignment: .leading)
                .background(RollappStyle.card, in: RoundedRectangle(cornerRadius: 16))
                .overlay(RoundedRectangle(cornerRadius: 16).strokeBorder(RollappStyle.border).allowsHitTesting(false))
            }
            if listing.hasUnreadableCards {
                Text("Не удалось прочитать данные некоторых тестовых карт.")
                    .font(RollappStyle.font(13)).foregroundStyle(.red)
            }
        }
    }
}
