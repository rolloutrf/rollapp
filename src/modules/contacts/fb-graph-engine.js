// Force-directed layout engine for the Facebook friend graph.
//
// Force model (all forces are velocity increments, damped per tick):
//   1. Edge springs relax bonded pairs toward a jittered resting length; the
//      per-edge jitter breaks the crystalline symmetry that uniform springs
//      produce in a sparse graph.
//   2. A short-range, linearly decaying repulsion between ALL node pairs
//      within `repulsionRange` keeps the cloud from collapsing into a point.
//      It is deliberately range-limited (spatial hash grid) and linear — a
//      1/d² global charge either crystallizes edge-less nodes into a hex
//      lattice or, when removed entirely, lets the graph fall into a blob.
//   3. A weak centroid correction contains global drift; it acts on the
//      cloud's centroid only, so it can never collapse the layout (a
//      per-node spring toward the canvas center does exactly that).
//
// Layout runs once, before the canvas is shown. Pointer gestures change the
// viewport or the selected node without restarting the force calculation.
const LAYOUT_STEPS = 48;
const COOLING_FACTOR = Math.pow(0.02, 1 / (LAYOUT_STEPS - 1));
const DEFAULT_PHYSICS = {
  spring: 0.02,
  springLength: 46,
  repulsionRange: 30,
  repulsion: 0.55,
  centroidGain: 0.02,
  damping: 0.85,
  maxStep: 18,
  alpha: 1,
};

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

// Deterministic PRNG (mulberry32) so layouts are reproducible run to run.
function jitter(seed) {
  let a = seed >>> 0;
  return function next() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function seedPositions(graphNodes) {
  // Community-aware seeding: each detected community gets its own disc on a
  // sunflower spiral sized by membership. Springs then tighten the local
  // structure and bridge edges pull genuinely connected communities together,
  // while unrelated communities never intermix (pure force separation cannot
  // un-mix 490 overlapping communities once the simulation starts).
  const rand = jitter(0x5eed);
  const groups = new Map();
  for (const node of graphNodes) {
    const key = node.community == null ? `solo:${node.id}` : `c:${node.community}`;
    let members = groups.get(key);
    if (!members) {
      members = [];
      groups.set(key, members);
    }
    members.push(node);
  }
  const ordered = [...groups.values()].sort(
    (a, b) => b.length - a.length || (a[0].id < b[0].id ? -1 : 1),
  );
  const GOLDEN_ANGLE = 2.399963229728653;
  let previousRadius = 0;
  ordered.forEach((members, index) => {
    const groupRadius = 30 * Math.sqrt(members.length);
    // Seed discs overlap heavily on a compact sunflower; the spring/repulsion
    // pass relaxes overlaps into separated organic blobs (verified visually).
    // A sqrt(index) or cumulative spiral either empties the centre into a ring
    // or marches the discs ~100k px apart, which fit-to-view renders invisible.
    const spiralRadius = index === 0 ? 0 : previousRadius + groupRadius + 34;
    previousRadius = groupRadius;
    const angle = index * GOLDEN_ANGLE;
    const cx = Math.cos(angle) * spiralRadius;
    const cy = Math.sin(angle) * spiralRadius;
    for (const node of members) {
      const localAngle = rand() * Math.PI * 2;
      const localRadius = Math.sqrt(rand()) * groupRadius * 0.8;
      node.x = cx + Math.cos(localAngle) * localRadius;
      node.y = cy + Math.sin(localAngle) * localRadius;
      node.vx = 0;
      node.vy = 0;
    }
  });
}

// A stable pseudo-direction for (near-)coincident pairs, derived from the
// edge index, so overlapping nodes separate instead of sitting on a zero
// direction vector forever.
function scatterDirection(link) {
  const rand = jitter(0xd15c + link.offset * 2654435761);
  const angle = rand() * Math.PI * 2;
  return { x: Math.cos(angle) * 0.01, y: Math.sin(angle) * 0.01 };
}

export function buildGraph({ nodes, links }, positions) {
  const rand = jitter(0x51eed);
  const graphNodes = nodes.map((node, index) => ({
    ...node,
    x: positions?.[2 * index] ?? 0,
    y: positions?.[2 * index + 1] ?? 0,
    vx: 0,
    vy: 0,
    r: 2.4 + Math.sqrt(Math.max(1, node.degree || 1)) * 1.35,
  }));
  // byId must reference the graphNode copies, not the raw payload objects:
  // springs, rendering and hit-testing all read positions through byId.
  const byId = new Map(graphNodes.map((node) => [node.id, node]));
  const adjacency = new Map(graphNodes.map((node) => [node.id, []]));
  const graphLinks = [];
  let offset = 0;
  for (const link of links) {
    const source = byId.get(link.source);
    const target = byId.get(link.target);
    if (!source || !target) continue;
    // Random resting length per edge has the same anti-crystal role.
    graphLinks.push({ source: source.id, target: target.id, rest: 0.7 + rand() * 0.9, offset: offset++ });
    adjacency.get(link.source)?.push(link.target);
    adjacency.get(link.target)?.push(link.source);
  }
  if (!positions) seedPositions(graphNodes);
  return { nodes: graphNodes, links: graphLinks, adjacency, byId };
}

export function calculateGraphPositions(topology) {
  const graph = buildGraph(topology);
  const positions = new Float32Array(graph.nodes.length * 2);
  if (!graph.nodes.length) return positions;

  const physics = { ...DEFAULT_PHYSICS };
  for (let step = 0; step < LAYOUT_STEPS; step += 1) {
    runTick(graph, physics);
    physics.alpha *= COOLING_FACTOR;
  }
  graph.nodes.forEach(({ x, y }, index) => {
    positions[2 * index] = x;
    positions[2 * index + 1] = y;
  });
  return positions;
}

function runTick(graph, physics) {
  const nodes = graph.nodes;
  const { alpha } = physics;

  // 1. Edge springs.
  for (const link of graph.links) {
    const a = graph.byId.get(link.source);
    const b = graph.byId.get(link.target);
    if (!a || !b) continue;
    let dx = b.x - a.x;
    let dy = b.y - a.y;
    let distSq = dx * dx + dy * dy;
    if (distSq < 1e-6) {
      const scatter = scatterDirection(link);
      dx = scatter.x;
      dy = scatter.y;
      distSq = dx * dx + dy * dy;
    }
    const dist = Math.sqrt(distSq);
    const force = (dist - physics.springLength * (link.rest || 1)) * physics.spring * alpha;
    const fx = (dx / dist) * force;
    const fy = (dy / dist) * force;
    a.vx += fx;
    a.vy += fy;
    b.vx -= fx;
    b.vy -= fy;
  }

  // 2. Short-range repulsion between all pairs (spatial hash grid; each
  // ordered pair is met from both sides, so the effective strength is 2x
  // `repulsion` — tuned with that in mind).
  const range = physics.repulsionRange;
  const cell = range;
  // Numeric cell keys (packed coordinate pair) keep the hash grid cheap;
  // cell coordinates stay far inside the offset for any realistic canvas.
  const GRID_OFFSET = 4096;
  const GRID_STRIDE = 8192;
  const cellKey = (gx, gy) => (gx + GRID_OFFSET) * GRID_STRIDE + gy + GRID_OFFSET;
  const grid = new Map();
  for (const node of nodes) {
    const gx = Math.floor(node.x / cell);
    const gy = Math.floor(node.y / cell);
    const key = cellKey(gx, gy);
    let entry = grid.get(key);
    if (!entry) {
      entry = { gx, gy, items: [] };
      grid.set(key, entry);
    }
    entry.items.push(node);
  }
  const strength = physics.repulsion * alpha;
  const rangeSq = range * range;
  const applyPair = (a, b) => {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const distSq = dx * dx + dy * dy;
    if (distSq >= rangeSq || distSq < 1e-12) return;
    const dist = Math.sqrt(distSq);
    const force = strength * (1 - dist / range);
    const fx = (dx / dist) * force;
    const fy = (dy / dist) * force;
    a.vx += fx;
    a.vy += fy;
    b.vx -= fx;
    b.vy -= fy;
  };
  // Each unordered pair is visited exactly once: within a cell (i < j) and
  // against the four forward neighbour cells only.
  for (const entry of grid.values()) {
    const { gx, gy, items } = entry;
    for (let i = 0; i < items.length; i += 1) {
      for (let j = i + 1; j < items.length; j += 1) applyPair(items[i], items[j]);
    }
    const forward = [
      grid.get(cellKey(gx + 1, gy)),
      grid.get(cellKey(gx - 1, gy + 1)),
      grid.get(cellKey(gx, gy + 1)),
      grid.get(cellKey(gx + 1, gy + 1)),
    ];
    for (const neighbour of forward) {
      if (!neighbour) continue;
      for (const a of items) {
        for (const b of neighbour.items) applyPair(a, b);
      }
    }
  }

  // 3. Weak centroid correction: shift the whole cloud toward the graph-space
  // origin (the canvas center at draw time) without changing its internal
  // shape. The target is (0, 0), not (width/2, height/2): node coordinates
  // live in graph space and the renderer adds the canvas-center offset.
  let meanX = 0;
  let meanY = 0;
  for (const node of nodes) {
    meanX += node.x;
    meanY += node.y;
  }
  meanX /= nodes.length;
  meanY /= nodes.length;
  const corrX = -meanX * physics.centroidGain * alpha;
  const corrY = -meanY * physics.centroidGain * alpha;

  for (const node of nodes) {
    node.vx = (node.vx + corrX) * physics.damping;
    node.vy = (node.vy + corrY) * physics.damping;
    node.x += clamp(node.vx, -physics.maxStep, physics.maxStep);
    node.y += clamp(node.vy, -physics.maxStep, physics.maxStep);
  }
}
