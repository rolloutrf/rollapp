import { buildGraph } from "../contacts/fb-graph-engine.js";
import { graphEntityKind } from "./wish-graph.js";

export const modes = {
  all: "Вселенная",
  path: "Поиск пути",
  tree: "Дерево",
  impact: "Влияние",
  resources: "Ресурсы",
  heat: "Тепловая карта",
  strategy: "Стратегия",
  future: "Будущее",
};
const levels = { value: 0, goal: 1, project: 2, task: 3, event: 3, result: 4 };
const resources = new Set([
  "wallet",
  "fundraiser",
  "calendar",
  "event",
  "friend",
  "contact",
  "course",
  "conference",
  "coaching",
  "note",
  "wishlist",
  "list",
  "group",
  "education-list",
  "education-group",
  "course-group",
]);
function add(map, id, value) {
  if (!map.has(id)) map.set(id, new Set());
  map.get(id).add(value);
}

export function analysisIndex(graph) {
  const nodes = new Map(graph.nodes.filter(graphEntityKind).map((n) => [n.id, n]));
  const edges = graph.links.filter((e) => nodes.has(e.source) && nodes.has(e.target));
  const paths = new Map(),
    forward = new Map(),
    reverse = new Map(),
    conflicts = new Map();
  const causal = new Set(),
    dependencies = new Map();
  for (const edge of edges) {
    const { source: a, target: b, relation } = edge;
    add(paths, a, b);
    add(paths, b, a);
    if (relation === "conflicts") {
      add(conflicts, a, b);
      add(conflicts, b, a);
      continue;
    }
    let from = a,
      to = b;
    if (relation === "requires" || relation === "depends") [from, to] = [b, a];
    else if (relation === "related") {
      const x = levels[nodes.get(a).kind],
        y = levels[nodes.get(b).kind];
      // Old untyped planning pairs follow the same hierarchy as progress.
      if (!([1, 2, 3].includes(x) && [1, 2, 3].includes(y) && x !== y)) continue;
      if (x < y) [from, to] = [b, a];
    } else if (!["helps", "part", "inspires"].includes(relation)) continue;
    if (relation === "requires" || relation === "depends") add(dependencies, from, to);
    causal.add(edge);
    add(forward, from, to);
    add(reverse, to, from);
  }
  return { nodes, edges, paths, forward, reverse, conflicts, causal, dependencies };
}

// Breadth first, retaining a bounded number of alternatives per vertex.
export function routes(index, start, end) {
  if (!index.nodes.has(start) || !index.nodes.has(end) || start === end) return [];
  const queue = [{ id: start, prev: null }],
    counts = new Map([[start, 1]]),
    result = [];
  for (let i = 0; i < queue.length && result.length < 3; i++) {
    const current = queue[i];
    if (current.id === end) {
      const path = [];
      for (let p = current; p; p = p.prev) path.push(p.id);
      result.push(path.reverse());
      continue;
    }
    for (const id of index.paths.get(current.id) || []) {
      const count = counts.get(id) || 0;
      if (count >= 3) continue;
      if (count) {
        let p = current;
        while (p && p.id !== id) p = p.prev;
        if (p) continue;
      }
      counts.set(id, count + 1);
      queue.push({ id, prev: current });
    }
  }
  return result;
}

function walk(map, start) {
  const distance = new Map([[start, 0]]);
  for (const [id, d] of distance)
    for (const next of map.get(id) || []) {
      if (!distance.has(next)) distance.set(next, d + 1);
    }
  distance.delete(start);
  return distance;
}
export function influence(index, id) {
  return {
    effects: walk(index.forward, id),
    needs: walk(index.reverse, id),
    blocked: walk(index.dependencies, id),
    conflicts: index.conflicts.get(id) || new Set(),
  };
}
export function leverage(index) {
  const hits = new Map();
  for (const goal of index.nodes.values()) {
    if (goal.kind !== "goal" || goal.progress === 100 || goal.archived) continue;
    for (const id of walk(index.reverse, goal.id).keys()) {
      const action = index.nodes.get(id);
      if (["task", "event"].includes(action.kind) && action.progress !== 100) add(hits, id, goal);
    }
  }
  return [...hits]
    .map(([id, goals]) => ({
      action: index.nodes.get(id),
      goals: [...goals],
      priority: [...goals].reduce((sum, n) => sum + (n.score ?? 0), 0),
    }))
    .sort(
      (a, b) =>
        b.goals.length - a.goals.length ||
        b.priority - a.priority ||
        a.action.name.localeCompare(b.action.name, "ru"),
    );
}

export function analysisView(base, index, choice, now = Date.now()) {
  const { mode, source, target, route = 0 } = choice;
  if (mode === "all") return base;
  const { nodes, edges } = index;
  const layer = new Map();
  let links = edges,
    legend = "",
    rank;
  if (mode === "path") {
    const path = routes(index, source, target)[route];
    if (path) path.forEach((id, i) => layer.set(id, i));
    links = edges.filter((e) => Math.abs(layer.get(e.source) - layer.get(e.target)) === 1);
    legend = path ? "Связей в пути · " + (path.length - 1) : "";
  } else if (mode === "impact" && nodes.has(source)) {
    const { effects, needs, conflicts } = influence(index, source);
    layer.set(source, 0);
    for (const [id, d] of needs) layer.set(id, -d);
    for (const [id, d] of effects) layer.set(id, d);
    for (const id of conflicts) if (!layer.has(id)) layer.set(id, 0);
    links = edges.filter(
      (e) => index.causal.has(e) || (e.relation === "conflicts" && [e.source, e.target].includes(source)),
    );
    legend = "Слева — предпосылки, справа — последствия";
  } else if (mode === "tree") {
    for (const n of nodes.values()) if (n.kind in levels) layer.set(n.id, levels[n.kind]);
    links = edges.filter((e) => e.relation !== "conflicts" && layer.get(e.source) !== layer.get(e.target));
    legend = "Ценности → цели → проекты → задачи → результаты";
  } else if (mode === "resources") {
    for (const e of edges) {
      if (e.relation === "conflicts") continue;
      for (const [a, b] of [
        [e.source, e.target],
        [e.target, e.source],
      ]) {
        if (
          ["goal", "project", "task"].includes(nodes.get(a).kind) &&
          (resources.has(graphEntityKind(nodes.get(b))) || (e.relation === "requires" && a === e.source))
        ) {
          layer.set(a, 0);
          layer.set(b, 1);
        }
      }
    }
    links = edges.filter((e) => e.relation !== "conflicts" && layer.get(e.source) !== layer.get(e.target));
    legend = "Слева — планы, справа — ресурсы";
  } else if (mode === "strategy") {
    for (const n of nodes.values()) if (n.kind === "goal" && n.progress !== 100 && !n.archived) layer.set(n.id, 2);
    const ranking = leverage(index);
    rank = new Map(ranking.map(({ action }, i) => [action.id, i]));
    for (const { action } of ranking) layer.set(action.id, 0);
    for (const n of nodes.values())
      if (n.kind === "project" && !n.archived && n.progress !== 100) layer.set(n.id, 1);
    links = edges.filter((e) => index.causal.has(e));
    legend = "Действия → проекты → цели по приоритету";
  } else if (mode === "future") {
    const today = new Date(now);
    const key = [
      today.getFullYear(),
      String(today.getMonth() + 1).padStart(2, "0"),
      String(today.getDate()).padStart(2, "0"),
    ].join("-");
    const dated = [...nodes.values()]
      .filter((n) => n.deadline >= key && n.progress !== 100 && !n.archived)
      .sort((a, b) => a.deadline.localeCompare(b.deadline));
    dated.forEach((n, i) => layer.set(n.id, Math.floor(i / 5)));
    legend = "Ближайшие сроки сверху вниз, затем вправо";
  } else if (mode === "heat") {
    for (const n of nodes.values())
      if (n.updatedAt) {
        const days = (now - Date.parse(n.updatedAt)) / 86400000;
        layer.set(n.id, days <= 7 ? 0 : days <= 30 ? 1 : 2);
      }
    legend = "Изменения · зелёный до 7 дней, жёлтый до 30, красный старше";
  }
  if (!layer.size) return null;
  const order = [...new Set(layer.values())].sort((a, b) => a - b);
  const columns = new Map(order.map((level) => [level, []]));
  for (const [id, level] of layer) columns.get(level).push(nodes.get(id));
  const displayed = [],
    positions = [];
  for (const [i, column] of [...columns.values()].entries()) {
    if (mode === "strategy") {
      column.sort(
        (a, b) => (rank.get(a.id) ?? Infinity) - (rank.get(b.id) ?? Infinity) || (b.score ?? -1) - (a.score ?? -1),
      );
    }
    column.forEach((node, j) => {
      const copy = { ...node };
      if (mode === "heat") copy.caption = new Date(node.updatedAt).toLocaleDateString("ru-RU") + " · " + node.name;
      if (mode === "heat") copy.entityColor = ["#16a34a", "#e7aa23", "#e34b4b"][layer.get(node.id)];
      if (rank?.has(node.id)) copy.caption = rank.get(node.id) + 1 + ". " + node.name;
      if (mode === "future") copy.caption = node.deadline.split("-").reverse().join(".") + " · " + node.name;
      displayed.push(copy);
      positions.push(180 * (i - (order.length - 1) / 2), 98 * (j - (column.length - 1) / 2));
    });
  }
  const graph = buildGraph(
    { nodes: displayed, links: links.filter((e) => layer.has(e.source) && layer.has(e.target)) },
    positions,
  );
  graph.nodes.forEach((n, i) => {
    n.r = n.id === source && mode === "impact" ? 21 : displayed[i].r;
  });
  return { ...graph, personalLinks: true, loadThumbnails: base.loadThumbnails, legend };
}
