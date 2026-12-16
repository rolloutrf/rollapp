const turn = Math.PI * 2;

export function focusEdgeRoutes(source, neighbors, pixel) {
  const routes = neighbors.flatMap(neighbor => {
    const dx = neighbor.x - source.x;
    const dy = neighbor.y - source.y;
    const distance = Math.hypot(dx, dy);
    return distance ? [{ neighbor, dx, dy, distance, angle: Math.atan2(dy, dx), bend: 0 }] : [];
  }).sort((a, b) => a.angle - b.angle);
  if (routes.length < 2) return routes;

  const gap = (a, b) => (b.angle - a.angle + turn) % turn;
  let start = 0;
  let widestGap = gap(routes.at(-1), routes[0]);
  for (let i = 1; i < routes.length; i += 1) {
    const nextGap = gap(routes[i - 1], routes[i]);
    if (nextGap > widestGap) {
      widestGap = nextGap;
      start = i;
    }
  }

  // Starting after the widest gap keeps nearby spokes together across ±π.
  const ordered = routes.slice(start).concat(routes.slice(0, start));
  let first = 0;
  while (first < ordered.length) {
    let end = first + 1;
    for (; end < ordered.length; end += 1) {
      const a = ordered[end - 1];
      const b = ordered[end];
      const angle = gap(a, b);
      if (angle > 0.115 || angle * Math.min(a.distance, b.distance) * 0.65 > 4 * pixel) break;
    }
    const middle = (first + end - 1) / 2;
    const step = Math.min(16, 20 / Math.max(1, middle - first)) * pixel;
    for (let i = first; i < end; i += 1) {
      const route = ordered[i];
      const limit = route.distance * 0.17;
      route.bend = Math.max(-limit, Math.min(limit, (i - middle) * step));
    }
    first = end;
  }
  return ordered;
}

function pointOnEdge(source, { dx, dy, distance, bend }, fraction) {
  const offset = (2 * fraction * (1 - fraction) * bend) / distance;
  return {
    x: source.x + dx * fraction - dy * offset,
    y: source.y + dy * fraction + dx * offset,
  };
}

export function traceFocusEdge(ctx, source, route, from = 0, to = 1) {
  const start = pointOnEdge(source, route, from);
  const end = pointOnEdge(source, route, to);
  ctx.moveTo(start.x, start.y);
  if (!route.bend) {
    ctx.lineTo(end.x, end.y);
    return;
  }

  // A quadratic segment is determined by its endpoints and midpoint.
  const middle = pointOnEdge(source, route, (from + to) / 2);
  ctx.quadraticCurveTo(
    2 * middle.x - (start.x + end.x) / 2,
    2 * middle.y - (start.y + end.y) / 2,
    end.x,
    end.y,
  );
}
