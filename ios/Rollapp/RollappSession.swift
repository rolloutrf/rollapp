import CryptoKit
import Foundation
import Security

@MainActor
final class RollappSession: ObservableObject {
    enum State: Equatable {
        case loading, pairing, verifying, unavailable
    }

    @Published private(set) var state = State.loading
    @Published private(set) var pairing: NativeDevicePairing?
    @Published private(set) var problem: String?

    private let api = RollappAPI()
    private var operation: Task<Void, Never>?
    private var hasStarted = false

    deinit { operation?.cancel() }

    func start() {
        guard !hasStarted else { return }
        hasStarted = true
        load()
    }

    func load() {
        operation?.cancel()
        pairing = nil
        problem = nil
        state = .loading
        operation = Task { await begin() }
    }

    private func begin() async {
        do {
            guard try await api.nativeDeviceAuthEnabled() else {
                return fail("Подключение устройства ещё не включено на сервере Rollapp.")
            }
            let verifier = Self.randomKey(count: 64)
            let challenge = Data(SHA256.hash(data: Data(verifier.utf8))).base64URL
            let created = try await api.startNativeDeviceAuth(challenge: challenge)
            try Task.checkCancellation()
            pairing = created
            state = .pairing

            let expiresAt = ISO8601DateFormatter().date(from: created.expiresAt)
                ?? Date().addingTimeInterval(10 * 60)
            while Date() < expiresAt {
                try await Task.sleep(for: .seconds(2))
                try Task.checkCancellation()
                if try await api.exchangeNativeDeviceAuth(attempt: created.attempt, verifier: verifier) {
                    pairing = nil
                    state = .verifying
                    return
                }
            }
            fail("Код подключения истёк. Получите новый код и повторите попытку.")
        } catch is CancellationError {
            return
        } catch {
            fail(error.localizedDescription)
        }
    }

    private func fail(_ message: String) {
        pairing = nil
        problem = message
        state = .unavailable
    }

    private static func randomKey(count: Int) -> String {
        var bytes = [UInt8](repeating: 0, count: count)
        guard SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes) == errSecSuccess else {
            return UUID().uuidString.replacingOccurrences(of: "-", with: "")
                + UUID().uuidString.replacingOccurrences(of: "-", with: "")
        }
        return Data(bytes).base64URL
    }
}

private extension Data {
    var base64URL: String {
        base64EncodedString().replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
    }
}
