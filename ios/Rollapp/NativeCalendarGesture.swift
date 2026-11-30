import SwiftUI
import UIKit
import UIKit.UIGestureRecognizerSubclass

struct NativeCalendarTimelineLayout: Equatable {
    static let rulerWidth: CGFloat = 76
    static let pointsPerMinute: CGFloat = 1.6
    static let gridHeight = 1440 * pointsPerMinute

    struct Event: Identifiable, Equatable {
        let occurrence: PlanningCalendarOccurrence
        let frame: CGRect

        var id: String { occurrence.id }

        var resizeFrame: CGRect {
            if frame.height < 94 {
                let width = min(24, frame.width)
                return CGRect(x: frame.maxX - width, y: frame.minY, width: width, height: frame.height)
            }
            return CGRect(x: frame.minX, y: frame.maxY - 20, width: frame.width, height: 20)
        }
    }

    let days: [PlanningCalendarDay]
    let entries: [String: [Event]]
    let viewportWidth: CGFloat
    let width: CGFloat
    let columnWidth: CGFloat
    let headerHeight: CGFloat

    init(days: [PlanningCalendarDay], schedule: PlanningCalendarSchedule, viewportWidth: CGFloat) {
        self.days = days
        self.viewportWidth = viewportWidth
        let week = days.count > 1
        let width = week ? max(viewportWidth, viewportWidth <= 1100 ? 1266 : 780) : viewportWidth
        self.width = width
        let columnWidth = max(1, width - Self.rulerWidth) / CGFloat(max(1, days.count))
        self.columnWidth = columnWidth
        let header = week ? RollappStyle.control : 0
        headerHeight = header
        entries = Dictionary(uniqueKeysWithValues: days.enumerated().map { index, day in
            let frames = PlanningCalendarPlacement.layout(schedule[day.id]).map { placement in
                let laneWidth = columnWidth / CGFloat(placement.columns)
                let frame = CGRect(
                    x: Self.rulerWidth + CGFloat(index) * columnWidth + CGFloat(placement.column) * laneWidth + 2,
                    y: header + CGFloat(placement.minutes.lowerBound) * Self.pointsPerMinute + 1,
                    width: max(1, laneWidth - 4), height: max(1, CGFloat(placement.minutes.count) * Self.pointsPerMinute - 2)
                )
                return Event(occurrence: placement.event, frame: frame)
            }
            return (day.id, frames)
        })
    }

    func column(at point: CGPoint) -> Int? {
        guard point.x >= Self.rulerWidth, point.x < width,
              point.y >= headerHeight, point.y <= headerHeight + Self.gridHeight else { return nil }
        let column = Int((point.x - Self.rulerWidth) / columnWidth)
        return days.indices.contains(column) ? column : nil
    }

    func originX(_ column: Int) -> CGFloat { Self.rulerWidth + CGFloat(column) * columnWidth }

    func minute(at point: CGPoint) -> Double {
        Double((point.y - headerHeight) / Self.pointsPerMinute)
    }
}

struct NativeCalendarDragPreview: Equatable {
    let kind: PlanningCalendarDrag
    let event: NativeCalendarTimelineLayout.Event?
    let day: String?
    let interval: Range<Int>?
    let ghost: CGRect?
    let titleOffset: CGFloat
}

@MainActor
final class NativeCalendarMonthDrag: ObservableObject {
    static let type = "rf.rollapp.calendar-move"

    private struct Source {
        let token = UUID()
        let event: PlanningCalendarOccurrence
    }

    private var source: Source?

    func begin(_ event: PlanningCalendarOccurrence) -> NSItemProvider {
        let active = Source(event: event)
        let data = Data(active.token.uuidString.utf8)
        let provider = NSItemProvider()
        provider.registerDataRepresentation(forTypeIdentifier: Self.type, visibility: .ownProcess) { read in
            read(data, nil)
            return nil
        }
        source = active
        return provider
    }

    func accepts(_ day: String) -> Bool {
        guard let source else { return false }
        return source.event.day.id != day
    }

    func drop(_ provider: NSItemProvider, on day: String,
              move: @escaping @MainActor (PlanningCalendarOccurrence, String) -> Void) -> Bool {
        guard let active = source, accepts(day) else { return false }
        provider.loadDataRepresentation(forTypeIdentifier: Self.type) { [weak self] data, _ in
            guard let data, let value = String(data: data, encoding: .utf8), UUID(uuidString: value) == active.token else { return }
            Task { @MainActor [weak self] in
                guard let self, source?.token == active.token else { return }
                cancel()
                move(active.event, day)
            }
        }
        return true
    }

    func cancel() { source = nil }
}

struct NativeCalendarMonthDragSource: ViewModifier {
    let owner: NativeCalendarMonthDrag
    let event: PlanningCalendarOccurrence?

    func body(content: Content) -> some View {
        if let event {
            content.onDrag { owner.begin(event) }
        } else {
            content
        }
    }
}

struct NativeCalendarMonthDropTarget: ViewModifier {
    let owner: NativeCalendarMonthDrag
    let day: String
    let enabled: Bool
    let move: @MainActor (PlanningCalendarOccurrence, String) -> Void
    @State private var targeted = false

    func body(content: Content) -> some View {
        if enabled {
            content.overlay {
                if targeted {
                    Rectangle().strokeBorder(RollappStyle.foreground, lineWidth: 2)
                        .allowsHitTesting(false).accessibilityHidden(true)
                }
            }
            .onDrop(of: [NativeCalendarMonthDrag.type], delegate: Target(owner: owner, day: day, targeted: $targeted, move: move))
        } else {
            content
        }
    }

    private struct Target: DropDelegate {
        let owner: NativeCalendarMonthDrag
        let day: String
        @Binding var targeted: Bool
        let move: @MainActor (PlanningCalendarOccurrence, String) -> Void

        func validateDrop(info: DropInfo) -> Bool {
            owner.accepts(day) && info.hasItemsConforming(to: [NativeCalendarMonthDrag.type])
        }

        func dropEntered(info: DropInfo) { targeted = validateDrop(info: info) }
        func dropExited(info: DropInfo) { targeted = false }
        func dropUpdated(info: DropInfo) -> DropProposal? {
            DropProposal(operation: validateDrop(info: info) ? .move : .cancel)
        }

        func performDrop(info: DropInfo) -> Bool {
            targeted = false
            let providers = info.itemProviders(for: [NativeCalendarMonthDrag.type])
            guard providers.count == 1, let provider = providers.first else { return false }
            return owner.drop(provider, on: day, move: move)
        }
    }
}

@MainActor
final class NativeCalendarTapGuard {
    private var captured = false
    private var releaseTime: CFTimeInterval = 0

    var allowsActivation: Bool { !captured && CACurrentMediaTime() >= releaseTime }

    func beginTouch() { releaseTime = 0 }

    func capture() { captured = true }

    func release() {
        guard captured else { return }
        captured = false
        // SwiftUI can dispatch the button action after UIKit delivers touchesEnded.
        releaseTime = CACurrentMediaTime() + 0.2
    }
}

struct NativeCalendarGestureSurface: UIViewRepresentable {
    struct Source: Equatable {
        let layout: NativeCalendarTimelineLayout
        let records: [PlanningCalendarOccurrence.Source]
        let canCreate: Bool
        let busy: Bool
        let selected: String
        var subscriptions = false
    }

    let source: Source
    let tapGuard: NativeCalendarTapGuard
    let showPreview: (NativeCalendarDragPreview?) -> Void
    let create: (String, Int, Int) -> Void
    let save: (PlanningCalendarOccurrence, PlanningCalendarTaskSchedule) -> Void

    func makeUIView(context: Context) -> NativeCalendarGestureView { .init() }

    func updateUIView(_ view: NativeCalendarGestureView, context: Context) {
        view.receive(self)
    }

    static func dismantleUIView(_ view: NativeCalendarGestureView, coordinator: ()) {
        view.detach()
    }
}

final class NativeCalendarGestureView: UIView, UIGestureRecognizerDelegate {
    private(set) var input: NativeCalendarGestureSurface?
    private(set) weak var scroll: UIScrollView?
    private let capture = NativeCalendarGestureRecognizer()
    private weak var previousResponder: UIView?

    init() {
        super.init(frame: .zero)
        isAccessibilityElement = false
        backgroundColor = .clear
        capture.owner = self
        capture.delegate = self
        capture.cancelsTouchesInView = true
        capture.allowedTouchTypes = [UITouch.TouchType.direct, .pencil, .indirectPointer].map { NSNumber(value: $0.rawValue) }
        NotificationCenter.default.addObserver(self, selector: #selector(cancel), name: UIApplication.willResignActiveNotification, object: nil)
    }

    required init?(coder: NSCoder) { nil }

    override func didMoveToSuperview() {
        super.didMoveToSuperview()
        attach()
    }

    override func didMoveToWindow() {
        super.didMoveToWindow()
        attach()
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        if scroll == nil { attach() }
    }

    func receive(_ value: NativeCalendarGestureSurface) {
        if let input, input.source != value.source {
            capture.cancel(deferPreview: true)
        }
        input = value
        if scroll == nil { attach() }
    }

    private func attach() {
        var ancestor = superview
        while let view = ancestor, !(view is UIScrollView) { ancestor = view.superview }
        let target = window == nil ? nil : ancestor as? UIScrollView
        guard target !== scroll else { return }
        detach()
        scroll = target
        target?.addGestureRecognizer(capture)
    }

    func detach() {
        capture.cancel(deferPreview: true)
        scroll?.removeGestureRecognizer(capture)
        scroll = nil
    }

    func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldBeRequiredToFailBy other: UIGestureRecognizer) -> Bool {
        other === scroll?.panGestureRecognizer
    }

    override var canBecomeFirstResponder: Bool { true }

    override var keyCommands: [UIKeyCommand]? {
        let escape = UIKeyCommand(input: UIKeyCommand.inputEscape, modifierFlags: [], action: #selector(cancel))
        escape.wantsPriorityOverSystemBehavior = true
        return [escape]
    }

    func captureKeyboard() {
        if !isFirstResponder {
            previousResponder = window.flatMap(Self.firstResponder)
            becomeFirstResponder()
        }
    }

    func restoreKeyboard() {
        if isFirstResponder { resignFirstResponder() }
        if let previousResponder, previousResponder.window === window { previousResponder.becomeFirstResponder() }
        previousResponder = nil
    }

    private static func firstResponder(_ view: UIView) -> UIView? {
        if view.isFirstResponder { return view }
        return view.subviews.lazy.compactMap(firstResponder).first
    }

    @objc private func cancel() { capture.cancel() }
}

private final class NativeCalendarGestureRecognizer: UIGestureRecognizer {
    private struct Capture {
        let touch: UITouch
        let kind: PlanningCalendarDrag
        let event: NativeCalendarTimelineLayout.Event?
        let column: Int
        let grab: CGPoint
        let firstPoint: CGPoint
        let firstMinute: Double
        let titleOffset: CGFloat
        let waitsForHold: Bool
        let viewportSize: CGSize
        var point: CGPoint
        var moved = false
    }

    weak var owner: NativeCalendarGestureView?
    private var active: Capture?
    private var waitForHold: Timer?
    private var edgeScroll: CADisplayLink?
    private var preview: NativeCalendarDragPreview?
    private var previewGeneration = 0

    override func canBePrevented(by other: UIGestureRecognizer) -> Bool {
        other === owner?.scroll?.panGestureRecognizer
    }

    override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent) {
        guard active == nil else { cancel(); return }
        owner?.input?.tapGuard.beginTouch()
        guard touches.count == 1, let touch = touches.first, let owner, let window = owner.window,
              let scroll = owner.scroll, let source = owner.input?.source, !source.busy, let viewport = viewport(in: window),
              touch.type != .indirectPointer || event.buttonMask.contains(.primary) else { state = .failed; return }
        let point = touch.location(in: window)
        let gridPoint = owner.convert(point, from: window)
        let layout = source.layout
        guard viewport.contains(point), let column = layout.column(at: gridPoint) else { state = .failed; return }
        let day = layout.days[column].id
        let entry = layout.entries[day]?.last(where: { $0.frame.contains(gridPoint) })
        let kind: PlanningCalendarDrag
        if let entry {
            guard entry.occurrence.canReschedule, !source.subscriptions || layout.days.count > 1 else {
                state = .failed
                return
            }
            kind = !source.subscriptions && entry.resizeFrame.contains(gridPoint) ? .resize : .move
        } else {
            guard source.canCreate else { state = .failed; return }
            kind = .range
        }

        let grab = entry.map { CGPoint(x: gridPoint.x - $0.frame.minX, y: gridPoint.y - $0.frame.minY) } ?? .zero
        let titleOffset = entry.map { max(0, viewport.minY + 8 - owner.convert($0.frame, to: window).minY) } ?? 0
        let waitsForHold = touch.type == .direct && kind != .resize
        active = Capture(touch: touch, kind: kind, event: entry, column: column, grab: grab,
                         firstPoint: point, firstMinute: layout.minute(at: gridPoint), titleOffset: titleOffset,
                         waitsForHold: waitsForHold, viewportSize: scroll.bounds.size, point: point)
        if waitsForHold {
            let timer = Timer(timeInterval: 0.32, target: self, selector: #selector(beginHold), userInfo: nil, repeats: false)
            waitForHold = timer
            RunLoop.main.add(timer, forMode: .common)
        }
    }

    override func touchesMoved(_ touches: Set<UITouch>, with event: UIEvent) {
        guard var capture = active, touches.contains(capture.touch), let window = owner?.window else { return }
        capture.point = capture.touch.location(in: window)
        let moved = hypot(capture.point.x - capture.firstPoint.x, capture.point.y - capture.firstPoint.y) >= 6
        if state == .possible {
            if !moved { active = capture; return }
            if capture.waitsForHold { cancel(); return }
            active = capture
            start()
        }
        guard state == .began || state == .changed else { return }
        capture.moved = capture.moved || moved
        active = capture
        state = .changed
        updatePreview()
    }

    override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent) {
        guard var capture = active, touches.contains(capture.touch), let window = owner?.window else { return }
        guard state == .began || state == .changed else { cancel(); return }
        capture.point = capture.touch.location(in: window)
        active = capture
        updatePreview()
        let result = preview
        let input = owner?.input
        guard active != nil else { return }
        finish()
        state = .ended
        guard capture.moved, let result, let day = result.day, let interval = result.interval else { return }
        if let event = result.event?.occurrence {
            if event.day.id != day || event.interval != interval {
                input?.save(event, .init(day: day, minutes: interval))
            }
        } else {
            input?.create(day, interval.lowerBound, interval.count)
        }
    }

    override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent) { cancel() }

    override func reset() {
        super.reset()
        finish()
    }

    @objc private func beginHold() { start() }

    private func start() {
        guard active != nil, state == .possible else { return }
        waitForHold?.invalidate()
        waitForHold = nil
        state = .began
        owner?.input?.tapGuard.capture()
        owner?.captureKeyboard()
        let link = CADisplayLink(target: self, selector: #selector(scrollAtEdge(_:)))
        edgeScroll = link
        link.add(to: .main, forMode: .common)
    }

    func cancel(deferPreview: Bool = false) {
        guard active != nil || preview != nil else { return }
        finish(deferPreview: deferPreview)
        if state == .possible { state = .failed }
        else if state == .began || state == .changed { state = .cancelled }
    }

    private func finish(deferPreview: Bool = false) {
        active = nil
        waitForHold?.invalidate()
        waitForHold = nil
        edgeScroll?.invalidate()
        edgeScroll = nil
        if preview != nil {
            setPreview(nil, deferred: deferPreview)
        }
        owner?.input?.tapGuard.release()
        owner?.restoreKeyboard()
    }

    private func viewport(in window: UIWindow) -> CGRect? {
        guard let owner, let scroll = owner.scroll, let layout = owner.input?.source.layout else { return nil }
        var bounds = scroll.convert(scroll.bounds, to: window).intersection(window.bounds.inset(by: window.safeAreaInsets))
        bounds.origin.x += NativeCalendarTimelineLayout.rulerWidth
        bounds.size.width -= NativeCalendarTimelineLayout.rulerWidth
        bounds.origin.y += layout.headerHeight
        bounds.size.height -= layout.headerHeight
        return bounds.width > 0 && bounds.height > 0 ? bounds : nil
    }

    @objc private func scrollAtEdge(_ tick: CADisplayLink) {
        guard let active, active.moved, let owner, let window = owner.window,
              let viewport = viewport(in: window), let scroll = owner.scroll else { return }
        guard scroll.bounds.size == active.viewportSize else { cancel(); return }
        if viewport.contains(active.point) {
            let seconds = min(0.032, max(0, tick.targetTimestamp - tick.timestamp))
            let x = active.kind == .move ? Self.speed(active.point.x, viewport.minX, viewport.maxX) * seconds : 0
            let y = Self.speed(active.point.y, viewport.minY, viewport.maxY) * seconds
            let inset = scroll.adjustedContentInset
            var offset = scroll.contentOffset
            if x != 0 {
                offset.x = min(max(-inset.left, scroll.contentSize.width - scroll.bounds.width + inset.right),
                               max(-inset.left, offset.x + x))
            }
            if y != 0 {
                offset.y = min(max(-inset.top, scroll.contentSize.height - scroll.bounds.height + inset.bottom),
                               max(-inset.top, offset.y + y))
            }
            if offset != scroll.contentOffset { scroll.setContentOffset(offset, animated: false) }
        }
        updatePreview()
    }

    private static func speed(_ point: CGFloat, _ start: CGFloat, _ end: CGFloat) -> CGFloat {
        let edge = min(48, (end - start) / 4)
        if point < start + edge { return -720 * (1 - (point - start) / edge) }
        if point > end - edge { return 720 * (1 - (end - point) / edge) }
        return 0
    }

    private func updatePreview() {
        guard let active, active.moved, let owner, let window = owner.window, let scroll = owner.scroll,
              let source = owner.input?.source, !source.busy, let viewport = viewport(in: window),
              scroll.bounds.size == active.viewportSize else {
            if active?.moved == true { cancel() }
            return
        }
        let point = owner.convert(active.point, from: window)
        let layout = source.layout
        let column = layout.column(at: point)
        let valid = viewport.contains(active.point) && column != nil && (active.kind == .move || column == active.column)
        let minute = layout.minute(at: point)
        var interval: Range<Int>?
        var ghost: CGRect?
        if let event = active.event, let original = event.occurrence.interval {
            let change = minute - active.firstMinute
            if active.kind == .move {
                interval = source.subscriptions ? original : PlanningCalendarDrag.move(original, by: change)
                ghost = CGRect(x: point.x - active.grab.x, y: point.y - active.grab.y,
                               width: event.frame.width, height: event.frame.height)
            } else {
                interval = PlanningCalendarDrag.resize(original, by: change)
            }
        } else {
            interval = PlanningCalendarDrag.range(from: active.firstMinute, to: minute)
        }
        let day = valid ? column.map { layout.days[$0].id } : nil
        setPreview(.init(kind: active.kind, event: active.event, day: day, interval: valid ? interval : nil,
                         ghost: ghost, titleOffset: active.titleOffset))
    }

    private func setPreview(_ value: NativeCalendarDragPreview?, deferred: Bool = false) {
        guard preview != value else { return }
        preview = value
        previewGeneration += 1
        let version = previewGeneration
        let listener = owner?.input?.showPreview
        if deferred {
            DispatchQueue.main.async { [weak self] in
                guard let self, self.previewGeneration == version else { return }
                listener?(value)
            }
        } else {
            listener?(value)
        }
    }
}
