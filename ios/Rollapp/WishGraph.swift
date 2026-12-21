import Foundation

/// A wish can occur in several branches. Its position is shared by all incoming edges.
struct WishGraph {
    struct Branch {
        let id: String
        let title: String
        var children: [Branch] = []

        func matching(_ query: String) -> Self? {
            if query.isEmpty || title.localizedCaseInsensitiveContains(query) { return self }
            let matches = children.compactMap { $0.matching(query) }
            return matches.isEmpty ? nil : Branch(id: id, title: title, children: matches)
        }
    }

    struct Node: Identifiable {
        let id: String
        let title: String
        let point: CGPoint
    }

    let nodes: [Node]
    let edges: [(from: CGPoint, to: CGPoint)]
    let radius: CGFloat

    init(owner: String, branches: [Branch], search: String) {
        let query = search.trimmingCharacters(in: .whitespacesAndNewlines)
        var levels = [[Branch(id: "owner", title: owner, children: branches.compactMap { $0.matching(query) })]]
        var seen: Set<String> = ["owner"]
        while let current = levels.last {
            let children = current.flatMap(\.children).filter { seen.insert($0.id).inserted }
            if children.isEmpty { break }
            levels.append(children)
        }

        var points = [String: CGPoint]()
        var result = [Node]()
        var distance: CGFloat = 0
        for (depth, level) in levels.enumerated() {
            if depth > 0 { distance = max(distance + 92, CGFloat(level.count) * 112 / (2 * .pi)) }
            for (index, item) in level.enumerated() {
                let angle = CGFloat(index) * 2 * .pi / CGFloat(level.count) - .pi / 2
                let point = CGPoint(x: cos(angle) * distance, y: sin(angle) * distance)
                points[item.id] = point
                result.append(Node(id: item.id, title: item.title, point: point))
            }
        }
        var lines = [(CGPoint, CGPoint)]()
        for level in levels {
            for parent in level {
                guard let start = points[parent.id] else { continue }
                for child in parent.children {
                    if let end = points[child.id] { lines.append((start, end)) }
                }
            }
        }
        radius = distance
        nodes = result
        edges = lines
    }
}
