import Foundation

struct NativeMessengerParticipant: Decodable, Identifiable {
    let id: String
    let name: String
    let username: String
    let avatarUrl: String?
}

struct NativeMessengerConversation: Decodable, Identifiable {
    let id: UUID
    let peer: NativeMessengerParticipant
    var unread: Int
    let lastMessage: NativeMessengerMessage?
}

struct NativeMessengerMessage: Decodable, Identifiable {
    let id: Int64
    let senderID: String
    let body: String
    let createdAt: Date

    private enum CodingKeys: String, CodingKey {
        case id, senderID = "senderId", body, createdAt
    }

    init(from decoder: Decoder) throws {
        let values = try decoder.container(keyedBy: CodingKeys.self)
        let sequence = try values.decode(String.self, forKey: .id)
        guard let id = Int64(sequence), id > 0 else {
            throw DecodingError.dataCorruptedError(forKey: .id, in: values, debugDescription: "Invalid message sequence")
        }
        self.id = id
        senderID = try values.decode(String.self, forKey: .senderID)
        body = try values.decode(String.self, forKey: .body)
        let timestamp = try values.decode(String.self, forKey: .createdAt)
        if let date = try? Date(timestamp, strategy: .iso8601.time(includingFractionalSeconds: true)) {
            createdAt = date
        } else {
            createdAt = try Date(timestamp, strategy: .iso8601)
        }
    }
}

struct NativeMessengerMessagePage: Decodable {
    let messages: [NativeMessengerMessage]
    let hasMore: Bool
    let peer: NativeMessengerParticipant
}

struct NativeMessengerDraft {
    static let maximumLength = 4_000

    var body = ""
    var clientID: UUID?

    mutating func edit(_ text: String) {
        var length = 0
        let limited = String(text.prefix { character in
            length += String(character).utf16.count
            return length <= Self.maximumLength
        })
        if limited != body {
            body = limited
            clientID = nil
        }
    }
}

@MainActor
struct NativeMessengerAPI {
    enum Cursor {
        case before(Int64), after(Int64)

        var query: String {
            switch self {
            case let .before(id): "?before=\(id)"
            case let .after(id): "?after=\(id)"
            }
        }
    }

    private struct Users: Decodable { let users: [NativeMessengerParticipant] }
    private struct Conversations: Decodable { let conversations: [NativeMessengerConversation] }
    private struct Conversation: Decodable { let conversation: NativeMessengerConversation }
    private struct Message: Decodable { let message: NativeMessengerMessage }

    private let base = "/api/messenger"
    let store: RollappStore
    let accountID: String

    func conversations() async throws -> [NativeMessengerConversation] {
        let result: Conversations = try await get("/conversations")
        return result.conversations
    }

    func subscriptions() async throws -> [NativeMessengerParticipant] {
        let result: Users = try await get("/subscriptions")
        return result.users
    }

    func search(_ name: String) async throws -> [NativeMessengerParticipant] {
        var parts = URLComponents()
        parts.queryItems = [URLQueryItem(name: "search", value: name)]
        let query = parts.percentEncodedQuery?.replacingOccurrences(of: "+", with: "%2B") ?? ""
        let result: Users = try await get("/participants?" + query)
        return result.users
    }

    func open(_ participant: NativeMessengerParticipant) async throws -> NativeMessengerConversation {
        try await open(participantID: participant.id)
    }

    func open(participantID: String) async throws -> NativeMessengerConversation {
        let result: Conversation = try await post("/conversations", ["participantId": participantID])
        return result.conversation
    }

    func messages(_ conversation: UUID, cursor: Cursor? = nil) async throws -> NativeMessengerMessagePage {
        try await get(path(conversation, suffix: "messages") + (cursor?.query ?? ""))
    }

    func send(_ body: String, clientID: UUID, to conversation: UUID) async throws -> NativeMessengerMessage {
        let result: Message = try await post(path(conversation, suffix: "messages"),
                                             ["body": body, "clientId": clientID.uuidString.lowercased()])
        return result.message
    }

    func acknowledge(_ message: Int64, conversation: UUID) async throws {
        _ = try await store.nativeJSON(path: base + path(conversation, suffix: "read"), method: "POST",
                                       object: ["lastId": String(message)], expectedAccountID: accountID)
    }

    private func path(_ conversation: UUID, suffix: String) -> String {
        "/conversations/\(conversation.uuidString.lowercased())/\(suffix)"
    }

    private func get<Value: Decodable>(_ path: String) async throws -> Value {
        let data = try await store.nativeData(path: base + path, expectedAccountID: accountID)
        return try JSONDecoder().decode(Value.self, from: data)
    }

    private func post<Value: Decodable>(_ path: String, _ fields: [String: String]) async throws -> Value {
        let data = try await store.nativeJSON(path: base + path, method: "POST", object: fields,
                                              expectedAccountID: accountID)
        return try JSONDecoder().decode(Value.self, from: data)
    }
}
