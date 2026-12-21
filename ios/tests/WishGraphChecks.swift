import Foundation

@main
enum WishGraphChecks {
    static func main() {
        let wish = WishGraph.Branch(id: "wish:1", title: "Велосипед")
        let group = WishGraph.Branch(id: "group", title: "Лето", children: [wish])
        let first = WishGraph.Branch(id: "list:1", title: "Семья", children: [group])
        let second = WishGraph.Branch(id: "list:2", title: "Спорт", children: [wish])
        func graph(_ query: String) -> WishGraph {
            WishGraph(owner: "Профиль", branches: [.init(id: "space", title: "Товары", children: [first, second])], search: query)
        }
        for query in ["", "  ВЕЛО  "] {
            let result = graph(query)
            precondition(result.nodes.count == 6 && result.edges.count == 6)
            let bike = result.nodes.first { $0.id == wish.id }!
            precondition(result.edges.filter { $0.to.x == bike.point.x && $0.to.y == bike.point.y }.count == 2)
        }
        precondition(graph("семья").nodes.map(\.id) == ["owner", "space", "list:1", "group", "wish:1"])
        precondition(graph("нет").nodes.count == 1)
        print("PASS WishGraph search, shared links, grouping and empty results")
    }
}
