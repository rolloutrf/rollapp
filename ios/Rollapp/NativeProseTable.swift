import Foundation

/// The editor treats a table as one document block. Cells retain their stored
/// content and start tags across unrelated edits and structural operations.
struct NativeProseTable {
    static let marker = "<table data-inline-table=\"true\""
    static let attachmentCharacter = "\u{fffc}"
    static let minimumColumnWidth = 96

    enum Axis { case row, column }
    enum Alignment: String { case left, center, right }

    struct Position: Equatable, Hashable {
        var row: Int
        var column: Int

        subscript(_ axis: Axis) -> Int {
            get { axis == .row ? row : column }
            set { if axis == .row { row = newValue } else { column = newValue } }
        }
    }

    struct Region: Equatable {
        let rows: Range<Int>
        let columns: Range<Int>

        init(rows: Range<Int>, columns: Range<Int>) {
            self.rows = rows
            self.columns = columns
        }

        init(_ first: Position, _ second: Position) {
            self.init(rows: min(first.row, second.row)..<(max(first.row, second.row) + 1),
                columns: min(first.column, second.column)..<(max(first.column, second.column) + 1))
        }

        func intersects(_ cell: Cell) -> Bool { rows.overlaps(cell.range(.row)) && columns.overlaps(cell.range(.column)) }
        func contains(_ cell: Cell) -> Bool {
            rows.lowerBound <= cell.position.row && rows.upperBound >= cell.range(.row).upperBound &&
            columns.lowerBound <= cell.position.column && columns.upperBound >= cell.range(.column).upperBound
        }
    }

    struct Block: Identifiable {
        let id: UUID
        var markdown: String
        let html: String?
        let opening: String?
        let closing: String?
        let editable: Bool
        let codeText: String?

        init(markdown: String, html: String? = nil, opening: String? = nil, closing: String? = nil,
             editable: Bool = true, codeText: String? = nil) {
            self.id = UUID()
            self.markdown = markdown
            self.html = html
            self.opening = opening
            self.closing = closing
            self.editable = editable
            self.codeText = codeText
        }

        var contents: String? {
            if let html { return html }
            guard editable else { return nil }
            return NativeProseSource(markdown).tableCellHTML(opening: opening, closing: closing)
        }

        func changing(_ value: String) -> Block {
            if codeText != nil, let opening, let closing {
                return Block(id: id, markdown: value, opening: opening, closing: closing, editable: editable,
                             codeText: value, html: opening + NativeProseHTML.escape(value) + closing)
            }
            return Block(id: id, markdown: value, opening: opening, closing: closing, editable: editable)
        }

        private init(id: UUID, markdown: String, opening: String?, closing: String?, editable: Bool,
                     codeText: String? = nil, html: String? = nil) {
            self.id = id
            self.markdown = markdown
            self.opening = opening
            self.closing = closing
            self.editable = editable
            self.codeText = codeText
            self.html = html
        }
    }

    struct Cell: Identifiable {
        var id = UUID()
        var position: Position
        var rowSpan = 1
        var columnSpan = 1
        var widths: [Int] = []
        var header = false
        var alignment: Alignment? = nil
        var blocks: [Block] = [.init(markdown: "")]
        // Ordered, retaining values not modified by a table operation (e.g. color).
        var attributes: [NativeTableHTML.Attribute] = []

        func range(_ axis: Axis) -> Range<Int> {
            position[axis]..<(position[axis] + (axis == .row ? rowSpan : columnSpan))
        }

        mutating func changeSpan(_ span: Int, axis: Axis) {
            if axis == .row {
                rowSpan = span
            } else {
                columnSpan = span
            }
        }

        func html() -> String? {
            let parts = blocks.compactMap(\.contents)
            guard parts.count == blocks.count, !parts.isEmpty else { return nil }
            let tag = header ? "th" : "td"
            var attrs = attributes
            attrs.set("rowspan", rowSpan > 1 ? String(rowSpan) : nil)
            attrs.set("colspan", columnSpan > 1 ? String(columnSpan) : nil)
            attrs.set("colwidth", widths.isEmpty ? nil : widths.map(String.init).joined(separator: ","))
            attrs.set("align", alignment?.rawValue)
            return "<" + tag + attrs.markup + ">" + parts.joined() + "</" + tag + ">"
        }
    }

    private(set) var rows: Int
    private(set) var columns: Int
    private(set) var cells: [Cell]
    private(set) var headerRow: Bool?
    private(set) var headerColumn: Bool?
    private var attributes: [NativeTableHTML.Attribute]
    private let preferMarkdown: Bool
    private(set) var source: String

    private init(rows: Int, columns: Int, cells: [Cell], headerRow: Bool?,
                 headerColumn: Bool?, attributes: [NativeTableHTML.Attribute], preferMarkdown: Bool, source: String) {
        self.rows = rows
        self.columns = columns
        self.cells = cells
        self.headerRow = headerRow
        self.headerColumn = headerColumn
        self.attributes = attributes
        self.preferMarkdown = preferMarkdown
        self.source = source
    }

    static func blank() -> Self {
        let cells = (0..<3).flatMap { row in
            (0..<3).map { column in Cell(position: .init(row: row, column: column), header: row == 0) }
        }
        var table = Self(rows: 3, columns: 3, cells: cells, headerRow: true, headerColumn: false,
                         attributes: [], preferMarkdown: false, source: "")
        table.source = table.serialize() ?? ""
        return table
    }

    var columnWidths: [Int] {
        var result = Array(repeating: Self.minimumColumnWidth, count: columns)
        for cell in cells {
            for (offset, width) in cell.widths.enumerated() where offset < cell.columnSpan {
                let index = cell.position.column + offset
                result[index] = max(result[index], width)
            }
        }
        return result
    }

    func cell(at position: Position) -> Cell? {
        cells.first { $0.range(.row).contains(position.row) && $0.range(.column).contains(position.column) }
    }

    func replacingBlock(cell id: UUID, block blockID: UUID, markdown: String) -> Self? {
        guard let cell = cells.firstIndex(where: { $0.id == id }),
              let block = cells[cell].blocks.firstIndex(where: { $0.id == blockID }),
              cells[cell].blocks[block].editable,
              cells[cell].blocks[block].markdown != markdown else { return nil }
        var next = self
        next.cells[cell].blocks[block] = next.cells[cell].blocks[block].changing(markdown)
        return next.finished()
    }

    func settingHeader(_ axis: Axis) -> Self? {
        var next = self
        if axis == .row { next.headerRow = !(headerRow ?? hasHeader(.row)) }
        else { next.headerColumn = !(headerColumn ?? hasHeader(.column)) }
        next.applyHeaders()
        return next.finished()
    }

    func hasHeader(_ axis: Axis) -> Bool {
        let configured = axis == .row ? headerRow : headerColumn
        return configured ?? cells.filter { $0.position[axis] == 0 }.allSatisfy(\.header)
    }

    func inserting(_ axis: Axis, at index: Int) -> Self? {
        guard (0...dimension(axis)).contains(index) else { return nil }
        var next = self
        next.setDimension(dimension(axis) + 1, axis: axis)
        for offset in next.cells.indices {
            let interval = next.cells[offset].range(axis)
            if interval.lowerBound >= index {
                next.cells[offset].position[axis] += 1
            } else if interval.upperBound > index {
                if axis == .column, !next.cells[offset].widths.isEmpty {
                    next.cells[offset].widths.insert(0, at: index - interval.lowerBound)
                }
                next.cells[offset].changeSpan(interval.count + 1, axis: axis)
            }
        }
        let other: Axis = axis == .row ? .column : .row
        for offset in 0..<next.dimension(other) {
            var position = Position(row: 0, column: 0)
            position[axis] = index
            position[other] = offset
            if next.cell(at: position) == nil {
                let alignment = next.cells.first { $0.position.column == position.column }?.alignment
                next.cells.append(Cell(position: position, alignment: alignment))
            }
        }
        next.applyHeaders()
        return next.finished()
    }

    func removing(_ axis: Axis, at index: Int) -> Self? {
        guard dimension(axis) > 1, (0..<dimension(axis)).contains(index) else { return nil }
        var next = self
        next.setDimension(dimension(axis) - 1, axis: axis)
        next.cells = cells.compactMap { original in
            var cell = original
            let interval = cell.range(axis)
            if interval.contains(index) {
                guard interval.count > 1 else { return nil }
                if axis == .column, !cell.widths.isEmpty { cell.widths.remove(at: index - interval.lowerBound) }
                cell.changeSpan(interval.count - 1, axis: axis)
            } else if interval.lowerBound > index {
                cell.position[axis] -= 1
            }
            return cell
        }
        next.applyHeaders()
        return next.finished()
    }

    func duplicating(_ axis: Axis, at index: Int) -> Self? {
        guard (0..<dimension(axis)).contains(index) else { return nil }
        var band = index..<(index + 1)
        var expanded = true
        while expanded {
            expanded = false
            for cell in cells where cell.range(axis).overlaps(band) {
                let interval = cell.range(axis)
                if interval.lowerBound < band.lowerBound || interval.upperBound > band.upperBound {
                    band = min(band.lowerBound, interval.lowerBound)..<max(band.upperBound, interval.upperBound)
                    expanded = true
                }
            }
        }
        var next = self
        next.setDimension(dimension(axis) + band.count, axis: axis)
        for target in next.cells.indices where next.cells[target].position[axis] >= band.upperBound {
            next.cells[target].position[axis] += band.count
        }
        next.cells += cells.filter { band.contains($0.position[axis]) }.map { original in
            var cell = original
            cell.id = UUID()
            cell.position[axis] += band.count
            return cell
        }
        next.applyHeaders()
        return next.finished()
    }

    func resizing(column: Int, width: Int) -> Self? {
        guard (0..<columns).contains(column), (Self.minimumColumnWidth...100_000).contains(width) else { return nil }
        var next = self
        for index in cells.indices where cells[index].range(.column).contains(column) {
            if next.cells[index].widths.isEmpty {
                next.cells[index].widths = Array(repeating: 0, count: next.cells[index].columnSpan)
            }
            next.cells[index].widths[column - next.cells[index].position.column] = width
        }
        return next.finished()
    }

    func clearing(_ region: Region) -> Self? {
        var next = self
        for index in next.cells.indices where region.intersects(next.cells[index]) {
            next.cells[index].blocks = [.init(markdown: "")]
        }
        return next.finished()
    }

    func merging(_ region: Region) -> Self? {
        guard region.rows.lowerBound >= 0, region.rows.upperBound <= rows,
              region.columns.lowerBound >= 0, region.columns.upperBound <= columns else { return nil }
        let selected = cells.filter(region.intersects)
        guard selected.count > 1, selected.allSatisfy(region.contains),
              var anchor = selected.first(where: {
                  $0.position == Position(row: region.rows.lowerBound, column: region.columns.lowerBound)
              }) else { return nil }
        var next = self
        let widths = columnWidths
        let hasWidths = selected.contains { !$0.widths.isEmpty }
        anchor.rowSpan = region.rows.count
        anchor.columnSpan = region.columns.count
        anchor.widths = hasWidths ? Array(widths[region.columns]) : []
        next.cells.removeAll(where: region.intersects)
        next.cells.append(anchor)
        return next.finished()
    }

    func splitting(_ id: UUID) -> Self? {
        guard let original = cells.first(where: { $0.id == id }),
              original.rowSpan > 1 || original.columnSpan > 1 else { return nil }
        var next = self
        next.cells.removeAll { $0.id == id }
        for row in original.range(.row) {
            for column in original.range(.column) {
                let position = Position(row: row, column: column)
                var cell = position == original.position ? original : Cell(position: position, header: original.header,
                    alignment: original.alignment, attributes: original.attributes)
                cell.rowSpan = 1
                cell.columnSpan = 1
                if !original.widths.isEmpty { cell.widths = [original.widths[column - original.position.column]] }
                next.cells.append(cell)
            }
        }
        next.applyHeaders()
        return next.finished()
    }

    private func dimension(_ axis: Axis) -> Int { axis == .row ? rows : columns }

    private mutating func setDimension(_ value: Int, axis: Axis) {
        if axis == .row { rows = value } else { columns = value }
    }

    private mutating func applyHeaders() {
        let rowHeader = headerRow ?? (preferMarkdown ? true : nil)
        let columnHeader = headerColumn ?? (preferMarkdown ? false : nil)
        for index in cells.indices {
            let firstRow = cells[index].position.row == 0
            let firstColumn = cells[index].position.column == 0
            if rowHeader != nil && columnHeader != nil || firstRow && rowHeader != nil || firstColumn && columnHeader != nil {
                cells[index].header = (firstRow && (rowHeader ?? false)) || (firstColumn && (columnHeader ?? false))
            }
        }
    }

    private func finished() -> Self? {
        guard Self.valid(rows: rows, columns: columns, cells: cells), let html = serialize(), html != source else { return nil }
        var result = self
        result.source = html
        return result
    }

    private func serialize() -> String? {
        if preferMarkdown, headerRow == nil, headerColumn == nil,
           cells.allSatisfy({ $0.rowSpan == 1 && $0.columnSpan == 1 && $0.widths.isEmpty &&
               $0.header == ($0.position.row == 0) && $0.blocks.count == 1 &&
               !$0.blocks[0].markdown.contains("\n") && !$0.blocks[0].markdown.contains("\r") &&
               $0.blocks[0].markdown == $0.blocks[0].markdown.trimmingCharacters(in: .whitespaces) }),
           let markdown = markdownTable() {
            return markdown
        }
        var attrs = attributes
        attrs.set("data-inline-table", "true")
        attrs.set("data-header-row", headerRow.map { String($0) })
        attrs.set("data-header-column", headerColumn.map { String($0) })
        let rowCells = Dictionary(grouping: cells, by: \.position.row)
        var contents = ""
        for row in 0..<rows {
            let sorted = (rowCells[row] ?? []).sorted { $0.position.column < $1.position.column }
            let markup = sorted.compactMap { $0.html() }
            guard markup.count == sorted.count else { return nil }
            contents += "<tr>" + markup.joined() + "</tr>"
        }
        return "<table" + attrs.markup + ">" + contents + "</table>"
    }

    private func markdownTable() -> String? {
        let defaults = Dictionary(uniqueKeysWithValues: cells.filter { $0.position.row == 0 }.map { ($0.position.column, $0.alignment) })
        guard cells.allSatisfy({ $0.alignment == defaults[$0.position.column] ?? nil }) else { return nil }
        let rowsByIndex = Dictionary(grouping: cells, by: \.position.row)
        let separator = (0..<columns).map { column -> String in
            switch defaults[column] ?? nil {
            case .left: ":---"
            case .center: ":---:"
            case .right: "---:"
            case nil: "---"
            }
        }
        var result: [String] = []
        for row in 0..<rows {
            let contents = (rowsByIndex[row] ?? []).sorted { $0.position.column < $1.position.column }
                .map { Self.escapingPipe($0.blocks[0].markdown) }
            result.append("| " + contents.joined(separator: " | ") + " |")
            if row == 0 { result.append("| " + separator.joined(separator: " | ") + " |") }
        }
        return result.joined(separator: "\n")
    }

    private static func escapingPipe(_ source: String) -> String {
        var result = "", pendingSlash = false
        for character in source {
            if character == "|" && !pendingSlash { result.append("\\") }
            result.append(character)
            pendingSlash = character == "\\" && !pendingSlash
        }
        return result
    }

    static func parseMarkdown(_ lines: [String], starting start: Int) -> (Self, Int)? {
        guard start + 1 < lines.count, let head = fields(lines[start]), let separator = fields(lines[start + 1]),
              !head.isEmpty, head.count == separator.count, separator.allSatisfy({
                  $0.range(of: #"^:?-+:?$"#, options: .regularExpression) != nil
              }) else { return nil }
        let alignment = separator.map { value -> Alignment? in
            if value.hasPrefix(":") { return value.hasSuffix(":") ? .center : .left }
            return value.hasSuffix(":") ? .right : nil
        }
        var rows = [head], end = start + 2
        while end < lines.count, let row = fields(lines[end]) {
            rows.append((0..<head.count).map { row.indices.contains($0) ? row[$0] : "" })
            end += 1
        }
        let cells = rows.enumerated().flatMap { row, values in
            values.enumerated().map { column, value in
                Cell(position: .init(row: row, column: column), header: row == 0, alignment: alignment[column],
                    blocks: [.init(markdown: value, editable: NativeProseLine(value, fence: nil).role != .literal)])
            }
        }
        guard valid(rows: rows.count, columns: head.count, cells: cells) else { return nil }
        let source = lines[start..<end].joined(separator: "\n")
        return (Self(rows: rows.count, columns: head.count, cells: cells, headerRow: nil, headerColumn: nil,
                     attributes: [], preferMarkdown: true, source: source), end)
    }

    private static func fields(_ value: String) -> [String]? {
        let trimmed = value.trimmingCharacters(in: .whitespaces)
        guard value.prefix(while: { $0 == " " }).count < 4, trimmed.contains("|") else { return nil }
        var columns: [String] = []
        var buffer = "", previousSlash = false
        for character in trimmed {
            if character == "|" && !previousSlash {
                columns.append(buffer.trimmingCharacters(in: .whitespaces))
                buffer = ""
            } else {
                buffer.append(character)
            }
            previousSlash = character == "\\" && !previousSlash
        }
        columns.append(buffer.trimmingCharacters(in: .whitespaces))
        if trimmed.first == "|" { columns.removeFirst() }
        if trimmed.last == "|", columns.last == "" { columns.removeLast() }
        return columns.isEmpty ? nil : columns
    }

    static func parseHTML(_ source: String) -> Self? {
        guard source.hasPrefix(marker), let root = NativeTableHTML.parse(source), root.tag == "table",
              root.attributes.value("data-inline-table") == "true" else { return nil }
        let rows = root.elements
        guard root.hasOnlyElements, !rows.isEmpty,
              rows.allSatisfy({ $0.tag == "tr" && $0.hasOnlyElements && $0.attributes.isEmpty })
        else { return nil }
        let headerRow = root.attributes.boolean("data-header-row")
        let headerColumn = root.attributes.boolean("data-header-column")
        guard root.attributes.value("data-header-row") == nil || headerRow != nil,
              root.attributes.value("data-header-column") == nil || headerColumn != nil else { return nil }
        let width = rows[0].elements.compactMap { $0.attributes.span("colspan") }.reduce(0, +)
        guard let grid = makeGrid(rows: rows.count, columns: width) else { return nil }
        var occupied = grid
        var cells: [Cell] = []
        for (row, element) in rows.enumerated() {
            var column = 0
            for node in element.elements {
                while column < width, occupied[row * width + column] { column += 1 }
                guard node.tag == "td" || node.tag == "th",
                      let rowspan = node.attributes.span("rowspan"), let colspan = node.attributes.span("colspan"),
                      column + colspan <= width, row + rowspan <= rows.count, !node.children.isEmpty,
                      node.hasOnlyElements else { return nil }
                var widths: [Int] = []
                if let input = node.attributes.value("colwidth") {
                    let values = input.split(separator: ",", omittingEmptySubsequences: false)
                    widths = values.compactMap { Int($0) }
                    guard widths.count == colspan, values.count == colspan,
                          widths.allSatisfy({ (0...100_000).contains($0) }) else { return nil }
                }
                var tableCell = Cell(position: .init(row: row, column: column), rowSpan: rowspan, columnSpan: colspan,
                    widths: widths, header: node.tag == "th", alignment: node.attributes.value("align").flatMap(Alignment.init),
                    attributes: node.attributes)
                tableCell.blocks = node.elements.map { child in
                    if child.tag == "p" {
                        let candidate = child.body.isEmpty ? "" : "<span data-inline-rich>" + child.body + "</span>"
                        if !NativeProseSource(candidate).lines.contains(where: { $0.role == .literal }) {
                            return Block(markdown: candidate, html: child.raw, opening: child.opening, closing: child.closing)
                        }
                    }
                    if NativeProseImage.canonical(child.raw) != nil {
                        return Block(markdown: NativeProseImage.blockMarker + child.raw + "</div>", html: child.raw)
                    }
                    if let list = NativeProseList.parse(child) {
                        return Block(markdown: list.source, html: child.raw)
                    }
                    if let code = NativeProseColumns.codeText(child) {
                        return Block(markdown: code, html: child.raw, opening: child.opening, closing: child.closing, codeText: code)
                    }
                    if child.tag == "blockquote" {
                        let projection = NativeProseColumns.Block(child)
                        return Block(markdown: projection.markdown, html: child.raw, editable: false)
                    }
                    return Block(markdown: child.raw, html: child.raw, editable: false)
                }
                guard place(tableCell, rows: rows.count, columns: width, occupied: &occupied) else { return nil }
                cells.append(tableCell)
                column += colspan
            }
        }
        guard occupied.allSatisfy({ $0 }) else { return nil }
        return Self(rows: rows.count, columns: width, cells: cells, headerRow: headerRow, headerColumn: headerColumn,
                    attributes: root.attributes, preferMarkdown: false, source: source)
    }

    private static func makeGrid(rows: Int, columns: Int) -> [Bool]? {
        guard rows > 0, columns > 0, rows <= 1_000_000 / columns else { return nil }
        return Array(repeating: false, count: rows * columns)
    }

    private static func valid(rows: Int, columns: Int, cells: [Cell]) -> Bool {
        guard var occupied = makeGrid(rows: rows, columns: columns) else { return false }
        for cell in cells where !place(cell, rows: rows, columns: columns, occupied: &occupied) { return false }
        return occupied.allSatisfy { $0 }
    }

    private static func place(_ cell: Cell, rows: Int, columns: Int, occupied: inout [Bool]) -> Bool {
        let vertical = cell.range(.row), horizontal = cell.range(.column)
        guard !vertical.isEmpty, !horizontal.isEmpty, vertical.lowerBound >= 0, horizontal.lowerBound >= 0,
              vertical.upperBound <= rows, horizontal.upperBound <= columns else { return false }
        for row in vertical {
            for column in horizontal {
                let i = row * columns + column
                guard !occupied[i] else { return false }
                occupied[i] = true
            }
        }
        return true
    }
}
