import SwiftUI

@MainActor
final class NativeNoteDragSession: ObservableObject {
    static let type = "rf.rollapp.planning-note"

    enum Zone: Equatable { case before, after, grouping }
    struct Target: Equatable {
        let id: String
        let zone: Zone
    }
    fileprivate struct Payload: Codable, Equatable, Sendable {
        let token: UUID
        let navigation: UUID
        let id: String
        let isGroup: Bool
    }

    @Published private(set) var target: Target?
    @Published private(set) var confirmed = false
    fileprivate private(set) var source: Payload?
    private var hold: Task<Void, Never>?

    func begin(_ item: NativePlanningNoteLibrary.Item, navigation: UUID) -> NSItemProvider {
        cancel()
        let payload = Payload(token: UUID(), navigation: navigation, id: item.id, isGroup: item.isGroup)
        source = payload
        let provider = NSItemProvider()
        guard let data = try? JSONEncoder().encode(payload) else { return provider }
        provider.registerDataRepresentation(forTypeIdentifier: Self.type, visibility: .ownProcess) { completion in
            completion(data, nil)
            return nil
        }
        return provider
    }

    fileprivate func update(_ target: Target) {
        guard self.target != target else { return }
        clearTarget()
        self.target = target
        guard target.zone == .grouping else { return }
        hold = Task { [weak self] in
            do { try await Task.sleep(for: .milliseconds(250)) } catch { return }
            guard let self, self.target == target else { return }
            confirmed = true
        }
    }

    fileprivate func leave(_ id: String) {
        if target?.id == id { clearTarget() }
    }

    func cancel() {
        source = nil
        clearTarget()
    }

    private func clearTarget() {
        hold?.cancel()
        hold = nil
        target = nil
        confirmed = false
    }
}

struct NativeNoteDropTarget: ViewModifier {
    @ObservedObject var session: NativeNoteDragSession
    let item: NativePlanningNoteLibrary.Item
    let groupID: String?
    let navigation: UUID
    let enabled: Bool
    let apply: @MainActor (NativePlanningNoteLibrary.Edit) -> Void
    @State private var size = CGSize.zero

    func body(content: Content) -> some View {
        content
            .onGeometryChange(for: CGSize.self, of: \.size) { size = $0 }
            .overlay {
                if let target = session.target, target.id == item.id {
                    if target.zone == .grouping, session.confirmed {
                        RoundedRectangle(cornerRadius: 16).strokeBorder(RollappStyle.foreground, lineWidth: 2)
                            .allowsHitTesting(false)
                    } else if target.zone != .grouping {
                        Rectangle()
                            .fill(RollappStyle.foreground).frame(width: 2).frame(maxHeight: .infinity)
                            .frame(maxWidth: .infinity, alignment: target.zone == .before ? .leading : .trailing)
                            .allowsHitTesting(false)
                    }
                }
            }
            .onDrop(of: [NativeNoteDragSession.type], delegate: Delegate(session: session, item: item,
                groupID: groupID, navigation: navigation, enabled: enabled, size: size, apply: apply))
    }

    private struct Delegate: DropDelegate {
        let session: NativeNoteDragSession
        let item: NativePlanningNoteLibrary.Item
        let groupID: String?
        let navigation: UUID
        let enabled: Bool
        let size: CGSize
        let apply: @MainActor (NativePlanningNoteLibrary.Edit) -> Void

        func validateDrop(info: DropInfo) -> Bool {
            enabled && session.source?.navigation == navigation && session.source?.id != item.id &&
                info.hasItemsConforming(to: [NativeNoteDragSession.type])
        }

        func dropEntered(info: DropInfo) {
            if validateDrop(info: info) { session.update(target(at: info.location)) }
        }

        func dropUpdated(info: DropInfo) -> DropProposal? {
            guard validateDrop(info: info) else { return DropProposal(operation: .cancel) }
            session.update(target(at: info.location))
            return DropProposal(operation: .move)
        }

        func dropExited(info: DropInfo) { session.leave(item.id) }

        func performDrop(info: DropInfo) -> Bool {
            let current = target(at: info.location)
            let providers = info.itemProviders(for: [NativeNoteDragSession.type])
            guard validateDrop(info: info), let source = session.source,
                  providers.count == 1, let provider = providers.first,
                  current.zone != .grouping || (session.target == current && session.confirmed) else {
                session.cancel()
                return false
            }
            _ = provider.loadDataRepresentation(forTypeIdentifier: NativeNoteDragSession.type) { data, _ in
                let payload = data.flatMap { try? JSONDecoder().decode(NativeNoteDragSession.Payload.self, from: $0) }
                Task { @MainActor in
                    guard session.source == source else { return }
                    session.cancel()
                    guard payload == source else { return }
                    if current.zone == .grouping {
                        apply(item.isGroup ? .addNote(source.id, to: item.id) : .createGroup([item.id, source.id]))
                    } else {
                        apply(.move(source.id, beside: item.id, after: current.zone == .after, group: groupID))
                    }
                }
            }
            return true
        }

        private func target(at point: CGPoint) -> NativeNoteDragSession.Target {
            let x = point.x / max(1, size.width)
            let y = point.y / max(1, size.height)
            if groupID == nil, session.source?.isGroup == false,
               (0.2...0.8).contains(x), (0.2...0.8).contains(y) {
                return .init(id: item.id, zone: .grouping)
            }
            let after = y < 0.2 ? false : y > 0.8 ? true : x >= 0.5
            return .init(id: item.id, zone: after ? .after : .before)
        }
    }
}

extension View {
    @ViewBuilder func whenNoteDragEnabled(_ enabled: Bool, provider: @escaping () -> NSItemProvider) -> some View {
        if enabled { onDrag(provider) }
        else { self }
    }
}
