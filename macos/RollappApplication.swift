import AppKit
import CryptoKit
import Foundation
import Security
import SwiftUI

private enum RollappNative {
    static let host = "xn--80avakiab.xn--p1ai"
    static let origin = URL(string: "https://\(host)")!
    // The deployed pairing API currently uses "ios" for the Apple device protocol.
    static let pairingPlatform = "ios"

    static func url(_ path: String) -> URL? {
        guard path.hasPrefix("/api/"), !path.contains("#"),
              let url = URL(string: path, relativeTo: origin)?.absoluteURL,
              url.scheme == "https", url.host == host, url.user == nil, url.password == nil else { return nil }
        return url
    }
}

struct NativeAccount: Decodable, Identifiable {
    let id: String
    let name: String
    let username: String
    let memberNumber: String?
    let avatarUrl: String?
    let profileSlug: String?
    let enabledSpheres: [String]?
    let enabledPlanningSections: [String]?
}

private struct AccountResponse: Decodable { let user: NativeAccount? }
private struct ErrorResponse: Decodable { let error: String? }
private struct DesktopPairing: Decodable {
    let attempt: String
    let code: String
}
private struct DesktopPairingExchange: Decodable { let approved: Bool }
private struct MacWishListResponse: Decodable { let list: MacWishList }
private struct MacPlanningTaskResponse: Decodable { let task: MacPlanningTask }
private struct MacPlanningCompletion: Encodable { let completed: Bool }

struct NativePage: Identifiable, Hashable {
    let title: String
    let symbol: String
    let endpoint: String
    let collection: String?
    let intro: String
    var id: String { endpoint }
    var isWishlist: Bool { endpoint == "/api/dashboard" }

    static let pages = [
        NativePage(title: "Вишлист", symbol: "gift", endpoint: "/api/dashboard", collection: "wishes", intro: "Желания и списки"),
        NativePage(title: "Лента", symbol: "newspaper", endpoint: "/api/catalog?source=community&space=products&limit=24&offset=0", collection: "items", intro: "Публикации сообщества"),
        NativePage(title: "Бренды", symbol: "bag", endpoint: "/api/wishlist-business/products/accounts", collection: "accounts", intro: "Каталог брендов"),
        NativePage(title: "Заказы", symbol: "shippingbox", endpoint: "/api/rolls/orders", collection: "orders", intro: "Покупки и доставка"),
        NativePage(title: "Планирование", symbol: "checklist", endpoint: "/api/planning/tasks?space=main", collection: "tasks", intro: "Задачи основного пространства"),
        NativePage(title: "Идентичность", symbol: "touchid", endpoint: "/api/identity/content/principles", collection: nil, intro: "Принципы и документы"),
        NativePage(title: "Здоровье", symbol: "heart.text.square", endpoint: "/api/health/workouts", collection: "workouts", intro: "Тренировки и здоровье"),
        NativePage(title: "Образование", symbol: "graduationcap", endpoint: "/api/education/courses", collection: "courses", intro: "Курсы и обучение"),
        NativePage(title: "Карьера", symbol: "briefcase", endpoint: "/api/career/content/about", collection: nil, intro: "Профессиональный профиль"),
        NativePage(title: "Роллы", symbol: "circle.hexagongrid", endpoint: "/api/rolls?offset=0", collection: "transactions", intro: "Баланс и история операций")
    ]
}

struct NativeEntry: Identifiable {
    let id: String
    let title: String
    let caption: String?
    let detail: String?
    var cover: String? = nil
    var price: String? = nil
}

private enum NativeFailure: LocalizedError {
    case invalidResponse
    case response(Int, String?)
    case unavailable

    var errorDescription: String? {
        switch self {
        case .invalidResponse: "Сервер вернул неожиданный ответ."
        case let .response(_, message): message ?? "Сервер не выполнил запрос."
        case .unavailable: "Не удалось подключиться к Rollapp."
        }
    }
}

private final class DirectSession: NSObject, URLSessionTaskDelegate, @unchecked Sendable {
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping @Sendable (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}

private final class NativeVault {
    private let service = "rf.rollapp.desktop.native-session"
    private let account: String = {
        let bundle = Bundle.main
        if bundle.object(forInfoDictionaryKey: "RollappLocalSigning") as? Bool == true,
           let version = bundle.object(forInfoDictionaryKey: "CFBundleVersion") as? String {
            return "session-local-\(version)"
        }
        return "session-signed"
    }()

    func cookie() -> HTTPCookie? {
        var request = noninteractiveQuery
        request[kSecReturnData as String] = true
        request[kSecMatchLimit as String] = kSecMatchLimitOne
        var value: CFTypeRef?
        guard SecItemCopyMatching(request as CFDictionary, &value) == errSecSuccess,
              let data = value as? Data, let token = String(data: data, encoding: .utf8) else { return nil }
        return makeCookie(token)
    }

    func store(_ header: String) -> Bool {
        let pair = header.split(separator: ";", maxSplits: 1).first.map(String.init) ?? ""
        let parts = pair.split(separator: "=", maxSplits: 1).map(String.init)
        guard parts.count == 2, ["__Secure-rollapp-session", "rw_session"].contains(parts[0]),
              makeCookie(parts[1]) != nil else { return false }
        let value = Data(parts[1].utf8)
        let status = SecItemUpdate(noninteractiveQuery as CFDictionary, [kSecValueData as String: value] as CFDictionary)
        if status == errSecSuccess { return true }
        guard status == errSecItemNotFound else { return false }
        var insert = base
        insert[kSecValueData as String] = value
        insert[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        return SecItemAdd(insert as CFDictionary, nil) == errSecSuccess
    }

    func clear() { SecItemDelete(noninteractiveQuery as CFDictionary) }

    private var noninteractiveQuery: [String: Any] {
        var query = base
        query[kSecUseAuthenticationUI as String] = kSecUseAuthenticationUIFail
        return query
    }

    private var base: [String: Any] {
        [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service,
         kSecAttrAccount as String: account]
    }

    private func makeCookie(_ value: String) -> HTTPCookie? {
        guard value.range(of: #"^[A-Za-z0-9_-]{43}$"#, options: .regularExpression) != nil else { return nil }
        return HTTPCookie(properties: [.name: "__Secure-rollapp-session", .value: value,
            .domain: RollappNative.host, .path: "/", .secure: true])
    }
}

@MainActor
private final class NativeAPI {
    private let vault = NativeVault()
    private let session: URLSession

    init() {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.httpShouldSetCookies = false
        configuration.httpCookieStorage = nil
        configuration.urlCache = nil
        configuration.timeoutIntervalForRequest = 15
        configuration.timeoutIntervalForResource = 25
        session = URLSession(configuration: configuration, delegate: DirectSession(), delegateQueue: nil)
    }

    func cookie() -> HTTPCookie? { vault.cookie() }

    func authEnabled() async throws -> Bool {
        let (data, response) = try await get("/api/auth/native-device/config", cookie: nil, account: nil)
        guard response.statusCode == 200,
              let object = try JSONSerialization.jsonObject(with: data) as? [String: Any],
              let enabled = object["enabled"] as? Bool else { throw NativeFailure.invalidResponse }
        return enabled
    }

    func startPairing(challenge: String) async throws -> DesktopPairing {
        let (data, response) = try await pairingRequest("start", fields: ["challenge": challenge])
        guard response.statusCode == 201 else { throw failure(response, data) }
        let pairing = try JSONDecoder().decode(DesktopPairing.self, from: data)
        guard pairing.attempt.range(of: #"^[A-Za-z0-9_-]{43}$"#, options: .regularExpression) != nil,
              pairing.code.range(of: #"^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{4}(?:-[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{4}){2}$"#,
                                 options: .regularExpression) != nil else { throw NativeFailure.invalidResponse }
        return pairing
    }

    func exchangePairing(attempt: String, verifier: String) async throws -> Bool {
        let (data, response) = try await pairingRequest("exchange", fields: ["attempt": attempt, "verifier": verifier])
        guard response.statusCode == 200 || response.statusCode == 202 else { throw failure(response, data) }
        let result = try JSONDecoder().decode(DesktopPairingExchange.self, from: data)
        guard result.approved == (response.statusCode == 200) else { throw NativeFailure.invalidResponse }
        guard result.approved else { return false }
        try Task.checkCancellation()
        guard let header = response.value(forHTTPHeaderField: "Set-Cookie"), vault.store(header) else {
            throw NativeFailure.invalidResponse
        }
        return true
    }

    private func pairingRequest(_ action: String, fields: [String: String]) async throws -> (Data, HTTPURLResponse) {
        guard let url = RollappNative.url("/api/auth/native-device/\(action)") else { throw NativeFailure.invalidResponse }
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        var body = fields
        body["platform"] = RollappNative.pairingPlatform
        request.httpBody = try JSONEncoder().encode(body)
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue(RollappNative.origin.absoluteString, forHTTPHeaderField: "Origin")
        return try await send(request)
    }

    func account(cookie: HTTPCookie) async throws -> NativeAccount? {
        let (data, response) = try await get("/api/me", cookie: cookie, account: nil)
        if response.statusCode == 401 { return nil }
        guard (200..<300).contains(response.statusCode) else { throw failure(response, data) }
        return try JSONDecoder().decode(AccountResponse.self, from: data).user
    }

    func data(page: NativePage, cookie: HTTPCookie, account: NativeAccount) async throws -> Data {
        let (data, response) = try await get(page.endpoint, cookie: cookie, account: account.id)
        guard (200..<300).contains(response.statusCode) else { throw failure(response, data) }
        guard data.count <= 8 * 1024 * 1024,
              response.value(forHTTPHeaderField: "Content-Type")?.lowercased().contains("application/json") == true else {
            throw NativeFailure.invalidResponse
        }
        return data
    }

    func planningBoard(calendar: Bool, cookie: HTTPCookie, account: NativeAccount) async throws -> MacPlanningBoard {
        let suffix = calendar ? "&view=calendar" : ""
        let data = try await request("/api/planning/tasks?space=main\(suffix)", cookie: cookie,
                                     account: account, method: "GET", body: nil)
        guard let board = try? JSONDecoder().decode(MacPlanningBoard.self, from: data) else {
            throw NativeFailure.invalidResponse
        }
        return board
    }

    func saveWish(_ draft: MacWishDraft, id: String?, cookie: HTTPCookie, account: NativeAccount) async throws {
        let endpoint = try id.map { try wishEndpoint($0) } ?? "/api/wishes"
        _ = try await request(endpoint, cookie: cookie, account: account,
                              method: id == nil ? "POST" : "PATCH", body: JSONEncoder().encode(draft))
    }

    func saveWishList(_ draft: MacWishListDraft, id: String?, cookie: HTTPCookie,
                      account: NativeAccount) async throws -> MacWishList {
        let endpoint = try id.map { try listEndpoint($0) } ?? "/api/lists"
        let data = try await request(endpoint, cookie: cookie, account: account,
                                     method: id == nil ? "POST" : "PATCH", body: JSONEncoder().encode(draft))
        return try JSONDecoder().decode(MacWishListResponse.self, from: data).list
    }

    func deleteWish(_ id: String, cookie: HTTPCookie, account: NativeAccount) async throws {
        _ = try await request(wishEndpoint(id), cookie: cookie, account: account, method: "DELETE", body: nil)
    }

    func deleteWishList(_ id: String, cookie: HTTPCookie, account: NativeAccount) async throws {
        _ = try await request(listEndpoint(id), cookie: cookie, account: account, method: "DELETE", body: nil)
    }

    func setWishFulfilled(_ wish: MacWish, cookie: HTTPCookie, account: NativeAccount) async throws {
        let endpoint = try wishEndpoint(wish.id) + "/fulfilled"
        _ = try await request(endpoint, cookie: cookie, account: account,
                              method: "POST", body: JSONEncoder().encode(["fulfilled": wish.status == "active"]))
    }

    private func wishEndpoint(_ id: String) throws -> String {
        guard UUID(uuidString: id) != nil else { throw NativeFailure.invalidResponse }
        return "/api/wishes/\(id)"
    }

    private func listEndpoint(_ id: String) throws -> String {
        guard UUID(uuidString: id) != nil else { throw NativeFailure.invalidResponse }
        return "/api/lists/\(id)"
    }

    func savePlanningTask(_ draft: MacPlanningTaskDraft, id: String?, cookie: HTTPCookie,
                          account: NativeAccount) async throws -> MacPlanningTask {
        let path = id.map { "/api/planning/tasks/\($0)?space=main" } ?? "/api/planning/tasks?space=main"
        let data = try await request(path, cookie: cookie, account: account,
                                     method: id == nil ? "POST" : "PATCH",
                                     body: try JSONEncoder().encode(draft))
        guard let response = try? JSONDecoder().decode(MacPlanningTaskResponse.self, from: data) else {
            throw NativeFailure.invalidResponse
        }
        return response.task
    }

    func setPlanningCompleted(_ id: String, completed: Bool, cookie: HTTPCookie,
                              account: NativeAccount) async throws -> MacPlanningTask {
        let data = try await request("/api/planning/tasks/\(id)?space=main", cookie: cookie,
                                     account: account, method: "PATCH",
                                     body: try JSONEncoder().encode(MacPlanningCompletion(completed: completed)))
        guard let response = try? JSONDecoder().decode(MacPlanningTaskResponse.self, from: data) else {
            throw NativeFailure.invalidResponse
        }
        return response.task
    }

    func deletePlanningTask(_ id: String, cookie: HTTPCookie, account: NativeAccount) async throws {
        _ = try await request("/api/planning/tasks/\(id)?space=main", cookie: cookie,
                              account: account, method: "DELETE", body: nil)
    }

    func reportPresence(cookie: HTTPCookie, account: NativeAccount) async {
        _ = try? await request("/api/presence", cookie: cookie, account: account,
                               method: "POST", body: Data("{}".utf8))
    }

    func signOut(cookie: HTTPCookie, account: NativeAccount) async throws {
        guard let url = RollappNative.url("/api/auth/logout") else { throw NativeFailure.invalidResponse }
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.httpBody = Data("{}".utf8)
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        request.setValue(RollappNative.origin.absoluteString, forHTTPHeaderField: "Origin")
        authorize(&request, cookie: cookie, account: account.id)
        let (data, response) = try await send(request)
        guard (200..<300).contains(response.statusCode) else { throw failure(response, data) }
        vault.clear()
    }

    func clear() { vault.clear() }

    private func get(_ path: String, cookie: HTTPCookie?, account: String?) async throws -> (Data, HTTPURLResponse) {
        guard let url = RollappNative.url(path) else { throw NativeFailure.invalidResponse }
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData)
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        if let cookie { authorize(&request, cookie: cookie, account: account) }
        return try await send(request)
    }

    private func authorize(_ request: inout URLRequest, cookie: HTTPCookie, account: String?) {
        for (key, value) in HTTPCookie.requestHeaderFields(with: [cookie]) { request.setValue(value, forHTTPHeaderField: key) }
        if let account { request.setValue(account, forHTTPHeaderField: "X-Rollapp-Account") }
    }

    private func request(_ path: String, cookie: HTTPCookie, account: NativeAccount,
                         method: String, body: Data?) async throws -> Data {
        guard let url = RollappNative.url(path) else { throw NativeFailure.invalidResponse }
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData)
        request.httpMethod = method
        request.httpBody = body
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        if body != nil { request.setValue("application/json", forHTTPHeaderField: "Content-Type") }
        if method != "GET" { request.setValue(RollappNative.origin.absoluteString, forHTTPHeaderField: "Origin") }
        authorize(&request, cookie: cookie, account: account.id)
        let (data, response) = try await send(request)
        guard (200..<300).contains(response.statusCode) else { throw failure(response, data) }
        guard data.count <= 8 * 1024 * 1024,
              response.value(forHTTPHeaderField: "Content-Type")?.lowercased().contains("application/json") == true else {
            throw NativeFailure.invalidResponse
        }
        return data
    }

    private func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
        do {
            let (data, response) = try await session.data(for: request)
            guard let response = response as? HTTPURLResponse else { throw NativeFailure.invalidResponse }
            return (data, response)
        } catch let error as NativeFailure {
            throw error
        } catch is CancellationError {
            throw CancellationError()
        } catch {
            throw NativeFailure.unavailable
        }
    }

    private func failure(_ response: HTTPURLResponse, _ data: Data) -> NativeFailure {
        .response(response.statusCode, (try? JSONDecoder().decode(ErrorResponse.self, from: data))?.error)
    }
}

@MainActor
final class NativeStore: ObservableObject {
    enum SessionState { case checking, signedOut, signedIn(NativeAccount), failed(String) }
    enum ContentState { case loading, ready([NativeEntry]), wishlist(MacWishlist), failed(String) }

    @Published var session = SessionState.checking
    @Published var content = ContentState.loading
    @Published var selected = NativePage.pages[0]
    @Published private(set) var authorizing = false
    @Published private(set) var pairingCode: String?
    @Published var operationError: String?

    private let api = NativeAPI()
    private var pairingTask: Task<Void, Never>?
    private var contentRequestID = UUID()
    @Published private(set) var changingWish = false

    func reportPresence(accountID: String) async {
        guard case let .signedIn(account) = session, account.id == accountID,
              let cookie = api.cookie() else { return }
        await api.reportPresence(cookie: cookie, account: account)
    }

    func refresh() async {
        do {
            guard let cookie = api.cookie(), let account = try await api.account(cookie: cookie) else {
                session = .signedOut; content = .loading; return
            }
            session = .signedIn(account)
            await open(selected, account: account, cookie: cookie)
        } catch is CancellationError {
            return
        } catch {
            session = .failed(error.localizedDescription)
        }
    }

    func select(_ page: NativePage) {
        selected = page
        guard case let .signedIn(account) = session, let cookie = api.cookie() else { return }
        Task { await open(page, account: account, cookie: cookie) }
    }

    func signIn() {
        guard !authorizing else { return }
        authorizing = true
        operationError = nil
        pairingTask = Task {
            defer {
                pairingTask = nil
                pairingCode = nil
                authorizing = false
            }
            do {
                guard try await api.authEnabled() else { throw NativeFailure.response(404, "Нативный вход не включён на сервере.") }
                try Task.checkCancellation()
                let verifier = try Self.randomKey(32)
                let challenge = Data(SHA256.hash(data: Data(verifier.utf8))).base64URL
                let pairing = try await api.startPairing(challenge: challenge)
                try Task.checkCancellation()
                pairingCode = pairing.code
                let deadline = ProcessInfo.processInfo.systemUptime + 600
                while ProcessInfo.processInfo.systemUptime < deadline {
                    try await Task.sleep(nanoseconds: 2_000_000_000)
                    if try await api.exchangePairing(attempt: pairing.attempt, verifier: verifier) {
                        pairingCode = nil
                        await refresh()
                        return
                    }
                }
                throw NativeFailure.response(401, "Срок действия кода истёк. Получите новый код.")
            } catch {
                if !Task.isCancelled { operationError = error.localizedDescription }
            }
        }
    }

    func cancelSignIn() { pairingTask?.cancel() }

    func signOut() {
        guard case let .signedIn(account) = session, let cookie = api.cookie() else { return }
        Task {
            do { try await api.signOut(cookie: cookie, account: account); session = .signedOut; content = .loading }
            catch { operationError = error.localizedDescription }
        }
    }

    func planningBoard(calendar: Bool) async throws -> MacPlanningBoard {
        let (account, cookie) = try authorization()
        return try await api.planningBoard(calendar: calendar, cookie: cookie, account: account)
    }

    func savePlanningTask(_ draft: MacPlanningTaskDraft, id: String?) async throws -> MacPlanningTask {
        let (account, cookie) = try authorization()
        return try await api.savePlanningTask(draft, id: id, cookie: cookie, account: account)
    }

    func setPlanningCompleted(_ id: String, completed: Bool) async throws -> MacPlanningTask {
        let (account, cookie) = try authorization()
        return try await api.setPlanningCompleted(id, completed: completed, cookie: cookie, account: account)
    }

    func deletePlanningTask(_ id: String) async throws {
        let (account, cookie) = try authorization()
        try await api.deletePlanningTask(id, cookie: cookie, account: account)
    }

    func saveWish(_ draft: MacWishDraft, id: String?) async throws {
        let (account, cookie) = try authorization()
        try await api.saveWish(draft, id: id, cookie: cookie, account: account)
        if selected.isWishlist { await open(selected, account: account, cookie: cookie) }
    }

    func saveWishList(_ draft: MacWishListDraft, id: String?) async throws -> MacWishList {
        let (account, cookie) = try authorization()
        let list = try await api.saveWishList(draft, id: id, cookie: cookie, account: account)
        if selected.isWishlist { await open(selected, account: account, cookie: cookie) }
        return list
    }

    func deleteWish(_ id: String) async throws {
        let (account, cookie) = try authorization()
        try await api.deleteWish(id, cookie: cookie, account: account)
        if selected.isWishlist { await open(selected, account: account, cookie: cookie) }
    }

    func deleteWishList(_ id: String) async throws {
        let (account, cookie) = try authorization()
        try await api.deleteWishList(id, cookie: cookie, account: account)
        if selected.isWishlist { await open(selected, account: account, cookie: cookie) }
    }

    func setWishFulfilled(_ wish: MacWish) {
        guard !changingWish, ["active", "fulfilled"].contains(wish.status) else { return }
        changingWish = true
        Task {
            defer { changingWish = false }
            do {
                let (account, cookie) = try authorization()
                try await api.setWishFulfilled(wish, cookie: cookie, account: account)
                if selected.isWishlist { await open(selected, account: account, cookie: cookie) }
            } catch {
                operationError = error.localizedDescription
            }
        }
    }

    private func open(_ page: NativePage, account: NativeAccount, cookie: HTTPCookie) async {
        guard selected == page else { return }
        let requestID = UUID()
        contentRequestID = requestID
        content = .loading
        guard !page.endpoint.hasPrefix("/api/planning/tasks") else { return }
        do {
            let data = try await api.data(page: page, cookie: cookie, account: account)
            try Task.checkCancellation()
            guard isCurrentContent(requestID, account: account) else { return }
            if page.isWishlist {
                content = .wishlist(try JSONDecoder().decode(MacWishlist.self, from: data))
            } else {
                content = .ready(try Self.parse(data, page: page))
            }
        } catch is CancellationError {
            return
        } catch {
            guard isCurrentContent(requestID, account: account) else { return }
            content = .failed(error.localizedDescription)
        }
    }

    private func isCurrentContent(_ requestID: UUID, account: NativeAccount) -> Bool {
        guard contentRequestID == requestID, case let .signedIn(currentAccount) = session else { return false }
        return currentAccount.id == account.id
    }

    private static func parse(_ data: Data, page: NativePage) throws -> [NativeEntry] {
        guard let object = try JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            throw NativeFailure.invalidResponse
        }
        if let content = object["content"] as? String, !content.isEmpty {
            return [.init(id: page.id, title: page.title, caption: nil, detail: content)]
        }
        let collections = [page.collection, "items", "tasks", "courses", "workouts", "people", "orders",
                           "transactions", "offers", "accounts", "wishes"].compactMap { $0 }
        let rows = collections.compactMap { object[$0] as? [[String: Any]] }.first ?? []
        return rows.enumerated().map { index, row in
            let id = string(row, ["id", "username", "code"]) ?? "\(page.id)/\(index)"
            let price = (row["price"] as? NSNumber).map {
                $0.decimalValue.formatted(.currency(code: string(row, ["currency"]) ?? "RUB")
                    .precision(.fractionLength(0...2)).locale(Locale(identifier: "ru_RU")))
            } ?? string(row, ["price"])
            return NativeEntry(id: id,
                title: string(row, ["title", "name", "itemTitle", "brand", "username"]) ?? "Запись \(index + 1)",
                caption: string(row, ["dueOn", "workoutOn", "provider", "status", "username", "createdAt"]),
                detail: string(row, ["description", "notes", "bio", "content", "fulfillmentTerms"]),
                cover: string(row, ["imageUrl", "previewImageUrl", "coverUrl", "avatarUrl"]), price: price)
        }
    }

    private static func string(_ row: [String: Any], _ keys: [String]) -> String? {
        keys.compactMap { row[$0] as? String }.first { !$0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
    }

    private static func randomKey(_ count: Int) throws -> String {
        var bytes = [UInt8](repeating: 0, count: count)
        guard SecRandomCopyBytes(kSecRandomDefault, count, &bytes) == errSecSuccess else {
            throw NativeFailure.response(0, "Не удалось подготовить безопасное подключение.")
        }
        return Data(bytes).base64URL
    }

    private func authorization() throws -> (NativeAccount, HTTPCookie) {
        guard case let .signedIn(account) = session, let cookie = api.cookie() else {
            throw NativeFailure.response(401, "Войдите в Rollapp ещё раз.")
        }
        return (account, cookie)
    }
}

private extension Data {
    var base64URL: String {
        base64EncodedString().replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
    }
}

private struct RollappNativeView: View {
    @Environment(\.scenePhase) private var scenePhase
    @StateObject private var store = NativeStore()
    @State private var wishForm: WishForm?
    @State private var listForm: ListForm?
    @State private var detail: NativeEntry?
    @State private var wishSpace = MacWishSpace.products
    @State private var selectedLists: [MacWishSpace: String] = [:]
    @State private var showingProfile = false
    @State private var copiedProfile = false

    private var wishListID: Binding<String?> {
        Binding(get: { selectedLists[wishSpace] }, set: { selectedLists[wishSpace] = $0 })
    }

    private var activeDrawer: Bool { wishForm != nil || listForm != nil || detail != nil }

    private struct WishForm: Identifiable {
        let id = UUID()
        let wish: MacWish?
        let space: MacWishSpace
        let listID: String?
        var availableLists: [MacWishList] = []
    }

    private struct ListForm: Identifiable {
        let id = UUID()
        let list: MacWishList?
        let space: MacWishSpace
        var canDelete = false
    }

    var body: some View {
        Group {
            switch store.session {
            case .checking:
                ProgressView("Открываем Rollapp…")
            case .signedOut:
                signIn
            case let .failed(message):
                failure(message)
            case let .signedIn(account):
                application(account)
                    .task(id: scenePhase == .active ? account.id : nil) {
                        guard scenePhase == .active else { return }
                        while !Task.isCancelled {
                            await store.reportPresence(accountID: account.id)
                            try? await Task.sleep(nanoseconds: 15_000_000_000)
                        }
                    }
            }
        }
        .frame(minWidth: 720, minHeight: 520)
        .background(MacRollappStyle.background.ignoresSafeArea())
        .foregroundStyle(MacRollappStyle.foreground)
        .font(MacRollappStyle.font(18))
        .preferredColorScheme(.dark)
        .task { await store.refresh() }
        .alert("Rollapp", isPresented: Binding(get: { store.operationError != nil }, set: { if !$0 { store.operationError = nil } })) {
            Button("Закрыть") { store.operationError = nil }
        } message: { Text(store.operationError ?? "") }
    }

    private var signIn: some View {
        VStack(spacing: 18) {
            Image(systemName: "gift.fill").font(.system(size: 48)).foregroundStyle(.orange)
            Text("Rollapp").font(.system(size: 34, weight: .bold))
            if let code = store.pairingCode {
                Text("На другом устройстве откройте в Rollapp «Профиль → Приложение iPhone» и введите код.")
                    .foregroundStyle(.secondary).multilineTextAlignment(.center).frame(maxWidth: 390)
                Text(code).font(.system(size: 28, weight: .semibold, design: .monospaced))
                    .textSelection(.enabled).accessibilityLabel("Код подключения: \(code)")
                ProgressView("Ждём подтверждения…")
                Button("Отмена", action: store.cancelSignIn).buttonStyle(MacRollappAction())
            } else if store.authorizing {
                ProgressView("Создаём одноразовый код…")
                Button("Отмена", action: store.cancelSignIn).buttonStyle(MacRollappAction())
            } else {
                Text("Подключите Mac к своему аккаунту Rollapp по одноразовому коду.")
                    .foregroundStyle(.secondary)
                Button("Подключить Mac", action: store.signIn)
                    .buttonStyle(MacRollappAction(primary: true))
            }
        }
        .padding(40)
    }

    private func application(_ account: NativeAccount) -> some View {
        GeometryReader { geometry in
            let width = geometry.size.width
            ZStack(alignment: .top) {
                if store.selected.endpoint.hasPrefix("/api/planning/tasks") {
                    MacPlanningView(store: store).padding(.top, 80)
                } else {
                    collectionContent(account, width: width).id(store.selected)
                }
                header(account, width: width)
                if store.selected.isWishlist {
                    VStack {
                        Spacer()
                        addMenu
                    }
                    .frame(maxWidth: .infinity, alignment: .trailing)
                    .padding(24)
                    .allowsHitTesting(!activeDrawer)
                }
            }
            .accessibilityHidden(activeDrawer)
            .disabled(activeDrawer)
            .overlay(alignment: .trailing) {
                if let form = wishForm {
                    drawer {
                        MacWishEditor(wish: form.wish, space: form.space, listID: form.listID,
                                      availableLists: form.availableLists, close: { wishForm = nil },
                                      delete: store.deleteWish) { draft in
                            try await store.saveWish(draft, id: form.wish?.id)
                        }
                        .id(form.id)
                    }
                } else if let form = listForm {
                    drawer {
                        MacWishListEditor(list: form.list, space: form.space, canDelete: form.canDelete,
                                          close: { listForm = nil }, delete: { id in
                            try await store.deleteWishList(id)
                            if selectedLists[form.space] == id { selectedLists[form.space] = nil }
                        }) { draft in
                            let saved = try await store.saveWishList(draft, id: form.list?.id)
                            if form.list == nil { selectedLists[form.space] = saved.id }
                        }
                        .id(form.id)
                    }
                } else if let detail {
                    drawer { entryDetail(detail) }
                }
            }
        }
    }

    private func header(_ account: NativeAccount, width: CGFloat) -> some View {
        ZStack {
            if isWishlistSection {
                Menu {
                    ForEach(MacWishSpace.allCases) { space in
                        Button(space.title) { wishSpace = space; store.select(NativePage.pages[0]) }
                    }
                } label: {
                    HStack(spacing: 8) {
                        Image(systemName: wishSpace.symbol).font(.system(size: 20))
                        Text(wishSpace.title).font(MacRollappStyle.font(18, weight: 500))
                        Image(systemName: "chevron.down").font(.system(size: 12, weight: .semibold))
                    }
                    .padding(.horizontal, 16).frame(height: MacRollappStyle.control)
                    .background(MacRollappStyle.card, in: Capsule())
                    .overlay(Capsule().strokeBorder(MacRollappStyle.border))
                }
                .menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize()
                .accessibilityLabel("Пространство: \(wishSpace.title)")
            }
            HStack(spacing: MacRollappStyle.gap) {
                Button { store.select(NativePage.pages[0]) } label: {
                    MacRollappMark().frame(width: 42, height: 42)
                }
                .buttonStyle(.plain).accessibilityLabel("Вишлист Rollapp")
                Menu {
                    ForEach(pages(for: account)) { page in
                        Button(page.title) { store.select(page) }
                    }
                } label: {
                    MacRollappControl(symbol: "square.grid.2x2")
                }
                .menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize()
                .accessibilityLabel("Открыть переключатель сфер")
                Spacer()
                if isWishlistSection {
                    Button {
                        let address = account.profileSlug ?? account.username
                        guard let url = URL(string: "https://xn--80avakiab.xn--p1ai")?
                            .appendingPathComponent(address).appendingPathComponent(wishSpace.publicPath) else { return }
                        NSPasteboard.general.clearContents()
                        NSPasteboard.general.setString(url.absoluteString, forType: .string)
                        copiedProfile = true
                    } label: {
                        MacRollappControl(symbol: copiedProfile ? "checkmark" : "square.and.arrow.up")
                    }
                    .buttonStyle(.plain).accessibilityLabel(copiedProfile ? "Ссылка скопирована" : "Скопировать ссылку")
                    .task(id: copiedProfile) {
                        guard copiedProfile else { return }
                        try? await Task.sleep(nanoseconds: 2_000_000_000)
                        if !Task.isCancelled { copiedProfile = false }
                    }
                }
            }
        }
        .frame(maxWidth: MacRollappStyle.page)
        .padding(.horizontal, MacRollappStyle.inset(width))
        .padding(.top, 16)
    }

    private var isWishlistSection: Bool { NativePage.pages.prefix(3).contains(store.selected) }

    private func pages(for account: NativeAccount) -> [NativePage] {
        NativePage.pages.filter { page in
            if page.endpoint.hasPrefix("/api/planning/") { return account.enabledPlanningSections?.isEmpty != true }
            for sphere in ["identity", "health", "education", "career"] where page.endpoint.hasPrefix("/api/\(sphere)/") {
                return account.enabledSpheres?.contains(sphere) ?? true
            }
            return true
        }
    }

    private func collectionContent(_ account: NativeAccount, width: CGFloat) -> some View {
        ScrollView {
            VStack(spacing: 24) {
                profileHero(account, width: width)
                if isWishlistSection { wishlistNavigation }
                else {
                    Text(store.selected.title).font(MacRollappStyle.font(36, weight: 600))
                        .accessibilityAddTraits(.isHeader)
                }
                switch store.content {
                case .loading:
                    ProgressView().frame(maxWidth: .infinity).padding(48)
                case let .failed(message):
                    failure(message)
                case let .ready(entries):
                    collectionEntries(entries, width: width).frame(maxWidth: MacRollappStyle.collection)
                        .padding(.horizontal, MacRollappStyle.inset(width))
                case let .wishlist(dashboard):
                    MacWishlistBoard(dashboard: dashboard, space: wishSpace, width: width, listID: wishListID,
                                    editList: { list in
                                        listForm = ListForm(list: list, space: wishSpace, canDelete: dashboard.lists.count > 1)
                                    }, editWish: { wish in
                                        wishForm = WishForm(wish: wish, space: wishSpace, listID: nil,
                                                            availableLists: dashboard.lists(in: wishSpace))
                                    }, toggleFulfilled: store.setWishFulfilled, busy: store.changingWish)
                }
            }
            .frame(maxWidth: .infinity)
            .padding(.top, 96).padding(.bottom, 96)
        }
    }

    private func profileHero(_ account: NativeAccount, width: CGFloat) -> some View {
        let size: CGFloat = width >= 1180 ? 160 : 128
        let initials = account.name.split(whereSeparator: \.isWhitespace).prefix(2).compactMap(\.first)
        return VStack(spacing: 12) {
            Button { showingProfile.toggle() } label: {
                MacRollappImage(address: account.avatarUrl) {
                    Text(String(initials)).font(MacRollappStyle.font(24, weight: 600))
                        .foregroundStyle(MacRollappStyle.muted)
                }
                .frame(width: size, height: size)
                .background(MacRollappStyle.secondary, in: Circle())
                .clipShape(Circle())
                .overlay(Circle().strokeBorder(MacRollappStyle.border, lineWidth: 2))
                .contentShape(Circle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Профиль \(account.name)")
            .popover(isPresented: $showingProfile, arrowEdge: .bottom) {
                VStack(alignment: .leading, spacing: 12) {
                    Text(account.name).font(MacRollappStyle.font(18, weight: 600))
                    Text("@\(account.username)").foregroundStyle(MacRollappStyle.muted)
                    Button("Выйти") { showingProfile = false; store.signOut() }.buttonStyle(MacRollappAction())
                }
                .padding(20)
            }
            Text(account.name)
                .font(MacRollappStyle.font(width >= 1100 ? 56 : 44, weight: 760))
                .tracking(-1.6).multilineTextAlignment(.center)
                .accessibilityAddTraits(.isHeader)
            if let number = account.memberNumber, !number.isEmpty {
                Text("ID " + number).foregroundStyle(MacRollappStyle.muted)
            }
        }
    }

    private var wishlistNavigation: some View {
        HStack(spacing: MacRollappStyle.gap) {
            ForEach(NativePage.pages.prefix(3)) { page in
                Button { store.select(page) } label: {
                    MacRollappControl(symbol: page.symbol, selected: page == store.selected)
                }
                .buttonStyle(.plain)
                .accessibilityLabel(page.title)
                .accessibilityAddTraits(page == store.selected ? .isSelected : [])
                .help(page.title)
            }
        }
    }

    private var addMenu: some View {
        Menu {
            if case let .wishlist(board) = store.content {
                Button("Добавить желание") {
                    wishForm = WishForm(wish: nil, space: wishSpace,
                                        listID: board.selectedList(in: wishSpace, requested: wishListID.wrappedValue))
                }
                Button("Новый список") { listForm = ListForm(list: nil, space: wishSpace) }
            }
        } label: {
            MacRollappControl(symbol: "plus", selected: true)
        }
        .menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize()
        .accessibilityLabel("Добавить")
    }

    private func drawer<Content: View>(@ViewBuilder content: () -> Content) -> some View {
        ZStack(alignment: .trailing) {
            Color.black.opacity(0.4).ignoresSafeArea().accessibilityHidden(true)
            content()
                .frame(width: MacRollappStyle.drawer)
                .frame(maxHeight: .infinity)
                .background(MacRollappStyle.card.ignoresSafeArea())
                .overlay(alignment: .leading) { Rectangle().fill(MacRollappStyle.border).frame(width: 1) }
        }
    }

    @ViewBuilder
    private func collectionEntries(_ entries: [NativeEntry], width: CGFloat) -> some View {
        if entries.isEmpty {
            NativePlaceholder(title: "Здесь пока ничего нет", symbol: store.selected.symbol)
                .frame(maxWidth: .infinity).padding(48)
        } else if store.selected == NativePage.pages[1] {
            let contentWidth = min(MacRollappStyle.collection, width - 2 * MacRollappStyle.inset(width))
            LazyVGrid(columns: MacRollappStyle.columns(contentWidth), alignment: .leading, spacing: 48) {
                ForEach(entries) { entry in
                    Button { detail = entry } label: {
                        MacSnippetContent(title: entry.title, subtitle: entry.price, ratio: 236.0 / 286) {
                            MacRollappImage(address: entry.cover, alignment: .top) {
                                Image(systemName: "bag").font(.system(size: 28))
                                    .foregroundStyle(MacRollappStyle.muted)
                            }
                        }
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Открыть «\(entry.title)»")
                    .help(entry.title)
                }
            }
        } else {
            ForEach(entries) { entry in
                VStack(alignment: .leading, spacing: 5) {
                    Text(entry.title).font(MacRollappStyle.font(24, weight: 600))
                    if let caption = entry.caption, !caption.isEmpty { Text(caption).foregroundStyle(MacRollappStyle.muted) }
                    if let detail = entry.detail, !detail.isEmpty { Text(detail).textSelection(.enabled) }
                }
                .frame(maxWidth: .infinity, alignment: .leading).padding(.vertical, 16)
            }
        }
    }

    private func entryDetail(_ entry: NativeEntry) -> some View {
        VStack(spacing: 0) {
            HStack {
                Spacer()
                Button { detail = nil } label: { MacRollappControl(symbol: "xmark") }
                    .buttonStyle(.plain).keyboardShortcut(.cancelAction).accessibilityLabel("Закрыть")
            }
            .padding(16)
            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    if let cover = entry.cover {
                        MacRollappStyle.background.aspectRatio(4.0 / 3, contentMode: .fit)
                            .overlay { MacRollappImage(address: cover) { Image(systemName: "bag") } }
                            .clipShape(RoundedRectangle(cornerRadius: 16))
                    }
                    Text(entry.title).font(MacRollappStyle.font(24, weight: 600))
                        .accessibilityAddTraits(.isHeader)
                    if let price = entry.price { Text(price).font(MacRollappStyle.font(30, weight: 600)) }
                    if let caption = entry.caption { Text(caption).foregroundStyle(MacRollappStyle.muted) }
                    if let description = entry.detail { Text(description).lineSpacing(6).textSelection(.enabled) }
                }
                .frame(maxWidth: .infinity, alignment: .leading).padding(24)
            }
        }
    }

    private func failure(_ message: String) -> some View {
        NativePlaceholder(title: "Не удалось открыть данные", symbol: "wifi.exclamationmark", detail: message) {
            Button("Повторить") { Task { await store.refresh() } }
                .buttonStyle(MacRollappAction())
        }
    }
}

private struct NativePlaceholder<Actions: View>: View {
    let title: String
    let symbol: String
    var detail: String? = nil
    @ViewBuilder let actions: () -> Actions

    init(title: String, symbol: String, detail: String? = nil, @ViewBuilder actions: @escaping () -> Actions) {
        self.title = title
        self.symbol = symbol
        self.detail = detail
        self.actions = actions
    }

    var body: some View {
        VStack(spacing: 12) {
            Image(systemName: symbol).font(.system(size: 32)).foregroundStyle(.secondary)
            Text(title).font(.title2.weight(.semibold))
            if let detail { Text(detail).foregroundStyle(.secondary).multilineTextAlignment(.center) }
            actions()
        }
        .padding(24)
    }
}

private extension NativePlaceholder where Actions == EmptyView {
    init(title: String, symbol: String, detail: String? = nil) {
        self.init(title: title, symbol: symbol, detail: detail) { EmptyView() }
    }
}

@main
@MainActor
final class RollappApplication: NSObject, NSApplicationDelegate {
    private var window: NSWindow?

    static func main() {
        let application = NSApplication.shared
        let delegate = RollappApplication()
        application.setActivationPolicy(.regular)
        application.delegate = delegate
        application.activate(ignoringOtherApps: true)
        withExtendedLifetime(delegate) { application.run() }
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1080, height: 720),
                              styleMask: [.titled, .closable, .miniaturizable, .resizable],
                              backing: .buffered, defer: false)
        window.title = "Rollapp"
        window.titleVisibility = .hidden
        window.titlebarAppearsTransparent = true
        window.backgroundColor = NSColor(white: 10.0 / 255, alpha: 1)
        window.contentMinSize = NSSize(width: 720, height: 520)
        window.center()
        window.setFrameAutosaveName("Rollapp Native Window")
        window.contentViewController = NSHostingController(rootView: RollappNativeView())
        window.makeKeyAndOrderFront(nil)
        self.window = window
        installMenu()
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }

    private func installMenu() {
        let main = NSMenu()
        let appItem = NSMenuItem()
        let app = NSMenu(title: "Rollapp")
        app.addItem(withTitle: "О приложении Rollapp", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
        app.addItem(.separator())
        app.addItem(withTitle: "Завершить Rollapp", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        appItem.submenu = app
        main.addItem(appItem)
        let editItem = NSMenuItem()
        let edit = NSMenu(title: "Правка")
        edit.addItem(withTitle: "Копировать", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        edit.addItem(withTitle: "Вставить", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        edit.addItem(withTitle: "Выбрать всё", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
        editItem.submenu = edit
        main.addItem(editItem)
        NSApp.mainMenu = main
    }
}
