import SwiftUI

private enum NativeStructuredDocument {
    static func lines(_ value: Any?, level: Int = 0, label: String? = nil) -> [NativeStructuredLine] {
        guard let value, !(value is NSNull) else { return [] }
        if let dictionary = value as? [String: Any] {
            return dictionary.keys.sorted().flatMap { key in
                lines(dictionary[key], level: level, label: humanize(key))
            }
        }
        if let array = value as? [Any] {
            if array.allSatisfy({ $0 is String }) {
                let joined = array.compactMap { $0 as? String }.joined(separator: " · ")
                return [.init(title: label ?? "Значения", value: joined, level: level)]
            }
            return array.enumerated().flatMap { index, item in
                let itemTitle = (item as? [String: Any]).flatMap {
                    ($0["title"] as? String)?.nonempty ?? ($0["name"] as? String)?.nonempty ?? ($0["label"] as? String)?.nonempty
                } ?? "Запись \(index + 1)"
                return [.init(title: itemTitle, value: nil, level: level)]
                    + lines(item, level: level + 1)
            }
        }
        let rendered: String
        if let string = value as? String { rendered = string }
        else if let boolean = value as? Bool { rendered = boolean ? "Да" : "Нет" }
        else { rendered = String(describing: value) }
        guard !rendered.trimmed.isEmpty else { return [] }
        return [.init(title: label ?? "Значение", value: rendered, level: level)]
    }

    private static func humanize(_ key: String) -> String {
        let spaced = key.replacingOccurrences(of: "([a-zа-я0-9])([A-ZА-Я])", with: "$1 $2",
                                               options: .regularExpression)
            .replacingOccurrences(of: "_", with: " ")
        return spaced.prefix(1).uppercased() + spaced.dropFirst()
    }
}

enum NativeDocumentKind: Equatable {
    case markdown, fourQuestions, structured
}

private struct NativeStructuredLine: Identifiable {
    let id = UUID()
    let title: String
    let value: String?
    let level: Int
}

struct NativeDocumentScreen: View {
    @EnvironmentObject private var store: RollappStore
    @Environment(\.rollappBusinessGrant) private var grant
    let title: String
    let endpoint: String
    let kind: NativeDocumentKind

    @State private var state = LoadState.loading
    @State private var linkDestination: NativeDocumentDestination?

    private enum LoadState {
        case loading, editing(NativeDocumentDraft, NativeDocumentDraft.Source), reading(NativeDocumentContent)
        case structured([NativeStructuredLine]), failed(String)
    }

    private var plainQuote: Bool { endpoint.hasSuffix("/theses") || endpoint.hasSuffix("/principles") }
    private var editorTitle: String { endpoint == "/api/career/content/development" ? "Индивидуальный план развития" : title }

    init(title: String, endpoint: String, kind: NativeDocumentKind) {
        self.title = title
        self.endpoint = endpoint
        self.kind = kind
    }

    var body: some View {
        Group {
            switch state {
            case .loading:
                RollappScopeScroll { ProgressView("Загружаем документ…") }
            case let .failed(message):
                RollappScopeScroll {
                    ContentUnavailableView {
                        Label("Документ недоступен", systemImage: "wifi.exclamationmark")
                    } description: {
                        Text(message)
                    } actions: {
                        Button("Повторить") { Task { await load() } }
                    }
                }
            case let .editing(draft, source):
                NativeEditableDocument(title: editorTitle, plainQuote: plainQuote,
                    draft: draft, destination: resolveDestination,
                    uploadImage: { [store] file in try await store.uploadDocumentImage(file, source: source) },
                    canAppendQuestion: {
                        guard endpoint == "/api/career/content/about", grant == nil,
                              case let .signedIn(active) = store.session else { return false }
                        return active.id == source.accountID
                    },
                    save: { [store] content, source in try await store.saveDocument(content, source: source) })
            case let .reading(document):
                RollappScopeScroll {
                    Group {
                        if endpoint == "/api/career/content/domain", case let .markdown(text) = document, text.trimmed.isEmpty {
                            RollappEmptyState(symbol: "doc.text", title: "Раздел пока пуст",
                                message: "Здесь появится текст, когда владелец его добавит.")
                        } else {
                            NativeDocumentText(title: editorTitle, content: document, plainQuote: plainQuote,
                                editable: false, destination: resolveDestination)
                        }
                    }
                    .frame(maxWidth: 720, alignment: .leading).padding(16).frame(maxWidth: .infinity)
                }
                .refreshable { await load() }
            case let .structured(lines):
                structured(lines)
            }
        }
        .background(RollappStyle.background.ignoresSafeArea())
        .foregroundStyle(RollappStyle.foreground)
        .navigationTitle(title)
        .navigationBarTitleDisplayMode(.inline)
        .task(id: grant) { await load() }
        .modifier(NativeDocumentDestinationPresenter(destination: $linkDestination))
    }

    private func resolveDestination(_ address: String) -> (() -> Void)? {
        guard let destination = NativeDocumentDestination(address) else { return nil }
        return { linkDestination = destination }
    }

    private func load() async {
        let grant = grant
        state = .loading
        do {
            guard case let .signedIn(account) = store.session else { throw RollappAPIError.signedOut }
            let source = NativeDocumentDraft.Source(accountID: account.id, path: endpoint)
            let data = try await store.nativeData(path: grant?.scopedPath(endpoint) ?? endpoint)
            try Task.checkCancellation()
            guard case let .signedIn(active) = store.session, active.id == account.id else { return }
            guard let response = try JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let content = response["content"] else { throw RollappAPIError.invalidResponse }

            let document: NativeDocumentContent
            switch kind {
            case .markdown:
                guard let text = content as? String ?? (content is NSNull ? "" : nil) else {
                    throw RollappAPIError.invalidResponse
                }
                document = .markdown(text)
            case .fourQuestions:
                if content is NSNull {
                    document = .answers(NativeDocumentContent.questionTitles.map { _ in [] })
                } else {
                    guard let questions = (content as? [String: Any])?["questions"] as? [[String: Any]],
                          questions.count == NativeDocumentContent.questionTitles.count else {
                        throw RollappAPIError.invalidResponse
                    }
                    let answers = questions.compactMap { $0["paragraphs"] as? [String] }
                    guard answers.count == questions.count else { throw RollappAPIError.invalidResponse }
                    document = .answers(answers)
                }
            case .structured:
                guard let text = content as? String else {
                    state = .structured(NativeStructuredDocument.lines(content))
                    return
                }
                document = .markdown(text)
            }
            if grant != nil {
                state = .reading(document)
            } else {
                state = .editing(store.documentDraft(document, source: source), source)
            }
        } catch is CancellationError {
            return
        } catch {
            guard !Task.isCancelled else { return }
            state = .failed(error.localizedDescription)
        }
    }

    private func structured(_ structured: [NativeStructuredLine]) -> some View {
        RollappScopeScroll {
            LazyVStack(alignment: .leading, spacing: 12) {
                if structured.isEmpty {
                    ContentUnavailableView("Здесь пока ничего нет", systemImage: "doc.text")
                        .frame(maxWidth: .infinity).padding(.vertical, 48)
                } else {
                    ForEach(structured) { line in
                        VStack(alignment: .leading, spacing: 4) {
                            Text(line.title).font(RollappStyle.font(line.level == 0 ? 20 : 16,
                                                                  weight: line.level == 0 ? 600 : 500))
                            if let value = line.value?.nonempty {
                                Text(value).font(RollappStyle.font(18)).lineSpacing(5)
                                    .foregroundStyle(line.level == 0 ? RollappStyle.foreground : RollappStyle.muted)
                                    .textSelection(.enabled)
                            }
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(16)
                        .padding(.leading, CGFloat(line.level) * 8)
                        .background(RollappStyle.card, in: RoundedRectangle(cornerRadius: 16))
                        .overlay(RoundedRectangle(cornerRadius: 16).strokeBorder(RollappStyle.border))
                    }
                }
            }
            .frame(maxWidth: 720, alignment: .leading)
            .padding(16)
            .frame(maxWidth: .infinity)
        }
    }
}

enum NativePublicWishlistTarget: Hashable {
    case list(String), wish(String)

    var missingTitle: String {
        switch self {
        case .list: "Список не найден"
        case .wish: "Желание не найдено"
        }
    }
}

enum NativeDocumentDestination: Identifiable, Hashable {
    case profile(String, WishSpace, publication: WishlistSection? = nil, target: NativePublicWishlistTarget? = nil)
    case booking(String, UUID?)
    case sharedWishlist(NativeSharedWishlistRoute)
    case platform(NativePlatformRoute)

    var id: Self { self }

    @ViewBuilder func screen(returnLabel: String, close: @escaping () -> Void,
                             onShellAction: ((RollappShellAction) -> Void)?) -> some View {
        switch self {
        case let .profile(address, space, publication, target):
            NavigationStack {
                PublicWishlistScreen(address: address, initialSpace: space, initialPublication: publication,
                                     initialTarget: target, close: close, returnLabel: returnLabel,
                                     onShellAction: onShellAction)
            }
        case let .booking(address, slot):
            NativeBookingCalendarScreen(address: address, initialSlotID: slot)
        case let .sharedWishlist(route):
            NativeSharedWishlistScreen(route: route, onShellAction: onShellAction).id(route)
        case let .platform(route):
            NativePlatformRouteScreen(route: route, returnLabel: returnLabel, onShellAction: onShellAction ?? { _ in })
        }
    }

    var usesFullScreen: Bool {
        switch self {
        case .platform, .sharedWishlist, .profile: true
        case .booking: false
        }
    }

    var requiresSignIn: Bool {
        switch self {
        case .sharedWishlist: false
        case let .profile(_, _, publication, _): publication != nil
        case .platform, .booking: true
        }
    }

    // This set follows server/modules/profile/profile-paths.js.
    private static let reserved = Set(["api", "app", "login", "register", "forgot-password", "reset-password",
                                       "ideas", "s", "u", "users", "assets", "art", "avatars",
                                       "приложение", "вход", "регистрация", "восстановление-пароля", "новый-пароль",
                                       "идеи", "поделиться", "вишлист", "идентичность", "здоровье", "карьера", "образование",
                                       "дела", "календарь", "канбан", "заметки", "планирование", "личные-заметки",
                                       "роллы", "номер-участника", "доступ", "друзья", "сообщения", "помощник", "настройки"])

    init?(_ address: String) {
        guard NativeProseLink.isAllowed(address),
              let url = URL(string: address, relativeTo: RollappURL.origin)?.absoluteURL,
              let components = URLComponents(url: url, resolvingAgainstBaseURL: false),
              components.fragment == nil else { return nil }
        if let route = NativeSharedWishlistRoute(components) {
            self = .sharedWishlist(route)
            return
        }
        if let route = NativePlatformRoute(components) {
            self = .platform(route)
            return
        }
        guard RollappURL.isFirstParty(url) else { return nil }
        var path = components.percentEncodedPath.split(separator: "/", omittingEmptySubsequences: false)
        if path.last?.isEmpty == true { path.removeLast() }
        guard path.count >= 2, path[0].isEmpty else { return nil }
        let offset = ["u", "users"].contains(path[1]) ? 2 : 1
        guard path.count > offset,
              let username = path[offset].removingPercentEncoding?.precomposedStringWithCanonicalMapping.lowercased(),
              username.range(of: #"\A[a-zа-яё0-9-]{1,80}\z"#, options: .regularExpression) != nil,
              !Self.reserved.contains(username) else { return nil }
        let segments = path.dropFirst(offset + 1).compactMap { $0.removingPercentEncoding }
        guard segments.count == path.count - offset - 1 else { return nil }
        let query = components.queryItems ?? []
        let kind = segments.first?.lowercased()
        if segments.count == 2, ["calendar", "календарь"].contains(kind ?? ""),
           ["book", "запись"].contains(segments[1].lowercased()) {
            if query.isEmpty {
                self = .booking(username, nil)
            } else {
                guard query.count == 1, ["slot", "время"].contains(query[0].name),
                      let slot = query[0].value.flatMap(UUID.init(uuidString:)) else { return nil }
                self = .booking(username, slot)
            }
            return
        }
        guard query.count <= 1 else { return nil }
        var space: WishSpace = .products
        if let tab = query.first {
            guard ["tab", "раздел"].contains(tab.name), let requested = tab.value.flatMap(NativePlatformRoute.wishlistSpace)
            else { return nil }
            space = requested
        }
        switch segments.count {
        case 0:
            self = .profile(username, space)
        case 1:
            switch kind {
            case "calendar", "календарь": self = .profile(username, space, publication: .calendar)
            case "announcements", "публикации": self = .profile(username, space, publication: .announcements)
            default:
                guard let desired = kind.flatMap(NativePlatformRoute.wishlistSpace) else { return nil }
                self = .profile(username, desired)
            }
        case 2:
            let id = segments[1]
            guard NativeSharedWishlistRoute.isSegment(id) else { return nil }
            switch kind {
            case "lists", "списки": self = .profile(username, space, target: .list(id))
            case "wishes", "желания": self = .profile(username, space, target: .wish(id))
            default: return nil
            }
        default:
            return nil
        }
    }
}

struct NativeDocumentDestinationPresenter: ViewModifier {
    @Environment(\.rollappShellNavigation) private var navigate
    @Binding var destination: NativeDocumentDestination?
    var returnLabel = "Назад к документу"
    @State private var pendingAction: RollappShellAction?

    func body(content: Content) -> some View {
        content
            .sheet(item: binding(fullScreen: false)) { route in
                route.screen(returnLabel: returnLabel, close: { destination = nil }, onShellAction: nil)
            }
            .fullScreenCover(item: binding(fullScreen: true), onDismiss: finishAction) { route in
                route.screen(returnLabel: returnLabel, close: { destination = nil },
                             onShellAction: navigation(for: route))
            }
    }

    private func navigation(for route: NativeDocumentDestination) -> ((RollappShellAction) -> Void)? {
        if case .platform = route { return queueAction }
        return navigate == nil ? nil : queueAction
    }

    private func queueAction(_ action: RollappShellAction) {
        pendingAction = action
        destination = nil
    }

    private func binding(fullScreen: Bool) -> Binding<NativeDocumentDestination?> {
        Binding(
            get: { destination?.usesFullScreen == fullScreen ? destination : nil },
            set: { updated in
                guard destination?.usesFullScreen == fullScreen else { return }
                destination = updated
            }
        )
    }

    private func finishAction() {
        guard let pendingAction else { return }
        self.pendingAction = nil
        navigate?(pendingAction)
    }
}

struct NativeEditableDocument: View {
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.rollappCollectionAddAction) private var addAction
    @ObservedObject var draft: NativeDocumentDraft
    @State private var questionRequest: UUID?
    let title: String
    let plainQuote: Bool
    let destination: (String) -> (() -> Void)?
    let uploadImage: NativeProseImageUpload?
    let canAppendQuestion: () -> Bool
    let save: NativeDocumentDraft.Save

    init(title: String, plainQuote: Bool, draft: NativeDocumentDraft,
         destination: @escaping (String) -> (() -> Void)? = { _ in nil },
         uploadImage: NativeProseImageUpload? = nil, canAppendQuestion: @escaping () -> Bool = { false },
         save: @escaping NativeDocumentDraft.Save) {
        self.title = title
        self.plainQuote = plainQuote
        self.draft = draft
        self.destination = destination
        self.uploadImage = uploadImage
        self.canAppendQuestion = canAppendQuestion
        self.save = save
    }

    var body: some View {
        RollappScopeScroll {
            VStack(alignment: .leading, spacing: 24) {
                NativeDocumentText(title: title, content: draft.content, plainQuote: plainQuote, editable: true,
                    destination: destination, uploadImage: uploadImage,
                    requestedQuestion: questionRequest, canAppendQuestion: canAppendQuestion,
                    changeParagraph: { draft.changeMarkdown($0, save: save) },
                    changeAnswer: { draft.changeAnswer($0, index: $1, save: save) }, ended: flush)
                NativeDocumentSaveFeedback(status: draft.status) { draft.flush(force: true, save: save) }
            }
            .frame(maxWidth: 720, alignment: .leading)
            .padding(16)
            .frame(maxWidth: .infinity)
        }
        .scrollDismissesKeyboard(.interactively)
        .preference(key: RollappCollectionAddAvailableKey.self, value: addAction != nil && canAppendQuestion())
        .onChange(of: addAction?.wrappedValue) { _, action in
            guard action == .record, canAppendQuestion() else { return }
            addAction?.wrappedValue = nil
            questionRequest = UUID()
        }
        .onChange(of: scenePhase) { if scenePhase != .active { flush() } }
        .onDisappear(perform: flush)
    }

    private func flush() { draft.flush(save: save) }
}

struct NativeDocumentSaveFeedback: View {
    let status: NativeDocumentDraft.Status
    let retry: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            switch status {
            case .saved: Text("Все изменения сохранены")
            case .pending: Text("Есть изменения…")
            case .saving: Text("Сохраняем…")
            case let .failed(message):
                Text(message)
                Button("Повторить сохранение", action: retry)
                    .buttonStyle(RollappPageActionStyle())
            }
        }
        .font(RollappStyle.font(13))
        .foregroundStyle(RollappStyle.muted)
        .accessibilityIdentifier("native-document-save-status")
    }

}

private struct NativeDocumentText: View {
    let title: String
    let content: NativeDocumentContent
    let plainQuote: Bool
    let editable: Bool
    let destination: (String) -> (() -> Void)?
    var uploadImage: NativeProseImageUpload?
    var requestedQuestion: UUID?
    var canAppendQuestion: () -> Bool = { false }
    var changeParagraph: (String) -> Void = { _ in }
    var changeAnswer: (String, Int) -> Void = { _, _ in }
    var ended: () -> Void = {}

    var body: some View {
        switch content {
        case let .markdown(text):
            NativeProseEditor(source: text, label: title, plainQuote: plainQuote, editable: editable,
                requestedQuestion: requestedQuestion, canAppendQuestion: canAppendQuestion,
                destination: destination, uploadImage: uploadImage, changed: changeParagraph, ended: ended)
        case .answers:
            VStack(alignment: .leading, spacing: 24) {
                ForEach(Array(NativeDocumentContent.questionTitles.enumerated()), id: \.offset) { index, title in
                    VStack(alignment: .leading, spacing: 8) {
                        Text(title).font(RollappStyle.font(24, weight: 600))
                            .accessibilityAddTraits(.isHeader)
                        NativeProseEditor(source: content[answer: index], label: "Ответ на вопрос: \(title)",
                            placeholder: "Напишите свой ответ…", editable: editable,
                            destination: destination, uploadImage: uploadImage,
                            changed: { changeAnswer($0, index) }, ended: ended)
                    }
                }
            }
        case let .note(_, markdown):
            NativeProseEditor(source: markdown, label: title, plainQuote: plainQuote, editable: editable,
                destination: destination, uploadImage: uploadImage, changed: changeParagraph, ended: ended)
        }
    }
}
