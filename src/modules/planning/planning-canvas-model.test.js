import test from "node:test";
import assert from "node:assert/strict";
import { canvasContentSchema } from "../../../shared/modules/planning/planning-canvas-document.js";
import {
  canvasBounds,
  canvasEdgePath,
  childCanvasPosition,
  fitCanvasViewport,
  freeCanvasPosition,
  mindMapCanvasDocument,
  nodesInCanvasRect,
  normalizeCanvasDocument,
} from "./planning-canvas-model.js";

test("canvas starter is a connected mind map", () => {
  const document = mindMapCanvasDocument();
  assert.equal(document.nodes.length, 4);
  assert.equal(document.edges.length, 3);
  assert(document.edges.every((edge) => edge.from === "root"));
});

test("canvas import drops invalid and dangling data", () => {
  const document = normalizeCanvasDocument({
    nodes: [{ id: "a", kind: "unknown", x: "12", y: null, text: "A", color: "nope" }, { id: "a", text: "duplicate" }],
    edges: [{ id: "bad", from: "a", to: "missing" }, { id: "loop", from: "a", to: "a" }],
  });
  assert.deepEqual(document.nodes, [{ id: "a", kind: "idea", x: 12, y: 0, text: "A", color: "violet" }]);
  assert.deepEqual(document.edges, []);
});

test("account storage accepts the normalized board and rejects malformed documents", () => {
  const document = normalizeCanvasDocument({
    nodes: [null, { id: "id", text: "строка\0 📌\uD800", x: Number.MAX_VALUE }],
    edges: [],
  });
  const { version, nodes, edges } = document;
  assert.equal(nodes[0].text, "строка 📌�");
  const canonical = { version, nodes, edges };
  assert(canvasContentSchema.safeParse(canonical).success);
  assert(!canvasContentSchema.safeParse({ ...canonical, owner: "another-account" }).success);
  assert(!canvasContentSchema.safeParse({ ...canonical, nodes: [...nodes, ...nodes] }).success);
  assert(!canvasContentSchema.safeParse({ ...canonical, edges: [{ id: "edge", from: "id", to: "unknown" }] }).success);
});

test("canvas fit keeps content centered and bounded", () => {
  const nodes = [{ id: "a", kind: "idea", x: -120, y: -52 }, { id: "b", kind: "sticky", x: 880, y: 448 }];
  const bounds = canvasBounds(nodes);
  const viewport = fitCanvasViewport(nodes, { width: 1200, height: 800 }, 80);
  assert.deepEqual(bounds, { minX: -120, minY: -52, maxX: 1100, maxY: 624 });
  assert(viewport.zoom >= 0.2 && viewport.zoom <= 1.25);
  const visualCenter = (bounds.minX + bounds.maxX) / 2 * viewport.zoom + viewport.x;
  assert(Math.abs(visualCenter - 600) < 0.001);
});

test("canvas edge and branch helpers follow the selected direction", () => {
  const root = { id: "root", kind: "idea", x: 0, y: 0 };
  const child = { id: "child", kind: "idea", x: 400, y: 0 };
  assert.match(canvasEdgePath(root, child), /^M 240 52 C /);
  assert.deepEqual(childCanvasPosition(root, "left"), { x: -340, y: 0 });
  assert.deepEqual(childCanvasPosition(root, "down"), { x: 0, y: 220 });
});

test("canvas marquee selects intersecting nodes", () => {
  const nodes = [{ id: "a", kind: "idea", x: 0, y: 0 }, { id: "b", kind: "sticky", x: 400, y: 400 }];
  assert.deepEqual(nodesInCanvasRect(nodes, { x1: 200, y1: 120, x2: -10, y2: -10 }), ["a"]);
});

test("canvas free placement avoids covering existing thoughts", () => {
  const existing = [{ id: "a", kind: "idea", x: -120, y: -52 }];
  const note = { id: "note", kind: "sticky", x: -110, y: -88 };
  assert.deepEqual(freeCanvasPosition(note, existing), { x: 142, y: -296 });
  assert.deepEqual(freeCanvasPosition({ ...note, x: 500 }, existing), { x: 500, y: -88 });
});
