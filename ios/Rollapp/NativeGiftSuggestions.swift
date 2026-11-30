import SwiftUI

struct NativeGiftSuggestion: Decodable, Identifiable {
    struct Person: Decodable, Identifiable {
        let id: String
        let username: String?
        let name: String?
        let avatarUrl: String?

        var displayName: String { name?.nonempty ?? username?.nonempty ?? "Участник Rollapp" }
        var address: String? {
            guard let username, NativeSharedWishlistRoute.isSegment(username) else { return nil }
            return username
        }
    }

    let wishId: String
    let title: String
    let imageUrl: String?
    let space: WishSpace
    let participantCount: Int
    let participants: [Person]

    var id: String { wishId }
    var countLabel: String {
        let count = max(participantCount, participants.count)
        return "\(count) " + (count % 10 == 1 && count % 100 != 11 ? "участника" : "участников")
    }
}

struct NativeGiftSuggestions<Content: View>: View {
    @EnvironmentObject private var store: RollappStore
    let accountID: String
    let wishes: [RollappWish]
    var revision = 0
    @ViewBuilder let content: ([NativeGiftSuggestion]) -> Content

    @State private var snapshot: [NativeGiftSuggestion] = []
    @State private var loadedRequest: Request?

    private struct WishVersion: Hashable {
        let id: String
        let title: String
        let space: String?
        let url: String?
        let image: String?

        init(_ wish: RollappWish) {
            id = wish.id
            title = wish.title
            space = wish.space
            url = wish.url
            image = wish.imageUrl
        }
    }

    private struct Request: Hashable {
        let accountID: String
        let wishes: [WishVersion]
        let revision: Int
    }

    private struct Response: Decodable { let items: [NativeGiftSuggestion] }

    private var request: Request? {
        guard case let .signedIn(account) = store.session, account.id == accountID else { return nil }
        let fulfilled = wishes.filter { $0.isFulfilled && $0.sharedBy == nil }.map(WishVersion.init)
        guard !fulfilled.isEmpty else { return nil }
        return .init(accountID: accountID, wishes: fulfilled, revision: revision)
    }

    var body: some View {
        let request = request
        content(request != nil && loadedRequest == request ? snapshot : [])
            .task(id: request) {
                guard let request else { snapshot = []; loadedRequest = nil; return }
                await load(request)
            }
    }

    private func load(_ request: Request) async {
        do {
            let data = try await store.nativeData(path: "/api/gift-suggestions", expectedAccountID: request.accountID)
            try Task.checkCancellation()
            let items = try JSONDecoder().decode(Response.self, from: data).items
            let allowed = Set(request.wishes.map(\.id))
            var seen = Set<String>()
            snapshot = items.filter { allowed.contains($0.id) && !$0.participants.isEmpty && seen.insert($0.id).inserted }
            loadedRequest = request
        } catch {
            guard !Task.isCancelled else { return }
            snapshot = []
            loadedRequest = nil
        }
    }
}

struct NativeGiftSuggestionBoard: View {
    let items: [NativeGiftSuggestion]
    let width: CGFloat
    let edit: (String) -> Void
    let open: (String) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            VStack(alignment: .leading, spacing: 4) {
                Text("Кому это ещё подарить").font(RollappStyle.font(20, weight: 600))
                    .accessibilityAddTraits(.isHeader)
                Text("Ваши исполненные желания сейчас есть в публичных вишлистах других участников.")
                    .font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
            }
            LazyVGrid(columns: Array(repeating: GridItem(.flexible(minimum: 0), spacing: 12), count: width >= 768 ? 2 : 1), spacing: 12) {
                ForEach(items) { item in
                    VStack(alignment: .leading, spacing: 12) {
                        Button { edit(item.wishId) } label: {
                            HStack(spacing: 12) {
                                WishCover(url: RollappURL.link(item.imageUrl), symbol: "gift", ratio: 1, corner: 12)
                                    .frame(width: 56, height: 56).accessibilityHidden(true)
                                VStack(alignment: .leading, spacing: 4) {
                                    Text(item.title).font(RollappStyle.font(18, weight: 600)).lineLimit(1)
                                    Text("Есть у " + item.countLabel).font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
                                }
                                .frame(maxWidth: .infinity, alignment: .leading)
                            }
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel("Редактировать желание «\(item.title)»")
                        .accessibilityValue("Есть у " + item.countLabel)
                        .accessibilityIdentifier("native-gift-suggestion-edit-" + item.wishId)
                        NativeGiftSuggestionPeople(suggestion: item, open: open)
                    }
                    .padding(12)
                    .modifier(NativeGiftSuggestionCard(radius: 12))
                }
            }
        }
        .padding(width < 640 ? 16 : 20)
        .modifier(NativeGiftSuggestionCard(radius: 24))
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("native-gift-suggestions-board")
    }
}

struct NativeGiftSuggestionDetails: View {
    let suggestion: NativeGiftSuggestion
    let open: (String) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            VStack(alignment: .leading, spacing: 4) {
                Text("Кому это ещё подарить").font(RollappStyle.font(18, weight: 600))
                    .accessibilityAddTraits(.isHeader)
                Text("Это желание сейчас есть у \(suggestion.countLabel).")
                    .font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
            }
            NativeGiftSuggestionPeople(suggestion: suggestion, open: open)
        }
        .padding(16)
        .modifier(NativeGiftSuggestionCard(radius: 16))
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("native-gift-suggestion-details")
    }
}

private struct NativeGiftSuggestionCard: ViewModifier {
    let radius: CGFloat

    func body(content: Content) -> some View {
        content.frame(maxWidth: .infinity, alignment: .leading)
            .background(RollappStyle.card, in: RoundedRectangle(cornerRadius: radius))
            .overlay(RoundedRectangle(cornerRadius: radius).strokeBorder(RollappStyle.border).allowsHitTesting(false))
    }
}

private struct NativeGiftSuggestionPeople: View {
    let suggestion: NativeGiftSuggestion
    let open: (String) -> Void

    var body: some View {
        RollappFlowLayout {
            ForEach(suggestion.participants) { person in
                if let address = person.address {
                    Button { open(address) } label: { chip(person) }
                        .buttonStyle(.plain)
                        .accessibilityLabel("Открыть профиль \(person.displayName)")
                        .accessibilityIdentifier("native-gift-participant-" + person.id)
                } else {
                    chip(person)
                }
            }
            if suggestion.participantCount > suggestion.participants.count {
                let more = suggestion.participantCount - suggestion.participants.count
                Text("+\(more)").font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
                    .padding(.horizontal, 12).frame(minHeight: 40)
                    .background(RollappStyle.secondary, in: Capsule())
                    .accessibilityLabel("Ещё участников: \(more)")
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Участники")
    }

    private func chip(_ person: NativeGiftSuggestion.Person) -> some View {
        HStack(spacing: 8) {
            AvatarImage(name: person.displayName, avatarURL: person.avatarUrl, size: 32).accessibilityHidden(true)
            Text(person.displayName).font(RollappStyle.font(13, weight: 500)).lineLimit(1)
        }
        .padding(.leading, 4).padding(.trailing, 12).frame(minHeight: 40)
        .background(RollappStyle.secondary, in: Capsule())
        .overlay(Capsule().strokeBorder(RollappStyle.border).allowsHitTesting(false))
        .contentShape(Capsule())
    }
}
