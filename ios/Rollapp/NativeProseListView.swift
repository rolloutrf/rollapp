import SwiftUI
import UIKit

struct NativeProseCodeBlockView: View {
    static let fontSize: CGFloat = 15.75
    static let lineHeight: CGFloat = 24
    static var uiFont: UIFont { .monospacedSystemFont(ofSize: fontSize, weight: .regular) }

    let code: String
    var editor: NativeProseEditor? = nil

    var body: some View {
        let lines = code.components(separatedBy: "\n")
        let height = CGFloat(lines.count) * Self.lineHeight
        GeometryReader { geometry in
            ScrollView(.horizontal) {
                Group {
                    if let editor, editor.editable {
                        let longestLine = lines.map { line in
                            (line.replacingOccurrences(of: "\t", with: "  ") as NSString)
                                .size(withAttributes: [.font: Self.uiFont]).width
                        }.max() ?? 0
                        editor.frame(width: max(1, geometry.size.width - 32, ceil(longestLine) + 8), height: height)
                    } else {
                        Text(verbatim: code.isEmpty ? " " : code)
                            .font(.system(size: Self.fontSize, design: .monospaced))
                            .lineSpacing(4)
                            .foregroundStyle(RollappStyle.foreground)
                            .fixedSize(horizontal: true, vertical: true)
                            .textSelection(.enabled)
                            .accessibilityIdentifier("native-prose-code-text")
                    }
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 12)
            }
            .accessibilityIdentifier("native-prose-code-block")
        }
        .frame(height: height + 24)
        .background(RollappStyle.secondary, in: .rect(cornerRadius: 12))
    }
}

@MainActor
final class NativeProseListState: ObservableObject {
    struct Write {
        let isCurrent: () -> Bool
        let commit: (NativeProseList, Bool) -> Bool
    }
    struct Focus {
        let id = UUID()
        let block: UUID
        let selection: NSRange
        let isCurrent: () -> Bool
    }

    @Published private(set) var list: NativeProseList
    @Published private(set) var editable: Bool
    @Published private(set) var imageEditingEnabled: Bool
    @Published private(set) var focusRequest: Focus?
    let history: UndoManager
    let plainQuote: Bool
    var destination: (String) -> (() -> Void)?
    let uploadImage: NativeProseImageUpload?
    var prepareWrite: () -> Write? = { nil }
    var blockResized: () -> Void = {}
    var focusChanged: (NativeProseTextView?) -> Void = { _ in }
    var ended: () -> Void = {}
    var saveWithKeyboard: (() -> Void)?

    private weak var activeEditor: NativeProseTextView?
    private var focusedRow: UUID?
    private var nextUndoStep = false

    init(_ list: NativeProseList, parent: NativeProseEditor, history: UndoManager) {
        self.list = list
        self.history = history
        editable = parent.editable
        imageEditingEnabled = parent.imageEditingEnabled
        plainQuote = parent.plainQuote
        destination = parent.destination
        uploadImage = parent.uploadImage
        focusChanged = parent.focusChanged
        ended = parent.ended
        saveWithKeyboard = parent.saveWithKeyboard
    }

    private var canWrite: Bool { editable && activeEditor?.markedTextRange == nil }

    func update(_ next: NativeProseList, parent: NativeProseEditor) {
        if list.source != next.source {
            focusRequest = nil
            list = next
        }
        if imageEditingEnabled != parent.imageEditingEnabled { imageEditingEnabled = parent.imageEditingEnabled }
        if editable != parent.editable {
            editable = parent.editable
            if !editable {
                activeEditor?.resignFirstResponder()
                activeEditor = nil
                focusedRow = nil
                focusRequest = nil
            }
        }
    }

    func focus(_ view: NativeProseTextView?, row: UUID) {
        if let view {
            activeEditor = view
            focusedRow = row
            focusRequest = nil
            focusChanged(view)
        } else if focusedRow == row {
            activeEditor = nil
            focusedRow = nil
            focusChanged(nil)
        }
    }

    func requestFocus(_ block: UUID, selection: NSRange, isCurrent: @escaping () -> Bool) {
        guard canWrite, list.rows.contains(where: { $0.id == block && $0.block.editable }) else { return }
        focusRequest = .init(block: block, selection: selection, isCurrent: isCurrent)
    }

    func beginUndoStep() { nextUndoStep = true }

    func edit(_ markdown: String, block: UUID) {
        let record = nextUndoStep
        nextUndoStep = false
        guard canWrite, let next = list.replacingBlock(block, markdown: markdown), let write = prepareWrite() else { return }
        _ = write.commit(next, record)
    }

    func toggle(_ item: UUID) {
        guard canWrite, let next = list.toggling(item), let write = prepareWrite() else { return }
        _ = write.commit(next, true)
    }

    func beginNestedEdit(_ block: UUID) -> NativeProseNestedEdit? {
        guard canWrite, let write = prepareWrite() else { return nil }
        let baseline = list.source
        let mediaEnabled = imageEditingEnabled
        let current = { [weak self] in
            guard let self, self.canWrite, self.imageEditingEnabled == mediaEnabled,
                  self.list.source == baseline else { return false }
            return write.isCurrent()
        }
        return .init(isCurrent: current, commit: { [weak self] markdown, record in
            guard let self, current(), let next = self.list.replacingBlock(block, markdown: markdown) else { return false }
            return write.commit(next, record)
        })
    }
}

@MainActor
final class NativeProseListAttachment: NSTextAttachment, NativeProseHostedBlock {
    let state: NativeProseListState
    private var host: UIHostingController<NativeProseListView>?
    private var viewport: CGFloat = 0
    private var measuredHeight: CGFloat?

    init(state: NativeProseListState) {
        self.state = state
        super.init(data: nil, ofType: nil)
        image = NativeProseEditorView.attachmentSpacer
        allowsTextAttachmentView = false
    }

    required init?(coder: NSCoder) { nil }

    override func attachmentBounds(for attributes: [NSAttributedString.Key: Any], location: any NSTextLocation,
                                   textContainer: NSTextContainer?, proposedLineFragment: CGRect, position: CGPoint) -> CGRect {
        size(in: proposedLineFragment.width)
    }

    override func attachmentBounds(for textContainer: NSTextContainer?, proposedLineFragment: CGRect,
                                   glyphPosition: CGPoint, characterIndex: Int) -> CGRect {
        size(in: proposedLineFragment.width)
    }

    func hostedView(width: CGFloat) -> UIView { hosting(width: width).view }

    func size(in width: CGFloat) -> CGRect {
        guard width.isFinite, width > 0 else { return .zero }
        let content = hosting(width: width)
        if measuredHeight == nil {
            let height = content.sizeThatFits(in: CGSize(width: viewport, height: .greatestFiniteMagnitude)).height
            measuredHeight = height.isFinite ? max(28, ceil(height)) : 28
        }
        return CGRect(x: 0, y: 0, width: viewport, height: measuredHeight ?? 28)
    }

    func update(_ list: NativeProseList, parent: NativeProseEditor) {
        if state.list.source != list.source || state.editable != parent.editable ||
            state.imageEditingEnabled != parent.imageEditingEnabled { invalidateSize() }
        state.update(list, parent: parent)
    }

    func invalidateSize() { measuredHeight = nil }

    private func hosting(width: CGFloat) -> UIHostingController<NativeProseListView> {
        let width = floor(width)
        if let host, viewport == width { return host }
        viewport = width
        invalidateSize()
        let root = NativeProseListView(state: state, width: width)
        if let host {
            host.rootView = root
            return host
        }
        let controller = UIHostingController(rootView: root)
        controller.safeAreaRegions = []
        controller.view.backgroundColor = .clear
        host = controller
        return controller
    }
}

private struct NativeProseListView: View {
    @ObservedObject var state: NativeProseListState
    let width: CGFloat

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            ForEach(state.list.rows) { row in
                let focus = state.focusRequest.flatMap { $0.block == row.id ? $0 : nil }
                let code = row.block.codeText
                let editor = NativeProseEditor(source: row.block.markdown,
                    label: code == nil ? "Пункт списка, уровень \(row.depth + 1)" : "Блок кода",
                    placeholder: "", plainQuote: state.plainQuote, editable: state.editable && row.block.editable,
                    insideList: true, code: code != nil, minimumHeight: 28, sharedHistory: state.history,
                    beginSharedUndoStep: state.beginUndoStep,
                    requestedFocus: focus?.id, requestedSelection: focus?.selection,
                    requestedFocusIsCurrent: { focus?.isCurrent() == true },
                    focusChanged: { state.focus($0, row: row.id) },
                    destination: state.destination, uploadImage: state.uploadImage,
                    imageEditingEnabled: state.imageEditingEnabled, nestedEdit: { state.beginNestedEdit(row.id) },
                    blockResized: state.blockResized, changed: { state.edit($0, block: row.id) },
                    ended: state.ended, saveWithKeyboard: state.saveWithKeyboard)
                HStack(alignment: .top, spacing: 6) {
                    marker(row)
                    if let code {
                        NativeProseCodeBlockView(code: code, editor: editor)
                    } else {
                        editor.frame(maxWidth: .infinity, alignment: .leading)
                    }
                }
                .padding(.leading, min(CGFloat(row.depth) * 24, width * 0.35))
            }
        }
        .frame(width: width, alignment: .leading)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("native-document-list")
    }

    @ViewBuilder
    private func marker(_ row: NativeProseList.Row) -> some View {
        switch row.marker {
        case let .text(mark):
            Text(mark)
                .font(RollappStyle.font(18))
                .foregroundStyle(RollappStyle.foreground)
                .frame(minWidth: 24, minHeight: 28, alignment: .topTrailing)
                .accessibilityHidden(true)
        case let .checkbox(checked):
            Button { state.toggle(row.item) } label: {
                Image(systemName: checked ? "checkmark.square.fill" : "square")
                    .font(.system(size: 18))
                    .frame(width: 24, height: 28)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .disabled(!state.editable)
            .accessibilityLabel(checked ? "Отметить невыполненным" : "Отметить выполненным")
            .accessibilityValue(checked ? "Выполнено" : "Не выполнено")
        case nil:
            Color.clear.frame(width: 24, height: 0)
                .accessibilityHidden(true)
        }
    }
}
