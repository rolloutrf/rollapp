import Foundation

enum NativeProseMark: String, CaseIterable {
    case bold = "**", italic = "*", underline = "++", strike = "~~", code = "`"

    var label: String {
        switch self {
        case .bold: "Полужирный"
        case .italic: "Курсив"
        case .underline: "Подчёркивание"
        case .strike: "Зачёркивание"
        case .code: "Код"
        }
    }
}

enum NativeProseSlashCommand: String, CaseIterable {
    case text, heading1, heading2, heading3, heading4, bullet, ordered, task
    case quote, code, divider, columns, table, image, duplicate, delete

    var option: (label: String, aliases: String, shortcut: String) {
        switch self {
        case .text: ("Текст", "text paragraph абзац", "")
        case .heading1: ("Заголовок 1", "heading h1", "#")
        case .heading2: ("Заголовок 2", "heading h2", "##")
        case .heading3: ("Заголовок 3", "heading h3", "###")
        case .heading4: ("Заголовок 4", "heading h4", "####")
        case .bullet: ("Список", "bulleted list маркированный", "-")
        case .ordered: ("Нумерованный список", "numbered list", "1.")
        case .task: ("Чек-лист", "todo to-do task задачи", "[]")
        case .quote: ("Цитата", "quote", "\"")
        case .code: ("Код", "code codeblock блок кода", "```")
        case .divider: ("Разделитель", "divider horizontal rule линия", "---")
        case .columns: ("Две колонки", "columns 2 columns two колонки столбцы", "")
        case .table: ("Таблица", "table таблицы", "")
        case .image: ("Изображение", "image photo picture картинка фото фотография", "")
        case .duplicate: ("Дублировать блок", "duplicate copy копия дубликат", "")
        case .delete: ("Удалить блок", "delete remove удалить", "")
        }
    }

    static func matching(_ query: String, images: Bool) -> [Self] {
        let words = query.lowercased().split(whereSeparator: \.isWhitespace)
        return allCases.filter { command in
            guard images || command != .image else { return false }
            let option = command.option
            let searchable = (option.label + " " + option.aliases).lowercased()
            return words.allSatisfy { searchable.contains($0) }
        }
    }
}

struct NativeProseLine {
    enum Role: Equatable {
        case body, heading(Int), quote, list, check(Bool), table, image, columns, structuredList, divider, literal
    }
    struct Run {
        let text: String
        let marks: Set<NativeProseMark>
        var link: NativeProseLink? = nil
        var upright = false
    }

    struct LinkSpan: Equatable {
        let range: Range<Int>
        let link: NativeProseLink
    }

    private static let richOpening = "<span data-inline-rich>"

    private enum Decoration {
        case mark(NativeProseMark)
        case link(NativeProseLink, destination: NSRange, html: Bool)
        case html(NativeProseMark?, upright: Bool)

        var mark: NativeProseMark? {
            switch self {
            case let .mark(mark), let .html(mark?, _): mark
            default: nil
            }
        }

        var isHTML: Bool {
            switch self {
            case .html, .link(_, _, true): true
            default: false
            }
        }
    }

    private indirect enum Inline {
        case plain(String)
        case escape(source: String, text: String)
        case span(Decoration, opening: String, contents: [Inline], closing: String)

        var source: String {
            switch self {
            case let .plain(text): text
            case let .escape(source, _): source
            case let .span(_, opening, contents, closing): opening + contents.map(\.source).joined() + closing
            }
        }

        var displayLength: Int {
            switch self {
            case let .plain(text), let .escape(_, text): text.utf16.count
            case let .span(_, _, contents, _): contents.reduce(0) { $0 + $1.displayLength }
            }
        }

        var display: String {
            switch self {
            case let .plain(text), let .escape(_, text): text
            case let .span(_, _, children, _): children.map(\.display).joined()
            }
        }

        func runs(marks: Set<NativeProseMark> = [], link: NativeProseLink? = nil, upright: Bool = false) -> [Run] {
            switch self {
            case let .plain(text), let .escape(_, text):
                return [.init(text: text, marks: marks, link: link, upright: upright)]
            case let .span(style, _, contents, _):
                var marks = marks
                if let mark = style.mark { marks.insert(mark) }
                let link: NativeProseLink? = if case let .link(value, _, _) = style { value } else { link }
                let upright: Bool = if case .html(_, true) = style { true } else { upright }
                return contents.flatMap { $0.runs(marks: marks, link: link, upright: upright) }
            }
        }

        /// Preserve delimiters on the surviving side of a partially selected span.
        func slice(_ range: Range<Int>) -> String {
            if range == 0..<displayLength { return source }
            switch self {
            case let .plain(text), let .escape(_, text):
                return (text as NSString).substring(with: NSRange(location: range.lowerBound, length: range.count))
            case let .span(_, opening, contents, closing):
                return opening + NativeProseLine.slice(contents, range) + closing
            }
        }

        func displayOffset(at offset: Int) -> Int {
            switch self {
            case .plain: return min(offset, displayLength)
            case let .escape(source, _): return offset >= source.utf16.count ? displayLength : 0
            case let .span(_, opening, contents, _):
                return NativeProseLine.displayOffset(in: contents, source: max(0, offset - opening.utf16.count))
            }
        }

        func replacingAddress(in target: Range<Int>, offset: Int, address: String?, html: Bool) -> String {
            guard offset < target.upperBound, offset + displayLength > target.lowerBound,
                  case let .span(style, opening, contents, closing) = self else { return source }
            if case let .link(link, destination, usesHTML) = style,
               target.lowerBound <= offset, offset + displayLength <= target.upperBound {
                if let address {
                    guard address != link.href else { return source }
                    let inner = contents.map(\.source).joined()
                    if usesHTML {
                        let updated = (opening as NSString).replacingCharacters(in: destination,
                            with: NativeProseHTML.escape(address))
                        return updated + inner + closing
                    }
                    if NativeMarkdownLink.needsCanonicalHTML(address) {
                        let label = contents.map { $0.canonicalHTML(in: 0..<$0.displayLength, address: nil) }.joined()
                        return NativeProseLine.richOpening + link.updating(address).htmlOpening + label + "</a></span>"
                    }
                    let updated = (closing as NSString).replacingCharacters(in: destination, with: address)
                    return opening + inner + updated
                }
                if html { return contents.map(\.source).joined() }
                return NativeProseLine.richOpening + contents.map {
                    $0.canonicalHTML(in: 0..<$0.displayLength, address: nil)
                }.joined() + "</span>"
            }
            var position = offset
            let inner = contents.map { node in
                defer { position += node.displayLength }
                return node.replacingAddress(in: target, offset: position, address: address, html: html || style.isHTML)
            }.joined()
            return opening + inner + closing
        }

        func canonicalHTML(in range: Range<Int>, address: String?, inherited: NativeProseLink? = nil,
                           preserveLinks: Bool = false) -> String {
            switch self {
            case .plain, .escape:
                let text = (display as NSString).substring(with: NSRange(range))
                let body = NativeProseHTML.escape(text).replacingOccurrences(of: "\u{2028}", with: "<br/>")
                guard let address else { return body }
                let link = inherited?.updating(address) ?? .init(href: address)
                return link.htmlOpening + body + "</a>"
            case let .span(style, opening, children, closing):
                let link: NativeProseLink? = if case let .link(value, _, _) = style { value } else { inherited }
                var position = 0
                let body = children.compactMap { node -> String? in
                    let lower = max(0, range.lowerBound - position)
                    let upper = min(node.displayLength, range.upperBound - position)
                    position += node.displayLength
                    return lower < upper ? node.canonicalHTML(in: lower..<upper, address: address, inherited: link,
                                                               preserveLinks: preserveLinks) : nil
                }.joined()
                switch style {
                case let .link(value, _, _):
                    return preserveLinks ? value.htmlOpening + body + "</a>" : body
                case .html:
                    return opening == NativeProseLine.richOpening ? body : opening + body + closing
                case let .mark(mark):
                    let tag = switch mark {
                    case .bold: "strong"
                    case .italic: "em"
                    case .underline: "u"
                    case .strike: "s"
                    case .code: "code"
                    }
                    return "<" + tag + ">" + body + "</" + tag + ">"
                }
            }
        }
    }

    let source: String
    let role: Role
    let fenceIn: String?
    let fenceOut: String?
    private(set) var tableID: UUID?
    private(set) var table: NativeProseTable?
    private(set) var imageID: UUID?
    private(set) var image: NativeProseImage?
    private(set) var columnsID: UUID?
    private(set) var columns: NativeProseColumns?
    private(set) var structuredListID: UUID?
    private(set) var structuredList: NativeProseList?
    private let prefix: String
    private let lead: String
    private let contents: [Inline]

    var runs: [Run] {
        let marker = lead.isEmpty ? [] : [Run(text: lead, marks: [])]
        return marker + contents.flatMap { $0.runs() }
    }
    var display: String { lead + contents.map(\.display).joined() }
    var leadLength: Int { lead.utf16.count }
    var displayLength: Int { leadLength + contents.reduce(0) { $0 + $1.displayLength } }
    var isAttachment: Bool { role == .table || role == .image || role == .columns || role == .structuredList || role == .divider }

    init(literal text: String) {
        source = text
        role = .literal
        fenceIn = nil
        fenceOut = nil
        prefix = ""
        lead = ""
        contents = [.plain(text)]
    }

    init(table: NativeProseTable, id: UUID = UUID()) {
        self.table = table
        tableID = id
        source = table.source
        role = .table
        fenceIn = nil
        fenceOut = nil
        prefix = ""
        lead = ""
        contents = [.escape(source: table.source, text: NativeProseTable.attachmentCharacter)]
    }

    init(image: NativeProseImage, id: UUID = UUID()) {
        self.image = image
        imageID = id
        source = image.source
        role = .image
        fenceIn = nil
        fenceOut = nil
        prefix = ""
        lead = ""
        contents = [.escape(source: image.source, text: NativeProseTable.attachmentCharacter)]
    }

    init(columns: NativeProseColumns, id: UUID = UUID()) {
        self.columns = columns
        columnsID = id
        source = columns.source
        role = .columns
        fenceIn = nil
        fenceOut = nil
        prefix = ""
        lead = ""
        contents = [.escape(source: source, text: NativeProseTable.attachmentCharacter)]
    }

    init(structuredList: NativeProseList, id: UUID = UUID()) {
        self.structuredList = structuredList
        structuredListID = id
        source = structuredList.source
        role = .structuredList
        fenceIn = nil
        fenceOut = nil
        prefix = ""
        lead = ""
        contents = [.escape(source: source, text: NativeProseTable.attachmentCharacter)]
    }

    var links: [LinkSpan] {
        var result: [LinkSpan] = []
        var offset = leadLength
        for run in contents.flatMap({ $0.runs() }) {
            let end = offset + run.text.utf16.count
            if let link = run.link, offset < end {
                if let previous = result.last, previous.link == link, previous.range.upperBound == offset {
                    result[result.count - 1] = .init(range: previous.range.lowerBound..<end, link: link)
                } else {
                    result.append(.init(range: offset..<end, link: link))
                }
            }
            offset = end
        }
        return result
    }

    init(_ source: String, fence: String?, inlineOnly: Bool = false) {
        self.source = source
        fenceIn = fence
        if fence == nil && !inlineOnly && source == "---" {
            fenceOut = nil
            role = .divider; prefix = ""; lead = ""; contents = [.plain("\u{FFFC}")]
            return
        }
        if !inlineOnly, let marker = Self.match(Self.fencePattern, in: source, group: 1) {
            if let fence {
                let rest = source.drop(while: { $0 == " " || $0 == fence.first })
                fenceOut = marker.first == fence.first && marker.count >= fence.count && rest.allSatisfy(\.isWhitespace)
                    ? nil : fence
            } else { fenceOut = marker }
            role = .literal; prefix = ""; lead = ""; contents = [.plain(source)]
            return
        }
        fenceOut = fence
        if !inlineOnly && (fence != nil || source.trimmingCharacters(in: .whitespaces).hasPrefix("|")
            || source.trimmingCharacters(in: .whitespaces).hasPrefix("![")) {
            role = .literal
            prefix = ""
            lead = ""
            contents = [.plain(source)]
            return
        }
        let parts = inlineOnly ? (role: Role.body, prefix: "", lead: "") : Self.block(source)
        let body = String(source.dropFirst(parts.prefix.count))
        guard let parsed = Self.parse(body) else {
            role = .literal
            prefix = ""
            lead = ""
            contents = [.plain(source)]
            return
        }
        role = parts.role
        prefix = parts.prefix
        lead = parts.lead
        contents = parsed
    }

    func displayOffset(at offset: Int) -> Int {
        let prefixLength = prefix.utf16.count
        if offset < prefixLength { return min(offset, lead.utf16.count) }
        return lead.utf16.count + Self.displayOffset(in: contents, source: offset - prefixLength)
    }

    private static func displayOffset(in nodes: [Inline], source offset: Int) -> Int {
        var raw = offset
        var visible = 0
        for node in nodes {
            let length = node.source.utf16.count
            if raw < length { return visible + node.displayOffset(at: raw) }
            raw -= length
            visible += node.displayLength
        }
        return visible
    }

    func replacing(_ range: Range<Int>, with insertion: String) -> (String, Int) {
        if isAttachment {
            guard range.isEmpty, !insertion.isEmpty else { return (insertion, insertion.utf16.count) }
            if range.lowerBound == 0 {
                return (insertion + "\n\n" + source, insertion.utf16.count)
            }
            return (source + "\n\n" + insertion, source.utf16.count + 2 + insertion.utf16.count)
        }
        let shift = lead.utf16.count
        if range.lowerBound < shift {
            // A list marker is one structural unit. Selecting it unwraps the item.
            let plain = Self.slice(contents, 0..<max(0, range.lowerBound - shift))
            let suffix = Self.slice(contents, max(0, range.upperBound - shift)..<(displayLength - shift))
            return (plain + insertion + suffix, plain.utf16.count + insertion.utf16.count)
        }
        let body = (range.lowerBound - shift)..<(range.upperBound - shift)
        let (changed, caret) = Self.replacing(in: contents, range: body, with: insertion)
        return (prefix + changed, prefix.utf16.count + caret)
    }

    func leading(upTo offset: Int) -> String {
        if !lead.isEmpty && offset < lead.utf16.count { return "" }
        return prefix + Self.slice(contents, 0..<max(0, offset - lead.utf16.count))
    }

    func trailing(from offset: Int) -> String {
        let from = max(0, offset - lead.utf16.count)
        return Self.slice(contents, from..<(displayLength - lead.utf16.count))
    }

    func transferFragment(_ range: Range<Int>) -> String {
        guard !range.isEmpty else { return "" }
        if isAttachment { return source }
        let bodyRange = (range.lowerBound - leadLength)..<(range.upperBound - leadLength)
        let markdown = prefix + Self.slice(contents, bodyRange)
        let projected = NativeProseLine(markdown, fence: fenceIn)
        let expected = (display as NSString).substring(with: NSRange(range))
        let styledEdge = (expected.first?.isWhitespace == true && styled(at: range.lowerBound)) ||
            (expected.last?.isWhitespace == true && styled(at: range.upperBound - 1))
        if projected.role == role, projected.display == expected,
           !styledEdge || markdown.contains(Self.richOpening) { return markdown }

        // A split can leave a styled space at the edge or expose a Markdown block marker.
        var position = 0
        let html = contents.compactMap { node -> String? in
            let lower = max(0, bodyRange.lowerBound - position)
            let upper = min(node.displayLength, bodyRange.upperBound - position)
            position += node.displayLength
            return lower < upper ? node.canonicalHTML(in: lower..<upper, address: nil, preserveLinks: true) : nil
        }.joined()
        return prefix + Self.richOpening + html + "</span>"
    }

    private func styled(at offset: Int) -> Bool {
        var position = offset
        for run in runs {
            let length = run.text.utf16.count
            if position < length { return !run.marks.isEmpty || run.link != nil || run.upright }
            position -= length
        }
        return false
    }

    func settingAddress(in range: Range<Int>, address: String?, replacesExisting: Bool) -> String? {
        guard role != .literal, !isAttachment, range.lowerBound >= leadLength, range.upperBound <= displayLength else {
            return nil
        }
        let body = (range.lowerBound - leadLength)..<(range.upperBound - leadLength)
        if replacesExisting {
            var position = 0
            return prefix + contents.map { node in
                defer { position += node.displayLength }
                return node.replacingAddress(in: body, offset: position, address: address, html: false)
            }.joined()
        }
        guard let address else { return nil }
        let before = Self.slice(contents, 0..<body.lowerBound)
        let after = Self.slice(contents, body.upperBound..<(displayLength - leadLength))
        let wrapped: String
        if body.isEmpty {
            let link = NativeProseLink(href: address)
            wrapped = link.htmlOpening + NativeProseHTML.escape(address) + "</a>"
        } else {
            var position = 0
            wrapped = contents.compactMap { node -> String? in
                let lower = max(0, body.lowerBound - position)
                let upper = min(node.displayLength, body.upperBound - position)
                position += node.displayLength
                return lower < upper ? node.canonicalHTML(in: lower..<upper, address: address) : nil
            }.joined()
        }
        return prefix + before + Self.richOpening + wrapped + "</span>" + after
    }

    func formatting(_ range: Range<Int>, mark: NativeProseMark) -> String? {
        guard role != .literal, !isAttachment, !range.isEmpty, range.lowerBound >= lead.utf16.count else { return nil }
        let offset = lead.utf16.count
        let target = (range.lowerBound - offset)..<(range.upperBound - offset)
        if let activeSpan = Self.singleNode(in: contents, range: target),
           case let .span(.mark(active), _, inner, _) = activeSpan.node, active == mark {
            let start = Self.slice(contents, 0..<target.lowerBound)
            let end = Self.slice(contents, target.upperBound..<(displayLength - offset))
            let local = (target.lowerBound - activeSpan.offset)..<(target.upperBound - activeSpan.offset)
            return prefix + start + Self.slice(inner, local) + end
        }
        let selected = Self.slice(contents, target)
        guard let first = selected.first, !first.isWhitespace,
              let last = selected.last, !last.isWhitespace,
              mark != .code || !selected.contains("`") else { return nil }
        let start = Self.slice(contents, 0..<target.lowerBound)
        let end = Self.slice(contents, target.upperBound..<(displayLength - offset))
        return prefix + start + mark.rawValue + selected + mark.rawValue + end
    }

    func changingBlock(to newRole: Role) -> String? {
        guard role != .literal, !isAttachment else { return nil }
        let newPrefix: String
        switch newRole {
        case .body: newPrefix = ""
        case let .heading(level): newPrefix = String(repeating: "#", count: level) + " "
        case .quote: newPrefix = "> "
        case .list: newPrefix = "- "
        case let .check(checked): newPrefix = checked ? "- [x] " : "- [ ] "
        case .table, .image, .columns, .structuredList, .divider, .literal: return nil
        }
        return newPrefix + contents.map(\.source).joined()
    }

    func cellInlineHTML() -> String? {
        guard !isAttachment else { return nil }
        return contents.map { node in
            node.canonicalHTML(in: 0..<node.displayLength, address: nil, preserveLinks: true)
        }.joined()
    }

    private static func slice(_ nodes: [Inline], _ range: Range<Int>) -> String {
        var cursor = 0
        return nodes.compactMap { node in
            let lower = max(0, range.lowerBound - cursor)
            let upper = min(node.displayLength, range.upperBound - cursor)
            cursor += node.displayLength
            return lower < upper ? node.slice(lower..<upper) : nil
        }.joined()
    }

    private static func singleNode(in nodes: [Inline], range: Range<Int>) -> (index: Int, node: Inline, offset: Int)? {
        var offset = 0
        for (index, node) in nodes.enumerated() {
            let end = offset + node.displayLength
            if range.lowerBound >= offset, range.upperBound <= end {
                return (index, node, offset)
            }
            offset = end
        }
        return nil
    }

    private static func replacing(in nodes: [Inline], range: Range<Int>, with value: String,
                                  html: Bool = false) -> (String, Int) {
        if !value.contains("\n"), let match = singleNode(in: nodes, range: range),
           case let .span(decoration, opening, inner, closing) = match.node,
           !range.isEmpty || (range.lowerBound > match.offset && range.lowerBound < match.offset + match.node.displayLength) {
            let local = (range.lowerBound - match.offset)..<(range.upperBound - match.offset)
            let previous = nodes[..<match.index].map(\.source).joined()
            let next = nodes[(match.index + 1)...].map(\.source).joined()
            let (edited, caret) = replacing(in: inner, range: local, with: value, html: html || decoration.isHTML)
            // Let the native editor remove an entire marked span in one deletion.
            guard !edited.isEmpty else { return (previous + next, previous.utf16.count) }
            if case .mark(.code) = decoration, edited.contains(opening) {
                let length = opening.utf16.count + 1
                let delimiter = String(repeating: "`", count: length)
                return (previous + delimiter + edited + delimiter + next, previous.utf16.count + length + caret)
            }
            return (previous + opening + edited + closing + next, previous.utf16.count + opening.utf16.count + caret)
        }
        let before = slice(nodes, 0..<range.lowerBound)
        let length = nodes.reduce(0) { $0 + $1.displayLength }
        let after = slice(nodes, range.upperBound..<length)
        let inserted = html ? NativeProseHTML.escape(value) : value
        return (before + inserted + after, before.utf16.count + inserted.utf16.count)
    }

    private static let blockPattern = try! NSRegularExpression(pattern: #"^[ ]{0,3}(#{1,6}[ \t]|>[ \t]|[-+*][ \t]\[[xX ]\][ \t]|[-+*][ \t]|\d{1,9}[.)][ \t])"#)
    private static let fencePattern = try! NSRegularExpression(pattern: #"^[ ]{0,3}(`{3,}|~{3,})"#)
    private static let inlinePattern = try! NSRegularExpression(pattern: #"\\[[:punct:]]|`+|\*{1,3}|_{1,3}|~~|\+\+|!?\[|\]|<[A-Za-z/!]|&(?:#[xX][a-fA-F0-9]+|#[0-9]+|[a-zA-Z]+);"#)

    private static func match(_ pattern: NSRegularExpression, in value: String, group: Int) -> String? {
        guard let found = pattern.firstMatch(in: value, range: NSRange(value.startIndex..., in: value)),
              let range = Range(found.range(at: group), in: value) else { return nil }
        return String(value[range])
    }

    private static func block(_ source: String) -> (role: Role, prefix: String, lead: String) {
        guard let prefix = match(blockPattern, in: source, group: 0) else { return (.body, "", "") }
        let type = prefix.drop(while: { $0 == " " })
        if type.first == "#" { return (.heading(type.prefix(while: { $0 == "#" }).count), prefix, "") }
        if type.first == ">" { return (.quote, prefix, "") }
        if type.contains("[") {
            let checked = type.contains("[x]") || type.contains("[X]")
            return (.check(checked), prefix, checked ? "☑ " : "☐ ")
        }
        if type.first?.isNumber == true { return (.list, prefix, prefix) }
        return (.list, prefix, "• ")
    }

    private struct Token {
        let range: NSRange
        let raw: String
        var node: Inline? = nil
    }

    private static func parse(_ input: String, depth: Int = 0, allowsLinks: Bool = true) -> [Inline]? {
        guard !input.isEmpty else { return [] }
        guard depth < 12 else { return [.plain(input)] }
        let text = input as NSString
        let matches = inlinePattern.matches(in: input, range: NSRange(location: 0, length: text.length))
        guard let tokens = tokenize(input, text: text, matches: matches, depth: depth, allowsLinks: allowsLinks) else {
            return nil
        }
        var closer = Array<Int?>(repeating: nil, count: tokens.count)
        var nearest: [String: Int] = [:]
        for index in tokens.indices.reversed() where tokens[index].node == nil {
            let position = tokens[index].range.location
            let marker = tokens[index].raw
            closer[index] = nearest[marker]
            if position > 0, !isWhitespace(text.character(at: position - 1)) { nearest[marker] = index }
        }

        var fragments: [Inline] = []
        var cursor = 0
        var index = 0
        while index < tokens.count {
            let token = tokens[index]
            index += 1
            guard token.range.location >= cursor else { continue }
            let node: Inline
            if let atom = token.node {
                node = atom
            } else {
                let marker = token.raw
                let start = NSMaxRange(token.range)
                guard start < text.length, !isWhitespace(text.character(at: start)),
                      var closing = closer[index - 1] else { continue }
                if tokens[closing].range.location == start {
                    guard let next = closer[closing] else { continue }
                    closing = next
                }
                let end = tokens[closing].range.location
                let inner = text.substring(with: NSRange(start..<end))
                guard let children = parse(inner, depth: depth + 1, allowsLinks: allowsLinks) else { return nil }
                switch marker {
                case "***", "___":
                    node = .span(.mark(.bold), opening: marker, contents: [
                        .span(.mark(.italic), opening: "", contents: children, closing: "")
                    ], closing: marker)
                default:
                    let mark: NativeProseMark = switch marker {
                    case "**", "__": .bold
                    case "*", "_": .italic
                    case "++": .underline
                    default: .strike
                    }
                    node = .span(.mark(mark), opening: marker, contents: children, closing: marker)
                }
                index = closing + 1
            }
            if token.range.location > cursor {
                fragments.append(.plain(text.substring(with: NSRange(cursor..<token.range.location))))
            }
            fragments.append(node)
            cursor = token.range.location + node.source.utf16.count
        }
        if cursor < text.length { fragments.append(.plain(text.substring(from: cursor))) }
        return fragments
    }

    private static func tokenize(_ input: String, text: NSString, matches: [NSTextCheckingResult],
                                 depth: Int, allowsLinks: Bool) -> [Token]? {
        let raw = matches.map { Token(range: $0.range, raw: text.substring(with: $0.range)) }
        var bracketEnds: [Int: Int] = [:]
        var brackets: [Int] = []
        for token in raw {
            if token.raw == "[" || token.raw == "![" {
                brackets.append(token.range.location)
            } else if token.raw == "]", let opening = brackets.popLast() {
                bracketEnds[opening] = token.range.location
            }
        }

        var codeEnds: [Int: Int] = [:]
        var nextCode: [Int: Int] = [:]
        for token in raw.reversed() where token.raw.first == "`" {
            let length = token.range.length
            codeEnds[token.range.location] = nextCode[length]
            nextCode[length] = token.range.location
        }

        var result: [Token] = []
        var covered = 0
        for var token in raw where token.range.location >= covered {
            let start = token.range.location
            if token.raw.hasPrefix("\\") {
                token.node = .escape(source: token.raw, text: String(token.raw.dropFirst()))
            } else if token.raw.hasPrefix("&") {
                guard let value = NativeProseHTML.entity(token.raw) else { continue }
                token.node = .escape(source: token.raw, text: value)
            } else if token.raw.hasPrefix("`") {
                guard let closing = codeEnds[start] else { continue }
                let label = text.substring(with: NSRange(NSMaxRange(token.range)..<closing))
                token.node = .span(.mark(.code), opening: token.raw, contents: [.plain(label)], closing: token.raw)
            } else if token.raw.hasPrefix("<") {
                var end = start
                guard let markup = htmlSpan(input, text: text, offset: &end, depth: 0, allowsLinks: allowsLinks) else {
                    return nil
                }
                token.node = markup
            } else if token.raw == "[" || token.raw == "![" {
                guard let end = bracketEnds[start], end + 1 < text.length else { continue }
                let label = text.substring(with: NSRange(NSMaxRange(token.range)..<end))
                guard let link = NativeMarkdownLink.parse(in: text, closeLabel: end, label: label) else { continue }
                if token.raw == "![" || !allowsLinks {
                    token.node = .plain(text.substring(with: NSRange(start..<link.end)))
                } else {
                    guard let label = parse(link.label, depth: depth + 1, allowsLinks: false),
                          !label.isEmpty else { continue }
                    token.node = .span(.link(link.link, destination: link.destination, html: false),
                        opening: "[", contents: label, closing: link.closing)
                }
            } else if token.raw == "]" {
                continue
            }
            if let node = token.node { covered = start + node.source.utf16.count }
            result.append(token)
        }
        return result
    }

    private static func htmlSpan(_ input: String, text: NSString, offset: inout Int, depth: Int,
                                 allowsLinks: Bool) -> Inline? {
        guard depth < 16, let opening = NativeProseHTML.tag(in: input, text: text, at: offset),
              !opening.closing else { return nil }
        offset = NSMaxRange(opening.range)
        if opening.name == "br" { return .escape(source: opening.source, text: "\u{2028}") }
        let decoration: Decoration
        if let link = opening.link, let address = opening.attributes["href"], allowsLinks {
            decoration = .link(link, destination: address.range, html: true)
        } else {
            guard opening.name != "a" else { return nil }
            let styles: [String: NativeProseMark] = ["strong": .bold, "em": .italic, "u": .underline, "s": .strike, "code": .code]
            decoration = .html(styles[opening.name], upright: opening.attributes["data-inline-normal"]?.value == "true")
        }
        var children: [Inline] = []
        while offset < text.length {
            if text.character(at: offset) != 60 {
                let rest = NSRange(location: offset, length: text.length - offset)
                let tag = text.range(of: "<", range: rest)
                let end = tag.location == NSNotFound ? text.length : tag.location
                children.append(contentsOf: htmlText(text.substring(with: NSRange(offset..<end))))
                offset = end
                continue
            }
            if let closing = NativeProseHTML.tag(in: input, text: text, at: offset), closing.closing {
                guard closing.name == opening.name, !children.isEmpty else { return nil }
                offset = NSMaxRange(closing.range)
                return .span(decoration, opening: opening.source, contents: children, closing: closing.source)
            }
            guard let child = htmlSpan(input, text: text, offset: &offset, depth: depth + 1,
                                       allowsLinks: allowsLinks && opening.name != "a") else { return nil }
            children.append(child)
        }
        return nil
    }

    private static func htmlText(_ value: String) -> [Inline] {
        let text = value as NSString
        var cursor = 0
        var result: [Inline] = []
        for entity in NativeProseHTML.entityPattern.matches(in: value, range: NSRange(location: 0, length: text.length)) {
            let source = text.substring(with: entity.range)
            guard let decoded = NativeProseHTML.entity(source) else { continue }
            if entity.range.location > cursor {
                result.append(.plain(text.substring(with: NSRange(cursor..<entity.range.location))))
            }
            result.append(.escape(source: source, text: decoded))
            cursor = NSMaxRange(entity.range)
        }
        if cursor < text.length { result.append(.plain(text.substring(from: cursor))) }
        return result
    }

    private static func isWhitespace(_ codeUnit: UInt16) -> Bool {
        UnicodeScalar(codeUnit).map { CharacterSet.whitespacesAndNewlines.contains($0) } ?? false
    }
}

struct NativeProseSource {
    struct SourceBlock {
        let range: Range<Int>
        let line: NativeProseLine
    }

    private(set) var lines: [NativeProseLine]
    private let inlineOnly: Bool
    private let literal: Bool
    var markdown: String { lines.map(\.source).joined(separator: "\n") }
    var display: String { lines.map(\.display).joined(separator: "\n") }

    init(_ markdown: String, inlineOnly: Bool = false, literal: Bool = false) {
        self.inlineOnly = inlineOnly || literal
        self.literal = literal
        lines = Self.parse(markdown.components(separatedBy: "\n"), fence: nil, inlineOnly: inlineOnly, literal: literal)
    }

    struct Edit {
        let previous: NSRange
        let updated: Range<Int>
        let selection: NSRange
        var listFocus: ListFocus? = nil
    }

    struct ListFocus {
        let list: UUID
        let block: UUID
        let selection: NSRange
    }

    struct LinkIntent: Equatable {
        let selection: NSRange
        let target: NSRange
        let existing: NativeProseLink?
    }

    func linkIntent(at selection: NSRange) -> LinkIntent? {
        guard selection.location != NSNotFound, NSMaxRange(selection) <= display.utf16.count else { return nil }
        let start = line(at: selection.location)
        let end = line(at: NSMaxRange(selection))
        guard start.offset >= lines[start.index].leadLength,
              (start.index...end.index).allSatisfy({ lines[$0].role != .literal && !lines[$0].isAttachment }) else { return nil }
        if start.index == end.index,
           let link = lines[start.index].links.first(where: {
               $0.range.lowerBound <= start.offset && $0.range.upperBound >= end.offset &&
               ($0.range.upperBound > start.offset || selection.length != 0)
           }) {
            return .init(selection: selection,
                target: NSRange(location: start.start + link.range.lowerBound, length: link.range.count),
                existing: link.link)
        }
        return .init(selection: selection, target: selection, existing: nil)
    }

    mutating func setLink(_ intent: LinkIntent, address: String?) -> Edit? {
        guard linkIntent(at: intent.selection) == intent,
              address.map(NativeProseLink.isAllowed) ?? (intent.existing != nil) else { return nil }
        let first = line(at: intent.target.location)
        let last = line(at: NSMaxRange(intent.target))
        var rewritten: [String] = []
        for index in first.index...last.index {
            let line = lines[index]
            let lower = index == first.index ? first.offset : line.leadLength
            let upper = index == last.index ? last.offset : line.displayLength
            if lower >= upper && (intent.target.length > 0 || index != first.index) {
                rewritten.append(line.source)
                continue
            }
            guard lower <= upper,
                  let raw = line.settingAddress(in: lower..<upper, address: address,
                    replacesExisting: intent.existing != nil) else { return nil }
            let newLine = NativeProseLine(raw, fence: line.fenceIn, inlineOnly: inlineOnly)
            let expected = if intent.target.length == 0, let address {
                (line.display as NSString).replacingCharacters(in: NSRange(location: lower, length: 0), with: address)
            } else { line.display }
            guard newLine.display == expected else { return nil }
            rewritten.append(raw)
        }
        let source = rewritten.joined(separator: "\n")
        guard source != lines[first.index...last.index].map(\.source).joined(separator: "\n") else { return nil }
        let change = update(first: first, last: last, raw: source, rawCaret: 0)
        let selection = if intent.target.length == 0, let address {
            NSRange(location: intent.target.location + address.utf16.count, length: 0)
        } else { intent.selection }
        return .init(previous: change.previous, updated: change.updated, selection: selection)
    }

    func line(at offset: Int) -> (index: Int, start: Int, offset: Int) {
        var start = 0
        for (index, line) in lines.enumerated() {
            if offset <= start + line.displayLength || index == lines.count - 1 {
                return (index, start, min(max(0, offset - start), line.displayLength))
            }
            start += line.displayLength + 1
        }
        return (0, 0, 0)
    }

    mutating func replace(_ range: NSRange, with text: String) -> Edit {
        let first = line(at: range.location)
        let last = line(at: NSMaxRange(range))
        let start = lines[first.index]
        let end = lines[last.index]
        let raw: (String, Int)
        if first.index == last.index {
            raw = start.replacing(first.offset..<last.offset, with: text)
        } else {
            let afterAttachment = start.isAttachment && first.offset == start.displayLength
            let beforeAttachment = end.isAttachment && last.offset == 0
            let leading = start.leading(upTo: first.offset) + (afterAttachment ? "\n\n" : "") + text
            raw = (leading + (beforeAttachment ? "\n\n" : "") + end.trailing(from: last.offset), leading.utf16.count)
        }
        return update(first: first, last: last, raw: raw.0, rawCaret: raw.1)
    }

    mutating func format(_ selection: NSRange, mark: NativeProseMark) -> Edit? {
        let first = line(at: selection.location)
        let last = line(at: NSMaxRange(selection))
        guard first.index == last.index,
              let value = lines[first.index].formatting(first.offset..<last.offset, mark: mark) else { return nil }
        let presentation = NativeProseLine(value, fence: lines[first.index].fenceIn, inlineOnly: inlineOnly)
        guard presentation.display == lines[first.index].display else { return nil }
        let edit = update(first: first, last: last, raw: value, rawCaret: 0)
        return .init(previous: edit.previous, updated: edit.updated, selection: selection)
    }

    mutating func setBlock(in selection: NSRange, role: NativeProseLine.Role) -> Edit? {
        guard !inlineOnly else { return nil }
        let point = line(at: selection.location)
        let end = line(at: NSMaxRange(selection))
        let previous = lines[point.index]
        guard point.index == end.index, let next = previous.changingBlock(to: role),
              next != previous.source else { return nil }
        let edit = update(first: point, last: point, raw: next, rawCaret: 0)
        let changed = lines[point.index]
        let start = max(changed.leadLength, point.offset + changed.leadLength - previous.leadLength)
        let finish = max(start, end.offset + changed.leadLength - previous.leadLength)
        return .init(previous: edit.previous, updated: edit.updated,
            selection: NSRange(location: point.start + start, length: finish - start))
    }

    mutating func insertTable(at selection: NSRange, replacingSlash: Bool = false) -> Edit? {
        insertHostedBlock(NativeProseTable.blank().source, at: selection, replacingSlash: replacingSlash)
    }

    mutating func insertColumns(at selection: NSRange, replacingSlash: Bool = false) -> Edit? {
        guard let columns = NativeProseColumns.blank() else { return nil }
        return insertHostedBlock(columns.source, at: selection, replacingSlash: replacingSlash)
    }

    func slashQuery(in range: NSRange) -> String? {
        guard !inlineOnly, range.length > 0, range.location >= 0,
              range.location <= display.utf16.count - range.length else { return nil }
        let point = line(at: range.location)
        let line = lines[point.index]
        let local = NSRange(location: point.offset, length: range.length)
        guard !line.isAttachment, line.role != .literal, point.offset >= line.leadLength,
              NSMaxRange(local) <= line.displayLength,
              !line.links.contains(where: { $0.range.overlaps(local.location..<NSMaxRange(local)) }) else { return nil }
        let text = line.display as NSString
        let literal = text.substring(with: local)
        guard literal.first == "/", !literal.dropFirst().contains(where: { $0 == "/" || $0.isNewline }),
              point.offset == line.leadLength || text.substring(to: point.offset).last?.isWhitespace == true else { return nil }
        var offset = 0
        for run in line.runs {
            let end = offset + run.text.utf16.count
            if run.marks.contains(.code), (offset..<end).overlaps(local.location..<NSMaxRange(local)) { return nil }
            offset = end
        }
        return String(literal.dropFirst())
    }

    mutating func applySlash(_ command: NativeProseSlashCommand, range: NSRange, image: NativeProseImage? = nil) -> Edit? {
        guard slashQuery(in: range) != nil else { return nil }
        let point = line(at: range.location)
        let original = lines[point.index]
        let removed = original.replacing(point.offset..<(point.offset + range.length), with: "")
        let remaining = NativeProseLine(removed.0, fence: nil)
        let raw: String
        let caret: Int
        switch command {
        case .text, .heading1, .heading2, .heading3, .heading4, .bullet, .ordered, .task, .quote:
            let prefix: String = switch command {
            case .text: ""
            case .bullet: "- "
            case .ordered: "1. "
            case .task: "- [ ] "
            case .quote: "> "
            default: command.option.shortcut + " "
            }
            let body = remaining.changingBlock(to: .body) ?? remaining.source
            raw = prefix + body
            caret = prefix.utf16.count + max(0, removed.1 - (remaining.source.utf16.count - body.utf16.count))
        case .code:
            let body = (remaining.display as NSString).substring(from: remaining.leadLength)
            let fence = body.trimmingCharacters(in: .whitespaces).hasPrefix("```") ? "~~~" : "```"
            raw = fence + "\n" + body + "\n" + fence
            caret = fence.utf16.count + 1 + max(0, remaining.displayOffset(at: removed.1) - remaining.leadLength)
        case .divider, .table, .columns, .image:
            let structure: String
            switch command {
            case .table: structure = NativeProseTable.blank().source
            case .columns:
                guard let columns = NativeProseColumns.blank() else { return nil }
                structure = columns.source
            case .image:
                guard let image else { return nil }
                structure = image.source
            default: structure = "---"
            }
            let before = remaining.source.isEmpty ? "" : remaining.source + "\n\n"
            raw = before + structure + "\n\n"
            caret = raw.utf16.count
        case .duplicate:
            raw = remaining.source + "\n\n" + remaining.source
            caret = remaining.source.utf16.count + 2 + removed.1
        case .delete:
            if lines.count == 1 {
                return update(first: point, last: point, raw: "", rawCaret: 0)
            }
            var previous = self.range(ofLine: point.index)
            previous.length += 1
            if point.index == lines.count - 1 { previous.location -= 1 }
            lines.remove(at: point.index)
            return .init(previous: previous, updated: point.index..<point.index,
                         selection: .init(location: previous.location, length: 0))
        }
        return update(first: point, last: point, raw: raw, rawCaret: caret)
    }

    private mutating func insertHostedBlock(_ source: String, at selection: NSRange, replacingSlash: Bool) -> Edit? {
        let point = line(at: selection.location)
        let target = lines[point.index]
        guard !inlineOnly, target.role != .literal, !target.isAttachment,
              line(at: NSMaxRange(selection)).index == point.index else { return nil }
        let paragraph = replacingSlash ? "" : target.source
        let before = paragraph.isEmpty ? "" : paragraph + "\n\n"
        let replacement = before + source + "\n\n"
        return update(first: point, last: point, raw: replacement, rawCaret: replacement.utf16.count)
    }

    mutating func replaceColumns(_ columns: NativeProseColumns, id: UUID) -> Bool {
        guard let index = lines.firstIndex(where: { $0.columnsID == id }),
              lines[index].columns?.source != columns.source else { return false }
        lines[index] = .init(columns: columns, id: id)
        return true
    }

    func columnsRange(id: UUID) -> NSRange? {
        lines.firstIndex { $0.columnsID == id }.map { range(ofLine: $0) }
    }

    mutating func replaceList(_ list: NativeProseList, id: UUID) -> Bool {
        guard let index = lines.firstIndex(where: { $0.structuredListID == id }),
              lines[index].source != list.source else { return false }
        lines[index] = .init(structuredList: list, id: id)
        return true
    }

    func listRange(id: UUID) -> NSRange? {
        lines.firstIndex { $0.structuredListID == id }.map { range(ofLine: $0) }
    }

    mutating func replaceTable(_ table: NativeProseTable?, id: UUID) -> Edit? {
        guard let index = lines.firstIndex(where: { $0.tableID == id }),
              lines[index].table?.source != table?.source else { return nil }
        let previous = range(ofLine: index)
        if let table {
            lines[index] = .init(table: table, id: id)
        } else {
            lines[index] = .init("", fence: nil)
        }
        return .init(previous: previous, updated: index..<(index + 1),
            selection: NSRange(location: previous.location, length: 0))
    }

    func tableRange(id: UUID) -> NSRange? {
        lines.firstIndex { $0.tableID == id }.map { range(ofLine: $0) }
    }

    func imageRange(id: UUID) -> NSRange? {
        lines.firstIndex { $0.imageID == id }.map { range(ofLine: $0) }
    }

    func image(id: UUID) -> NativeProseImage? {
        lines.first { $0.imageID == id }?.image
    }

    private struct ListMediaTarget {
        let block: NativeProseList.MarkdownBlock
        let selection: NSRange
    }

    private func listMediaTarget(_ block: NativeProseList.MarkdownBlock, at selection: NSRange) -> ListMediaTarget? {
        let first = line(at: selection.location)
        let last = line(at: NSMaxRange(selection))
        guard let lower = block.offset(in: first.index, at: first.offset),
              let upper = block.offset(in: last.index, at: last.offset), lower <= upper else { return nil }
        return .init(block: block, selection: NSRange(lower..<upper))
    }

    private mutating func editMediaInList(_ target: ListMediaTarget,
                                         change: (inout NativeProseSource, NSRange) -> Edit?) -> Edit? {
        var paragraph = NativeProseSource(target.block.paragraph)
        guard let edit = change(&paragraph, target.selection),
              let list = target.block.list.replacingBlock(target.block.target.id, markdown: paragraph.markdown) else { return nil }
        let indices = target.block.lines
        let from = range(ofLine: indices.lowerBound).location
        let to = NSMaxRange(range(ofLine: indices.upperBound - 1))
        let id = UUID()
        var replacement = [NativeProseLine(structuredList: list, id: id)]
        let leadingSeparator = indices.lowerBound > 0 && !lines[indices.lowerBound - 1].source.isEmpty
        if leadingSeparator { replacement.insert(.init("", fence: nil), at: 0) }
        if lines.indices.contains(indices.upperBound), !lines[indices.upperBound].source.isEmpty {
            replacement.append(.init("", fence: nil))
        }
        lines.replaceSubrange(indices, with: replacement)
        return .init(previous: NSRange(from..<to), updated: indices.lowerBound..<(indices.lowerBound + replacement.count),
                     selection: .init(location: from + (leadingSeparator ? 2 : 1), length: 0),
                     listFocus: .init(list: id, block: target.block.target.id, selection: edit.selection))
    }

    func canInsertImage(at selection: NSRange, replacingCommand: Bool = false) -> Bool {
        let length = display.utf16.count
        guard !inlineOnly, (0...length).contains(selection.location), selection.length >= 0,
              selection.length <= length - selection.location else { return false }
        let start = line(at: selection.location)
        let line = lines[start.index]
        guard line.fenceIn == nil, line.fenceOut == nil else { return false }
        if replacingCommand, !line.display.lowercased().hasSuffix("/image") &&
            !line.display.lowercased().hasSuffix("/изображение") { return false }
        switch NativeProseList.markdownPlacement(in: lines, around: start.index) {
        case .protected: return false
        case let .paragraph(block):
            guard let target = listMediaTarget(block, at: selection) else { return false }
            return NativeProseSource(target.block.paragraph).canInsertImage(at: target.selection, replacingCommand: replacingCommand)
        case .outside: break
        }
        guard self.line(at: NSMaxRange(selection)).index == start.index else { return false }
        if replacingCommand {
            return selection.length == 0 && start.offset == line.displayLength &&
                ["/image", "/изображение"].contains(line.source.lowercased())
        }
        switch line.role {
        case .body, .heading, .quote: return true
        default: return false
        }
    }

    mutating func insertImage(_ image: NativeProseImage, at selection: NSRange,
                              replacingCommand: Bool = false) -> Edit? {
        guard canInsertImage(at: selection, replacingCommand: replacingCommand) else { return nil }
        let target = line(at: selection.location)
        if case let .paragraph(block) = NativeProseList.markdownPlacement(in: lines, around: target.index) {
            guard let list = listMediaTarget(block, at: selection) else { return nil }
            return editMediaInList(list) { $0.insertImage(image, at: $1, replacingCommand: replacingCommand) }
        }
        let paragraph = replacingCommand ? "" : lines[target.index].source
        let before = paragraph.isEmpty ? "" : paragraph + "\n\n"
        let following = target.index + 1
        let hasEmptyLine = lines.indices.contains(following) && lines[following].source.isEmpty
        let raw = before + image.source + (hasEmptyLine ? "" : "\n")
        let edit = update(first: target, last: target, raw: raw, rawCaret: raw.utf16.count)
        let caret = edit.selection.location + (hasEmptyLine ? 1 : 0)
        return .init(previous: edit.previous, updated: edit.updated, selection: .init(location: caret, length: 0))
    }

    func canTransferImages(at range: NSRange) -> Bool {
        let length = max(0, lines.reduce(0) { $0 + $1.displayLength + 1 } - 1)
        guard !inlineOnly, (0...length).contains(range.location), range.length >= 0,
              range.length <= length - range.location else { return false }
        let first = line(at: range.location)
        let last = line(at: NSMaxRange(range))
        switch NativeProseList.markdownPlacement(in: lines, around: first.index) {
        case .protected: return false
        case let .paragraph(block):
            guard let target = listMediaTarget(block, at: range) else { return false }
            return NativeProseSource(target.block.paragraph).canTransferImages(at: target.selection)
        case .outside:
            if first.index != last.index {
                guard case .outside = NativeProseList.markdownPlacement(in: lines, around: last.index),
                      !lines[first.index...last.index].contains(where: NativeProseList.hasMarkdownMarker) else { return false }
            }
        }
        guard first.offset >= lines[first.index].leadLength, last.offset >= lines[last.index].leadLength else { return false }
        return lines[first.index...last.index].allSatisfy {
            switch $0.role {
            case .body, .heading, .quote, .image, .table: true
            default: false
            }
        }
    }

    mutating func transferImages(_ images: [NativeProseImage], at range: NSRange) -> Edit? {
        guard !images.isEmpty, canTransferImages(at: range) else { return nil }
        let first = line(at: range.location)
        let last = line(at: NSMaxRange(range))
        if case let .paragraph(block) = NativeProseList.markdownPlacement(in: lines, around: first.index) {
            guard let target = listMediaTarget(block, at: range) else { return nil }
            return editMediaInList(target) { $0.transferImages(images, at: $1) }
        }
        let firstLine = lines[first.index]
        let before = firstLine.transferFragment(firstLine.leadLength..<first.offset)
        let lastLine = lines[last.index]
        let after = lastLine.transferFragment(last.offset..<lastLine.displayLength)
        let following = last.index + 1
        let reuseBlank = after.isEmpty && lines.indices.contains(following) && lines[following].source.isEmpty
        let prefix: String
        if !before.isEmpty {
            prefix = before + "\n\n"
        } else if first.index > 0, !lines[first.index - 1].source.isEmpty {
            prefix = "\n"
        } else {
            prefix = ""
        }
        let inserted = prefix + images.map(\.source).joined(separator: "\n\n")
        let raw = inserted + (reuseBlank ? "" : "\n") + (after.isEmpty ? "" : "\n" + after)
        let rawCaret = inserted.utf16.count + (reuseBlank ? 0 : 1)
        let changed = update(first: first, last: last, raw: raw, rawCaret: rawCaret)
        let caret = changed.selection.location + (reuseBlank ? 1 : 0)
        return .init(previous: changed.previous, updated: changed.updated, selection: .init(location: caret, length: 0))
    }

    mutating func replaceImage(_ image: NativeProseImage, id: UUID) -> NSRange? {
        guard let index = lines.firstIndex(where: { $0.imageID == id }),
              lines[index].image?.source != image.source else { return nil }
        lines[index] = .init(image: image, id: id)
        return range(ofLine: index)
    }

    mutating func addParagraphAfterImage(id: UUID) -> Edit? {
        guard let index = lines.firstIndex(where: { $0.imageID == id }) else { return nil }
        let range = range(ofLine: index)
        let next = index + 1
        guard !lines.indices.contains(next) || !lines[next].source.isEmpty else { return nil }
        lines.insert(.init("", fence: nil), at: next)
        return .init(previous: range, updated: index..<(next + 1),
                     selection: NSRange(location: NSMaxRange(range) + 1, length: 0))
    }

    mutating func appendQuestion() -> Edit? {
        guard !inlineOnly, let last = lines.last else { return nil }
        let index = lines.count - 1
        let previous = range(ofLine: index)
        if last.source.isEmpty, last.fenceOut == nil, index == 0 || lines[index - 1].source.isEmpty {
            lines.removeLast()
        } else if let fence = last.fenceOut {
            lines.append(.init(fence, fence: fence))
            lines.append(.init("", fence: nil))
        } else if !last.source.isEmpty {
            lines.append(.init("", fence: nil))
        }
        let heading = lines.count
        lines.append(contentsOf: [.init("### ", fence: nil), .init("", fence: nil), .init("", fence: nil)])
        return .init(previous: previous, updated: index..<lines.count,
                     selection: .init(location: range(ofLine: heading).location, length: 0))
    }

    func captionHTML() -> String? {
        guard lines.allSatisfy({ $0.role == .body }) else { return nil }
        return lines.compactMap { $0.cellInlineHTML() }.joined(separator: "<br/>")
    }

    private func range(ofLine index: Int) -> NSRange {
        let offset = lines[..<index].reduce(0) { $0 + $1.displayLength + 1 }
        return NSRange(location: offset, length: lines[index].displayLength)
    }

    func tableCellHTML(opening: String?, closing: String?) -> String? {
        var output = ""
        var paragraph = ""
        var firstBlock = true
        var afterImage = false
        func append(_ block: String) {
            let start = firstBlock ? opening ?? "<p>" : "<p>"
            let end = firstBlock ? closing ?? "</p>" : "</p>"
            output += start + block + end
            firstBlock = false
        }
        for (index, line) in lines.enumerated() {
            if let list = line.structuredList {
                if !paragraph.isEmpty { append(paragraph); paragraph = "" }
                output += list.markup
                afterImage = false
                continue
            }
            if let image = line.image {
                if !paragraph.isEmpty { append(paragraph); paragraph = "" }
                output += image.cellMarkup
                afterImage = true
                continue
            }
            if line.source.isEmpty {
                if !paragraph.isEmpty { append(paragraph); paragraph = "" }
                if afterImage {
                    let nextIsImage = lines.indices.contains(index + 1) && lines[index + 1].image != nil
                    if !nextIsImage { output += "<p></p>" }
                    afterImage = false
                }
                continue
            }
            guard let inline = line.cellInlineHTML() else { return nil }
            afterImage = false
            if !paragraph.isEmpty { paragraph += "<br/>" }
            paragraph += inline
        }
        if !paragraph.isEmpty || output.isEmpty { append(paragraph) }
        return output
    }

    private mutating func update(first: (index: Int, start: Int, offset: Int),
                                 last: (index: Int, start: Int, offset: Int),
                                 raw: String, rawCaret: Int) -> Edit {
        let incoming = raw.components(separatedBy: "\n")
        var next = Self.parse(incoming, fence: lines[first.index].fenceIn, inlineOnly: inlineOnly, literal: literal)
        var rawOffset = rawCaret
        var nearest = first.start
        for line in next {
            if rawOffset <= line.source.utf16.count {
                nearest += line.displayOffset(at: rawOffset)
                break
            }
            rawOffset -= line.source.utf16.count + 1
            nearest += line.displayLength + 1
        }

        var tail = last.index
        var previousEnd = last.start + lines[tail].displayLength
        // Introducing or closing a fence changes only subsequent lines up to convergence.
        while tail + 1 < lines.count, lines[tail + 1].fenceIn != next.last?.fenceOut {
            tail += 1
            previousEnd += lines[tail].displayLength + 1
            next.append(contentsOf: Self.parse(lines[tail].source.components(separatedBy: "\n"),
                fence: next.last?.fenceOut, inlineOnly: inlineOnly, literal: literal))
        }
        lines.replaceSubrange(first.index...tail, with: next)
        return .init(previous: NSRange(first.start..<previousEnd),
            updated: first.index..<(first.index + next.count), selection: NSRange(location: nearest, length: 0))
    }

    private static func parse(_ fragments: [String], fence: String?, inlineOnly: Bool, literal: Bool) -> [NativeProseLine] {
        if literal { return fragments.map(NativeProseLine.init(literal:)) }
        return sourceBlocks(fragments, fence: fence, inlineOnly: inlineOnly).map(\.line)
    }

    static func sourceBlocks(_ fragments: [String], fence: String? = nil, inlineOnly: Bool = false) -> [SourceBlock] {
        var context = fence
        var result: [SourceBlock] = []
        var index = 0
        while index < fragments.count {
            let raw = fragments[index]
            if context == nil && !inlineOnly {
                if raw.hasPrefix(NativeProseColumns.marker),
                   let ending = NativeTableHTML.closingLine(in: fragments, from: index, block: true) {
                    let source = fragments[index...ending].joined(separator: "\n")
                    if let columns = NativeProseColumns.parse(source) {
                        result.append(.init(range: index..<(ending + 1), line: .init(columns: columns)))
                        index = ending + 1
                        continue
                    }
                    if let image = NativeProseImage.canonical(source) {
                        result.append(.init(range: index..<(ending + 1), line: .init(image: image)))
                        index = ending + 1
                        continue
                    }
                    if let list = NativeProseList.parse(source) {
                        result.append(.init(range: index..<(ending + 1), line: .init(structuredList: list)))
                        index = ending + 1
                        continue
                    }
                }
                if let image = NativeProseImage.markdown(raw) {
                    result.append(.init(range: index..<(index + 1), line: .init(image: image)))
                    index += 1
                    continue
                }
                if raw.hasPrefix(NativeProseTable.marker),
                   let ending = NativeTableHTML.closingLine(in: fragments, from: index),
                   let table = NativeProseTable.parseHTML(fragments[index...ending].joined(separator: "\n")) {
                    result.append(.init(range: index..<(ending + 1), line: .init(table: table)))
                    index = ending + 1
                    continue
                }
                if let (table, end) = NativeProseTable.parseMarkdown(fragments, starting: index) {
                    result.append(.init(range: index..<end, line: .init(table: table)))
                    index = end
                    continue
                }
            }
            let line = NativeProseLine(raw, fence: context, inlineOnly: inlineOnly)
            result.append(.init(range: index..<(index + 1), line: line))
            context = line.fenceOut
            index += 1
        }
        return result
    }
}
