import AppKit
import AuthenticationServices
import CryptoKit
import Foundation
import Security
import SwiftUI

private enum RollappNative {
    static let host = "xn--80avakiab.xn--p1ai"
    static let origin = URL(string: "https://\(host)")!
    static let callbackScheme = "rf.rollapp.desktop"

    static func url(_ path: String) -> URL? {
        guard path.hasPrefix("/api/"), !path.contains("#"),
              let url = URL(string: path, relativeTo: origin)?.absoluteURL,
              url.scheme == "https", url.host == host, url.user == nil, url.password == nil else { return nil }
        return url
    }

    static func query(_ items: [URLQueryItem], to url: URL) -> URL? {
        guard var components = URLComponents(url: url, resolvingAgainstBaseURL: false) else { return nil }
        components.queryItems = items
        components.percentEncodedQuery = components.percentEncodedQuery?.replacingOccurrences(of: "+", with: "%2B")
        return components.url
    }
}

struct NativeAccount: Decodable, Identifiable {
    let id: String
    let name: String
    let username: String
    let memberNumber: String?
}

private struct AccountResponse: Decodable { let user: NativeAccount? }
private struct ErrorResponse: Decodable { let error: String? }
private struct MacPlanningTaskResponse: Decodable { let task: MacPlanningTask }
private struct MacPlanningCompletion: Encodable { let completed: Bool }

struct NativePage: Identifiable, Hashable {
    let title: String
    let symbol: String
    let endpoint: String
    let collection: String?
    let intro: String
    var id: String { endpoint }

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
    private let account = "session"

    func cookie() -> HTTPCookie? {
        var request = base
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
        SecItemDelete(base as CFDictionary)
        var insert = base
        insert[kSecValueData as String] = Data(parts[1].utf8)
        insert[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        return SecItemAdd(insert as CFDictionary, nil) == errSecSuccess
    }

    func clear() { SecItemDelete(base as CFDictionary) }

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
        let (data, response) = try await get("/api/auth/android/config", cookie: nil, account: nil)
        guard response.statusCode == 200,
              let object = try JSONSerialization.jsonObject(with: data) as? [String: Any],
              let enabled = object["enabled"] as? Bool else { throw NativeFailure.invalidResponse }
        return enabled
    }

    func exchange(code: String, verifier: String) async throws {
        guard let url = RollappNative.url("/api/auth/android/exchange") else { throw NativeFailure.invalidResponse }
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.httpBody = try JSONSerialization.data(withJSONObject: [
            "code": code, "verifier": verifier, "platform": "macos"
        ])
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue(RollappNative.origin.absoluteString, forHTTPHeaderField: "Origin")
        let (data, response) = try await send(request)
        guard (200..<300).contains(response.statusCode) else { throw failure(response, data) }
        guard let header = response.value(forHTTPHeaderField: "Set-Cookie"), vault.store(header) else {
            throw NativeFailure.invalidResponse
        }
    }

    func account(cookie: HTTPCookie) async throws -> NativeAccount? {
        let (data, response) = try await get("/api/me", cookie: cookie, account: nil)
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
final class NativeStore: NSObject, ObservableObject, ASWebAuthenticationPresentationContextProviding {
    enum SessionState { case checking, signedOut, signedIn(NativeAccount), failed(String) }
    enum ContentState { case loading, ready([NativeEntry]), failed(String) }

    @Published var session = SessionState.checking
    @Published var content = ContentState.loading
    @Published var selected = NativePage.pages[0]
    @Published var authorizing = false
    @Published var operationError: String?

    private let api = NativeAPI()
    private var authentication: ASWebAuthenticationSession?
    private var attempt: (state: String, verifier: String)?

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
        Task {
            do {
                guard try await api.authEnabled() else { throw NativeFailure.response(404, "Нативный вход не включён на сервере.") }
                let verifier = Self.randomKey(64)
                let pending = (state: Self.randomKey(32), verifier: verifier)
                let challenge = Data(SHA256.hash(data: Data(verifier.utf8))).base64URL
                guard let base = RollappNative.url("/api/auth/android/authorize"),
                      let url = RollappNative.query([
                        .init(name: "challenge", value: challenge), .init(name: "state", value: pending.state),
                        .init(name: "client", value: "release"), .init(name: "platform", value: "macos")
                      ], to: base) else { throw NativeFailure.invalidResponse }
                attempt = pending
                let session = ASWebAuthenticationSession(url: url, callbackURLScheme: RollappNative.callbackScheme) { [weak self] url, error in
                    Task { @MainActor [weak self] in await self?.complete(url, error: error) }
                }
                session.presentationContextProvider = self
                session.prefersEphemeralWebBrowserSession = false
                authentication = session
                if !session.start() { throw NativeFailure.response(0, "Не удалось открыть системный вход.") }
            } catch {
                authorizing = false
                operationError = error.localizedDescription
            }
        }
    }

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

    func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        NSApp.keyWindow ?? NSApp.windows.first ?? NSWindow()
    }

    private func complete(_ url: URL?, error: Error?) async {
        authentication = nil
        defer { authorizing = false }
        if let authError = error as? ASWebAuthenticationSessionError, authError.code == .canceledLogin {
            operationError = "Вход через Яндекс ID отменён."; return
        }
        guard error == nil, let url, url.scheme == RollappNative.callbackScheme, url.host == nil,
              url.path == "/authorize", let components = URLComponents(url: url, resolvingAgainstBaseURL: false),
              let code = components.queryItems?.first(where: { $0.name == "code" })?.value,
              let state = components.queryItems?.first(where: { $0.name == "state" })?.value,
              code.range(of: #"^[A-Za-z0-9_-]{43}$"#, options: .regularExpression) != nil,
              let pending = attempt, Self.equal(state, pending.state) else {
            operationError = "Rollapp не смог подтвердить ответ входа."; return
        }
        attempt = nil
        do { try await api.exchange(code: code, verifier: pending.verifier); await refresh() }
        catch { operationError = error.localizedDescription }
    }

    private func open(_ page: NativePage, account: NativeAccount, cookie: HTTPCookie) async {
        if page.endpoint.hasPrefix("/api/planning/tasks") {
            content = .loading
            return
        }
        content = .loading
        do {
            let data = try await api.data(page: page, cookie: cookie, account: account)
            try Task.checkCancellation()
            content = .ready(try Self.parse(data, page: page))
        } catch is CancellationError {
            return
        } catch {
            content = .failed(error.localizedDescription)
        }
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
            return NativeEntry(id: id,
                title: string(row, ["title", "name", "itemTitle", "brand", "username"]) ?? "Запись \(index + 1)",
                caption: string(row, ["dueOn", "workoutOn", "provider", "status", "username", "createdAt"]),
                detail: string(row, ["description", "notes", "bio", "content", "fulfillmentTerms"]))
        }
    }

    private static func string(_ row: [String: Any], _ keys: [String]) -> String? {
        keys.compactMap { row[$0] as? String }.first { !$0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
    }

    private static func randomKey(_ count: Int) -> String {
        var bytes = [UInt8](repeating: 0, count: count)
        _ = SecRandomCopyBytes(kSecRandomDefault, count, &bytes)
        return Data(bytes).base64URL
    }

    private static func equal(_ left: String, _ right: String) -> Bool {
        let left = Array(left.utf8), right = Array(right.utf8)
        guard left.count == right.count else { return false }
        return zip(left, right).reduce(UInt8(0)) { $0 | ($1.0 ^ $1.1) } == 0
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
    @StateObject private var store = NativeStore()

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
            }
        }
        .frame(minWidth: 720, minHeight: 520)
        .task { await store.refresh() }
        .alert("Rollapp", isPresented: Binding(get: { store.operationError != nil }, set: { if !$0 { store.operationError = nil } })) {
            Button("Закрыть") { store.operationError = nil }
        } message: { Text(store.operationError ?? "") }
    }

    private var signIn: some View {
        VStack(spacing: 18) {
            Image(systemName: "gift.fill").font(.system(size: 48)).foregroundStyle(.orange)
            Text("Rollapp").font(.system(size: 34, weight: .bold))
            Text("Войдите, чтобы открыть личные данные в нативном приложении.").foregroundStyle(.secondary)
            Button(store.authorizing ? "Открываем Яндекс ID…" : "Войти через Яндекс ID", action: store.signIn)
                .buttonStyle(.borderedProminent).controlSize(.large).disabled(store.authorizing)
        }
        .padding(40)
    }

    private func application(_ account: NativeAccount) -> some View {
        HStack(spacing: 0) {
            VStack(alignment: .leading, spacing: 8) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(account.name).font(.headline)
                    Text("@\(account.username)").foregroundStyle(.secondary)
                }.padding(.horizontal, 10).padding(.bottom, 8)
                ForEach(NativePage.pages) { page in
                    Button { store.select(page) } label: {
                        Label(page.title, systemImage: page.symbol).frame(maxWidth: .infinity, alignment: .leading)
                            .padding(.horizontal, 10).frame(height: 38)
                            .background(store.selected == page ? Color.accentColor.opacity(0.16) : .clear,
                                        in: RoundedRectangle(cornerRadius: 9))
                    }.buttonStyle(.plain)
                }
                Spacer()
                Button("Выйти", action: store.signOut).buttonStyle(.plain).foregroundStyle(.secondary).padding(10)
            }
            .padding(12).frame(width: 230).background(.thinMaterial)
            Divider()
            content
        }
    }

    private var content: some View {
        Group {
            if store.selected.endpoint.hasPrefix("/api/planning/tasks") {
                MacPlanningView(store: store)
            } else {
                collectionContent
            }
        }
    }

    private var collectionContent: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 12) {
                Text(store.selected.title).font(.system(size: 30, weight: .bold))
                Text(store.selected.intro).font(.title3).foregroundStyle(.secondary).padding(.bottom, 8)
                switch store.content {
                case .loading:
                    ProgressView().frame(maxWidth: .infinity).padding(48)
                case let .failed(message):
                    failure(message)
                case let .ready(entries):
                    if entries.isEmpty {
                        NativePlaceholder(title: "Здесь пока ничего нет", symbol: store.selected.symbol)
                            .frame(maxWidth: .infinity).padding(48)
                    } else {
                        ForEach(entries) { entry in
                            VStack(alignment: .leading, spacing: 5) {
                                Text(entry.title).font(.title3.weight(.semibold))
                                if let caption = entry.caption, !caption.isEmpty { Text(caption).foregroundStyle(.secondary) }
                                if let detail = entry.detail, !detail.isEmpty { Text(detail).textSelection(.enabled) }
                            }
                            .frame(maxWidth: .infinity, alignment: .leading).padding(16)
                            .background(Color(nsColor: .controlBackgroundColor), in: RoundedRectangle(cornerRadius: 14))
                        }
                    }
                }
            }
            .frame(maxWidth: 760, alignment: .leading).padding(28).frame(maxWidth: .infinity)
        }
    }

    private func failure(_ message: String) -> some View {
        NativePlaceholder(title: "Не удалось открыть данные", symbol: "wifi.exclamationmark", detail: message) {
            Button("Повторить") { Task { await store.refresh() } }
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
