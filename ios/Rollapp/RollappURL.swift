import Foundation

enum RollappURL {
    static let host = "xn--80avakiab.xn--p1ai"
    static let wishlistHost = "xn--b1amal5ag2b." + host
    static let origin = URL(string: "https://\(host)")!
    static let wishlistOrigin = URL(string: "https://\(wishlistHost)")!

    static func page(_ path: String) -> URL { origin.appending(path: path) }

    static func addingQuery(_ items: [URLQueryItem], to url: URL) -> URL? {
        guard var components = URLComponents(url: url, resolvingAgainstBaseURL: false) else { return nil }
        components.queryItems = items
        // Express interprets unescaped plus signs as spaces in query strings.
        components.percentEncodedQuery = components.percentEncodedQuery?.replacingOccurrences(of: "+", with: "%2B")
        return components.url
    }

    static func link(_ value: String?, allowHTTP: Bool = false) -> URL? {
        guard let value = value?.nonempty, (!allowHTTP || URLComponents(string: value)?.scheme != nil),
              let url = URL(string: value, relativeTo: origin)?.absoluteURL,
              url.host != nil, url.user == nil, url.password == nil,
              url.scheme == "https" || (allowHTTP && url.scheme == "http") else { return nil }
        return url
    }
    private static func isWebLink(_ url: URL) -> Bool {
        url.user == nil && url.password == nil && url.host?.isEmpty == false &&
            ["http", "https"].contains(url.scheme?.lowercased() ?? "")
    }

    enum EmailLink {
        case invitation, recovery

        func token(in value: String) -> String? {
            let paths = self == .invitation ? ["/регистрация", "/register"] : ["/новый-пароль", "/reset-password"]
            let keys = self == .invitation ? ["приглашение", "invite"] : ["ключ", "token"]
            guard let url = URL(string: value.trimmingCharacters(in: .whitespacesAndNewlines)),
                  RollappURL.isFirstParty(url), paths.contains(url.path),
                  let fragment = URLComponents(url: url, resolvingAgainstBaseURL: false)?.fragment,
                  let key = keys.first(where: { fragment.hasPrefix($0 + "=") }) else { return nil }
            let token = String(fragment.dropFirst(key.count + 1))
            guard token.utf8.count == 43,
                  token.range(of: #"^[A-Za-z0-9_-]{43}$"#, options: .regularExpression) != nil else { return nil }
            return token
        }
    }

    static func isFirstParty(_ url: URL) -> Bool {
        isStandardHTTPS(url) && url.host?.lowercased() == host
    }

    static func isSharedWishlistLink(_ url: URL) -> Bool {
        isStandardHTTPS(url) && [host, wishlistHost].contains(url.host?.lowercased() ?? "")
    }

    static func isStandardHTTPS(_ url: URL) -> Bool {
        isWebLink(url) && url.scheme?.lowercased() == "https" && (url.port == nil || url.port == 443)
    }
}
