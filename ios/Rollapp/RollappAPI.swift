import Foundation
import Security
import SwiftUI

private struct AccountResponse: Decodable {
    let user: RollappAccount?
}

private struct WishResponse: Decodable { let wish: RollappWish }
private struct ListResponse: Decodable { let list: WishListInfo }
private struct WishStatus: Decodable { let status: String }
private struct Fulfillment: Encodable { let fulfilled: Bool }
private struct Success: Decodable { let ok: Bool }
private struct EmptyBody: Encodable {}
private struct PeopleResponse: Decodable { let people: [RollappPerson] }
private struct FollowState: Codable { let following: Bool }
private struct PlanningTaskResponse: Decodable { let task: PlanningTask }
private struct PlanningCompletion: Encodable {
    let completed: Bool
    let occurrenceDate: String?
}
struct NativeDevicePairing: Decodable, Equatable {
    let attempt: String
    let code: String
    let expiresAt: String
}
struct NativeImageUpload: Decodable {
    let id: String
    let imageUrl: String
}
struct NativeDownloadedFile {
    let data: Data
    let mimeType: String
    let filename: String
}
private struct NativeDeviceExchange: Decodable { let approved: Bool }

private struct APIErrorResponse: Decodable { let error: String? }

enum RollappAPIError: LocalizedError {
    case signedOut
    case response(Int, String?)
    case invalidResponse
    case unavailable
    case secureConnection

    var errorDescription: String? {
        switch self {
        case .signedOut: "Войдите в Rollapp ещё раз."
        case let .response(_, message): message ?? "Сервер временно недоступен. Попробуйте ещё раз."
        case .invalidResponse: "Сервер вернул неожиданный ответ. Попробуйте ещё раз."
        case .unavailable: "Проверьте подключение к интернету и попробуйте ещё раз."
        case .secureConnection: "Не удалось установить защищённое соединение с сервером Rollapp."
        }
    }

    static func connectionError(_ error: Error) -> Self {
        guard let urlError = error as? URLError else { return .unavailable }
        switch urlError.code {
        case .secureConnectionFailed, .serverCertificateHasBadDate, .serverCertificateUntrusted,
             .serverCertificateHasUnknownRoot, .serverCertificateNotYetValid:
            return .secureConnection
        default:
            return .unavailable
        }
    }
}

private final class DirectResponse: NSObject, URLSessionTaskDelegate, Sendable {
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping @Sendable (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}

@MainActor
final class RollappAPI {
    private static let sessionVault = NativeSessionVault()
    private let session: URLSession

    init() {
        let config = URLSessionConfiguration.ephemeral
        config.httpShouldSetCookies = false
        config.httpCookieStorage = nil
        config.urlCache = nil
        config.timeoutIntervalForRequest = 15
        config.timeoutIntervalForResource = 25
        session = URLSession(configuration: config, delegate: DirectResponse(), delegateQueue: nil)
    }

    func sessionCookie() async -> HTTPCookie? {
        Self.sessionVault.cookie()
    }

    func nativeDeviceAuthEnabled() async throws -> Bool {
        var request = URLRequest(url: RollappURL.page("api/auth/native-device/config"))
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        let (data, response) = try await direct(request)
        if response.statusCode == 404 { return false }
        guard response.statusCode == 200,
              let payload = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let enabled = payload["enabled"] as? Bool else { throw RollappAPIError.invalidResponse }
        return enabled
    }

    func startNativeDeviceAuth(challenge: String) async throws -> NativeDevicePairing {
        var request = URLRequest(url: RollappURL.page("api/auth/native-device/start"))
        request.httpMethod = "POST"
        request.httpBody = try JSONSerialization.data(withJSONObject: [
            "challenge": challenge, "platform": "ios"
        ])
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue(RollappURL.origin.absoluteString, forHTTPHeaderField: "Origin")
        let (data, response) = try await direct(request)
        guard response.statusCode == 201 else {
            let error = try? JSONDecoder().decode(APIErrorResponse.self, from: data)
            throw RollappAPIError.response(response.statusCode, error?.error)
        }
        guard let pairing = try? JSONDecoder().decode(NativeDevicePairing.self, from: data),
              pairing.attempt.range(of: #"^[A-Za-z0-9_-]{43}$"#, options: .regularExpression) != nil,
              pairing.code.range(of: #"^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{4}(?:-[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{4}){2}$"#,
                                 options: .regularExpression) != nil else {
            throw RollappAPIError.invalidResponse
        }
        return pairing
    }

    func exchangeNativeDeviceAuth(attempt: String, verifier: String) async throws -> Bool {
        var request = URLRequest(url: RollappURL.page("api/auth/native-device/exchange"))
        request.httpMethod = "POST"
        request.httpBody = try JSONSerialization.data(withJSONObject: [
            "attempt": attempt, "verifier": verifier, "platform": "ios"
        ])
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue(RollappURL.origin.absoluteString, forHTTPHeaderField: "Origin")
        let (data, response) = try await direct(request)
        if response.statusCode == 202 {
            guard (try? JSONDecoder().decode(NativeDeviceExchange.self, from: data).approved) == false else {
                throw RollappAPIError.invalidResponse
            }
            return false
        }
        guard response.statusCode == 200,
              (try? JSONDecoder().decode(NativeDeviceExchange.self, from: data).approved) == true else {
            let error = try? JSONDecoder().decode(APIErrorResponse.self, from: data)
            throw RollappAPIError.response(response.statusCode, error?.error)
        }
        guard let header = response.value(forHTTPHeaderField: "Set-Cookie"),
              Self.sessionVault.store(setCookie: header) != nil else {
            throw RollappAPIError.invalidResponse
        }
        return true
    }

    func account(cookie: HTTPCookie) async throws -> RollappAccount? {
        let result: AccountResponse = try await request("me", cookie: cookie)
        return result.user
    }

    func wishlist(cookie: HTTPCookie, accountID: String) async throws -> WishBoard {
        try await request("dashboard", cookie: cookie, accountID: accountID)
    }

    func people(scope: FriendScope, search: String, cookie: HTTPCookie, accountID: String) async throws -> [RollappPerson] {
        let result: PeopleResponse = try await request("people", query: [
            URLQueryItem(name: "scope", value: scope.rawValue),
            URLQueryItem(name: "search", value: search)
        ], cookie: cookie, accountID: accountID)
        return result.people
    }

    func publicProfile(address: String, cookie: HTTPCookie, accountID: String) async throws -> RollappPublicProfile {
        try await request("profile", segment: address, cookie: cookie, accountID: accountID)
    }

    func nativeData(path: String, cookie: HTTPCookie, accountID: String) async throws -> Data {
        try await nativeJSON(path: path, method: "GET", body: nil, cookie: cookie, accountID: accountID)
    }

    func nativeJSON(path: String, method: String, body: Data?, cookie: HTTPCookie,
                    accountID: String) async throws -> Data {
        guard path.hasPrefix("/api/"), !path.contains("#"),
              let url = URL(string: path, relativeTo: RollappURL.origin)?.absoluteURL,
              RollappURL.isFirstParty(url) else { throw RollappAPIError.invalidResponse }
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData)
        request.httpMethod = method
        request.httpBody = body
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        if body != nil { request.setValue("application/json", forHTTPHeaderField: "Content-Type") }
        if method != "GET" { request.setValue(RollappURL.origin.absoluteString, forHTTPHeaderField: "Origin") }
        request.setValue(accountID, forHTTPHeaderField: "X-Rollapp-Account")
        for (key, value) in HTTPCookie.requestHeaderFields(with: [cookie]) {
            request.setValue(value, forHTTPHeaderField: key)
        }
        let (data, response) = try await direct(request)
        if response.statusCode == 401 { throw RollappAPIError.signedOut }
        guard (200..<300).contains(response.statusCode) else {
            let error = try? JSONDecoder().decode(APIErrorResponse.self, from: data)
            throw RollappAPIError.response(response.statusCode, error?.error)
        }
        if response.statusCode == 204, method != "GET", data.isEmpty { return data }
        guard response.value(forHTTPHeaderField: "Content-Type")?.lowercased().contains("application/json") == true,
              data.count <= 8 * 1024 * 1024 else { throw RollappAPIError.invalidResponse }
        return data
    }

    func contactAvatar(url: URL, cookie: HTTPCookie, accountID: String) async throws -> Data {
        guard RollappURL.isFirstParty(url),
              url.path.range(of: #"^/api/contacts/[A-Za-z0-9_-]{1,200}/avatar$"#, options: .regularExpression) != nil,
              url.query == nil, url.fragment == nil else { throw RollappAPIError.invalidResponse }
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData)
        request.setValue("image/*", forHTTPHeaderField: "Accept")
        request.setValue(accountID, forHTTPHeaderField: "X-Rollapp-Account")
        for (key, value) in HTTPCookie.requestHeaderFields(with: [cookie]) {
            request.setValue(value, forHTTPHeaderField: key)
        }
        let (data, response) = try await direct(request)
        guard response.statusCode == 200, response.mimeType?.hasPrefix("image/") == true,
              !data.isEmpty, data.count <= 12 * 1024 * 1024 else { throw RollappAPIError.invalidResponse }
        return data
    }

    func uploadImage(_ data: Data, mimeType: String, cookie: HTTPCookie,
                     accountID: String) async throws -> NativeImageUpload {
        guard ["image/jpeg", "image/png", "image/webp"].contains(mimeType),
              !data.isEmpty, data.count <= 8 * 1024 * 1024 else {
            throw RollappAPIError.response(400, "Изображение должно быть JPG, PNG или WEBP не больше 8 МБ.")
        }
        var request = URLRequest(url: RollappURL.page("api/uploads/images"), cachePolicy: .reloadIgnoringLocalCacheData)
        request.httpMethod = "POST"
        request.httpBody = data
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        request.setValue(mimeType, forHTTPHeaderField: "Content-Type")
        request.setValue(RollappURL.origin.absoluteString, forHTTPHeaderField: "Origin")
        request.setValue(accountID, forHTTPHeaderField: "X-Rollapp-Account")
        for (key, value) in HTTPCookie.requestHeaderFields(with: [cookie]) {
            request.setValue(value, forHTTPHeaderField: key)
        }
        let (responseData, response) = try await direct(request)
        if response.statusCode == 401 { throw RollappAPIError.signedOut }
        guard response.statusCode == 201 else {
            let failure = try? JSONDecoder().decode(APIErrorResponse.self, from: responseData)
            throw RollappAPIError.response(response.statusCode, failure?.error)
        }
        guard let result = try? JSONDecoder().decode(NativeImageUpload.self, from: responseData),
              result.id.range(of: #"^[0-9a-fA-F-]{36}$"#, options: .regularExpression) != nil,
              result.imageUrl == "/api/media/\(result.id)" else { throw RollappAPIError.invalidResponse }
        return result
    }

    func uploadFile(path: String, data: Data, mimeType: String, filename: String,
                    cookie: HTTPCookie, accountID: String) async throws -> Data {
        guard path.hasPrefix("/api/"), !path.contains("#"),
              mimeType == "application/pdf", data.starts(with: Data("%PDF-".utf8)),
              !data.isEmpty, data.count <= 12 * 1024 * 1024,
              let url = URL(string: path, relativeTo: RollappURL.origin)?.absoluteURL,
              RollappURL.isFirstParty(url) else {
            throw RollappAPIError.response(400, "PDF должен быть корректным файлом не больше 12 МБ.")
        }
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData)
        request.httpMethod = "POST"
        request.httpBody = data
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        request.setValue(mimeType, forHTTPHeaderField: "Content-Type")
        request.setValue(Self.encodedFilename(filename), forHTTPHeaderField: "X-File-Name")
        request.setValue(RollappURL.origin.absoluteString, forHTTPHeaderField: "Origin")
        request.setValue(accountID, forHTTPHeaderField: "X-Rollapp-Account")
        for (key, value) in HTTPCookie.requestHeaderFields(with: [cookie]) {
            request.setValue(value, forHTTPHeaderField: key)
        }
        let (responseData, response) = try await direct(request)
        if response.statusCode == 401 { throw RollappAPIError.signedOut }
        guard (200..<300).contains(response.statusCode) else {
            let failure = try? JSONDecoder().decode(APIErrorResponse.self, from: responseData)
            throw RollappAPIError.response(response.statusCode, failure?.error)
        }
        guard response.value(forHTTPHeaderField: "Content-Type")?.lowercased().contains("application/json") == true,
              responseData.count <= 8 * 1024 * 1024 else { throw RollappAPIError.invalidResponse }
        return responseData
    }

    func downloadFile(path: String, cookie: HTTPCookie, accountID: String) async throws -> NativeDownloadedFile {
        guard path.hasPrefix("/api/"), !path.contains("#"),
              let url = URL(string: path, relativeTo: RollappURL.origin)?.absoluteURL,
              RollappURL.isFirstParty(url) else { throw RollappAPIError.invalidResponse }
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData)
        request.setValue("application/pdf", forHTTPHeaderField: "Accept")
        request.setValue(accountID, forHTTPHeaderField: "X-Rollapp-Account")
        for (key, value) in HTTPCookie.requestHeaderFields(with: [cookie]) {
            request.setValue(value, forHTTPHeaderField: key)
        }
        let (data, response) = try await direct(request)
        if response.statusCode == 401 { throw RollappAPIError.signedOut }
        guard (200..<300).contains(response.statusCode) else {
            let failure = try? JSONDecoder().decode(APIErrorResponse.self, from: data)
            throw RollappAPIError.response(response.statusCode, failure?.error)
        }
        let mime = response.value(forHTTPHeaderField: "Content-Type")?.split(separator: ";").first
            .map(String.init)?.lowercased() ?? ""
        guard mime == "application/pdf", data.starts(with: Data("%PDF-".utf8)),
              !data.isEmpty, data.count <= 20 * 1024 * 1024 else { throw RollappAPIError.invalidResponse }
        return .init(data: data, mimeType: mime,
                     filename: Self.responseFilename(response) ?? "Документ.pdf")
    }

    func planningBoard(space: String, calendar: Bool, cookie: HTTPCookie,
                       accountID: String) async throws -> PlanningBoard {
        var query = [URLQueryItem(name: "space", value: space)]
        if calendar { query.append(URLQueryItem(name: "view", value: "calendar")) }
        return try await request("planning/tasks", query: query, cookie: cookie, accountID: accountID)
    }

    func savePlanningTask(_ draft: PlanningTaskDraft, id: String?, space: String,
                          cookie: HTTPCookie, accountID: String) async throws -> PlanningTask {
        let result: PlanningTaskResponse = try await request(id.map { "planning/tasks/" + $0 } ?? "planning/tasks",
            query: [URLQueryItem(name: "space", value: space)], method: id == nil ? "POST" : "PATCH",
            body: JSONEncoder().encode(draft), cookie: cookie, accountID: accountID)
        return result.task
    }

    func setPlanningTaskCompleted(_ id: String, completed: Bool, occurrence: String?, space: String,
                                  cookie: HTTPCookie, accountID: String) async throws -> PlanningTask {
        let result: PlanningTaskResponse = try await request("planning/tasks/" + id,
            query: [URLQueryItem(name: "space", value: space)], method: "PATCH",
            body: JSONEncoder().encode(PlanningCompletion(completed: completed, occurrenceDate: occurrence)),
            cookie: cookie, accountID: accountID)
        return result.task
    }

    func deletePlanningTask(_ id: String, space: String, cookie: HTTPCookie,
                            accountID: String) async throws {
        let _: Success = try await request("planning/tasks/" + id,
            query: [URLQueryItem(name: "space", value: space)], method: "DELETE",
            cookie: cookie, accountID: accountID)
    }

    func setFollowing(_ following: Bool, address: String, cookie: HTTPCookie, accountID: String) async throws {
        let _: FollowState = try await request("profile", segment: address, suffix: "follow", method: "POST",
            body: JSONEncoder().encode(FollowState(following: following)), cookie: cookie, accountID: accountID)
    }

    func saveWish(_ draft: WishDraft, id: String?, cookie: HTTPCookie, accountID: String) async throws -> RollappWish {
        let result: WishResponse = try await request(id.map { "wishes/" + $0 } ?? "wishes",
            method: id == nil ? "POST" : "PATCH", body: JSONEncoder().encode(draft),
            cookie: cookie, accountID: accountID)
        return result.wish
    }

    func saveList(_ draft: WishListDraft, id: String?, cookie: HTTPCookie, accountID: String) async throws -> WishListInfo {
        let result: ListResponse = try await request(id.map { "lists/" + $0 } ?? "lists",
            method: id == nil ? "POST" : "PATCH", body: JSONEncoder().encode(draft),
            cookie: cookie, accountID: accountID)
        return result.list
    }

    func fulfill(_ wish: RollappWish, cookie: HTTPCookie, accountID: String) async throws -> String {
        let result: WishStatus = try await request("wishes/\(wish.id)/fulfilled", method: "POST",
            body: JSONEncoder().encode(Fulfillment(fulfilled: !wish.isFulfilled)), cookie: cookie, accountID: accountID)
        return result.status
    }

    func deleteWish(_ id: String, cookie: HTTPCookie, accountID: String) async throws {
        let _: Success = try await request("wishes/" + id, method: "DELETE", cookie: cookie, accountID: accountID)
    }

    func signOut(cookie: HTTPCookie, accountID: String) async throws {
        let _: Success = try await request("auth/logout", method: "POST", body: JSONEncoder().encode(EmptyBody()),
                                            cookie: cookie, accountID: accountID)
        if await sessionCookie()?.value == cookie.value {
            Self.sessionVault.clear()
        }
    }

    private func direct(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
        do {
            let (data, response) = try await session.data(for: request)
            guard let http = response as? HTTPURLResponse else { throw RollappAPIError.invalidResponse }
            return (data, http)
        } catch let error as RollappAPIError {
            throw error
        } catch let error as URLError where error.code == .cancelled {
            throw CancellationError()
        } catch {
            throw RollappAPIError.connectionError(error)
        }
    }

    private static func encodedFilename(_ filename: String) -> String {
        let clean = filename.replacingOccurrences(of: "/", with: "-")
            .replacingOccurrences(of: "\\", with: "-")
            .trimmingCharacters(in: .whitespacesAndNewlines)
        return (clean.isEmpty ? "Документ.pdf" : clean).addingPercentEncoding(withAllowedCharacters: .urlPathAllowed)
            ?? "Document.pdf"
    }

    private static func responseFilename(_ response: HTTPURLResponse) -> String? {
        guard let disposition = response.value(forHTTPHeaderField: "Content-Disposition") else { return nil }
        if let range = disposition.range(of: "filename*=UTF-8''", options: .caseInsensitive) {
            let value = String(disposition[range.upperBound...]).split(separator: ";", maxSplits: 1).first.map(String.init)
            return value?.removingPercentEncoding?.trimmingCharacters(in: CharacterSet(charactersIn: "\""))
        }
        guard let range = disposition.range(of: "filename=", options: .caseInsensitive) else { return nil }
        return String(disposition[range.upperBound...]).split(separator: ";", maxSplits: 1).first
            .map(String.init)?.trimmingCharacters(in: CharacterSet(charactersIn: "\" "))
    }

    private func request<T: Decodable>(_ path: String, segment: String? = nil, suffix: String? = nil,
                                       query: [URLQueryItem] = [], method: String = "GET", body: Data? = nil,
                                       cookie: HTTPCookie, accountID: String? = nil) async throws -> T {
        var url = RollappURL.page("api/" + path)
        if let segment { url = url.appending(component: segment) }
        if let suffix { url = url.appending(component: suffix) }
        if !query.isEmpty {
            guard let queriedURL = RollappURL.addingQuery(query, to: url) else { throw RollappAPIError.invalidResponse }
            url = queriedURL
        }
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData)
        request.httpMethod = method
        request.httpBody = body
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        if body != nil { request.setValue("application/json", forHTTPHeaderField: "Content-Type") }
        if method != "GET" { request.setValue(RollappURL.origin.absoluteString, forHTTPHeaderField: "Origin") }
        if let accountID { request.setValue(accountID, forHTTPHeaderField: "X-Rollapp-Account") }
        for (key, value) in HTTPCookie.requestHeaderFields(with: [cookie]) {
            request.setValue(value, forHTTPHeaderField: key)
        }

        let result: (Data, URLResponse)
        do {
            result = try await session.data(for: request)
        } catch let error as URLError where error.code == .cancelled {
            throw CancellationError()
        } catch {
            throw RollappAPIError.connectionError(error)
        }
        guard let response = result.1 as? HTTPURLResponse else { throw RollappAPIError.invalidResponse }
        if response.statusCode == 401 { throw RollappAPIError.signedOut }
        let decoder = JSONDecoder()
        guard (200..<300).contains(response.statusCode) else {
            let error = try? decoder.decode(APIErrorResponse.self, from: result.0)
            throw RollappAPIError.response(response.statusCode, error?.error)
        }
        guard let data = try? decoder.decode(T.self, from: result.0) else {
            throw RollappAPIError.invalidResponse
        }
        return data
    }
}

private final class NativeSessionVault {
    private let service = "rf.rollapp.ios.native-session"
    private let account = "session"

    func cookie() -> HTTPCookie? {
        var query = baseQuery
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        var result: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess,
              let data = result as? Data, let value = String(data: data, encoding: .utf8) else { return nil }
        return makeCookie(value: value)
    }

    @discardableResult
    func store(setCookie: String) -> HTTPCookie? {
        let pair = setCookie.split(separator: ";", maxSplits: 1).first.map(String.init) ?? ""
        let pieces = pair.split(separator: "=", maxSplits: 1).map(String.init)
        guard pieces.count == 2, ["__Secure-rollapp-session", "rw_session"].contains(pieces[0]),
              let cookie = makeCookie(value: pieces[1]) else { return nil }
        let data = Data(cookie.value.utf8)
        SecItemDelete(baseQuery as CFDictionary)
        var insert = baseQuery
        insert[kSecValueData as String] = data
        insert[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        guard SecItemAdd(insert as CFDictionary, nil) == errSecSuccess else { return nil }
        return cookie
    }

    func clear() { SecItemDelete(baseQuery as CFDictionary) }

    private var baseQuery: [String: Any] {
        [kSecClass as String: kSecClassGenericPassword,
         kSecAttrService as String: service,
         kSecAttrAccount as String: account]
    }

    private func makeCookie(value: String) -> HTTPCookie? {
        guard value.range(of: #"^[A-Za-z0-9_-]{43}$"#, options: .regularExpression) != nil else { return nil }
        return HTTPCookie(properties: [
            .name: "__Secure-rollapp-session", .value: value, .domain: RollappURL.host,
            .path: "/", .secure: true
        ])
    }
}

@MainActor
final class RollappStore: ObservableObject {
    enum Session {
        case checking, signedOut, signedIn(RollappAccount), failed(String)
    }

    @Published private(set) var session = Session.checking
    @Published private(set) var isRefreshing = false

    @Published private(set) var board: WishBoard?
    @Published private(set) var boardError: String?
    @Published private(set) var isSaving = false

    private let api = RollappAPI()
    private var observedCookie: HTTPCookie?
    private var needsRefresh = false

    func refresh() async {
        guard !isRefreshing, !isSaving else {
            needsRefresh = true
            return
        }
        isRefreshing = true
        defer { isRefreshing = false }

        repeat {
            needsRefresh = false
            await checkSession()
        } while needsRefresh && !Task.isCancelled
    }

    private func checkSession() async {
        do {
            let cookie = await api.sessionCookie()
            try Task.checkCancellation()
            guard let cookie, let account = try await api.account(cookie: cookie) else {
                clear()
                return
            }
            try Task.checkCancellation()
            guard await api.sessionCookie()?.value == cookie.value else {
                needsRefresh = true
                return
            }
            observedCookie = cookie
            if case let .signedIn(previous) = session, previous.id != account.id {
                board = nil
                boardError = nil
            }
            session = .signedIn(account)
            let loaded = try await api.wishlist(cookie: cookie, accountID: account.id)
            try Task.checkCancellation()
            guard await api.sessionCookie()?.value == cookie.value else {
                needsRefresh = true
                return
            }
            board = loaded
            boardError = nil
        } catch is CancellationError {
            return
        } catch RollappAPIError.signedOut {
            clear()
        } catch {
            if case .signedIn = session {
                boardError = error.localizedDescription
            } else {
                session = .failed(error.localizedDescription)
            }
        }
    }

    func people(scope: FriendScope, search: String) async throws -> [RollappPerson] {
        try await read { cookie, account in
            try await api.people(scope: scope, search: search, cookie: cookie, accountID: account.id)
        }
    }

    func publicProfile(address: String) async throws -> RollappPublicProfile {
        try await read { cookie, account in
            try await api.publicProfile(address: address, cookie: cookie, accountID: account.id)
        }
    }

    func nativeData(path: String) async throws -> Data {
        try await read { cookie, account in
            try await api.nativeData(path: path, cookie: cookie, accountID: account.id)
        }
    }

    func contactAvatar(url: URL) async throws -> Data {
        try await read { cookie, account in
            try await api.contactAvatar(url: url, cookie: cookie, accountID: account.id)
        }
    }

    func nativeJSON(path: String, method: String, object: Any?) async throws -> Data {
        let body = try object.map { try JSONSerialization.data(withJSONObject: $0) }
        return try await mutate { cookie, account in
            try await api.nativeJSON(path: path, method: method, body: body,
                                     cookie: cookie, accountID: account.id)
        }
    }

    func uploadImage(_ data: Data, mimeType: String = "image/jpeg") async throws -> NativeImageUpload {
        try await mutate { cookie, account in
            try await api.uploadImage(data, mimeType: mimeType, cookie: cookie, accountID: account.id)
        }
    }

    func uploadPDF(path: String, data: Data, filename: String) async throws -> Data {
        try await mutate { cookie, account in
            try await api.uploadFile(path: path, data: data, mimeType: "application/pdf", filename: filename,
                                     cookie: cookie, accountID: account.id)
        }
    }

    func downloadPDF(path: String) async throws -> NativeDownloadedFile {
        try await read { cookie, account in
            try await api.downloadFile(path: path, cookie: cookie, accountID: account.id)
        }
    }

    func planningBoard(space: String, calendar: Bool) async throws -> PlanningBoard {
        try await read { cookie, account in
            try await api.planningBoard(space: space, calendar: calendar,
                                        cookie: cookie, accountID: account.id)
        }
    }

    func savePlanningTask(_ draft: PlanningTaskDraft, id: String?, space: String) async throws -> PlanningTask {
        try await mutate { cookie, account in
            try await api.savePlanningTask(draft, id: id, space: space,
                                           cookie: cookie, accountID: account.id)
        }
    }

    func setPlanningTaskCompleted(_ id: String, completed: Bool, occurrence: String?, space: String) async throws -> PlanningTask {
        try await mutate { cookie, account in
            try await api.setPlanningTaskCompleted(id, completed: completed, occurrence: occurrence, space: space,
                                                   cookie: cookie, accountID: account.id)
        }
    }

    func deletePlanningTask(_ id: String, space: String) async throws {
        try await mutate { cookie, account in
            try await api.deletePlanningTask(id, space: space, cookie: cookie, accountID: account.id)
        }
    }

    func setFollowing(_ following: Bool, address: String) async throws {
        try await mutate { cookie, account in
            try await api.setFollowing(following, address: address, cookie: cookie, accountID: account.id)
        }
    }

    private func read<T>(_ action: (HTTPCookie, RollappAccount) async throws -> T) async throws -> T {
        guard case let .signedIn(account) = session, let cookie = observedCookie else {
            throw RollappAPIError.signedOut
        }
        guard await api.sessionCookie()?.value == cookie.value else {
            await refresh()
            throw RollappAPIError.signedOut
        }
        let value = try await action(cookie, account)
        try Task.checkCancellation()
        guard await api.sessionCookie()?.value == cookie.value else {
            await refresh()
            throw RollappAPIError.signedOut
        }
        return value
    }

    func saveWish(_ draft: WishDraft, id: String?) async throws {
        try await mutate { cookie, account in
            let wish = try await api.saveWish(draft, id: id, cookie: cookie, accountID: account.id)
            if let index = board?.wishes.firstIndex(where: { $0.id == wish.id }) {
                board?.wishes[index] = wish
            } else {
                board?.wishes.insert(wish, at: 0)
            }
        }
    }

    func changeCatalogWish(_ itemID: String, removing wishID: String?) async throws -> String? {
        try await mutate { cookie, account in
            let method = wishID == nil ? "add" : "remove"
            var fields = ["itemId": itemID]
            if let wishID { fields["wishId"] = wishID }
            let data = try await api.nativeJSON(path: "/api/catalog/items/\(method)", method: "POST",
                                                body: JSONEncoder().encode(fields), cookie: cookie, accountID: account.id)
            if let wishID {
                guard try JSONDecoder().decode(Success.self, from: data).ok else { throw RollappAPIError.invalidResponse }
                board?.wishes.removeAll { $0.id == wishID }
                return nil
            }
            let wish = try JSONDecoder().decode(WishResponse.self, from: data).wish
            if let index = board?.wishes.firstIndex(where: { $0.id == wish.id }) {
                board?.wishes[index] = wish
            } else {
                board?.wishes.insert(wish, at: 0)
            }
            return wish.id
        }
    }

    func saveList(_ draft: WishListDraft, id: String?) async throws -> WishListInfo {
        try await mutate { cookie, account in
            let list = try await api.saveList(draft, id: id, cookie: cookie, accountID: account.id)
            if let index = board?.lists.firstIndex(where: { $0.id == list.id }) {
                board?.lists[index] = list
            } else {
                board?.lists.append(list)
            }
            return list
        }
    }

    func fulfill(_ wish: RollappWish) async throws {
        try await mutate { cookie, account in
            let status = try await api.fulfill(wish, cookie: cookie, accountID: account.id)
            if let index = board?.wishes.firstIndex(where: { $0.id == wish.id }) {
                board?.wishes[index].status = status
            }
        }
    }

    func deleteWish(_ id: String) async throws {
        try await mutate { cookie, account in
            try await api.deleteWish(id, cookie: cookie, accountID: account.id)
            board?.wishes.removeAll { $0.id == id }
        }
    }

    func signOut() async throws {
        try await mutate { cookie, account in
            try await api.signOut(cookie: cookie, accountID: account.id)
            clear()
        }
    }

    private func mutate<T>(_ action: (HTTPCookie, RollappAccount) async throws -> T) async throws -> T {
        guard !isSaving, !isRefreshing else {
            throw RollappAPIError.response(0, "Дождитесь окончания обновления.")
        }
        guard case let .signedIn(account) = session else { throw RollappAPIError.signedOut }
        isSaving = true
        defer {
            isSaving = false
            if needsRefresh { Task { await refresh() } }
        }
        guard let cookie = await api.sessionCookie(), cookie.value == observedCookie?.value else {
            needsRefresh = true
            throw RollappAPIError.response(409, "Сессия изменилась. Попробуйте ещё раз.")
        }
        do {
            return try await action(cookie, account)
        } catch RollappAPIError.signedOut {
            clear()
            throw RollappAPIError.signedOut
        }
    }

    private func clear() {
        observedCookie = nil
        board = nil
        boardError = nil
        session = .signedOut
    }
}
