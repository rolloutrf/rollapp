import Foundation

struct NativeProseLink: Equatable {
    let href: String
    let title: String?
    let target: String?
    let rel: String?
    let className: String?

    init(href: String, title: String? = nil, target: String? = "_blank",
         rel: String? = "noopener noreferrer nofollow", className: String? = nil) {
        self.href = href
        self.title = title
        self.target = target
        self.rel = rel
        self.className = className
    }

    func updating(_ href: String) -> Self {
        Self(href: href, title: title, target: target, rel: rel, className: className)
    }

    var htmlOpening: String {
        let values = [("href", Optional(href)), ("title", title), ("target", target),
                      ("rel", rel), ("class", className), ("data-inline-link", "true")]
        return "<a" + values.compactMap { key, value in
            value.map { " \(key)=\"\(NativeProseHTML.escape($0))\"" }
        }.joined() + ">"
    }

    var textItemTag: String {
        [href, title, target, rel, className].map { value in
            value.map { "\($0.utf16.count):\($0)" } ?? "-"
        }.joined()
    }

    static func isAllowed(_ address: String) -> Bool {
        guard !address.isEmpty, !address.unicodeScalars.contains(where: CharacterSet.controlCharacters.contains),
              !address.contains("\\") else { return false }
        if address.hasPrefix("#") { return true }
        if address.hasPrefix("/") { return !address.hasPrefix("//") }
        guard let colon = address.firstIndex(of: ":") else { return false }
        let scheme = address[..<colon].lowercased()
        let destination = address[address.index(after: colon)...]
        switch scheme {
        case "mailto", "tel":
            return !destination.isEmpty
        case "http", "https":
            guard destination.hasPrefix("//"), let url = URLComponents(string: address),
                  url.host?.isEmpty == false, url.user == nil, url.password == nil else { return false }
            return true
        default:
            return false
        }
    }
}

enum NativeProseHTML {
    struct Attribute {
        let value: String
        let range: NSRange
    }

    struct Tag {
        let name: String
        let range: NSRange
        let source: String
        let closing: Bool
        let attributes: [String: Attribute]

        var link: NativeProseLink? {
            guard name == "a", let href = attributes["href"]?.value else { return nil }
            let complete = attributes["data-inline-link"]?.value == "true"
            return .init(href: href, title: attributes["title"]?.value,
                target: attributes["target"]?.value ?? (complete ? nil : "_blank"),
                rel: attributes["rel"]?.value ?? (complete ? nil : "noopener noreferrer nofollow"),
                className: attributes["class"]?.value)
        }
    }

    private static let tagPattern = try! NSRegularExpression(pattern: #"<(\/?)(strong|em|u|s|code|a|span|br)\b([^<>]*)>"#)
    private static let attributePattern = try! NSRegularExpression(pattern: #"\G[ \t]+([a-z-]+)=(?:"([^"<>]*)"|'([^'<>]*)')"#)
    static let entityPattern = try! NSRegularExpression(pattern: #"&(?:#[xX][a-fA-F0-9]+|#[0-9]+|[a-zA-Z]+);"#)

    static func tag(in input: String, text: NSString, at offset: Int) -> Tag? {
        let tail = NSRange(location: offset, length: text.length - offset)
        guard let match = tagPattern.firstMatch(in: input, options: .anchored, range: tail) else { return nil }
        let name = text.substring(with: match.range(at: 2))
        let raw = text.substring(with: match.range)
        let closing = match.range(at: 1).length != 0
        let extra = text.substring(with: match.range(at: 3))
        if closing {
            guard extra.isEmpty else { return nil }
            return .init(name: name, range: match.range, source: raw, closing: true, attributes: [:])
        }
        if name == "span" && extra == " data-inline-rich" {
            return .init(name: name, range: match.range, source: raw, closing: false, attributes: [:])
        }
        let allowed: Set<String>
        switch name {
        case "a": allowed = ["href", "title", "target", "rel", "class", "data-inline-link"]
        case "span": allowed = ["data-inline-normal", "data-inline-color", "data-inline-background"]
        case "br":
            guard ["", " ", "/", " /"].contains(extra) else { return nil }
            return .init(name: name, range: match.range, source: raw, closing: false, attributes: [:])
        default: allowed = []
        }
        var attributes: [String: Attribute] = [:]
        let area = match.range(at: 3)
        var covered = area.location
        for item in attributePattern.matches(in: input, range: area) {
            guard item.range.location == covered else { return nil }
            let key = text.substring(with: item.range(at: 1))
            let valueRange = item.range(at: 2).location != NSNotFound ? item.range(at: 2) : item.range(at: 3)
            guard allowed.contains(key), attributes[key] == nil else { return nil }
            attributes[key] = .init(value: decode(text.substring(with: valueRange)),
                range: NSRange(location: valueRange.location - match.range.location, length: valueRange.length))
            covered = NSMaxRange(item.range)
        }
        guard text.substring(with: NSRange(covered..<NSMaxRange(area))).trimmingCharacters(in: .whitespaces).isEmpty,
              attributes["data-inline-link"].map({ $0.value == "true" }) != false,
              (name != "a" || attributes["href"] != nil) else { return nil }
        return .init(name: name, range: match.range, source: raw, closing: false, attributes: attributes)
    }

    static func entity(_ source: String) -> String? {
        let value = source.dropFirst().dropLast()
        if value.hasPrefix("#") {
            let number = value.dropFirst()
            let hexadecimal = number.first == "x" || number.first == "X"
            if let raw = UInt32(hexadecimal ? number.dropFirst() : number, radix: hexadecimal ? 16 : 10),
               let scalar = UnicodeScalar(raw), raw != 0 { return String(scalar) }
            return nil
        }
        return ["amp": "&", "lt": "<", "gt": ">", "quot": "\"", "apos": "'", "nbsp": "\u{00a0}"][String(value)]
    }

    static func decode(_ source: String) -> String {
        let result = NSMutableString(string: source)
        for item in entityPattern.matches(in: source, range: NSRange(location: 0, length: result.length)).reversed() {
            if let value = entity(result.substring(with: item.range)) {
                result.replaceCharacters(in: item.range, with: value)
            }
        }
        return result as String
    }

    static func escape(_ value: String) -> String {
        value.unicodeScalars.map { character in
            switch character {
            case "&": "&amp;"
            case "<": "&lt;"
            case ">": "&gt;"
            case "\"": "&quot;"
            case "'": "&#39;"
            case "|": "&#124;"
            case "\r": "&#13;"
            case "\n": "&#10;"
            case "\t": "&#9;"
            case " ": "&#32;"
            default: String(character)
            }
        }.joined()
    }
}

struct NativeMarkdownLink {
    let end: Int
    let label: String
    let closing: String
    let link: NativeProseLink
    let destination: NSRange

    static func parse(in text: NSString, closeLabel: Int, label: String) -> Self? {
        let start = closeLabel + 2
        let length = text.length
        guard start < length, text.character(at: closeLabel + 1) == 40 else { return nil }
        var offset = start
        while offset < length, whitespace(text.character(at: offset)) { offset += 1 }
        var angled = false
        if offset < length, text.character(at: offset) == 60 {
            angled = true
            offset += 1
        }
        let hrefStart = offset
        var nesting = 0
        while offset < length {
            let code = text.character(at: offset)
            if code == 92, offset + 1 < length {
                offset += 2
                continue
            }
            if angled {
                if code == 62 { break }
            } else {
                if whitespace(code) || code == 41 && nesting == 0 { break }
                if code == 40 { nesting += 1 }
                if code == 41 { nesting -= 1 }
            }
            offset += 1
        }
        let hrefEnd = offset
        guard offset < length, nesting == 0 else { return nil }
        if angled {
            guard text.character(at: offset) == 62 else { return nil }
            offset += 1
        }
        let separator = offset
        while offset < length, whitespace(text.character(at: offset)) { offset += 1 }
        guard offset < length else { return nil }
        var title: String?
        if offset > separator, let quote = [UInt16(34), 39, 40].first(where: { $0 == text.character(at: offset) }) {
            offset += 1
            let titleStart = offset
            let closer: UInt16 = quote == 40 ? 41 : quote
            while offset < length, text.character(at: offset) != closer {
                offset += text.character(at: offset) == 92 && offset + 1 < length ? 2 : 1
            }
            guard offset < length else { return nil }
            title = unescape(text.substring(with: NSRange(titleStart..<offset)))
            offset += 1
            while offset < length, whitespace(text.character(at: offset)) { offset += 1 }
        }
        guard offset < length, text.character(at: offset) == 41 else { return nil }
        let href = unescape(text.substring(with: NSRange(hrefStart..<hrefEnd)))
        return .init(end: offset + 1, label: label, closing: text.substring(with: NSRange(closeLabel..<(offset + 1))),
            link: .init(href: href, title: title), destination: .init(location: hrefStart - closeLabel, length: hrefEnd - hrefStart))
    }

    static func needsCanonicalHTML(_ address: String) -> Bool {
        address.range(of: #"[\s<>()\\"]"#, options: .regularExpression) != nil
    }

    private static func unescape(_ source: String) -> String {
        source.replacingOccurrences(of: #"\\([[:punct:]])"#, with: "$1", options: .regularExpression)
    }

    private static func whitespace(_ code: UInt16) -> Bool {
        code == 32 || code == 9
    }
}
