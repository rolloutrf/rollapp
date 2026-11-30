import SwiftUI

@MainActor
final class NativeCollectionDrag: ObservableObject {
    static let type = "rf.rollapp.education-drag"

    enum Kind { case list, record, group }
    struct Item: Equatable {
        let id: String
        let kind: Kind
    }
    enum Placement: Equatable { case before, after, group }

    static func reordered(_ order: [String], source: String, target: String, placement: Placement) -> [String]? {
        guard source != target, order.contains(source) else { return nil }
        var next = order.filter { $0 != source }
        guard let index = next.firstIndex(of: target) else { return nil }
        next.insert(source, at: index + (placement == .after ? 1 : 0))
        return next == order ? nil : next
    }
    struct Target: Equatable {
        let item: Item
        let placement: Placement
    }
    private struct Source {
        let token = UUID()
        let item: Item
    }

    @Published private(set) var target: Target?
    @Published private(set) var confirmed = false
    @Published private(set) var reorderPreview: Target?
    @Published private(set) var interactionRevisions: [String: UUID] = [:]
    private let refreshesInteractions: Bool
    private var source: Source?
    private var confirmation: Task<Void, Never>?
    private var finishing = false
    var sourceItem: Item? { source?.item }

    init(refreshesInteractions: Bool = false) {
        self.refreshesInteractions = refreshesInteractions
    }

    func begin(_ item: Item) -> NSItemProvider {
        resetSession()
        let source = Source(item: item)
        self.source = source
        let data = Data(source.token.uuidString.utf8)
        let provider = NSItemProvider()
        provider.registerDataRepresentation(forTypeIdentifier: Self.type, visibility: .ownProcess) { complete in
            complete(data, nil)
            return nil
        }
        return provider
    }

    func accepts(_ item: Item) -> Bool {
        guard let source = source?.item, source != item else { return false }
        return source.kind == .list ? item.kind == .list : item.kind == .record || item.kind == .group
    }

    func hover(_ item: Item, placement: Placement, previewReorder: Bool = false) {
        guard !finishing else { return }
        let next = Target(item: item, placement: placement)
        guard target != next else { return }
        resetTarget()
        target = next
        if placement == .group {
            confirmation = Task { [weak self] in
                do { try await Task.sleep(for: .milliseconds(300)) } catch { return }
                guard let self, target == next else { return }
                confirmed = true
            }
        } else if previewReorder {
            confirmation = Task { [weak self] in
                do { try await Task.sleep(for: .milliseconds(120)) } catch { return }
                guard let self, target == next else { return }
                reorderPreview = next
            }
        }
    }

    func leave(_ item: Item) {
        if target?.item == item { resetTarget() }
    }

    func hoverGap() { resetTarget() }

    func leaveGrid() {
        resetTarget()
        if reorderPreview != nil { reorderPreview = nil }
    }

    func drop(_ provider: NSItemProvider, on item: Item, unconfirmedPlacement: Placement? = nil,
              apply: @escaping @MainActor (String, Placement) -> Void) -> Bool {
        guard !finishing else { return false }
        guard accepts(item), let target, target.item == item else {
            cancel()
            return false
        }
        let placement = target.placement == .group && !confirmed ? unconfirmedPlacement : target.placement
        guard let placement else { cancel(); return false }
        return finish(provider) { sourceID in apply(sourceID, placement) }
    }

    func dropInGap(_ provider: NSItemProvider,
                   apply: @escaping @MainActor (String, Target) -> Void) -> Bool {
        guard !finishing else { return false }
        guard let preview = reorderPreview, accepts(preview.item) else { cancel(); return false }
        return finish(provider) { sourceID in apply(sourceID, preview) }
    }

    private func finish(_ provider: NSItemProvider, apply: @escaping @MainActor (String) -> Void) -> Bool {
        guard let active = source else { return false }
        finishing = true
        leaveGrid()
        provider.loadDataRepresentation(forTypeIdentifier: Self.type) { [weak self] data, _ in
            Task { @MainActor [weak self] in
                guard let self, source?.token == active.token else { return }
                cancel()
                guard let data, String(data: data, encoding: .utf8) == active.token.uuidString else { return }
                apply(active.item.id)
            }
        }
        return true
    }

    func cancel() {
        if refreshesInteractions, let source {
            // SwiftUI can reuse the drag provider until this source's interaction is replaced.
            interactionRevisions[source.item.id] = source.token
        }
        resetSession()
    }

    private func resetSession() {
        source = nil
        finishing = false
        leaveGrid()
    }

    private func resetTarget() {
        confirmation?.cancel()
        confirmation = nil
        if target != nil { target = nil }
        if confirmed { confirmed = false }
    }
}

struct NativeCollectionDragSource: ViewModifier {
    let drag: NativeCollectionDrag
    let item: NativeCollectionDrag.Item
    let enabled: Bool

    func body(content: Content) -> some View {
        if enabled {
            content.onDrag { drag.begin(item) }
        } else {
            content
        }
    }
}

struct NativeCollectionDropTarget: ViewModifier {
    @ObservedObject var drag: NativeCollectionDrag
    let item: NativeCollectionDrag.Item
    let enabled: Bool
    var groupsRecords = true
    let apply: @MainActor (String, NativeCollectionDrag.Placement) -> Void
    @State private var size = CGSize.zero

    func body(content: Content) -> some View {
        if enabled {
            content
                .onGeometryChange(for: CGSize.self, of: \.size) { size = $0 }
                .overlay {
                    if let target = drag.target, target.item == item {
                        if target.placement == .group {
                            if drag.confirmed {
                                RoundedRectangle(cornerRadius: 18)
                                    .strokeBorder(RollappStyle.primary, lineWidth: 2)
                                    .allowsHitTesting(false)
                            }
                        } else {
                            Rectangle().fill(RollappStyle.primary)
                                .frame(width: 2)
                                .frame(maxWidth: .infinity, maxHeight: .infinity,
                                       alignment: target.placement == .before ? .leading : .trailing)
                                .allowsHitTesting(false)
                        }
                    }
                }
                .onDrop(of: [NativeCollectionDrag.type],
                        delegate: Handler(drag: drag, item: item, size: size, groupsRecords: groupsRecords, apply: apply))
        } else {
            content
        }
    }

    private struct Handler: DropDelegate {
        let drag: NativeCollectionDrag
        let item: NativeCollectionDrag.Item
        let size: CGSize
        let groupsRecords: Bool
        let apply: @MainActor (String, NativeCollectionDrag.Placement) -> Void

        func validateDrop(info: DropInfo) -> Bool {
            drag.accepts(item) && info.hasItemsConforming(to: [NativeCollectionDrag.type])
        }

        func dropEntered(info: DropInfo) { update(info) }
        func dropExited(info: DropInfo) { drag.leave(item) }

        func dropUpdated(info: DropInfo) -> DropProposal? {
            guard validateDrop(info: info) else { return DropProposal(operation: .cancel) }
            update(info)
            return DropProposal(operation: .move)
        }

        func performDrop(info: DropInfo) -> Bool {
            guard validateDrop(info: info) else { return false }
            update(info)
            let providers = info.itemProviders(for: [NativeCollectionDrag.type])
            guard providers.count == 1, let provider = providers.first else { return false }
            return drag.drop(provider, on: item, apply: apply)
        }

        private func update(_ info: DropInfo) {
            guard size.width > 0, size.height > 0 else { return }
            let x = info.location.x / size.width
            let placement: NativeCollectionDrag.Placement
            if item.kind == .group || (groupsRecords && item.kind == .record && (0.27...0.73).contains(x)) {
                placement = .group
            } else {
                placement = x < 0.5 ? .before : .after
            }
            drag.hover(item, placement: placement)
        }
    }
}
