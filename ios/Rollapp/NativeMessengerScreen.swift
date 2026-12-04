import SwiftUI

struct NativeMessengerButton: View {
    @EnvironmentObject private var store: RollappStore
    @State private var showing = false
    var beforeOpening: () -> Void = {}

    var body: some View {
        if case let .signedIn(account) = store.session {
            Button {
                beforeOpening()
                showing = true
            } label: { RollappControl(symbol: "bubble.left", glass: true) }
            .buttonStyle(.plain)
            .accessibilityLabel("Сообщения")
            .fullScreenCover(isPresented: $showing) {
                NativeMessengerScreen(account: account).id(account.id)
            }
        }
    }
}

struct RollappMessagePanel<Content: View>: View {
    @Environment(\.dismiss) private var dismiss
    var allowsBackgroundDismissal = true
    var wideWidth: CGFloat = 384
    var wideBackground = RollappStyle.background
    var onClose: (() -> Void)? = nil
    @ViewBuilder let content: (CGFloat) -> Content

    var body: some View {
        GeometryReader { geometry in
            let wide = geometry.size.width >= 768
            let width = wide ? min(wideWidth, geometry.size.width) : geometry.size.width
            ZStack(alignment: wide ? .trailing : .bottom) {
                Color.black.opacity(0.4).ignoresSafeArea()
                    .onTapGesture {
                        if allowsBackgroundDismissal {
                            if let onClose { onClose() } else { dismiss() }
                        }
                    }
                    .accessibilityHidden(true)
                content(width)
                    .frame(width: width,
                           height: wide ? geometry.size.height : min(geometry.size.height, max(360, geometry.size.height * 0.9)))
                    .background {
                        if wide {
                            wideBackground.ignoresSafeArea(.container, edges: .vertical)
                        } else {
                            RollappStyle.background
                                .clipShape(UnevenRoundedRectangle(topLeadingRadius: 20, topTrailingRadius: 20))
                                .ignoresSafeArea(.container, edges: .bottom)
                        }
                    }
                    .accessibilityAddTraits(.isModal)
            }
        }
        .presentationBackground(.clear)
        .font(RollappStyle.font(18))
        .foregroundStyle(RollappStyle.foreground)
    }
}

struct RollappSheetFooter<Actions: View>: View {
    var inset: CGFloat = 16
    var maximumWidth: CGFloat = .infinity
    var topInset: CGFloat? = nil
    @ViewBuilder let actions: () -> Actions

    var body: some View {
        HStack(spacing: RollappStyle.gap, content: actions)
            .frame(maxWidth: maximumWidth)
            .padding(.horizontal, inset)
            .padding(.top, topInset ?? inset)
            .padding(.bottom, inset)
            .frame(maxWidth: .infinity)
    }
}

/// Equal-width text actions share a row only when both labels have room.
struct RollappSheetActionPair: Layout {
    var allowsRow: Bool

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let idealWidth = subviews.map { $0.sizeThatFits(.unspecified).width }.max() ?? 0
        let width = proposal.width.flatMap { $0.isFinite ? $0 : nil } ?? (2 * idealWidth + RollappStyle.gap)
        let arrangement = arrangement(for: width, subviews: subviews)
        let height = arrangement.isRow
            ? arrangement.sizes.map(\.height).max() ?? 0
            : arrangement.sizes.map(\.height).reduce(0, +) + RollappStyle.gap
        return CGSize(width: width, height: height)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        let arrangement = arrangement(for: bounds.width, subviews: subviews)
        var position = bounds.origin
        for (subview, size) in zip(subviews, arrangement.sizes) {
            subview.place(at: position, anchor: .topLeading, proposal: ProposedViewSize(size))
            if arrangement.isRow {
                position.x += size.width + RollappStyle.gap
            } else {
                position.y += size.height + RollappStyle.gap
            }
        }
    }

    private func arrangement(for width: CGFloat, subviews: Subviews) -> (isRow: Bool, sizes: [CGSize]) {
        let peerWidth = max(0, (width - RollappStyle.gap) / 2)
        let isRow = allowsRow && subviews.allSatisfy { $0.sizeThatFits(.unspecified).width <= peerWidth }
        let actionWidth = isRow ? peerWidth : width
        let sizes = subviews.map {
            CGSize(width: actionWidth, height: $0.sizeThatFits(ProposedViewSize(width: actionWidth, height: nil)).height)
        }
        return (isRow, sizes)
    }
}

struct NativeMessengerScreen: View {
    @Environment(\.dismiss) private var dismiss
    @Environment(\.scenePhase) private var scenePhase
    @EnvironmentObject private var store: RollappStore
    let account: RollappAccount

    @State private var conversations: [NativeMessengerConversation]?
    @State private var subscriptions: [NativeMessengerParticipant]?
    @State private var participants: [NativeMessengerParticipant] = []
    @State private var query = ""
    @State private var loadingSearch = false
    @State private var opening = false
    @State private var conversationID: UUID?
    @State private var drafts: [UUID: NativeMessengerDraft] = [:]
    @State private var directoryError: String?
    @State private var subscriptionsError: String?
    @State private var searchError: String?
    @State private var openError: String?
    @State private var directoryRevision = UUID()
    @State private var subscriptionsRevision = UUID()
    @State private var searchRevision = UUID()
    @FocusState private var searching: Bool

    init(account: RollappAccount, initialConversationID: UUID? = nil) {
        self.account = account
        _conversationID = State(initialValue: initialConversationID)
    }

    private struct Search: Equatable {
        let query: String
        let revision: UUID
    }

    private struct DirectoryRefresh: Equatable {
        let active: Bool
        let revision: UUID
    }

    private var api: NativeMessengerAPI { .init(store: store, accountID: account.id) }
    private var search: Search { .init(query: query.trimmed, revision: searchRevision) }
    private var directoryRefresh: DirectoryRefresh { .init(active: scenePhase == .active, revision: directoryRevision) }

    var body: some View {
        RollappMessagePanel { _ in panel }
        .task(id: directoryRefresh) {
            guard scenePhase == .active else { return }
            while !Task.isCancelled {
                await loadConversations()
                do { try await Task.sleep(for: .seconds(10)) }
                catch { return }
            }
        }
        .task(id: subscriptionsRevision) { await loadSubscriptions() }
        .task(id: search) { [search] in await findParticipants(search.query) }
    }

    @ViewBuilder private var panel: some View {
        if let conversationID {
            NativeMessengerChat(
                id: conversationID,
                initialPeer: conversations?.first { $0.id == conversationID }?.peer,
                draft: Binding(get: { drafts[conversationID] ?? .init() }, set: { drafts[conversationID] = $0 }),
                api: api,
                back: { self.conversationID = nil },
                close: { dismiss() },
                refreshDirectory: { directoryRevision = UUID() }
            )
            .id(conversationID)
        } else {
            directory
        }
    }

    private var directory: some View {
        VStack(spacing: 0) {
            VStack(spacing: 12) {
                HStack {
                    Text("Сообщения").font(RollappStyle.font(24, weight: 600)).accessibilityAddTraits(.isHeader)
                    Spacer(minLength: RollappStyle.gap)
                    Button { dismiss() } label: { RollappControl(symbol: "xmark") }
                        .buttonStyle(.plain)
                        .accessibilityLabel("Закрыть сообщения")
                        .keyboardShortcut(.cancelAction)
                }
                HStack(spacing: RollappStyle.gap) {
                    RollappGlyph(symbol: "magnifyingglass").foregroundStyle(RollappStyle.muted)
                    TextField("Имя или username", text: $query)
                        .accessibilityLabel("Найти участника")
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .focused($searching)
                        .onChange(of: query) { _, value in
                            if value.count > 100 { query = String(value.prefix(100)) }
                            openError = nil
                        }
                }
                .padding(.horizontal, 16)
                .frame(minHeight: RollappStyle.control)
                .background(RollappStyle.card, in: Capsule())
                .overlay(Capsule().strokeBorder(RollappStyle.border).allowsHitTesting(false))
            }
            .padding(16)

            ScrollView {
                LazyVStack(spacing: RollappStyle.gap) {
                    if let openError { NativeMessageNotice(text: openError) }
                    if search.query.isEmpty { defaultDirectory }
                    else { searchDirectory }
                }
                .padding(.horizontal, 16)
                .padding(.bottom, 16)
            }
            .rollappTransparentScrollEdge()
            .scrollDismissesKeyboard(.interactively)
        }
    }

    @ViewBuilder private var defaultDirectory: some View {
        if let directoryError {
            NativeMessageNotice(text: directoryError) { directoryRevision = UUID() }
        } else if conversations == nil {
            NativeMessageNotice(text: "Загружаем диалоги…")
        }
        ForEach(conversations ?? []) { conversation in
            participantRow(conversation.peer, detail: conversation.lastMessage?.body ?? "Пока нет сообщений",
                           unread: conversation.unread) {
                open(conversation.id)
            }
        }
        if let subscriptionsError {
            NativeMessageNotice(text: subscriptionsError) { subscriptionsRevision = UUID() }
        } else if let subscriptions, let conversations {
            let existing = Set(conversations.map(\.peer.id))
            let matches = subscriptions.filter { !existing.contains($0.id) }
            if !matches.isEmpty {
                Text("Подписки")
                    .font(RollappStyle.font(13, weight: 600))
                    .tracking(1).textCase(.uppercase)
                    .foregroundStyle(RollappStyle.muted)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .accessibilityAddTraits(.isHeader)
                ForEach(matches) { peer in
                    participantRow(peer, detail: "@" + peer.username) { open(peer) }
                }
            } else if conversations.isEmpty, directoryError == nil {
                RollappEmptyState(symbol: "bubble.left", title: "Начните разговор",
                                  message: "Найдите участника по имени или username и напишите ему.", compact: true)
            }
        } else if subscriptions == nil {
            NativeMessageNotice(text: "Загружаем подписки…")
        }
    }

    @ViewBuilder private var searchDirectory: some View {
        NativeMessageNotice(text: search.query.count < 2 ? "Введите хотя бы два символа"
                            : loadingSearch ? "Ищем участников…" : "Участники сервиса")
        if let searchError {
            NativeMessageNotice(text: searchError) { searchRevision = UUID() }
        } else if !loadingSearch, search.query.count >= 2, participants.isEmpty {
            NativeMessageNotice(text: "Участники не найдены")
        }
        ForEach(participants) { peer in
            participantRow(peer, detail: "@" + peer.username) { open(peer) }
        }
    }

    private func participantRow(_ peer: NativeMessengerParticipant, detail: String,
                                unread: Int = 0, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 12) {
                AvatarImage(name: peer.name, avatarURL: peer.avatarUrl, size: 40)
                VStack(alignment: .leading, spacing: 2) {
                    Text(peer.name).lineLimit(1)
                    Text(detail).font(RollappStyle.font(13)).lineLimit(1)
                        .foregroundStyle(RollappStyle.muted)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                if unread > 0 {
                    Text(unread > 99 ? "99+" : String(unread))
                        .font(RollappStyle.font(13, weight: 600))
                        .foregroundStyle(RollappStyle.card)
                        .padding(7).background(RollappStyle.primary, in: Capsule())
                        .accessibilityLabel("\(unread) непрочитанных")
                }
            }
            .padding(8)
            .frame(minHeight: RollappStyle.control)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("messenger-peer-\(peer.id)")
        .disabled(opening)
    }

    private func loadConversations() async {
        do {
            conversations = try await api.conversations()
            directoryError = nil
        } catch is CancellationError {
            return
        } catch {
            if !Task.isCancelled { directoryError = error.localizedDescription }
        }
    }

    private func loadSubscriptions() async {
        do {
            subscriptions = try await api.subscriptions()
            subscriptionsError = nil
        } catch is CancellationError {
            return
        } catch {
            if !Task.isCancelled { subscriptionsError = error.localizedDescription }
        }
    }

    private func findParticipants(_ name: String) async {
        participants = []
        searchError = nil
        loadingSearch = name.count >= 2
        guard loadingSearch else { return }
        do {
            try await Task.sleep(for: .milliseconds(300))
            participants = try await api.search(name)
            loadingSearch = false
        } catch is CancellationError {
            return
        } catch {
            guard !Task.isCancelled else { return }
            searchError = error.localizedDescription
            loadingSearch = false
        }
    }

    private func open(_ id: UUID) {
        openError = nil
        searching = false
        query = ""
        conversationID = id
    }

    private func open(_ participant: NativeMessengerParticipant) {
        if let id = conversations?.first(where: { $0.peer.id == participant.id })?.id {
            open(id)
            return
        }
        guard !opening else { return }
        opening = true
        openError = nil
        Task {
            defer { opening = false }
            do {
                let room = try await api.open(participant)
                var current = conversations ?? []
                if !current.contains(where: { $0.id == room.id }) { current.insert(room, at: 0) }
                conversations = current
                open(room.id)
                directoryRevision = UUID()
            } catch {
                openError = error.localizedDescription
            }
        }
    }
}

private struct NativeMessageNotice: View {
    let text: String
    var retry: (() -> Void)?

    var body: some View {
        VStack(alignment: .leading, spacing: RollappStyle.gap) {
            Text(text).foregroundStyle(RollappStyle.muted)
            if let retry { Button("Повторить", action: retry).buttonStyle(RollappPageActionStyle()) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

private struct NativeMessageHistoryEnd: Equatable {
    let lastMessage: Int64?
    let offset: CGFloat
}

private struct NativeMessageHistoryEndKey: PreferenceKey {
    static let defaultValue: NativeMessageHistoryEnd? = nil
    static func reduce(value: inout NativeMessageHistoryEnd?, nextValue: () -> NativeMessageHistoryEnd?) {
        value = nextValue() ?? value
    }
}

private struct NativeMessengerChat: View {
    @Environment(\.scenePhase) private var scenePhase
    let id: UUID
    @Binding var draft: NativeMessengerDraft
    let api: NativeMessengerAPI
    let back: () -> Void
    let close: () -> Void
    let refreshDirectory: () -> Void

    @State private var peer: NativeMessengerParticipant?
    @State private var messages: [NativeMessengerMessage] = []
    @State private var hasOlder = false
    @State private var loading = true
    @State private var loadingOlder = false
    @State private var sending = false
    @State private var measuredEnd: NativeMessageHistoryEnd?
    @State private var visible = true
    @State private var scrollRequest: ScrollRequest?
    @State private var firstVisibleMessage: Int64?
    @State private var acknowledged: Int64?
    @State private var acknowledging = false
    @State private var loadError: String?
    @State private var sendError: String?
    @State private var revision = UUID()
    @FocusState private var editing: Bool

    private struct Refresh: Equatable { let active: Bool; let revision: UUID }
    private enum ScrollRequest: Equatable { case bottom, restore(Int64) }
    private var atEnd: Bool {
        guard let measuredEnd, measuredEnd.lastMessage == messages.last?.id else { return false }
        return measuredEnd.offset <= RollappStyle.control
    }

    init(id: UUID, initialPeer: NativeMessengerParticipant?, draft: Binding<NativeMessengerDraft>,
         api: NativeMessengerAPI, back: @escaping () -> Void, close: @escaping () -> Void,
         refreshDirectory: @escaping () -> Void) {
        self.id = id
        _draft = draft
        self.api = api
        self.back = back
        self.close = close
        self.refreshDirectory = refreshDirectory
        _peer = State(initialValue: initialPeer)
    }

    var body: some View {
        VStack(spacing: 0) {
            header.padding(16)
            history
            composer.padding(16)
        }
        .task(id: Refresh(active: scenePhase == .active, revision: revision)) {
            guard scenePhase == .active else { return }
            while !Task.isCancelled {
                await readRecent()
                await acknowledge()
                do { try await Task.sleep(for: .seconds(5)) }
                catch { return }
            }
        }
        .task(id: atEnd ? messages.last?.id : nil) { await acknowledge() }
        .onAppear { visible = true }
        .onDisappear { visible = false }
    }

    private var header: some View {
        HStack(spacing: RollappStyle.gap) {
            Button(action: back) { RollappControl(symbol: "arrow.left") }
                .buttonStyle(.plain)
                .accessibilityLabel("Все диалоги")
            if let peer {
                AvatarImage(name: peer.name, avatarURL: peer.avatarUrl, size: 32)
                VStack(alignment: .leading, spacing: 2) {
                    Text(peer.name).font(RollappStyle.font(18, weight: 600)).lineLimit(1)
                        .accessibilityAddTraits(.isHeader)
                    Text("@" + peer.username).font(RollappStyle.font(13)).lineLimit(1)
                        .foregroundStyle(RollappStyle.muted)
                }
            } else {
                Text("Переписка").accessibilityAddTraits(.isHeader)
            }
            Spacer(minLength: 0)
            Button(action: close) { RollappControl(symbol: "xmark") }
                .buttonStyle(.plain)
                .accessibilityLabel("Закрыть сообщения")
                .keyboardShortcut(.cancelAction)
        }
    }

    private var history: some View {
        GeometryReader { viewport in
            ScrollViewReader { scroll in
                ScrollView {
                    LazyVStack(spacing: RollappStyle.gap) {
                        if let loadError { NativeMessageNotice(text: loadError) { revision = UUID() } }
                        if loading { NativeMessageNotice(text: "Загружаем сообщения…") }
                        if !loading, loadError == nil, messages.isEmpty {
                            NativeMessageNotice(text: "Здесь начинается ваш разговор.")
                        }
                        if hasOlder {
                            Button(loadingOlder ? "Загружаем…" : "Предыдущие сообщения", action: readOlder)
                                .buttonStyle(RollappPageActionStyle()).disabled(loadingOlder)
                        }
                        ForEach(Array(messages.enumerated()), id: \.element.id) { index, message in
                            VStack(spacing: RollappStyle.gap) {
                                if index == 0 || !Calendar.current.isDate(message.createdAt, inSameDayAs: messages[index - 1].createdAt) {
                                    Text(message.createdAt.formatted(.dateTime.day().month(.wide).locale(Locale(identifier: "ru_RU"))))
                                        .font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
                                }
                                bubble(message, width: max(0, (viewport.size.width - 32) * 0.88))
                            }
                            .id(message.id)
                        }
                        if let last = messages.last?.id {
                            GeometryReader { marker in
                                let end = marker.frame(in: .named("native-messenger-history")).maxY
                                Color.clear.preference(key: NativeMessageHistoryEndKey.self,
                                    value: .init(lastMessage: last, offset: end - viewport.size.height))
                            }
                            .frame(height: 1)
                            .id("chat-end")
                            .accessibilityHidden(true)
                        }
                    }
                    .scrollTargetLayout()
                    .padding(.horizontal, 16)
                }
                .scrollPosition(id: $firstVisibleMessage, anchor: .top)
                .coordinateSpace(name: "native-messenger-history")
                .rollappTransparentScrollEdge()
                .scrollDismissesKeyboard(.interactively)
                .accessibilityLabel("История сообщений")
                .onPreferenceChange(NativeMessageHistoryEndKey.self) { measuredEnd = $0 }
                .onChange(of: scrollRequest) { _, request in
                    switch request {
                    case .bottom:
                        scroll.scrollTo("chat-end", anchor: .bottom)
                    case let .restore(messageID): scroll.scrollTo(messageID, anchor: .top)
                    case nil: break
                    }
                    scrollRequest = nil
                }
            }
        }
    }

    private func bubble(_ message: NativeMessengerMessage, width: CGFloat) -> some View {
        let own = message.senderID == api.accountID
        return VStack(alignment: .trailing, spacing: 4) {
            Text(message.body)
                .textSelection(.enabled)
            Text(message.createdAt.formatted(.dateTime.hour().minute().locale(Locale(identifier: "ru_RU"))))
                .font(RollappStyle.font(13))
                .opacity(0.7)
        }
        .foregroundStyle(own ? RollappStyle.card : RollappStyle.foreground)
        .padding(.horizontal, 16)
        .padding(.vertical, 12)
        .background(own ? RollappStyle.primary : RollappStyle.secondary,
                    in: UnevenRoundedRectangle(topLeadingRadius: 20, bottomLeadingRadius: own ? 20 : 4,
                                               bottomTrailingRadius: own ? 4 : 20, topTrailingRadius: 20))
        .frame(maxWidth: width, alignment: own ? .trailing : .leading)
        .frame(maxWidth: .infinity, alignment: own ? .trailing : .leading)
        .accessibilityElement(children: .contain)
        .accessibilityLabel(own ? "Ваше сообщение" : "Сообщение от \(peer?.name ?? "собеседника")")
    }

    private var composer: some View {
        VStack(alignment: .leading, spacing: RollappStyle.gap) {
            if let sendError { NativeMessageNotice(text: sendError) }
            HStack(alignment: .bottom, spacing: RollappStyle.gap) {
                TextField("Напишите сообщение…", text: Binding(get: { draft.body }, set: { value in
                    let previous = draft.body
                    draft.edit(value)
                    if draft.body != previous { sendError = nil }
                }), axis: .vertical)
                .lineLimit(1...5)
                .padding(.horizontal, 12)
                .frame(minHeight: RollappStyle.control)
                .background(RollappStyle.card, in: RoundedRectangle(cornerRadius: 16))
                .focused($editing)
                .accessibilityIdentifier("messenger-draft")
                .disabled(sending || loading || peer == nil)
                .onKeyPress(keys: [.return], phases: .down) { press in
                    guard press.modifiers.contains(.control) else { return .ignored }
                    send()
                    return .handled
                }
                Button(action: send) { RollappControl(symbol: "arrow.up", prominent: true) }
                    .buttonStyle(.plain)
                    .accessibilityLabel(sending ? "Отправляем сообщение" : "Отправить сообщение")
                    .keyboardShortcut(.return, modifiers: .command)
                    .disabled(sending || loading || peer == nil || draft.body.trimmed.isEmpty)
            }
            Text("\(draft.body.utf16.count)/\(NativeMessengerDraft.maximumLength) · Ctrl/⌘ + Enter — отправить")
                .font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
        }
    }

    private func readRecent() async {
        var cursor = messages.last?.id
        do {
            repeat {
                let page = try await api.messages(id, cursor: cursor.map { .after($0) })
                try Task.checkCancellation()
                peer = page.peer
                if cursor == nil { hasOlder = page.hasMore }
                let shouldFollow = cursor == nil || atEnd
                merge(page.messages)
                if shouldFollow, !page.messages.isEmpty { scrollRequest = .bottom }
                loadError = nil
                loading = false
                guard let previous = cursor, page.hasMore, let next = page.messages.last?.id, next > previous else { break }
                cursor = next
            } while !Task.isCancelled
        } catch is CancellationError {
            return
        } catch {
            guard !Task.isCancelled else { return }
            loadError = error.localizedDescription
            loading = false
        }
    }

    private func readOlder() {
        guard !loadingOlder, let first = messages.first?.id else { return }
        loadingOlder = true
        Task {
            defer { loadingOlder = false }
            do {
                let older = try await api.messages(id, cursor: .before(first))
                guard visible else { return }
                let restore = firstVisibleMessage ?? first
                hasOlder = older.hasMore
                merge(older.messages)
                if !older.messages.isEmpty { scrollRequest = .restore(restore) }
                loadError = nil
            } catch {
                if visible { loadError = error.localizedDescription }
            }
        }
    }

    private func acknowledge() async {
        guard visible, atEnd, scenePhase == .active, !acknowledging,
              let messageID = messages.last?.id, messageID != acknowledged else { return }
        acknowledging = true
        defer { acknowledging = false }
        do {
            try await api.acknowledge(messageID, conversation: id)
            acknowledged = messageID
            if visible { refreshDirectory() }
        } catch {
            return
        }
    }

    private func send() {
        guard !sending, !loading, peer != nil, !draft.body.trimmed.isEmpty else { return }
        let body = draft.body
        let clientID = draft.clientID ?? UUID()
        draft.clientID = clientID
        sending = true
        sendError = nil
        Task {
            defer { sending = false }
            do {
                let message = try await api.send(body, clientID: clientID, to: id)
                guard visible else { return }
                if draft.clientID == clientID { draft = .init() }
                merge([message])
                scrollRequest = .bottom
                refreshDirectory()
            } catch {
                if visible { sendError = error.localizedDescription }
            }
        }
    }

    private func merge(_ incoming: [NativeMessengerMessage]) {
        guard !incoming.isEmpty else { return }
        var indexed = Dictionary(uniqueKeysWithValues: messages.map { ($0.id, $0) })
        for message in incoming { indexed[message.id] = message }
        messages = indexed.values.sorted { $0.id < $1.id }
    }
}
