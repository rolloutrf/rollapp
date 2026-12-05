// Pure force-layout engine for the Facebook friends network graph. Shared by
// the contacts "Граф связей" view (contact-fb-graph.jsx) and the standalone
// preview page (fb-graph/preview.html) so tuning happens in one place.
// No React, no DOM: buildGraph seeds deterministically and runTick advances
// one simulation step.

export const DEFAULT_PHYSICS = {
  spring: 0.05,          // attraction along edges toward the resting length
  springLength: 50,
  neighborRepulsion: 3000, // short-range push between nodes sharing an edge
  neighborRepulsionRange: 26, // px; only bonded pairs closer than this push apart
  maxPairForce: 6,       // per-pair force cap
  centering: 0.005,      // pull toward canvas centre
  damping: 0.85,
  maxStep: 18,
  alpha: 1,              // global force scale; callers decay it to freeze the layout
};

export const ALPHA_FLOOR = 0.02;
export const ALPHA_DECAY = 0.995;

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

// Deterministic pseudo-random jitter (mulberry32) so seeds look organic but
// screenshots stay reproducible.
function jitter(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function seedPositions(graphNodes) {
  // Uniform random disc with a hole in the middle: deterministic, organic
  // looking, and unbiased (no community structure is used).
  const rand = jitter(0x5eed);
  graphNodes.forEach((node) => {
    const angle = rand() * Math.PI * 2;
    const radius = 60 + Math.sqrt(rand()) * 560;
    node.x = Math.cos(angle) * radius;
    node.y = Math.sin(angle) * radius;
    node.vx = 0;
    node.vy = 0;
  });
}

export function buildGraph({ nodes, links }) {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const rand = jitter(0x51eed);
  const graphNodes = nodes.map((node) => ({
    ...node,
    x: 0, y: 0, vx: 0, vy: 0,
    r: 2.4 + Math.sqrt(Math.max(1, node.degree || 1)) * 1.35,
  }));
  const adjacency = new Map(graphNodes.map((node) => [node.id, []]));
  const graphLinks = [];
  for (const link of links) {
    const source = byId.get(link.source);
    const target = byId.get(link.target);
    if (!source || !target) continue;
    // Random resting length per edge has the same anti-crystal role.
    graphLinks.push({ source: source.id, target: target.id, rest: 0.7 + rand() * 0.9 });
    adjacency.get(link.source)?.push(link.target);
    adjacency.get(link.target)?.push(link.source);
  }
  seedPositions(graphNodes);
  return { nodes: graphNodes, links: graphLinks, adjacency, byId };
}

export function runTick(graph, width, height, physics = DEFAULT_PHYSICS) {
  const nodes = graph.nodes;
  const alpha = physics.alpha == null ? 1 : physics.alpha;
  // All forces act along graph edges: springs relax bonded pairs toward their
  // (jittered) resting length, and a short-range repulsion keeps bonded nodes
  // from overlapping. There is deliberately NO global repulsion — in a sparse
  // graph it crystallizes edge-less nodes into a hex lattice.
  for (const link of graph.links) {
    const a = graph.byId.get(link.source);
    const b = graph.byId.get(link.target);
    if (!a || !b) continue;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const distSq = Math.max(1, dx * dx + dy * dy);
    const dist = Math.sqrt(distSq);
    let force = (dist - physics.springLength * (link.rest || 1)) * physics.spring;
    const range = physics.neighborRepulsionRange;
    if (dist < range) {
      force -= Math.min(physics.neighborRepulsion / distSq, physics.maxPairForce);
    }
    force *= alpha;
    const fx = (dx / dist) * force;
    const fy = (dy / dist) * force;
    a.vx += fx; a.vy += fy;
    b.vx -= fx; b.vy -= fy;
  }
  let energy = 0;
  for (const node of nodes) {
    node.vx = (node.vx + (width / 2 - node.x) * physics.centering * alpha) * physics.damping;
    node.vy = (node.vy + (height / 2 - node.y) * physics.centering * alpha) * physics.damping;
    node.x += clamp(node.vx, -physics.maxStep, physics.maxStep);
    node.y += clamp(node.vy, -physics.maxStep, physics.maxStep);
    energy += node.vx * node.vx + node.vy * node.vy;
  }
  // Mean squared speed; callers use it to stop simulating once the layout settles.
  return energy / Math.max(1, nodes.length);
}
