import SwiftUI
import UIKit

@MainActor
final class NativeProseTableState: ObservableObject {
    struct Focus: Equatable {
        let id = UUID()
        let cell: UUID
    }

    @Published private(set) var table: NativeProseTable
    @Published private(set) var editable: Bool
    @Published private(set) var imageEditingEnabled: Bool
    @Published private(set) var focusedCell: UUID?
    @Published private(set) var focus: Focus?

    let history: UndoManager
    let plainQuote: Bool
    let destination: (String) -> (() -> Void)?
    let uploadImage: NativeProseImageUpload?
    var commit: (NativeProseTable?, Bool) -> Bool = { _, _ in false }
    var blockResized: () -> Void = {}
    var documentEditGuard: () -> (() -> Bool)? = { nil }
    var focusChanged: (NativeProseTextView?) -> Void = { _ in }
    var ended: () -> Void = {}
    var saveWithKeyboard: (() -> Void)?
    private weak var activeEditor: NativeProseTextView?
    private var recordNextEdit: UUID?

    init(table: NativeProseTable, editable: Bool, history: UndoManager, plainQuote: Bool,
         destination: @escaping (String) -> (() -> Void)?, uploadImage: NativeProseImageUpload?,
         imageEditingEnabled: Bool) {
        self.table = table
        self.editable = editable
        self.history = history
        self.plainQuote = plainQuote
        self.destination = destination
        self.uploadImage = uploadImage
        self.imageEditingEnabled = imageEditingEnabled
    }

    func update(_ table: NativeProseTable, editable: Bool, imageEditingEnabled: Bool) {
        if self.table.source != table.source { self.table = table }
        if self.imageEditingEnabled != imageEditingEnabled { self.imageEditingEnabled = imageEditingEnabled }
        if self.editable != editable {
            self.editable = editable
            if !editable {
                activeEditor?.resignFirstResponder()
                activeEditor = nil
                focus = nil
            }
        }
        if let focusedCell, !table.cells.contains(where: { $0.id == focusedCell }) { self.focusedCell = nil }
    }

    func editor(_ view: NativeProseTextView?, in cell: UUID) {
        if let view {
            activeEditor = view
            if focusedCell != cell { focusedCell = cell }
            if focus?.cell == cell { focus = nil }
            focusChanged(view)
        } else if focusedCell == cell {
            activeEditor = nil
            focusChanged(nil)
        }
    }

    func focusFirstCell() {
        guard editable, let first = table.cell(at: .init(row: 0, column: 0)) else { return }
        focus = .init(cell: first.id)
    }

    var selected: NativeProseTable.Cell? {
        table.cells.first { $0.id == focusedCell } ?? table.cell(at: .init(row: 0, column: 0))
    }

    func edit(cell: UUID, block: UUID, text: String) {
        let record = recordNextEdit == cell
        recordNextEdit = nil
        guard editable, let next = table.replacingBlock(cell: cell, block: block, markdown: text) else { return }
        _ = commit(next, record)
    }

    func recordNextEdit(in cell: UUID) {
        recordNextEdit = cell
    }

    func beginNestedEdit(cell: UUID, block: UUID) -> NativeProseNestedEdit? {
        guard editable, activeEditor?.markedTextRange == nil, let documentOwned = documentEditGuard(),
              table.cells.first(where: { $0.id == cell })?.blocks.contains(where: { $0.id == block && $0.editable }) == true
        else { return nil }
        let baseline = table.source
        let mediaEnabled = imageEditingEnabled
        let owned: () -> Bool = { [weak self] in
            guard let self, self.editable, self.imageEditingEnabled == mediaEnabled,
                  self.activeEditor?.markedTextRange == nil, self.table.source == baseline else { return false }
            return documentOwned()
        }
        return .init(isCurrent: owned, commit: { [weak self] markdown, record in
            guard let self, owned(), let next = self.table.replacingBlock(cell: cell, block: block, markdown: markdown) else {
                return false
            }
            return self.commit(next, record)
        })
    }

    @discardableResult func change(_ next: NativeProseTable?) -> Bool {
        guard editable, activeEditor?.markedTextRange == nil else { return false }
        if let next, table.source == next.source { return false }
        return commit(next, true)
    }

    func restore(_ redo: Bool) {
        guard editable, activeEditor?.markedTextRange == nil else { return }
        if redo { history.redo() }
        else { history.undo() }
    }

    func move(from cell: UUID, reverse: Bool) {
        guard editable, activeEditor?.markedTextRange == nil else { return }
        let ordered = table.cells.sorted {
            ($0.position.row, $0.position.column) < ($1.position.row, $1.position.column)
        }
        guard let index = ordered.firstIndex(where: { $0.id == cell }) else { return }
        let nextIndex = index + (reverse ? -1 : 1)
        if ordered.indices.contains(nextIndex) {
            focus = .init(cell: ordered[nextIndex].id)
        } else if !reverse, let grown = table.inserting(.row, at: table.rows),
                  let target = grown.cell(at: .init(row: table.rows, column: 0)), change(grown) {
            focus = .init(cell: target.id)
        }
    }
}

@MainActor
final class NativeProseTableAttachment: NSTextAttachment, NativeProseHostedBlock {
    let state: NativeProseTableState
    private var host: UIHostingController<NativeProseTableView>?
    private var viewport: CGFloat = 0
    private var measuredHeight: CGFloat?

    init(state: NativeProseTableState) {
        self.state = state
        super.init(data: nil, ofType: nil)
        image = NativeProseEditorView.attachmentSpacer
        allowsTextAttachmentView = false
    }

    required init?(coder: NSCoder) { nil }

    override func attachmentBounds(for attributes: [NSAttributedString.Key: Any],
                                   location: any NSTextLocation, textContainer: NSTextContainer?,
                                   proposedLineFragment: CGRect, position: CGPoint) -> CGRect {
        size(in: proposedLineFragment.width)
    }

    override func attachmentBounds(for textContainer: NSTextContainer?, proposedLineFragment: CGRect,
                                   glyphPosition: CGPoint, characterIndex: Int) -> CGRect {
        size(in: proposedLineFragment.width)
    }

    func hostedView(width: CGFloat) -> UIView {
        hosting(width: width).view
    }

    func size(in width: CGFloat) -> CGRect {
        guard width.isFinite, width > 0 else { return .zero }
        let content = hosting(width: width)
        if measuredHeight == nil {
            let measured = content.sizeThatFits(in: CGSize(width: viewport, height: .greatestFiniteMagnitude))
            let height = ceil(measured.height)
            measuredHeight = height.isFinite && height > 0 ? height : 44
        }
        return CGRect(x: 0, y: 0, width: viewport, height: measuredHeight ?? 44)
    }

    func update(_ table: NativeProseTable, editable: Bool, imageEditingEnabled: Bool) {
        if state.table.source != table.source || state.editable != editable ||
            state.imageEditingEnabled != imageEditingEnabled { measuredHeight = nil }
        state.update(table, editable: editable, imageEditingEnabled: imageEditingEnabled)
    }

    func updateLayout(from height: CGFloat?) -> Bool {
        guard let height, viewport > 0 else { return false }
        return size(in: viewport).height != height
    }

    var layoutHeight: CGFloat? { measuredHeight }
    func invalidateSize() { measuredHeight = nil }

    private func hosting(width: CGFloat) -> UIHostingController<NativeProseTableView> {
        let width = floor(width)
        if let host, viewport == width { return host }
        viewport = width
        measuredHeight = nil
        let root = NativeProseTableView(state: state, viewport: width)
        if let host {
            host.rootView = root
            return host
        }
        let host = UIHostingController(rootView: root)
        host.safeAreaRegions = []
        host.view.backgroundColor = .clear
        host.view.clipsToBounds = true
        self.host = host
        return host
    }
}

private struct NativeProseTableView: View {
    @ObservedObject var state: NativeProseTableState
    let viewport: CGFloat

    @State private var selecting = false
    @State private var start: NativeProseTable.Position?
    @State private var range: NativeProseTable.Region?

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            if state.editable { toolbar }
            ScrollViewReader { proxy in
                ScrollView(.horizontal) {
                    TableGrid(table: state.table, minimumWidth: viewport) {
                        ForEach(state.table.cells) { cell in
                            cellView(cell).id(cell.id)
                        }
                    }
                    .background(RollappStyle.border)
                    .padding(.trailing, 1)
                }
                .scrollIndicators(.visible)
                .onChange(of: state.focus) { _, request in
                    if let request { proxy.scrollTo(request.cell, anchor: .center) }
                }
            }
        }
        .frame(width: viewport, alignment: .leading)
        .fixedSize(horizontal: false, vertical: true)
        .accessibilityIdentifier("native-prose-table")
        .onChange(of: state.editable) { _, editable in
            if !editable { clearSelection() }
        }
    }

    private var toolbar: some View {
        HStack(spacing: 8) {
            if selecting {
                Button("Отмена") { clearSelection() }
                    .buttonStyle(.plain)
                    .font(RollappStyle.font(15))
                    .frame(minHeight: RollappStyle.control)
            }
            Spacer(minLength: 0)
            Menu {
                if let cell = state.selected {
                    axisMenu("Строка", axis: .row, index: cell.position.row)
                    axisMenu("Столбец", axis: .column, index: cell.position.column)
                    Button(state.table.hasHeader(.row) ? "Обычная первая строка" : "Первая строка — заголовки") {
                        change(state.table.settingHeader(.row))
                    }
                    Button(state.table.hasHeader(.column) ? "Обычный первый столбец" : "Первый столбец — заголовки") {
                        change(state.table.settingHeader(.column))
                    }
                    Button("Выбрать ячейки") {
                        clearSelection()
                        selecting = true
                    }
                    if let range {
                        Button("Объединить ячейки") { change(state.table.merging(range)) }
                            .disabled(state.table.merging(range) == nil)
                        Button("Очистить ячейки", role: .destructive) { change(state.table.clearing(range)) }
                    } else {
                        Button("Очистить ячейку", role: .destructive) {
                            change(state.table.clearing(.init(rows: cell.range(.row), columns: cell.range(.column))))
                        }
                    }
                    if cell.rowSpan > 1 || cell.columnSpan > 1 {
                        Button("Разделить ячейку") { change(state.table.splitting(cell.id)) }
                    }
                }
                if state.history.canUndo {
                    Button("Отменить правку", systemImage: "arrow.uturn.backward") { state.restore(false) }
                }
                if state.history.canRedo {
                    Button("Повторить правку", systemImage: "arrow.uturn.forward") { state.restore(true) }
                }
                Button("Удалить таблицу", role: .destructive) { _ = state.change(nil) }
            } label: {
                Image(systemName: "ellipsis")
                    .font(.system(size: 20))
                    .frame(width: RollappStyle.control, height: RollappStyle.control)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Действия таблицы")
        }
    }

    private func axisMenu(_ name: String, axis: NativeProseTable.Axis, index: Int) -> some View {
        Menu(name) {
            Button(axis == .row ? "Добавить выше" : "Добавить слева") {
                change(state.table.inserting(axis, at: index))
            }
            Button(axis == .row ? "Добавить ниже" : "Добавить справа") {
                change(state.table.inserting(axis, at: index + 1))
            }
            Button(axis == .row ? "Дублировать строку" : "Дублировать столбец") {
                change(state.table.duplicating(axis, at: index))
            }
            if axis == .column {
                let width = state.table.columnWidths[index]
                Button("Шире") { change(state.table.resizing(column: index, width: min(100_000, width + 24))) }
                Button("Уже") { change(state.table.resizing(column: index,
                    width: max(NativeProseTable.minimumColumnWidth, width - 24))) }
                .disabled(width <= NativeProseTable.minimumColumnWidth)
            }
            Button(axis == .row ? "Удалить строку" : "Удалить столбец", role: .destructive) {
                change(state.table.removing(axis, at: index))
            }
            .disabled((axis == .row ? state.table.rows : state.table.columns) <= 1)
        }
    }

    private func cellView(_ cell: NativeProseTable.Cell) -> some View {
        let label = "Строка \(cell.position.row + 1), столбец \(cell.position.column + 1)"
        let selected = range?.intersects(cell) == true
        return VStack(alignment: .leading, spacing: 4) {
            ForEach(cell.blocks) { block in
                if block.editable {
                    let code = block.codeText
                    let editor = NativeProseEditor(source: block.markdown, label: code == nil ? label : "Блок кода", placeholder: "",
                        plainQuote: state.plainQuote, editable: state.editable, insideTable: true,
                        cellHeader: cell.header, cellAlignment: cell.alignment,
                        code: code != nil, sharedHistory: state.history,
                        beginSharedUndoStep: { state.recordNextEdit(in: cell.id) },
                        requestedFocus: state.focus?.cell == cell.id && block.id == cell.blocks.first?.id ? state.focus?.id : nil,
                        focusChanged: { view in state.editor(view, in: cell.id) },
                        tab: code == nil ? { reverse in state.move(from: cell.id, reverse: reverse) } : nil,
                        destination: state.destination,
                        uploadImage: state.uploadImage, imageEditingEnabled: state.imageEditingEnabled,
                        nestedEdit: { state.beginNestedEdit(cell: cell.id, block: block.id) },
                        blockResized: state.blockResized,
                        changed: { text in state.edit(cell: cell.id, block: block.id, text: text) },
                        ended: state.ended, saveWithKeyboard: state.saveWithKeyboard)
                    if let code {
                        NativeProseCodeBlockView(code: code, editor: editor)
                    } else {
                        editor
                    }
                } else if block.html?.hasPrefix("<blockquote") == true {
                    NativeProseEditor(source: block.markdown, label: label, plainQuote: state.plainQuote,
                        editable: false, insideTable: true, destination: state.destination, blockResized: state.blockResized)
                } else if NativeProseImage.canonical(block.markdown) != nil {
                    NativeProseEditor(source: NativeProseImage.blockMarker + block.markdown + "</div>",
                        label: label, editable: false, insideTable: true, destination: state.destination,
                        blockResized: state.blockResized)
                } else if block.markdown.hasPrefix("<div data-type=\"columns\"") {
                    NativeProseEditor(source: NativeProseColumns.marker + block.markdown + "</div>",
                        label: label, plainQuote: state.plainQuote, editable: false, insideTable: true,
                        destination: state.destination, blockResized: state.blockResized)
                } else {
                    Text(block.markdown)
                        .font(RollappStyle.font(18, weight: cell.header ? 600 : 400))
                        .fixedSize(horizontal: false, vertical: true)
                        .textSelection(.enabled)
                }
            }
        }
        .padding(8)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background(selected ? RollappStyle.foreground.opacity(0.18) : cell.header ? RollappStyle.secondary : RollappStyle.background)
        .overlay {
            if selecting {
                Button {
                    if let start { range = .init(start, cell.position) }
                    else { start = cell.position; range = .init(cell.position, cell.position) }
                } label: {
                    Rectangle().fill(.clear).contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Выбрать ячейку. " + label)
                .accessibilityAddTraits(selected ? .isSelected : [])
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("native-table-cell-\(cell.position.row)-\(cell.position.column)")
    }

    private func change(_ next: NativeProseTable?) {
        guard let next, state.change(next) else { return }
        clearSelection()
    }

    private func clearSelection() {
        selecting = false
        start = nil
        range = nil
    }
}

private struct TableGrid: Layout {
    let table: NativeProseTable
    let minimumWidth: CGFloat

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let grid = measurements(subviews)
        return CGSize(width: grid.width.reduce(0, +) + CGFloat(grid.width.count),
                      height: grid.height.reduce(0, +) + CGFloat(grid.height.count))
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        let grid = measurements(subviews)
        let x = edges(grid.width), y = edges(grid.height)
        for (cell, view) in zip(table.cells, subviews) {
            let start = CGPoint(x: bounds.minX + x[cell.position.column], y: bounds.minY + y[cell.position.row])
            let width = x[cell.range(.column).upperBound] - x[cell.position.column] - 1
            let height = y[cell.range(.row).upperBound] - y[cell.position.row] - 1
            view.place(at: start, anchor: .topLeading, proposal: ProposedViewSize(width: width, height: height))
        }
    }

    private func edges(_ sizes: [CGFloat]) -> [CGFloat] {
        sizes.reduce(into: [CGFloat(1)]) { result, value in result.append((result.last ?? 1) + value + 1) }
    }

    private func measurements(_ subviews: Subviews) -> (width: [CGFloat], height: [CGFloat]) {
        let stored = table.columnWidths.map(CGFloat.init)
        let minimum = stored.reduce(0, +) + CGFloat(stored.count + 1)
        let increase = max(0, minimumWidth - minimum) / CGFloat(max(1, table.columns))
        let widths = stored.map { $0 + increase }
        var heights = Array(repeating: CGFloat(44), count: table.rows)
        for (cell, view) in zip(table.cells, subviews) {
            let width = widths[cell.range(.column)].reduce(0, +) + CGFloat(cell.columnSpan - 1)
            let height = view.sizeThatFits(.init(width: width, height: nil)).height
            let span = cell.range(.row)
            let available = heights[span].reduce(0, +) + CGFloat(span.count - 1)
            if height > available {
                heights[span.upperBound - 1] += height - available
            }
        }
        return (widths, heights)
    }
}
