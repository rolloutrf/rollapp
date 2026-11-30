import { z } from "zod";

export const CANVAS_COLORS = ["violet", "blue", "mint", "amber", "rose", "slate"];
export const CANVAS_NODE_KINDS = ["idea", "sticky", "text"];
export const CANVAS_NODE_LIMIT = 500;
export const CANVAS_EDGE_LIMIT = 1000;
export const CANVAS_COORDINATE_LIMIT = 10_000_000;

const unpairedSurrogates = /[\uD800-\uDFFF]/gu;
export function canvasString(value, max) {
  return String(value).replaceAll("\0", "").slice(0, max).replace(unpairedSurrogates, "\uFFFD");
}

const safeString = (max) => z.string().max(max).refine(value => value === canvasString(value, max));
const id = safeString(160).refine(Boolean);
const coordinate = z.number().min(-CANVAS_COORDINATE_LIMIT).max(CANVAS_COORDINATE_LIMIT);
const node = z.object({
  id, kind: z.enum(CANVAS_NODE_KINDS), x: coordinate, y: coordinate,
  text: safeString(500), color: z.enum(CANVAS_COLORS),
}).strict();
const edge = z.object({ id, from: id, to: id }).strict();

export const canvasContentSchema = z.object({
  version: z.literal(1),
  nodes: z.array(node).max(CANVAS_NODE_LIMIT),
  edges: z.array(edge).max(CANVAS_EDGE_LIMIT),
}).strict().refine(({ nodes, edges }) => {
  const ids = new Set(nodes.map(node => node.id));
  return ids.size === nodes.length && new Set(edges.map(edge => edge.id)).size === edges.length
    && edges.every(edge => edge.from !== edge.to && ids.has(edge.from) && ids.has(edge.to));
});

export const emptyCanvasContent = () => ({ version: 1, nodes: [], edges: [] });
