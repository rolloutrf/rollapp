import SwiftUI
import UIKit

@MainActor
final class NativePlanningCanvasBoard: ObservableObject {
    typealias Document = NativePlanningCanvasDocument

    enum Tool { case select, pan }
    enum Connection: Equatable { case pick, from(String) }
    struct Editor: Equatable {
        let id: String
        var text: String
    }

    private enum Drag {
        case pan(NativeCanvasViewport)
        case selection(CGPoint, Set<String>)
        case move(Document, String)
    }

    @Published var viewport = NativeCanvasViewport()
    @Published var tool = Tool.select
    @Published var selectedNodes: Set<String> = []
    @Published var selectedEdge: String?
    @Published var connection: Connection?
    @Published var editor: Editor?
    @Published private(set) var preview: Document?
    @Published private(set) var lasso: CGRect?
    @Published private(set) var past: [Document] = []
    @Published private(set) var future: [Document] = []

    let sync: NativePlanningCanvasSync
    private var drag: Drag?
    private var pinch: (viewport: NativeCanvasViewport, anchor: CGPoint)?

    init(sync: NativePlanningCanvasSync) { self.sync = sync }

    var document: Document { preview ?? sync.document ?? Document() }

    func resetForAccountVersion(fit: Bool) {
        cancelDrag()
        pinch = nil
        cancelEdit()
        clearSelection()
        past = []
        future = []
        if fit { fitView() }
    }

    func fitView() {
        let padding: CGFloat = viewport.size.height < 440 ? 54 : viewport.size.width >= 768 ? 112 : 48
        viewport.fit(document.bounds, padding: padding)
    }

    func zoom(_ factor: CGFloat) { setZoom(viewport.scale * factor) }

    func setZoom(_ scale: CGFloat) {
        viewport.zoom(scale, at: CGPoint(x: viewport.size.width / 2, y: viewport.size.height / 2))
    }

    func selectTool(_ value: Tool) {
        finishEdit()
        tool = value
        connection = nil
    }

    func add(_ kind: Document.Kind) {
        finishEdit()
        var next = document
        let origin = CGPoint(x: viewport.center.x - kind.size.width / 2, y: viewport.center.y - kind.size.height / 2)
        guard let id = next.add(kind, at: origin) else { return }
        commit(next)
        selectTool(.select)
        beginEdit(id)
    }

    func addBranch(from parent: Document.Node, direction: Document.Direction) {
        finishEdit()
        let frame = parent.frame
        let size = Document.Kind.idea.size
        let offset = direction.offset
        let origin = CGPoint(x: frame.midX - size.width / 2 + offset.dx * ((frame.width + size.width) / 2 + 120),
                             y: frame.midY - size.height / 2 + offset.dy * ((frame.height + size.height) / 2 + 96))
        var next = document
        guard let id = next.add(.idea, at: origin, parent: parent, direction: direction) else { return }
        commit(next)
        select(id)
        beginEdit(id)
    }

    func startTemplate() {
        replace(with: .template)
        select("root")
    }

    func replace(with next: Document) {
        cancelEdit()
        cancelDrag()
        commit(next)
        clearSelection()
        fitView()
    }

    func startConnection() {
        finishEdit()
        if connection != nil { connection = nil; return }
        tool = .select
        connection = document.nodes.first(where: { selectedNodes.contains($0.id) }).map { .from($0.id) } ?? .pick
    }

    func select(_ id: String, extending: Bool = false) {
        selectedEdge = nil
        switch connection {
        case .pick:
            selectedNodes = [id]
            connection = .from(id)
        case .from(let first):
            guard first != id else { return }
            var next = document
            next.connect(first, id)
            commit(next)
            selectedNodes = [id]
            connection = nil
        case nil:
            if extending {
                if !selectedNodes.insert(id).inserted { selectedNodes.remove(id) }
            } else {
                selectedNodes = [id]
            }
        }
    }

    func clearSelection() {
        selectedNodes = []
        selectedEdge = nil
        connection = nil
    }

    func changeTone(_ tone: Document.Tone) {
        var next = document
        for index in next.nodes.indices where selectedNodes.contains(next.nodes[index].id) { next.nodes[index].color = tone }
        commit(next)
    }

    func duplicate() {
        var next = document
        selectedNodes = next.duplicate(selectedNodes)
        commit(next)
    }

    func deleteSelection() {
        var next = document
        next.delete(nodes: selectedNodes, edge: selectedEdge)
        commit(next)
        clearSelection()
    }

    func beginEdit(_ id: String) {
        finishEdit()
        guard let node = document.nodes.first(where: { $0.id == id }) else { return }
        selectedNodes = [id]
        selectedEdge = nil
        connection = nil
        if viewport.scale < 0.8 { setZoom(0.8) }
        let frame = viewport.screen(node.frame)
        let editingArea = CGRect(origin: CGPoint(x: 16, y: 4),
                                 size: CGSize(width: max(0, viewport.size.width - 32),
                                              height: max(0, viewport.size.height - 8)))
        if !editingArea.contains(frame) { viewport.center = CGPoint(x: node.frame.midX, y: node.frame.midY) }
        editor = Editor(id: id, text: node.text)
        sync.setInteractionActive(true)
    }

    func finishEdit() {
        guard let editor else { return }
        var next = document
        if let index = next.nodes.firstIndex(where: { $0.id == editor.id }) {
            next.nodes[index].text = Document.limitedText(editor.text)
            commit(next)
        }
        cancelEdit()
    }

    func cancelEdit() {
        guard editor != nil else { return }
        editor = nil
        sync.setInteractionActive(drag != nil || pinch != nil)
    }

    func undo() {
        guard editor == nil, let current = sync.document, let previous = past.popLast() else { return }
        future.append(current)
        sync.change(previous)
        clearSelection()
    }

    func redo() {
        guard editor == nil, let current = sync.document, let next = future.popLast() else { return }
        past.append(current)
        sync.change(next)
        clearSelection()
    }

    private func commit(_ next: Document) {
        guard let current = sync.document, current != next else { return }
        past.append(current)
        if past.count > 100 { past.removeFirst() }
        future = []
        sync.change(next)
    }

    func tap(_ point: CGPoint, edit: Bool, extending: Bool) {
        guard sync.document != nil, tool == .select else { finishEdit(); return }
        finishEdit()
        let world = viewport.world(point)
        if let node = document.nodes.last(where: { $0.frame.contains(world) }) {
            if edit, connection == nil { beginEdit(node.id) } else { select(node.id, extending: extending) }
        } else if let edge = NativeCanvasGraph.edge(at: point, document: document, viewport: viewport) {
            clearSelection()
            selectedEdge = edge
        } else {
            clearSelection()
        }
    }

    func beginDrag(at point: CGPoint, indirect: Bool, extending: Bool) {
        guard sync.document != nil, pinch == nil else { return }
        finishEdit()
        let world = viewport.world(point)
        if tool == .select, let node = document.nodes.last(where: { $0.frame.contains(world) }) {
            guard connection == nil else { return }
            if !selectedNodes.contains(node.id) { select(node.id, extending: extending) }
            drag = .move(document, node.id)
        } else if tool == .select, indirect || extending {
            let original = extending ? selectedNodes : []
            clearSelection()
            selectedNodes = original
            lasso = CGRect(origin: point, size: .zero)
            drag = .selection(point, original)
        } else {
            drag = .pan(viewport)
        }
        sync.setInteractionActive(true)
    }

    func updateDrag(delta: CGPoint, snap: Bool) {
        switch drag {
        case .pan(let start):
            viewport.center = CGPoint(x: start.center.x - delta.x / start.scale, y: start.center.y - delta.y / start.scale)
        case .selection(let from, let original):
            let rect = CGRect(x: min(from.x, from.x + delta.x), y: min(from.y, from.y + delta.y),
                              width: abs(delta.x), height: abs(delta.y))
            lasso = rect
            let intersecting = document.nodes.filter { viewport.screen($0.frame).intersects(rect) }.map(\.id)
            selectedNodes = original.union(intersecting)
        case .move(let initial, let primary):
            guard let origin = initial.nodes.first(where: { $0.id == primary }) else { return }
            var dx = delta.x / viewport.scale
            var dy = delta.y / viewport.scale
            if snap {
                dx = Document.snap(origin.x + dx) - origin.x
                dy = Document.snap(origin.y + dy) - origin.y
            }
            preview = moved(initial, dx: dx, dy: dy)
        case nil: break
        }
    }

    func endDrag() {
        if let preview { commit(preview) }
        drag = nil
        cancelDrag()
    }

    func cancelDrag() {
        if case let .selection(_, original) = drag { selectedNodes = original }
        drag = nil
        preview = nil
        lasso = nil
        sync.setInteractionActive(editor != nil || pinch != nil)
    }

    func beginPinch(at point: CGPoint) {
        guard sync.document != nil else { return }
        finishEdit()
        cancelDrag()
        pinch = (viewport, point)
        sync.setInteractionActive(true)
    }

    func updatePinch(scale: CGFloat, at point: CGPoint) {
        guard let pinch else { return }
        var next = pinch.viewport
        next.zoom(next.scale * scale, at: pinch.anchor)
        next.center.x -= (point.x - pinch.anchor.x) / next.scale
        next.center.y -= (point.y - pinch.anchor.y) / next.scale
        viewport = next
    }

    func endPinch() {
        pinch = nil
        sync.setInteractionActive(editor != nil || drag != nil)
    }

    func nudge(dx: CGFloat, dy: CGFloat) { commit(moved(document, dx: dx, dy: dy)) }

    private func moved(_ initial: Document, dx: CGFloat, dy: CGFloat) -> Document {
        var next = initial
        for index in next.nodes.indices where selectedNodes.contains(next.nodes[index].id) {
            next.nodes[index].move(to: CGPoint(x: next.nodes[index].x + dx, y: next.nodes[index].y + dy))
        }
        return next
    }
}

struct NativeCanvasInput: UIViewRepresentable {
    let board: NativePlanningCanvasBoard

    func makeUIView(context: Context) -> Surface {
        let surface = Surface()
        surface.board = board
        surface.backgroundColor = .clear
        surface.isAccessibilityElement = false
        return surface
    }

    func updateUIView(_ uiView: Surface, context: Context) {
        uiView.board = board
        if board.editor == nil, uiView.window != nil, !uiView.isFirstResponder { uiView.becomeFirstResponder() }
    }

    final class Surface: UIView, UIGestureRecognizerDelegate {
        weak var board: NativePlanningCanvasBoard?
        private var indirect = false

        init() {
            super.init(frame: .zero)
            let pan = UIPanGestureRecognizer(target: self, action: #selector(pan(_:)))
            pan.maximumNumberOfTouches = 1
            pan.allowedScrollTypesMask = [.continuous, .discrete]
            pan.delegate = self
            let pinch = UIPinchGestureRecognizer(target: self, action: #selector(pinch(_:)))
            pinch.delegate = self
            let double = UITapGestureRecognizer(target: self, action: #selector(tap(_:)))
            double.numberOfTapsRequired = 2
            let single = UITapGestureRecognizer(target: self, action: #selector(tap(_:)))
            single.require(toFail: double)
            [pan, pinch, single, double].forEach(addGestureRecognizer)
        }

        required init?(coder: NSCoder) { nil }
        override var canBecomeFirstResponder: Bool { true }

        override func didMoveToWindow() {
            super.didMoveToWindow()
            if window != nil { becomeFirstResponder() }
        }

        func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
            if gestureRecognizer is UIPanGestureRecognizer { indirect = touch.type == .indirectPointer }
            return true
        }

        func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer,
                               shouldRecognizeSimultaneouslyWith otherGestureRecognizer: UIGestureRecognizer) -> Bool {
            gestureRecognizer is UIPinchGestureRecognizer || otherGestureRecognizer is UIPinchGestureRecognizer
        }

        @objc private func tap(_ recognizer: UITapGestureRecognizer) {
            board?.tap(recognizer.location(in: self), edit: recognizer.numberOfTapsRequired == 2,
                       extending: recognizer.modifierFlags.contains(.shift))
        }

        @objc private func pan(_ recognizer: UIPanGestureRecognizer) {
            let delta = recognizer.translation(in: self)
            let point = recognizer.location(in: self)
            switch recognizer.state {
            case .began:
                let origin = CGPoint(x: point.x - delta.x, y: point.y - delta.y)
                board?.beginDrag(at: origin, indirect: indirect, extending: recognizer.modifierFlags.contains(.shift))
            case .changed: board?.updateDrag(delta: delta, snap: !recognizer.modifierFlags.contains(.alternate))
            case .ended:
                guard bounds.contains(point) else { board?.cancelDrag(); return }
                board?.updateDrag(delta: delta, snap: !recognizer.modifierFlags.contains(.alternate))
                board?.endDrag()
            case .failed, .cancelled: board?.cancelDrag()
            default: break
            }
        }

        @objc private func pinch(_ recognizer: UIPinchGestureRecognizer) {
            let point = recognizer.location(in: self)
            switch recognizer.state {
            case .began: board?.beginPinch(at: point)
            case .changed: board?.updatePinch(scale: recognizer.scale, at: point)
            case .ended, .failed, .cancelled: board?.endPinch()
            default: break
            }
        }

        override var keyCommands: [UIKeyCommand]? {
            let base: [(String, UIKeyModifierFlags)] = [
                ("n", []), ("s", []), ("t", []), ("v", []), ("h", []), ("l", []), ("0", []), ("1", []),
                ("z", .command), ("z", [.command, .shift]), ("d", .command), ("\u{8}", []), ("\r", []),
                (UIKeyCommand.inputEscape, []),
            ]
            let arrows = [UIKeyCommand.inputUpArrow, UIKeyCommand.inputDownArrow, UIKeyCommand.inputLeftArrow, UIKeyCommand.inputRightArrow]
            let directional: [(String, UIKeyModifierFlags)] = arrows.flatMap { [($0, UIKeyModifierFlags()), ($0, .shift)] }
            return (base + directional).map {
                UIKeyCommand(input: $0.0, modifierFlags: $0.1, action: #selector(handleKey(_:)))
            }
        }

        @objc private func handleKey(_ command: UIKeyCommand) {
            guard let board, board.sync.document != nil, board.editor == nil else { return }
            let step: CGFloat = command.modifierFlags.contains(.shift) ? 20 : 4
            switch command.input {
            case "n": board.add(.idea)
            case "s": board.add(.sticky)
            case "t": board.add(.text)
            case "v": board.selectTool(.select)
            case "h": board.selectTool(.pan)
            case "l": board.startConnection()
            case "0": board.setZoom(1)
            case "1": board.fitView()
            case "z": command.modifierFlags.contains(.shift) ? board.redo() : board.undo()
            case "d": board.duplicate()
            case "\u{8}": board.deleteSelection()
            case "\r":
                if let id = board.selectedNodes.first, board.selectedNodes.count == 1 { board.beginEdit(id) }
            case UIKeyCommand.inputEscape:
                board.cancelDrag()
                board.clearSelection()
            case UIKeyCommand.inputUpArrow: board.nudge(dx: 0, dy: -step)
            case UIKeyCommand.inputDownArrow: board.nudge(dx: 0, dy: step)
            case UIKeyCommand.inputLeftArrow: board.nudge(dx: -step, dy: 0)
            case UIKeyCommand.inputRightArrow: board.nudge(dx: step, dy: 0)
            default: break
            }
        }
    }
}
