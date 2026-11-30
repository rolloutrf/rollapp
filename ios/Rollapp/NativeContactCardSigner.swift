import SwiftUI

struct NativeContactCardSigner: View {
    let accountID: String
    let previous: Data?
    let revision: Int?
    let export: (Data) -> Void
    let close: () -> Void
    let onWalletRequest: (Bool) -> Void

    @EnvironmentObject private var store: RollappStore
    @State private var session: Session?
    @State private var operation: Task<Void, Never>?
    @State private var recovery = ""
    @State private var preparedInput: String?
    @State private var registration: Registration?
    @State private var error: String?
    @State private var generation = UUID()
    @State private var awaitingRegistrationStatus = false
    @State private var sessionExpired = false

    enum Action: String { case start, status, sign, prepare, register, cancel }

    private struct Session {
        enum Phase: String, Decodable { case pairing, ready, signing, signed, registering, submitted, unknown, failed }

        struct Review: Decodable {
            let id: String
            let address: String
            let owner: String
            let recovery: String
            let hash: String
            let codeHash: String
            let validUntil: Int
            let network: String
            let amount: String

            var isTestnet: Bool { network == "-3" && amount == "50000000" }
        }

        struct Fields: Decodable {
            let id: String
            let phase: Phase
            let revision: Int
            let expiresAt: Int
            let qr: String?
            let address: String?
            let error: String?
            let review: Review?
        }

        let fields: Fields
        let bundle: Data?

        init(_ data: Data) throws {
            fields = try JSONDecoder().decode(Fields.self, from: data)
            let object = try JSONSerialization.jsonObject(with: data) as? [String: Any]
            if let signed = object?["bundle"] as? [String: Any] {
                var encoded = try JSONSerialization.data(withJSONObject: signed, options: [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes])
                encoded.append(0x0A)
                bundle = encoded
            } else {
                bundle = nil
            }
        }
    }

    private struct Registration: Decodable {
        let active: Bool
        let matches: Bool
        let network: String
    }

    private var waitingForWallet: Bool {
        !sessionExpired && (awaitingRegistrationStatus || session?.fields.phase == .registering)
    }
    private var busy: Bool { operation != nil }
    private var polledSession: String? {
        guard !sessionExpired, let fields = session?.fields,
              awaitingRegistrationStatus || [.pairing, .signing, .registering].contains(fields.phase) else { return nil }
        return fields.id
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Divider()
            Text(revision.map { "Обновление визитки · версия \($0 + 1)" } ?? "Подпись TON Testnet")
                .font(RollappStyle.font(18, weight: 600)).accessibilityAddTraits(.isHeader)
            Text("Кошелёк подпишет имя и ссылку. Подписанный JSON содержит также публичный адрес кошелька и подписи.")
                .foregroundStyle(RollappStyle.muted)
            if let session {
                connection(session)
                if let bundle = session.bundle { signedCard(bundle, session: session) }
                if let message = session.fields.error { Text(message).foregroundStyle(.red) }
            } else {
                walletButton("Tonkeeper", id: "tonkeeper")
                walletButton("My Wallet", id: "mytonwallet")
            }
            if busy { ProgressView().accessibilityLabel("Выполняем запрос") }
            if let error { Text(error).foregroundStyle(.red) }
            Button("Закрыть подпись", action: close)
                .buttonStyle(RollappPageActionStyle(stretches: true))
                .disabled(waitingForWallet)
        }
        .font(RollappStyle.font(18))
        .frame(maxWidth: .infinity, alignment: .leading)
        .task(id: polledSession) { await poll() }
        .onChange(of: waitingForWallet, initial: true) { _, waiting in onWalletRequest(waiting) }
        .onDisappear {
            generation = UUID()
            operation?.cancel()
            onWalletRequest(false)
            if let id = session?.fields.id, !waitingForWallet {
                Task { _ = try? await store.nativeContactCardSigning(.cancel, fields: ["id": id], accountID: accountID) }
            }
        }
    }

    private func walletButton(_ name: String, id: String) -> some View {
        Button(name) {
            var body: [String: Any] = ["wallet": id]
            if let previous {
                do { body["previous"] = try JSONSerialization.jsonObject(with: previous) }
                catch { self.error = error.localizedDescription; return }
            }
            submit(.start, fields: body)
        }
        .buttonStyle(RollappPageActionStyle(stretches: true))
        .disabled(busy)
    }

    @ViewBuilder private func connection(_ session: Session) -> some View {
        let fields = session.fields
        if sessionExpired {
            Button("Повторить подключение", action: reset)
                .buttonStyle(RollappPageActionStyle(stretches: true)).disabled(busy)
        } else {
            switch fields.phase {
            case .pairing:
                if let qr = fields.qr, let image = RollappQRCode.image(for: qr, correctionLevel: "M") {
                    Image(uiImage: image).resizable().interpolation(.none).scaledToFit()
                        .padding(20).frame(width: 256, height: 256)
                        .background(.white, in: RoundedRectangle(cornerRadius: 12))
                        .frame(maxWidth: .infinity)
                        .accessibilityLabel("QR подключения Testnet-кошелька")
                    Text("Отсканируйте код в Testnet-кошельке на другом устройстве и подтвердите подключение.")
                }
                Button("Отменить подключение", action: reset)
                    .buttonStyle(RollappPageActionStyle(stretches: true)).disabled(busy)
            case .ready:
                if let address = fields.address { Text("Кошелёк подключён: \(address)").textSelection(.enabled) }
                Button("Подписать визитку") { submit(.sign) }
                    .buttonStyle(RollappPageActionStyle(filled: true, stretches: true)).disabled(busy)
            case .signing:
                Text("Подтвердите подпись в кошельке.")
            case .signed, .registering, .submitted, .unknown:
                EmptyView()
            case .failed:
                Button("Повторить подключение", action: reset)
                    .buttonStyle(RollappPageActionStyle(stretches: true)).disabled(busy)
            }
            if [.ready, .signed].contains(fields.phase), !waitingForWallet {
                Button("Выбрать другой кошелёк", action: reset)
                    .buttonStyle(RollappPageActionStyle(stretches: true)).disabled(busy)
            }
        }
    }

    private func signedCard(_ bundle: Data, session: Session) -> some View {
        let fields = session.fields
        return VStack(alignment: .leading, spacing: 8) {
            Text("Подписано · версия \(fields.revision) · TON Testnet")
                .accessibilityAddTraits(.isHeader)
            Button("Скачать подписанную визитку") { export(bundle) }
                .buttonStyle(RollappPageActionStyle(filled: true, stretches: true))
            if fields.phase == .signed, !waitingForWallet, !sessionExpired {
                TextField("Адрес кошелька восстановления", text: $recovery)
                    .submitLabel(.done)
                    .textInputAutocapitalization(.never).autocorrectionDisabled()
                    .padding(.horizontal, 16).frame(minHeight: RollappStyle.control)
                    .background(RollappStyle.card, in: RoundedRectangle(cornerRadius: 12))
                    .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(RollappStyle.border))
                Button("Подготовить запись") {
                    let input = recovery.trimmingCharacters(in: .whitespacesAndNewlines)
                    submit(.prepare, fields: ["recovery": input], onSuccess: { preparedInput = input; registration = nil })
                }
                .buttonStyle(RollappPageActionStyle(stretches: true))
                .disabled(busy || recovery.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            }
            if let review = fields.review {
                registryReview(review, bundle: bundle, phase: fields.phase)
            }
        }
    }

    private func registryReview(_ review: Session.Review, bundle: Data, phase: Session.Phase) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            if review.isTestnet {
                Text("TON Testnet · 0,05 тестового TON на баланс реестра. Кошелёк отдельно покажет комиссию.")
            }
            Text("Адрес реестра: \(review.address)").textSelection(.enabled)
            Text("Владелец: \(review.owner)").textSelection(.enabled)
            Text("Восстановление: \(review.recovery)").textSelection(.enabled)
            Text("Хэш визитки: \(review.hash)").textSelection(.enabled)
            Text("Хэш кода контракта: \(review.codeHash)").textSelection(.enabled)
            if phase == .signed, !waitingForWallet, !sessionExpired {
                Button("Подтвердить в кошельке") {
                    submit(.register, fields: ["reviewId": review.id])
                }
                .buttonStyle(RollappPageActionStyle(filled: true, stretches: true))
                .disabled(busy || !review.isTestnet || review.validUntil <= Int(Date.now.timeIntervalSince1970)
                          || preparedInput != recovery.trimmingCharacters(in: .whitespacesAndNewlines))
            } else if waitingForWallet {
                Text("Подтвердите запись в кошельке.")
            } else if phase == .submitted, registration?.matches != true {
                Text("Кошелёк отправил запрос. Дождитесь обработки и проверьте запись в сети.")
            }
            Button("Проверить запись в сети") { checkRegistry(bundle, address: review.address) }
                .buttonStyle(RollappPageActionStyle(stretches: true))
                .disabled(busy || waitingForWallet || !review.isTestnet)
            if let registration {
                Text(registration.active && registration.matches
                     ? "Запись подтверждена в TON Testnet: владелец, версия, хэш и код совпадают."
                     : "Запись этой версии пока не подтверждена в TON Testnet.")
            }
        }
    }

    private func submit(_ action: Action, fields: [String: Any] = [:], onSuccess: (() -> Void)? = nil) {
        guard !busy else { return }
        let version = UUID()
        generation = version
        var body = fields
        if let id = session?.fields.id { body["id"] = id }
        if action == .register { awaitingRegistrationStatus = true }
        error = nil
        operation = Task {
            defer { if generation == version { operation = nil } }
            do {
                let data = try await store.nativeContactCardSigning(action, fields: body, accountID: accountID)
                try Task.checkCancellation()
                guard generation == version else { return }
                session = try Session(data)
                awaitingRegistrationStatus = false
                onSuccess?()
            } catch is CancellationError {
                return
            } catch {
                guard generation == version else { return }
                self.error = Self.message(error)
                if action == .sign, let id = session?.fields.id,
                   let data = try? await store.nativeContactCardSigning(.status, fields: ["id": id], accountID: accountID),
                   generation == version, !Task.isCancelled {
                    session = (try? Session(data)) ?? session
                }
            }
        }
    }

    private func poll() async {
        guard let id = polledSession else { return }
        var unreachableSince: ContinuousClock.Instant?
        while !Task.isCancelled, polledSession == id {
            do { try await Task.sleep(for: .seconds(3)) }
            catch { return }
            guard !busy, polledSession == id else { continue }
            let version = generation
            do {
                let data = try await store.nativeContactCardSigning(.status, fields: ["id": id], accountID: accountID)
                try Task.checkCancellation()
                guard generation == version else { continue }
                session = try Session(data)
                awaitingRegistrationStatus = false
                unreachableSince = nil
                error = nil
            } catch is CancellationError {
                return
            } catch {
                guard generation == version, !Task.isCancelled else { continue }
                self.error = Self.message(error)
                if waitingForWallet {
                    unreachableSince = unreachableSince ?? .now
                    if let unreachableSince, unreachableSince.duration(to: .now) >= .seconds(30) {
                        expireSession()
                        return
                    }
                }
                if case RollappAPIError.response(409, _) = error {
                    expireSession()
                    return
                }
                if let deadline = session?.fields.expiresAt, deadline <= Int(Date.now.timeIntervalSince1970) {
                    expireSession()
                    return
                }
            }
        }
    }

    private func expireSession() {
        if waitingForWallet {
            error = "Ответ кошелька не получен. Проверьте запись в сети перед новым запросом."
        }
        sessionExpired = true
        awaitingRegistrationStatus = false
    }

    private func reset() {
        guard !busy, let id = session?.fields.id else { return }
        let version = UUID()
        generation = version
        operation = Task {
            defer { if generation == version { operation = nil } }
            do {
                _ = try await store.nativeContactCardSigning(.cancel, fields: ["id": id], accountID: accountID)
            } catch RollappAPIError.response(409, _) {
                if waitingForWallet { return }
            } catch {
                if generation == version { self.error = Self.message(error) }
                return
            }
            guard generation == version, !Task.isCancelled else { return }
            session = nil
            sessionExpired = false
            awaitingRegistrationStatus = false
            registration = nil
            recovery = ""
            preparedInput = nil
            error = nil
        }
    }

    private func checkRegistry(_ bundle: Data, address: String) {
        guard !busy else { return }
        let version = generation
        error = nil
        operation = Task {
            defer { if generation == version { operation = nil } }
            do {
                let signed = try JSONSerialization.jsonObject(with: bundle)
                let body = try JSONSerialization.data(withJSONObject: ["address": address, "bundle": signed])
                let data = try await store.checkNativeSignedContactCard(body, registry: true)
                try Task.checkCancellation()
                guard generation == version else { return }
                let response = try JSONDecoder().decode(Registration.self, from: data)
                guard response.network == "-3" else { throw RollappAPIError.invalidResponse }
                registration = response
            } catch is CancellationError {
                return
            } catch {
                if generation == version { self.error = Self.message(error) }
            }
        }
    }

    private static func message(_ error: Error) -> String {
        if case RollappAPIError.response(404, _) = error {
            return "Подпись из приложения станет доступна после обновления сервера Rollapp."
        }
        return error.localizedDescription
    }
}
