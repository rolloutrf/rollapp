import {
  CANVAS_COLORS, CANVAS_COORDINATE_LIMIT, CANVAS_EDGE_LIMIT, CANVAS_NODE_KINDS, CANVAS_NODE_LIMIT, canvasString,
} from "../../../shared/modules/planning/planning-canvas-document.js";

export { CANVAS_COLORS };

export const CANVAS_NODE_SIZES = {
  idea: { width: 240, height: 104 },
  sticky: { width: 220, height: 176 },
  text: { width: 260, height: 72 },
};

export const CANVAS_MIN_ZOOM = 0.2;
export const CANVAS_MAX_ZOOM = 2.4;

const coordinate = (value) => Math.max(-CANVAS_COORDINATE_LIMIT, Math.min(CANVAS_COORDINATE_LIMIT, Number.isFinite(Number(value)) ? Number(value) : 0));
const nodeSize = (node) => CANVAS_NODE_SIZES[node.kind] || CANVAS_NODE_SIZES.idea;

export function createCanvasId(prefix = "canvas") {
  return `${prefix}-${globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`}`;
}

export function createCanvasNode({ id = createCanvasId("node"), kind = "idea", x = 0, y = 0, text = "Новая идея", color = "violet" } = {}) {
  return {
    id: canvasString(id, 160) || createCanvasId("node"),
    kind: CANVAS_NODE_KINDS.includes(kind) ? kind : "idea",
    x: coordinate(x),
    y: coordinate(y),
    text: canvasString(text, 500),
    color: CANVAS_COLORS.includes(color) ? color : "violet",
  };
}

export function emptyCanvasDocument() {
  return { version: 1, nodes: [], edges: [], updatedAt: null };
}

export function mindMapCanvasDocument() {
  const nodes = [
    createCanvasNode({ id: "root", x: -120, y: -52, text: "Моя идея", color: "violet" }),
    createCanvasNode({ id: "goals", x: 260, y: -228, text: "Цели", color: "blue" }),
    createCanvasNode({ id: "steps", x: 320, y: -52, text: "Первые шаги", color: "mint" }),
    createCanvasNode({ id: "resources", x: 260, y: 124, text: "Ресурсы", color: "amber" }),
  ];
  const edges = ["goals", "steps", "resources"].map((to) => ({ id: `edge-root-${to}`, from: "root", to }));
  return { version: 1, nodes, edges, updatedAt: null };
}

export function normalizeCanvasDocument(value) {
  if (!value || typeof value !== "object") return emptyCanvasDocument();
  const seen = new Set();
  const nodes = Array.isArray(value.nodes) ? value.nodes.slice(0, CANVAS_NODE_LIMIT).filter(node => node && typeof node === "object").map((node) => createCanvasNode(node))
    .filter((node) => !seen.has(node.id) && seen.add(node.id)) : [];
  const ids = new Set(nodes.map(({ id }) => id));
  const edgeIds = new Set();
  const edges = Array.isArray(value.edges) ? value.edges.slice(0, CANVAS_EDGE_LIMIT).map((edge) => ({
    id: (typeof edge?.id === "string" && canvasString(edge.id, 160)) || createCanvasId("edge"),
    from: canvasString(edge?.from || "", 160),
    to: canvasString(edge?.to || "", 160),
  })).filter((edge) => edge.from !== edge.to && ids.has(edge.from) && ids.has(edge.to)
    && !edgeIds.has(edge.id) && edgeIds.add(edge.id)) : [];
  return { version: 1, nodes, edges, updatedAt: typeof value.updatedAt === "string" ? value.updatedAt : null };
}

export function canvasBounds(nodes) {
  if (!nodes.length) return null;
  return nodes.reduce((bounds, node) => {
    const { width, height } = nodeSize(node);
    return {
      minX: Math.min(bounds.minX, node.x),
      minY: Math.min(bounds.minY, node.y),
      maxX: Math.max(bounds.maxX, node.x + width),
      maxY: Math.max(bounds.maxY, node.y + height),
    };
  }, { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity });
}

export function canvasSelectionOffset(nodes, x, y) {
  const xs = nodes.map(node => node.x);
  const ys = nodes.map(node => node.y);
  return {
    x: Math.max(-CANVAS_COORDINATE_LIMIT - Math.min(...xs), Math.min(CANVAS_COORDINATE_LIMIT - Math.max(...xs), x)),
    y: Math.max(-CANVAS_COORDINATE_LIMIT - Math.min(...ys), Math.min(CANVAS_COORDINATE_LIMIT - Math.max(...ys), y)),
  };
}

export function copyCanvasSelection(document, ids) {
  const selected = new Set(ids);
  const sourceNodes = document.nodes.filter(node => selected.has(node.id));
  const sourceEdges = document.edges.filter(edge => selected.has(edge.from) && selected.has(edge.to));
  if (!sourceNodes.length || document.nodes.length + sourceNodes.length > CANVAS_NODE_LIMIT
    || document.edges.length + sourceEdges.length > CANVAS_EDGE_LIMIT) return null;

  const copies = new Map(sourceNodes.map(node => [node.id, createCanvasId("node")]));
  return {
    nodes: sourceNodes.map(node => ({ ...node, id: copies.get(node.id) })),
    edges: sourceEdges.map(edge => ({ id: createCanvasId("edge"), from: copies.get(edge.from), to: copies.get(edge.to) })),
  };
}

export function fitCanvasViewport(nodes, size, padding = 96) {
  const bounds = canvasBounds(nodes);
  if (!bounds || !size.width || !size.height) return { x: size.width / 2, y: size.height / 2, zoom: 1 };
  const availableWidth = Math.max(80, size.width - padding * 2);
  const availableHeight = Math.max(80, size.height - padding * 2);
  const contentWidth = Math.max(1, bounds.maxX - bounds.minX);
  const contentHeight = Math.max(1, bounds.maxY - bounds.minY);
  const zoom = Math.max(CANVAS_MIN_ZOOM, Math.min(1.25, availableWidth / contentWidth, availableHeight / contentHeight));
  return {
    zoom,
    x: (size.width - contentWidth * zoom) / 2 - bounds.minX * zoom,
    y: (size.height - contentHeight * zoom) / 2 - bounds.minY * zoom,
  };
}

export function canvasEdgePath(from, to) {
  const fromSize = nodeSize(from);
  const toSize = nodeSize(to);
  const fromCenter = { x: from.x + fromSize.width / 2, y: from.y + fromSize.height / 2 };
  const toCenter = { x: to.x + toSize.width / 2, y: to.y + toSize.height / 2 };
  const horizontal = Math.abs(toCenter.x - fromCenter.x) >= Math.abs(toCenter.y - fromCenter.y);
  let start;
  let end;
  if (horizontal) {
    const direction = toCenter.x >= fromCenter.x ? 1 : -1;
    start = { x: fromCenter.x + direction * fromSize.width / 2, y: fromCenter.y };
    end = { x: toCenter.x - direction * toSize.width / 2, y: toCenter.y };
    const bend = Math.max(48, Math.abs(end.x - start.x) * 0.45);
    return `M ${start.x} ${start.y} C ${start.x + direction * bend} ${start.y}, ${end.x - direction * bend} ${end.y}, ${end.x} ${end.y}`;
  }
  const direction = toCenter.y >= fromCenter.y ? 1 : -1;
  start = { x: fromCenter.x, y: fromCenter.y + direction * fromSize.height / 2 };
  end = { x: toCenter.x, y: toCenter.y - direction * toSize.height / 2 };
  const bend = Math.max(48, Math.abs(end.y - start.y) * 0.45);
  return `M ${start.x} ${start.y} C ${start.x} ${start.y + direction * bend}, ${end.x} ${end.y - direction * bend}, ${end.x} ${end.y}`;
}

export function childCanvasPosition(node, direction, occupied = []) {
  const { width, height } = nodeSize(node);
  const candidate = direction === "left" ? { x: node.x - width - 100, y: node.y }
    : direction === "up" ? { x: node.x, y: node.y - height - 116 }
      : direction === "down" ? { x: node.x, y: node.y + height + 116 }
        : { x: node.x + width + 120, y: node.y };
  const vertical = direction === "left" || direction === "right";
  for (let attempt = 0; attempt < 12; attempt += 1) {
    const collision = occupied.some(other => {
      const size = nodeSize(other);
      return candidate.x < other.x + size.width + 16 && candidate.x + width + 16 > other.x
        && candidate.y < other.y + size.height + 16 && candidate.y + height + 16 > other.y;
    });
    if (!collision) break;
    if (vertical) candidate.y += height + 28;
    else candidate.x += width + 40;
  }
  return candidate;
}

export function freeCanvasPosition(node, occupied = [], gap = 32) {
  const size = nodeSize(node);
  const collides = (candidate) => occupied.some((other) => {
    const otherSize = nodeSize(other);
    return candidate.x < other.x + otherSize.width + gap
      && candidate.x + size.width + gap > other.x
      && candidate.y < other.y + otherSize.height + gap
      && candidate.y + size.height + gap > other.y;
  });
  const stepX = size.width + gap;
  const stepY = size.height + gap;
  const offsets = [{ x: 0, y: 0 }];
  for (let ring = 1; ring <= 8; ring += 1) {
    for (let y = -ring; y <= ring; y += 1) offsets.push({ x: ring, y });
    for (let x = ring - 1; x >= -ring; x -= 1) offsets.push({ x, y: ring });
    for (let y = ring - 1; y >= -ring; y -= 1) offsets.push({ x: -ring, y });
    for (let x = -ring + 1; x < ring; x += 1) offsets.push({ x, y: -ring });
  }
  const offset = offsets.find(({ x, y }) => !collides({ x: node.x + x * stepX, y: node.y + y * stepY })) || offsets.at(-1);
  return { x: node.x + offset.x * stepX, y: node.y + offset.y * stepY };
}

export function nodesInCanvasRect(nodes, rect) {
  const left = Math.min(rect.x1, rect.x2);
  const right = Math.max(rect.x1, rect.x2);
  const top = Math.min(rect.y1, rect.y2);
  const bottom = Math.max(rect.y1, rect.y2);
  if (left === right || top === bottom) return [];
  return nodes.filter((node) => {
    const { width, height } = nodeSize(node);
    return node.x < right && node.x + width > left && node.y < bottom && node.y + height > top;
  }).map(({ id }) => id);
}

export function canvasNodeSize(node) {
  return nodeSize(node);
}
