import Foundation

struct NativeContactCard {
    enum Format { case vCard, json }

    private static let platformLabel = "роллапп.рф"
    private static let sphereLabels = [
        "xn--d1achcybhyfe5cwd": "идентичность", "xn--b1adef0ban2h": "здоровье",
        "xn--80aaos5ab6f": "карьера", "xn--80aabfqjj3bddt": "образование", "xn--b1amal5ag2b": "вишлист",
    ]
    private static let segmentCharacters = CharacterSet(charactersIn: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_.!~*'()")
    private static let displayReserved = CharacterSet(charactersIn: ";/?:@&=+$,#")
    private static let filenameCharacters = CharacterSet(charactersIn: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-")

    let name: String
    let username: String
    let address: String
    let url: URL
    let displayURL: String

    init?(name: String, username: String, profileSlug: String?, origin: URL = RollappURL.origin) {
        let handle = username.trimmingCharacters(in: .whitespacesAndNewlines)
        let title = name.trimmingCharacters(in: .whitespacesAndNewlines)
        let address = profileSlug.flatMap { $0.isEmpty ? nil : $0 } ?? username
        guard !handle.isEmpty, !address.isEmpty, address != ".", address != "..",
              let host = origin.host?.lowercased(), let displayHost = Self.displayHost(host),
              origin.scheme?.lowercased() == "https", origin.user == nil, origin.password == nil,
              origin.port == nil || origin.port == 443,
              let segment = address.addingPercentEncoding(withAllowedCharacters: Self.segmentCharacters),
              let url = URL(string: "https://\(host)/\(segment)") else { return nil }
        self.name = title.isEmpty ? handle : title
        self.username = handle
        self.address = address
        self.url = url
        let displaySegment = address.unicodeScalars.map { scalar in
            let value = String(scalar)
            return Self.displayReserved.contains(scalar) ? (value.addingPercentEncoding(withAllowedCharacters: Self.segmentCharacters) ?? value) : value
        }.joined()
        displayURL = "https://\(displayHost)/\(displaySegment)"
    }

    var filenameBase: String {
        let value = username.utf16.prefix(80).map { unit in
            if let scalar = Unicode.Scalar(unit), Self.filenameCharacters.contains(scalar) { return unit }
            return UInt16(95)
        }
        return value.isEmpty ? "contact" : String(decoding: value, as: UTF16.self)
    }

    func data(for format: Format) throws -> Data {
        switch format {
        case .json:
            var data = try JSONSerialization.data(withJSONObject: [
                "format": "rollapp-contact-card", "version": 1, "name": name, "username": username,
                "url": url.absoluteString,
            ], options: [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes])
            data.append(0x0A)
            return data
        case .vCard:
            let lines = ["BEGIN:VCARD", "VERSION:4.0", "FN:\(Self.escapedVCardText(name))",
                         "NICKNAME:\(Self.escapedVCardText(username))", "URL:\(url.absoluteString)", "END:VCARD"]
            return Data((lines.map(Self.foldVCardLine).joined(separator: "\r\n") + "\r\n").utf8)
        }
    }

    private static func displayHost(_ host: String) -> String? {
        if host == RollappURL.host { return platformLabel }
        let suffix = "." + RollappURL.host
        guard host.hasSuffix(suffix), let sphere = sphereLabels[String(host.dropLast(suffix.count))] else { return nil }
        return sphere + "." + platformLabel
    }

    private static func escapedVCardText(_ text: String) -> String {
        text.replacingOccurrences(of: "\\", with: "\\\\")
            .replacingOccurrences(of: "\r\n", with: "\\n")
            .replacingOccurrences(of: "\r", with: "\\n")
            .replacingOccurrences(of: "\n", with: "\\n")
            .replacingOccurrences(of: ";", with: "\\;")
            .replacingOccurrences(of: ",", with: "\\,")
    }

    private static func foldVCardLine(_ text: String) -> String {
        var line = ""
        var bytes = 0
        for scalar in text.unicodeScalars {
            let size = String(scalar).utf8.count
            if bytes + size > 75 {
                line += "\r\n "
                bytes = 1
            }
            line.unicodeScalars.append(scalar)
            bytes += size
        }
        return line
    }
}
