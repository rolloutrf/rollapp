import SwiftUI
import UniformTypeIdentifiers

struct NativeSignedContactCardVerifier: View {
    @EnvironmentObject private var store: RollappStore
    let updateURL: String?
    let onUpdate: (Data, Int) -> Void
    @State private var importing = false
    @State private var checking: Task<Void, Never>?
    @State private var busy: Check?
    @State private var error: String?
    @State private var result: SignedCard?
    @State private var registry: RegistryResult?

    private enum Check: String {
        case signature = "verify"
        case registry = "registry/check"

        var label: String { self == .signature ? "Проверяем подпись…" : "Проверяем реестр…" }
    }

    private struct Verification: Decodable {
        struct Card: Decodable { let name: String; let url: String? }
        struct Registry: Decodable { let address: String }

        let valid: Bool
        let network: String
        let address: String
        let domain: String
        let revision: Int
        let card: Card
        let registry: Registry?
    }

    private struct SignedCard {
        let bundle: Data
        let verification: Verification
    }

    private struct RegistryResult: Decodable {
        let active: Bool
        let matches: Bool
        let network: String
    }

    private enum ImportProblem: LocalizedError {
        case unreadable, large, invalid

        var errorDescription: String? {
            switch self {
            case .unreadable: "Не удалось прочитать JSON визитки"
            case .large: "Файл должен быть не больше 64 КБ"
            case .invalid: "Неверный формат подписанной визитки"
            }
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Button("Проверить файл") { importing = true }
                .buttonStyle(RollappPageActionStyle(stretches: true))
                .disabled(busy != nil)
            if let busy {
                HStack(spacing: 8) {
                    ProgressView()
                    Text(busy.label)
                }
            }
            if let error { Text(error).foregroundStyle(.red) }
            if let result { summary(result) }
        }
        .font(RollappStyle.font(18))
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Проверка подписанной визитки")
        .fileImporter(isPresented: $importing, allowedContentTypes: [.json], onCompletion: importFile)
        .onDisappear {
            checking?.cancel()
            checking = nil
            busy = nil
        }
    }

    private func summary(_ value: SignedCard) -> some View {
        let verification = value.verification
        return VStack(alignment: .leading, spacing: 8) {
            Text("Подпись файла действительна · версия \(verification.revision) · TON Testnet")
            Text(verification.card.name).font(RollappStyle.font(18, weight: 600))
            Text("Кошелёк: \(verification.address)").textSelection(.enabled)
            Text("Домен подписи: \(verification.domain)").textSelection(.enabled)
            Text("Подпись подтверждает контроль кошелька на момент подписания. Личность человека и текущее состояние реестра проверяются отдельно.")
                .foregroundStyle(RollappStyle.muted)
            if let locator = verification.registry {
                Button("Проверить реестр Testnet") { checkRegistry(value, address: locator.address) }
                    .buttonStyle(RollappPageActionStyle(stretches: true))
                    .disabled(busy != nil)
            }
            if let updateURL, verification.card.url == updateURL {
                Button("Подписать обновление") { onUpdate(value.bundle, verification.revision) }
                    .buttonStyle(RollappPageActionStyle(stretches: true))
                    .disabled(busy != nil)
            }
            if let registry {
                Text(registry.active && registry.matches
                     ? "Файл совпадает с текущей записью в TON Testnet."
                     : "Файл не подтверждён текущей записью в TON Testnet.")
            }
        }
        .fixedSize(horizontal: false, vertical: true)
    }

    private func importFile(_ selection: Result<URL, Error>) {
        guard busy == nil else { return }
        do {
            let url = try selection.get()
            error = nil
            result = nil
            registry = nil
            let bundle = try Self.readBundle(url)
            try run(.signature, bundle: bundle) { data in
                let response = try JSONDecoder().decode(Verification.self, from: data)
                guard response.valid, response.network == "-3", response.revision > 0 else {
                    throw ImportProblem.invalid
                }
                result = SignedCard(bundle: bundle, verification: response)
                AccessibilityNotification.Announcement("Подпись файла действительна").post()
            }
        } catch let failure as CocoaError where failure.code == .userCancelled {
            return
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func checkRegistry(_ value: SignedCard, address: String) {
        guard busy == nil else { return }
        registry = nil
        do {
            try run(.registry, bundle: value.bundle, address: address) { data in
                let response = try JSONDecoder().decode(RegistryResult.self, from: data)
                guard response.network == "-3" else { throw ImportProblem.invalid }
                registry = response
            }
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func run(_ operation: Check, bundle: Data, address: String? = nil,
                     receive: @escaping (Data) throws -> Void) throws {
        let document = try JSONSerialization.jsonObject(with: bundle)
        var request: [String: Any] = ["bundle": document]
        if let address { request["address"] = address }
        let body = try JSONSerialization.data(withJSONObject: request)
        guard body.count <= 65_536 else { throw ImportProblem.large }
        error = nil
        busy = operation
        checking = Task {
            defer {
                if !Task.isCancelled {
                    busy = nil
                    checking = nil
                }
            }
            do {
                let data = try await store.checkNativeSignedContactCard(body, registry: operation == .registry)
                try Task.checkCancellation()
                try receive(data)
            } catch is CancellationError {
                return
            } catch {
                if !Task.isCancelled { self.error = error.localizedDescription }
            }
        }
    }

    private static func readBundle(_ url: URL) throws -> Data {
        let accessing = url.startAccessingSecurityScopedResource()
        defer { if accessing { url.stopAccessingSecurityScopedResource() } }
        let file = try FileHandle(forReadingFrom: url)
        defer { try? file.close() }
        guard let data = try file.read(upToCount: 65_537), !data.isEmpty else { throw ImportProblem.unreadable }
        guard data.count <= 65_536 else { throw ImportProblem.large }
        guard let json = try? JSONSerialization.jsonObject(with: data) else { throw ImportProblem.unreadable }
        guard let bundle = json as? [String: Any],
              bundle["format"] as? String == "rollapp-signed-contact-card", bundle["version"] as? Int == 1,
              ["claim", "wallet", "proof", "signedData"].allSatisfy({ bundle[$0] is [String: Any] }),
              Set(bundle.keys).isSubset(of: ["format", "version", "claim", "wallet", "proof", "signedData", "registry"]) else {
            throw ImportProblem.invalid
        }
        return data
    }
}
