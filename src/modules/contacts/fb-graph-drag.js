const frameMs = 1000 / 60;
const dragDamping = 0.64;
const spring = 0.2;

function snapshot(node, coupling = 0) {
  return { node, x: node.x, y: node.y, vx: 0, vy: 0, coupling };
}

// An interaction perturbs the settled positions of the grabbed node and its
// direct neighbors. Their springs relax locally, so the overview stays put
// even when a busy hub is pulled far from its cluster.
export function createGraphDrag(graph, node, scale, motion) {
  const root = snapshot(node);
  const neighbors = [...new Set(graph.adjacency.get(node.id))]
    .filter(id => id !== node.id)
    .map(id => snapshot(graph.byId.get(id), 0.18 + 0.37 / Math.sqrt(graph.adjacency.get(id).length)));
  const movingNodes = [node, ...neighbors.map(item => item.node)];
  const reach = Math.min(100, 42 / scale);
  const speedLimit = Math.min(16, 7 / scale);
  const tolerance = 0.2 / Math.max(1, scale);
  let lastMove;
  let targetX = root.x;
  let targetY = root.y;
  let released = false;

  function restoreNeighbors() {
    for (const item of neighbors) {
      item.node.x = item.x;
      item.node.y = item.y;
      item.vx = item.vy = 0;
    }
  }

  function finish(cancelled = false) {
    node.x = cancelled ? root.x : targetX;
    node.y = cancelled ? root.y : targetY;
    restoreNeighbors();
  }

  function move(x, y, time) {
    if (x === targetX && y === targetY) return;
    const elapsed = Math.max(8, time - (lastMove ?? time - frameMs));
    const vx = (x - targetX) * frameMs / elapsed;
    const vy = (y - targetY) * frameMs / elapsed;
    const speed = Math.hypot(vx, vy);
    const factor = speed > speedLimit ? speedLimit / speed : 1;
    root.vx = vx * factor;
    root.vy = vy * factor;
    lastMove = time;
    node.x = targetX = x;
    node.y = targetY = y;
  }

  function release(time) {
    released = true;
    if (!motion || time - lastMove > 90) root.vx = root.vy = 0;
  }

  function step(elapsed) {
    if (!motion) return false;
    const dt = Math.min(1.5, elapsed / frameMs);
    const damping = dragDamping ** dt;
    const relax = (item, x, y) => {
      item.vx = (item.vx + (x - item.node.x) * spring * dt) * damping;
      item.vy = (item.vy + (y - item.node.y) * spring * dt) * damping;
      item.node.x += item.vx * dt;
      item.node.y += item.vy * dt;
      if (Math.hypot(item.node.x - x, item.node.y - y, item.vx, item.vy) > tolerance) return true;
      item.node.x = x;
      item.node.y = y;
      item.vx = item.vy = 0;
      return false;
    };

    let moving = released && relax(root, targetX, targetY);
    const dx = released ? 0 : targetX - root.x;
    const dy = released ? 0 : targetY - root.y;
    const distance = Math.hypot(dx, dy);
    const pull = distance ? reach * Math.tanh(distance / reach) / distance : 0;
    for (const item of neighbors) {
      const movingNeighbor = relax(item, item.x + dx * pull * item.coupling, item.y + dy * pull * item.coupling);
      moving ||= movingNeighbor;
    }
    return moving;
  }

  return {
    node, movingNodes, move, release, step, finish,
    get released() { return released; },
    reduceMotion() {
      motion = false;
      restoreNeighbors();
    },
  };
}
