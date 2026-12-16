import CryptoKit
import Foundation
import Security
import SwiftUI

@MainActor
final class RollappSession: ObservableObject {
    enum State: Equatable {
        case loading, pairing, verifying, unavailable
    }

    @Published private(set) var state = State.loading
    @Published private(set) var pairing: NativeDevicePairing?
    @Published private(set) var problem: String?
    private(set) var confirmedCookie: HTTPCookie?

    private let api = RollappAPI()
    private var operation: Task<Void, Never>?
    private var hasStarted = false

    deinit { operation?.cancel() }

    func start() {
        guard !hasStarted else { return }
        hasStarted = true
        load()
    }

    func cancel() {
        operation?.cancel()
        operation = nil
        pairing = nil
        confirmedCookie = nil
        hasStarted = false
    }

    func load() {
        operation?.cancel()
        pairing = nil
        confirmedCookie = nil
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
                if let cookie = try await api.exchangeNativeDeviceAuth(attempt: created.attempt, verifier: verifier) {
                    try Task.checkCancellation()
                    confirmedCookie = cookie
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

    func clearConfirmation() { confirmedCookie = nil }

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

struct NativeDeviceApprovalScreen: View {
    @EnvironmentObject private var store: RollappStore
    @State private var code = ""
    @State private var enabled: Bool?
    @State private var submitting = false
    @State private var approved = false
    @State private var error: String?

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                Text("Откройте Rollapp на iPhone или iPad и введите показанный там одноразовый код.")
                if enabled == nil {
                    ProgressView("Проверяем доступность подключения…")
                } else if enabled == false {
                    Text("Подключение нативного приложения пока не включено на сервере.")
                        .foregroundStyle(RollappStyle.muted)
                }
                Text("Код подключения").font(RollappStyle.font(16, weight: 600))
                TextField("XXXX-XXXX-XXXX", text: $code)
                    .textInputAutocapitalization(.characters)
                    .autocorrectionDisabled()
                    .textContentType(.oneTimeCode)
                    .accessibilityLabel("Код подключения")
                    .padding(.horizontal, 16)
                    .frame(minHeight: RollappStyle.control)
                    .background(RollappStyle.card, in: RoundedRectangle(cornerRadius: 10))
                    .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(RollappStyle.border))
                    .disabled(enabled != true || submitting)
                    .onChange(of: code) { _, value in
                        code = String(value.uppercased().filter { "23456789ABCDEFGHJKMNPQRSTUVWXYZ".contains($0) }.prefix(12))
                        if !value.isEmpty { approved = false }
                    }
                Text("Код действует десять минут и подходит только для одной попытки входа.")
                    .font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
                if approved { Text("Устройство подтверждено. Rollapp завершит вход автоматически.") }
            }
            .font(RollappStyle.font(18))
            .foregroundStyle(RollappStyle.foreground)
            .frame(maxWidth: 576, alignment: .leading)
            .padding(16)
            .frame(maxWidth: .infinity)
        }
        .safeAreaInset(edge: .bottom, spacing: 0) {
            RollappSheetFooter(maximumWidth: 576) {
                Button(submitting ? "Подтверждаем…" : "Подтвердить подключение") { Task { await approve() } }
                    .buttonStyle(RollappPageActionStyle(filled: true, stretches: true))
                    .disabled(code.count != 12 || enabled != true || submitting || store.isSaving || store.isRefreshing)
            }
        }
        .background(RollappStyle.background.ignoresSafeArea())
        .navigationTitle("Приложение iPhone")
        .navigationBarTitleDisplayMode(.inline)
        .task { enabled = (try? await RollappAPI().nativeDeviceAuthEnabled()) ?? false }
        .rollappError($error)
    }

    private func approve() async {
        guard !submitting, code.count == 12, enabled == true else { return }
        submitting = true
        defer { submitting = false }
        do {
            _ = try await store.nativeJSON(path: "/api/auth/native-device/approve", method: "POST", object: ["code": code])
            code = ""
            approved = true
        } catch {
            self.error = error.localizedDescription
        }
    }
}

private extension Data {
    var base64URL: String {
        base64EncodedString().replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
    }
}
