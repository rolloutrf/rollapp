import Combine
import CryptoKit
import Foundation

struct NativeWishFundraiser: Decodable {
    enum Status: String, Decodable { case active, closed, completed }

    static let maximumTransfer: UInt64 = 1_000_000_000
    let id: String
    let target: UInt64
    let raised: UInt64
    let contributors: UInt64
    let accepting: Bool
    let status: Status

    var remaining: UInt64 { target - min(raised, target) }

    static func amount(_ value: String) -> UInt64? {
        guard !value.isEmpty, value.utf8.allSatisfy({ (48...57).contains($0) }),
              let amount = UInt64(value), amount > 0, amount <= maximumTransfer else { return nil }
        return amount
    }
}

struct NativeWishFundraiserSnapshot: Decodable {
    var fundraiser: NativeWishFundraiser?
    let isOwner: Bool
    let signedIn: Bool
    let balance: UInt64?
    let account: NativeFundraiserAccount?
    let accountsAvailable: Bool?
}

struct NativeFundraiserAccount: Decodable, Identifiable {
    struct Card: Decodable {
        let id: String
        let provider: String
    }

    let id: String
    let title: String
    let target: UInt64
    let balance: UInt64
    let legacyAmount: UInt64
    let status: String
    let card: Card?

    var statusLabel: String {
        switch status {
        case "funded": "Сбор закрыт"
        case "paused": "Приостановлен"
        case "awaiting_funds": "Ожидает зачисления"
        case "archived": "Расформирован"
        default: "Сбор открыт"
        }
    }
}

struct NativeWishFundraiserMutation: Decodable {
    let id: String?
    let fundraiser: NativeWishFundraiser
}

struct NativeWishFundraiserContext: Equatable {
    let groupID: String
    let shareToken: String?
    let accountID: String?
    let readOnly: Bool

    var endpoint: String? {
        guard NativeSharedWishlistRoute.isSegment(groupID), shareToken.map(NativeSharedWishlistRoute.isSegment) != false else { return nil }
        return "/api/wish-groups/\(groupID)/fundraiser"
    }
}

struct NativeFundraiserContribution: Codable, Equatable {
    let fundraiserID: String
    let amount: UInt64
    let idempotencyKey: UUID

    var valid: Bool {
        NativeSharedWishlistRoute.isSegment(fundraiserID) && (1...NativeWishFundraiser.maximumTransfer).contains(amount)
    }
}

enum NativeRollOperationStorage {
    static func directory(for accountID: String, kind: String) throws -> URL {
        try FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask,
                                    appropriateFor: nil, create: false)
            .appending(component: "Rollapp", directoryHint: .isDirectory)
            .appending(component: kind, directoryHint: .isDirectory)
            .appending(component: digest(accountID), directoryHint: .isDirectory)
    }

    static func file(for id: String, accountID: String, kind: String) throws -> URL {
        try directory(for: accountID, kind: kind).appending(component: digest(id) + ".json")
    }

    static func files(for accountID: String, kind: String) throws -> [URL] {
        let directory = try directory(for: accountID, kind: kind)
        do {
            return try FileManager.default.contentsOfDirectory(at: directory, includingPropertiesForKeys: nil, options: .skipsHiddenFiles)
                .filter { $0.pathExtension == "json" }
        } catch CocoaError.fileReadNoSuchFile { return [] }
        catch CocoaError.fileNoSuchFile { return [] }
    }

    static func read<Value: Decodable>(_ type: Value.Type, at url: URL) throws -> Value? {
        do { return try JSONDecoder().decode(type, from: Data(contentsOf: url)) }
        catch CocoaError.fileReadNoSuchFile { return nil }
        catch CocoaError.fileNoSuchFile { return nil }
    }

    static func write<Value: Encodable>(_ value: Value, at url: URL) throws {
        try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        try JSONEncoder().encode(value).write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    }

    private static func digest(_ value: String) -> String {
        SHA256.hash(data: Data(value.utf8)).map { String(format: "%02x", $0) }.joined()
    }
}

@MainActor
final class NativeWishFundraiserState: ObservableObject {
    @Published private(set) var context: NativeWishFundraiserContext?
    @Published private(set) var data: NativeWishFundraiserSnapshot?
    @Published private(set) var readError: String?
    @Published private(set) var mutationError: String?
    @Published private(set) var storageError: String?
    @Published private(set) var pending: NativeFundraiserContribution?
    @Published private(set) var notice: String?
    @Published private(set) var busy = false
    @Published private(set) var reading = false
    private var readID = UUID()
    private static var inFlightContributions = Set<URL>()

    func load(_ context: NativeWishFundraiserContext, using store: RollappStore, clearMutationError: Bool = false) async {
        if self.context != context {
            self.context = context
            data = nil
            pending = nil
            notice = nil
            mutationError = nil
            restorePending()
        }
        let id = UUID()
        readID = id
        reading = true
        readError = nil
        if clearMutationError { mutationError = nil }
        defer { if readID == id { reading = false } }
        do {
            let result = try await store.wishGroupFundraiser(context)
            guard readID == id, !Task.isCancelled else { return }
            data = result
        } catch is CancellationError {
            return
        } catch {
            guard readID == id, !Task.isCancelled else { return }
            readError = error.localizedDescription
        }
    }

    private var pendingFile: URL? {
        guard let context, let accountID = context.accountID else { return nil }
        return try? NativeRollOperationStorage.file(for: context.groupID, accountID: accountID, kind: "FundraiserRequests")
    }

    func restorePending() {
        storageError = nil
        guard context?.accountID != nil else { pending = nil; return }
        guard let file = pendingFile else { storageError = "Не удалось открыть хранилище взносов."; return }
        do {
            let saved = try NativeRollOperationStorage.read(NativeFundraiserContribution.self, at: file)
            guard saved?.valid != false else { throw RollappAPIError.invalidResponse }
            pending = saved
        } catch {
            storageError = "Не удалось прочитать сохранённый запрос взноса."
        }
    }

    func save(target: UInt64, accepting: Bool?, using store: RollappStore) async -> Bool {
        guard let context, !context.readOnly, data?.isOwner == true, readError == nil, !reading, !busy,
              target >= max(1, data?.fundraiser?.raised ?? 0), target <= NativeWishFundraiser.maximumTransfer else { return false }
        busy = true
        mutationError = nil
        defer { busy = false }
        do {
            let fund = try await store.changeWishGroupFundraiser(context, target: target, accepting: accepting)
            guard self.context == context else { return false }
            data?.fundraiser = fund
            await load(context, using: store)
            return true
        } catch is CancellationError {
            return false
        } catch {
            if self.context == context { mutationError = error.localizedDescription }
            return false
        }
    }

    func contribute(amount: UInt64, using store: RollappStore) async {
        guard let context, !context.readOnly, context.accountID != nil, !busy, !reading, storageError == nil else { return }
        guard let file = pendingFile else { storageError = "Не удалось открыть хранилище взносов."; return }
        guard Self.inFlightContributions.insert(file).inserted else {
            mutationError = "На этом устройстве уже проверяется взнос для группы."
            return
        }
        defer { Self.inFlightContributions.remove(file) }
        busy = true
        mutationError = nil
        notice = nil
        defer { busy = false }
        let intent: NativeFundraiserContribution
        let retrying: Bool
        do {
            if let saved = try NativeRollOperationStorage.read(NativeFundraiserContribution.self, at: file) {
                guard saved.valid else { throw RollappAPIError.invalidResponse }
                if pending != saved {
                    pending = saved
                    notice = "Найден сохранённый взнос. Проверьте его перед новым переводом."
                    return
                }
                intent = saved
                retrying = true
            } else {
                if pending != nil { restorePending(); return }
                guard let fund = data?.fundraiser, data?.isOwner == false, fund.status == .active, readError == nil,
                      amount > 0, amount <= min(fund.remaining, data?.balance ?? 0, NativeWishFundraiser.maximumTransfer) else { return }
                intent = .init(fundraiserID: fund.id, amount: amount, idempotencyKey: UUID())
                guard intent.valid else { throw RollappAPIError.invalidResponse }
                try NativeRollOperationStorage.write(intent, at: file)
                pending = intent
                retrying = false
            }
        } catch {
            storageError = "Не удалось сохранить запрос взноса на устройстве."
            return
        }

        do {
            let updated = try await store.contributeToWishGroup(context, intent: intent)
            forget(file: file, context: context)
            guard self.context == context else { return }
            data?.fundraiser = updated
            notice = "Взнос \(NativeRollAmount(intent.amount).text) принят"
            await load(context, using: store)
        } catch {
            if !retrying && Self.isDefiniteRejection(error) { forget(file: file, context: context) }
            guard self.context == context else { return }
            mutationError = error.localizedDescription
        }
    }

    private func forget(file: URL, context: NativeWishFundraiserContext) {
        do {
            try FileManager.default.removeItem(at: file)
            if self.context == context { pending = nil }
        } catch {
            if self.context == context { storageError = "Не удалось удалить сохранённый запрос взноса." }
        }
    }

    private static func isDefiniteRejection(_ error: Error) -> Bool {
        if case RollappAPIError.signedOut = error { return true }
        if case RollappAPIError.response(let status, _) = error {
            return (400..<500).contains(status) && status != 408 && status != 429
        }
        return false
    }
}
