import Foundation

struct NativePlanningNote: Decodable, Equatable, Identifiable {
    static let endpoint = "/api/planning/notes"
    static let untitled = "Без названия"

    let id: String
    let title: String
    let createdAt: String
    let updatedAt: String

    var date: Date? {
        Self.date(updatedAt) ?? Self.date(createdAt)
    }

    static func path(_ id: String) throws -> String {
        guard UUID(uuidString: id) != nil else { throw RollappAPIError.invalidResponse }
        return endpoint + "/" + id
    }

    private static func date(_ value: String) -> Date? {
        (try? Date.ISO8601FormatStyle(includingFractionalSeconds: true).parse(value)) ??
            (try? Date.ISO8601FormatStyle().parse(value))
    }
}

struct NativePlanningNoteDetail: Decodable {
    let id: String
    let title: String
    let content: String

    struct Response: Decodable {
        let note: NativePlanningNoteDetail
    }
}

struct NativePlanningNoteGroup: Codable, Equatable, Identifiable {
    let id: String
    var title: String
    var noteIds: [String]

    var countLabel: String {
        let count = noteIds.count
        let noun: String
        if (11...14).contains(count % 100) { noun = "заметок" }
        else {
            switch count % 10 {
            case 1: noun = "заметка"
            case 2...4: noun = "заметки"
            default: noun = "заметок"
            }
        }
        return "\(count) \(noun)"
    }
}

struct NativePlanningNoteLayout: Codable, Equatable {
    var revision: Int
    var groups: [NativePlanningNoteGroup]
    var order: [String]

    struct Response: Decodable {
        let layout: NativePlanningNoteLayout
    }
}

struct NativePlanningNoteLibrary: Decodable, Equatable {
    let notes: [NativePlanningNote]
    let layout: NativePlanningNoteLayout

    enum Item: Identifiable, Equatable {
        case note(NativePlanningNote), group(NativePlanningNoteGroup)

        var id: String {
            switch self {
            case let .note(note): note.id
            case let .group(group): group.id
            }
        }

        var title: String {
            switch self {
            case let .note(note): note.title
            case let .group(group): group.title
            }
        }

        var isGroup: Bool {
            if case .group = self { return true }
            return false
        }
    }

    enum Edit {
        case createGroup([String]), addNote(String, to: String), removeNote(String, from: String)
        case renameGroup(String, String), disbandGroup(String)
        case move(String, beside: String, after: Bool, group: String?)
    }

    init(notes: [NativePlanningNote], layout: NativePlanningNoteLayout) {
        var noteIDs = Set<String>()
        let locale = Locale(identifier: "ru_RU")
        self.notes = notes.filter { noteIDs.insert($0.id).inserted }
            .map { (note: $0, date: $0.date ?? .distantPast) }
            .sorted { lhs, rhs in
                if lhs.date != rhs.date { return lhs.date > rhs.date }
                return lhs.note.title.compare(rhs.note.title, locale: locale) == .orderedAscending
            }
            .map(\.note)
        var groupIDs = Set<String>()
        var grouped = Set<String>()
        let groups = layout.groups.compactMap { group -> NativePlanningNoteGroup? in
            guard !noteIDs.contains(group.id), groupIDs.insert(group.id).inserted else { return nil }
            let members = group.noteIds.filter { noteIDs.contains($0) && grouped.insert($0).inserted }
            guard !members.isEmpty else { return nil }
            return .init(id: group.id, title: group.title, noteIds: members)
        }
        let candidates = self.notes.filter { !grouped.contains($0.id) }.map(\.id) + groups.map(\.id)
        let visible = Set(candidates)
        var seen = Set<String>()
        let saved = layout.order.filter { visible.contains($0) && seen.insert($0).inserted }
        self.layout = .init(revision: layout.revision, groups: groups,
                            order: candidates.filter { !seen.contains($0) } + saved)
    }

    private enum CodingKeys: String, CodingKey { case notes, layout }

    init(from decoder: Decoder) throws {
        let values = try decoder.container(keyedBy: CodingKeys.self)
        try self.init(notes: values.decode([NativePlanningNote].self, forKey: .notes),
                      layout: values.decode(NativePlanningNoteLayout.self, forKey: .layout))
    }

    func items(in groupID: String?) -> [Item] {
        let notes = Dictionary(uniqueKeysWithValues: notes.map { ($0.id, Item.note($0)) })
        if let groupID {
            return group(id: groupID)?.noteIds.compactMap { notes[$0] } ?? []
        }
        let groups = Dictionary(uniqueKeysWithValues: layout.groups.map { ($0.id, Item.group($0)) })
        return layout.order.compactMap { notes[$0] ?? groups[$0] }
    }

    func group(id: String) -> NativePlanningNoteGroup? {
        layout.groups.first { $0.id == id }
    }

    func applying(_ edit: Edit) -> NativePlanningNoteLayout? {
        var next = layout
        let loose = Set(items(in: nil).compactMap { item in
            if case let .note(note) = item { return note.id }
            return nil
        })
        switch edit {
        case let .createGroup(ids):
            guard let first = ids.first, Set(ids).count == ids.count, Set(ids).isSubset(of: loose) else { return nil }
            let id = UUID().uuidString.lowercased()
            let members = Set(ids)
            next.groups.append(.init(id: id, title: "Новая группа", noteIds: ids))
            next.order = next.order.compactMap { $0 == first ? id : members.contains($0) ? nil : $0 }
        case let .addNote(id, groupID):
            guard loose.contains(id), let index = next.groups.firstIndex(where: { $0.id == groupID }) else { return nil }
            next.groups[index].noteIds.append(id)
            next.order.removeAll { $0 == id }
        case let .removeNote(id, groupID):
            guard let index = next.groups.firstIndex(where: { $0.id == groupID && $0.noteIds.contains(id) }) else { return nil }
            next.groups[index].noteIds.removeAll { $0 == id }
            if next.groups[index].noteIds.isEmpty {
                next.groups.remove(at: index)
                next.order = next.order.map { $0 == groupID ? id : $0 }
            } else if let destination = next.order.firstIndex(of: groupID) {
                next.order.insert(id, at: destination + 1)
            }
        case let .renameGroup(id, title):
            let clean = title.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !clean.isEmpty, clean.utf16.count <= 60,
                  let index = next.groups.firstIndex(where: { $0.id == id }) else { return nil }
            next.groups[index].title = clean
        case let .disbandGroup(id):
            guard let index = next.groups.firstIndex(where: { $0.id == id }) else { return nil }
            let members = next.groups.remove(at: index).noteIds
            next.order = next.order.flatMap { $0 == id ? members : [$0] }
        case let .move(id, target, after, groupID):
            if let groupID {
                guard let index = next.groups.firstIndex(where: { $0.id == groupID }),
                      let order = Self.move(id, beside: target, after: after, in: next.groups[index].noteIds) else { return nil }
                next.groups[index].noteIds = order
            } else {
                guard let order = Self.move(id, beside: target, after: after, in: next.order) else { return nil }
                next.order = order
            }
        }
        return next == layout ? nil : next
    }

    private static func move(_ id: String, beside target: String, after: Bool, in order: [String]) -> [String]? {
        guard id != target, order.contains(id) else { return nil }
        var moved = order.filter { $0 != id }
        guard let index = moved.firstIndex(of: target) else { return nil }
        moved.insert(id, at: index + (after ? 1 : 0))
        return moved
    }
}
