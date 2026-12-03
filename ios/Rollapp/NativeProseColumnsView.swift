import SwiftUI
import UIKit

@MainActor
final class NativeProseColumnsState: ObservableObject {
    @Published private(set) var value: NativeProseColumns
    @Published private(set) var editable: Bool
    @Published private(set) var imageEditingEnabled: Bool
    @Published private(set) var firstFocus: UUID?
    let plainQuote: Bool
    let history: UndoManager
    let destination: (String) -> (() -> Void)?
    let uploadImage: NativeProseImageUpload?
    var commit: (NativeProseColumns, Bool) -> Bool = { _, _ in false }
    var documentEditGuard: () -> (() -> Bool)? = { nil }
    var resized: () -> Void = {}
    var focusChanged: (NativeProseTextView?) -> Void = { _ in }
    var ended: () -> Void = {}
    var saveWithKeyboard: (() -> Void)?
    private weak var activeEditor: NativeProseTextView?
    private var focusedBlock: UUID?
    private var nextEditStartsUndoStep = false

    init(_ value: NativeProseColumns, editable: Bool, plainQuote: Bool, history: UndoManager,
         destination: @escaping (String) -> (() -> Void)?, uploadImage: NativeProseImageUpload?,
         imageEditingEnabled: Bool) {
        self.value = value
        self.editable = editable
        self.plainQuote = plainQuote
        self.history = history
        self.destination = destination
        self.uploadImage = uploadImage
        self.imageEditingEnabled = imageEditingEnabled
    }

    var canEdit: Bool { editable && activeEditor?.markedTextRange == nil }

    func update(_ next: NativeProseColumns, editable: Bool, imageEditingEnabled: Bool) {
        if value.source != next.source { value = next }
        if self.imageEditingEnabled != imageEditingEnabled { self.imageEditingEnabled = imageEditingEnabled }
        if self.editable != editable {
            self.editable = editable
            if !editable {
                activeEditor?.resignFirstResponder()
                activeEditor = nil
                focusedBlock = nil
                firstFocus = nil
            }
        }
    }

    func startEditing() {
        if canEdit { firstFocus = UUID() }
    }

    func focus(_ view: NativeProseTextView?, block: UUID) {
        if let view {
            activeEditor = view
            focusedBlock = block
            firstFocus = nil
            focusChanged(view)
        } else if block == focusedBlock {
            activeEditor = nil
            focusedBlock = nil
            focusChanged(nil)
        }
    }

    func beginUndoStep() { nextEditStartsUndoStep = true }

    func edit(_ markdown: String, column: UUID, block: UUID) {
        let record = nextEditStartsUndoStep
        nextEditStartsUndoStep = false
        guard canEdit, let next = value.replacingBlock(column: column, block: block, markdown: markdown) else { return }
        _ = commit(next, record)
    }

    func beginNestedEdit(column: UUID, block: UUID) -> NativeProseNestedEdit? {
        guard canEdit, let documentOwned = documentEditGuard(),
              value.columns.first(where: { $0.id == column })?.blocks.contains(where: { $0.id == block && $0.editable }) == true
        else { return nil }
        let baseline = value.source
        let mediaEnabled = imageEditingEnabled
        let owned: () -> Bool = { [weak self] in
            guard let self, self.canEdit, self.imageEditingEnabled == mediaEnabled,
                  self.value.source == baseline else { return false }
            return documentOwned()
        }
        return .init(isCurrent: owned, commit: { [weak self] markdown, record in
            guard let self, owned(), let next = self.value.replacingBlock(column: column, block: block, markdown: markdown)
            else { return false }
            return self.commit(next, record)
        })
    }

    func resize(after index: Int, fraction: Double, matching source: String) {
        guard canEdit, value.source == source, let next = value.resizing(after: index, fraction: fraction) else { return }
        _ = commit(next, true)
    }
}

@MainActor
final class NativeProseColumnsAttachment: NSTextAttachment, NativeProseHostedBlock {
    let state: NativeProseColumnsState
    private let isWide: () -> Bool
    private var host: UIHostingController<NativeProseColumnsView>?
    private var viewport: CGFloat = 0
    private var wide = false
    private var measuredHeight: CGFloat?

    init(state: NativeProseColumnsState, isWide: @escaping () -> Bool) {
        self.state = state
        self.isWide = isWide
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
            let size = content.sizeThatFits(in: CGSize(width: viewport, height: .greatestFiniteMagnitude))
            measuredHeight = size.height.isFinite ? max(28, ceil(size.height)) : 28
        }
        return CGRect(x: 0, y: 0, width: viewport, height: measuredHeight ?? 28)
    }

    func update(_ value: NativeProseColumns, editable: Bool, imageEditingEnabled: Bool) {
        if state.value.source != value.source || state.editable != editable ||
            state.imageEditingEnabled != imageEditingEnabled { invalidateSize() }
        state.update(value, editable: editable, imageEditingEnabled: imageEditingEnabled)
    }

    func invalidateSize() { measuredHeight = nil }

    private func hosting(width: CGFloat) -> UIHostingController<NativeProseColumnsView> {
        let width = floor(width)
        // A wide window can contain a narrow document or a nested column.
        let horizontal = isWide() && width >= 300
        if let host, viewport == width, wide == horizontal { return host }
        viewport = width
        wide = horizontal
        invalidateSize()
        let root = NativeProseColumnsView(state: state, width: width, wide: horizontal)
        if let host {
            host.rootView = root
            return host
        }
        let controller = UIHostingController(rootView: root)
        controller.safeAreaRegions = []
        controller.view.backgroundColor = .clear
        controller.view.clipsToBounds = true
        host = controller
        return controller
    }
}

private struct NativeProseColumnsView: View {
    @Environment(\.scenePhase) private var scenePhase
    @ObservedObject var state: NativeProseColumnsState
    let width: CGFloat
    let wide: Bool
    @State private var resize: Resize?
    @State private var resizeCancelled = false
    @GestureState private var dragging = false
    @Namespace private var resizeSpace
    private let gap: CGFloat = 24

    private struct Resize {
        let index: Int
        let source: String
        let fraction: Double
        var preview: NativeProseColumns?
    }

    var body: some View {
        let rendered = resize?.preview ?? state.value
        let weights = rendered.columns.map(\.weight)
        let widths = columnWidths(weights)
        Group {
            if wide {
                HStack(alignment: .top, spacing: gap) {
                    ForEach(Array(rendered.columns.enumerated()), id: \.element.id) { index, column in
                        contents(column, at: index).frame(width: widths[index], alignment: .leading)
                    }
                }
                .overlay(alignment: .topLeading) {
                    if state.editable {
                        GeometryReader { geometry in
                            ForEach(0..<(widths.count - 1), id: \.self) { index in
                                separator(index, widths: widths, height: geometry.size.height)
                            }
                        }
                    }
                }
            } else {
                VStack(alignment: .leading, spacing: gap) {
                    ForEach(Array(rendered.columns.enumerated()), id: \.element.id) { index, column in
                        contents(column, at: index)
                    }
                }
            }
        }
        .frame(width: width, alignment: .leading)
        .coordinateSpace(name: resizeSpace)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("native-document-columns")
        .onChange(of: state.value.source) { cancelResize() }
        .onChange(of: state.editable) { cancelResize() }
        .onChange(of: width) { cancelResize() }
        .onChange(of: wide) { cancelResize() }
        .onChange(of: scenePhase) { if scenePhase != .active { cancelResize() } }
        .onChange(of: dragging) { if !dragging { resize = nil; resizeCancelled = false } }
        .onReceive(NotificationCenter.default.publisher(for: UIApplication.didEnterBackgroundNotification)) { _ in cancelResize() }
        .onDisappear { cancelResize() }
    }

    private func contents(_ column: NativeProseColumns.Column, at index: Int) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            ForEach(column.blocks) { block in
                let code = block.codeText
                let editor = NativeProseEditor(source: block.markdown, label: code == nil ? "Колонка \(index + 1)" : "Блок кода",
                    placeholder: "", plainQuote: state.plainQuote, editable: state.editable && block.editable,
                    insideColumn: true, code: code != nil, minimumHeight: 28, sharedHistory: state.history,
                    beginSharedUndoStep: state.beginUndoStep,
                    requestedFocus: index == 0 && block.id == column.blocks.first?.id ? state.firstFocus : nil,
                    focusChanged: { state.focus($0, block: block.id) }, destination: state.destination,
                    uploadImage: state.uploadImage, imageEditingEnabled: state.imageEditingEnabled,
                    nestedEdit: { state.beginNestedEdit(column: column.id, block: block.id) },
                    blockResized: state.resized,
                    changed: { state.edit($0, column: column.id, block: block.id) },
                    ended: state.ended, saveWithKeyboard: state.saveWithKeyboard)
                if let code {
                    NativeProseCodeBlockView(code: code, editor: editor)
                } else {
                    editor
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("native-document-column-\(index + 1)")
    }

    private func columnWidths(_ weights: [Double]) -> [CGFloat] {
        let available = max(0, width - CGFloat(weights.count - 1) * gap)
        let sum = weights.reduce(0, +)
        return weights.map { available * ($0 / sum) }
    }

    private func separator(_ index: Int, widths: [CGFloat], height: CGFloat) -> some View {
        let leftEdge = widths[...index].reduce(0, +) + CGFloat(index) * gap
        let active = resize?.index == index
        return Rectangle().fill(.clear)
            .overlay { Capsule().fill(active ? RollappStyle.muted : .clear).frame(width: 2) }
            .frame(width: gap, height: height)
            .contentShape(Rectangle())
            .offset(x: leftEdge)
            .gesture(DragGesture(minimumDistance: 4, coordinateSpace: .named(resizeSpace))
                .updating($dragging) { _, active, _ in active = true }
                .onChanged { updateResize(index, translation: $0.translation.width) }
                .onEnded { _ in
                    guard let resize, resize.index == index else { return }
                    let projected = resize.preview
                    self.resize = nil
                    guard let projected else { return }
                    let columns = projected.columns
                    let fraction = columns[index].weight / (columns[index].weight + columns[index + 1].weight)
                    state.resize(after: index, fraction: fraction, matching: resize.source)
                })
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("Ширина колонки \(index + 1)")
            .accessibilityValue("\(Int((fraction(after: index) * 100).rounded())) %")
            .accessibilityAdjustableAction { direction in
                let step = direction == .increment ? 0.05 : -0.05
                state.resize(after: index, fraction: fraction(after: index) + step, matching: state.value.source)
            }
            .accessibilityIdentifier("native-document-column-separator-\(index + 1)")
    }

    private func fraction(after index: Int) -> Double {
        let columns = state.value.columns
        return columns[index].weight / (columns[index].weight + columns[index + 1].weight)
    }

    private func updateResize(_ index: Int, translation: CGFloat) {
        guard !resizeCancelled else { return }
        guard state.canEdit else { cancelResize(); return }
        let source = state.value.source
        let current = resize ?? .init(index: index, source: source, fraction: fraction(after: index))
        guard current.index == index, current.source == source else { cancelResize(); return }
        let original = columnWidths(state.value.columns.map(\.weight))
        let pair = original[index] + original[index + 1]
        guard pair > 0 else { return }
        var updated = current
        updated.preview = state.value.resizing(after: index, fraction: current.fraction + translation / pair)
        resize = updated
    }

    private func cancelResize() {
        if dragging || resize != nil { resizeCancelled = true }
        resize = nil
    }
}
