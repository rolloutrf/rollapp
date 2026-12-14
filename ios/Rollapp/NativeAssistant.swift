import Foundation
import SwiftUI

// Each confirmation covers a single request. A retry or a change of input
// must never inherit another conversation's permission.
enum NativeAssistantDisclosure: String, Identifiable {
    case conversation, note, revision
    var id: String { rawValue }

    var message: String {
        let scope: String
        switch self {
        case .conversation:
            scope = "Ваше сообщение, до восьми предыдущих сообщений и часть незавершённых планов могут попасть в запрос. Для сортировки используются названия желаний и списков, для поиска товаров запрос могут получить магазины."
        case .note:
            scope = "Для подготовки задач Rollapp передаст название и текст этой заметки."
        case .revision:
            scope = "Для уточнения Rollapp передаст инструкцию и все строки черновика, включая неотмеченные задачи."
        }
        return scope + " Запрос обработает модель в Yandex Cloud или поставщик модели через OpenRouter."
    }
}

extension View {
    func assistantConfirmation(_ pending: Binding<NativeAssistantDisclosure?>,
                               confirm: @escaping (NativeAssistantDisclosure) -> Void) -> some View {
        alert(item: pending) { request in
            Alert(title: Text("Передать данные Ассистенту?"), message: Text(request.message),
                  primaryButton: .default(Text("Разрешить и отправить")) { confirm(request) },
                  secondaryButton: .cancel(Text("Отмена")))
        }
    }
}

struct NativeAssistantPresets: Decodable {
    struct Group: Decodable, Identifiable {
        let id: String?
        let label: String
        let items: [Preset]
    }

    struct Preset: Decodable, Identifiable {
        let id: String
        let label: String
        let prompt: String
    }

    let groups: [Group]
    let sphereGroups: [Group]
    let noteGroup: Group
    let productExample: String

    static let bundled: Self? = {
        guard let url = Bundle.main.url(forResource: "assistant-presets", withExtension: "json"),
              let data = try? Data(contentsOf: url) else { return nil }
        return try? JSONDecoder().decode(Self.self, from: data)
    }()

    static func available(for account: RollappAccount, noteID: String?) -> [Group] {
        guard let bundled else { return [] }
        return bundled.groups + (noteID == nil ? [] : [bundled.noteGroup]) +
            bundled.sphereGroups.filter { $0.id.map(account.canOpenSphere) == true }
    }

    static var notePrompt: String { bundled?.noteGroup.items.first?.prompt ?? "Выдели задачи из открытой заметки" }
}

enum NativeAssistantSection {
    case todo, calendar, kanban, notes, wishlist
    case sphere(NativeSphere, NativeSphereTab?)

    init?(_ key: String, account: RollappAccount) {
        switch key {
        case "todo": self = .todo
        case "calendar": self = .calendar
        case "kanban": self = .kanban
        case "notes": self = .notes
        case "wishlist": self = .wishlist
        default:
            let parts = key.split(separator: ":", maxSplits: 1, omittingEmptySubsequences: false)
            guard let parent = parts.first,
                  let sphere = [NativeSphere.identity, .health, .education, .career].first(where: { $0.id == parent }),
                  account.canOpenSphere(sphere.id) else { return nil }
            if parts.count == 2 {
                guard let tab = sphere.tabs.first(where: { $0.id == parts[1] }) else { return nil }
                self = .sphere(sphere, tab)
            } else { self = .sphere(sphere, nil) }
        }
    }

    var title: String {
        switch self {
        case .todo: "To Do"
        case .calendar: "Календарь"
        case .kanban: "Kanban-доска"
        case .notes: "Заметки"
        case .wishlist: "Вишлист"
        case let .sphere(sphere, tab): tab?.title ?? sphere.rawValue
        }
    }
}

struct NativeAssistantTaskDraft: Decodable {
    let title: String
    let description: String
    let dueOn: String
    let startTime: String?
    let durationMinutes: Int?

    var day: String { dueOn.isEmpty ? PlanningDateKey.string(Date()) : dueOn }

    func valid(event: Bool) -> Bool {
        guard title.nonempty != nil, title.utf16.count <= 200, description.utf16.count <= 3_000,
              dueOn.isEmpty || PlanningDateKey.date(dueOn) != nil else { return false }
        guard event else { return startTime == nil && durationMinutes == nil }
        guard !dueOn.isEmpty, let startTime, let minute = PlanningDateKey.minutes(startTime),
              let durationMinutes else { return false }
        return durationMinutes >= 15 && durationMinutes <= 1440 - minute
    }
}

struct NativeAssistantWishDraft: Decodable {
    let title: String
    let description: String
    let url: String
    let price: Double?
    let currency: String
    let listName: String?
    let imageUrl: String?
    let searchResult: Bool?

    var valid: Bool {
        (title.nonempty != nil || url.nonempty != nil) && title.utf16.count <= 160 && description.utf16.count <= 1_000 &&
            ["RUB", "USD", "EUR", "KZT", "BYN"].contains(currency) &&
            (price.map { (0...999_999_999).contains($0) } ?? true) &&
            (url.isEmpty || (url.utf16.count <= 2_000 && RollappURL.link(url, allowHTTP: true) != nil))
    }
}

struct NativeAssistantNoteDraft: Decodable, Identifiable {
    let id = UUID()
    let title: String
    let content: String

    private enum CodingKeys: String, CodingKey { case title, content }

    var valid: Bool {
        title.nonempty != nil && title.utf16.count <= 200 && content.nonempty != nil && content.utf16.count <= 5_000
    }
}

struct NativeAssistantWishSort: Decodable {
    struct Item: Decodable, Identifiable {
        let id: String
        let title: String
        let listId: String?
    }

    struct List: Decodable, Identifiable {
        let id: String
        let title: String
        let privacy: String

        var label: String {
            switch privacy {
            case "private": title + " · закрытый"
            case "followers": title + " · для подписчиков"
            case "link": title + " · по ссылке"
            default: title
            }
        }
    }

    let items: [Item]
    let lists: [List]
    let hasMore: Bool

    var valid: Bool {
        let ids = Set(lists.map(\.id))
        return (1...10).contains(items.count) && Set(items.map(\.id)).count == items.count &&
            !lists.isEmpty && ids.count == lists.count &&
            lists.allSatisfy { !$0.id.isEmpty && ["public", "private", "followers", "link"].contains($0.privacy) } &&
            items.allSatisfy { !$0.id.isEmpty && ($0.listId.map(ids.contains) ?? true) }
    }

    struct Review {
        struct Choice {
            var listID: String?
            var checked: Bool
        }

        var rows: [String: Choice]?
        var saving = false
        var moved: Int?
        var error: String?

        mutating func stage(_ items: [Item]) {
            guard rows == nil else { return }
            rows = Dictionary(uniqueKeysWithValues: items.map {
                ($0.id, .init(listID: $0.listId, checked: $0.listId != nil))
            })
        }
    }
}

enum NativeAssistantDestination {
    case section(NativeAssistantSection)
    case task(NativeAssistantTaskDraft, event: Bool)
    case note(NativeAssistantNoteDraft)
    case noteSource(String)
    case wish(NativeAssistantWishDraft)
}

struct NativeAssistantAction: Decodable, Identifiable {
    enum Content {
        case section(String)
        case task(NativeAssistantTaskDraft, event: Bool)
        case note(NativeAssistantNoteDraft)
        case wish(NativeAssistantWishDraft)
        case sort(NativeAssistantWishSort)
        case noteTasks(NativeNoteTasksScreen.Review)
    }

    let id = UUID()
    let content: Content?

    private enum CodingKeys: String, CodingKey { case type, value }
    private struct Section: Decodable { let section: String }

    init(from decoder: Decoder) throws {
        guard let fields = try? decoder.container(keyedBy: CodingKeys.self),
              let type = try? fields.decode(String.self, forKey: .type) else {
            content = nil
            return
        }
        switch type {
        case "open_section":
            content = (try? fields.decode(Section.self, forKey: .value)).map { .section($0.section) }
        case "draft_task", "draft_event":
            let event = type == "draft_event"
            let task = try? fields.decode(NativeAssistantTaskDraft.self, forKey: .value)
            content = task.flatMap { $0.valid(event: event) ? .task($0, event: event) : nil }
        case "draft_note":
            let note = try? fields.decode(NativeAssistantNoteDraft.self, forKey: .value)
            content = note.flatMap { $0.valid ? .note($0) : nil }
        case "draft_wish":
            let wish = try? fields.decode(NativeAssistantWishDraft.self, forKey: .value)
            content = wish.flatMap { $0.valid ? .wish($0) : nil }
        case "review_wish_sort":
            let sort = try? fields.decode(NativeAssistantWishSort.self, forKey: .value)
            content = sort.flatMap { $0.valid ? .sort($0) : nil }
        case "review_note_tasks":
            let review = try? fields.decode(NativeNoteTasksScreen.Review.self, forKey: .value)
            content = review.flatMap { $0.valid ? .noteTasks($0) : nil }
        default:
            content = nil
        }
    }
}

@MainActor
final class NativeAssistantWorkspace: ObservableObject {
    struct Message: Identifiable {
        enum Role: String { case user, assistant }
        let id = UUID()
        let role: Role
        let content: String
        var actions: [NativeAssistantAction] = []
    }

    struct Chat: Identifiable {
        let id = UUID()
        var title: String
        var messages: [Message] = []
        var draft = NativeMessengerDraft()
        var noteID: String?
        var submittedNoteID: String? { draft.body.trimmed == NativeAssistantPresets.notePrompt ? noteID : nil }
        var pending = false
        var error: String?
        var hasNewReply = false

        var hasContent: Bool { !messages.isEmpty || !draft.body.trimmed.isEmpty || pending || error != nil }

        var preview: String? {
            if pending { return "Готовится ответ" }
            if hasNewReply { return "Новый ответ" }
            if error != nil { return "Ошибка отправки" }
            return draft.body.trimmed.isEmpty ? messages.last?.content : "Черновик: " + draft.body
        }
    }

    private struct Reply: Decodable {
        let reply: String
        let actions: [NativeAssistantAction]?
    }

    @Published private(set) var chats: [Chat] = []
    @Published private(set) var selectedID: UUID?
    @Published private(set) var sorts: [UUID: NativeAssistantWishSort.Review] = [:]
    @Published private(set) var noteReviews: [String: NativeNoteTasksScreen.Snapshot] = [:]
    private var visible = false
    private var nextNumber = 1
    private var requests: [UUID: Task<Void, Never>] = [:]

    deinit { for request in requests.values { request.cancel() } }

    var selected: Chat? { chats.first { $0.id == selectedID } }

    func opened() {
        visible = true
        selectedID = nil
    }

    func closed() {
        visible = false
    }

    func resumed() { visible = true }

    func list() { selectedID = nil }

    func select(_ id: UUID) {
        selectedID = id
        update(id) { $0.hasNewReply = false }
    }

    func create(noteID: String? = nil, prompt: String = "") {
        var room = Chat(title: "Чат \(nextNumber)")
        if prompt.isEmpty, let blank = chats.first(where: { !$0.hasContent }) {
            room = blank
        } else { nextNumber += 1 }
        room.draft.edit(prompt)
        room.noteID = noteID
        chats = [room] + chats.filter(\.hasContent)
        select(room.id)
    }

    func setDraft(_ text: String, chat id: UUID, noteID: String? = nil) {
        update(id) {
            guard !$0.pending, $0.draft.body != text else { return }
            $0.draft.edit(text)
            $0.noteID = noteID
        }
    }

    func send(chat id: UUID, store: RollappStore, accountID: String) {
        guard let chat = chats.first(where: { $0.id == id }), requests[id] == nil,
              let content = chat.draft.body.trimmed.nonempty else { return }
        let noteID = chat.submittedNoteID
        var messages = chat.messages.suffix(8).map { ["role": $0.role.rawValue, "content": $0.content] }
        messages.append(["role": "user", "content": content])
        var payload: [String: Any] = [
            "messages": messages, "includePlanning": noteID == nil, "timeZone": TimeZone.current.identifier,
        ]
        if let noteID {
            payload["noteId"] = noteID
            // Note extraction uses the note alone. Keep unrelated chat history on device.
            payload["messages"] = [["role": "user", "content": content]]
        }
        update(id) {
            if $0.messages.isEmpty {
                let title = content.split(whereSeparator: \.isWhitespace).joined(separator: " ")
                $0.title = title.count > 64 ? String(title.prefix(63)) + "…" : title
            }
            $0.pending = true
            $0.error = nil
        }
        requests[id] = Task { [weak self] in
            defer { self?.requests[id] = nil }
            do {
                let data = try await store.nativeAssistantReply(payload, accountID: accountID)
                let reply = try JSONDecoder().decode(Reply.self, from: data)
                guard let result = reply.reply.trimmed.nonempty else {
                    throw RollappAPIError.response(502, "Ассистент не вернул ответ.")
                }
                try Task.checkCancellation()
                guard let self else { return }
                let unread = !visible || selectedID != id
                update(id) {
                    $0.messages.append(.init(role: .user, content: content))
                    $0.messages.append(.init(role: .assistant, content: result,
                                             actions: (reply.actions ?? []).filter { $0.content != nil }))
                    $0.pending = false
                    $0.hasNewReply = unread
                    $0.draft = .init()
                    $0.noteID = nil
                }
            } catch {
                guard !Task.isCancelled, !(error is CancellationError) else { return }
                self?.update(id) {
                    $0.pending = false
                    $0.error = error.localizedDescription
                }
            }
        }
    }

    func setSort(_ value: NativeAssistantWishSort.Review, id: UUID) { sorts[id] = value }
    func saveNoteReview(_ value: NativeNoteTasksScreen.Snapshot, id: String) { noteReviews[id] = value }

    private func update(_ id: UUID, _ change: (inout Chat) -> Void) {
        guard let index = chats.firstIndex(where: { $0.id == id }) else { return }
        change(&chats[index])
    }
}
