import { stepSeat } from "./square/stage.js";
import * as THREE from "three/webgpu";
import { attribute } from "three/tsl";
import { stoneFinish, figureFinish } from "./figure-finishes.js";

// Geometry in a local frame: +X looks across the water, +Z is the camera side.
// Rings describe the silhouettes of layered cloth, limbs and facial features.
// All the pieces are baked into just three draw calls per figure.
const V = (x, y, z) => new THREE.Vector3(x, y, z);
const UP = V(0, 1, 0),
  SIDE = V(0, 0, 1),
  TAU = Math.PI * 2;
const color = (c) => new THREE.Color(c);
const fabrics = new Set([0x29313d, 0x222b3b, 0xb95235, 0x883626, 0x9a412a, 0x365675, 0x44678a]);

// The ID picks a costume and a variation of the swept haircut. Neither names
// nor photos participate, and the original fabric keys still control the folds.
function styling(id) {
  let seed = 2166136261;
  for (const ch of String(id)) seed = Math.imul(seed ^ ch.codePointAt(0), 16777619);
  const next = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  const shirt = new THREE.Color().setHSL(next(), 0.31 + next() * 0.18, 0.33 + next() * 0.09, THREE.SRGBColorSpace);
  const denim = new THREE.Color().setHSL(0.53 + next() * 0.18, 0.21, 0.15 + next() * 0.07, THREE.SRGBColorSpace);
  const palette = new Map([
    [0x29313d, denim],
    [0x222b3b, denim],
    [0xb95235, shirt],
    [0x883626, shirt.clone().multiplyScalar(0.52)],
    [0x9a412a, shirt.clone().multiplyScalar(0.72)],
    [0x365675, shirt],
    [0x22384c, shirt.clone().multiplyScalar(0.43)],
    [0x44678a, shirt.clone().multiplyScalar(1.45)],
  ]);
  const cut = {
    part: next() * 1.4 - 0.7,
    fringe: next() * 0.19,
    height: next() * 0.032,
    wave: next() * 0.006,
  };
  return { palette, cut, hair: [0x301f1e, 0x50312a, 0x3d2a23, 0x231a1b][Math.floor(next() * 4)] };
}

export function model(palette) {
  const pigment = (col) => color(palette?.get(col) ?? col);
  const pos = [],
    rgb = [],
    indices = [];
  let transform = (p) => p;
  const vertex = (v, c) => {
    const p = transform(v),
      i = pos.length / 3;
    pos.push(p.x, p.y, p.z);
    rgb.push(c.r, c.g, c.b);
    return i;
  };
  // Between the larger silhouette rings we insert finer, oblique compression
  // folds. The radius and the baked occlusion use the same fabric profile.
  function folded(col, points) {
    if (!fabrics.has(col)) return points;
    const out = [],
      isHem = col === 0x9a412a || col === 0x44678a || col === 0x883626;
    let length = 0;
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1],
        b = points[i];
      const d = a[0].distanceTo(b[0]);
      const steps = Math.min(11, Math.max(1, Math.round(d / 0.018)));
      for (let j = i === 1 ? 0 : 1; j <= steps; j++) {
        const t = j / steps;
        const q = a.map((v, k) => v.clone().lerp(b[k], t));
        q.push(length + d * t, isHem);
        out.push(q);
      }
      length += d;
    }
    return out;
  }
  // Profiles consist of parallel ellipses [cy, cx, cz, rx, rz, value].
  function rings(bands, n) {
    const start = pos.length / 3;
    bands.forEach((band, j) => {
      const [o, a, b, c, d, hem] = band;
      const cur = start + j * n;
      for (let i = 0; i < n; i++) {
        const t = (i * TAU) / n;
        let s = 1,
          tint = c;
        if (d !== undefined) {
          const f =
            61 * d + 2.5 * Math.sin(t * 2 + d * 7) + 0.76 * Math.sin(t * 3 - d * 7) + 0.67 * Math.cos(d * 21 + t);
          const tension = Math.max(0, Math.sin(f)) ** 3;
          const crease = Math.max(0, -Math.sin(f + 0.44)) ** 7;
          const stretch = 0.36 + 0.45 * (0.5 + 0.5 * Math.sin(17 * d - 3 * t));
          const amount = hem ? 0.26 : stretch * Math.min(1, d * 36, (bands[bands.length - 1][4] - d) * 36);
          s +=
            amount *
            (0.034 * tension - 0.068 * crease + 0.02 * Math.sin(3 * t + d * 5) + 0.021 * Math.cos(5 * t - d * 15));
          tint = c.clone().multiplyScalar(1 + amount * (0.073 * tension - 0.32 * crease));
        }
        vertex(
          o
            .clone()
            .addScaledVector(a, Math.cos(t) * s)
            .addScaledVector(b, Math.sin(t) * s),
          tint,
        );
        if (j) {
          const k = cur + i,
            l = cur + ((i + 1) % n);
          indices.push(k - n, k, l, k - n, l, l - n);
        }
      }
    });
    for (let i = 1; i < n - 1; i++) {
      const end = start + (bands.length - 1) * n;
      indices.push(start, start + i, start + i + 1, end, end + i + 1, end + i);
    }
  }
  function loft(col, points, n = 16) {
    rings(
      folded(
        col,
        points.map(([y, x, z, r, d, m = 1]) => [V(x, y, z), V(r, 0, 0), V(0, 0, d), pigment(col).multiplyScalar(m)]),
      ),
      n,
    );
  }
  function egg(col, x, y, z, a, b, d, n = 12) {
    const points = [],
      w = Math.max(6, (n / 2) | 0);
    for (let i = 0; i <= w; i++) {
      const t = Math.PI * (i / w - 0.5),
        s = Math.max(0.001, Math.cos(t));
      points.push([y + b * Math.sin(t), x, z, s * a, s * d]);
    }
    loft(col, points, n);
  }
  // Tube cross-sections oriented by parallel transport, preventing sleeve twists.
  function sweep(col, points, n = 12, axis = SIDE) {
    let a = axis.clone();
    const p = points.map((t) => V(...t));
    const bands = points.map(([x, y, z, w, d = w, m = 1], i) => {
      const t = p[Math.min(i + 1, p.length - 1)]
        .clone()
        .sub(p[Math.max(0, i - 1)])
        .normalize();
      if (Math.abs(t.dot(a)) > 0.99) a = Math.abs(t.y) > 0.95 ? SIDE.clone() : UP.clone();
      a.addScaledVector(t, -a.dot(t)).normalize();
      const b = a.clone().cross(t).normalize();
      return [p[i], a.clone().multiplyScalar(w), b.multiplyScalar(d), pigment(col).multiplyScalar(m)];
    });
    rings(folded(col, bands), fabrics.has(col) ? Math.max(22, n) : n);
  }
  function patch(col, pts) {
    const c = pigment(col),
      ids = pts.map((p) => vertex(V(...p), c));
    for (let i = 2; i < pts.length; i++) indices.push(ids[0], ids[i - 1], ids[i]);
  }
  function finish(name, faceted = false) {
    let g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(rgb, 3));
    g.setIndex(indices);
    if (faceted) g = g.toNonIndexed();
    g.computeVertexNormals();
    const mesh = new THREE.Mesh(
      g,
      new THREE.MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.84, side: THREE.DoubleSide }),
    );
    mesh.name = name;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    return mesh;
  }
  return {
    loft,
    egg,
    sweep,
    patch,
    finish,
    vertex,
    indices,
    pos,
    orient(fn) {
      transform = fn;
    },
  };
}

// Sample a smooth profile and sculpt the sockets, nasal bridge, cheeks and
// chin directly in the surface so the silhouette also works in profile.
export function headSculpt(g, crouching, skin, hair, gender = crouching ? "female" : "male", cut = null) {
  const { egg, sweep, vertex, indices } = g;
  const bun = gender === "female",
    bearded = gender === "male";
  let seed = bun ? 15 : 47;
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  const gauss = (x, d) => Math.exp(-((x / d) ** 2));
  const sat = (x) => Math.min(1, Math.max(0, x));
  const warm = color(crouching ? 0xde7762 : 0xbf6a54);
  const beard = color(0x34242a);
  const base = color(skin);
  const profile = [
    [-0.186, 0.094, 0.004, 0.006],
    [-0.18, 0.087, 0.041, 0.048],
    [-0.163, 0.057, 0.082, 0.082],
    [-0.141, 0.023, 0.113, 0.108],
    [-0.106, 0.014, 0.125, 0.122],
    [-0.069, 0.004, 0.14, 0.135],
    [-0.036, -0.007, 0.152, 0.143],
    [0.005, -0.01, 0.154, 0.139],
    [0.045, -0.01, 0.163, 0.14],
    [0.098, -0.018, 0.163, 0.144],
    [0.153, -0.021, 0.128, 0.124],
    [0.2, -0.037, 0.072, 0.068],
    [0.214, -0.04, 0.001, 0.001],
  ];
  const section = (y) => {
    let n = 0;
    while (n < profile.length - 2 && y >= profile[n + 1][0]) n++;
    const a = profile[n],
      b = profile[n + 1],
      p = profile[Math.max(0, n - 1)],
      q = profile[Math.min(profile.length - 1, n + 2)];
    const t = sat((y - a[0]) / (b[0] - a[0]));
    return a.map((v, j) => {
      const left = (b[j] - p[j]) / (b[0] - p[0]),
        right = (q[j] - a[j]) / (q[0] - a[0]);
      return v + (b[j] - v) * t * t * (3 - 2 * t) + t * (1 - t) * (b[0] - a[0]) * (left * (1 - t) - right * t);
    });
  };
  function depth(y, z) {
    const [, x, r, d] = section(y);
    const a = Math.abs(z);
    let h = x + r * Math.sqrt(Math.max(0, 1 - (z / d) ** 2));
    h += 0.012 * gauss(y + 0.041, 0.032) * gauss(a - 0.079, 0.035); // cheek
    h += 0.008 * gauss(y + 0.087, 0.029) * gauss(a, 0.066); // muzzle
    h -= 0.007 * gauss(y + 0.13, 0.008) * gauss(a, 0.036);
    h += 0.007 * gauss(y + 0.157, 0.022) * gauss(a, 0.04);
    h -= 0.011 * gauss(y + 0.003, 0.018) * gauss(a - 0.061, 0.036);
    h += 0.006 * gauss(y - 0.024, 0.013) * gauss(a - 0.064, 0.049);
    h += 0.009 * gauss(y + 0.007, 0.011) * gauss(a - 0.066, 0.022); // lid
    h += 0.026 * gauss(y + 0.032, 0.046) * gauss(a, 0.017); // nose
    h += 0.027 * gauss(y + 0.055, 0.015) * gauss(a, 0.017);
    h += 0.016 * gauss(y + 0.063, 0.01) * gauss(a - 0.02, 0.011);
    h += 0.006 * gauss(y + 0.096, 0.012) * gauss(a, 0.033);
    if (!bun) h += (bearded ? 0.009 : 0.0045) * gauss(y + 0.14, 0.048);
    return h;
  }
  function grid(cols, rows, fn) {
    const start = g.pos.length / 3;
    for (let j = 0; j <= rows; j++)
      for (let i = 0; i < cols; i++) {
        const k = start + j * cols + i,
          h = start + j * cols + ((i + 1) % cols);
        fn((i * TAU) / cols, j / rows);
        if (j) indices.push(k - cols, k, h, k - cols, h, h - cols);
      }
  }
  grid(82, 60, (u, t) => {
    const y = -0.186 + t * 0.4;
    const [, x, r, d] = section(y);
    let z = d * Math.sin(u),
      l = Math.cos(u);
    const face = l > 0;
    const px = face ? depth(y, z) : x + r * l;
    const a = Math.abs(z);
    const shade = base.clone();
    if (face) {
      shade.lerp(
        warm,
        0.42 * gauss(y + 0.05, 0.038) * gauss(a - 0.076, 0.051) + 0.38 * gauss(y + 0.055, 0.025) * gauss(a, 0.036),
      );
      shade.multiplyScalar(
        1 - 0.36 * gauss(y, 0.024) * gauss(a - 0.063, 0.031) - 0.39 * gauss(y + 0.072, 0.008) * gauss(a, 0.03),
      );
    }
    shade.multiplyScalar(0.9 + 0.085 * Math.abs(l) + 0.048 * random());
    if (bearded) {
      const stubble =
        sat((-y - 0.143 + 0.1 * Math.pow(a / 0.136, 2.6)) * 65 + random() * 0.3) +
        0.79 * gauss(y + 0.085 - 0.0, 0.012) * gauss(a, 0.041);
      const side = sat((a - 0.12) * 90) * sat((0.05 - y) * 40);
      shade.lerp(beard, Math.min(0.97, Math.max(stubble, side) * (0.85 + random() * 0.35)));
    }
    vertex(V(px, y, z), shade);
  });
  const lip = crouching ? 0xac5353 : 0x91483e;
  const line = (col, pts, n = 7) =>
    sweep(
      col,
      pts.map(([z, y, r, offset = 0.001]) => [depth(y, z) + offset, y, z, r]),
      n,
      UP,
    );
  for (const s of [-1, 1]) {
    const at = (col, pts, n) =>
      line(
        col,
        pts.map(([z, ...p]) => [z * s, ...p]),
        n,
      );
    at(lip, [
      [0, -0.098, 0.003],
      [0.011, -0.097, 0.0045],
      [0.021, -0.099, 0.003],
      [0.037, -0.101, 0.002],
      [0.045, -0.099, 0.0006],
    ]);
    at(crouching ? 0xd78073 : 0xb36c5c, [
      [0, -0.106, 0.0048],
      [0.017, -0.106, 0.004],
      [0.029, -0.104, 0.002],
      [0.041, -0.1, 0.0008],
    ]);
    at(0x5a322d, [
      [0, -0.102, 0.001, 0.004],
      [0.011, -0.102, 0.0016, 0.005],
      [0.024, -0.102, 0.0013, 0.004],
      [0.044, -0.1, 0.0007, 0.002],
    ]);
    at(0x673730, [
      [0.008, -0.068, 0.001],
      [0.014, -0.068, 0.0024],
      [0.022, -0.066, 0.002],
      [0.025, -0.065, 0.0003],
    ]);
    at(0x582f2b, [
      [0.032, 0.004, 0.0001],
      [0.047, 0.011, 0.001],
      [0.066, 0.013, 0.0016],
      [0.081, 0.01, 0.0013],
      [0.092, 0.005, 0.0003],
    ]);
    if (!crouching) {
      const rows = 7,
        cols = 24;
      const begin = g.pos.length / 3;
      for (let j = 0; j <= rows; j++)
        for (let i = 0; i <= cols; i++) {
          const t = i / cols,
            u = j / rows,
            z = 0.034 + 0.056 * t;
          const y = -0.008 + 0.006 * t + Math.sin(t * Math.PI) * (0.017 * u - 0.007);
          const r = Math.hypot(z - 0.061, y + 0.005);
          const hue = r < 0.004 ? 0x18131a : r < 0.0085 ? 0x4c3023 : 0xbba69b;
          const a = begin + j * (cols + 1) + i;
          vertex(
            V(depth(y, z) + 0.002 + 0.002 * Math.sin(t * Math.PI), y, s * z),
            color(hue).multiplyScalar(0.72 + 0.32 * Math.sin(Math.PI * u)),
          );
          if (i && j) indices.push(a - cols - 2, a - cols - 1, a, a - cols - 2, a, a - 1);
        }
      egg(0xeee1d1, depth(-0.003, 0.063) + 0.004, -0.002, s * 0.063, 0.001, 0.0011, 0.0011, 7);
      at(0x8e5446, [
        [0.034, -0.008, 0.0006],
        [0.046, -0.01, 0.0016, 0.003],
        [0.062, -0.012, 0.0018, 0.003],
        [0.079, -0.009, 0.0019, 0.004],
        [0.09, -0.002, 0.0004],
      ]);
    }
    const q = crouching ? -0.011 : 0.005;
    at(0x26171c, [
      [0.032, -0.008, 0.0003],
      [0.047, q, 0.0017, 0.003],
      [0.059, q, 0.0025, 0.005],
      [0.073, q + 0.0007, 0.0026, 0.005],
      [0.085, q + 0.0015, 0.002, 0.004],
      [0.094, -0.003, 0.001],
    ]);
    at(hair, [
      [0.026, 0.023, 0.001],
      [0.035, 0.024, 0.004],
      [0.052, 0.028, 0.006],
      [0.071, 0.031, 0.005],
      [0.086, 0.031, 0.004],
      [0.099, 0.025, 0.002],
      [0.103, 0.02, 0.0004],
    ]);
    if (bun && crouching)
      for (let j = 0; j < 9; j++) {
        const z = 0.051 + j * 0.0044;
        at(
          0x25151b,
          [
            [z, q, 0.0008, 0.003],
            [z + 0.006, q - 0.003, 0.0007, 0.008],
            [z + 0.013, q - 0.003, 0.0002, 0.012],
          ],
          4,
        );
      }
    // Ear helix and concha
    egg(skin, -0.029, -0.026, 0.137 * s, 0.026, 0.046, 0.015, 20);
    egg(crouching ? 0xbb6657 : 0x9b5443, -0.026, -0.023, 0.15 * s, 0.013, 0.023, 0.004, 16);
    sweep(
      skin,
      [
        [-0.02, -0.064, 0.146 * s, 0.005],
        [-0.039, -0.05, 0.15 * s, 0.005],
        [-0.05, -0.023, 0.154 * s, 0.006],
        [-0.052, 0.001, 0.155 * s, 0.005],
        [-0.042, 0.014, 0.155 * s, 0.005],
        [-0.022, 0.017, 0.154 * s, 0.005],
        [-0.01, 0.004, 0.152 * s, 0.005],
        [-0.022, -0.004, 0.153 * s, 0.003],
      ],
      7,
    );
    sweep(
      skin,
      [
        [-0.021, -0.045, 0.152 * s, 0.004],
        [-0.035, -0.035, 0.153 * s, 0.005],
        [-0.033, -0.018, 0.154 * s, 0.003],
        [-0.021, -0.009, 0.153 * s, 0.001],
      ],
      7,
    );
    if (bun) egg(0xe5b968, -0.022, -0.061, 0.149 * s, 0.006, 0.007, 0.006, 12);
  }
  // Swept hair. Build wavy locks over the scalp with finer individual strands
  // following the same flow, from the fringe down towards the nape.
  function scalp(u, t, puff = 0) {
    const c = Math.cos(u),
      s = Math.sin(u),
      side = Math.abs(s);
    const edge =
      -0.22 + 0.58 * c + 0.155 * side * side + 0.055 * Math.sin(u * 5) * Math.max(0, c) + 0.025 * Math.cos(u * 17);
    let v = (1 - t) * edge + t * 1.566;
    let a = u + 0.58 * t - 0.36 * t * t;
    const corrugation =
      0.0024 * Math.sin(26 * u + t * 4) + 0.0022 * Math.sin(9 * u + t * 3) + 0.0008 * Math.cos(u * 77 - t * 3);
    let h = puff + corrugation + 0.012 + 0.006 * c * c * (1 - t) - 0.038 * sat(1.6 - t * 13) - 0.045 * sat(0.46 - v);
    if (cut) {
      // Deform all layers together and taper towards the hairline and crown.
      const arch = Math.sin(Math.PI * sat(t));
      a += cut.part * arch;
      v -= cut.fringe * Math.max(0, c) * (1 - t);
      h += cut.height * sat(t * 2) + arch * (0.003 + cut.wave * (1 + Math.sin(8 * u + 7 * t)));
    }
    return V(
      -0.021 + (0.186 + h) * Math.cos(v) * Math.cos(a),
      0.027 + (0.202 + h) * Math.sin(v),
      (0.161 + h) * Math.cos(v) * Math.sin(a),
    );
  }
  grid(88, 18, (u, t) => {
    const col = color(hair).multiplyScalar(0.77 + random() * 0.31 + 0.22 * Math.sin(26 * u + t * 4));
    vertex(scalp(u, t), col);
  });
  const sheen = color(bun ? 0x412c24 : 0x4f3026);
  for (let i = 0; i < 68; i++) {
    const u = ((i + random()) / 68) * TAU,
      points = [];
    const length = 0.28 + random() * 0.71,
      start = random() * 0.17 + 0.022;
    const hue = color(hair).lerp(sheen, random() ** 3 * 0.82);
    const width = 0.00051 + random() * 0.00075;
    const puff = random() * 0.0018;
    for (let j = 0; j <= 7; j++) {
      const t = j / 7;
      const p = scalp(u + 0.03 * Math.sin(4 * t + u), Math.min(0.986, start + t * length), puff);
      points.push([p.x, p.y, p.z, width * (0.12 + Math.sin(Math.PI * t))]);
    }
    sweep(hue, points, 3);
  }
  if (bun) {
    egg(hair, -0.185, 0.163, 0, 0.091, 0.094, 0.09, 22);
    for (let j = 0; j < 30; j++) {
      const u = (j * TAU) / 30,
        pts = [];
      for (let i = 0; i <= 12; i++) {
        const a = Math.PI * (i / 12 - 0.5),
          m = u + a * 0.73;
        const r = 0.092 + Math.sin(u * 6) * 0.005;
        pts.push([
          -0.185 + r * Math.cos(a) * Math.cos(m),
          0.163 + r * Math.sin(a),
          r * Math.cos(a) * Math.sin(m),
          0.002 + random() * 0.0035,
        ]);
      }
      sweep(color(hair).lerp(sheen, random() * 0.27), pts, 4);
    }
  }
  // The upper locks run from the temples towards the crown. The lower
  // lengths gather around the ear instead of ending in a single hairline.
  for (const s of [-1, 1]) {
    for (let i = 0; i < 32; i++) {
      const k = (i + random()) / 32;
      const u = 0.19 + 1.24 * k;
      const start = 0.03 + random() * 0.12;
      const end = 1.71 + 0.92 * k + random() * 0.37;
      const points = [];
      const puff = 0.0001 + random() * 0.001 + 0.002 * (1 - k);
      for (let j = 0; j <= 12; j++) {
        const t = j / 12;
        const angle = u + (end - u) * t;
        const arch = Math.sin(t * Math.PI);
        const v = start + 0.27 * (1 - k) + arch * 0.17 - 0.21 * t;
        const r = puff * (0.44 + arch);
        const p = scalp(angle * s, v, r);
        points.push([p.x, p.y, p.z, (0.0006 + 0.0018 * random()) * (0.11 + arch)]);
      }
      sweep(color(hair).lerp(sheen, 0.12 + random() ** 2 * 0.66), points, 3);
    }
    for (let i = 0; i < 17; i++) {
      const low = bun ? -0.044 - 0.041 * random() : -0.032 - 0.031 * random();
      const z = 0.132 + random() * 0.009;
      const x = 0.017 + random() * 0.022;
      const offset = (bun ? 0.021 : 0.009) * random();
      sweep(
        color(hair).lerp(sheen, random() * 0.37),
        [
          cut ? [0.009, 0.087, (z + 0.02) * s, 0.002] : [0.009, 0.071, z * s, 0.001],
          [x, 0.046, (z + 0.012) * s, 0.005],
          [x, 0.018, (z + 0.007) * s, 0.005],
          [x - 0.008, -0.006, (z + 0.006) * s, 0.004],
          [x - 0.012, -0.037, (z + 0.004) * s, 0.003],
          [x + offset, low, (z - 0.002) * s, 0.0004],
        ],
        4,
      );
    }
  }
}

function shoes(b, w) {
  const { loft, sweep, egg } = b;
  const pants = w ? 0x29313d : 0x222b3b;
  for (const s of [-1, 1]) {
    const z = s * 0.15;
    const k = w ? 0.436 : 0.58,
      h = w ? 0.155 : 0.14;
    const a = w ? (s < 0 ? 0.088 : 0.023) : s < 0 ? 0.635 : 0.805;
    if (w) {
      egg(pants, k, 0.897, z, 0.123, 0.129, 0.124);
      egg(pants, -0.201, 0.542, z, 0.167, 0.166, 0.165, 20);
      sweep(pants, [
        [-0.253, 0.516, z, 0.104],
        [-0.201, 0.543, z, 0.167],
        [0.01, 0.663, z, 0.156],
        [0.3, 0.871, z, 0.132],
        [k, 0.908, z, 0.121],
        [k + 0.067, 0.916, z, 0.042],
      ]);
      sweep(pants, [
        [k, 0.972, z, 0.082],
        [k, 0.882, z, 0.128],
        [0.339, 0.692, z, 0.112],
        [a + 0.095, 0.515, z, 0.097],
        [a + 0.021, 0.396, z, 0.079],
        [a, 0.35, z, 0.07],
        [a, 0.314, z, 0.062, 0.066, 0.6],
      ]);
    } else {
      egg(pants, k, 0.659, z, 0.12, 0.123, 0.12);
      sweep(pants, [
        [-0.205, 0.52, z, 0.136],
        [-0.133, 0.514, z, 0.174],
        [0.088, 0.525, z, 0.159],
        [0.346, 0.603, z, 0.14],
        [k, 0.661, z, 0.116],
        [k + 0.053, 0.673, z, 0.062],
      ]);
      sweep(pants, [
        [k - 0.005, 0.742, z, 0.058],
        [k, 0.657, z, 0.13],
        [k + 0.068, 0.543, z, 0.115],
        [a, 0.355, z, 0.075],
        [a, 0.32, z, 0.063],
        [a, 0.283, z, 0.059],
      ]);
    }
    const leather = w ? 0x4c382e : 0x563b2b;
    loft(
      0x241e24,
      [
        [h, a + 0.074, z, 0.186, 0.081],
        [h + 0.028, a + 0.074, z, 0.201, 0.088],
        [h + 0.045, a + 0.072, z, 0.197, 0.089],
      ],
      16,
    );
    loft(
      leather,
      [
        [h + 0.04, a + 0.073, z, 0.194, 0.087],
        [h + 0.075, a + 0.065, z, 0.18, 0.087],
        [h + 0.101, a + 0.045, z, 0.141, 0.084],
        [h + 0.14, a, z, 0.101, 0.082],
        [h + 0.196, a - 0.004, z, 0.093, 0.09],
        [h + 0.205, a - 0.004, z, 0.093, 0.092, 0.67],
      ],
      16,
    );
    // The tongue and eyelets follow the slope of the instep.
    sweep(
      0x422d27,
      [
        [a + 0.079, h + 0.18, z, 0.04, 0.014],
        [a + 0.115, h + 0.121, z, 0.053, 0.014],
        [a + 0.182, h + 0.097, z, 0.042, 0.015],
      ],
      12,
    );
    const sets = [];
    for (let i = 0; i < 4; i++) {
      const x = a + [0.079, 0.099, 0.129, 0.161][i],
        y = h + [0.169, 0.143, 0.122, 0.11][i];
      const span = 0.06 - i * 0.0019;
      for (const side of [-1, 1]) {
        egg(leather, x, y - 0.009, z + span * side, 0.017, 0.014, 0.016, 9);
        egg(0xba8c64, x + 0.007, y, z + span * side, 0.007, 0.007, 0.007, 9);
      }
      sets.push({ x, y, span });
    }
    for (let i = 1; i < 4; i++) {
      const A = sets[i - 1],
        B = sets[i];
      for (const side of [-1, 1]) {
        const midY = (A.y + B.y) / 2;
        sweep(
          0xb49370,
          [
            [A.x + 0.007, A.y + 0.002, z + A.span * side, 0.004],
            [A.x + 0.012, A.y + 0.014, z + 0.028 * side, 0.004],
            [(A.x + B.x) / 2 + 0.014, midY + 0.021 + side * 0.003, z, 0.004],
            [B.x + 0.009, B.y + 0.009, z - 0.032 * side, 0.004],
            [B.x + 0.005, B.y + 0.004, z - B.span * side, 0.004],
          ],
          5,
          UP,
        );
      }
    }
    egg(0xa88552, a + 0.028, h + 0.151, z + 0.079, 0.011, 0.012, 0.005);
  }
}
function rustJumper(b, skin) {
  const { loft, sweep, egg } = b;
  const red = 0xb95235,
    hem = 0x883626,
    clay = 0x9a412a;
  loft(
    red,
    [
      [0.583, -0.15, 0, 0.198, 0.216, 0.58],
      [0.622, -0.127, 0, 0.198, 0.225, 0.66],
      [0.65, -0.126, 0, 0.217, 0.232, 0.94],
      [0.675, -0.118, 0, 0.224, 0.237, 1.03],
      [0.697, -0.101, 0, 0.19, 0.271, 0.8],
      [0.735, -0.087, 0, 0.207, 0.268, 1.1],
      [0.79, -0.044, 0, 0.202, 0.262],
      [0.923, 0.067, 0, 0.193, 0.227],
      [1.047, 0.151, 0, 0.204, 0.233],
      [1.152, 0.201, 0, 0.197, 0.257],
      [1.216, 0.233, 0, 0.144, 0.216],
      [1.253, 0.249, 0, 0.102, 0.109],
    ],
    22,
  );
  sweep(
    hem,
    [
      [0.203, 1.158, 0, 0.156],
      [0.255, 1.202, 0, 0.136],
      [0.288, 1.239, 0, 0.127],
      [0.302, 1.254, 0, 0.119],
      [0.302, 1.258, 0, 0.083],
    ],
    28,
  );
  egg(red, 0.027, 0.899, 0.28, 0.112, 0.119, 0.107);
  egg(red, 0.185, 1.129, 0.19, 0.125, 0.11, 0.116);
  // Front arm resting on knee
  sweep(
    red,
    [
      [0.245, 1.177, 0.169, 0.086],
      [0.169, 1.107, 0.215, 0.121],
      [0.063, 0.989, 0.259, 0.115],
      [0.021, 0.921, 0.275, 0.119],
      [0.055, 0.884, 0.286, 0.104],
      [0.118, 0.894, 0.287, 0.102],
      [0.227, 0.973, 0.25, 0.104],
      [0.279, 1.002, 0.223, 0.101, 0.097, 0.68],
      [0.308, 1.013, 0.192, 0.09],
    ],
    16,
  );
  sweep(
    hem,
    [
      [0.242, 0.98, 0.25, 0.094],
      [0.305, 1.011, 0.199, 0.085],
      [0.344, 1.021, 0.173, 0.075],
    ],
    16,
  );
  sweep(skin, [
    [0.302, 1.014, 0.203, 0.054],
    [0.357, 1.038, 0.159, 0.068, 0.051],
    [0.432, 1.042, 0.14, 0.072, 0.04],
    [0.465, 1.034, 0.131, 0.061, 0.032],
  ]);
  for (let i = 0; i < 4; i++) {
    const z = 0.187 - i * 0.032,
      l = 0.549 - (i - 1) ** 2 * 0.008;
    sweep(
      skin,
      [
        [0.427, 1.04, z, 0.018],
        [0.485, 1.027, z, 0.018],
        [l - 0.006, 0.994, z, 0.016],
        [l + 0.01, 0.946, z, 0.013],
        [l + 0.011, 0.937, z, 0.006],
      ],
      8,
    );
  }
  b.orient((p) => {
    p.z -= 0.13 * Math.min(1, Math.max(0, (1.14 - p.y) / 0.41));
    return p;
  });
  // Reaching arm and recessed folds at the elbow
  sweep(
    red,
    [
      [0.204, 1.189, -0.164, 0.078],
      [0.29, 1.111, -0.2, 0.126],
      [0.392, 0.907, -0.217, 0.118],
      [0.449, 0.759, -0.211, 0.113],
      [0.502, 0.711, -0.201, 0.117],
      [0.513, 0.678, -0.196, 0.098, 0.099, 0.78],
      [0.536, 0.621, -0.19, 0.119],
      [0.598, 0.548, -0.184, 0.112],
      [0.618, 0.509, -0.184, 0.095, 0.091, 0.76],
      [0.653, 0.478, -0.18, 0.094],
    ],
    16,
  );
  sweep(
    clay,
    [
      [0.573, 0.546, -0.18, 0.104],
      [0.613, 0.501, -0.18, 0.107],
      [0.652, 0.45, -0.18, 0.102],
      [0.679, 0.424, -0.18, 0.085],
    ],
    14,
  );
  sweep(
    skin,
    [
      [0.633, 0.477, -0.182, 0.075, 0.075, 0.54],
      [0.684, 0.411, -0.18, 0.071, 0.069, 0.79],
      [0.7, 0.393, -0.18, 0.073],
      [0.767, 0.31, -0.18, 0.059],
      [0.815, 0.245, -0.18, 0.046],
      [0.837, 0.227, -0.18, 0.044, 0.041],
      [0.866, 0.198, -0.18, 0.051, 0.041],
      [0.917, 0.151, -0.18, 0.063, 0.042],
      [0.948, 0.129, -0.18, 0.064, 0.041],
      [0.967, 0.116, -0.18, 0.058, 0.027],
    ],
    19,
  );
  sweep(
    0xdeb19e,
    [
      [1.06, 0.036, -0.144, 0.009, 0.002],
      [1.068, 0.022, -0.144, 0.011, 0.003],
      [1.073, 0.013, -0.144, 0.008, 0.001],
    ],
    10,
  );
  for (let i = 0; i < 3; i++) {
    const z = -0.168 - i * 0.031,
      dy = i * 0.009;
    sweep(
      skin,
      [
        [0.939, 0.122, z, 0.019],
        [0.965, 0.103 + dy, z, 0.019],
        [0.974, 0.081 + dy, z, 0.017],
        [0.957, 0.069 + dy, z, 0.017],
        [0.937, 0.08 + dy, z, 0.011],
      ],
      9,
    );
  }
  sweep(
    skin,
    [
      [0.895, 0.166, -0.136, 0.023],
      [0.907, 0.12, -0.131, 0.022],
      [0.938, 0.095, -0.131, 0.01],
    ],
    10,
  );
  sweep(
    skin,
    [
      [0.94, 0.14, -0.147, 0.022],
      [0.998, 0.097, -0.144, 0.018],
      [1.044, 0.045, -0.144, 0.015],
      [1.063, 0.008, -0.144, 0.013],
      [1.066, -0.004, -0.144, 0.007],
    ],
    12,
  );
  b.orient((p) => p);
}

function blueShirt(b, skin) {
  const { loft, sweep, patch, egg } = b;
  const blue = 0x365675,
    deep = 0x22384c,
    edge = 0x44678a;
  loft(
    blue,
    [
      [0.45, -0.106, 0, 0.218, 0.291, 0.59],
      [0.532, -0.091, 0, 0.251, 0.352, 0.77],
      [0.59, -0.086, 0, 0.245, 0.321, 0.93],
      [0.641, -0.071, 0, 0.211, 0.291],
      [0.686, -0.07, 0, 0.199, 0.261, 0.79],
      [0.737, -0.08, 0, 0.186, 0.218],
      [0.864, -0.068, 0, 0.171, 0.211],
      [0.999, -0.049, 0, 0.186, 0.253],
      [1.121, -0.017, 0, 0.201, 0.283],
      [1.223, 0.008, 0, 0.17, 0.277],
      [1.277, 0.013, 0, 0.136, 0.206],
      [1.297, 0.024, 0, 0.11, 0.14],
    ],
    22,
  );
  loft(
    blue,
    [
      [1.26, 0.022, 0, 0.155, 0.144],
      [1.311, 0.041, 0, 0.133, 0.133],
      [1.323, 0.049, 0, 0.128, 0.129],
      [1.332, 0.053, 0, 0.124, 0.126],
      [1.337, 0.055, 0, 0.095, 0.093],
    ],
    24,
  );
  sweep(deep, [
    [0.134, 0.562, 0, 0.014],
    [0.094, 0.796, 0, 0.016],
    [0.143, 1.009, 0, 0.016],
    [0.18, 1.158, 0, 0.014],
  ]);
  for (const [x, y] of [
    [0.136, 0.593],
    [0.118, 0.762],
    [0.13, 0.93],
    [0.18, 1.096],
  ])
    egg(0xb49a68, x, y, 0, 0.013, 0.014, 0.013, 8);
  for (const s of [-1, 1]) {
    patch(edge, [
      [-0.075, 1.303, 0.053 * s],
      [0.118, 1.288, 0.092 * s],
      [0.186, 1.144, 0.109 * s],
      [0.034, 1.211, 0.237 * s],
    ]);
    patch(deep, [
      [0.182, 1.142, 0.085 * s],
      [0.191, 1.107, 0],
      [0.153, 1.26, 0],
      [0.118, 1.288, 0.092 * s],
    ]);
  }
  sweep(
    blue,
    [
      [0.011, 1.241, 0.231, 0.076],
      [0.021, 1.142, 0.263, 0.141],
      [-0.02, 0.921, 0.309, 0.118],
      [-0.063, 0.788, 0.315, 0.111],
      [-0.054, 0.722, 0.307, 0.112],
      [0.024, 0.733, 0.284, 0.117],
      [0.091, 0.782, 0.261, 0.12],
      [0.132, 0.87, 0.218, 0.112],
      [0.151, 0.905, 0.196, 0.109, 0.119, 0.69],
      [0.158, 0.939, 0.16, 0.091],
    ],
    16,
  );
  sweep(
    edge,
    [
      [0.132, 0.88, 0.221, 0.118],
      [0.16, 0.957, 0.179, 0.112],
      [0.18, 0.986, 0.15, 0.086],
    ],
    15,
  );
  sweep(skin, [
    [0.155, 0.925, 0.173, 0.075],
    [0.171, 1.006, 0.108, 0.059],
    [0.184, 1.068, 0.077, 0.071, 0.043],
    [0.187, 1.113, 0.062, 0.061, 0.036],
  ]);
  for (let i = 0; i < 4; i++) {
    const z = 0.121 - i * 0.034;
    sweep(
      skin,
      [
        [0.185, 1.093, z, 0.02],
        [0.186, 1.149, z, 0.018],
        [0.163, 1.19 - 0.015 * Math.abs(i - 2), z, 0.015],
        [0.149, 1.207 - 0.017 * Math.abs(i - 2), z, 0.01],
      ],
      8,
    );
  }
  sweep(
    skin,
    [
      [0.19, 1.044, 0.123, 0.027],
      [0.18, 1.094, 0.163, 0.017],
      [0.163, 1.132, 0.166, 0.013],
    ],
    9,
  );
  egg(blue, -0.038, 0.767, 0.298, 0.117, 0.119, 0.112);
  egg(blue, 0.532, 0.868, -0.217, 0.116, 0.099, 0.108);
  egg(blue, 0.01, 1.154, 0.232, 0.114, 0.109, 0.127);
  // Far arm on knee, forearm raised, palm turned towards the eyes
  sweep(
    blue,
    [
      [0.01, 1.23, -0.185, 0.095],
      [0.084, 1.162, -0.228, 0.143],
      [0.249, 1.03, -0.25, 0.131],
      [0.394, 0.91, -0.233, 0.108],
      [0.441, 0.898, -0.225, 0.109],
      [0.46, 0.873, -0.217, 0.097, 0.09, 0.74],
      [0.501, 0.849, -0.219, 0.104],
      [0.555, 0.853, -0.226, 0.108],
      [0.63, 0.947, -0.246, 0.117],
      [0.676, 1.029, -0.245, 0.091],
    ],
    16,
  );
  sweep(
    edge,
    [
      [0.631, 0.953, -0.24, 0.116],
      [0.657, 1.014, -0.24, 0.121],
      [0.683, 1.046, -0.244, 0.092],
    ],
    14,
  );
  openHand(b, skin);
}

// The raised hand fills the man's first-person view. Build one continuous
// surface around tapered phalanges and palm bones, rather than overlapping
// separate finger tubes. A small local density grid is discarded at startup.
function openHand(b, skin) {
  const step = 0.0075,
    nx = 57,
    ny = 110,
    nz = 58;
  const start = [0.544, 0.891, -0.419],
    dim = [nx, ny, nz],
    stride = [1, nx, nx * ny];
  const field = new Float32Array(nx * ny * nz).fill(1),
    verts = new Uint32Array(field.length);
  function bone(p, q, soft) {
    const lo = [],
      hi = [],
      d = [];
    for (let i = 0; i < 3; i++) {
      const r = Math.max(p[3], q[3]) + soft;
      lo[i] = Math.max(0, Math.floor((Math.min(p[i], q[i]) - start[i] - r) / step));
      hi[i] = Math.min(dim[i], Math.ceil((Math.max(p[i], q[i]) - start[i] + r) / step) + 1);
      d[i] = q[i] - p[i];
    }
    const ll = d[0] ** 2 + d[1] ** 2 + d[2] ** 2;
    for (let k = lo[2]; k < hi[2]; k++)
      for (let j = lo[1]; j < hi[1]; j++)
        for (let i = lo[0]; i < hi[0]; i++) {
          const x = i * step + start[0] - p[0],
            y = j * step + start[1] - p[1],
            z = k * step + start[2] - p[2];
          const t = Math.max(0, Math.min(1, (d[0] * x + d[1] * y + d[2] * z) / ll));
          const a =
            Math.sqrt((x - t * d[0]) ** 2 + (y - t * d[1]) ** 2 + (z - t * d[2]) ** 2) - (p[3] + t * (q[3] - p[3]));
          const index = i + j * nx + k * nx * ny,
            old = field[index];
          const h = Math.max(soft - Math.abs(a - old), 0);
          field[index] = Math.min(a, old) - (h * h) / (4 * soft);
        }
  }
  function chain(points, k) {
    for (let i = 1; i < points.length; i++) bone(points[i - 1], points[i], k);
  }
  chain(
    [
      [0.66, 1.003, -0.241, 0.078],
      [0.706, 1.091, -0.239, 0.082],
      [0.798, 1.203, -0.225, 0.061],
      [0.842, 1.273, -0.21, 0.053],
    ],
    0.015,
  );
  // Metacarpals, heel of palm and thumb.
  for (let i = 0; i < 4; i++) {
    const a = i - 1.5;
    chain(
      [
        [0.841, 1.273, -0.207 + a * 0.019, 0.035],
        [0.874, 1.363, -0.199 + a * 0.044, 0.036],
        [0.87, 1.427 - Math.max(0, a) * 0.014, -0.197 + a * 0.049, 0.032 - 0.002 * i],
      ],
      0.037,
    );
  }
  chain(
    [
      [0.852, 1.291, -0.224, 0.041],
      [0.827, 1.333, -0.263, 0.038],
      [0.819, 1.375, -0.302, 0.027],
      [0.795, 1.411, -0.335, 0.022],
      [0.767, 1.426, -0.354, 0.019],
    ],
    0.014,
  );
  chain(
    [
      [0.798, 1.377, -0.304, 0.01],
      [0.84, 1.38, -0.283, 0.021],
      [0.859, 1.406, -0.271, 0.022],
    ],
    0.02,
  );
  const fingers = [
    [0.155, -0.062, -0.044],
    [0.175, -0.025, -0.012],
    [0.154, 0.006, 0.019],
    [0.123, 0.027, 0.049],
  ];
  b.fingers = fingers;
  fingers.forEach(([len, dx, dz], i) => {
    const x = 0.867 + i * 0.003,
      y = 1.421 - Math.max(0, i - 1.5) * 0.014,
      z = -0.27 + i * 0.049,
      w = 0.023 - i * 0.0013;
    const p = (t, h, r) => [x + dx * t + h, y + len * t, z + dz * t, w * r];
    chain(
      [
        p(0, 0, 1.1),
        p(0.25, 0.006, 0.96),
        p(0.486, 0.008, 0.98),
        p(0.73, -0.001, 0.83),
        p(0.81, -0.005, 0.86),
        p(1, -0.018, 0.78),
      ],
      0.007,
    );
  });
  // Surface nets: one vertex per boundary voxel, at the mean edge crossing.
  const ids = [0, 1, nx, nx + 1, nx * ny, nx * ny + 1, nx * ny + nx, nx * ny + nx + 1],
    v = [0, 0, 0];
  const warm = color(0xe99a84),
    base = color(skin);
  const offset = b.pos.length / 3,
    first = b.indices.length;
  for (let k = 0; k < nz - 1; k++)
    for (let j = 0; j < ny - 1; j++)
      for (let i = 0; i < nx - 1; i++) {
        const index = i + j * nx + k * nx * ny,
          inside = field[index] < 0;
        let mask = 0;
        for (let a = 0; a < 8; a++) if (field[index + ids[a]] < 0) mask |= 1 << a;
        if (mask === 0 || mask === 255) continue;
        let n = 0;
        v.fill(0);
        for (let a = 0; a < 7; a++)
          for (let u = 0; u < 3; u++) {
            const m = 1 << u;
            if (a & m || ((mask >> a) & 1) === ((mask >> (a + m)) & 1)) continue;
            const f = field[index + ids[a]];
            v[0] += a & 1;
            v[1] += (a >> 1) & 1;
            v[2] += (a >> 2) & 1;
            v[u] += f / (f - field[index + ids[a + m]]);
            n++;
          }
        const point = V(i + v[0] / n, j + v[1] / n, k + v[2] / n)
          .multiplyScalar(step)
          .add(V(...start));
        const hue = base.clone().lerp(warm, Math.max(0, Math.min(0.63, (point.y - 1.284) * 1.8)));
        verts[index] = b.vertex(point, hue);
        for (let u = 0; u < 3; u++)
          if (inside !== field[index + stride[u]] < 0) {
            const a = stride[(u + 1) % 3],
              d = stride[(u + 2) % 3];
            const A = verts[index],
              B = verts[index - a],
              C = verts[index - a - d],
              D = verts[index - d];
            if (inside) b.indices.push(A, B, C, A, C, D);
            else b.indices.push(A, C, B, A, D, C);
          }
      }
  // A gentle two-pass relaxation smooths the sub-voxel silhouette.
  const n = b.pos.length / 3 - offset;
  const sums = new Float32Array(3 * n),
    counts = new Uint8Array(n);
  for (let pass = 0; pass < 2; pass++) {
    sums.fill(0);
    counts.fill(0);
    for (let t = first; t < b.indices.length; t += 3)
      for (let corner = 0; corner < 3; corner++) {
        const a = b.indices[t + corner] - offset,
          g = b.indices[t + ((corner + 1) % 3)];
        counts[a]++;
        for (let v = 0; v < 3; v++) sums[a * 3 + v] += b.pos[g * 3 + v];
      }
    for (let i = 0; i < 3 * n; i++) {
      const j = i + offset * 3;
      b.pos[j] += 0.64 * (sums[i] / counts[Math.floor(i / 3)] - b.pos[j]);
    }
  }
}

function shore(r, w) {
  let s = w ? 333 : 827;
  const rand = () => (s = (Math.imul(1664525, s) + 1013904223) >>> 0) / 4294967296;
  function rock(x, z, y, a, c) {
    const color = [0x7c879e, 0x888c94, 0x707d94, 0x9c9a96][Math.floor(4 * rand())];
    const j = rand() * 0.19;
    r.orient((p) => {
      const e = Math.min(1, Math.hypot((p.x - x) / a, (p.z - z) / c));
      const k = Math.sin(33 * p.x + 17 * p.y + 21 * p.z) * 0.081 + Math.cos(26 * p.z + 24 * p.y) * 0.044;
      p.x += (p.x - x) * k * e;
      p.z += (p.z - z) * k * e;
      p.y += k * y * e * (p.y > y * 0.9 ? 0.23 : 0.98);
      return p;
    });
    r.loft(
      color,
      [
        [-0.16, x, z, a * 0.8, c * 0.84, 0.38],
        [y * 0.17, x, z, a, c, 0.65],
        [y * 0.57, x - 0.005, z + j * 0.18, a * 0.947, c * 0.933, 0.92],
        [y * 0.83, x - 0.02, z + j * 0.28, a * 0.852, c * 0.85, 0.96],
        [y, x + j - 0.1, z - j * 0.23, a * 0.63, c * 0.64, 1.18],
        [y + 0.011, x, z, a * 0.13, c * 0.12, 1.04],
      ],
      a > 0.24 ? 15 : 8,
    );
  }
  rock(w ? -0.401 : -0.272, 0, 0.404, w ? 0.341 : 0.533, 0.52);
  rock(w ? 0.107 : 0.838, 0, w ? 0.155 : 0.133, w ? 0.304 : 0.421, 0.43);
  rock(-0.691, -0.17, 0.351, 0.35, 0.47);
  rock(-0.599, 0.383, 0.269, 0.328, 0.319);
  for (let i = 0; i < 11; i++) {
    rock(
      rand() * 0.995 - 0.78,
      (0.49 + rand() * 0.069) * (i % 2 ? 1 : -1),
      0.03 + rand() * 0.11,
      0.063 + rand() * 0.12,
      0.069 + rand() * 0.121,
    );
  }
}

// The two historical slot names select the pose, gaze, and camera anchors.
// Only guests inherit the original slot's hairstyle and facial features.
export function createPerson(kind, identity = null) {
  const w = kind === "woman",
    style = identity ? styling(identity.id) : null,
    gender = identity ? (identity.gender ?? null) : w ? "female" : "male",
    skin = w ? 0xe4a386 : 0xc98a72,
    hair = style?.hair ?? (w ? 0x311d22 : 0x452924);
  const group = new THREE.Group(),
    figure = new THREE.Group();
  group.add(figure);
  group.name = kind;
  const body = model(style?.palette),
    face = model(),
    rocks = model();
  const center = w ? V(0.506, 1.345, -0.029) : V(0.114, 1.492, -0.023);
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, w ? -0.05 : 0.006, w ? -0.961 : -0.136, "YXZ"));
  const cranial = (p) => p.applyQuaternion(q).add(center);
  face.orient((p) => cranial(p.multiplyScalar(0.938)));
  headSculpt(face, w, skin, hair, gender, style?.cut);
  body.sweep(
    skin,
    w
      ? [
          [0.182, 1.109, 0, 0.104],
          [0.277, 1.217, 0, 0.091, 0.09, 0.78],
          [0.362, 1.297, -0.023, 0.083, 0.082, 0.68],
          [0.442, 1.37, -0.026, 0.088, 0.09, 0.56],
        ]
      : [
          [0.007, 1.183, 0, 0.115],
          [0.039, 1.318, 0, 0.099, 0.1, 0.83],
          [0.072, 1.407, -0.02, 0.091, 0.096, 0.61],
          [0.097, 1.462, -0.025, 0.101, 0.098, 0.54],
        ],
    18,
  );
  if (w)
    body.orient((p) => {
      p.x -= 0.124 * Math.min(1, Math.max(0, (p.x - 0.23) / 0.24)) * Math.min(1, Math.max(0, (p.y - 0.36) / 0.38));
      return p;
    });
  shoes(body, w);
  if (w) rustJumper(body, skin);
  else blueShirt(body, skin);
  stepSeat(figure,w);
  const head = face.finish("head");
  // Approximate the soft indirect fill from the water beneath the face.
  head.material.roughness = 0.98;
  head.material.emissiveNode = attribute("color", "vec3").mul(w ? 0.113 : 0.034);
  figure.add(figureFinish(body.finish("body"), body.fingers), head);
  figure.rotation.y = w ? 0.233 : -0.233;
  figure.scale.x = w ? 1 : -1;
  figure.updateMatrix();
  const focus = (w ? V(1.065, 0, -0.274) : V(0.845, 1.398, -0.196)).applyMatrix4(figure.matrix);
  const eye = cranial(V(0.166, 0.012, 0)).applyMatrix4(figure.matrix);
  return { group, eye, focus, head };
}
