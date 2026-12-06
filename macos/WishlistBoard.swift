import SwiftUI

struct MacWishlistBoard: View {
    let dashboard: MacWishlist
    let space: MacWishSpace
    let width: CGFloat
    @Binding var listID: String?
    let editList: (MacWishList) -> Void
    let editWish: (MacWish) -> Void
    let toggleFulfilled: (MacWish) -> Void
    let busy: Bool
    @State private var groupID: String?

    private var lists: [MacWishList] { dashboard.lists(in: space) }
    private var selected: String? { dashboard.selectedList(in: space, requested: listID) }
    private var entries: [MacWishlist.Entry] { dashboard.entries(in: space, listID: selected) }
    private var gridWidth: CGFloat { min(MacRollappStyle.collection, width - 2 * MacRollappStyle.inset(width)) }

    var body: some View {
        VStack(spacing: 24) {
            listsRail
            if let groupID,
               case let .group(group, wishes)? = entries.first(where: { $0.id == groupID }) {
                VStack(spacing: 24) {
                    HStack(spacing: 12) {
                        Button { self.groupID = nil } label: { MacRollappControl(symbol: "arrow.left") }
                            .buttonStyle(.plain)
                            .accessibilityLabel("Вернуться к списку")
                        VStack(alignment: .leading, spacing: 4) {
                            Text(group.name).font(MacRollappStyle.font(20, weight: 600))
                                .accessibilityAddTraits(.isHeader)
                            Text(wishes.count.formatted()).foregroundStyle(MacRollappStyle.muted)
                        }
                        Spacer()
                    }
                    cards(wishes.map(MacWishlist.Entry.wish))
                }
                .frame(maxWidth: gridWidth)
            } else if entries.isEmpty {
                VStack(spacing: 12) {
                    Image(systemName: "heart").font(.system(size: 16))
                        .frame(width: 32, height: 32)
                        .background(MacRollappStyle.secondary, in: RoundedRectangle(cornerRadius: 10))
                        .accessibilityHidden(true)
                    Text("В этом списке пока пусто").font(MacRollappStyle.font(14, weight: 600))
                    Text("Добавьте то, что действительно порадует.")
                        .font(MacRollappStyle.font(14)).foregroundStyle(MacRollappStyle.muted)
                }
                .frame(maxWidth: gridWidth, minHeight: 320)
                .overlay(RoundedRectangle(cornerRadius: 16)
                    .strokeBorder(MacRollappStyle.border, style: StrokeStyle(lineWidth: 1, dash: [3, 2])))
            } else {
                cards(entries)
            }
        }
        .onChange(of: selected) { _ in groupID = nil }
        .onChange(of: space) { _ in groupID = nil }
    }

    private var listsRail: some View {
        let gutter = MacRollappStyle.inset(width)
        let unsorted = dashboard.wishes(in: space, listID: nil).count
        let showsUnsorted = unsorted > 0 || lists.isEmpty
        return ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: MacRollappStyle.gap) {
                if showsUnsorted {
                    tile(title: "Не отсортированные", count: unsorted, id: nil, settings: nil)
                }
                ForEach(lists) { list in
                    tile(title: list.title, count: dashboard.wishes(in: space, listID: list.id).count,
                         id: list.id, settings: { editList(list) })
                }
            }
            .padding(.horizontal, gutter)
            .frame(minWidth: width)
        }
        .accessibilityLabel("Списки Вишлиста")
    }

    private func tile(title: String, count: Int, id: String?, settings: (() -> Void)?) -> some View {
        let active = id == selected
        let shape = RoundedRectangle(cornerRadius: 18)
        return Button {
            listID = id
            groupID = nil
        } label: {
            VStack(alignment: .leading, spacing: 4) {
                Text(title).font(MacRollappStyle.font(16, weight: 500))
                    .lineLimit(2).padding(.trailing, settings == nil ? 0 : 30)
                Spacer(minLength: 0)
                Text(count.formatted()).font(MacRollappStyle.font(24, weight: 600)).monospacedDigit()
                    .foregroundStyle(active ? MacRollappStyle.foreground : MacRollappStyle.muted)
            }
            .padding(12)
            .frame(width: 130, height: 100, alignment: .leading)
            .background {
                if active {
                    shape.fill(MacRollappStyle.card)
                        .overlay(alignment: .bottom) {
                            RadialGradient(colors: [MacRollappStyle.muted, MacRollappStyle.card, .clear],
                                           center: .bottom, startRadius: 0, endRadius: 80)
                                .clipShape(shape)
                        }
                        .overlay(shape.strokeBorder(MacRollappStyle.border))
                } else {
                    shape.fill(MacRollappStyle.secondary)
                }
            }
            .contentShape(shape)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(title)
        .accessibilityValue(count.formatted())
        .accessibilityAddTraits(active ? .isSelected : [])
        .help(title)
        .overlay(alignment: .topTrailing) {
            if let settings {
                Button(action: settings) {
                    Image(systemName: "ellipsis").font(.system(size: 16, weight: .semibold))
                        .frame(width: 48, height: 48)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Настройки списка «\(title)»")
                .help("Настройки списка")
            }
        }
    }

    private func cards(_ entries: [MacWishlist.Entry]) -> some View {
        LazyVGrid(columns: MacRollappStyle.columns(gridWidth), alignment: .leading, spacing: 48) {
            ForEach(entries) { entry in
                switch entry {
                case let .wish(wish):
                    MacWishSnippet(wish: wish, space: space, busy: busy,
                                   edit: { editWish(wish) }, toggle: { toggleFulfilled(wish) })
                case let .group(group, wishes):
                    Button { groupID = entry.id } label: {
                        MacSnippetContent(title: group.name, subtitle: wishes.count.formatted(), ratio: 236.0 / 286) {
                            GeometryReader { frame in
                                let width = (frame.size.width - 4) / 2
                                let height = (frame.size.height - 4) / 2
                                VStack(spacing: 4) {
                                    ForEach(0..<2, id: \.self) { row in
                                        HStack(spacing: 4) {
                                            ForEach(0..<2, id: \.self) { column in
                                                let index = row * 2 + column
                                                MacRollappImage(address: wishes.indices.contains(index) ? wishes[index].cover : nil) {
                                                    Image(systemName: space.symbol)
                                                        .foregroundStyle(MacRollappStyle.muted)
                                                }
                                                .frame(width: width, height: height)
                                                .background(MacRollappStyle.secondary)
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Открыть группу «\(group.name)»")
                    .accessibilityValue(wishes.count.formatted())
                    .help(group.name)
                }
            }
        }
        .frame(maxWidth: gridWidth)
    }
}

private struct MacWishSnippet: View {
    let wish: MacWish
    let space: MacWishSpace
    let busy: Bool
    let edit: () -> Void
    let toggle: () -> Void

    var body: some View {
        Button(action: edit) {
            MacSnippetContent(title: wish.title, subtitle: wish.priceLabel, ratio: 236.0 / 286) {
                MacRollappImage(address: wish.cover, alignment: .top) {
                    Image(systemName: space.symbol).font(.system(size: 28))
                        .foregroundStyle(MacRollappStyle.muted)
                }
                .opacity(wish.badge == nil ? 1 : 0.68)
                .overlay(alignment: .topLeading) {
                    if let badge = wish.badge {
                        Text(badge).font(MacRollappStyle.font(13, weight: 500))
                            .padding(.horizontal, 10).padding(.vertical, 4)
                            .background(MacRollappStyle.secondary, in: Capsule())
                            .padding(12)
                    }
                }
            }
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Редактировать желание «\(wish.title)»")
        .accessibilityValue([wish.priceLabel, wish.badge].compactMap { $0 }.joined(separator: ", "))
        .help(wish.title)
        .overlay(alignment: .topTrailing) {
            Menu {
                Button("Редактировать", action: edit)
                if ["active", "fulfilled"].contains(wish.status) {
                    Button(wish.status == "active" ? "Отметить исполненным" : "Вернуть в активные", action: toggle)
                }
            } label: {
                MacRollappControl(symbol: "ellipsis")
            }
            .menuStyle(.borderlessButton)
            .menuIndicator(.hidden)
            .fixedSize()
            .padding(8)
            .accessibilityLabel("Действия желания «\(wish.title)»")
            .disabled(busy)
        }
    }
}

struct MacSnippetContent<Cover: View>: View {
    let title: String
    let subtitle: String?
    let ratio: CGFloat
    @ViewBuilder let cover: () -> Cover

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            MacRollappStyle.card.aspectRatio(ratio, contentMode: .fit)
                .overlay(content: cover)
                .clipShape(RoundedRectangle(cornerRadius: 20))
                .padding(.bottom, 4)
            Text(title).font(MacRollappStyle.font(18, weight: 500)).lineLimit(1)
            if let subtitle {
                Text(subtitle).font(MacRollappStyle.font(18, weight: 500)).lineLimit(1)
                    .foregroundStyle(MacRollappStyle.muted)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .frame(minHeight: 58, alignment: .top)
        .contentShape(Rectangle())
    }
}
