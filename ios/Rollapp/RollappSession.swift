import AuthenticationServices
import CryptoKit
import Foundation
import Security
import UIKit

@MainActor
final class RollappSession: NSObject, ObservableObject, ASWebAuthenticationPresentationContextProviding {
    enum State: Equatable {
        case loading, ready, verifying, unavailable
    }

    @Published private(set) var state = State.loading
    @Published private(set) var problem: String?

    private let api = RollappAPI()
    private let callbackScheme = "rf.rollapp.ios"
    private var authentication: ASWebAuthenticationSession?
    private var pending: Attempt?
    private var hasStarted = false

    func start() {
        guard !hasStarted else { return }
        hasStarted = true
        load()
    }

    func load() {
        authentication?.cancel()
        authentication = nil
        pending = nil
        problem = nil
        state = .loading
        Task { await begin() }
    }

    func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        return scenes.flatMap(\.windows).first(where: \.isKeyWindow) ?? scenes.flatMap(\.windows).first ?? UIWindow()
    }

    private func begin() async {
        do {
            guard try await api.nativeAuthEnabled() else {
                return fail("Нативный вход ещё не включён на сервере Rollapp.")
            }
            let verifier = Self.randomKey(count: 64)
            let attempt = Attempt(state: Self.randomKey(count: 32), verifier: verifier)
            let digest = SHA256.hash(data: Data(verifier.utf8))
            let challenge = Data(digest).base64URL
            guard let url = RollappURL.addingQuery([
                .init(name: "challenge", value: challenge),
                .init(name: "state", value: attempt.state),
                .init(name: "client", value: "release"),
                .init(name: "platform", value: "ios")
            ], to: RollappURL.page("api/auth/android/authorize")) else {
                return fail("Не удалось подготовить защищённый вход.")
            }
            pending = attempt
            let session = ASWebAuthenticationSession(url: url, callbackURLScheme: callbackScheme) { [weak self] url, error in
                Task { @MainActor [weak self] in await self?.complete(url: url, error: error) }
            }
            session.presentationContextProvider = self
            session.prefersEphemeralWebBrowserSession = false
            authentication = session
            state = .ready
            if !session.start() { fail("Не удалось открыть системный вход Яндекс ID.") }
        } catch is CancellationError {
            return
        } catch {
            fail(error.localizedDescription)
        }
    }

    private func complete(url: URL?, error: Error?) async {
        authentication = nil
        if let authenticationError = error as? ASWebAuthenticationSessionError,
           authenticationError.code == .canceledLogin {
            return fail("Вход через Яндекс ID отменён.")
        }
        guard error == nil, let url,
              url.scheme == callbackScheme, url.host == nil, url.path == "/authorize",
              let components = URLComponents(url: url, resolvingAgainstBaseURL: false),
              let code = components.queryItems?.first(where: { $0.name == "code" })?.value,
              let returnedState = components.queryItems?.first(where: { $0.name == "state" })?.value,
              code.range(of: #"^[A-Za-z0-9_-]{43}$"#, options: .regularExpression) != nil,
              let attempt = pending, Self.equal(returnedState, attempt.state) else {
            return fail("Rollapp не смог подтвердить защищённый ответ входа.")
        }
        pending = nil
        state = .loading
        do {
            try await api.exchangeNativeAuth(code: code, verifier: attempt.verifier, platform: "ios")
            state = .verifying
        } catch is CancellationError {
            return
        } catch {
            fail(error.localizedDescription)
        }
    }

    private func fail(_ message: String) {
        pending = nil
        authentication = nil
        problem = message
        state = .unavailable
    }

    private struct Attempt {
        let state: String
        let verifier: String
    }

    private static func randomKey(count: Int) -> String {
        var bytes = [UInt8](repeating: 0, count: count)
        _ = SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes)
        return Data(bytes).base64URL
    }

    private static func equal(_ left: String, _ right: String) -> Bool {
        let left = Array(left.utf8), right = Array(right.utf8)
        guard left.count == right.count else { return false }
        return zip(left, right).reduce(UInt8(0)) { $0 | ($1.0 ^ $1.1) } == 0
    }
}

private extension Data {
    var base64URL: String {
        base64EncodedString().replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
    }
}
