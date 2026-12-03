import Foundation

/// A canonical list keeps the marker, item and block owners independent.
/// Only the edited leaf is serialized. Other items retain their stored HTML.
struct NativeProseList {
    enum Marker: Equatable {
        case text(String)
        case checkbox(Bool)
    }

    struct Row: Identifiable {
        let block: NativeProseColumns.Block
        let item: UUID
        let depth: Int
        let marker: Marker?

        var id: UUID { block.id }
    }

    private struct Item {
        let id = UUID()
        let tag: String
        var attributes: [NativeTableHTML.Attribute]
        var opening: String
        let closing: String
        var parts: [Part]

        var markup: String { opening + parts.map(\.markup).joined() + closing }
    }

    private indirect enum Part {
        case list(NativeProseList)
        case block(NativeProseColumns.Block)
        case whitespace(String)

        var markup: String {
            switch self {
            case let .list(list): list.markup
            case let .block(block): block.markup
            case let .whitespace(raw): raw
            }
        }
    }

    private enum Kind {
        case bullet, ordered(start: Int, type: String), tasks
    }

    struct MarkdownBlock {
        let lines: Range<Int>
        let list: NativeProseList
        let target: NativeProseColumns.Block
        let paragraph: String
        struct LineLocation {
            let source: Range<Int>
            let paragraphOffset: Int
        }

        let locations: [Int: LineLocation]

        func offset(in line: Int, at position: Int) -> Int? {
            guard let location = locations[line],
                  (location.source.lowerBound...location.source.upperBound).contains(position) else { return nil }
            return location.paragraphOffset + position - location.source.lowerBound
        }
    }

    enum MarkdownPlacement {
        case outside
        case protected
        case paragraph(MarkdownBlock)
    }

    private struct MarkdownItem {
        enum Style: Equatable {
            case bullet(String), ordered(String), task(String)
        }

        let indent: Int
        let contentIndent: Int
        let style: Style
        let ordinal: Int?
        let checked: Bool?
        let paragraph: String

        private static let marker = try! NSRegularExpression(
            pattern: #"^([ \t]*)([-+*]|[0-9]{1,9}[.)])([ \t]+|$)(.*)$"#)
        private static let task = try! NSRegularExpression(pattern: #"^\[([ xX])\](?:[ \t]+|$)"#)

        init?(_ line: NativeProseLine) {
            guard line.fenceIn == nil, line.fenceOut == nil, !line.isAttachment else { return nil }
            let source = line.source as NSString
            guard let match = Self.marker.firstMatch(in: line.source, range: NSRange(location: 0, length: source.length))
            else { return nil }
            indent = NativeProseList.indentation(source.substring(with: match.range(at: 1)))
            let marker = source.substring(with: match.range(at: 2))
            let spacing = source.substring(with: match.range(at: 3))
            var column = indent + marker.utf16.count
            for character in spacing { column += character == "\t" ? 4 - column % 4 : 1 }
            guard column - indent - marker.utf16.count <= 4 else { return nil }
            contentIndent = max(indent + marker.utf16.count + 1, column)
            let body = source.substring(with: match.range(at: 4))
            ordinal = Int(marker.dropLast())
            if ordinal != nil {
                style = .ordered(String(marker.suffix(1)))
                checked = nil
                paragraph = body
            } else if let task = Self.task.firstMatch(in: body, range: NSRange(location: 0, length: body.utf16.count)) {
                style = .task(marker)
                checked = (body as NSString).substring(with: task.range(at: 1)).lowercased() == "x"
                paragraph = (body as NSString).substring(from: NSMaxRange(task.range))
            } else {
                style = .bullet(marker)
                checked = nil
                paragraph = body
            }
        }

        var container: (open: String, close: String) {
            switch style {
            case .ordered: return ("<ol start=\"\(ordinal ?? 1)\">", "</ol>")
            case .task: return ("<ul data-type=\"taskList\">", "</ul>")
            case .bullet: return ("<ul>", "</ul>")
            }
        }

        var itemOpening: String {
            guard let checked else { return "<li>" }
            return "<li data-type=\"taskItem\" data-checked=\"\(checked)\">"
        }
    }

    private let kind: Kind
    private let opening: String
    private let closing: String
    private let separators: [String]
    private var items: [Item]

    var source: String { NativeProseColumns.marker + markup + "</div>" }
    var markup: String {
        opening + zip(separators, items).map { $0 + $1.markup }.joined() + (separators.last ?? "") + closing
    }
    var rows: [Row] { rows(depth: 0) }

    private static func indentation<S: StringProtocol>(_ source: S) -> Int {
        source.prefix { $0 == " " || $0 == "\t" }.reduce(0) { column, character in
            column + (character == "\t" ? 4 - column % 4 : 1)
        }
    }

    private static func isBlank(_ line: NativeProseLine) -> Bool {
        line.source.trimmingCharacters(in: .whitespaces).isEmpty
    }

    static func hasMarkdownMarker(_ line: NativeProseLine) -> Bool { MarkdownItem(line) != nil }

    private struct MarkdownParagraph {
        struct Line {
            let index: Int
            let body: String
        }

        let markup: String
        let markdown: String?
        let locations: [Int: MarkdownBlock.LineLocation]

        init?(_ parts: [Line], document: [NativeProseLine]? = nil) {
            var source = ""
            var end = 0
            var pieces: [(index: Int, original: String, start: Int, end: Int)] = []
            for (index, part) in parts.enumerated() {
                let begins = end
                let hasFollowing = index + 1 < parts.count
                let trailingSpaces = part.body.reversed().prefix { $0 == " " }.count
                let trailingSlashes = part.body.reversed().prefix { $0 == "\\" }.count
                let hardBreak = hasFollowing && (trailingSpaces >= 2 || trailingSlashes % 2 == 1)
                let syntaxLength = hardBreak ? (trailingSpaces >= 2 ? trailingSpaces : 1) : 0
                let text = part.body.dropLast(syntaxLength)
                source.append(contentsOf: text)
                end += text.utf16.count
                pieces.append((part.index, part.body, begins, end))
                if hasFollowing {
                    source += hardBreak ? "\u{2028}" : "\n"
                    end += 1
                }
            }
            let paragraph = NativeProseLine(source, fence: nil, inlineOnly: true)
            guard paragraph.role == .body, let inline = paragraph.cellInlineHTML() else { return nil }
            markup = "<p>" + inline + "</p>"
            markdown = parts.count == 1 ? parts.first?.body : nil
            var result: [Int: MarkdownBlock.LineLocation] = [:]
            guard let document else {
                locations = result
                return
            }
            let display = paragraph.display as NSString
            for piece in pieces {
                let physical = NativeProseLine(piece.original, fence: nil, inlineOnly: true)
                let line = document[piece.index]
                guard line.display.hasSuffix(physical.display) else { continue }
                let start = paragraph.displayOffset(at: piece.start)
                let end = paragraph.displayOffset(at: piece.end)
                let body = display.substring(with: NSRange(start..<end))
                guard physical.display.hasPrefix(body) else { continue }
                let from = line.displayLength - physical.displayLength
                result[piece.index] = .init(source: from..<(from + end - start), paragraphOffset: start)
            }
            locations = result
        }
    }

    private struct MarkdownParser {
        let lines: [NativeProseLine]
        var index = 0
        var paragraphs: [MarkdownParagraph?] = []
        var protectedContent = false

        func nextNonBlank() -> Int {
            var next = index
            while lines.indices.contains(next), NativeProseList.isBlank(lines[next]) { next += 1 }
            return next
        }

        mutating func readList(_ first: MarkdownItem, depth: Int = 0) -> String {
            var output = first.container.open
            while lines.indices.contains(index), let item = MarkdownItem(lines[index]),
                  item.indent == first.indent, item.style == first.style {
                output += readItem(item, depth: depth)
                let next = nextNonBlank()
                guard lines.indices.contains(next), let sibling = MarkdownItem(lines[next]),
                      sibling.indent == first.indent, sibling.style == first.style else { break }
                index = next
            }
            return output + first.container.close
        }

        private mutating func readItem(_ item: MarkdownItem, depth: Int) -> String {
            var output = item.itemOpening
            var paragraph = [MarkdownParagraph.Line(index: index, body: item.paragraph)]
            index += 1
            if !Self.isParagraphText(item.paragraph) {
                if let block = readStructuralBlock(item.paragraph, following: index, inside: item.contentIndent) {
                    paragraph.removeAll()
                    paragraphs += [nil, nil]
                    output += "<p></p>" + block
                } else {
                    protectedContent = true
                }
            }
            while true {
                let next = nextNonBlank()
                guard lines.indices.contains(next) else { break }
                let line = lines[next]
                let indent = NativeProseList.indentation(line.source)
                if !line.isAttachment, indent >= item.contentIndent + 4 && (paragraph.isEmpty || next > index) {
                    output += flush(&paragraph)
                    output += readIndentedCode(at: next, indent: item.contentIndent + 4)
                    paragraphs.append(nil)
                    continue
                }
                if let child = MarkdownItem(line) {
                    guard child.indent >= item.contentIndent else { break }
                    output += flush(&paragraph)
                    index = next
                    if depth < 39, child.indent <= item.contentIndent + 3 {
                        output += readList(child, depth: depth + 1)
                    } else {
                        protectedContent = true
                        skipIndented(to: item.contentIndent, startingAt: next)
                    }
                    continue
                }
                let body = String(line.source.drop(while: { $0 == " " || $0 == "\t" }))
                let paragraphText = !line.isAttachment && line.fenceIn == nil && line.fenceOut == nil &&
                    Self.isParagraphText(body)
                let lazy = next == index && paragraph.last?.body.isEmpty == false && paragraphText
                guard indent >= item.contentIndent || lazy else { break }
                if !paragraphText {
                    output += flush(&paragraph)
                    if let raw = Self.removingIndentation(line.source, columns: item.contentIndent),
                       let block = readStructuralBlock(raw, following: next + 1, inside: item.contentIndent) {
                        paragraphs.append(nil)
                        output += block
                    } else {
                        protectedContent = true
                        index = next + 1
                    }
                    continue
                }
                if paragraph.count == 1 && paragraph[0].body.isEmpty {
                    paragraph.removeAll()
                } else if next > index {
                    output += flush(&paragraph)
                }
                paragraph.append(.init(index: next, body: body))
                index = next + 1
            }
            output += flush(&paragraph)
            return output + "</li>"
        }

        private mutating func readStructuralBlock(_ first: String, following: Int, inside indent: Int) -> String? {
            if let fence = Self.fence(first) {
                var code: [String] = []
                var cursor = following
                while lines.indices.contains(cursor), !lines[cursor].isAttachment {
                    let raw = lines[cursor].source
                    guard let content = Self.removingIndentation(raw, columns: indent) else { return nil }
                    if let closing = Self.fence(content), closing.marker == fence.marker,
                       closing.count >= fence.count, closing.info.isEmpty {
                        index = cursor + 1
                        return Self.codeMarkup(code, language: fence.info)
                    }
                    let trim = min(fence.indent, NativeProseList.indentation(content))
                    code.append(Self.removingIndentation(content, columns: trim) ?? content)
                    cursor += 1
                }
                return nil
            }
            guard let initial = Self.quoteText(first) else { return nil }
            var quote = [initial]
            var cursor = following
            while lines.indices.contains(cursor), !lines[cursor].isAttachment {
                let line = lines[cursor]
                if let content = Self.removingIndentation(line.source, columns: indent),
                   let quoted = Self.quoteText(content) {
                    quote.append(quoted)
                } else {
                    let body = String(line.source.drop(while: { $0 == " " || $0 == "\t" }))
                    guard quote.last?.isEmpty == false, !body.isEmpty,
                          line.fenceIn == nil, line.fenceOut == nil, Self.isParagraphText(body) else { break }
                    quote.append(body)
                }
                cursor += 1
            }
            guard let markup = Self.quoteMarkup(quote) else { return nil }
            index = cursor
            return markup
        }

        private mutating func readIndentedCode(at start: Int, indent: Int) -> String {
            var code: [String] = []
            var pendingBlanks: [String] = []
            var cursor = start
            while lines.indices.contains(cursor), !lines[cursor].isAttachment {
                let line = lines[cursor]
                if NativeProseList.isBlank(line) {
                    pendingBlanks.append(Self.removingIndentation(line.source, columns: indent) ?? "")
                } else {
                    guard let content = Self.removingIndentation(line.source, columns: indent) else { break }
                    code += pendingBlanks
                    pendingBlanks.removeAll(keepingCapacity: true)
                    code.append(content)
                    index = cursor + 1
                }
                cursor += 1
            }
            return Self.codeMarkup(code, language: "")
        }

        private static func codeMarkup(_ lines: [String], language: String) -> String {
            let attribute = language.isEmpty ? "" : " data-language=\"\(NativeProseHTML.escape(language))\""
            return "<pre" + attribute + ">" + NativeProseHTML.escape(lines.joined(separator: "\n")) + "</pre>"
        }

        private static func fence(_ value: String) -> (indent: Int, marker: Character, count: Int, info: String)? {
            let indent = NativeProseList.indentation(value)
            guard indent <= 3, let body = removingIndentation(value, columns: indent),
                  let marker = body.first, marker == "`" || marker == "~" else { return nil }
            let count = body.prefix { $0 == marker }.count
            let info = body.dropFirst(count).trimmingCharacters(in: .whitespaces)
            guard count >= 3, marker != "`" || !info.contains("`") else { return nil }
            return (indent, marker, count, info)
        }

        private static func quoteText(_ value: String) -> String? {
            let indent = NativeProseList.indentation(value)
            guard indent <= 3, let body = removingIndentation(value, columns: indent), body.first == ">" else { return nil }
            var content = body.dropFirst()
            if content.first == " " || content.first == "\t" { content = content.dropFirst() }
            return String(content)
        }

        private static func quoteMarkup(_ lines: [String]) -> String? {
            var output = ""
            var paragraph: [MarkdownParagraph.Line] = []
            for (index, line) in (lines + [""]).enumerated() {
                if line.trimmingCharacters(in: .whitespaces).isEmpty {
                    guard !paragraph.isEmpty else { continue }
                    guard let block = MarkdownParagraph(paragraph) else { return nil }
                    output += block.markup
                    paragraph.removeAll(keepingCapacity: true)
                } else {
                    guard isParagraphText(line) else { return nil }
                    paragraph.append(.init(index: index, body: line))
                }
            }
            return "<blockquote>" + (output.isEmpty ? "<p></p>" : output) + "</blockquote>"
        }

        private static func removingIndentation(_ value: String, columns: Int) -> String? {
            guard columns > 0 else { return value }
            var column = 0
            for index in value.indices {
                let character = value[index]
                guard character == " " || character == "\t" else { return nil }
                column += character == "\t" ? 4 - column % 4 : 1
                if column >= columns {
                    return String(repeating: " ", count: column - columns) + value[value.index(after: index)...]
                }
            }
            return ""
        }

        private mutating func skipIndented(to column: Int, startingAt start: Int) {
            index = start + 1
            while true {
                let next = nextNonBlank()
                guard lines.indices.contains(next), NativeProseList.indentation(lines[next].source) >= column else { return }
                index = next + 1
            }
        }

        private mutating func flush(_ parts: inout [MarkdownParagraph.Line]) -> String {
            guard !parts.isEmpty else { return "" }
            defer { parts.removeAll(keepingCapacity: true) }
            guard let paragraph = MarkdownParagraph(parts, document: lines) else {
                protectedContent = true
                return ""
            }
            paragraphs.append(paragraph)
            return paragraph.markup
        }

        private static let thematicBreak = try! NSRegularExpression(pattern: #"^(?:(?:\*\s*){3,}|(?:-\s*){3,}|(?:_\s*){3,})$"#)
        private static let indentedBlock = try! NSRegularExpression(pattern: #"^(?:[>|]|<[/!a-zA-Z]|~{3}|\x60{3}|(?:=+|-+)\s*$)"#)

        private static func isParagraphText(_ text: String) -> Bool {
            if text.isEmpty { return true }
            let line = NativeProseLine(text, fence: nil)
            let range = NSRange(location: 0, length: text.utf16.count)
            return line.role == .body && MarkdownItem(line) == nil &&
                thematicBreak.firstMatch(in: text, range: range) == nil &&
                indentedBlock.firstMatch(in: text, range: range) == nil
        }
    }

    /// The original Markdown stays in the line editor until an insertion needs
    /// a block within an item. The source scope and paragraphs are resolved
    /// together, so an indentation change cannot move media to another item.
    static func markdownPlacement(in lines: [NativeProseLine], around target: Int) -> MarkdownPlacement {
        guard lines.indices.contains(target), !lines[target].isAttachment else { return .outside }
        var parser = MarkdownParser(lines: lines)
        var precededByParagraph = false
        while parser.index <= target {
            let start = parser.index
            guard let item = MarkdownItem(lines[start]), item.indent <= 3 else {
                let line = lines[start]
                precededByParagraph = !isBlank(line) && !line.isAttachment && line.role == .body
                parser.index += 1
                continue
            }
            if precededByParagraph, item.paragraph.isEmpty || item.ordinal.map({ $0 != 1 }) == true {
                if start == target { return .protected }
                parser.index += 1
                continue
            }
            precededByParagraph = false
            parser.paragraphs.removeAll(keepingCapacity: true)
            parser.protectedContent = false
            let markup = parser.readList(item)
            guard target < parser.index else { continue }
            guard !parser.protectedContent,
                  let offset = parser.paragraphs.firstIndex(where: { $0?.locations[target] != nil }),
                  let paragraph = parser.paragraphs[offset],
                  let element = NativeTableHTML.parse(markup), let list = parse(element) else { return .protected }
            let rows = list.rows
            guard rows.count == parser.paragraphs.count else { return .protected }
            let block = rows[offset].block
            return .paragraph(.init(lines: start..<parser.index, list: list, target: block,
                                    paragraph: paragraph.markdown ?? block.markdown, locations: paragraph.locations))
        }
        return MarkdownItem(lines[target]) == nil ? .outside : .protected
    }

    static func parse(_ source: String) -> Self? {
        guard source.hasPrefix(NativeProseColumns.marker), let root = NativeTableHTML.parse(source),
              root.tag == "div", root.children.count == 1, let child = root.elements.first else { return nil }
        return parse(child)
    }

    static func parse(_ element: NativeTableHTML.Element) -> Self? {
        guard ["ul", "ol"].contains(element.tag), element.hasOnlyElements, !element.elements.isEmpty else { return nil }
        let tasks = element.tag == "ul" && element.attributes.value("data-type") == "taskList"
        let kind: Kind = if tasks {
            .tasks
        } else if element.tag == "ol" {
            .ordered(start: element.attributes.value("start").flatMap(Int.init) ?? 1,
                     type: element.attributes.value("type") ?? "1")
        } else { .bullet }
        var items: [Item] = []
        var separators = [""]
        for node in element.children {
            switch node {
            case let .text(raw):
                separators[separators.count - 1] += raw
            case let .element(item):
                guard item.tag == "li", item.hasOnlyElements, item.elements.first?.tag == "p",
                      (item.attributes.value("data-type") == "taskItem") == tasks else { return nil }
                let parts = item.children.map { child -> Part in
                    switch child {
                    case let .text(raw): .whitespace(raw)
                    case let .element(block):
                        if let list = parse(block) { .list(list) }
                        else { .block(.init(block)) }
                    }
                }
                items.append(.init(tag: item.tag, attributes: item.attributes, opening: item.opening,
                                   closing: item.closing, parts: parts))
                separators.append("")
            }
        }
        return .init(kind: kind, opening: element.opening, closing: element.closing, separators: separators, items: items)
    }

    func replacingBlock(_ id: UUID, markdown: String) -> Self? {
        var next = self
        return next.editBlock(id, markdown: markdown) ? next : nil
    }

    func toggling(_ id: UUID) -> Self? {
        var next = self
        return next.toggle(id) ? next : nil
    }

    private mutating func editBlock(_ id: UUID, markdown: String) -> Bool {
        for itemIndex in items.indices {
            var first = true
            for index in items[itemIndex].parts.indices {
                switch items[itemIndex].parts[index] {
                case let .block(block):
                    if block.id == id {
                        guard let changed = block.changing(markdown, requiresParagraph: first) else { return false }
                        items[itemIndex].parts[index] = .block(changed)
                        return true
                    }
                case var .list(list):
                    if list.editBlock(id, markdown: markdown) {
                        items[itemIndex].parts[index] = .list(list)
                        return true
                    }
                case .whitespace:
                    continue
                }
                first = false
            }
        }
        return false
    }

    private mutating func toggle(_ id: UUID) -> Bool {
        for index in items.indices {
            if items[index].id == id {
                guard case .tasks = kind else { return false }
                let checked = items[index].attributes.boolean("data-checked") == true
                items[index].attributes.set("data-checked", String(!checked))
                items[index].opening = "<" + items[index].tag + items[index].attributes.markup + ">"
                return true
            }
            for offset in items[index].parts.indices {
                guard case var .list(child) = items[index].parts[offset], child.toggle(id) else { continue }
                items[index].parts[offset] = .list(child)
                return true
            }
        }
        return false
    }

    private func rows(depth: Int) -> [Row] {
        items.enumerated().flatMap { index, item in
            var first = true
            return item.parts.flatMap { part -> [Row] in
                switch part {
                case let .list(list): return list.rows(depth: depth + 1)
                case let .block(block):
                    defer { first = false }
                    return [.init(block: block, item: item.id, depth: depth,
                                  marker: first ? marker(for: item, at: index) : nil)]
                case .whitespace: return []
                }
            }
        }
    }

    private func marker(for item: Item, at index: Int) -> Marker {
        switch kind {
        case .bullet: return .text("•")
        case .tasks: return .checkbox(item.attributes.boolean("data-checked") == true)
        case let .ordered(start, type):
            let value = min(start, Int.max - index) + index
            return .text(Self.ordinal(value, type: type) + ".")
        }
    }

    private static func ordinal(_ value: Int, type: String) -> String {
        guard value > 0 else { return String(value) }
        var count = value
        var result = ""
        switch type {
        case "a", "A":
            while count > 0 {
                count -= 1
                guard let digit = UnicodeScalar(97 + count % 26) else { return String(value) }
                result = String(digit) + result
                count /= 26
            }
        case "i", "I":
            guard value <= 3999 else { return String(value) }
            for (weight, digit) in [(1000, "M"), (900, "CM"), (500, "D"), (400, "CD"), (100, "C"),
                                    (90, "XC"), (50, "L"), (40, "XL"), (10, "X"), (9, "IX"),
                                    (5, "V"), (4, "IV"), (1, "I")] {
                result += String(repeating: digit, count: count / weight)
                count %= weight
            }
            result = result.lowercased()
        default: return String(value)
        }
        return type == type.uppercased() ? result.uppercased() : result
    }
}
