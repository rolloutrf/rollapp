import Foundation

enum NativeProfileAddress {
    private struct Rules: Decodable {
        let digraphs: [String: String]
        let letters: [String: String]
        let commonNames: [String: String]
        let latinFold: [String: String]
        let latinTokens: String
        let patronymicEnding: String
    }

    private static let rules: Rules? = {
        guard let url = Bundle.main.url(forResource: "profile-name-rules", withExtension: "json"),
              let data = try? Data(contentsOf: url) else { return nil }
        return try? JSONDecoder().decode(Rules.self, from: data)
    }()
    private static let latinLetter = try! NSRegularExpression(pattern: #"\p{Script=Latin}"#)
    private static let latinRun = try! NSRegularExpression(pattern: #"[a-z]+"#)
    private static let words = try! NSRegularExpression(pattern: #"[a-zа-яё0-9]+(?:-[a-zа-яё0-9]+)*"#)
    private static let latinTokens = rules.flatMap { try? NSRegularExpression(pattern: $0.latinTokens) }
    private static let patronymic = rules.flatMap { try? NSRegularExpression(pattern: $0.patronymicEnding) }

    static func preview(for name: String, business: Bool) -> String? {
        guard let rules, let latinTokens, let patronymic else { return nil }
        let normalized = name.precomposedStringWithCompatibilityMapping.lowercased()
        let folded = replacingMatches(of: latinLetter, in: normalized) { letter in
            rules.latinFold[letter] ?? letter.decomposedStringWithCanonicalMapping
                .replacingOccurrences(of: #"\p{M}"#, with: "", options: .regularExpression)
        }
        let input = folded as NSString
        var segments = words.matches(in: folded, range: NSRange(location: 0, length: input.length)).map {
            replacingMatches(of: latinRun, in: input.substring(with: $0.range)) { latin in
                if let name = rules.commonNames[latin] { return name }
                let adapted = latin.hasSuffix("ry") ? String(latin.dropLast(2)) + "rii" : latin
                return replacingMatches(of: latinTokens, in: adapted) { token in
                    rules.digraphs[token] ?? rules.letters[token] ??
                        token.compactMap { rules.letters[String($0)] }.joined()
                }
            }
        }
        if !business, segments.count > 1 {
            let givenName = segments.removeFirst()
            if segments.count > 1, let index = segments.firstIndex(where: {
                patronymic.firstMatch(in: $0, range: NSRange(location: 0, length: $0.utf16.count)) != nil
            }) {
                segments.remove(at: index)
            }
            segments.append(givenName)
        }
        let address = String(segments.joined(separator: "-").prefix(70))
            .replacingOccurrences(of: "-+$", with: "", options: .regularExpression)
        return address.isEmpty ? "профиль" : address
    }

    private static func replacingMatches(of pattern: NSRegularExpression, in text: String,
                                         transform: (String) -> String) -> String {
        let source = text as NSString
        var result = ""
        var offset = 0
        for match in pattern.matches(in: text, range: NSRange(location: 0, length: source.length)) {
            result += source.substring(with: NSRange(location: offset, length: match.range.location - offset))
            result += transform(source.substring(with: match.range))
            offset = NSMaxRange(match.range)
        }
        result += source.substring(from: offset)
        return result
    }
}
