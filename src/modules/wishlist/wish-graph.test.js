import assert from "node:assert/strict";
import test from "node:test";
import { friendBranches, layoutWishGraph, linkedBranches, searchBranches, wishBranches } from "./wish-graph.js";

test("граф сохраняет принадлежность нескольким спискам и ограничивает группы текущим пространством", () => {
  const wish = { id: "a", title: "Кофе", listIds: ["1", "2"] };
  const other = { id: "b", title: "Музей", listIds: ["general"] };
  const nodes = wishBranches({
    lists: [{ id: "1", title: "Утро" }, { id: "2", title: "Вечер" }],
    space: "places", generalList: { id: "general" }, wishes: [wish, other],
    groups: [
      { id: "g", listId: "1", title: "Москва", wishIds: ["a", "b"] },
      { id: "x", listId: "general", space: "products", wishIds: ["b"] },
    ],
  });
  assert.equal(nodes[0].children[0].wish, other);
  assert.deepEqual(nodes[1].children[0].children.map(item => item.wish), [wish]);
  assert.equal(nodes[2].children[0].wish, wish);
  assert.deepEqual(searchBranches(nodes, "кофе"), nodes.slice(1));
  assert.deepEqual(searchBranches(nodes, "москва"), [nodes[1]]);
  assert.deepEqual(searchBranches(nodes, "кино"), []);
});

test("одно желание соединено с группой и вторым списком, все уровни достижимы", () => {
  const branches = wishBranches({
    space: "products",
    lists: [{ id: "a", title: "Дом" }, { id: "b", title: "Подарки" }],
    wishes: [{ id: "c", title: "Кофе", listIds: ["a", "b"] }],
    groups: [{ id: "d", title: "Кухня", listId: "a", wishIds: ["c"] }],
  });
  const graph = layoutWishGraph("Иван", [{ id: "space:products", title: "Товары", children: branches }]);
  assert.deepEqual(graph.adjacency.get("wish:c"), ["group:products:d", "list:products:b"]);
  assert.deepEqual(graph.adjacency.get("group:products:d"), ["list:products:a", "wish:c"]);
  assert.deepEqual(graph.adjacency.get("space:products"), ["owner", "list:products:a", "list:products:b"]);
  assert.equal(graph.nodes.length, 6);
  assert.equal(new Set(graph.nodes.map(node => [node.x, node.y].join(","))).size, 6);
});

test("аватар в центре и границы фотографий не пересекаются в плотном списке", () => {
  const children = Array.from({ length: 100 }, (_, index) => ({ id: "wish:" + index, wish: {} }));
  const graph = layoutWishGraph("Иван", [{ id: "space:products", title: "Товары", children }]);
  const owner = graph.byId.get(graph.centerId);
  assert.equal(owner.id, "owner");
  assert.equal(owner.x, 0);
  assert.equal(owner.y, 0);
  for (const node of graph.nodes) {
    if (node.wish) assert(node.r < owner.r);
    for (const other of graph.nodes) {
      if (node !== other) assert(Math.hypot(node.x - other.x, node.y - other.y) >= node.r + other.r);
    }
  }
});

test("в общем графе ветки без списка и совместные желания разделены по пространствам", () => {
  const spaces = ["products", "places"].map(space => ({
    id: "space:" + space, title: space,
    children: wishBranches({
      space, lists: [], generalList: { id: "general" },
      wishes: [{ id: "single", title: "Общее желание" }],
      shared: [{ id: space, title: "Совместное" }],
    }),
  }));
  const graph = layoutWishGraph("Иван", spaces);
  assert.deepEqual(graph.adjacency.get("owner"), ["space:products", "space:places"]);
  assert.deepEqual(graph.adjacency.get("wish:single"), ["list:products:general", "list:places:general"]);
  assert.deepEqual(graph.adjacency.get("shared:places"), ["space:places", "wish:places"]);
  assert.equal(graph.nodes.filter(node => node.id === "wish:single").length, 1);
});

test("ветки друзей учитывают статус, пространства и исключают совместные дубли", () => {
  const owner = { id: "f", username: "ira", name: "Ирина" };
  const friends = [{ ...owner, wishes: [
    { id: "a", title: "Велосипед", spaces: ["products", "transport"], status: "fulfilled", sale: { active: true } },
    { id: "b", title: "Книга", spaces: [], status: "fulfilled" },
    { id: "c", title: "Совместное", spaces: ["products"], status: "active" },
  ] }];
  const branches = (space, status) => friendBranches(friends, space, status, new Set(["c"]));
  const products = branches("products", "all");
  assert.deepEqual(products[0].children.map(node => node.id), ["wish:a", "wish:b"]);
  assert.deepEqual(searchBranches(products, "ирин"), products);
  assert.deepEqual(branches("products", "wanted"), []);
  assert.deepEqual(branches("transport", "owned"), []);
  assert.equal(branches("products", "owned")[0].children[0].id, "wish:b");
  assert.deepEqual(branches("transport", "selling")[0].children[0].wish.graphOwner, owner);
  const graph = layoutWishGraph("Я", ["products", "transport"].map(space => ({
    id: "space:" + space, title: space, children: branches(space, "all"),
  })));
  assert.deepEqual(graph.adjacency.get("wish:a"), ["friend:products:f", "friend:transport:f"]);
});

test("Личные связи соединяют ветки и не возвращают скрытые желания", () => {
  const entities = [
    {key:"wishlist:a", kind:"wishlist", title:"Квартира"},
    {key:"task:t", kind:"task", title:"Осмотр"},
    {key:"goal:Переезд", kind:"goal", title:"Переезд"},
    {key:"wishlist:b", kind:"wishlist", title:"Скрыто"},
  ];
  const edges = [0,2,3].map(i => ({source:entities[i].key,target:"task:t"}));
  const roots = [{id:"space", title:"Дом", children:[{id:"wish:a", entity:"wishlist:a", title:"Квартира"}]}];
  const render = (branches, query, filtered) => layoutWishGraph("Я", ...linkedBranches(branches,{entities,edges},query,filtered));
  const graph = render(roots,"",true);
  assert.equal(graph.links.filter(link => link.kind === "manual").length,2);
  assert.equal(graph.nodes.filter(n => n.entity === "task:t").length,1);
  assert(!graph.nodes.some(n => n.entity === "wishlist:b"));
  assert.equal(render(roots,"скрыто",true).nodes.length,1);
  assert(render(roots,"осмотр",true).byId.has("wish:a"));
  assert.equal(render([],"",true).nodes.length,1);
  assert.equal(render([],"",false).links.filter(link => link.kind === "manual").length,1);
  assert.deepEqual(linkedBranches(roots,{entities,edges:[]},"",false),[roots,[]]);
});
