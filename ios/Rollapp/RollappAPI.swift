import Foundation
import SwiftUI

private struct AccountResponse: Decodable {
    let user: RollappAccount?
}

private struct WishResponse: Decodable { let wish: RollappWish }
private struct CatalogWishResponse: Decodable {
    let wish: RollappWish
    let created: Bool?
    let restored: Bool?
}
private struct ListResponse: Decodable { let list: WishListInfo }
private struct ListRemovalResponse: Decodable { let ok: Bool; let fallbackListId: String }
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

private struct CalendarDeviceCredentials: Decodable {
    let status: NativeCalendarDeviceStatus
    let token: String?

    init(from decoder: Decoder) throws {
        status = try NativeCalendarDeviceStatus(from: decoder)
        token = try decoder.container(keyedBy: Fields.self).decodeIfPresent(String.self, forKey: .token)
    }

    private enum Fields: String, CodingKey { case token }
}

struct RollappAPIRejection: LocalizedError, Decodable {
    let code: String
    let error: String
    var errorDescription: String? { error }
}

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
    private lazy var longRequestSession = Self.makeSession(requestTimeout: 50, resourceTimeout: 55)
    private lazy var storyUploadSession = Self.makeSession(requestTimeout: 80, resourceTimeout: 120)
    private lazy var marketplaceSession = Self.makeSession(requestTimeout: 35, resourceTimeout: 105)

    init() {
        session = Self.makeSession()
    }

    private static func makeSession(requestTimeout: TimeInterval = 15, resourceTimeout: TimeInterval = 25) -> URLSession {
        let config = URLSessionConfiguration.ephemeral
        config.httpShouldSetCookies = false
        config.httpCookieStorage = nil
        config.urlCache = nil
        config.timeoutIntervalForRequest = requestTimeout
        config.timeoutIntervalForResource = resourceTimeout
        return URLSession(configuration: config, delegate: DirectResponse(), delegateQueue: nil)
    }

    func sessionCookie() async -> HTTPCookie? {
        try? sessionCredentials()?.cookie
    }

    fileprivate func sessionCredentials() throws -> NativeSessionCredentials? {
        try Self.sessionVault.read()
    }

    fileprivate func replaceCredentials(_ credentials: NativeSessionCredentials?,
                                        ifCurrent previous: NativeSessionCredentials?) throws {
        try Self.sessionVault.replace(credentials, ifCurrent: previous)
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

    func exchangeNativeDeviceAuth(attempt: String, verifier: String) async throws -> HTTPCookie? {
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
            return nil
        }
        guard response.statusCode == 200,
              (try? JSONDecoder().decode(NativeDeviceExchange.self, from: data).approved) == true else {
            let error = try? JSONDecoder().decode(APIErrorResponse.self, from: data)
            throw RollappAPIError.response(response.statusCode, error?.error)
        }
        return try sessionCookie(response)
    }

    private func emailRequest(_ path: String, _ fields: [String: String]) async throws -> (Data, HTTPURLResponse) {
        var request = URLRequest(url: RollappURL.page("api/auth/" + path))
        request.httpMethod = "POST"
        request.httpBody = try JSONEncoder().encode(fields)
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue(RollappURL.origin.absoluteString, forHTTPHeaderField: "Origin")
        let (data, response) = try await direct(request)
        guard (200...202).contains(response.statusCode) else {
            let error = try? JSONDecoder().decode(APIErrorResponse.self, from: data)
            throw RollappAPIError.response(response.statusCode, error?.error)
        }
        return (data, response)
    }

    func invitedAddress(_ token: String) async throws -> String {
        struct Invitation: Decodable { let valid: Bool; let emailRegistration: Bool; let email: String }
        let (data, _) = try await emailRequest("invite/validate", ["invite": token])
        guard let invitation = try? JSONDecoder().decode(Invitation.self, from: data),
              invitation.valid, invitation.emailRegistration, !invitation.email.isEmpty else {
            throw RollappAPIError.invalidResponse
        }
        return invitation.email
    }

    func emailSignIn(email: String, password: String, registration: [String: String]?) async throws -> HTTPCookie {
        var body = registration ?? [:]
        body["email"] = email
        body["password"] = password
        let (_, response) = try await emailRequest(registration == nil ? "login" : "register", body)
        return try sessionCookie(response)
    }

    func requestPasswordReset(email: String) async throws {
        _ = try await emailRequest("password-reset/request", ["email": email])
    }

    func confirmPasswordReset(token: String, password: String) async throws {
        _ = try await emailRequest("password-reset/confirm", ["token": token, "password": password])
    }

    private func sessionCookie(_ response: HTTPURLResponse) throws -> HTTPCookie {
        guard let header = response.value(forHTTPHeaderField: "Set-Cookie"),
              let pair = header.split(separator: ";", maxSplits: 1).first,
              let separator = pair.firstIndex(of: "="),
              ["__Secure-rollapp-session", "rw_session"].contains(String(pair[..<separator])),
              let cookie = NativeSessionCredentials.cookie(for: String(pair[pair.index(after: separator)...])) else {
            throw RollappAPIError.invalidResponse
        }
        return cookie
    }

    func account(cookie: HTTPCookie) async throws -> RollappAccount? {
        let result: AccountResponse = try await request("me", cookie: cookie)
        return result.user
    }

    fileprivate func accountList(credentials: NativeSessionCredentials, accountID: String) async throws -> NativeAccountList {
        let list: NativeAccountList = try await request("auth/accounts", cookie: credentials.cookie,
                                                        accountID: accountID, saved: credentials.saved)
        let savedIDs = Set(credentials.saved.map(\.id))
        guard list.accounts.first?.id == accountID, list.accounts.first?.active == true,
              list.accounts.dropFirst().allSatisfy({ !$0.active && savedIDs.contains($0.id) }),
              Set(list.accounts.map(\.id)).count == list.accounts.count,
              list.maxAccounts > 0 else { throw RollappAPIError.invalidResponse }
        return list
    }

    fileprivate func removeAccount(_ id: String, credentials: NativeSessionCredentials, accountID: String) async throws {
        let _: Success = try await request("auth/accounts", segment: id, method: "DELETE", cookie: credentials.cookie,
                                           accountID: accountID, saved: credentials.saved)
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

    func profileMood(before: String?, cookie: HTTPCookie, accountID: String) async throws -> NativeMoodJournal {
        let query = before.map { [URLQueryItem(name: "before", value: $0)] } ?? []
        return try await request("me/mood", query: query, cookie: cookie, accountID: accountID)
    }

    func saveProfileMood(_ mood: NativeProfileMood, requestID: UUID, cookie: HTTPCookie,
                         accountID: String) async throws -> NativeMoodJournal {
        let body = try JSONSerialization.data(withJSONObject: ["entry": [
            "level": mood.rawValue, "requestId": requestID.uuidString.lowercased(),
        ]])
        return try await request("me/mood", method: "PATCH", body: body, cookie: cookie, accountID: accountID)
    }

    func publicProfile(address: String, cookie: HTTPCookie?, accountID: String?) async throws -> RollappPublicProfile {
        try await request("profile", segment: address, cookie: cookie, accountID: accountID)
    }

    func sharedWishlist(token: String, cookie: HTTPCookie? = nil, accountID: String? = nil) async throws -> NativeSharedWishlist {
        guard NativeSharedWishlistRoute.isSegment(token) else { throw RollappAPIError.invalidResponse }
        return try await request("shared", segment: token, cookie: cookie, accountID: accountID)
    }

    func wishGroupFundraiser(_ context: NativeWishFundraiserContext, cookie: HTTPCookie?) async throws -> NativeWishFundraiserSnapshot {
        guard let endpoint = context.endpoint else { throw RollappAPIError.invalidResponse }
        let query = context.shareToken.map { [URLQueryItem(name: "shareToken", value: $0)] } ?? []
        return try await request(String(endpoint.dropFirst("/api/".count)), query: query,
                                 cookie: cookie, accountID: context.accountID)
    }

    func nativeData(path: String, cookie: HTTPCookie, accountID: String, keepRejectionCode: Bool = false) async throws -> Data {
        try await nativeJSON(path: path, method: "GET", body: nil, cookie: cookie, accountID: accountID,
                             keepRejectionCode: keepRejectionCode)
    }

    func refreshPurchaseMarketplace(wishID: String, cookie: HTTPCookie, accountID: String,
                                    receive: (NativePurchaseMarketplaceEvent) throws -> Void) async throws {
        guard let path = NativePurchaseSchedule.marketplacePath(wishID),
              let url = URL(string: path + "/refresh", relativeTo: RollappURL.origin)?.absoluteURL,
              RollappURL.isFirstParty(url) else { throw RollappAPIError.invalidResponse }
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData)
        request.httpMethod = "POST"
        request.httpBody = Data("{}".utf8)
        request.setValue("text/event-stream", forHTTPHeaderField: "Accept")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue(RollappURL.origin.absoluteString, forHTTPHeaderField: "Origin")
        request.setValue(accountID, forHTTPHeaderField: "X-Rollapp-Account")
        for (key, value) in HTTPCookie.requestHeaderFields(with: [cookie]) {
            request.setValue(value, forHTTPHeaderField: key)
        }
        do {
            let (bytes, response) = try await marketplaceSession.bytes(for: request)
            defer { bytes.task.cancel() }
            guard let http = response as? HTTPURLResponse else { throw RollappAPIError.invalidResponse }
            if http.statusCode == 401 { throw RollappAPIError.signedOut }
            if http.statusCode != 200 {
                var data = Data()
                for try await byte in bytes {
                    guard data.count < 32_768 else { throw RollappAPIError.invalidResponse }
                    data.append(byte)
                }
                if http.statusCode == 429 {
                    let throttle = try? JSONDecoder().decode(NativePurchaseMarketplaceThrottled.self, from: data)
                    throw NativePurchaseMarketplaceThrottled(error: throttle?.error, retryAfterSeconds:
                        throttle?.retryAfterSeconds ?? http.value(forHTTPHeaderField: "Retry-After").flatMap(Int.init))
                }
                let response = try? JSONDecoder().decode(APIErrorResponse.self, from: data)
                throw RollappAPIError.response(http.statusCode, response?.error)
            }
            guard http.mimeType == "text/event-stream" else { throw RollappAPIError.invalidResponse }
            try await readPurchaseMarketplaceEvents(bytes, receive: receive)
        } catch let error as URLError {
            if error.code == .cancelled { throw CancellationError() }
            if error.code == .timedOut {
                throw RollappAPIError.response(408, "Поиск занял слишком много времени. Попробуйте ещё раз.")
            }
            throw RollappAPIError.connectionError(error)
        } catch is DecodingError {
            throw RollappAPIError.invalidResponse
        }
    }

    private func readPurchaseMarketplaceEvents(_ bytes: URLSession.AsyncBytes,
                                               receive: (NativePurchaseMarketplaceEvent) throws -> Void) async throws {
        var frame = NativePurchaseMarketplaceFrame()
        var line = Data()
        var count = 0
        for try await byte in bytes {
            count += 1
            guard count <= 2_097_152 else { throw RollappAPIError.invalidResponse }
            if byte != 10 {
                line.append(byte)
                continue
            }
            if let event = try frame.consume(line) {
                try Task.checkCancellation()
                try receive(event)
                if case .done = event { return }
            }
            line.removeAll(keepingCapacity: true)
        }
        if !line.isEmpty { _ = try frame.consume(line) }
        if let last = try frame.consume(Data()) {
            try Task.checkCancellation()
            try receive(last)
            if case .done = last { return }
        }
        throw RollappAPIError.response(502, "Поиск завершился без списка предложений.")
    }

    func storyVideo(_ id: UUID) async throws -> NativeStoryFile {
        var request = URLRequest(url: RollappURL.page("api/stories/\(id.uuidString.lowercased())/video"),
                                 cachePolicy: .reloadIgnoringLocalCacheData)
        request.setValue("video/mp4", forHTTPHeaderField: "Accept")
        let (data, response) = try await direct(request, using: longRequestSession)
        if response.statusCode == 404 {
            throw RollappAPIError.response(404, "Сторис больше недоступна.")
        }
        guard response.statusCode == 200, response.mimeType == "video/mp4",
              !data.isEmpty, data.count <= NativeStoryFile.maximumBytes else { throw RollappAPIError.invalidResponse }
        let file = NativeStoryFile(quickTime: false)
        try data.write(to: file.url, options: .atomic)
        return file
    }

    func publishStory(_ file: NativeStoryFile, cookie: HTTPCookie, accountID: String) async throws {
        try NativeStoryFile.checkSize(file.url)
        let body = try Data(contentsOf: file.url, options: .mappedIfSafe)
        let data = try await nativeJSON(path: "/api/stories", method: "POST", body: body, cookie: cookie,
                                        accountID: accountID, contentType: file.contentType)
        struct PublishedStory: Decodable { let id: UUID }
        guard (try? JSONDecoder().decode(PublishedStory.self, from: data)) != nil else {
            throw RollappAPIError.invalidResponse
        }
    }

    func nativeJSON(path: String, method: String, body: Data?, cookie: HTTPCookie,
                    accountID: String, contentType: String = "application/json",
                    receiptVersion: String? = nil, receiptName: String? = nil, keepRejectionCode: Bool = false) async throws -> Data {
        guard path.hasPrefix("/api/"), !path.contains("#"),
              let url = URL(string: path, relativeTo: RollappURL.origin)?.absoluteURL,
              RollappURL.isFirstParty(url) else { throw RollappAPIError.invalidResponse }
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData)
        request.httpMethod = method
        request.httpBody = body
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        if body != nil { request.setValue(contentType, forHTTPHeaderField: "Content-Type") }
        if let receiptVersion { request.setValue(receiptVersion, forHTTPHeaderField: "X-Receipt-Version") }
        if let receiptName { request.setValue(receiptName, forHTTPHeaderField: "X-File-Name") }
        if method != "GET" { request.setValue(RollappURL.origin.absoluteString, forHTTPHeaderField: "Origin") }
        request.setValue(accountID, forHTTPHeaderField: "X-Rollapp-Account")
        for (key, value) in HTTPCookie.requestHeaderFields(with: [cookie]) {
            request.setValue(value, forHTTPHeaderField: key)
        }
        let isLongRequest = path == "/api/messenger/assistant/reply" || path.hasPrefix("/api/me/wishlist-import/")
        let client = path == "/api/stories" ? storyUploadSession : isLongRequest ? longRequestSession : session
        let (data, response) = try await direct(request, using: client)
        if response.statusCode == 401 { throw RollappAPIError.signedOut }
        guard (200..<300).contains(response.statusCode) else {
            if keepRejectionCode, (400..<500).contains(response.statusCode),
               let rejection = try? JSONDecoder().decode(RollappAPIRejection.self, from: data) {
                throw rejection
            }
            let error = try? JSONDecoder().decode(APIErrorResponse.self, from: data)
            throw RollappAPIError.response(response.statusCode, error?.error)
        }
        if response.statusCode == 204, method != "GET", data.isEmpty { return data }
        guard response.value(forHTTPHeaderField: "Content-Type")?.lowercased().contains("application/json") == true,
              data.count <= 8 * 1024 * 1024 else { throw RollappAPIError.invalidResponse }
        return data
    }

    func downloadPurchaseReceipt(id: String, mime: String, cookie: HTTPCookie, accountID: String) async throws -> Data {
        guard let path = NativePurchasePath.record(id),
              let url = URL(string: path + "/receipt", relativeTo: RollappURL.origin)?.absoluteURL,
              RollappURL.isFirstParty(url) else { throw RollappAPIError.invalidResponse }
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData)
        request.setValue(mime, forHTTPHeaderField: "Accept")
        request.setValue(accountID, forHTTPHeaderField: "X-Rollapp-Account")
        for (key, value) in HTTPCookie.requestHeaderFields(with: [cookie]) {
            request.setValue(value, forHTTPHeaderField: key)
        }
        let (data, response) = try await direct(request)
        if response.statusCode == 401 { throw RollappAPIError.signedOut }
        guard response.statusCode == 200 else {
            let error = try? JSONDecoder().decode(APIErrorResponse.self, from: data)
            throw RollappAPIError.response(response.statusCode, error?.error)
        }
        guard response.mimeType == mime, (1...(5 * 1024 * 1024)).contains(data.count) else {
            throw RollappAPIError.invalidResponse
        }
        return data
    }

    func contactAvatar(url: URL, cookie: HTTPCookie, accountID: String, owner: String?) async throws -> Data {
        let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []
        let versions = items.filter { $0.name == "v" }
        let owners = items.filter { $0.name == "owner" }
        guard RollappURL.isFirstParty(url),
              url.path.range(of: #"\A/api/contacts/[A-Za-z0-9_-]{1,200}/avatar\z"#, options: .regularExpression) != nil,
              url.fragment == nil, versions.count <= 1, items.count == versions.count + owners.count,
              versions.allSatisfy({ item in item.value?.range(of: #"\A-?[0-9]{1,17}\z"#, options: .regularExpression) != nil }),
              owner.map({ value in !value.isEmpty && owners == [URLQueryItem(name: "owner", value: value)] }) ?? owners.isEmpty
        else { throw RollappAPIError.invalidResponse }
        return try await authenticatedImage(url: url, cookie: cookie, accountID: accountID)
    }

    func educationLogo(url: URL, cookie: HTTPCookie, accountID: String) async throws -> Data {
        guard NativeEducationLogoSources.isResolverURL(url) else { throw RollappAPIError.invalidResponse }
        return try await authenticatedImage(url: url, cookie: cookie, accountID: accountID)
    }

    private func authenticatedImage(url: URL, cookie: HTTPCookie, accountID: String) async throws -> Data {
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

    fileprivate func updateKanban(_ change: PlanningKanbanChange, space: String, cookie: HTTPCookie,
                                  accountID: String) async throws -> PlanningKanbanResponse {
        let operation = change.request
        let response: PlanningKanbanResponse = try await request(operation.resource, segment: operation.id,
            suffix: operation.suffix, query: [URLQueryItem(name: "space", value: space)],
            method: operation.method, body: try operation.body.map { try JSONSerialization.data(withJSONObject: $0) },
            cookie: cookie, accountID: accountID)
        switch change {
        case .moveTask:
            guard response.tasks != nil, response.columns != nil else { throw RollappAPIError.invalidResponse }
        case .renameTask, .updateTaskDescription:
            guard response.task != nil else { throw RollappAPIError.invalidResponse }
        default:
            guard response.columns != nil else { throw RollappAPIError.invalidResponse }
        }
        return response
    }

    func planningDeviceEvents(space: String, cookie: HTTPCookie, accountID: String) async throws -> [PlanningTask] {
        struct Response: Decodable { let events: [PlanningTask] }
        let response: Response = try await request("planning/calendar-device/events",
            query: [URLQueryItem(name: "space", value: space)], cookie: cookie, accountID: accountID)
        return response.events
    }

    fileprivate func calendarDeviceConnection(space: String, method: String, cookie: HTTPCookie,
                                             accountID: String) async throws -> CalendarDeviceCredentials {
        try await request("planning/calendar-device", query: [URLQueryItem(name: "space", value: space)],
                          method: method, body: method == "POST" ? Data("{}".utf8) : nil,
                          cookie: cookie, accountID: accountID)
    }

    fileprivate func pushCalendarDeviceSnapshot(_ payload: Data, capability: String) async throws {
        guard capability.utf8.count <= 1500,
              capability.range(of: #"^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$"#, options: .regularExpression) != nil else {
            throw RollappAPIError.invalidResponse
        }
        var request = URLRequest(url: RollappURL.page("api/calendar-device/snapshot"), cachePolicy: .reloadIgnoringLocalCacheData)
        request.httpMethod = "POST"
        request.httpBody = payload
        request.setValue("Bearer \(capability)", forHTTPHeaderField: "Authorization")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        let (data, response) = try await direct(request)
        guard (200..<300).contains(response.statusCode) else {
            let error = try? JSONDecoder().decode(APIErrorResponse.self, from: data)
            throw RollappAPIError.response(response.statusCode, error?.error)
        }
        guard try JSONDecoder().decode(Success.self, from: data).ok else { throw RollappAPIError.invalidResponse }
    }

    func savePlanningTask(_ draft: PlanningTaskDraft, id: String?, space: String,
                          cookie: HTTPCookie, accountID: String) async throws -> PlanningTask {
        let result: PlanningTaskResponse = try await request(id.map { "planning/tasks/" + $0 } ?? "planning/tasks",
            query: [URLQueryItem(name: "space", value: space)], method: id == nil ? "POST" : "PATCH",
            body: JSONEncoder().encode(draft), cookie: cookie, accountID: accountID)
        return result.task
    }

    func updatePlanningSchedule(_ schedule: PlanningCalendarTaskSchedule, id: String, space: String,
                                cookie: HTTPCookie, accountID: String) async throws -> PlanningTask {
        let response: PlanningTaskResponse = try await request("planning/tasks", segment: id,
            query: [URLQueryItem(name: "space", value: space)], method: "PATCH",
            body: JSONEncoder().encode(schedule), cookie: cookie, accountID: accountID)
        return response.task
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

    func deleteList(_ id: String, cookie: HTTPCookie, accountID: String) async throws -> String {
        let result: ListRemovalResponse = try await request("lists", segment: id, method: "DELETE",
                                                            cookie: cookie, accountID: accountID)
        guard result.ok, result.fallbackListId != id else { throw RollappAPIError.invalidResponse }
        return result.fallbackListId
    }

    func fulfill(_ wish: RollappWish, cookie: HTTPCookie, accountID: String) async throws -> String {
        let result: WishStatus = try await request("wishes/\(wish.id)/fulfilled", method: "POST",
            body: JSONEncoder().encode(Fulfillment(fulfilled: !wish.isFulfilled)), cookie: cookie, accountID: accountID)
        return result.status
    }

    func updateWishDetails(_ id: String, changes: NativeWishDetailsChanges, cookie: HTTPCookie, accountID: String) async throws -> RollappWish {
        guard NativeSharedWishlistRoute.isSegment(id) else { throw RollappAPIError.invalidResponse }
        let result: WishResponse = try await request("wishes/\(id)", method: "PATCH", body: JSONEncoder().encode(changes),
                                                    cookie: cookie, accountID: accountID)
        return result.wish
    }

    func attachWish(_ id: String, to listID: String, cookie: HTTPCookie, accountID: String) async throws -> RollappWish {
        guard NativeSharedWishlistRoute.isSegment(id), NativeSharedWishlistRoute.isSegment(listID) else {
            throw RollappAPIError.invalidResponse
        }
        let result: WishResponse = try await request("wishes/\(id)/lists/\(listID)", method: "POST",
                                                    cookie: cookie, accountID: accountID)
        guard result.wish.id == id, result.wish.listIds?.contains(listID) == true else {
            throw RollappAPIError.invalidResponse
        }
        return result.wish
    }

    func leaveWish(_ id: String, cookie: HTTPCookie, accountID: String) async throws {
        guard NativeSharedWishlistRoute.isSegment(id) else { throw RollappAPIError.invalidResponse }
        let _: Success = try await request("wishes/\(id)/participation", method: "DELETE", cookie: cookie, accountID: accountID)
    }

    func deleteWish(_ id: String, cookie: HTTPCookie, accountID: String) async throws {
        let _: Success = try await request("wishes/" + id, method: "DELETE", cookie: cookie, accountID: accountID)
    }

    fileprivate func revokeSession(cookie: HTTPCookie, accountID: String, saved: [NativeSessionCredentials.Saved] = []) async throws {
        let _: Success = try await request("auth/logout", method: "POST", body: JSONEncoder().encode(EmptyBody()),
                                           cookie: cookie, accountID: accountID, saved: saved)
    }

    private func direct(_ request: URLRequest, using client: URLSession? = nil) async throws -> (Data, HTTPURLResponse) {
        do {
            let (data, response) = try await (client ?? session).data(for: request)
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
                                       cookie: HTTPCookie?, accountID: String? = nil,
                                       saved: [NativeSessionCredentials.Saved] = []) async throws -> T {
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
        if let cookie {
            for (key, value) in HTTPCookie.requestHeaderFields(with: [cookie]) {
                request.setValue(value, forHTTPHeaderField: key)
            }
            if !saved.isEmpty, let active = request.value(forHTTPHeaderField: "Cookie") {
                let savedTokens = saved.map(\.token).joined(separator: ".")
                request.setValue(active + "; __Secure-rollapp-saved-sessions=" + savedTokens, forHTTPHeaderField: "Cookie")
            }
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
    private var documentDrafts: [NativeDocumentDraft.Source: NativeDocumentDraft] = [:]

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
        var checkedCookie: HTTPCookie?
        do {
            let cookie = try api.sessionCredentials()?.cookie
            checkedCookie = cookie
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
            adopt(account, cookie: cookie)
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
            if await api.sessionCookie()?.value == checkedCookie?.value { clear() }
            else { needsRefresh = true }
        } catch {
            if case .signedIn = session {
                boardError = error.localizedDescription
            } else {
                session = .failed(error.localizedDescription)
            }
        }
    }

    func completeNativeSignIn(with cookie: HTTPCookie, keeping expectedAccountID: String?) async throws {
        guard !isSaving, !isRefreshing else { throw sessionBusy }
        let previous = try api.sessionCredentials()
        let current: RollappAccount?
        if let expectedAccountID {
            guard case let .signedIn(active) = session, active.id == expectedAccountID,
                  previous?.active == observedCookie?.value, observedCookie != nil else {
                throw RollappAPIError.signedOut
            }
            current = active
        } else {
            if case .signedIn = session { throw CancellationError() }
            current = nil
        }
        isSaving = true
        defer { finishSessionMutation() }
        guard let account = try await api.account(cookie: cookie) else { throw RollappAPIError.signedOut }
        var next = NativeSessionCredentials(active: cookie.value)
        var superseded: String?
        if let current, let previous {
            let list = try await api.accountList(credentials: previous, accountID: current.id)
            let validIDs = Set(list.accounts.dropFirst().map(\.id))
            next.saved = previous.saved.filter { validIDs.contains($0.id) && $0.id != account.id }
            if current.id != account.id {
                next.saved.insert(.init(id: current.id, token: previous.active), at: 0)
                superseded = previous.saved.first { $0.id == account.id }?.token
            } else {
                superseded = previous.active
            }
            guard next.saved.count < min(list.maxAccounts, NativeSessionCredentials.accountLimit) else {
                throw RollappAPIError.response(409, "Чтобы добавить аккаунт, уберите один из сохранённых.")
            }
        }
        try Task.checkCancellation()
        try api.replaceCredentials(next, ifCurrent: previous)
        adopt(account, cookie: cookie)
        needsRefresh = true
        if let superseded, superseded != cookie.value, let previousCookie = NativeSessionCredentials.cookie(for: superseded) {
            Task { try? await api.revokeSession(cookie: previousCookie, accountID: account.id) }
        }
    }

    func savedAccounts(expectedAccountID: String) async throws -> NativeAccountList {
        try await read { cookie, account in
            guard account.id == expectedAccountID else { throw CancellationError() }
            let credentials = try currentCredentials(for: cookie)
            return try await api.accountList(credentials: credentials, accountID: account.id)
        }
    }

    func switchSavedAccount(_ id: String, expectedAccountID: String) async throws {
        try await mutate { cookie, account in
            guard account.id == expectedAccountID, account.id != id else { throw CancellationError() }
            let previous = try currentCredentials(for: cookie)
            guard let entry = previous.saved.first(where: { $0.id == id }),
                  let target = NativeSessionCredentials.cookie(for: entry.token) else { throw savedAccountUnavailable }
            let selected: RollappAccount?
            do { selected = try await api.account(cookie: target) }
            catch RollappAPIError.signedOut { selected = nil }
            try Task.checkCancellation()
            var next = previous
            next.saved.removeAll { $0.id == id }
            guard let selected, selected.id == id else {
                try api.replaceCredentials(next, ifCurrent: previous)
                throw savedAccountUnavailable
            }
            next.saved.insert(.init(id: account.id, token: previous.active), at: 0)
            next.active = target.value
            try api.replaceCredentials(next, ifCurrent: previous)
            adopt(selected, cookie: target)
            needsRefresh = true
        }
    }

    func removeSavedAccount(_ id: String, expectedAccountID: String) async throws {
        try await mutate { cookie, account in
            guard account.id == expectedAccountID, id != account.id else { throw CancellationError() }
            let previous = try currentCredentials(for: cookie)
            guard previous.saved.contains(where: { $0.id == id }) else { return }
            do {
                try await api.removeAccount(id, credentials: previous, accountID: account.id)
            } catch is CancellationError {
                throw CancellationError()
            } catch {
                guard let list = try? await api.accountList(credentials: previous, accountID: account.id),
                      !list.accounts.contains(where: { $0.id == id }) else { throw error }
            }
            var next = previous
            next.saved.removeAll { $0.id == id }
            try api.replaceCredentials(next, ifCurrent: previous)
        }
    }

    private var savedAccountUnavailable: RollappAPIRejection {
        .init(code: "SAVED_ACCOUNT_UNAVAILABLE", error: "Сессия закончилась. Войдите в этот аккаунт ещё раз.")
    }

    private func currentCredentials(for cookie: HTTPCookie) throws -> NativeSessionCredentials {
        guard let credentials = try api.sessionCredentials(), credentials.active == cookie.value else {
            throw RollappAPIError.response(409, "Сессия изменилась. Попробуйте ещё раз.")
        }
        return credentials
    }

    private func adopt(_ account: RollappAccount, cookie: HTTPCookie) {
        if case let .signedIn(previous) = session, previous.id != account.id {
            clearDocumentDrafts()
            board = nil
            boardError = nil
        }
        observedCookie = cookie
        session = .signedIn(account)
    }

    func people(scope: FriendScope, search: String, expectedAccountID: String? = nil) async throws -> [RollappPerson] {
        try await read { cookie, account in
            guard expectedAccountID == nil || expectedAccountID == account.id else { throw CancellationError() }
            return try await api.people(scope: scope, search: search, cookie: cookie, accountID: account.id)
        }
    }

    func publicProfile(address: String, expectedAccountID: String? = nil) async throws -> RollappPublicProfile {
        try await read { cookie, account in
            guard expectedAccountID == nil || account.id == expectedAccountID else { throw CancellationError() }
            return try await api.publicProfile(address: address, cookie: cookie, accountID: account.id)
        }
    }

    func guestPublicProfile(address: String) async throws -> RollappPublicProfile {
        let profile = try await readAsViewer(nil) { cookie in
            try await api.publicProfile(address: address, cookie: cookie, accountID: nil)
        }
        guard !profile.isOwner, !profile.isFollowing, profile.board.sharedWishes == nil,
              profile.board.lists.allSatisfy({ $0.privacy == "public" }),
              profile.board.wishes.allSatisfy({ $0.privacy != "private" }) else { throw RollappAPIError.invalidResponse }
        return profile
    }

    func sharedWishlist(token: String, viewerID: String?) async throws -> NativeSharedWishlist {
        let data = try await readAsViewer(viewerID) { cookie in
            try await api.sharedWishlist(token: token, cookie: cookie, accountID: viewerID)
        }
        guard data.isOwner == (data.profile.id == viewerID) else { throw RollappAPIError.invalidResponse }
        return data
    }

    func wishGroupFundraiser(_ context: NativeWishFundraiserContext) async throws -> NativeWishFundraiserSnapshot {
        let data = try await readAsViewer(context.accountID) { cookie in
            try await api.wishGroupFundraiser(context, cookie: cookie)
        }
        guard data.signedIn == (context.accountID != nil), !data.isOwner || data.signedIn,
              (data.balance != nil) == data.signedIn else { throw RollappAPIError.invalidResponse }
        return data
    }

    func changeWishGroupFundraiser(_ context: NativeWishFundraiserContext, target: UInt64,
                                  accepting: Bool?) async throws -> NativeWishFundraiser {
        guard let endpoint = context.endpoint, let accountID = context.accountID else { throw RollappAPIError.signedOut }
        var fields: [String: Any] = ["target": target]
        if let accepting { fields["accepting"] = accepting }
        let data = try await nativeJSON(path: endpoint, method: accepting == nil ? "POST" : "PATCH",
                                       object: fields, expectedAccountID: accountID)
        return try JSONDecoder().decode(NativeWishFundraiserMutation.self, from: data).fundraiser
    }

    func contributeToWishGroup(_ context: NativeWishFundraiserContext,
                               intent: NativeFundraiserContribution) async throws -> NativeWishFundraiser {
        guard let endpoint = context.endpoint, let accountID = context.accountID else { throw RollappAPIError.signedOut }
        let data = try await nativeJSON(path: endpoint + "/contributions", method: "POST", object: [
            "amount": intent.amount, "idempotencyKey": intent.idempotencyKey.uuidString.lowercased(),
            "shareToken": context.shareToken ?? ""
        ], expectedAccountID: accountID)
        let response = try JSONDecoder().decode(NativeWishFundraiserMutation.self, from: data)
        guard response.id?.nonempty != nil, response.fundraiser.id == intent.fundraiserID else {
            throw RollappAPIError.invalidResponse
        }
        return response.fundraiser
    }

    func nativeProfileMood(before: String?, accountID: String) async throws -> NativeMoodJournal {
        try await read { cookie, account in
            guard account.id == accountID else { throw CancellationError() }
            return try await api.profileMood(before: before, cookie: cookie, accountID: account.id)
        }
    }

    func updateNativeProfile(_ changes: [String: Any], accountID: String) async throws -> RollappAccount {
        let body = try JSONSerialization.data(withJSONObject: changes)
        return try await mutate { cookie, account in
            guard account.id == accountID else { throw CancellationError() }
            let data = try await api.nativeJSON(path: "/api/me", method: "PATCH", body: body,
                                                cookie: cookie, accountID: accountID)
            guard let response = try? JSONDecoder().decode(AccountResponse.self, from: data),
                  let updated = response.user, updated.id == accountID else {
                throw RollappAPIError.invalidResponse
            }
            guard await api.sessionCookie()?.value == cookie.value,
                  case let .signedIn(current) = session, current.id == accountID else {
                needsRefresh = true
                throw CancellationError()
            }
            session = .signedIn(updated)
            return updated
        }
    }

    func nativeMemberNumber(accountID: String) async throws -> NativeMemberNumberReceipt {
        let receipt = try await read { cookie, account in
            try await fetchMemberNumber(cookie: cookie, account: account, accountID: accountID, draw: false)
        }
        try applyMemberNumber(receipt, accountID: accountID)
        return receipt
    }

    func drawNativeMemberNumber(accountID: String) async throws -> NativeMemberNumberReceipt {
        try await mutate { cookie, account in
            let receipt = try await fetchMemberNumber(cookie: cookie, account: account, accountID: accountID, draw: true)
            guard await api.sessionCookie()?.value == cookie.value else {
                needsRefresh = true
                throw CancellationError()
            }
            try applyMemberNumber(receipt, accountID: accountID)
            return receipt
        }
    }

    private func fetchMemberNumber(cookie: HTTPCookie, account: RollappAccount, accountID: String, draw: Bool)
    async throws -> NativeMemberNumberReceipt {
        guard account.id == accountID, account.accountType == "personal" else { throw CancellationError() }
        let path = "/api/me/member-number" + (draw ? "/draw" : "")
        let data = try await api.nativeJSON(path: path, method: draw ? "POST" : "GET",
                                            body: draw ? JSONEncoder().encode(EmptyBody()) : nil,
                                            cookie: cookie, accountID: accountID)
        guard let receipt = try? JSONDecoder().decode(NativeMemberNumberReceipt.self, from: data),
              receipt.number != nil ? NativeMemberNumberReceipt.validated(receipt.number) != nil : !draw
        else { throw RollappAPIError.invalidResponse }
        return receipt
    }

    private func applyMemberNumber(_ receipt: NativeMemberNumberReceipt, accountID: String) throws {
        guard case .signedIn(var account) = session, account.id == accountID, account.accountType == "personal"
        else { throw CancellationError() }
        guard let number = receipt.number else { return }
        if let previous = NativeMemberNumberReceipt.validated(account.memberNumber), previous != number {
            throw RollappAPIError.invalidResponse
        }
        if account.memberNumber != number {
            account.memberNumber = number
            session = .signedIn(account)
        }
    }

    func saveNativeProfileMood(_ mood: NativeProfileMood, requestID: UUID, accountID: String) async throws -> NativeMoodJournal {
        try await mutate { cookie, account in
            guard account.id == accountID else { throw CancellationError() }
            let journal = try await api.saveProfileMood(mood, requestID: requestID, cookie: cookie, accountID: account.id)
            guard await api.sessionCookie()?.value == cookie.value,
                  case .signedIn(var current) = session, current.id == accountID else {
                needsRefresh = true
                throw CancellationError()
            }
            current.moodLevel = journal.level
            current.publicMood = journal.publicMood
            session = .signedIn(current)
            return journal
        }
    }

    func nativeData(path: String, expectedAccountID: String? = nil, keepRejectionCode: Bool = false) async throws -> Data {
        try await read { cookie, account in
            guard expectedAccountID == nil || expectedAccountID == account.id else { throw CancellationError() }
            return try await api.nativeData(path: path, cookie: cookie, accountID: account.id, keepRejectionCode: keepRejectionCode)
        }
    }

    func wishMetadata(address: String, accountID: String) async throws -> NativeWishMetadata {
        let body = try JSONEncoder().encode(["url": address])
        return try await read { cookie, account in
            guard account.id == accountID else { throw CancellationError() }
            let data = try await api.nativeJSON(path: "/api/metadata", method: "POST", body: body,
                                                cookie: cookie, accountID: account.id)
            return try JSONDecoder().decode(NativeWishMetadata.self, from: data)
        }
    }

    func wishMediaNote(_ access: NativeWishMediaNoteAccess) async throws -> NativeWishMediaNote {
        struct Response: Decodable { let note: NativeWishMediaNote? }
        let data = try await nativeData(path: access.source.path, expectedAccountID: access.source.accountID)
        let response = try JSONDecoder().decode(Response.self, from: data)
        return response.note ?? .init(content: "", updatedAt: nil)
    }

    func productTitleSuggestions(query: String, accountID: String) async throws -> [NativeProductTitleSuggestion] {
        struct Response: Decodable { let items: [NativeProductTitleSuggestion] }
        let body = try JSONEncoder().encode(["query": query])
        return try await read { cookie, account in
            guard account.id == accountID else { throw CancellationError() }
            let data = try await api.nativeJSON(path: "/api/catalog/product-suggestions", method: "POST", body: body,
                                                cookie: cookie, accountID: account.id)
            return try JSONDecoder().decode(Response.self, from: data).items
        }
    }

    func wishVehicleMakes(accountID: String) async throws -> [String] {
        struct Response: Decodable { let makes: [String] }
        let data = try await nativeData(path: "/api/vehicle-catalog/makes", expectedAccountID: accountID)
        return try JSONDecoder().decode(Response.self, from: data).makes
    }

    func wishVehicleModels(make: String, accountID: String) async throws -> [String] {
        struct Response: Decodable { let models: [String] }
        var query = URLComponents()
        query.queryItems = [URLQueryItem(name: "make", value: make)]
        guard let encoded = query.percentEncodedQuery?.replacingOccurrences(of: "+", with: "%2B") else {
            throw RollappAPIError.invalidResponse
        }
        let data = try await nativeData(path: "/api/vehicle-catalog/models?" + encoded, expectedAccountID: accountID)
        return try JSONDecoder().decode(Response.self, from: data).models
    }

    func matchWishVehicle(address: String, metadata: NativeWishMetadata?, accountID: String) async throws -> NativeWishVehicle? {
        struct Response: Decodable { let vehicle: NativeWishVehicle? }
        let body = try JSONEncoder().encode(["url": address, "title": metadata?.title ?? "",
                                            "description": metadata?.description ?? ""])
        return try await read { cookie, account in
            guard account.id == accountID else { throw CancellationError() }
            let data = try await api.nativeJSON(path: "/api/vehicle-catalog/match", method: "POST", body: body,
                                                cookie: cookie, accountID: account.id)
            return try JSONDecoder().decode(Response.self, from: data).vehicle
        }
    }

    func refreshPurchaseMarketplace(wishID: String, accountID: String,
                                    receive: (NativePurchaseMarketplaceEvent) throws -> Void) async throws {
        try await read { cookie, account in
            guard account.id == accountID else { throw CancellationError() }
            try await api.refreshPurchaseMarketplace(wishID: wishID, cookie: cookie, accountID: account.id) { event in
                guard case let .signedIn(current) = session, current.id == accountID,
                      observedCookie?.value == cookie.value else { throw CancellationError() }
                try receive(event)
            }
        }
    }

    func storyVideo(_ id: UUID, accountID: String) async throws -> NativeStoryFile {
        try await read { _, account in
            guard account.id == accountID else { throw CancellationError() }
            return try await api.storyVideo(id)
        }
    }

    func publishStory(_ file: NativeStoryFile, accountID: String) async throws {
        try await mutate { cookie, account in
            guard account.id == accountID else { throw CancellationError() }
            try Task.checkCancellation()
            try await api.publishStory(file, cookie: cookie, accountID: accountID)
        }
    }

    func sendNativeFriendLocation(_ point: [String: Double], accountID: String) async throws {
        let body = try JSONEncoder().encode(point)
        try await read { cookie, account in
            guard account.id == accountID else { throw CancellationError() }
            try Task.checkCancellation()
            _ = try await api.nativeJSON(path: "/api/friend-map/location", method: "POST", body: body,
                                         cookie: cookie, accountID: accountID)
        }
    }

    func nativeContactProximities(_ ids: [String], accountID: String) async throws -> Data {
        let body = try JSONEncoder().encode(["contactIds": ids])
        return try await read { cookie, account in
            guard account.id == accountID else { throw CancellationError() }
            try Task.checkCancellation()
            return try await api.nativeJSON(path: "/api/friend-map/contact-proximities", method: "POST", body: body,
                                             cookie: cookie, accountID: accountID)
        }
    }

    func saveNativeWishlistLinks(_ links: [String: Any], accountID: String) async throws -> [String: String] {
        let body = try JSONSerialization.data(withJSONObject: ["wishlistLinks": links])
        return try await mutate { cookie, account in
            guard account.id == accountID, account.accountType != "business" else { throw CancellationError() }
            let data = try await api.nativeJSON(path: "/api/me", method: "PATCH", body: body,
                                                cookie: cookie, accountID: accountID)
            guard let updated = try JSONDecoder().decode(AccountResponse.self, from: data).user else {
                throw RollappAPIError.invalidResponse
            }
            guard updated.id == accountID, await api.sessionCookie()?.value == cookie.value,
                  case let .signedIn(current) = session, current.id == accountID else {
                needsRefresh = true
                throw CancellationError()
            }
            session = .signedIn(updated)
            return updated.wishlistLinks ?? [:]
        }
    }

    func activateNativeDiskProfile(accountID: String) async throws {
        try await mutate { cookie, account in
            guard account.id == accountID else { throw CancellationError() }
            let body = try JSONEncoder().encode(["ownerId": accountID])
            let data = try await api.nativeJSON(path: NativeDiskProfile.path, method: "POST", body: body,
                                                cookie: cookie, accountID: accountID)
            struct Activation: Decodable { let user: RollappAccount; let active: Bool; let available: Bool }
            let result = try JSONDecoder().decode(Activation.self, from: data)
            guard result.user.id == accountID, result.active, result.available else { throw RollappAPIError.invalidResponse }
            guard await api.sessionCookie()?.value == cookie.value else {
                needsRefresh = true
                throw CancellationError()
            }
            adopt(result.user, cookie: cookie)
        }
    }

    func saveNativePlanningCanvas(_ body: Data, canvasID: String?, accountID: String) async throws -> Data {
        guard canvasID.map(NativeCanvasSummary.validID) != false else { throw RollappAPIError.invalidResponse }
        return try await read { cookie, account in
            guard account.id == accountID else { throw CancellationError() }
            return try await api.nativeJSON(path: NativeCanvasSummary.path(id: canvasID), method: "PATCH", body: body,
                                            cookie: cookie, accountID: account.id)
        }
    }

    func nativeAssistantReply(_ object: [String: Any], accountID: String) async throws -> Data {
        let body = try JSONSerialization.data(withJSONObject: object)
        return try await read { cookie, account in
            guard account.id == accountID else { throw CancellationError() }
            return try await api.nativeJSON(path: "/api/messenger/assistant/reply", method: "POST", body: body,
                                            cookie: cookie, accountID: account.id)
        }
    }

    func contactAvatar(url: URL) async throws -> Data {
        try await contactAvatar(url: url, owner: nil)
    }

    func contactAvatar(url: URL, owner: String?) async throws -> Data {
        try await read { cookie, account in
            try await api.contactAvatar(url: url, cookie: cookie, accountID: account.id, owner: owner)
        }
    }

    func educationLogo(url: URL, expectedAccountID: String) async throws -> Data {
        try await read { cookie, account in
            guard account.id == expectedAccountID else { throw CancellationError() }
            return try await api.educationLogo(url: url, cookie: cookie, accountID: account.id)
        }
    }

    func reportPresence(accountID: String) async -> Bool {
        let response = try? await read { cookie, account in
            guard account.id == accountID else { throw CancellationError() }
            return try await api.nativeJSON(path: "/api/presence", method: "POST", body: Data("{}".utf8),
                                            cookie: cookie, accountID: account.id)
        }
        return response != nil
    }

    func nativeJSON(path: String, method: String, object: Any?, expectedAccountID: String? = nil,
                    keepRejectionCode: Bool = false) async throws -> Data {
        let body = try object.map { try JSONSerialization.data(withJSONObject: $0) }
        return try await mutate { cookie, account in
            guard expectedAccountID == nil || expectedAccountID == account.id else { throw CancellationError() }
            return try await api.nativeJSON(path: path, method: method, body: body,
                                            cookie: cookie, accountID: account.id, keepRejectionCode: keepRejectionCode)
        }
    }

    func downloadPurchaseReceipt(id: String, mime: String, accountID: String) async throws -> Data {
        try await read { cookie, account in
            guard account.id == accountID else { throw CancellationError() }
            return try await api.downloadPurchaseReceipt(id: id, mime: mime, cookie: cookie, accountID: accountID)
        }
    }

    func changePurchaseReceipt(id: String, data: Data?, filename: String?, version: String?, accountID: String) async throws -> Data {
        guard let path = NativePurchasePath.record(id),
              version.map({ $0.range(of: #"^[a-f0-9]{64}$"#, options: .regularExpression) != nil }) ?? (data != nil) else {
            throw RollappAPIError.invalidResponse
        }
        let name = filename.flatMap { String($0.prefix(145)).addingPercentEncoding(withAllowedCharacters: .alphanumerics) }
        return try await mutate { cookie, account in
            guard account.id == accountID else { throw CancellationError() }
            return try await api.nativeJSON(path: path + "/receipt", method: data == nil ? "DELETE" : "POST",
                body: data, cookie: cookie, accountID: accountID, contentType: "application/octet-stream",
                receiptVersion: version ?? "none", receiptName: name)
        }
    }

    func documentDraft(_ canonical: NativeDocumentContent, source: NativeDocumentDraft.Source) -> NativeDocumentDraft {
        let draft = documentDrafts[source] ?? NativeDocumentDraft()
        draft.load(canonical, source: source)
        documentDrafts[source] = draft
        return draft
    }

    func discardDocumentDraft(source: NativeDocumentDraft.Source) {
        documentDrafts.removeValue(forKey: source)?.discard()
    }

    func saveDocument(_ content: NativeDocumentContent, source: NativeDocumentDraft.Source) async throws {
        let deadline = ContinuousClock.now + .seconds(15)
        while isSaving || isRefreshing {
            guard case let .signedIn(account) = session, account.id == source.accountID else {
                throw CancellationError()
            }
            guard ContinuousClock.now < deadline else {
                throw RollappAPIError.response(0, "Не удалось завершить обновление. Повторите сохранение текста.")
            }
            try await Task.sleep(for: .milliseconds(150))
        }
        try Task.checkCancellation()
        let payload: Any
        if case .note = content {
            guard source.path.hasPrefix(NativePlanningNote.endpoint + "/") else { throw RollappAPIError.invalidResponse }
            payload = content.payload
        } else {
            payload = ["content": content.payload]
        }
        let body = try JSONSerialization.data(withJSONObject: payload)
        _ = try await mutate { cookie, account in
            guard account.id == source.accountID else { throw CancellationError() }
            return try await api.nativeJSON(path: source.path, method: "PATCH", body: body,
                                            cookie: cookie, accountID: account.id)
        }
    }

    func uploadImage(_ data: Data, mimeType: String = "image/jpeg", expectedAccountID: String? = nil) async throws -> NativeImageUpload {
        try await mutate { cookie, account in
            guard expectedAccountID == nil || expectedAccountID == account.id else { throw CancellationError() }
            return try await api.uploadImage(data, mimeType: mimeType, cookie: cookie, accountID: account.id)
        }
    }

    func stageContactAvatar(_ input: NativeContactAvatarInput, accountID: String) async throws -> NativeContactPendingAvatar {
        struct SocialAvatarResponse: Decodable {
            let id: String
            let imageUrl: String
            let source: String?
        }
        let cookie = try await read { cookie, account in
            guard account.id == accountID else { throw CancellationError() }
            return cookie
        }
        let result: NativeImageUpload
        let message: String
        switch input {
        case let .photo(data):
            result = try await api.uploadImage(data, mimeType: "image/jpeg", cookie: cookie, accountID: accountID)
            message = "Фото загружено вручную"
        case let .social(links):
            let body = try JSONEncoder().encode(["links": links])
            let data = try await api.nativeJSON(path: "/api/contacts/avatar/resolve", method: "POST", body: body,
                                                cookie: cookie, accountID: accountID)
            let response = try JSONDecoder().decode(SocialAvatarResponse.self, from: data)
            result = NativeImageUpload(id: response.id, imageUrl: response.imageUrl)
            message = "Фото получено из \(response.source?.nonempty ?? "соцсети")"
        }
        guard UUID(uuidString: result.id) != nil else { throw RollappAPIError.invalidResponse }
        let upload = NativeContactPendingAvatar(address: "/api/media/\(result.id)", message: message, discard: { [api] in
            _ = try? await api.nativeJSON(path: "/api/uploads/images/\(result.id)", method: "DELETE", body: nil,
                                          cookie: cookie, accountID: accountID)
        })
        guard result.imageUrl == upload.address else {
            await upload.discard()
            throw RollappAPIError.invalidResponse
        }
        guard !Task.isCancelled, await api.sessionCookie()?.value == cookie.value,
              case let .signedIn(active) = session, active.id == accountID else {
            await upload.discard()
            throw CancellationError()
        }
        return upload
    }

    func uploadDocumentImage(_ file: NativeProseImageFile,
                             source: NativeDocumentDraft.Source) async throws -> NativeProseImageAsset {
        try await stageImage(file, expectedAccountID: source.accountID)
    }

    func stageImage(_ file: NativeProseImageFile, expectedAccountID: String) async throws -> NativeProseImageAsset {
        try await mutate { cookie, account in
            guard account.id == expectedAccountID else { throw CancellationError() }
            let result = try await api.uploadImage(file.data, mimeType: file.mimeType, cookie: cookie, accountID: account.id)
            let asset = NativeProseImageAsset(address: result.imageUrl, release: { [api] in
                _ = try? await api.nativeJSON(path: "/api/uploads/images/\(result.id)", method: "DELETE", body: nil,
                                              cookie: cookie, accountID: account.id)
            })
            guard await api.sessionCookie()?.value == cookie.value,
                  case let .signedIn(active) = session, active.id == expectedAccountID else {
                await asset.release()
                throw CancellationError()
            }
            return asset
        }
    }

    func uploadPDF(path: String, data: Data, filename: String, expectedAccountID: String? = nil) async throws -> Data {
        try await mutate { cookie, account in
            guard expectedAccountID == nil || expectedAccountID == account.id else { throw CancellationError() }
            return try await api.uploadFile(path: path, data: data, mimeType: "application/pdf", filename: filename,
                                            cookie: cookie, accountID: account.id)
        }
    }

    func downloadPDF(path: String, expectedAccountID: String? = nil) async throws -> NativeDownloadedFile {
        try await read { cookie, account in
            guard expectedAccountID == nil || expectedAccountID == account.id else { throw CancellationError() }
            return try await api.downloadFile(path: path, cookie: cookie, accountID: account.id)
        }
    }

    func planningBoard(space: String, calendar: Bool) async throws -> PlanningBoard {
        try await read { cookie, account in
            try await api.planningBoard(space: space, calendar: calendar,
                                        cookie: cookie, accountID: account.id)
        }
    }

    func updateKanban(_ change: PlanningKanbanChange, space: String,
                      expectedAccountID: String) async throws -> PlanningKanbanResponse {
        try await mutate { cookie, account in
            guard account.id == expectedAccountID else { throw CancellationError() }
            if case let .updateTaskDescription(id, expected, _) = change {
                let board = try await api.planningBoard(space: space, calendar: false, cookie: cookie, accountID: account.id)
                guard let task = board.tasks.first(where: { $0.id == id && !$0.archived }),
                      !task.isShared, !task.isDeviceEvent, !task.hasManagedSource,
                      task.description.utf16.elementsEqual(expected.utf16) else {
                    throw RollappAPIError.response(409, "Описание карточки изменилось. Обновите доску и повторите.")
                }
            }
            return try await api.updateKanban(change, space: space, cookie: cookie, accountID: account.id)
        }
    }

    func planningDeviceEvents(space: String) async throws -> [PlanningTask] {
        try await read { cookie, account in
            try await api.planningDeviceEvents(space: space, cookie: cookie, accountID: account.id)
        }
    }

    func calendarDeviceStatus(_ target: NativeCalendarSyncTarget) async throws -> NativeCalendarDeviceStatus {
        try await read { cookie, account in
            guard account.id == target.accountID else { throw RollappAPIError.signedOut }
            return try await api.calendarDeviceConnection(space: target.spaceID, method: "GET",
                cookie: cookie, accountID: account.id).status
        }
    }

    func synchronizeCalendarDevice(_ target: NativeCalendarSyncTarget, deviceID: UUID, payload: Data,
                                   mayConnect: Bool, validate: () throws -> Void) async throws -> Bool {
        try await read { cookie, account in
            guard account.id == target.accountID else { throw RollappAPIError.signedOut }
            @MainActor func validateSession() async throws {
                guard await api.sessionCookie()?.value == cookie.value,
                      case let .signedIn(active) = session, active.id == target.accountID else {
                    throw RollappAPIError.signedOut
                }
                try validate()
            }
            var connection = try await api.calendarDeviceConnection(space: target.spaceID, method: "GET",
                cookie: cookie, accountID: account.id)
            try validate()
            if !connection.status.connected && mayConnect {
                try await validateSession()
                connection = try await api.calendarDeviceConnection(space: target.spaceID, method: "POST",
                    cookie: cookie, accountID: account.id)
            }
            guard connection.status.connected, connection.status.permitsUpload(from: deviceID, mayConnect: mayConnect) else {
                if !mayConnect { return false }
                throw RollappAPIError.response(409, "К этому календарю Rollapp подключено другое устройство.")
            }
            guard let token = connection.token else { throw RollappAPIError.invalidResponse }
            try await validateSession()
            try await api.pushCalendarDeviceSnapshot(payload, capability: token)
            return true
        }
    }

    func disconnectCalendarDevice(_ target: NativeCalendarSyncTarget,
                                  expectedDeviceID: UUID?) async throws -> NativeCalendarDeviceStatus {
        try await mutate { cookie, account in
            guard account.id == target.accountID else { throw RollappAPIError.signedOut }
            let current = try await api.calendarDeviceConnection(space: target.spaceID, method: "GET",
                cookie: cookie, accountID: account.id).status
            if !current.connected { return current }
            guard current.deviceId == expectedDeviceID else {
                throw RollappAPIError.response(409, "Подключение изменилось. Проверьте устройство и повторите отключение.")
            }
            return try await api.calendarDeviceConnection(space: target.spaceID, method: "DELETE",
                cookie: cookie, accountID: account.id).status
        }
    }

    func savePlanningTask(_ draft: PlanningTaskDraft, id: String?, space: String,
                          expectedAccountID: String? = nil) async throws -> PlanningTask {
        try await mutate { cookie, account in
            guard expectedAccountID == nil || expectedAccountID == account.id else { throw CancellationError() }
            return try await api.savePlanningTask(draft, id: id, space: space,
                                           cookie: cookie, accountID: account.id)
        }
    }

    func updatePlanningSchedule(_ schedule: PlanningCalendarTaskSchedule, expected: PlanningCalendarTaskSchedule,
                                id: String, space: String, expectedAccountID: String) async throws -> PlanningTask {
        try await mutate { cookie, account in
            guard expectedAccountID == account.id else { throw CancellationError() }
            let board = try await api.planningBoard(space: space, calendar: false, cookie: cookie, accountID: account.id)
            guard let task = board.tasks.first(where: { $0.id == id }), task.canReschedule,
                  PlanningCalendarTaskSchedule(task) == expected else {
                throw RollappAPIError.response(409, "Расписание уже изменилось. Откройте событие для редактирования.")
            }
            return try await api.updatePlanningSchedule(schedule, id: id, space: space, cookie: cookie, accountID: account.id)
        }
    }

    func setPlanningTaskCompleted(_ id: String, completed: Bool, occurrence: String?, space: String) async throws -> PlanningTask {
        try await mutate { cookie, account in
            try await api.setPlanningTaskCompleted(id, completed: completed, occurrence: occurrence, space: space,
                                                   cookie: cookie, accountID: account.id)
        }
    }

    func deletePlanningTask(_ id: String, space: String, expectedAccountID: String? = nil) async throws {
        try await mutate { cookie, account in
            guard expectedAccountID == nil || expectedAccountID == account.id else { throw CancellationError() }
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

    private func readAsViewer<T>(_ viewerID: String?, _ action: (HTTPCookie?) async throws -> T) async throws -> T {
        if let viewerID {
            return try await read { cookie, account in
                guard viewerID == account.id else { throw CancellationError() }
                return try await action(cookie)
            }
        }
        if case .signedIn = session { throw CancellationError() }
        let result = try await action(nil)
        try Task.checkCancellation()
        if case .signedIn = session { throw CancellationError() }
        return result
    }

    @discardableResult
    func saveWish(_ draft: WishDraft, id: String?, expectedAccountID: String? = nil) async throws -> RollappWish {
        try await mutate { cookie, account in
            guard expectedAccountID == nil || account.id == expectedAccountID else { throw CancellationError() }
            let wish = try await api.saveWish(draft, id: id, cookie: cookie, accountID: account.id)
            if let index = board?.wishes.firstIndex(where: { $0.id == wish.id }) {
                board?.wishes[index] = wish
            } else {
                board?.wishes.insert(wish, at: 0)
            }
            return wish
        }
    }

    func reserveGiftWish(_ wish: RollappWish, accountID: String, shareToken: String? = nil) async throws -> Bool {
        struct Response: Decodable { let reserved: Bool }
        guard wish.id.range(of: #"^[A-Za-z0-9_-]{1,200}$"#, options: .regularExpression) != nil else {
            throw RollappAPIError.invalidResponse
        }
        let data = try await nativeJSON(path: "/api/wishes/" + wish.id + "/reserve", method: "POST",
                                       object: ["shareToken": shareToken ?? wish.shareToken ?? ""], expectedAccountID: accountID)
        return try JSONDecoder().decode(Response.self, from: data).reserved
    }

    func copyGiftWish(_ wish: RollappWish, accountID: String, shareToken: String? = nil) async throws {
        guard wish.id.range(of: #"^[A-Za-z0-9_-]{1,200}$"#, options: .regularExpression) != nil else {
            throw RollappAPIError.invalidResponse
        }
        let body = try JSONEncoder().encode(["shareToken": shareToken ?? wish.shareToken ?? ""])
        try await mutate { cookie, account in
            guard account.id == accountID else { throw CancellationError() }
            let response = try await api.nativeJSON(path: "/api/wishes/" + wish.id + "/copy", method: "POST", body: body,
                                                    cookie: cookie, accountID: account.id)
            let copied = try JSONDecoder().decode(WishResponse.self, from: response).wish
            if let index = board?.wishes.firstIndex(where: { $0.id == copied.id }) {
                board?.wishes[index] = copied
            } else {
                board?.wishes.insert(copied, at: 0)
            }
        }
    }

    func changeCatalogWish(_ itemID: String, removing wishID: String?, accountID: String) async throws -> NativeCatalogWishChange {
        try await mutate { cookie, account in
            guard account.id == accountID else { throw CancellationError() }
            let method = wishID == nil ? "add" : "remove"
            var fields = ["itemId": itemID]
            if let wishID { fields["wishId"] = wishID }
            let data = try await api.nativeJSON(path: "/api/catalog/items/\(method)", method: "POST",
                                                body: JSONEncoder().encode(fields), cookie: cookie, accountID: account.id)
            if let wishID {
                guard try JSONDecoder().decode(Success.self, from: data).ok else { throw RollappAPIError.invalidResponse }
                board?.wishes.removeAll { $0.id == wishID }
                return .removed
            }
            let saved = try JSONDecoder().decode(CatalogWishResponse.self, from: data)
            let wish = saved.wish
            if let index = board?.wishes.firstIndex(where: { $0.id == wish.id }) {
                board?.wishes[index] = wish
            } else {
                board?.wishes.insert(wish, at: 0)
            }
            return .added(wish.id, created: saved.created == true, restored: saved.restored == true)
        }
    }

    func saveList(_ draft: WishListDraft, id: String?, expectedAccountID: String? = nil) async throws -> WishListInfo {
        try await mutate { cookie, account in
            guard expectedAccountID == nil || account.id == expectedAccountID else { throw CancellationError() }
            let list = try await api.saveList(draft, id: id, cookie: cookie, accountID: account.id)
            if let index = board?.lists.firstIndex(where: { $0.id == list.id }) {
                board?.lists[index] = list
            } else {
                board?.lists.append(list)
            }
            return list
        }
    }

    func deleteList(_ list: WishListInfo, expectedAccountID: String) async throws {
        try await mutate { cookie, account in
            guard account.id == expectedAccountID else { throw CancellationError() }
            guard let current = board, current.lists.count > 1,
                  let latest = current.lists.first(where: { $0.id == list.id }), !latest.isGeneral else {
                throw RollappAPIError.response(409, "Список недоступен для удаления.")
            }
            do {
                let fallback = try await api.deleteList(latest.id, cookie: cookie, accountID: account.id)
                board?.removeList(latest, fallbackID: fallback)
                needsRefresh = true
            } catch let error as RollappAPIError {
                switch error {
                case .unavailable, .invalidResponse, .response(404, _), .response(500...599, _):
                    guard let refreshed = try? await api.wishlist(cookie: cookie, accountID: account.id),
                          !refreshed.lists.contains(where: { $0.id == latest.id }) else { throw error }
                    board = refreshed
                default:
                    throw error
                }
            }
        }
    }

    func changeWishGroup(_ mutation: NativeWishGroupMutation, expectedAccountID: String) async throws {
        let request = try mutation.request()
        try await mutate { cookie, account in
            guard account.id == expectedAccountID else { throw CancellationError() }
            guard let original = board, mutation.canApply(to: original) else {
                throw RollappAPIError.response(409, "Группа или список изменились. Обновите Вишлист и попробуйте ещё раз.")
            }
            do {
                let data = try await api.nativeJSON(path: request.path, method: request.method, body: request.body,
                                                    cookie: cookie, accountID: account.id)
                guard let reply = try? JSONDecoder().decode(NativeWishGroupReply.self, from: data) else {
                    throw RollappAPIError.invalidResponse
                }
                var updated = original
                try updated.applyGroupChange(mutation, reply: reply)
                board = updated
                needsRefresh = true
            } catch let error as RollappAPIError {
                switch error {
                case .unavailable, .invalidResponse, .response(404, _), .response(409, _), .response(500...599, _):
                    guard let refreshed = try? await api.wishlist(cookie: cookie, accountID: account.id) else {
                        throw error
                    }
                    board = refreshed
                    guard mutation.isApplied(to: refreshed, from: original) else { throw error }
                default:
                    throw error
                }
            }
        }
    }

    func reorderWishes(scope: NativeWishOrderScope, sourceID: String, targetID: String, after: Bool,
                       expectedAccountID: String) async throws -> [String] {
        try await mutate { cookie, account in
            guard account.id == expectedAccountID else { throw CancellationError() }
            guard let original = board, scope.matches(original) else {
                throw RollappAPIError.response(409, "Список изменился. Попробуйте переместить карточку ещё раз.")
            }
            let current = original.ownedWishOrder
            guard let order = scope.order(current, moving: sourceID, beside: targetID, after: after), order != current else {
                return current
            }
            do {
                let body = try JSONEncoder().encode(["wishIds": order])
                let data = try await api.nativeJSON(path: "/api/wishes/reorder", method: "PATCH", body: body,
                                                    cookie: cookie, accountID: account.id)
                guard (try? JSONDecoder().decode(Success.self, from: data))?.ok == true else {
                    throw RollappAPIError.invalidResponse
                }
                board?.applyWishOrder(order)
                return order
            } catch let error as RollappAPIError {
                switch error {
                case .unavailable, .invalidResponse, .response(404, _), .response(409, _), .response(500...599, _):
                    guard let latest = try? await api.wishlist(cookie: cookie, accountID: account.id) else { throw error }
                    board = latest
                    guard latest.ownedWishOrder == order else { throw error }
                    return order
                default:
                    throw error
                }
            }
        }
    }

    func updateWishDetails(_ id: String, changes: NativeWishDetailsChanges, accountID: String) async throws -> RollappWish {
        try await mutate { cookie, account in
            guard account.id == accountID else { throw CancellationError() }
            let wish = try await api.updateWishDetails(id, changes: changes, cookie: cookie, accountID: account.id)
            if let index = board?.wishes.firstIndex(where: { $0.id == id }) { board?.wishes[index] = wish }
            if changes.listIds != nil { board?.retireWishFromGroups(id, keeping: wish.listIds ?? []) }
            return wish
        }
    }

    func attachWish(_ id: String, to listID: String, accountID: String) async throws -> RollappWish {
        try await mutate { cookie, account in
            guard account.id == accountID else { throw CancellationError() }
            do {
                let wish = try await api.attachWish(id, to: listID, cookie: cookie, accountID: account.id)
                if let index = board?.wishes.firstIndex(where: { $0.id == id }) { board?.wishes[index] = wish }
                return wish
            } catch let error as RollappAPIError {
                switch error {
                case .unavailable, .invalidResponse, .response(500...599, _):
                    guard let refreshed = try? await api.wishlist(cookie: cookie, accountID: account.id),
                          let confirmed = refreshed.wishes.first(where: { $0.id == id }),
                          confirmed.listIds?.contains(listID) == true else { throw error }
                    board = refreshed
                    return confirmed
                default:
                    throw error
                }
            }
        }
    }

    @discardableResult
    func fulfill(_ wish: RollappWish, expectedAccountID: String? = nil) async throws -> String {
        try await mutate { cookie, account in
            guard expectedAccountID == nil || account.id == expectedAccountID else { throw CancellationError() }
            let status = try await api.fulfill(wish, cookie: cookie, accountID: account.id)
            if let index = board?.wishes.firstIndex(where: { $0.id == wish.id }) {
                board?.wishes[index].status = status
            }
            return status
        }
    }

    func leaveWish(_ id: String, accountID: String) async throws {
        try await mutate { cookie, account in
            guard account.id == accountID else { throw CancellationError() }
            try await api.leaveWish(id, cookie: cookie, accountID: account.id)
            board?.sharedWishes?.removeAll { $0.id == id }
        }
    }

    func deleteWish(_ id: String, expectedAccountID: String? = nil) async throws {
        try await mutate { cookie, account in
            guard expectedAccountID == nil || account.id == expectedAccountID else { throw CancellationError() }
            try await api.deleteWish(id, cookie: cookie, accountID: account.id)
            board?.wishes.removeAll { $0.id == id }
            board?.retireWishFromGroups(id)
        }
    }

    func signOut() async throws {
        try await mutate { cookie, account in
            let previous = try currentCredentials(for: cookie)
            try await api.revokeSession(cookie: cookie, accountID: account.id, saved: previous.saved)
            try api.replaceCredentials(nil, ifCurrent: previous)
            clear()
        }
    }

    private var sessionBusy: RollappAPIError { .response(0, "Дождитесь окончания обновления.") }

    private func finishSessionMutation() {
        isSaving = false
        if needsRefresh { Task { await refresh() } }
    }

    private func mutate<T>(_ action: (HTTPCookie, RollappAccount) async throws -> T) async throws -> T {
        guard !isSaving, !isRefreshing else { throw sessionBusy }
        guard case let .signedIn(account) = session else { throw RollappAPIError.signedOut }
        isSaving = true
        defer { finishSessionMutation() }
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
        clearDocumentDrafts()
        observedCookie = nil
        board = nil
        boardError = nil
        session = .signedOut
    }

    private func clearDocumentDrafts() {
        for draft in documentDrafts.values { draft.stop() }
        documentDrafts.removeAll()
    }
}
