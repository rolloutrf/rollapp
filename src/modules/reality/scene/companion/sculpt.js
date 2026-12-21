import * as T from "three/webgpu";
const { sin, cos, PI } = Math;

export function crossSection(rings, y) {
  let i = 0;
  while (i < rings.length - 2 && y > rings[i + 1][0]) i++;
  const a = rings[Math.max(i - 1, 0)],
    b = rings[i];
  const c = rings[i + 1],
    d = rings[Math.min(i + 2, rings.length - 1)];
  const h = c[0] - b[0],
    t = (y - b[0]) / h;
  return [1, 2, 3].map((k) => {
    const m = ((c[k] - a[k]) * h) / (c[0] - a[0]);
    const n = ((d[k] - b[k]) * h) / (d[0] - b[0]);
    return b[k] + (c[k] - b[k]) * t * t * (3 - 2 * t) + t * (1 - t) * (m * (1 - t) - n * t);
  });
}

// Stitch curved surfaces into one draw call per finish. No image or UV overlay.
export function patches(parent, roughness) {
  const positions = [],
    colors = [],
    indices = [];
  function grid(nx, ny, vertex, flip = false) {
    const start = positions.length / 3;
    for (let j = 0; j <= ny; j++) {
      for (let i = 0; i <= nx; i++) {
        const [x, y, z, color] = vertex(i / nx, j / ny);
        positions.push(x, y, z);
        colors.push(color.r, color.g, color.b);
        if (!i || !j) continue;
        const d = start + j * (nx + 1) + i,
          a = d - nx - 2,
          b = a + 1,
          c = d - 1;
        if (flip) indices.push(a, c, b, b, c, d);
        else indices.push(a, b, c, c, b, d);
      }
    }
  }
  function oval(x, y, z, rx, ry, rz, color) {
    grid(18, 12, (s, t) => {
      const a = 2 * PI * s,
        b = PI * (t - 0.5);
      return [x + rx * sin(a) * cos(b), y + ry * sin(b), z + rz * cos(a) * cos(b), color];
    });
  }
  function mesh() {
    const g = new T.BufferGeometry();
    g.setIndex(indices);
    g.setAttribute("position", new T.Float32BufferAttribute(positions, 3));
    g.setAttribute("color", new T.Float32BufferAttribute(colors, 3));
    g.computeVertexNormals();
    const m = new T.Mesh(g, new T.MeshStandardMaterial({ vertexColors: true, roughness, side: T.DoubleSide }));
    m.castShadow = true;
    parent.add(m);
    return m;
  }
  return { grid, oval, mesh };
}
