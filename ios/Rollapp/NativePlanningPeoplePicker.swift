import SwiftUI

struct NativePlanningPeoplePicker: View {
    enum Kind {
        case contact, attendee

        var title: String { self == .contact ? "Контакты встречи" : "Участники календаря" }
        var prompt: String { self == .contact ? "Найти контакт по имени или компании" : "Имя или @username" }
        var loading: String { self == .contact ? "Загружаем контакты…" : "Ищем пользователей…" }
        var empty: String { self == .contact ? "Контакты не найдены." : "Никого не нашли" }
        var unavailable: String { self == .contact ? "Недоступный контакт" : "Недоступный пользователь" }
        var limit: Int { self == .contact ? 50 : 20 }
        var limitMessage: String {
            self == .contact ? "Можно добавить до 50 контактов." : "Можно добавить до 20 участников."
        }
        var identifier: String { self == .contact ? "contact" : "attendee" }
        var detail: String {
            switch self {
            case .contact:
                "Описание и заметки встречи появятся в карточках выбранных контактов. Приглашения отправляются через «Участники календаря»."
            case .attendee:
                "После сохранения встреча появится в основном календаре выбранных пользователей. Для приглашения нужна дата."
            }
        }

        func term(_ text: String) -> String {
            let trimmed = text.trimmed
            switch self {
            case .contact: return String(trimmed.prefix(80))
            case .attendee: return String((trimmed.hasPrefix("@") ? String(trimmed.dropFirst()) : trimmed).lowercased().prefix(80))
            }
        }

        func subtitle(_ person: PlanningPerson) -> String? {
            self == .contact ? person.company?.nonempty : person.username?.nonempty.map { "@" + $0 }
        }
    }

    private struct Query: Equatable {
        let term: String
        let revision: Int
    }

    private enum Result {
        case rows([PlanningPerson])
        case error(String)
    }

    private struct SearchResponse {
        let query: Query
        let result: Result
    }

    @EnvironmentObject private var store: RollappStore
    let kind: Kind
    let accountID: String
    @Binding var selection: [String]
    let busy: Bool
    @State private var known: [String: PlanningPerson]
    @State private var search = ""
    @State private var response: SearchResponse?
    @State private var revision = 0

    init(kind: Kind, accountID: String, selection: Binding<[String]>, summaries: [PlanningPerson], busy: Bool) {
        self.kind = kind
        self.accountID = accountID
        _selection = selection
        self.busy = busy
        _known = State(initialValue: Dictionary(
            summaries.compactMap { person in person.id.map { ($0, person) } },
            uniquingKeysWith: { first, _ in first }))
    }

    private var atLimit: Bool { selection.count >= kind.limit }
    private var query: Query {
        .init(term: atLimit || busy ? "" : kind.term(search), revision: revision)
    }
    private var hasQuery: Bool { query.term.count >= (kind == .contact ? 1 : 2) }
    private var result: Result? { response?.query == query ? response?.result : nil }
    private var ownsSearch: Bool {
        guard case let .signedIn(account) = store.session else { return false }
        return account.id == accountID
    }

    var body: some View {
        Section {
            Text(kind.detail).font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
            ForEach(selection, id: \.self) { id in
                let name = known[id]?.name ?? kind.unavailable
                HStack(spacing: RollappStyle.gap) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(name).font(RollappStyle.font(18))
                        if let person = known[id], let secondary = kind.subtitle(person) {
                            Text(secondary).font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    Button("Убрать", role: .destructive) { selection.removeAll { $0 == id } }
                        .buttonStyle(RollappPageActionStyle())
                        .accessibilityLabel((kind == .contact ? "Убрать контакт " : "Убрать участника ") + name)
                        .accessibilityIdentifier("native-task-remove-\(kind.identifier)-\(id)")
                        .disabled(busy)
                }
            }
            TextField(kind.prompt, text: $search)
                .font(RollappStyle.font(18))
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .frame(minHeight: RollappStyle.control)
                .accessibilityLabel(kind.title)
                .accessibilityIdentifier("native-task-search-" + kind.identifier)
                .disabled(busy || atLimit)
            searchResults
        } header: {
            Text(kind.title)
        }
        .task(id: query) { await load(query) }
    }

    @ViewBuilder private var searchResults: some View {
        if atLimit {
            Text(kind.limitMessage).font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
        } else if hasQuery {
            switch result {
            case nil:
                ProgressView(kind.loading)
            case let .error(message):
                Text(message).font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
                Button("Повторить поиск") { revision += 1 }.buttonStyle(RollappPageActionStyle())
            case let .rows(people):
                let matches = people.filter {
                    guard let id = $0.id else { return false }
                    return !selection.contains(id) && (kind == .contact || id != accountID)
                }
                if matches.isEmpty {
                    Text(kind.empty).font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
                }
                ForEach(kind == .attendee ? Array(matches.prefix(8)) : matches) { person in
                    if let id = person.id {
                        Button {
                            guard !busy, !atLimit, !selection.contains(id) else { return }
                            known[id] = person
                            selection.append(id)
                            search = ""
                        } label: {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(person.name).font(RollappStyle.font(18))
                                if let secondary = kind.subtitle(person) {
                                    Text(secondary).font(RollappStyle.font(13)).foregroundStyle(RollappStyle.muted)
                                }
                            }
                            .frame(maxWidth: .infinity, minHeight: RollappStyle.control, alignment: .leading)
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .accessibilityIdentifier("native-task-add-\(kind.identifier)-\(id)")
                    }
                }
            }
        }
    }

    private func load(_ requested: Query) async {
        guard requested == query, hasQuery else { return }
        do {
            try await Task.sleep(for: .milliseconds(kind == .contact ? 300 : 250))
            let people = try await lookup(requested.term)
            guard !Task.isCancelled, requested == query, ownsSearch else { return }
            var seen = Set<String>()
            let unique = people.filter { person in
                guard let id = person.id?.nonempty else { return false }
                return seen.insert(id).inserted
            }
            response = .init(query: requested, result: .rows(unique))
        } catch is CancellationError {
            return
        } catch {
            guard !Task.isCancelled, requested == query, ownsSearch else { return }
            response = .init(query: requested, result: .error(error.localizedDescription))
        }
    }

    private func lookup(_ term: String) async throws -> [PlanningPerson] {
        if kind == .attendee {
            let people = try await store.people(scope: .discover, search: term, expectedAccountID: accountID)
            return people.map { .init(id: $0.id, name: $0.name, company: nil, username: $0.username) }
        }
        struct Contacts: Decodable { let contacts: [PlanningPerson] }
        var route = URLComponents()
        route.path = "/api/contacts"
        route.queryItems = [.init(name: "search", value: term)]
        route.percentEncodedQuery = route.percentEncodedQuery?.replacingOccurrences(of: "+", with: "%2B")
        guard let path = route.string else { throw RollappAPIError.invalidResponse }
        let data = try await store.nativeData(path: path, expectedAccountID: accountID)
        return try JSONDecoder().decode(Contacts.self, from: data).contacts
    }
}
