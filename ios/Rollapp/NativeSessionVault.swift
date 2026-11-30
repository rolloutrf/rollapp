import Foundation
import Security

struct NativeSavedAccount: Decodable, Identifiable {
    let id: String
    let username: String
    let name: String
    let avatarUrl: String?
    let accountType: String
    let active: Bool
}

struct NativeAccountList: Decodable {
    let accounts: [NativeSavedAccount]
    let maxAccounts: Int
}

struct NativeSessionCredentials: Codable, Equatable {
    struct Saved: Codable, Equatable {
        let id: String
        let token: String
    }

    static let accountLimit = 5
    var active: String
    var saved: [Saved] = []

    var cookie: HTTPCookie? { Self.cookie(for: active) }

    static func cookie(for token: String) -> HTTPCookie? {
        guard token.utf8.count == 43,
              token.utf8.allSatisfy({ (65...90).contains($0) || (97...122).contains($0)
                  || (48...57).contains($0) || $0 == 45 || $0 == 95 }) else { return nil }
        return HTTPCookie(properties: [
            .name: "__Secure-rollapp-session", .value: token, .domain: RollappURL.host,
            .path: "/", .secure: true
        ])
    }

    var isValid: Bool {
        cookie != nil && saved.count < Self.accountLimit &&
            Set(saved.map(\.id)).count == saved.count &&
            Set(saved.map(\.token) + [active]).count == saved.count + 1 &&
            saved.allSatisfy { !$0.id.isEmpty && Self.cookie(for: $0.token) != nil }
    }
}

@MainActor
final class NativeSessionVault {
    private let baseQuery: [String: Any] = [
        kSecClass as String: kSecClassGenericPassword,
        kSecAttrService as String: "rf.rollapp.ios.native-session",
        kSecAttrAccount as String: "session"
    ]

    func read() throws -> NativeSessionCredentials? {
        var query = baseQuery
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        var result: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &result)
        if status == errSecItemNotFound { return nil }
        guard status == errSecSuccess, let data = result as? Data else { throw storageError }
        if let credentials = try? JSONDecoder().decode(NativeSessionCredentials.self, from: data),
           credentials.isValid { return credentials }
        if let token = String(data: data, encoding: .utf8), NativeSessionCredentials.cookie(for: token) != nil {
            return NativeSessionCredentials(active: token)
        }
        throw storageError
    }

    func replace(_ credentials: NativeSessionCredentials?, ifCurrent expected: NativeSessionCredentials?) throws {
        guard try read() == expected else {
            throw RollappAPIError.response(409, "Сессия изменилась. Попробуйте ещё раз.")
        }
        guard let credentials else {
            let status = SecItemDelete(baseQuery as CFDictionary)
            guard status == errSecSuccess || status == errSecItemNotFound else { throw storageError }
            return
        }
        guard credentials.isValid else { throw RollappAPIError.invalidResponse }
        let attributes = [kSecValueData as String: try JSONEncoder().encode(credentials)]
        let status = SecItemUpdate(baseQuery as CFDictionary, attributes as CFDictionary)
        if status == errSecItemNotFound {
            var insert = baseQuery
            insert[kSecValueData as String] = attributes[kSecValueData as String]
            insert[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
            guard SecItemAdd(insert as CFDictionary, nil) == errSecSuccess else { throw storageError }
        } else if status != errSecSuccess {
            throw storageError
        }
    }

    private var storageError: RollappAPIError {
        .response(0, "Не удалось открыть защищённое хранилище Rollapp на этом устройстве.")
    }
}
