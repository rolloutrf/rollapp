import SwiftUI
import UIKit

@MainActor
final class NativeProseImageState: ObservableObject {
    @Published private(set) var media: NativeProseImage
    @Published private(set) var editable: Bool
    @Published private(set) var captionFocus: UUID?
    @Published private(set) var image: UIImage?
    @Published private(set) var unavailable = false
    @Published private(set) var resizeVisible = false
    @Published private(set) var preview: NativeProseImage.Dimensions?

    var open: (UIImage) -> Void = { _ in }
    var editSettings: () -> Void = {}
    var selectResize: () -> Void = {}
    var cancelResize: () -> Void = {}
    var canResize: () -> Bool = { false }
    var commitResize: (NativeProseImage) -> Void = { _ in }
    var layoutChanged: () -> Void = {}
    var commit: (NativeProseImage, Bool) -> Bool = { _, _ in false }
    var leaveCaption: () -> Void = {}
    var ended: () -> Void = {}
    var focusChanged: (NativeProseTextView?) -> Void = { _ in }
    var saveWithKeyboard: (() -> Void)?
    let destination: (String) -> (() -> Void)?
    let history: UndoManager
    private weak var captionEditor: NativeProseTextView?
    private var recordNextEdit = false
    private var resize: Resize?

    enum Edge: String, CaseIterable {
        case left, right
        var direction: CGFloat { self == .left ? -1 : 1 }
    }

    private struct Resize {
        let edge: Edge
        let viewport: CGFloat
        let original: CGSize
    }

    init(_ media: NativeProseImage, editable: Bool, history: UndoManager,
         destination: @escaping (String) -> (() -> Void)?) {
        self.media = media
        self.editable = editable
        self.history = history
        self.destination = destination
    }

    func update(_ next: NativeProseImage, editable: Bool) {
        if media.source != next.source {
            if media.address != next.address {
                image = nil
                unavailable = false
            }
            media = next
            layoutChanged()
        }
        if self.editable != editable {
            self.editable = editable
            if !editable {
                captionEditor?.resignFirstResponder()
                captionFocus = nil
                recordNextEdit = false
            }
            layoutChanged()
        }
    }

    func activateCaption() {
        guard editable, captionEditor?.markedTextRange == nil else { return }
        if media.caption == nil {
            guard let next = media.settingCaption(""), commit(next, true) else { return }
        }
        captionFocus = UUID()
    }

    func setResizeVisible(_ visible: Bool) {
        if !visible { stopResizePreview() }
        if resizeVisible != visible { resizeVisible = visible }
    }

    var resizing: Bool { resize != nil }
    var allowsResize: Bool { editable && image != nil && captionEditor == nil }

    func beginResize(_ edge: Edge, viewport: CGFloat) -> Bool {
        guard resizeVisible, allowsResize, resize == nil, canResize() else { return false }
        resize = .init(edge: edge, viewport: viewport, original: imageSize(in: viewport))
        return true
    }

    func updateResize(_ edge: Edge, delta: CGFloat, viewport: CGFloat) {
        guard let resize, resize.edge == edge else { return }
        guard canResize(), viewport == resize.viewport else { cancelResize(); return }
        let requested = resize.original.width + delta * edge.direction
        setPreview(dimensions(resize.original, requested: requested, viewport: viewport))
    }

    func finishResize(_ edge: Edge, delta: CGFloat, viewport: CGFloat) {
        updateResize(edge, delta: delta, viewport: viewport)
        let result = preview
        stopResizePreview()
        guard let result, canResize(), let next = media.resizing(result) else { return }
        commitResize(next)
    }

    func adjustResize(viewport: CGFloat, width: CGFloat? = nil, delta: CGFloat = 0) {
        guard resizeVisible, allowsResize, resize == nil, canResize() else { return }
        let original = imageSize(in: viewport)
        guard let result = dimensions(original, requested: width ?? (original.width + delta), viewport: viewport),
              let next = media.resizing(result) else { return }
        commitResize(next)
    }

    private func dimensions(_ original: CGSize, requested: CGFloat, viewport: CGFloat) -> NativeProseImage.Dimensions? {
        guard let dimensions = NativeProseImage.Dimensions.resizing(width: original.width, height: original.height,
            requestedWidth: requested, limit: viewport), dimensions.width != Int(original.width.rounded()) else { return nil }
        return dimensions
    }

    private func setPreview(_ value: NativeProseImage.Dimensions?) {
        guard preview != value else { return }
        preview = value
        layoutChanged()
    }

    private func stopResizePreview() {
        resize = nil
        setPreview(nil)
    }

    func captionResponder(_ view: NativeProseTextView?) {
        captionEditor = view
        if view != nil { captionFocus = nil }
        focusChanged(view)
    }

    func beginCaptionEdit() { recordNextEdit = true }

    func updateCaption(_ value: String) {
        let record = recordNextEdit
        recordNextEdit = false
        guard editable, let next = media.settingCaption(value) else { return }
        _ = commit(next, record)
    }

    func viewImage(_ image: UIImage) {
        guard captionEditor?.markedTextRange == nil else { return }
        open(image)
    }

    func editImage() {
        guard editable, captionEditor?.markedTextRange == nil else { return }
        editSettings()
    }

    func restore(_ redo: Bool) {
        guard editable, captionEditor?.markedTextRange == nil else { return }
        if redo { history.redo() }
        else { history.undo() }
    }

    func load() async {
        guard image == nil else { return }
        let address = media.address
        unavailable = false
        let loader = NativeImageLoader()
        await loader.load(RollappURL.link(address), privateImage: nil)
        guard !Task.isCancelled, media.address == address else { return }
        image = loader.image
        unavailable = image == nil
        layoutChanged()
    }

    func imageSize(in viewport: CGFloat) -> CGSize {
        if let preview { return CGSize(width: preview.width, height: preview.height) }
        let natural = image?.size
        let authoredWidth = switch media.width {
        case let .points(value): CGFloat(value)
        case let .proportion(value): viewport * value
        case nil: natural?.width ?? viewport
        }
        let width = min(viewport, max(1, authoredWidth))
        let aspect = if let natural, natural.width > 0 { natural.height / natural.width }
            else if let height = media.height, authoredWidth > 0 { CGFloat(height) / authoredWidth }
            else { min(180, max(56, width * 0.65)) / width }
        return CGSize(width: width, height: max(1, width * aspect))
    }
}

@MainActor
final class NativeProseImageAttachment: NSTextAttachment, NativeProseHostedBlock {
    let state: NativeProseImageState
    private var host: UIHostingController<NativeProseImageBlock>?
    private var viewport: CGFloat = 0
    private var measuredHeight: CGFloat?

    init(state: NativeProseImageState) {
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

    func hostedView(width: CGFloat) -> UIView { hosting(width: width).view }

    func size(in width: CGFloat) -> CGRect {
        guard width.isFinite, width >= 1 else { return .zero }
        let content = hosting(width: width)
        if measuredHeight == nil {
            let fitting = content.sizeThatFits(in: CGSize(width: viewport, height: .greatestFiniteMagnitude))
            measuredHeight = fitting.height.isFinite ? max(1, ceil(fitting.height)) : 44
        }
        return CGRect(x: 0, y: 0, width: viewport, height: measuredHeight ?? 44)
    }

    func invalidateSize() { measuredHeight = nil }
    var visibleView: UIView? { host?.viewIfLoaded }

    private func hosting(width: CGFloat) -> UIHostingController<NativeProseImageBlock> {
        let width = floor(width)
        if let host, viewport == width { return host }
        viewport = width
        invalidateSize()
        let root = NativeProseImageBlock(state: state, viewport: width)
        if let host {
            host.rootView = root
            return host
        }
        let host = UIHostingController(rootView: root)
        host.safeAreaRegions = []
        host.view.backgroundColor = .clear
        self.host = host
        return host
    }
}

private struct NativeProseImageBlock: View {
    @ObservedObject var state: NativeProseImageState
    let viewport: CGFloat
    @State private var attempt = 0
    @State private var hovered = false

    private struct Load: Equatable {
        let address: String
        let attempt: Int
    }

    var body: some View {
        let size = state.imageSize(in: viewport)
        let hasCaption = state.media.caption.map { state.editable || !$0.isEmpty } ?? false
        let contentWidth = hasCaption ? min(viewport, max(39, size.width)) : size.width
        VStack(alignment: .leading, spacing: 8) {
            Group {
                if let image = state.image {
                    Button { state.viewImage(image) } label: {
                        Image(uiImage: image).resizable().scaledToFit()
                            .frame(width: size.width, height: size.height)
                            .clipShape(.rect(cornerRadius: 8))
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(state.media.alt ?? "Изображение")
                    .accessibilityHint("Открыть на весь экран")
                    .accessibilityAddTraits(.isImage)
                    .accessibilityIdentifier("native-document-image")
                    .onHover { inside in
                        if inside && state.allowsResize {
                            hovered = true
                            state.selectResize()
                        }
                    }
                } else if state.unavailable {
                    Button {
                        attempt += 1
                    } label: {
                        Label("Изображение недоступно", systemImage: "photo")
                            .font(RollappStyle.font(13))
                            .frame(maxWidth: .infinity, maxHeight: .infinity)
                    }
                    .buttonStyle(.plain)
                    .accessibilityHint("Повторить загрузку")
                    .accessibilityIdentifier("native-document-image-unavailable")
                    .frame(width: max(min(viewport, 120), size.width), height: max(44, size.height))
                    .background(RollappStyle.secondary, in: .rect(cornerRadius: 8))
                } else {
                    ProgressView()
                        .accessibilityLabel("Загружаем изображение")
                        .frame(width: size.width, height: max(44, size.height))
                }
            }
            .contextMenu {
                if state.editable {
                    Button("Изменить изображение", systemImage: "slider.horizontal.3", action: state.editImage)
                    if state.allowsResize {
                        Button("Изменить размер", systemImage: "arrow.left.and.right") {
                            hovered = false
                            state.selectResize()
                        }
                    }
                    Button(state.media.caption == nil ? "Добавить подпись" : "Редактировать подпись",
                           systemImage: "text.cursor", action: state.activateCaption)
                    if state.history.canUndo {
                        Button("Отменить правку", systemImage: "arrow.uturn.backward") { state.restore(false) }
                    }
                    if state.history.canRedo {
                        Button("Повторить правку", systemImage: "arrow.uturn.forward") { state.restore(true) }
                    }
                }
            }
            if let caption = state.media.caption, state.editable || !caption.isEmpty {
                NativeProseEditor(source: caption, label: "Подпись изображения", placeholder: "Подпись…",
                    editable: state.editable, caption: true, sharedHistory: state.history,
                    beginSharedUndoStep: state.beginCaptionEdit, requestedFocus: state.captionFocus,
                    focusChanged: state.captionResponder, destination: state.destination,
                    endCaption: state.leaveCaption, changed: state.updateCaption, ended: state.ended,
                    saveWithKeyboard: state.saveWithKeyboard)
                    .frame(width: min(viewport, max(39, size.width)), alignment: .leading)
            }
        }
        .frame(width: viewport, alignment: alignment)
        .overlay(alignment: .topLeading) {
            if state.resizeVisible {
                NativeImageResizeGuides(state: state, image: CGRect(x: leftEdge(contentWidth), y: 0,
                    width: size.width, height: size.height))
                    .frame(width: viewport, height: size.height)
            }
        }
        .onHover { inside in
            if !inside, hovered, !state.resizing {
                hovered = false
                state.cancelResize()
            }
        }
        .onChange(of: viewport) { state.cancelResize() }
        .fixedSize(horizontal: false, vertical: true)
        .task(id: Load(address: state.media.address, attempt: attempt)) { await state.load() }
    }

    private var alignment: Alignment {
        switch state.media.alignment {
        case .left: .leading
        case .center: .center
        case .right: .trailing
        }
    }

    private func leftEdge(_ contentWidth: CGFloat) -> CGFloat {
        switch state.media.alignment {
        case .left: 0
        case .center: (viewport - contentWidth) / 2
        case .right: viewport - contentWidth
        }
    }
}

private struct NativeImageResizeGuides: UIViewRepresentable {
    let state: NativeProseImageState
    let image: CGRect

    func makeUIView(context: Context) -> NativeImageResizeGuideLayer { .init(state: state) }

    func updateUIView(_ view: NativeImageResizeGuideLayer, context: Context) {
        view.image = image
        view.setNeedsLayout()
    }
}

private final class NativeImageResizeGuideLayer: UIView {
    typealias Edge = NativeProseImageState.Edge
    let state: NativeProseImageState
    var image: CGRect = .zero
    private let handles: [NativeImageResizeHandle]
    private var scrollObservers: [NSKeyValueObservation] = []

    init(state: NativeProseImageState) {
        self.state = state
        handles = Edge.allCases.map { NativeImageResizeHandle(edge: $0) }
        super.init(frame: .zero)
        handles.forEach { handle in
            handle.guides = self
            addSubview(handle)
        }
    }

    required init?(coder: NSCoder) { nil }

    override func didMoveToWindow() {
        super.didMoveToWindow()
        scrollObservers.removeAll()
        guard window != nil else {
            if state.resizing { DispatchQueue.main.async { [weak self] in self?.state.cancelResize() } }
            return
        }
        var ancestor = superview
        while let view = ancestor {
            if let scroll = view as? UIScrollView {
                scrollObservers.append(scroll.observe(\.contentOffset) { [weak self] _, _ in
                    DispatchQueue.main.async { [weak self] in self?.setNeedsLayout() }
                })
            }
            ancestor = view.superview
        }
    }

    func visibleArea(in window: UIWindow) -> CGRect {
        let safe = window.safeAreaLayoutGuide.layoutFrame
        let keyboardTop = window.keyboardLayoutGuide.layoutFrame.minY
        let bottom = keyboardTop > safe.minY ? min(safe.maxY, keyboardTop) : safe.maxY
        var visible = CGRect(x: safe.minX, y: safe.minY, width: safe.width, height: max(0, bottom - safe.minY))
        var ancestor = superview
        while let view = ancestor, view !== window {
            if view is UIScrollView { visible = visible.intersection(view.convert(view.bounds, to: window)) }
            ancestor = view.superview
        }
        return visible
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        guard let window, bounds.width > 0 else { return }
        let visible = convert(visibleArea(in: window), from: window).intersection(bounds)
        let height = min(44, visible.height)
        let width: CGFloat = 24
        for handle in handles {
            let isLeft = handle.edge == .left
            let edge = isLeft ? image.minX : image.maxX
            let middle = min(max(image.midY, visible.minY + height / 2), visible.maxY - height / 2)
            let leading = min(max(visible.minX, edge - width / 2), visible.maxX - width)
            let narrow = image.width < width * 2
            let origin = narrow ? (isLeft ? edge - width : edge) : leading
            let fits = !visible.isNull && height > 0 && origin >= visible.minX && origin + width <= visible.maxX
            let ownsPan = handle.ownsPan
            handle.isHidden = !fits && !ownsPan
            if fits || !ownsPan {
                handle.frame = fits ? CGRect(x: origin, y: middle - height / 2, width: width, height: height) : .zero
            }
            handle.accessibilityValue = "\(Int(image.width.rounded())) пт"
        }
    }

    override func point(inside point: CGPoint, with event: UIEvent?) -> Bool {
        handles.contains { !$0.isHidden && $0.frame.contains(point) }
    }
}

private final class NativeImageResizePan: UIPanGestureRecognizer {
    private weak var trackedTouch: UITouch?
    private var origin: CGPoint?
    private(set) var pointer: CGPoint?

    var horizontalDelta: CGFloat {
        guard let origin, let pointer else { return 0 }
        return pointer.x - origin.x
    }

    override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent) {
        if trackedTouch == nil {
            trackedTouch = touches.first
            updatePointer(touches)
            origin = pointer
        }
        super.touchesBegan(touches, with: event)
    }

    override func touchesMoved(_ touches: Set<UITouch>, with event: UIEvent) {
        updatePointer(touches)
        super.touchesMoved(touches, with: event)
    }

    override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent) {
        updatePointer(touches)
        super.touchesEnded(touches, with: event)
    }

    override func reset() {
        trackedTouch = nil
        origin = nil
        pointer = nil
        super.reset()
    }

    private func updatePointer(_ touches: Set<UITouch>) {
        if let touch = trackedTouch, touches.contains(touch), let window = view?.window {
            pointer = touch.location(in: window)
        }
    }
}

private final class NativeImageResizeHandle: UIView, UIGestureRecognizerDelegate {
    let edge: NativeProseImageState.Edge
    weak var guides: NativeImageResizeGuideLayer?
    private(set) var ownsPan = false
    private let marker = UIView()

    init(edge: NativeProseImageState.Edge) {
        self.edge = edge
        super.init(frame: .zero)
        isAccessibilityElement = true
        accessibilityTraits = .adjustable
        accessibilityLabel = edge == .left ? "Левый край изображения" : "Правый край изображения"
        accessibilityIdentifier = "native-image-resize-\(edge.rawValue)"
        marker.isUserInteractionEnabled = false
        marker.layer.cornerRadius = 1.5
        addSubview(marker)
        let drag = NativeImageResizePan(target: self, action: #selector(handle(_:)))
        drag.maximumNumberOfTouches = 1
        drag.delegate = self
        addGestureRecognizer(drag)
        addGestureRecognizer(UITapGestureRecognizer(target: self, action: #selector(focusHandle)))
    }

    required init?(coder: NSCoder) { nil }

    override var canBecomeFirstResponder: Bool { true }
    override var canBecomeFocused: Bool { true }

    override func layoutSubviews() {
        super.layoutSubviews()
        let height = min(bounds.height, 36)
        marker.frame = CGRect(x: bounds.midX - 1.5, y: bounds.midY - height / 2, width: 3, height: height)
        marker.backgroundColor = UIColor(ownsPan || isFirstResponder ? RollappStyle.primary : RollappStyle.muted)
    }

    @objc private func focusHandle() {
        becomeFirstResponder()
        setNeedsLayout()
    }

    override func gestureRecognizerShouldBegin(_ gestureRecognizer: UIGestureRecognizer) -> Bool {
        guard let pan = gestureRecognizer as? UIPanGestureRecognizer else { return true }
        let velocity = pan.velocity(in: window)
        return abs(velocity.x) >= abs(velocity.y)
    }

    @objc private func handle(_ gesture: NativeImageResizePan) {
        guard let guides, let window else { return }
        let width = guides.bounds.width
        let delta = gesture.horizontalDelta
        let visible = gesture.pointer.map(guides.visibleArea(in: window).contains) ?? false
        switch gesture.state {
        case .began:
            ownsPan = visible && guides.state.beginResize(edge, viewport: width)
            if ownsPan { guides.state.updateResize(edge, delta: delta, viewport: width) }
        case .changed where ownsPan:
            guides.state.updateResize(edge, delta: delta, viewport: width)
        case .ended where ownsPan:
            ownsPan = false
            if visible { guides.state.finishResize(edge, delta: delta, viewport: width) }
            else { guides.state.cancelResize() }
        case .cancelled, .failed:
            if ownsPan { guides.state.cancelResize() }
            ownsPan = false
        default: break
        }
        setNeedsLayout()
    }

    override func accessibilityIncrement() { adjust(delta: 16) }
    override func accessibilityDecrement() { adjust(delta: -16) }

    private func adjust(width: CGFloat? = nil, delta: CGFloat = 0) {
        guard let guides else { return }
        guides.state.adjustResize(viewport: guides.bounds.width, width: width, delta: delta)
    }

    override func pressesBegan(_ presses: Set<UIPress>, with event: UIPressesEvent?) {
        if presses.count == 1, let key = presses.first?.key, let guides {
            let step: CGFloat = key.modifierFlags.contains(.shift) ? 32 : 8
            switch key.keyCode {
            case .keyboardEscape: guides.state.cancelResize(); return
            case .keyboardLeftArrow: adjust(delta: -step * edge.direction); return
            case .keyboardRightArrow: adjust(delta: step * edge.direction); return
            case .keyboardHome: adjust(width: 1); return
            case .keyboardEnd: adjust(width: guides.bounds.width); return
            default: break
            }
        }
        super.pressesBegan(presses, with: event)
    }
}

struct NativeDocumentImageViewer: View {
    let image: UIImage
    let alt: String?
    let close: () -> Void
    let retire: () -> Void
    @State private var naturalSize = false

    var body: some View {
        VStack(spacing: 8) {
            HStack(spacing: 8) {
                Spacer(minLength: 0)
                control(naturalSize ? "Вписать" : "Исходный размер",
                    symbol: naturalSize ? "arrow.down.right.and.arrow.up.left" : "arrow.up.left.and.arrow.down.right") {
                    naturalSize.toggle()
                }
                .accessibilityIdentifier("native-document-image-size")
                control("Закрыть", symbol: "xmark", action: close)
                    .keyboardShortcut(.cancelAction)
                    .accessibilityIdentifier("native-document-image-close")
            }
            .padding(.horizontal, 16)
            GeometryReader { viewport in
                ScrollView(naturalSize ? [.horizontal, .vertical] : []) {
                    Image(uiImage: image)
                        .resizable()
                        .scaledToFit()
                        .frame(width: naturalSize ? image.size.width : viewport.size.width,
                               height: naturalSize ? image.size.height : viewport.size.height)
                        .accessibilityLabel(alt ?? "Изображение")
                        .frame(minWidth: viewport.size.width, minHeight: viewport.size.height)
                }
                .accessibilityIdentifier("native-document-image-viewer")
            }
        }
        .foregroundStyle(RollappStyle.foreground)
        .background(RollappStyle.background.ignoresSafeArea())
        .onReceive(NotificationCenter.default.publisher(for: UIApplication.didEnterBackgroundNotification)) { _ in retire() }
    }

    private func control(_ label: String, symbol: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            RollappControl(symbol: symbol, glass: true)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
    }
}
