import CoreGraphics
import Foundation

struct NativePlanningCanvasDocument: Codable, Equatable {
    static let nodeLimit = 500
    static let edgeLimit = 1_000
    static let coordinateLimit = 10_000_000.0

    enum Kind: String, Codable, CaseIterable {
        case idea, sticky, text

        var size: CGSize {
            switch self {
            case .idea: CGSize(width: 240, height: 104)
            case .sticky: CGSize(width: 220, height: 176)
            case .text: CGSize(width: 260, height: 72)
            }
        }

        var title: String {
            switch self {
            case .idea: "Идея"
            case .sticky: "Стикер"
            case .text: "Текст"
            }
        }

        var placeholder: String {
            switch self {
            case .idea: "Новая идея"
            case .sticky: "Заметка"
            case .text: "Текст"
            }
        }

        var tone: Tone {
            switch self {
            case .idea: .violet
            case .sticky: .amber
            case .text: .slate
            }
        }
    }

    enum Tone: String, Codable, CaseIterable {
        case violet, blue, mint, amber, rose, slate

        var title: String {
            switch self {
            case .violet: "Фиолетовый"
            case .blue: "Синий"
            case .mint: "Мятный"
            case .amber: "Жёлтый"
            case .rose: "Розовый"
            case .slate: "Серый"
            }
        }
    }

    enum Direction: CaseIterable {
        case right, bottom, left, top

        var offset: CGVector {
            switch self {
            case .right: CGVector(dx: 1, dy: 0)
            case .bottom: CGVector(dx: 0, dy: 1)
            case .left: CGVector(dx: -1, dy: 0)
            case .top: CGVector(dx: 0, dy: -1)
            }
        }
    }

    struct Node: Codable, Equatable, Identifiable {
        var id: String
        var kind: Kind
        var x: Double
        var y: Double
        var text: String
        var color: Tone

        var frame: CGRect { CGRect(origin: CGPoint(x: x, y: y), size: kind.size) }

        mutating func move(to point: CGPoint) {
            x = NativePlanningCanvasDocument.coordinate(point.x)
            y = NativePlanningCanvasDocument.coordinate(point.y)
        }
    }

    struct Edge: Codable, Equatable, Identifiable {
        var id: String
        var from: String
        var to: String
    }

    struct Curve {
        let start: CGPoint
        let firstControl: CGPoint
        let secondControl: CGPoint
        let end: CGPoint

        init(from: CGRect, to: CGRect) {
            let dx = to.midX - from.midX
            let dy = to.midY - from.midY
            if abs(dx) >= abs(dy) {
                let sign: CGFloat = dx >= 0 ? 1 : -1
                start = CGPoint(x: sign > 0 ? from.maxX : from.minX, y: from.midY)
                end = CGPoint(x: sign > 0 ? to.minX : to.maxX, y: to.midY)
                let length = max(48, abs(end.x - start.x) * 0.45)
                firstControl = CGPoint(x: start.x + length * sign, y: start.y)
                secondControl = CGPoint(x: end.x - length * sign, y: end.y)
            } else {
                let sign: CGFloat = dy >= 0 ? 1 : -1
                start = CGPoint(x: from.midX, y: sign > 0 ? from.maxY : from.minY)
                end = CGPoint(x: to.midX, y: sign > 0 ? to.minY : to.maxY)
                let length = max(48, abs(end.y - start.y) * 0.45)
                firstControl = CGPoint(x: start.x, y: start.y + length * sign)
                secondControl = CGPoint(x: end.x, y: end.y - length * sign)
            }
        }
    }

    enum InvalidDocument: LocalizedError {
        case format
        case size

        var errorDescription: String? {
            switch self {
            case .format: "Не удалось прочитать файл холста. Выберите JSON, экспортированный из Rollapp."
            case .size: "Файл холста превышает допустимый размер."
            }
        }
    }

    var version = 1
    var nodes: [Node] = []
    var edges: [Edge] = []

    var bounds: CGRect? {
        nodes.first.map { first in nodes.dropFirst().reduce(first.frame) { $0.union($1.frame) } }
    }

    var isValid: Bool {
        guard version == 1, nodes.count <= Self.nodeLimit, edges.count <= Self.edgeLimit else { return false }
        let ids = Set(nodes.map(\.id))
        guard ids.count == nodes.count, Set(edges.map(\.id)).count == edges.count else { return false }
        return nodes.allSatisfy {
            Self.validID($0.id) && $0.x == Self.coordinate($0.x) && $0.y == Self.coordinate($0.y)
                && $0.text == Self.limitedText($0.text)
        } && edges.allSatisfy {
            Self.validID($0.id) && $0.from != $0.to && ids.contains($0.from) && ids.contains($0.to)
        }
    }

    private static func validID(_ value: String) -> Bool {
        !value.isEmpty && value == limitedText(value, length: 160)
    }

    static let template = Self(nodes: [
        Node(id: "root", kind: .idea, x: -120, y: -52, text: "Моя идея", color: .violet),
        Node(id: "goals", kind: .idea, x: 260, y: -228, text: "Цели", color: .blue),
        Node(id: "steps", kind: .idea, x: 320, y: -52, text: "Первые шаги", color: .mint),
        Node(id: "resources", kind: .idea, x: 260, y: 124, text: "Ресурсы", color: .amber),
    ], edges: [
        Edge(id: "edge-root-goals", from: "root", to: "goals"),
        Edge(id: "edge-root-steps", from: "root", to: "steps"),
        Edge(id: "edge-root-resources", from: "root", to: "resources"),
    ])

    static func coordinate(_ value: Double) -> Double {
        guard value.isFinite else { return 0 }
        return min(coordinateLimit, max(-coordinateLimit, value))
    }

    static func snap(_ value: Double) -> Double { floor(value / 20 + 0.5) * 20 }

    static func limitedText(_ text: String, length: Int = 500) -> String {
        let units = text.utf16.filter { $0 != 0 }.prefix(length)
        return String(decoding: units, as: UTF16.self)
    }

    static func imported(_ data: Data) throws -> Self {
        guard data.count <= 4_000_000 else { throw InvalidDocument.size }
        guard let object = try JSONSerialization.jsonObject(with: data) as? [String: Any],
              object["version"] as? Int == 1,
              let rawNodes = object["nodes"] as? [Any], let rawEdges = object["edges"] as? [Any] else {
            throw InvalidDocument.format
        }
        var ids = Set<String>()
        var document = Self()
        for case let raw as [String: Any] in rawNodes.prefix(nodeLimit) {
            guard let id = importID(raw["id"]), ids.insert(id).inserted else { continue }
            let kind = Kind(rawValue: raw["kind"] as? String ?? "") ?? .idea
            let color = Tone(rawValue: raw["color"] as? String ?? "") ?? kind.tone
            document.nodes.append(Node(id: id, kind: kind, x: coordinate(raw["x"] as? Double ?? 0),
                                       y: coordinate(raw["y"] as? Double ?? 0),
                                       text: limitedText(raw["text"] as? String ?? ""), color: color))
        }
        var edgeIDs = Set<String>()
        for case let raw as [String: Any] in rawEdges.prefix(edgeLimit) {
            guard let id = importID(raw["id"]), let from = importID(raw["from"]), let to = importID(raw["to"]),
                  ids.contains(from), ids.contains(to), from != to, edgeIDs.insert(id).inserted else { continue }
            document.edges.append(Edge(id: id, from: from, to: to))
        }
        return document
    }

    private static func importID(_ value: Any?) -> String? {
        guard let value = value as? String else { return nil }
        let id = limitedText(value, length: 160)
        return id.isEmpty ? nil : id
    }

    @discardableResult
    mutating func add(_ kind: Kind, at origin: CGPoint, parent: Node? = nil, direction: Direction? = nil) -> String? {
        guard nodes.count < Self.nodeLimit, parent == nil || edges.count < Self.edgeLimit else { return nil }
        let id = UUID().uuidString.lowercased()
        let text = parent == nil ? kind.placeholder : "Новая ветвь"
        var node = Node(id: id, kind: kind, x: 0, y: 0, text: text, color: parent?.color ?? kind.tone)
        let offset = direction?.offset ?? CGVector(dx: 1, dy: 1)
        for step in 0..<32 {
            node.move(to: CGPoint(x: Self.snap(origin.x + CGFloat(step) * offset.dx * 40),
                                  y: Self.snap(origin.y + CGFloat(step) * offset.dy * 40)))
            if !nodes.contains(where: { $0.frame.insetBy(dx: -20, dy: -20).intersects(node.frame) }) { break }
        }
        nodes.append(node)
        if let parent { connect(parent.id, id) }
        return id
    }

    mutating func connect(_ from: String, _ to: String) {
        guard from != to, edges.count < Self.edgeLimit,
              nodes.contains(where: { $0.id == from }), nodes.contains(where: { $0.id == to }),
              !edges.contains(where: { ($0.from == from && $0.to == to) || ($0.from == to && $0.to == from) }) else { return }
        edges.append(Edge(id: UUID().uuidString.lowercased(), from: from, to: to))
    }

    mutating func delete(nodes ids: Set<String>, edge: String?) {
        nodes.removeAll { ids.contains($0.id) }
        edges.removeAll { $0.id == edge || ids.contains($0.from) || ids.contains($0.to) }
    }

    mutating func duplicate(_ selection: Set<String>) -> Set<String> {
        let originals = nodes.filter { selection.contains($0.id) }
        guard !originals.isEmpty, nodes.count + originals.count <= Self.nodeLimit else { return selection }
        var copied: [String: String] = [:]
        for var node in originals {
            let id = UUID().uuidString.lowercased()
            copied[node.id] = id
            node.id = id
            node.move(to: CGPoint(x: node.x + 40, y: node.y + 40))
            nodes.append(node)
        }
        for edge in edges {
            if let from = copied[edge.from], let to = copied[edge.to] { connect(from, to) }
        }
        return Set(copied.values)
    }
}

struct NativeCanvasViewport: Equatable {
    var size: CGSize = .zero
    var center: CGPoint = .zero
    var scale: CGFloat = 1

    func screen(_ point: CGPoint) -> CGPoint {
        CGPoint(x: (point.x - center.x) * scale + size.width / 2,
                y: (point.y - center.y) * scale + size.height / 2)
    }

    func world(_ point: CGPoint) -> CGPoint {
        CGPoint(x: (point.x - size.width / 2) / scale + center.x,
                y: (point.y - size.height / 2) / scale + center.y)
    }

    func screen(_ rect: CGRect) -> CGRect {
        CGRect(origin: screen(rect.origin), size: CGSize(width: rect.width * scale, height: rect.height * scale))
    }

    mutating func zoom(_ value: CGFloat, at anchor: CGPoint) {
        let point = world(anchor)
        scale = min(2.4, max(0.2, value))
        let next = world(anchor)
        center.x += point.x - next.x
        center.y += point.y - next.y
    }

    mutating func fit(_ bounds: CGRect?, padding: CGFloat) {
        guard let bounds, size.width > 0, size.height > 0 else { reset(); return }
        center = CGPoint(x: bounds.midX, y: bounds.midY)
        scale = max(0.2, min(1.25, (size.width - 2 * padding) / bounds.width, (size.height - 2 * padding) / bounds.height))
    }

    mutating func reset() {
        center = .zero
        scale = 1
    }
}
