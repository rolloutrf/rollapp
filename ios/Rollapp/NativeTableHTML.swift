import Foundation

enum NativeTableHTML {
    struct Attribute {
        let name: String
        let value: String
        var authored: String? = nil
    }

    indirect enum Node {
        case text(String)
        case element(Element)
    }

    struct Element {
        let tag: String
        let attributes: [Attribute]
        let opening: String
        let closing: String
        let raw: String
        let children: [Node]

        var elements: [Element] {
            children.compactMap { if case let .element(value) = $0 { value } else { nil } }
        }

        var hasOnlyElements: Bool {
            children.allSatisfy {
                if case let .text(value) = $0 { value.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
                else { true }
            }
        }

        var body: String { String(raw.dropFirst(opening.count).dropLast(closing.count)) }
    }

    private struct Open {
        let name: String
        let attributes: [Attribute]
        let opening: String
        let start: Int
        var children: [Node]
    }

    private static let betweenTags = try! NSRegularExpression(pattern: #"<[^<>]*>|[^<]+"#)
    private static let openingTag = try! NSRegularExpression(pattern: #"^<([a-z][a-z0-9]*)([^<>]*?)(/?)>$"#)
    private static let closingTag = try! NSRegularExpression(pattern: #"^</([a-z][a-z0-9]*)>$"#)
    private static let attributePattern = try! NSRegularExpression(pattern: #"\G\s+([a-z][a-z0-9-]*)="([^"<>]*)""#)
    private static let tableBoundary = try! NSRegularExpression(pattern: #"<table(?:\s[^<>]*)?>|</table>"#)
    private static let divBoundary = try! NSRegularExpression(pattern: #"<div(?:\s[^<>]*)?>|</div>"#)
    private static let void = Set(["br", "hr", "img"])
    private static let allowedTags = Set(["table", "tr", "th", "td", "strong", "em", "u", "s", "code", "a", "span",
        "div", "p", "blockquote", "ul", "ol", "li", "details", "summary", "img", "br", "hr", "pre",
        "h1", "h2", "h3", "h4", "h5", "h6", "figure", "figcaption"])
    private static let allowedAttributes = Set(["data-image-align", "data-inline-link", "data-inline-normal",
        "data-column-width", "data-header-row", "data-header-column", "data-width-number", "data-height-number",
        "data-inline-block", "data-block-color", "data-inline-table", "colspan", "rowspan", "colwidth",
        "align", "start", "type", "data-type", "data-checked", "open", "data-language", "data-typography",
        "src", "alt", "title", "width", "height", "href", "target", "rel", "class",
        "data-inline-color", "data-inline-background"])

    /// Parses the canonical vocabulary without loading a browser or evaluating HTML.
    static func parse(_ source: String) -> Element? {
        let text = source as NSString
        var stack: [Open] = [.init(name: "", attributes: [], opening: "", start: 0, children: [])]
        var offset = 0
        let fullRange = NSRange(location: 0, length: text.length)
        for token in betweenTags.matches(in: source, range: fullRange) {
            guard token.range.location == offset, stack.count <= 100 else { return nil }
            let lexeme = text.substring(with: token.range)
            offset = NSMaxRange(token.range)
            if lexeme.first != "<" {
                stack[stack.count - 1].children.append(.text(lexeme))
                continue
            }
            let range = NSRange(location: 0, length: lexeme.utf16.count)
            let buffer = lexeme as NSString
            if let closing = closingTag.firstMatch(in: lexeme, range: range) {
                guard stack.count > 1, let element = stack.popLast(),
                      element.name == buffer.substring(with: closing.range(at: 1)) else { return nil }
                let raw = text.substring(with: NSRange(element.start..<offset))
                stack[stack.count - 1].children.append(.element(.init(tag: element.name,
                    attributes: element.attributes, opening: element.opening, closing: lexeme,
                    raw: raw, children: element.children)))
                continue
            }
            guard let opening = openingTag.firstMatch(in: lexeme, range: range) else { return nil }
            let name = buffer.substring(with: opening.range(at: 1))
            guard allowedTags.contains(name), let attributes = attributes(in: lexeme, range: opening.range(at: 2)) else {
                return nil
            }
            if void.contains(name) {
                stack[stack.count - 1].children.append(.element(.init(tag: name, attributes: attributes,
                    opening: lexeme, closing: "", raw: lexeme, children: [])))
            } else {
                guard opening.range(at: 3).length == 0 else { return nil }
                stack.append(.init(name: name, attributes: attributes, opening: lexeme, start: token.range.location, children: []))
            }
        }
        guard offset == text.length, stack.count == 1, let root = stack.first, root.children.count == 1,
              case let .element(table) = root.children[0] else { return nil }
        return table
    }

    static func closingLine(in lines: [String], from start: Int, block: Bool = false) -> Int? {
        let boundary = block ? divBoundary : tableBoundary
        var depth = 0
        for index in start..<lines.count {
            let line = lines[index]
            let raw = line as NSString
            for match in boundary.matches(in: line, range: NSRange(location: 0, length: raw.length)) {
                let tag = raw.substring(with: match.range)
                depth += tag.hasPrefix("</") ? -1 : 1
                if depth == 0 {
                    return raw.substring(from: NSMaxRange(match.range)).isEmpty ? index : nil
                }
            }
        }
        return nil
    }

    private static func attributes(in input: String, range: NSRange) -> [Attribute]? {
        let buffer = input as NSString
        var offset = range.location
        var accepted = Set<String>()
        var values: [Attribute] = []
        for attribute in attributePattern.matches(in: input, range: range) {
            let name = buffer.substring(with: attribute.range(at: 1))
            guard attribute.range.location == offset, allowedAttributes.contains(name), accepted.insert(name).inserted else {
                return nil
            }
            let value = NativeProseHTML.decode(buffer.substring(with: attribute.range(at: 2)))
            values.append(.init(name: name, value: value, authored: buffer.substring(with: attribute.range)))
            offset = NSMaxRange(attribute.range)
        }
        guard buffer.substring(with: NSRange(offset..<NSMaxRange(range))).trimmingCharacters(in: .whitespaces).isEmpty else {
            return nil
        }
        return values
    }
}

extension Array where Element == NativeTableHTML.Attribute {
    func value(_ name: String) -> String? { first { $0.name == name }?.value }
    func boolean(_ name: String) -> Bool? { value(name).flatMap(Bool.init) }
    func span(_ name: String) -> Int? {
        guard let raw = value(name) else { return 1 }
        guard let count = Int(raw), (1...1000).contains(count) else { return nil }
        return count
    }
    var markup: String {
        map { item in item.authored ?? " \(item.name)=\"\(NativeProseHTML.escape(item.value))\"" }.joined()
    }
    mutating func set(_ name: String, _ value: String?) {
        if let index = firstIndex(where: { $0.name == name }) {
            if let value, self[index].value != value {
                self[index] = .init(name: name, value: value)
            } else if value == nil {
                remove(at: index)
            }
        } else if let value {
            append(.init(name: name, value: value))
        }
    }
}
