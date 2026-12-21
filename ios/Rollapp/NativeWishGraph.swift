import SwiftUI

private extension WishBoard {
    var graphBranches: [WishGraph.Branch] {
        func leaf(_ wish: RollappWish) -> WishGraph.Branch {
            .init(id: "wish:" + wish.id, title: wish.title)
        }
        let general = lists.first(where: \.isGeneral)?.id
        return WishSpace.allCases.map { space in
            let selection = self.selection(space: space, requested: nil)
            let prefix = space.rawValue + ":"
            var branches = selection.tiles.map { tile -> WishGraph.Branch in
                let visible = (groups ?? []).filter {
                    $0.listId == (tile.list?.id ?? general) && (tile.list != nil || $0.space == space.rawValue)
                }
                let entries = WishBoardSelection.entries(wishes: tile.wishes, groups: visible)
                return .init(id: prefix + "list:" + tile.id, title: tile.title, children: entries.map { entry in
                    switch entry {
                    case let .wish(wish): return leaf(wish)
                    case let .group(group, wishes):
                        return .init(id: prefix + "group:" + group.id, title: group.name, children: wishes.map(leaf))
                    }
                })
            }
            if !selection.shared.isEmpty {
                branches.append(.init(id: prefix + "shared", title: "Совместные со мной", children: selection.shared.map(leaf)))
            }
            return .init(id: prefix, title: space.title, children: branches)
        }
    }
}

struct NativeWishGraph: View {
    @Environment(\.dismiss) private var dismiss
    @EnvironmentObject private var store: RollappStore
    let account: RollappAccount
    @State private var search = ""
    @State private var details: NativeOwnWishRoute?
    @FocusState private var searching: Bool

    var body: some View {
        VStack(spacing: RollappStyle.gap) {
            HStack(spacing: RollappStyle.gap) {
                Button { dismiss() } label: { RollappControl(symbol: "arrow.left") }
                    .accessibilityLabel("Вернуться к вишлисту")
                    .keyboardShortcut(.cancelAction)
                TextField("Все пространства", text: $search)
                    .focused($searching).submitLabel(.search)
                    .onSubmit { searching = false }
                    .font(RollappStyle.font(18))
                    .padding(.horizontal, 16)
                    .frame(height: RollappStyle.control)
                    .overlay(Capsule().strokeBorder(searching ? RollappStyle.primary : RollappStyle.border))
                    .accessibilityLabel("Поиск по графу")
            }
            .frame(maxWidth: RollappStyle.formWidth)
            .padding(.horizontal, 16)
            if let board = store.board, case let .signedIn(current) = store.session, current.id == account.id {
                let graph = WishGraph(owner: current.name, branches: board.graphBranches, search: search)
                let wishes = Dictionary((board.wishes + (board.sharedWishes ?? [])).map { ("wish:" + $0.id, $0) },
                                        uniquingKeysWith: { first, _ in first })
                if wishes.isEmpty || graph.nodes.count == 1 {
                    Text(wishes.isEmpty ? "В вишлисте пока нет желаний" : "Ничего не найдено")
                        .font(RollappStyle.font(18)).frame(maxHeight: .infinity)
                } else {
                    WishGraphCanvas(graph: graph, wishes: wishes, account: current) { wish in
                        searching = false
                        details = .init(wish: wish, account: current)
                    }
                    .id(search)
                }
            } else {
                ProgressView().frame(maxHeight: .infinity)
            }
        }
        .padding(.vertical, 8)
        .buttonStyle(.plain)
        .foregroundStyle(RollappStyle.foreground)
        .background(RollappStyle.background.ignoresSafeArea())
        .fullScreenCover(item: $details) { route in NativeOwnWishDetails(route: route) }
    }
}

private struct WishGraphCanvas: View {
    let graph: WishGraph
    let wishes: [String: RollappWish]
    let account: RollappAccount
    let open: (RollappWish) -> Void
    @State private var zoom: CGFloat = 1
    @State private var offset = CGSize.zero
    @GestureState private var drag = CGSize.zero
    @GestureState private var pinch: CGFloat = 1
    @State private var focus: String?

    var body: some View {
        GeometryReader { geo in
            let fit = max(0.01, min(1, (min(geo.size.width, geo.size.height) - 72) / (graph.radius * 2)))
            let scale = min(3, max(fit, fit * zoom * pinch))
            let center = CGPoint(x: geo.size.width / 2 + offset.width + drag.width,
                                 y: geo.size.height / 2 + offset.height + drag.height)
            plot(size: geo.size, scale: scale, center: center)
                .contentShape(Rectangle())
                .simultaneousGesture(DragGesture().updating($drag) { value, state, _ in
                    state = value.translation
                }.onEnded { value in
                    offset.width += value.translation.width
                    offset.height += value.translation.height
                })
                .simultaneousGesture(MagnifyGesture().updating($pinch) { value, state, _ in
                    state = value.magnification
                }.onEnded { value in resize(value.magnification, fit: fit) })
                .clipped()
                .overlay(alignment: .bottomTrailing) {
                    HStack(spacing: RollappStyle.gap) {
                        Button { resize(0.75, fit: fit) } label: { RollappControl(symbol: "minus") }
                            .accessibilityLabel("Уменьшить").disabled(zoom <= 1)
                        Button { zoom = 1; offset = .zero; focus = nil } label: { RollappControl(symbol: "scope") }
                            .accessibilityLabel("Показать весь граф")
                        Button { resize(1.5, fit: fit) } label: { RollappControl(symbol: "plus") }
                            .accessibilityLabel("Увеличить").disabled(scale >= 3)
                    }.padding(.horizontal, 16)
                }
        }
    }

    private func resize(_ factor: CGFloat, fit: CGFloat) {
        let next = min(3 / fit, max(1, zoom * factor))
        offset = CGSize(width: offset.width * next / zoom, height: offset.height * next / zoom)
        zoom = next
    }

    private func plot(size: CGSize, scale: CGFloat, center: CGPoint) -> some View {
        func project(_ point: CGPoint) -> CGPoint {
            CGPoint(x: center.x + point.x * scale, y: center.y + point.y * scale)
        }
        let viewport = CGRect(origin: .zero, size: size).insetBy(dx: -56, dy: -56)
        let diameter = max(6, min(46, 46 * scale))
        return ZStack {
            Path { path in
                for edge in graph.edges {
                    path.move(to: project(edge.from))
                    path.addLine(to: project(edge.to))
                }
            }
            .stroke(RollappStyle.muted.opacity(0.5), lineWidth: 1)
            .allowsHitTesting(false)
            ForEach(graph.nodes) { node in
                let point = project(node.point)
                if viewport.contains(point) {
                    let wish = wishes[node.id]
                    let selected = focus == node.id
                    Button {
                        if let wish { open(wish) }
                        else { focus = selected ? nil : node.id }
                    } label: {
                        marker(node, wish: wish, diameter: diameter)
                            .overlay(Circle().strokeBorder(selected ? RollappStyle.primary : RollappStyle.border))
                            .overlay(alignment: .top) {
                                if scale >= 0.94 || selected || node.id == "owner" {
                                    Text(node.title).font(RollappStyle.font(13))
                                        .lineLimit(1).padding(.horizontal, 4)
                                        .frame(maxWidth: selected ? 210 : 100)
                                        .background(RollappStyle.background, in: Capsule())
                                        .fixedSize().offset(y: diameter + 3)
                                }
                            }
                            .frame(width: max(24, diameter), height: max(24, diameter))
                            .contentShape(Circle())
                    }
                    .accessibilityLabel(node.title)
                    .position(point)
                    .zIndex(selected ? 1 : 0)
                }
            }
        }
        .frame(width: size.width, height: size.height)
    }

    @ViewBuilder private func marker(_ node: WishGraph.Node, wish: RollappWish?, diameter: CGFloat) -> some View {
        if node.id == "owner" {
            AvatarImage(account: account, size: diameter)
        } else if let wish, diameter >= 14 {
            NativeRemoteImage(url: wish.snippetCover) {
                Circle().fill(RollappStyle.secondary).overlay(RollappGlyph(symbol: "gift", size: diameter / 2))
            }
            .frame(width: diameter, height: diameter).clipShape(Circle())
        } else {
            Circle().fill(wish == nil ? RollappStyle.primary : RollappStyle.muted)
                .frame(width: diameter, height: diameter)
        }
    }
}
