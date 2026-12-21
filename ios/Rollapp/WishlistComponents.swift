import CoreImage.CIFilterBuiltins
import PhotosUI
import SwiftUI
import UIKit

enum RollappQRCode {
    private static let context = CIContext()

    static func image(for value: String, correctionLevel: String) -> UIImage? {
        let generator = CIFilter.qrCodeGenerator()
        generator.message = Data(value.utf8)
        generator.correctionLevel = correctionLevel
        guard let code = generator.outputImage,
              let image = context.createCGImage(code, from: code.extent) else { return nil }
        return UIImage(cgImage: image)
    }
}

struct RollappGlyph: View {
    let symbol: String
    var size: CGFloat = 20

    var body: some View {
        Group {
            if let vector = UIImage(named: "Navigation/\(symbol)") {
                Image(uiImage: vector).renderingMode(.template).resizable().scaledToFit()
            } else {
                Image(systemName: symbol).font(.system(size: size))
            }
        }
        .frame(width: size, height: size)
        .accessibilityHidden(true)
    }
}

struct RollappFlowLayout: Layout {
    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let width = proposal.width ?? subviews.map { $0.sizeThatFits(.unspecified).width }.max() ?? 0
        return CGSize(width: width, height: positions(in: width, subviews: subviews).height)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        let result = positions(in: bounds.width, subviews: subviews)
        for (subview, frame) in zip(subviews, result.frames) {
            subview.place(at: CGPoint(x: bounds.minX + frame.minX, y: bounds.minY + frame.minY), anchor: .topLeading,
                          proposal: ProposedViewSize(frame.size))
        }
    }

    private func positions(in width: CGFloat, subviews: Subviews) -> (frames: [CGRect], height: CGFloat) {
        let gap = RollappStyle.gap
        var frames: [CGRect] = []
        var x: CGFloat = 0
        var y: CGFloat = 0
        var rowHeight: CGFloat = 0
        for subview in subviews {
            let ideal = subview.sizeThatFits(.unspecified)
            let size = ideal.width <= width ? ideal : subview.sizeThatFits(.init(width: width, height: nil))
            if x > 0 && x + size.width > width {
                x = 0
                y += rowHeight + gap
                rowHeight = 0
            }
            frames.append(CGRect(origin: CGPoint(x: x, y: y), size: size))
            x += size.width + gap
            rowHeight = max(rowHeight, size.height)
        }
        return (frames, y + rowHeight)
    }
}

struct RollappHorizontalRail<Content: View>: View {
    let width: CGFloat
    let inset: CGFloat
    @ViewBuilder let content: Content

    var body: some View {
        ScrollView(.horizontal) {
            HStack(spacing: RollappStyle.gap) { content }
                .padding(.horizontal, inset)
                .frame(minWidth: width)
        }
        .scrollIndicators(.hidden)
    }
}

struct RollappScopeLayout {
    let width: CGFloat
    let hero: AnyView
    let top: CGFloat
    let bottom: CGFloat
}

private struct RollappScopeLayoutKey: EnvironmentKey {
    static let defaultValue: RollappScopeLayout? = nil
}

extension EnvironmentValues {
    var rollappScopeLayout: RollappScopeLayout? {
        get { self[RollappScopeLayoutKey.self] }
        set { self[RollappScopeLayoutKey.self] = newValue }
    }
}

struct RollappScopeDraftKey: PreferenceKey {
    static let defaultValue = false

    static func reduce(value: inout Bool, nextValue: () -> Bool) {
        value = value || nextValue()
    }
}

struct RollappScopeScroll<Content: View>: View {
    @Environment(\.rollappScopeLayout) private var scope
    @ViewBuilder let content: Content

    var body: some View {
        ScrollView {
            if let scope {
                VStack(spacing: 24) {
                    scope.hero.padding(.top, scope.top)
                    content.environment(\.rollappScopeLayout, nil)
                }
                .frame(maxWidth: .infinity)
                .padding(.bottom, scope.bottom)
            } else {
                content
            }
        }
    }
}

struct RollappScopeActions<Actions: View>: View {
    let layout: RollappScopeLayout
    @ViewBuilder let actions: Actions

    var body: some View {
        RollappHorizontalRail(width: layout.width, inset: RollappStyle.chromeInset(layout.width)) {
            actions.buttonStyle(RollappPageActionStyle())
        }
    }
}

struct RollappPageActionStyle: ButtonStyle {
    @Environment(\.isEnabled) private var isEnabled
    var filled = false
    var stretches = false
    var secondary = false

    func makeBody(configuration: Configuration) -> some View {
        let warning = configuration.role == .destructive
        let ink = warning ? RollappStyle.destructive : filled ? RollappStyle.card : RollappStyle.foreground
        let surface = warning ? RollappStyle.destructiveSurface :
            filled ? RollappStyle.primary : secondary ? RollappStyle.secondary : RollappStyle.card
        let shape = RoundedRectangle(cornerRadius: RollappStyle.control / 2, style: .circular)
        return configuration.label
            .font(RollappStyle.font(18, weight: 500))
            .multilineTextAlignment(.center)
            .lineSpacing(6)
            .padding(.horizontal, 24)
            .padding(.vertical, 4)
            .frame(maxWidth: stretches ? .infinity : nil, minHeight: RollappStyle.control)
            .foregroundStyle(isEnabled ? ink : RollappStyle.muted)
            .background(isEnabled ? surface : RollappStyle.secondary, in: shape)
            .overlay(shape.strokeBorder(warning ? RollappStyle.destructive.opacity(0.24) :
                filled || secondary ? .clear : RollappStyle.border))
            .contentShape(shape)
            .offset(y: configuration.isPressed ? 1 : 0)
    }
}

struct RollappEmptyState: View {
    let symbol: String
    let title: String
    var message: String? = nil
    var compact = false

    var body: some View {
        VStack(spacing: RollappStyle.gap) {
            RollappGlyph(symbol: symbol)
                .frame(width: 32, height: 32)
                .background(RollappStyle.secondary, in: RoundedRectangle(cornerRadius: 10))
                .accessibilityHidden(true)
            Text(title).font(RollappStyle.font(14, weight: 500)).tracking(-0.35)
                .accessibilityAddTraits(.isHeader)
            if let message {
                Text(message).font(RollappStyle.font(14)).foregroundStyle(RollappStyle.muted)
            }
        }
        .multilineTextAlignment(.center)
        .padding(24)
        .frame(maxWidth: .infinity, minHeight: compact ? 160 : 320)
        .overlay(RoundedRectangle(cornerRadius: 16)
            .strokeBorder(RollappStyle.border, style: StrokeStyle(lineWidth: 1, dash: [3, 2])))
    }
}

struct RollappProfileHero<Actions: View>: View {
    let account: RollappAccount
    let width: CGFloat
    let openProfile: (() -> Void)?
    var online = false
    var selectAvatar: Binding<PhotosPickerItem?>? = nil
    @ViewBuilder let actions: Actions

    var body: some View {
        let size: CGFloat = width <= 560 ? 96 : width <= 820 ? 112 : width <= 1180 ? 136 : 160
        let heading: CGFloat = width <= 560 ? 30 : width <= 820 ? 36 :
            min(width <= 1180 ? 52 : 60, max(40, width * 0.06))
        let avatar = AvatarImage(account: account, size: size)
            .overlay(alignment: .bottomTrailing) {
                if online {
                    Circle().fill(Color(red: 0, green: 201.0 / 255, blue: 80.0 / 255))
                        .overlay(Circle().strokeBorder(RollappStyle.background, lineWidth: 3))
                        .frame(width: size * 0.14, height: size * 0.14)
                        .padding(size * 0.08)
                        .accessibilityLabel("В сети")
                }
            }
        VStack(spacing: width <= 640 ? 12 : 16) {
            if let selectAvatar {
                PhotosPicker(selection: selectAvatar, matching: .images) { avatar }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Изменить фото профиля")
            } else if let openProfile {
                Button(action: openProfile) { avatar }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Редактировать профиль \(account.name)")
            } else {
                avatar
            }
            VStack(spacing: 0) {
                Text(account.name)
                    .font(RollappStyle.font(heading, weight: 760))
                    .tracking(-heading * 0.05)
                    .frame(maxWidth: RollappStyle.collectionWidth)
                    .multilineTextAlignment(.center)
                    .padding(.horizontal, RollappStyle.inset(width))
                    .accessibilityAddTraits(.isHeader)
                actions
            }
        }
        .foregroundStyle(RollappStyle.foreground)
    }
}

struct AvatarImage: View {
    let name: String
    let avatarURL: String?
    let size: CGFloat

    init(name: String, avatarURL: String?, size: CGFloat) {
        self.name = name
        self.avatarURL = avatarURL
        self.size = size
    }

    init(account: RollappAccount, size: CGFloat) {
        self.init(name: account.name, avatarURL: account.avatarUrl, size: size)
    }

    var body: some View {
        NativeRemoteImage(url: RollappURL.link(avatarURL)) {
            Text(name.split(separator: " ").prefix(2).compactMap(\.first).map(String.init).joined())
                .font(RollappStyle.font(size >= 96 ? (size >= 160 ? 38 : size >= 136 ? 32 : size >= 112 ? 27 : 24) : size / 4, weight: 700))
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .background(LinearGradient(colors: [RollappStyle.secondary, RollappStyle.background],
                                           startPoint: .topLeading, endPoint: .bottomTrailing))
                .overlay(Circle().strokeBorder(RollappStyle.foreground.opacity(0.13), lineWidth: size >= 96 ? 2 : 1))
        }
        .frame(width: size, height: size)
        .clipShape(Circle())
        .accessibilityHidden(true)
    }
}

struct RollappListTileContent: View {
    let title: String
    let count: String
    let selected: Bool
    var locked = false
    var trailingTitleInset: CGFloat = 0
    var selectedInk: Color? = nil
    var detail: String? = nil

    var body: some View {
        VStack(alignment: .leading, spacing: detail == nil ? 4 : 0) {
            titleContent.padding(.trailing, trailingTitleInset)
            Spacer(minLength: detail == nil ? 0 : 4)
            Group {
                if let detail {
                    Text(detail).font(RollappStyle.font(13).leading(.tight)).lineLimit(2)
                        .multilineTextAlignment(.leading)
                        .fixedSize(horizontal: false, vertical: true)
                } else {
                    HStack(spacing: 4) {
                        if locked { RollappGlyph(symbol: "lock", size: 12) }
                        Text(count)
                            .font(RollappStyle.font(24, weight: 600))
                            .monospacedDigit()
                    }
                }
            }
            .foregroundStyle(detail != nil || !selected ? RollappStyle.muted :
                (selectedInk?.opacity(0.75) ?? RollappStyle.foreground))
        }
        .padding(12)
        .frame(width: 130, height: 100, alignment: .leading)
        .foregroundStyle(selected ? selectedInk ?? RollappStyle.foreground : RollappStyle.foreground)
    }

    @ViewBuilder private var titleContent: some View {
        let lines = title.split(separator: "\n", maxSplits: 1)
        let font = RollappStyle.font(16, weight: 500)
        if detail != nil, lines.count == 2 {
            VStack(alignment: .leading, spacing: 0) {
                Text(lines[0]).lineLimit(1).frame(height: 19, alignment: .topLeading)
                Text(lines[1]).lineLimit(1).frame(height: 19, alignment: .topLeading)
            }
            .font(font)
            .fixedSize(horizontal: false, vertical: true)
        } else {
            Text(title).font(font).lineLimit(2).multilineTextAlignment(.leading)
        }
    }

    static var shape: RoundedRectangle { RoundedRectangle(cornerRadius: 18) }
}

struct RollappListTileBackground: View {
    let selected: Bool
    let mood: Int?

    // sRGB samples of the two CSS reflections in src/index.css, by profile mood.
    private var palette: [Color] {
        let values: [UInt32]
        switch mood.flatMap(NativeProfileMood.init(rawValue:)) ?? .neutral {
        case .veryLow: values = [0x140a0e, 0xffa9db, 0xe52c8f, 0x720040, 0x9c105e, 0xec90b6, 0xf372ab]
        case .low: values = [0x090d16, 0xa7d1ff, 0x4676ff, 0x152c8c, 0x294bba, 0x8eaffe, 0x739eff]
        case .neutral: values = [0x0d0d0d, 0xd4d4d4, 0x868686, 0x3a3a3a, 0x585858, 0xb1b1b1, 0xa4a4a4]
        case .good: values = [0x05100c, 0x4cf4c8, 0x00ae74, 0x00512f, 0x00744b, 0x50caa7, 0x00c597]
        case .great: values = [0x120c04, 0xffc851, 0xcc6b00, 0x642700, 0x8a4300, 0xd9a850, 0xdc9500]
        }
        return values.map { rgb in
            Color(red: Double(rgb >> 16) / 255, green: Double((rgb >> 8) & 255) / 255, blue: Double(rgb & 255) / 255)
        }
    }

    var body: some View {
        let shape = RollappListTileContent.shape
        if selected {
            let colors = palette
            let origin = UnitPoint(x: 0.45, y: 1.1)
            shape.fill(colors[0])
                .overlay(EllipticalGradient(colors: [colors[4].opacity(0.7), colors[4].opacity(0)],
                                            center: .bottomTrailing, endRadiusFraction: 1.018))
                .overlay(EllipticalGradient(stops: [
                    .init(color: colors[1], location: 0),
                    .init(color: colors[2], location: 0.41),
                    .init(color: colors[3].opacity(0.7), location: 0.72),
                    .init(color: colors[3].opacity(0), location: 1)
                ], center: origin, endRadiusFraction: 0.6).scaleEffect(x: 1.5, y: 1, anchor: origin))
                .overlay(shape.strokeBorder(colors[6].opacity(0.52), lineWidth: 3).blur(radius: 4).offset(y: -2))
                .clipShape(shape)
                .overlay(shape.strokeBorder(colors[5].opacity(0.38)))
        } else {
            shape.fill(RollappStyle.secondary)
        }
    }
}

struct RollappListTileSettingsGlyph: View {
    var body: some View {
        RollappGlyph(symbol: "ellipsis")
            .frame(width: RollappStyle.control, height: RollappStyle.control)
            .contentShape(Rectangle())
    }
}

struct ListTile: View {
    let tile: WishBoardSelection.Tile
    let selected: Bool
    let mood: Int?
    var showsPrivacy = true
    var settingsEnabled = true
    var settingsFocus: AccessibilityFocusState<String?>.Binding? = nil
    var move: RollappListTileMove? = nil
    let select: () -> Void
    let settings: ((WishListInfo) -> Void)?

    var body: some View {
        Button(action: select) {
            RollappListTileContent(title: tile.title, count: tile.wishes.count.formatted(), selected: selected,
                locked: showsPrivacy && tile.list?.privacy == "private",
                trailingTitleInset: tile.list == nil || settings == nil ? 0 : 14)
            .background { RollappListTileBackground(selected: selected, mood: mood) }
        }
        .buttonStyle(.plain)
        .accessibilityLabel(tile.title)
        .accessibilityValue(tile.wishes.count.formatted())
        .accessibilityAddTraits(selected ? .isSelected : [])
        .accessibilityIdentifier("wishlist-list-tile-" + tile.id)
        .modifier(RollappListTileReordering(move: move, id: tile.id))
        .overlay(alignment: .topTrailing) {
            if let list = tile.list, let settings {
                let button = Button { settings(list) } label: {
                    RollappListTileSettingsGlyph()
                }
                .buttonStyle(.plain)
                .disabled(!settingsEnabled)
                .accessibilityLabel("Настройки списка «\(list.title)»")
                if let settingsFocus { button.accessibilityFocused(settingsFocus, equals: list.id) }
                else { button }
            }
        }
    }
}

struct RollappListTileMove {
    let drag: NativeCollectionDrag
    let left: (() -> Void)?
    let right: (() -> Void)?
    let drop: (String, NativeCollectionDrag.Placement) -> Void
}

struct RollappListTileReordering: ViewModifier {
    let move: RollappListTileMove?
    let id: String

    func body(content: Content) -> some View {
        if let move {
            content
                .modifier(NativeCollectionDragSource(drag: move.drag, item: .init(id: id, kind: .list), enabled: true))
                .modifier(NativeCollectionDropTarget(drag: move.drag, item: .init(id: id, kind: .list),
                                                    enabled: true, apply: move.drop))
                .onKeyPress(keys: [.leftArrow, .rightArrow], phases: .down) { press in
                    guard press.modifiers == .option else { return .ignored }
                    let shift = press.key == .leftArrow ? move.left : move.right
                    shift?()
                    return .handled
                }
                .accessibilityActions {
                    if let left = move.left { Button("Сдвинуть влево", action: left) }
                    if let right = move.right { Button("Сдвинуть вправо", action: right) }
                }
        } else {
            content
        }
    }
}

struct RollappWishlistListRail: View {
    @Environment(\.scenePhase) private var scenePhase
    @AppStorage private var storedOrder: Data
    @StateObject private var drag = NativeCollectionDrag()
    let selection: WishBoardSelection
    let width: CGFloat
    let mood: Int?
    let ownerID: String?
    let settingsEnabled: Bool
    let settingsFocus: AccessibilityFocusState<String?>.Binding?
    let select: (String) -> Void
    let settings: ((WishListInfo) -> Void)?

    init(selection: WishBoardSelection, width: CGFloat, mood: Int?, ownerID: String?, space: WishSpace,
         settingsEnabled: Bool = true, settingsFocus: AccessibilityFocusState<String?>.Binding? = nil,
         select: @escaping (String) -> Void, settings: ((WishListInfo) -> Void)? = nil) {
        self.selection = selection
        self.width = width
        self.mood = mood
        self.ownerID = ownerID
        self.settingsEnabled = settingsEnabled
        self.settingsFocus = settingsFocus
        self.select = select
        self.settings = settings
        let key = ownerID.map { "rollapp.native.wishlist.lists.\($0).\(space.rawValue)" } ?? "rollapp.native.wishlist.readonly"
        _storedOrder = AppStorage(wrappedValue: Data(), key)
    }

    var body: some View {
        let tiles = orderedTiles
        let movable = tiles.filter { $0.list != nil }.map(\.id)
        ScrollViewReader { scroll in
            RollappHorizontalRail(width: width, inset: RollappStyle.chromeInset(width)) {
                ForEach(tiles) { tile in
                    ListTile(tile: tile, selected: selection.tile?.id == tile.id, mood: mood,
                             showsPrivacy: ownerID != nil, settingsEnabled: settingsEnabled, settingsFocus: settingsFocus,
                             move: arrangement(for: tile, in: movable), select: { select(tile.id) }, settings: settings)
                        .id(tile.id)
                }
            }
            .onChange(of: selection.tile?.id, initial: true) { _, id in
                drag.cancel()
                if let id { scroll.scrollTo(id, anchor: .center) }
            }
        }
        .onChange(of: movable) { drag.cancel() }
        .onChange(of: settingsEnabled) { if !settingsEnabled { drag.cancel() } }
        .onChange(of: ownerID) { drag.cancel() }
        .onChange(of: scenePhase) { if scenePhase != .active { drag.cancel() } }
        .onDisappear { drag.cancel() }
    }

    private var orderedTiles: [WishBoardSelection.Tile] {
        guard ownerID != nil, let preference = try? JSONDecoder().decode([String].self, from: storedOrder) else {
            return selection.tiles
        }
        var remaining = Dictionary(selection.tiles.filter { $0.list != nil }.map { ($0.id, $0) },
                                   uniquingKeysWith: { first, _ in first })
        let ordered = preference.compactMap { remaining.removeValue(forKey: $0) }
        return selection.tiles.filter { $0.list == nil } + ordered + selection.tiles.filter { remaining[$0.id] != nil }
    }

    private func arrangement(for tile: WishBoardSelection.Tile, in order: [String]) -> RollappListTileMove? {
        guard ownerID != nil, settingsEnabled, order.count > 1, let index = order.firstIndex(of: tile.id) else { return nil }
        return .init(drag: drag, left: index > 0 ? { shift(tile.id, by: -1) } : nil,
                     right: index + 1 < order.count ? { shift(tile.id, by: 1) } : nil) { source, placement in
            saveOrder(source, relativeTo: tile.id, placement: placement)
        }
    }

    private func shift(_ id: String, by delta: Int) {
        let order = orderedTiles.filter { $0.list != nil }.map(\.id)
        guard let index = order.firstIndex(of: id), order.indices.contains(index + delta) else { return }
        saveOrder(id, relativeTo: order[index + delta], placement: delta < 0 ? .before : .after)
    }

    private func saveOrder(_ source: String, relativeTo target: String, placement: NativeCollectionDrag.Placement) {
        let order = orderedTiles.filter { $0.list != nil }.map(\.id)
        guard ownerID != nil, settingsEnabled,
              let next = NativeCollectionDrag.reordered(order, source: source, target: target, placement: placement),
              let data = try? JSONEncoder().encode(next) else { return }
        drag.cancel()
        storedOrder = data
    }
}

struct WishCover: View {
    let url: URL?
    let symbol: String
    var ratio: CGFloat = 236.0 / 286
    var corner: CGFloat = 15
    var localImage: UIImage? = nil
    var artwork: AnyView? = nil
    var centeredCrop = false

    var body: some View {
        Rectangle()
            .fill(artwork == nil ? RollappStyle.card : RollappStyle.secondary)
            .aspectRatio(ratio, contentMode: .fit)
            .overlay {
                GeometryReader { geometry in
                    Group {
                        if let artwork {
                            artwork
                        } else if let localImage {
                            Image(uiImage: localImage).resizable().scaledToFill()
                        } else {
                            NativeRemoteImage(url: url) {
                                Image(systemName: symbol)
                                    .font(.system(size: 36, weight: .regular))
                                    .foregroundStyle(RollappStyle.primary)
                                    .frame(width: geometry.size.width, height: geometry.size.height)
                            }
                        }
                    }
                    .frame(width: geometry.size.width, height: geometry.size.height,
                           alignment: artwork == nil && !centeredCrop ? .top : .center)
                }
            }
            .clipShape(RoundedRectangle(cornerRadius: corner))
        .accessibilityHidden(true)
    }
}

struct RollappWishGridDragSource {
    fileprivate let drag: NativeCollectionDrag
    fileprivate let item: NativeCollectionDrag.Item
    fileprivate let interactionRevision: UUID?
}

private extension View {
    @ViewBuilder func rollappWishDragSource(_ source: RollappWishGridDragSource?) -> some View {
        if let source {
            overlay(alignment: .topLeading) {
                RollappGlyph(symbol: "line.3.horizontal")
                    .foregroundStyle(RollappStyle.foreground)
                    .frame(width: 32, height: 32)
                    .background(RollappStyle.secondary, in: Circle())
                    .padding(8)
                    .allowsHitTesting(false)
            }
            .modifier(NativeCollectionDragSource(drag: source.drag, item: source.item, enabled: true))
            .id(source.interactionRevision?.uuidString ?? source.item.id)
        } else {
            self
        }
    }
}

extension RollappWish {
    func contactSnippetChannel(in space: WishSpace?) -> URL? {
        guard (category ?? space) == .media else { return nil }
        return NativeWishMediaLink.telegramChannel(url)
    }
}

extension WishBoardSelection.Entry {
    func isContactSnippet(in space: WishSpace?) -> Bool {
        guard case let .wish(wish) = self else { return false }
        return wish.contactSnippetChannel(in: space) != nil
    }
}

struct RollappSnippetGrid<Item: Identifiable, Card: View>: View {
    let items: [Item]
    let width: CGFloat
    let fullRow: (Item) -> Bool
    @ViewBuilder let card: (Item) -> Card

    private struct Row: Identifiable {
        let id: Item.ID
        let items: [Item]
        let fullWidth: Bool
    }

    var body: some View {
        let columns = RollappStyle.wishColumns(width)
        let gap: CGFloat = width <= 640 ? 32 : 48
        if width < 768 && items.contains(where: fullRow) {
            LazyVStack(alignment: .leading, spacing: gap) {
                ForEach(rows(trackCount: columns.count)) { row in
                    if row.fullWidth {
                        ForEach(row.items, content: card)
                    } else {
                        LazyVGrid(columns: columns, alignment: .center, spacing: gap) {
                            ForEach(row.items, content: card)
                        }
                    }
                }
            }
        } else {
            LazyVGrid(columns: columns, alignment: .center, spacing: gap) {
                ForEach(items, content: card)
            }
        }
    }

    private func rows(trackCount: Int) -> [Row] {
        var rows: [Row] = []
        var pending: [Item] = []
        func flush() {
            guard let first = pending.first else { return }
            rows.append(.init(id: first.id, items: pending, fullWidth: false))
            pending.removeAll(keepingCapacity: true)
        }
        for item in items {
            if fullRow(item) {
                flush()
                rows.append(.init(id: item.id, items: [item], fullWidth: true))
            } else {
                pending.append(item)
                if pending.count == trackCount { flush() }
            }
        }
        flush()
        return rows
    }
}

struct RollappWishGrid<Card: View>: View {
    @Environment(\.scenePhase) private var scenePhase
    @Namespace private var gridSpace
    @StateObject private var drag = NativeCollectionDrag(refreshesInteractions: true)
    @State private var activeScope: NativeWishOrderScope?
    @State private var error: String?
    @State private var frames: [String: CGRect] = [:]
    @State private var gridSize = CGSize.zero
    let entries: [WishBoardSelection.Entry]
    let width: CGFloat
    let space: WishSpace
    let scope: NativeWishOrderScope?
    var enabled = true
    var groupsOnHold = false
    let drop: (NativeWishOrderScope, String, String, NativeCollectionDrag.Placement) async throws -> Void
    @ViewBuilder let card: (WishBoardSelection.Entry, RollappWishGridDragSource?) -> Card

    var body: some View {
        let eligible = Set(scope?.items.map(\.id) ?? [])
        RollappSnippetGrid(items: entries, width: width, fullRow: { $0.isContactSnippet(in: space) }) { entry in
            let model = enabled && eligible.contains(entry.id) ? entry.orderItem : nil
            let source = model.map {
                RollappWishGridDragSource(drag: drag, item: .init(id: $0.id, kind: $0.isGroup ? .group : .record),
                                          interactionRevision: drag.interactionRevisions[$0.id])
            }
            card(entry, source)
                .background {
                    if scope != nil {
                        GeometryReader { geometry in
                            Color.clear.preference(key: RollappWishGridFrames.self,
                                                   value: [entry.id: geometry.frame(in: .named(gridSpace))])
                        }
                    }
                }
                .overlay { dropIndicator(for: entry.id).allowsHitTesting(false) }
        }
        .coordinateSpace(name: gridSpace)
        .contentShape(Rectangle())
        .onPreferenceChange(RollappWishGridFrames.self) { frames = $0 }
        .onGeometryChange(for: CGSize.self, of: \.size) { gridSize = $0 }
        .onDrop(of: [NativeCollectionDrag.type], delegate: RollappWishGridDropDelegate(
            drag: drag, scope: enabled ? scope : nil, groupsOnHold: groupsOnHold, bounds: .init(origin: .zero, size: gridSize),
            frames: frames, apply: submit))
        .onChange(of: enabled) { if !enabled { drag.cancel() } }
        .onChange(of: scope, initial: true) { _, next in
            activeScope = next
            drag.cancel()
        }
        .onChange(of: width) { drag.cancel() }
        .onChange(of: scenePhase) { if scenePhase != .active { drag.cancel() } }
        .onDisappear { activeScope = nil; drag.cancel() }
        .rollappError($error)
    }

    @ViewBuilder private func dropIndicator(for id: String) -> some View {
        if drag.target?.item.id == id, drag.target?.placement == .group, drag.confirmed {
            RoundedRectangle(cornerRadius: 18).strokeBorder(RollappStyle.primary, lineWidth: 2)
        } else if let preview = drag.reorderPreview, preview.item.id == id {
            Rectangle().fill(RollappStyle.primary)
                .frame(width: 2)
                .frame(maxWidth: .infinity, maxHeight: .infinity,
                       alignment: preview.placement == .before ? .leading : .trailing)
        }
    }

    private func submit(_ scope: NativeWishOrderScope, source: String, target: String,
                        placement: NativeCollectionDrag.Placement) {
        guard activeScope == scope else { return }
        Task {
            guard activeScope == scope else { return }
            do { try await drop(scope, source, target, placement) }
            catch is CancellationError { return }
            catch {
                if activeScope?.selectedID == scope.selectedID && activeScope?.groupID == scope.groupID
                    && activeScope?.space == scope.space { self.error = error.localizedDescription }
            }
        }
    }
}

private struct RollappWishGridFrames: PreferenceKey {
    static let defaultValue: [String: CGRect] = [:]

    static func reduce(value: inout [String: CGRect], nextValue: () -> [String: CGRect]) {
        value.merge(nextValue()) { _, frame in frame }
    }
}

private struct RollappWishGridDropDelegate: DropDelegate {
    let drag: NativeCollectionDrag
    let scope: NativeWishOrderScope?
    let groupsOnHold: Bool
    let bounds: CGRect
    let frames: [String: CGRect]
    let apply: @MainActor (NativeWishOrderScope, String, String, NativeCollectionDrag.Placement) -> Void

    func validateDrop(info: DropInfo) -> Bool {
        guard let scope, let source = drag.sourceItem,
              scope.items.contains(where: { $0.id == source.id }) else { return false }
        return info.hasItemsConforming(to: [NativeCollectionDrag.type])
    }

    func dropEntered(info: DropInfo) { update(info) }
    func dropExited(info: DropInfo) { drag.leaveGrid() }

    func dropUpdated(info: DropInfo) -> DropProposal? {
        guard validateDrop(info: info), bounds.contains(info.location) else {
            drag.leaveGrid()
            return DropProposal(operation: .cancel)
        }
        update(info)
        return DropProposal(operation: drag.target != nil || drag.reorderPreview != nil ? .move : .cancel)
    }

    func performDrop(info: DropInfo) -> Bool {
        let providers = info.itemProviders(for: [NativeCollectionDrag.type])
        guard validateDrop(info: info), let scope, let source = drag.sourceItem, bounds.contains(info.location),
              providers.count == 1, let provider = providers.first else { drag.cancel(); return false }
        guard let hit = frames.first(where: { $0.value.contains(info.location) }) else {
            return drag.dropInGap(provider) { sourceID, target in
                apply(scope, sourceID, target.item.id, target.placement)
            }
        }
        guard let target = item(for: hit.key, in: scope), drag.accepts(target) else { drag.cancel(); return false }
        update(info)
        let order = scope.items.map(\.id)
        let fallback: NativeCollectionDrag.Placement? = order.firstIndex(of: source.id).flatMap { from in
            order.firstIndex(of: target.id).map { from < $0 ? .after : .before }
        }
        return drag.drop(provider, on: target, unconfirmedPlacement: fallback) { sourceID, placement in
            apply(scope, sourceID, target.id, placement)
        }
    }

    private func update(_ info: DropInfo) {
        guard validateDrop(info: info), let scope, let source = drag.sourceItem,
              bounds.contains(info.location) else { drag.leaveGrid(); return }
        guard let hit = frames.first(where: { $0.value.contains(info.location) }) else { drag.hoverGap(); return }
        guard let target = item(for: hit.key, in: scope), drag.accepts(target),
              hit.value.width > 0, hit.value.height > 0 else { drag.hoverGap(); return }
        let x = (info.location.x - hit.value.minX) / hit.value.width
        let y = (info.location.y - hit.value.minY) / hit.value.height
        let center = (0.2...0.8).contains(x) && (0.2...0.8).contains(y)
        if groupsOnHold, source.kind == .record, center {
            drag.hover(target, placement: .group)
        } else {
            let after = y > 0.8 || (y >= 0.2 && x >= 0.5)
            drag.hover(target, placement: after ? .after : .before,
                       previewReorder: scope.canMove(source.id, beside: target.id, after: after))
        }
    }

    private func item(for id: String, in scope: NativeWishOrderScope) -> NativeCollectionDrag.Item? {
        scope.items.first { $0.id == id }.map { .init(id: id, kind: $0.isGroup ? .group : .record) }
    }
}

struct NativeWishCardGroupActions {
    let listID: String
    let space: WishSpace
    let group: WishGroupInfo?
    let destinations: [WishGroupInfo]
    let busy: Bool
    let change: (NativeWishGroupMutation) async throws -> Void
}

struct NativeWishCardOwner {
    let account: RollappAccount
    var lists: [WishListInfo] = []
    var shareToken: String? = nil
    var onChanged: (RollappWish) -> Void = { _ in }
    var onDeleted: (String) -> Void = { _ in }
    var onRepeated: (RollappWish) -> Void = { _ in }
}

struct WishCard: View {
    @EnvironmentObject private var store: RollappStore
    @Environment(\.nativeGuestWishCardSave) private var guestSave
    let wish: RollappWish
    let width: CGFloat
    let open: () -> Void
    let edit: (() -> Void)?
    var space: WishSpace? = nil
    var owner: NativeWishCardOwner? = nil
    var guest: NativeGuestWishCardAccess? = nil
    var participantAccountID: String? = nil
    var planPurchase: (() -> Void)? = nil
    var grouping: NativeWishCardGroupActions? = nil
    var dragSource: RollappWishGridDragSource? = nil
    @State private var error: String?
    @State private var copiedChannel = false
    @State private var working = false
    @State private var confirmingDelete = false
    @State private var newListSpace: WishSpace?
    @State private var sale: NativeSaleRoute?
    @State private var notice: String?

    private var accountID: String? {
        guard case let .signedIn(account) = store.session else { return nil }
        return account.id
    }
    private var currentOwner: NativeWishCardOwner? {
        guard wish.sharedBy == nil, let owner, accountID == owner.account.id else { return nil }
        return owner
    }
    private var canLeave: Bool { wish.sharedBy != nil && participantAccountID != nil && accountID == participantAccountID }
    private var currentGuest: NativeGuestWishCardAccess? {
        guard currentOwner == nil, wish.sharedBy == nil, let guest, guest.route.canInteract,
              guest.route.viewerID == accountID, guest.route.profile.id != accountID else { return nil }
        return guest
    }
    private var busy: Bool { working || store.isSaving || store.isRefreshing || grouping?.busy == true }

    var body: some View {
        let category = wish.category ?? space ?? .products
        let canEdit = currentOwner != nil && edit != nil
        let accessibleName = (canEdit ? "Редактировать желание «" : "Открыть желание «") + wish.title + "»"
        let openWish = canEdit ? edit ?? open : open
        let status = wish.fulfillmentStatus(in: category)
        let address = category == .places ? placeAddress : nil
        let metadata = [wish.priceText, wish.snippetDate].compactMap { $0 }.joined(separator: " · ").nonempty
        let description = [metadata, address, status?.title, people].compactMap { $0 }.joined(separator: ", ")
        Group {
            if let channel = wish.contactSnippetChannel(in: space) {
                RollappContactSnippet(title: wish.title,
                    description: wish.description?.nonempty ?? "Описание канала пока не добавлено",
                    width: width, accent: .clear, status: status?.title, badgeSymbol: status?.symbol,
                    reservesDragRow: dragSource != nil, dimmed: wish.isCompleted,
                    accessibleName: accessibleName, accessibleDetails: description,
                    dragSource: dragSource, open: openWish) { size in
                    NativeRemoteImage(url: wish.snippetCover) {
                        RollappGlyph(symbol: "paperplane", size: 24).foregroundStyle(RollappStyle.muted)
                    }
                    .frame(width: size, height: size)
                    .background(RollappStyle.secondary, in: Circle())
                    .clipShape(Circle())
                    .overlay(Circle().strokeBorder(RollappStyle.border))
                } details: {
                    if let people { RollappSnippetPeople(title: people) }
                } footer: {
                    Button(copiedChannel ? "Ссылка скопирована" : "Скопировать ссылку") {
                        UIPasteboard.general.url = channel
                        copiedChannel = true
                        UIAccessibility.post(notification: .announcement, argument: "Ссылка скопирована")
                    }
                    .buttonStyle(RollappPageActionStyle(stretches: true))
                    .accessibilityLabel("Скопировать ссылку на Telegram-канал")
                    .accessibilityValue(copiedChannel ? "Ссылка скопирована" : "")
                    .task(id: copiedChannel) {
                        guard copiedChannel else { return }
                        try? await Task.sleep(for: .seconds(2))
                        if !Task.isCancelled { copiedChannel = false }
                    }
                }
                .overlay(alignment: .topTrailing) { options(darkSurface: true).padding(width <= 820 ? 4 : 8) }
            } else {
                RollappSnippet(title: wish.title, price: metadata, cover: wish.snippetCover, space: category,
                    width: width, dimmed: wish.isCompleted, video: NativeWishMediaLink.isVideo(wish.url),
                    accessibleName: accessibleName, accessibleDetails: description,
                    coverBadge: status?.title, badgeSymbol: status?.symbol, address: address,
                    details: people.map { AnyView(RollappSnippetPeople(title: $0)) },
                    dragSource: dragSource, open: openWish) { options() }
            }
        }
        .fullScreenCover(item: $newListSpace) { space in
            if let owner = currentOwner {
                WishListForm(list: nil, space: space, expectedAccountID: owner.account.id) { created in
                    attach(created, owner: owner)
                }
            }
        }
        .sheet(item: $sale) { route in
            if let owner = currentOwner {
                NativeSaleSheet(route: route) { _ in reloadAfterSale(owner) }
            }
        }
        .alert("Удалить желание?", isPresented: $confirmingDelete, presenting: currentOwner) { owner in
            Button("Отмена", role: .cancel) {}
            Button("Удалить желание", role: .destructive) {
                perform(as: owner.account.id) {
                    try await store.deleteWish(wish.id, expectedAccountID: owner.account.id)
                    if accountID == owner.account.id { owner.onDeleted(wish.id) }
                }
            }
        } message: { _ in Text(wish.title) }
        .rollappError($error)
        .overlay(alignment: .bottom) {
            if let notice {
                Text(notice).font(RollappStyle.font(13, weight: 500))
                    .multilineTextAlignment(.center)
                    .padding(.horizontal, 12).padding(.vertical, 8)
                    .background(RollappStyle.secondary, in: Capsule())
                    .allowsHitTesting(false)
            }
        }
        .task(id: notice) {
            guard notice != nil else { return }
            try? await Task.sleep(for: .seconds(2))
            if !Task.isCancelled { notice = nil }
        }
        .onChange(of: accountID) { _, _ in
            newListSpace = nil
            sale = nil
            confirmingDelete = false
            notice = nil
            error = nil
        }
    }

    private var placeAddress: String? {
        guard let description = wish.description?.nonempty else { return nil }
        let end = description.range(of: #"\s+[•·]\s+"#, options: .regularExpression)?.lowerBound ?? description.endIndex
        return String(description[..<end]).nonempty
    }

    private var people: String? {
        wish.sharedBy?.name.nonempty ?? (wish.participants?.isEmpty == false ? "Совместное" : nil)
    }

    @ViewBuilder private func options(darkSurface: Bool = false) -> some View {
        if currentOwner != nil || canLeave || currentGuest != nil {
            Menu {
                Button("Открыть", systemImage: "arrow.up.right", action: open)
                if let owner = currentOwner {
                    ownerOptions(owner)
                } else if let guest = currentGuest {
                    guestOptions(guest)
                } else if let id = participantAccountID, canLeave {
                    Button("Убрать с доски", systemImage: "rectangle.portrait.and.arrow.right", role: .destructive) {
                        perform(as: id) { try await store.leaveWish(wish.id, accountID: id) }
                    }
                    .disabled(busy)
                }
            } label: {
                Image(systemName: "ellipsis")
                    .font(.system(size: 15, weight: .semibold))
                    .frame(width: 36, height: 36)
                    .background(darkSurface ? RollappStyle.card : RollappStyle.secondary, in: Circle())
                    .frame(width: 44, height: 44)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .menuOrder(.fixed)
            .accessibilityLabel("Действия с желанием «\(wish.title)»")
        }
    }

    @ViewBuilder private func guestOptions(_ guest: NativeGuestWishCardAccess) -> some View {
        let route = guest.route
        if let guestSave, route.wish.status == "active" {
            Button(route.wish.likedByMe == true ? "Уже в вашем списке" : "Сохранить к себе",
                   systemImage: route.wish.likedByMe == true ? "checkmark" : "archivebox") {
                guestSave.save(guest)
            }
            .disabled(guestSave.busy || route.wish.likedByMe == true)
        }
        if let address = route.shareAddress {
            Button("Поделиться", systemImage: "square.and.arrow.up") { copyGuestAddress(address) }
        }
        if let resource = route.resource {
            Button(resource.title, systemImage: "link") { copyGuestAddress(resource.address) }
        }
        if let address = RollappURL.link(route.wish.fundraisingUrl, allowHTTP: true) {
            Button("Скопировать ссылку на сбор", systemImage: "link") { copyGuestAddress(address) }
        }
    }

    private func copyGuestAddress(_ address: URL) {
        guard currentGuest != nil else { return }
        UIPasteboard.general.url = address
        show("Ссылка скопирована")
    }

    @ViewBuilder private func ownerOptions(_ owner: NativeWishCardOwner) -> some View {
        let membership = membership(for: owner)
        let current = membership.wish
        let category = current.resolvedSpace(in: membership.lists)
        if current.isFulfilled, category.supportsWishSaleLinks, owner.account.canManageSales(in: category) {
            let label = current.sale?.active == true ? "Изменить объявление" :
                current.sale == nil ? "Выставить на продажу" : "Продолжить продажу"
            Button(label, systemImage: "tag") {
                sale = .init(space: category, wishID: wish.id, expectedAccountID: owner.account.id)
            }
            .disabled(busy)
        }
        if current.status == "active", let planPurchase {
            Button("Запланировать покупку", systemImage: "calendar.badge.plus", action: planPurchase).disabled(busy)
        }
        if current.isSold {
            Button("Продано", systemImage: "checkmark") {}.disabled(true)
        } else {
            Button(current.isFulfilled ? "Не исполнено" : "Исполнено",
                   systemImage: current.isFulfilled ? "arrow.uturn.backward" : "checkmark") {
                perform(as: owner.account.id) {
                    var updated = self.membership(for: owner).wish
                    updated.status = try await store.fulfill(updated, expectedAccountID: owner.account.id)
                    didChange(updated, owner: owner, message: updated.isFulfilled ? "Отмечено исполненным" : "Желание снова активно")
                }
            }
            .disabled(busy)
        }
        if current.isCompleted {
            Button("Загадать ещё раз", systemImage: "plus") {
                perform(as: owner.account.id) {
                    let latest = self.membership(for: owner)
                    guard latest.wish.isCompleted else { return }
                    let draft = latest.wish.repeatDraft(in: latest.wish.resolvedSpace(in: latest.lists))
                    let added = try await store.saveWish(draft, id: nil, expectedAccountID: owner.account.id)
                    guard accountID == owner.account.id else { return }
                    owner.onRepeated(added)
                    show("Желание снова добавлено в активные")
                }
            }
            .disabled(busy)
        }
        if let edit { Button("Редактировать", systemImage: "pencil", action: edit).disabled(busy) }
        if !current.isCompleted { privacyOption(owner, membership: membership) }
        listOptions(owner, membership: membership, space: category)
        if let grouping {
            Divider()
            groupMenu(grouping).disabled(busy)
        }
        if !current.isCompleted {
            Button("Поделиться", systemImage: "square.and.arrow.up") {
                guard !busy, accountID == owner.account.id,
                      let address = self.membership(for: owner).shareAddress(profile: owner.account, token: owner.shareToken) else { return }
                UIPasteboard.general.url = address
                show("Ссылка скопирована")
            }
            .disabled(busy || membership.shareAddress(profile: owner.account, token: owner.shareToken) == nil)
        }
        Divider()
        Button("Удалить", systemImage: "trash", role: .destructive) { confirmingDelete = true }
            .disabled(busy)
    }

    @ViewBuilder private func privacyOption(_ owner: NativeWishCardOwner, membership: NativeWishDetailMembership) -> some View {
        if membership.hasPrivateList {
            Button("Секретное в списке", systemImage: "lock") {}.disabled(true)
        } else {
            let secret = membership.wish.privacy == "private"
            Button(secret ? "Сделать видимым" : "Сделать секретным", systemImage: secret ? "eye" : "eye.slash") {
                perform(as: owner.account.id) {
                    let latest = self.membership(for: owner)
                    guard !latest.hasPrivateList, !latest.wish.isCompleted else { return }
                    let next = latest.wish.privacy == "private" ? "inherit" : "private"
                    let updated = try await store.updateWishDetails(wish.id, changes: .init(privacy: next), accountID: owner.account.id)
                    didChange(updated, owner: owner, message: next == "private" ? "Желание стало секретным" : "Желание снова видно друзьям")
                }
            }
            .disabled(busy)
        }
    }

    private func listOptions(_ owner: NativeWishCardOwner, membership: NativeWishDetailMembership, space: WishSpace) -> some View {
        Menu {
            if owner.shareToken == nil {
                Button("Новый список", systemImage: "list.bullet.badge.plus") { newListSpace = space }.disabled(busy)
            }
            let allowed = owner.shareToken.map { _ in Set(owner.lists.map(\.id)) }
            let lists = membership.lists.filter { list in
                !list.isGeneral && list.category == space && (allowed?.contains(list.id) ?? true)
            }
            if lists.isEmpty { Text("В этом пространстве пока нет списков") }
            ForEach(lists) { list in
                let selected = membership.wish.listIds?.contains(list.id) == true
                Button(list.title, systemImage: selected ? "checkmark" : list.privacy == "private" ? "lock" : "list.bullet") {
                    perform(as: owner.account.id) {
                        let latest = self.membership(for: owner)
                        guard latest.lists.contains(where: { $0.id == list.id && !$0.isGeneral && $0.category == space }),
                              let changes = latest.setting(list, included: !selected) else { return }
                        let updated = try await store.updateWishDetails(wish.id, changes: changes, accountID: owner.account.id)
                        didChange(updated, owner: owner, message: selected ? "Желание убрано из списка" : "Желание добавлено в список")
                    }
                }
                .menuActionDismissBehavior(.disabled)
                .accessibilityAddTraits(selected ? .isSelected : [])
                .disabled(busy)
            }
        } label: {
            Label("Добавить в список", systemImage: "list.bullet")
        }
    }

    private func membership(for owner: NativeWishCardOwner) -> NativeWishDetailMembership {
        let lists = NativeWishDetailMembership.merge(store.board?.lists ?? [], with: owner.lists)
        return .init(wish: store.board?.wishes.first(where: { $0.id == wish.id }) ?? wish, lists: lists)
    }

    private func attach(_ list: WishListInfo, owner: NativeWishCardOwner) {
        perform(as: owner.account.id) {
            do {
                let updated = try await store.attachWish(wish.id, to: list.id, accountID: owner.account.id)
                didChange(updated, owner: owner, message: "Желание добавлено в список «\(list.title)»")
            } catch is CancellationError {
                throw CancellationError()
            } catch {
                throw RollappAPIError.response(0, "Список «\(list.title)» создан. Попробуйте добавить желание через меню списка. \(error.localizedDescription)")
            }
        }
    }

    private func reloadAfterSale(_ owner: NativeWishCardOwner) {
        Task {
            guard accountID == owner.account.id else { return }
            await store.refresh()
            guard accountID == owner.account.id,
                  let updated = store.board?.wishes.first(where: { $0.id == wish.id }) else { return }
            owner.onChanged(updated)
        }
    }

    private func didChange(_ wish: RollappWish, owner: NativeWishCardOwner, message: String) {
        guard accountID == owner.account.id else { return }
        owner.onChanged(wish)
        show(message)
    }

    private func show(_ message: String) {
        notice = message
        UIAccessibility.post(notification: .announcement, argument: message)
    }

    private func perform(as id: String, _ operation: @escaping () async throws -> Void) {
        guard accountID == id, !busy else { return }
        working = true
        Task {
            defer { working = false }
            do { try await operation() }
            catch is CancellationError { return }
            catch { if accountID == id { self.error = error.localizedDescription } }
        }
    }

    @ViewBuilder private func groupMenu(_ actions: NativeWishCardGroupActions) -> some View {
        if let group = actions.group {
            Button("Убрать из группы", systemImage: "minus.square") {
                submit(.remove(group, wishID: wish.id), using: actions)
            }
        } else {
            Button("Создать группу", systemImage: "square.on.square") {
                submit(.create(listID: actions.listID, space: actions.space, wishIDs: [wish.id]), using: actions)
            }
            if !actions.destinations.isEmpty {
                Menu {
                    ForEach(actions.destinations) { group in
                        Button(group.name) { submit(.add(group, wishID: wish.id), using: actions) }
                    }
                } label: {
                    Label("Добавить в группу", systemImage: "plus.square.on.square")
                }
            }
        }
    }

    private func submit(_ mutation: NativeWishGroupMutation, using actions: NativeWishCardGroupActions) {
        if let owner = currentOwner { perform(as: owner.account.id) { try await actions.change(mutation) } }
    }
}

struct RollappSnippet<MediaAction: View>: View {
    let title: String
    let price: String?
    let cover: URL?
    let space: WishSpace?
    let width: CGFloat
    var dimmed = false
    var video = false
    var attribution: String? = nil
    var status: String? = nil
    var accessibleName: String? = nil
    var accessibleDetails: String? = nil
    var coverBadge: String? = nil
    var localCover: UIImage? = nil
    var artwork: AnyView? = nil
    var badgeSymbol: String? = nil
    var address: String? = nil
    var details: AnyView? = nil
    var recordIdentifier: String? = nil
    var dragSource: RollappWishGridDragSource? = nil
    let open: (() -> Void)?
    @ViewBuilder let action: () -> MediaAction

    var body: some View {
        Group {
            if let open {
                let button = Button(action: open) { snippet }
                    .buttonStyle(.plain)
                    .accessibilityLabel(accessibleName ?? title)
                    .accessibilityValue(accessibleDetails ?? price ?? (artwork == nil ? "" : coverBadge ?? ""))
                    .rollappWishDragSource(dragSource)
                if let recordIdentifier { button.accessibilityIdentifier(recordIdentifier) }
                else { button }
            } else {
                snippet
            }
        }
        .overlay(alignment: .topTrailing, content: action)
    }

    private var snippet: some View {
        VStack(alignment: .leading, spacing: 0) {
            WishCover(url: cover, symbol: space?.symbol ?? "gift",
                      ratio: video ? 16.0 / 9 : 236.0 / 286, corner: width <= 820 ? 15 : 20,
                      localImage: localCover, artwork: artwork, centeredCrop: video)
                .opacity(dimmed ? 0.68 : 1)
                .overlay(alignment: artwork != nil || dragSource != nil ? .bottomLeading : .topLeading) {
                    if let coverBadge {
                        if let badgeSymbol, artwork == nil {
                            RollappSnippetBadge(title: coverBadge, symbol: badgeSymbol).padding(12)
                        } else if artwork == nil {
                            Text(coverBadge).font(RollappStyle.font(13, weight: 500))
                                .lineLimit(1)
                                .padding(.horizontal, 8).padding(.vertical, 3)
                                .background(RollappStyle.secondary, in: Capsule())
                                .padding(8)
                        } else {
                            RollappSnippetBadge(title: coverBadge, symbol: badgeSymbol, onCover: true).padding(12)
                        }
                    }
                }
                .padding(.bottom, width <= 820 ? min(12.1875, max(10, width * 0.03125)) : 10)
            Text(title)
                .font(RollappStyle.font(fontSize, weight: 500))
                .lineLimit(1)
                .frame(minHeight: lineHeight)
                .padding(.bottom, width <= 820 ? 0 : 6)
                .foregroundStyle(RollappStyle.foreground)
            if let address {
                Text(address).font(RollappStyle.font(13)).lineLimit(2)
                    .foregroundStyle(RollappStyle.muted)
            }
            if let price {
                Text(price)
                    .font(RollappStyle.font(fontSize, weight: 500))
                    .frame(minHeight: lineHeight)
                    .foregroundStyle(RollappStyle.muted)
            }
            if let attribution {
                Text(attribution).font(RollappStyle.font(13)).lineLimit(1)
                    .foregroundStyle(RollappStyle.muted)
            }
            if let status {
                Text(status).font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
            }
            if let details { details.padding(.top, 4) }
        }
        .multilineTextAlignment(.leading)
        .frame(maxWidth: .infinity, alignment: .leading)
        .contentShape(Rectangle())
    }

    private var lineHeight: CGFloat { min(21, max(17, width * 0.053125)) }
    private var fontSize: CGFloat { min(18, max(14, width * 0.04375)) }
}

struct RollappSnippetBadge: View {
    let title: String
    var symbol: String? = nil
    var onCover = false

    var body: some View {
        HStack(spacing: 4) {
            if let symbol { RollappGlyph(symbol: symbol, size: 12) }
            Text(title).font(RollappStyle.font(13, weight: 500))
                .fixedSize(horizontal: false, vertical: true)
        }
            .padding(.horizontal, 8)
            .padding(.vertical, 3)
            .frame(minHeight: 28)
            .foregroundStyle(onCover ? Color.white : RollappStyle.foreground)
            .background(onCover ? Color.black.opacity(0.7) : RollappStyle.secondary, in: Capsule())
            .overlay(Capsule().strokeBorder(onCover ? Color.white.opacity(0.26) : RollappStyle.border))
    }
}

private struct RollappSnippetPeople: View {
    let title: String

    var body: some View {
        HStack(spacing: 4) {
            RollappGlyph(symbol: "person.2", size: 16).accessibilityHidden(true)
            Text(title).font(RollappStyle.font(13)).lineLimit(1)
        }
        .foregroundStyle(RollappStyle.muted)
    }
}

struct RollappContactSnippet<Avatar: View, Details: View, Footer: View>: View {
    let title: String
    let description: String
    let width: CGFloat
    let accent: Color?
    var status: String? = nil
    var badgeSymbol: String? = nil
    var reservesDragRow = false
    var dimmed = false
    var accessibleName: String? = nil
    var accessibleDetails: String? = nil
    var recordIdentifier: String? = nil
    var dragSource: RollappWishGridDragSource? = nil
    let open: () -> Void
    @ViewBuilder let avatar: (CGFloat) -> Avatar
    @ViewBuilder let details: () -> Details
    @ViewBuilder let footer: () -> Footer

    var body: some View {
        let compact = width <= 820
        VStack(alignment: .leading, spacing: 9) {
            let button = Button(action: open) {
                VStack(alignment: accent == nil ? .center : .leading, spacing: 0) {
                    avatar(compact ? 54 : 60)
                        .opacity(dimmed ? 0.68 : 1)
                        .padding(.top, reservesDragRow ? 52 : 0)
                        .accessibilityHidden(true)
                    if let status {
                        RollappSnippetBadge(title: status, symbol: badgeSymbol).padding(.top, 12)
                    }
                    Text(title).font(RollappStyle.font(compact ? 16 : 18, weight: 680))
                        .lineLimit(2).padding(.top, 10)
                    Text(description).font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
                        .lineLimit(compact ? 2 : 3)
                        .frame(minHeight: compact ? 36 : 38, alignment: .topLeading)
                        .padding(.top, 9).padding(.bottom, 12)
                    details()
                }
                .multilineTextAlignment(accent == nil ? .center : .leading)
                .frame(maxWidth: .infinity, alignment: accent == nil ? .center : .leading)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(accessibleName ?? title)
            .accessibilityValue(accessibleDetails ?? status ?? "")
            .rollappWishDragSource(dragSource)
            if let recordIdentifier { button.accessibilityIdentifier(recordIdentifier) }
            else { button }
            Rectangle().fill(RollappStyle.foreground.opacity(0.07)).frame(height: 1)
            footer()
        }
        .rollappContactCardFrame(compact: compact, accent: accent)
    }
}

extension View {
    func rollappContactCardFrame(compact: Bool, accent: Color?) -> some View {
        let frame = RoundedRectangle(cornerRadius: compact ? 21 : 24)
        return padding(compact ? 8 : 12)
            .frame(maxWidth: .infinity, minHeight: compact ? 238 : 268, alignment: .topLeading)
            .background {
                frame.fill(RollappStyle.card)
                    .overlay {
                        if let accent {
                            frame.fill(RadialGradient(colors: [accent.opacity(0.13), .clear],
                                                      center: .init(x: 0.12, y: 0.02), startRadius: 0, endRadius: 140))
                        }
                    }
                    .overlay(frame.strokeBorder(RollappStyle.foreground.opacity(0.09)))
            }
            .foregroundStyle(RollappStyle.foreground)
    }
}

struct GroupCard: View {
    let group: WishGroupInfo
    let wishes: [RollappWish]
    let width: CGFloat
    var reservesMenu = false
    var titleEditor: AnyView? = nil

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Rectangle()
                .fill(RollappStyle.secondary)
                .aspectRatio(236.0 / 286, contentMode: .fit)
                .overlay {
                    GeometryReader { geometry in
                        let inset = geometry.size.width * 0.12
                        let gap = geometry.size.width * 0.07
                        let cell = CGSize(
                            width: max(0, (geometry.size.width - 2 * inset - gap) / 2),
                            height: max(0, (geometry.size.height - 2 * inset - gap) / 2)
                        )
                        LazyVGrid(columns: Array(repeating: GridItem(.fixed(cell.width), spacing: gap), count: 2), spacing: gap) {
                            ForEach(wishes.prefix(4)) { wish in
                                WishCover(url: wish.cover, symbol: "gift", ratio: cell.width / max(1, cell.height), corner: 10)
                            }
                        }
                        .padding(inset)
                    }
                }
                .clipShape(RoundedRectangle(cornerRadius: width <= 820 ? 15 : 20))
            if let titleEditor {
                titleEditor.padding(.top, 6)
            } else {
                Text(group.name)
                    .font(RollappStyle.font(min(18, max(14, width * 0.04375)), weight: 500))
                    .lineLimit(1)
                    .padding(.top, 6)
                    .padding(.trailing, reservesMenu ? RollappStyle.control : 0)
            }
            Text(wishCountLabel(wishes.count))
                .font(RollappStyle.font(16, weight: 500))
                .foregroundStyle(RollappStyle.muted)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

struct NativeManagedWishGroupTile: View {
    let group: WishGroupInfo
    let wishes: [RollappWish]
    let width: CGFloat
    let management: NativeWishGroupManagement
    let openerFocus: AccessibilityFocusState<String?>.Binding
    var dragSource: RollappWishGridDragSource? = nil
    let open: () -> Void
    @State private var renaming = false
    @AccessibilityFocusState private var menuFocused: Bool

    var body: some View {
        Group {
            if renaming {
                let field = RollappGroupNameField(title: group.name, busy: management.busy,
                    identifier: "native-wish-group-name", done: endRenaming) { title in
                    try await management.change(.rename(group, title: title))
                }
                GroupCard(group: group, wishes: wishes, width: width, titleEditor: AnyView(field))
            } else {
                Button(action: open) {
                    GroupCard(group: group, wishes: wishes, width: width, reservesMenu: true)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("\(group.name), \(wishCountLabel(wishes.count))")
                .accessibilityIdentifier("native-wish-group-\(group.id)")
                .accessibilityFocused(openerFocus, equals: group.id)
                .rollappWishDragSource(dragSource)
            }
        }
        .overlay(alignment: .bottomTrailing) {
            if !renaming {
                NativeWishGroupMenu(group: group, management: management) { renaming = true }
                    .accessibilityFocused($menuFocused)
            }
        }
    }

    private func endRenaming() {
        renaming = false
        menuFocused = true
    }
}

enum WishlistEditorRoute: Identifiable {
    case announcement(NativeAnnouncement?)
    case sale(NativeSaleRoute)

    var id: String {
        switch self {
        case let .announcement(item): "announcement/" + (item?.id ?? "new")
        case let .sale(route): "sale/" + route.id
        }
    }
}

struct NativeWishListFormRoute: Identifiable {
    let list: WishListInfo?
    let space: WishSpace
    var id: String { list?.id ?? "new/" + space.rawValue }
}

struct WishListForm: View {
    @EnvironmentObject private var store: RollappStore
    @Environment(\.dismiss) private var dismiss
    let list: WishListInfo?
    let space: WishSpace
    let expectedAccountID: String?
    let didDelete: ((String) -> Void)?
    let didSave: (WishListInfo) -> Void
    @State private var title: String
    @State private var description: String
    @State private var privacy: String
    @State private var working = false
    @State private var confirmingDelete = false
    @State private var error: String?

    init(list: WishListInfo?, space: WishSpace, expectedAccountID: String? = nil,
         didDelete: ((String) -> Void)? = nil, didSave: @escaping (WishListInfo) -> Void) {
        self.list = list
        self.space = space
        self.expectedAccountID = expectedAccountID
        self.didDelete = didDelete
        self.didSave = didSave
        _title = State(initialValue: list?.title ?? "")
        _description = State(initialValue: list?.description ?? "")
        _privacy = State(initialValue: list?.privacy ?? "public")
    }

    private var busy: Bool { working || store.isSaving || store.isRefreshing }
    private var valid: Bool { !title.trimmed.isEmpty && title.trimmed.count <= 80 && description.trimmed.count <= 300 }
    private var canDelete: Bool { (store.board?.lists.count ?? 0) > 1 }

    var body: some View {
        NativeCollectionFormSurface(title: list == nil ? "Создать список" : "Изменить список",
            subtitle: list == nil ? "Задайте название, описание и приватность нового списка."
                : "Измените название, описание и приватность списка.",
            busy: busy, closeLabel: "Закрыть настройки списка", close: { dismiss() },
            identifierPrefix: "wishlist-list", compactSheet: true) {
            VStack(alignment: .leading, spacing: 16) {
                VStack(alignment: .leading, spacing: 8) {
                    Text("Название").font(RollappStyle.fieldLabel)
                    TextField("Название", text: $title, prompt: Text("Например, Новоселье"))
                        .accessibilityIdentifier("wishlist-list-name")
                        .rollappFormInput()
                }
                VStack(alignment: .leading, spacing: 8) {
                    Text("Описание").font(RollappStyle.fieldLabel)
                    TextField("Описание", text: $description, prompt: Text("Расскажите друзьям о списке"), axis: .vertical)
                        .lineLimit(2...6)
                        .rollappFormInput(multiline: true)
                }
                Toggle(isOn: Binding(get: { privacy == "private" }, set: { privacy = $0 ? "private" : "public" })) {
                    VStack(alignment: .leading, spacing: 4) {
                        Text("Секретный список").font(RollappStyle.fieldLabel)
                        Text("Все желания в этом списке будут видны только вам.")
                            .font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
                    }
                }
                .frame(minHeight: RollappStyle.control)
            }
            .disabled(busy)
        } actions: { _ in
            Button(list == nil ? "Создать список" : "Сохранить", action: save)
                .buttonStyle(RollappPageActionStyle(filled: true, stretches: true))
                .accessibilityIdentifier("wishlist-list-save")
                .disabled(busy || !valid)
            if list != nil && didDelete != nil && expectedAccountID != nil {
                Button { confirmingDelete = true } label: { RollappControl(symbol: "trash", destructive: true) }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Удалить список")
                    .accessibilityIdentifier("wishlist-list-delete")
                    .disabled(busy || !canDelete)
            }
        }
        .alert("Удалить «\(list?.title ?? "")»?", isPresented: $confirmingDelete) {
            Button("Отмена", role: .cancel) {}
            Button("Удалить", role: .destructive, action: delete)
        } message: {
            Text("Желания из этого списка останутся в вашем общем списке. Отменить удаление списка не получится.")
        }
        .rollappError($error)
    }

    private func save() {
        guard valid else { return }
        perform {
            let saved = try await store.saveList(.init(title: title.trimmed, description: description.trimmed,
                                                       privacy: privacy, space: list == nil ? space.rawValue : nil),
                                                 id: list?.id, expectedAccountID: expectedAccountID)
            didSave(saved)
        }
    }

    private func delete() {
        guard canDelete, let list, let expectedAccountID, let didDelete else { return }
        perform {
            try await store.deleteList(list, expectedAccountID: expectedAccountID)
            didDelete(list.id)
        }
    }

    private func perform(_ operation: @escaping () async throws -> Void) {
        guard !busy else { return }
        working = true
        Task {
            defer { working = false }
            do { try await operation(); dismiss() }
            catch { self.error = error.localizedDescription }
        }
    }
}

struct RollappForm<Fields: View>: View {
    @EnvironmentObject private var store: RollappStore
    @Environment(\.dismiss) private var dismiss
    let title: String
    var saveLabel = "Сохранить"
    let valid: Bool
    var delete: (() async throws -> Void)? = nil
    var deleteEnabled = true
    var deleteLabel = "Удалить"
    var deleteTitle: String? = nil
    var deleteMessage: String? = nil
    @ViewBuilder let fields: () -> Fields
    let save: () async throws -> Void
    @State private var error: String?
    @State private var confirmDelete = false

    var body: some View {
        NavigationStack {
            Form { fields() }
                .font(RollappStyle.font(18))
                .scrollContentBackground(.hidden)
                .background(RollappStyle.background)
                .navigationTitle(title)
                .navigationBarTitleDisplayMode(.inline)
                .safeAreaInset(edge: .bottom) {
                    HStack(spacing: 8) {
                        Button { dismiss() } label: { RollappControl(symbol: "arrow.left") }
                            .accessibilityLabel("Назад")
                            .disabled(store.isSaving)
                        Button {
                            Task {
                                do { try await save(); dismiss() }
                                catch { self.error = error.localizedDescription }
                            }
                        } label: {
                            Text(store.isSaving ? "Сохраняем…" : saveLabel)
                        }
                        .buttonStyle(RollappPageActionStyle(filled: true, stretches: true))
                        .disabled(!saveEnabled)
                        if delete != nil {
                            Button { confirmDelete = true } label: {
                                RollappControl(symbol: "trash", destructive: true)
                            }
                            .accessibilityLabel(deleteLabel)
                            .disabled(!deleteEnabled || store.isSaving || store.isRefreshing)
                        }
                    }
                    .buttonStyle(.plain)
                    .padding(.horizontal, 16)
                    .padding(.bottom, 12)
                }
                .alert(deleteTitle ?? "Удалить запись?", isPresented: $confirmDelete) {
                    Button("Удалить", role: .destructive) {
                        guard deleteEnabled, let delete else { return }
                        Task {
                            do { try await delete(); dismiss() }
                            catch { self.error = error.localizedDescription }
                        }
                    }
                    Button("Отмена", role: .cancel) {}
                } message: {
                    if let deleteMessage { Text(deleteMessage) }
                }
        }
        .rollappError($error)
        .interactiveDismissDisabled(store.isSaving)
    }

    private var saveEnabled: Bool { valid && !store.isSaving && !store.isRefreshing }
}

extension View {
    func rollappError(_ error: Binding<String?>) -> some View {
        alert("Rollapp", isPresented: Binding(get: { error.wrappedValue != nil }, set: { if !$0 { error.wrappedValue = nil } })) {
            Button("ОК", role: .cancel) {}
        } message: {
            Text(error.wrappedValue ?? "")
        }
    }
}
