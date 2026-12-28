import test from "node:test";
import assert from "node:assert/strict";
import { analysisIndex, analysisView, influence, leverage, routes, modes } from "./graph-analysis.js";

function data() {
  const nodes = ["task", "project", "goal", "goal", "goal", "task", "wallet", "task", "goal"].map((kind, id) => ({
    kind,
    id,
    name: String(id),
    degree: 1,
    r: 8,
  }));
  nodes[7].progress = 100;
  nodes[8].archived = true;
  nodes[0].deadline = "2099-01-01";
  nodes[1].updatedAt = "2026-03-04";
  const links = [
    [0, 1, "part"],
    [1, 2, "helps"],
    [0, 2, "helps"],
    [3, 1, "depends"],
    [3, 4, "conflicts"],
    [5, 2, "related"],
    [1, 6, "requires"],
    [7, 1, "helps"],
    [1, 8, "part"],
    [2, 1, "inspires"],
  ].map(([source, target, relation]) => ({ source, target, relation, kind: "manual" }));
  return { nodes, links };
}
test("paths ignore synthetic roots, stop on cycles and show shorter routes first", () => {
  const base = data();
  base.nodes.push({ id: "owner" });
  base.links.push({ source: "owner", target: 0 }, { source: "owner", target: 3 });
  const index = analysisIndex(base);
  assert.deepEqual(routes(index, 3, 0).slice(0, 2), [
    [3, 1, 0],
    [3, 1, 2, 0],
  ]);
  assert.deepEqual(routes(index, 0, 0), []);
  assert.deepEqual(routes(index, 3, "owner"), []);
});
test("effects respect prerequisites and separate conflicts from influence", () => {
  const index = analysisIndex(data());
  const result = influence(index, 3);
  assert(result.needs.has(6));
  assert.deepEqual([...influence(index, 6).blocked.keys()], [1, 3]);
  assert.equal(influence(index, 0).blocked.size, 0);
  assert(result.conflicts.has(4));
  assert(!result.effects.has(4));
  assert(!influence(index, 0).effects.has(4));
  assert(!influence(index, 1).effects.has(1));
});
test("unique goal count ignores completed actions and archived goals", () => {
  const index = analysisIndex(data());
  const top = leverage(index);
  assert.equal(top[0].action.id, 0);
  assert.deepEqual(
    [...top[0].goals].map((n) => n.id),
    [2, 3],
  );
  assert(!top.some((item) => item.action.id === 7));
});
test("each view is connected to its own visible endpoints and preserves the source", () => {
  const graph = data(),
    index = analysisIndex(graph);
  const before = structuredClone(graph);
  for (const mode of Object.keys(modes).filter((m) => m !== "all")) {
    const view = analysisView(graph, index, { mode, source: 0, target: 3 });
    assert(view.nodes.length, mode);
    assert(view.links.every((e) => view.byId.has(e.source) && view.byId.has(e.target)));
    if (mode === "future")
      assert.deepEqual(
        view.nodes.map((n) => n.id),
        [0],
      );
    if (mode === "heat")
      assert.deepEqual(
        view.nodes.map((n) => n.id),
        [1],
      );
  }
  assert.deepEqual(graph, before);
});
