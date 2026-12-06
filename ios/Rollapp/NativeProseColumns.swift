import Foundation

/// Keeps the web editor's canonical HTML and stores native edits in the same
/// document. Untouched columns and blocks retain their authored markup.
struct NativeProseColumns {
    static let marker = "<div data-inline-block=\"true\">"

    static func codeText(_ element: NativeTableHTML.Element) -> String? {
        guard element.tag == "pre", element.elements.isEmpty else { return nil }
        return NativeProseHTML.decode(element.body)
    }

    struct Block: Identifiable {
        let id: UUID
        let markdown: String
        let markup: String
        let editable: Bool
        let codeText: String?
        private let tag: String
        private let opening: String
        private let closing: String

        init(_ element: NativeTableHTML.Element) {
            id = UUID()
            tag = element.tag
            opening = element.opening
            closing = element.closing
            markup = element.raw
            codeText = NativeProseColumns.codeText(element)
            let inline = "<span data-inline-rich>" + element.body + "</span>"
            let prefix = Self.prefix(for: element.tag)
            if let codeText {
                markdown = codeText
                editable = true
            } else if NativeProseImage.canonical(element.raw) != nil {
                markdown = NativeProseImage.blockMarker + element.raw + "</div>"
                editable = true
            } else if let list = NativeProseList.parse(element) {
                markdown = list.source
                editable = true
            } else if let prefix, element.body.isEmpty || NativeProseLine(prefix + inline, fence: nil).role != .literal {
                markdown = element.body.isEmpty ? prefix : prefix + inline
                editable = true
            } else {
                markdown = Self.readable(element)
                editable = false
            }
        }

        private init(id: UUID, markdown: String, markup: String, tag: String, opening: String, closing: String,
                     codeText: String? = nil) {
            self.id = id
            self.markdown = markdown
            self.markup = markup
            self.tag = tag
            self.opening = opening
            self.closing = closing
            editable = true
            self.codeText = codeText
        }

        func changing(_ markdown: String, requiresParagraph: Bool = false) -> Self? {
            guard editable, markdown != self.markdown else { return nil }
            if codeText != nil {
                return .init(id: id, markdown: markdown, markup: opening + NativeProseHTML.escape(markdown) + closing,
                             tag: tag, opening: opening, closing: closing, codeText: markdown)
            }
            let lines = NativeProseSource(markdown).lines
            let substantive = lines.indices.filter { index in
                if !lines[index].source.isEmpty { return true }
                return index > 0 && lines[index - 1].image != nil &&
                    (!lines.indices.contains(index + 1) || lines[index + 1].image == nil)
            }
            let blocks = substantive.isEmpty ? [NativeProseLine("", fence: nil)] : substantive.map { lines[$0] }
            let needsAnchor = requiresParagraph && blocks.first?.role != .body
            var result = needsAnchor ? opening + closing : ""
            var keepsBlockStart = !needsAnchor
            for line in blocks {
                if let image = line.image {
                    result += image.cellMarkup
                    continue
                }
                if let list = line.structuredList {
                    result += list.markup
                    continue
                }
                guard let inline = line.cellInlineHTML() else { return nil }
                let rendered: String
                switch line.role {
                case .body, .literal:
                    rendered = keepsBlockStart && tag == "p" ? opening + inline + closing : "<p>" + inline + "</p>"
                case let .heading(level):
                    let heading = "h" + String(level)
                    rendered = keepsBlockStart && tag == heading ? opening + inline + closing : "<\(heading)>\(inline)</\(heading)>"
                case .quote:
                    rendered = "<blockquote><p>" + inline + "</p></blockquote>"
                case .list:
                    rendered = Self.list(line, inline: inline)
                case let .check(checked):
                    rendered = "<ul data-type=\"taskList\"><li data-type=\"taskItem\" data-checked=\"\(checked)\"><p>\(inline)</p></li></ul>"
                case .table, .image, .columns, .structuredList, .divider:
                    return nil
                }
                result += rendered
                keepsBlockStart = false
            }
            return .init(id: id, markdown: markdown, markup: result, tag: tag, opening: opening, closing: closing)
        }

        private static func prefix(for tag: String) -> String? {
            if tag == "p" { return "" }
            guard tag.count == 2, tag.first == "h", let level = Int(tag.dropFirst()), (1...6).contains(level) else {
                return nil
            }
            return String(repeating: "#", count: level) + " "
        }

        private static func list(_ line: NativeProseLine, inline: String) -> String {
            let ordinal = String(line.source.drop(while: \.isWhitespace).prefix(while: \.isNumber))
            if let start = Int(ordinal), start > 0 {
                return "<ol start=\"\(start)\"><li><p>\(inline)</p></li></ol>"
            }
            return "<ul><li><p>\(inline)</p></li></ul>"
        }

        private static func readable(_ element: NativeTableHTML.Element) -> String {
            if element.tag == "table" || element.tag == "figure" || element.tag == "img" ||
                element.tag == "div" && element.attributes.value("data-type") == "columns" {
                if element.tag == "table" { return element.raw }
                return NativeProseColumns.marker + element.raw + "</div>"
            }
            if let prefix = prefix(for: element.tag) {
                let inline = "<span data-inline-rich>" + element.body + "</span>"
                if NativeProseLine(prefix + inline, fence: nil).role != .literal { return prefix + inline }
            }
            if element.tag == "ul" || element.tag == "ol" {
                return element.elements.enumerated().map { index, child in
                    let prefix: String
                    if let checked = child.attributes.value("data-checked") {
                        prefix = checked == "true" ? "- [x] " : "- [ ] "
                    } else if element.tag == "ol" {
                        let start = element.attributes.value("start").flatMap(Int.init) ?? 1
                        prefix = "\(min(start, Int.max - index) + index). "
                    } else {
                        prefix = "- "
                    }
                    return prefix + child.elements.map(readable).joined(separator: "\n")
                }.joined(separator: "\n")
            }
            if element.tag == "blockquote" {
                return element.elements.map { "> " + readable($0) }.joined(separator: "\n\n")
            }
            if element.tag == "hr" { return "────────" }
            return element.children.map {
                switch $0 {
                case let .text(value): NativeProseHTML.decode(value)
                case let .element(child): readable(child)
                }
            }.joined(separator: element.hasOnlyElements ? "\n" : "")
        }
    }

    struct Column: Identifiable {
        let id = UUID()
        var opening: String
        let closing: String
        var attributes: [NativeTableHTML.Attribute]
        var weight: Double
        var blocks: [Block]
        let separators: [String]

        var markup: String {
            let content = zip(separators, blocks).map { $0 + $1.markup }.joined() + (separators.last ?? "")
            return opening + content + closing
        }

        mutating func setWeight(_ weight: Double) {
            self.weight = weight
            attributes.set("data-column-width", String(weight))
            opening = "<div" + attributes.markup + ">"
        }
    }

    let leading: String
    let trailing: String
    let separators: [String]
    private(set) var columns: [Column]
    private(set) var source: String

    static func blank() -> Self? {
        let column = "<div data-type=\"column\" data-column-width=\"1\"><p></p></div>"
        return parse(marker + "<div data-type=\"columns\">" + column + column + "</div></div>")
    }

    static func parse(_ source: String) -> Self? {
        guard source.hasPrefix(marker), let root = NativeTableHTML.parse(source), root.tag == "div",
              root.hasOnlyElements, root.elements.count == 1, let row = root.elements.first,
              row.tag == "div", row.attributes.value("data-type") == "columns",
              row.hasOnlyElements, row.elements.count >= 2 else { return nil }
        var columns: [Column] = []
        for node in row.elements {
            guard node.tag == "div", node.attributes.value("data-type") == "column",
                  node.hasOnlyElements, !node.elements.isEmpty else { return nil }
            let width = node.attributes.value("data-column-width").flatMap(Double.init) ?? 1
            guard width.isFinite, width > 0, width <= 1_000_000 else { return nil }
            columns.append(.init(opening: node.opening, closing: node.closing, attributes: node.attributes,
                                 weight: width, blocks: node.elements.map(Block.init), separators: gaps(node)))
        }
        let outside = gaps(root)
        return .init(leading: root.opening + outside[0] + row.opening, trailing: row.closing + outside[1] + root.closing,
                     separators: gaps(row), columns: columns, source: source)
    }

    func replacingBlock(column: UUID, block: UUID, markdown: String) -> Self? {
        guard let index = columns.firstIndex(where: { $0.id == column }),
              let offset = columns[index].blocks.firstIndex(where: { $0.id == block }),
              let changed = columns[index].blocks[offset].changing(markdown) else { return nil }
        var next = self
        next.columns[index].blocks[offset] = changed
        next.rebuild()
        return next
    }

    func resizing(after index: Int, fraction: Double) -> Self? {
        guard columns.indices.contains(index), columns.indices.contains(index + 1), fraction.isFinite else { return nil }
        let left = columns[index].weight
        let total = left + columns[index + 1].weight
        let weight = min(min(total * 0.95, 1_000_000), max(max(total * 0.05, total - 1_000_000), total * fraction))
        guard abs(weight - left) > total * 0.000_001 else { return nil }
        var next = self
        next.columns[index].setWeight(weight)
        next.columns[index + 1].setWeight(total - weight)
        next.rebuild()
        return next
    }

    private mutating func rebuild() {
        source = leading + zip(separators, columns).map { $0 + $1.markup }.joined() + (separators.last ?? "") + trailing
    }

    private static func gaps(_ element: NativeTableHTML.Element) -> [String] {
        var gaps = [""]
        for node in element.children {
            switch node {
            case let .text(value): gaps[gaps.count - 1] += value
            case .element: gaps.append("")
            }
        }
        return gaps
    }
}
