import * as T from "three/webgpu";
import { joint } from "./rig.js";

// All sculpting dimensions are in mm. The outer group uses the same metres as the people.
const { sin, cos, abs, PI, sqrt, exp } = Math;
const tau = 2 * PI;
const v = (x, y, z) => new T.Vector3(x, y, z);
const color = (hex) => new T.Color(hex);
const spot = (x, y = 0) => exp(-x * x - y * y);
const smooth = (x, a, b) => T.MathUtils.smoothstep(x, a, b);
const cream = color(0xfff3de);
const honey = color(0xe9b46c);
const shade = color(0x836043);
const ink = color(0x44261d);

// Smooth cross sections of the body, hocks and paws.
function profile(rows) {
  const curves = rows[0].map((_, j) => rows.map((r) => r[j]));
  return (u) => {
    const segment = u * (rows.length - 1);
    const i = Math.min(rows.length - 2, Math.floor(segment));
    const t = segment - i;
    return curves.map((p) => {
      const a = p[i],
        b = p[i + 1];
      const left = 0.5 * (b - (p[i - 1] ?? a)),
        right = 0.5 * ((p[i + 2] ?? b) - a);
      return a + t * (left + t * (3 * (b - a) - 2 * left - right + t * (2 * (a - b) + left + right)));
    });
  };
}

function morph(mesh, offsets) {
  const g = mesh.geometry;
  const attr = g.attributes.position;
  g.morphTargetsRelative = true;
  g.morphAttributes.position = offsets.map((delta) => {
    const values = new Float32Array(attr.array.length);
    for (let i = 0; i < attr.count; ++i) {
      values.set(delta(attr.getX(i), attr.getY(i), attr.getZ(i)), 3 * i);
    }
    return new T.BufferAttribute(values, 3);
  });
  mesh.updateMorphTargets();
  return mesh.morphTargetInfluences;
}

// Each patch shares a dense undercoat and tapered guard hairs. Interpolating a
// triangle's colours and normals keeps the ticked tips aligned with the markings.
function furBuilder(random) {
  const wool = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.94 });
  return function coat(parent, w, h, point, paint, groom, density = 0, closed = true) {
    const pts = [],
      ns = [],
      cs = [],
      faces = [];
    const n = closed ? w : w + 1;
    const id = (x, y) => n * y + (x % n);
    for (let j = 0; j <= h; j++) {
      for (let i = 0; i < n; i++) {
        const s = i / w,
          t = j / h;
        const p = point(s, t);
        pts.push(p);
        cs.push(paint(p, s, t));
        if (j < h && i < w) {
          const a = id(i, j),
            b = id(i + 1, j);
          faces.push(a, b, a + n, a + n, b, b + n);
        }
      }
    }
    const count = pts.length;
    for (let i = 0; i < count; i++) ns.push(v(0, 0, 0));
    const a = v(),
      b = v();
    const areas = [];
    for (let i = 0; i < faces.length; i += 3) {
      const l = faces[i],
        m = faces[i + 1],
        r = faces[i + 2];
      a.subVectors(pts[m], pts[l]).cross(b.subVectors(pts[r], pts[l]));
      areas.push(a.length() / 2);
      ns[l].add(a);
      ns[m].add(a);
      ns[r].add(a);
    }
    for (const normal of ns) normal.normalize();
    const pos = [],
      norm = [],
      tint = [];
    function emit(p, normal, col, f) {
      pos.push(p.x, p.y, p.z);
      norm.push(normal.x, normal.y, normal.z);
      tint.push(col.r * f, col.g * f, col.b * f);
    }
    for (let i = 0; i < count; ++i) emit(pts[i], ns[i], cs[i], density ? 0.78 + 0.34 * random() : 1);
    const p = v(),
      normal = v(),
      side = v(),
      tip = v(),
      c = color(0);
    for (let j = 0; j < areas.length && density; ++j) {
      const m = faces[3 * j],
        n = faces[3 * j + 1],
        k = faces[3 * j + 2];
      const amount = Math.floor(areas[j] * density + random());
      for (let h = 0; h < amount; h++) {
        const u = sqrt(random()),
          t = random() * u;
        p.copy(pts[m])
          .multiplyScalar(1 - u)
          .addScaledVector(pts[n], u - t)
          .addScaledVector(pts[k], t);
        normal
          .copy(ns[m])
          .multiplyScalar(1 - u)
          .addScaledVector(ns[n], u - t)
          .addScaledVector(ns[k], t)
          .normalize();
        c.copy(cs[m])
          .lerp(cs[n], (u - t) / (1 - t))
          .lerp(cs[k], t);
        const direction = groom(p, normal);
        const length = direction.length() * (0.55 + 0.66 * random());
        if (length < 0.5) continue;
        direction.addScaledVector(normal, -direction.dot(normal)).normalize();
        side.crossVectors(direction, normal).normalize();
        direction.addScaledVector(side, (random() - 0.5) * 0.56);
        tip
          .copy(p)
          .addScaledVector(direction, length)
          .addScaledVector(normal, length * (0.13 + random() * 0.37));
        side.multiplyScalar(Math.min(0.49, length * 0.092) * (0.35 + 0.8 * random()));
        const root = 0.6 + random() * 0.53;
        const dark = c.b < 0.35 && random() < 0.142;
        const index = pos.length / 3;
        emit(a.copy(p).sub(side), normal, c, root);
        emit(b.copy(p).add(side), normal, c, root);
        emit(tip, normal, c, dark ? 0.22 : 0.91 + 0.64 * random());
        faces.push(index, index + 1, index + 2);
      }
    }
    const geometry = new T.BufferGeometry();
    geometry.setAttribute("position", new T.Float32BufferAttribute(pos, 3));
    geometry.setAttribute("normal", new T.Float32BufferAttribute(norm, 3));
    geometry.setAttribute("color", new T.Float32BufferAttribute(tint, 3));
    geometry.setIndex(faces);
    return joint(parent, 0, 0, 0, geometry, wool);
  };
}

function faceWidth(y) {
  return 81 * (1 - (0.105 * y) / 62 + 0.056 * spot((y + 14) / 16));
}

function profileFace(x, y, z) {
  const a = abs(x);
  const muzzle = 14.5 * spot((a - 14) / 16, (y + 21) / 13);
  const chin = 10.2 * spot(a / 22, (y + 37) / 12);
  const bridge = 14 * spot(a / 10, (y + 7) / 17);
  const socket = 5.5 * spot((a - 29) / 16, (y - 6) / 12);
  return z + smooth(z, 0, 24) * (muzzle + chin + bridge - socket);
}

const surfaceZ = (x, y) => profileFace(x, y, 58 * sqrt(Math.max(0, 1 - (x / faceWidth(y)) ** 2 - (y / 62) ** 2)));

function headPaint({ x, y, z }) {
  const a = abs(x),
    bright = smooth(z, -5, 41);
  const c = honey.clone().lerp(shade, 0.67 * smooth(y - z * 0.5, 0, 63));
  // Warm cheeks, ivory whisker pads, mouth and the bib under the jaw.
  c.lerp(cream, Math.max(smooth(-y + z * 0.18, 24, 48), spot((y + 22) / 13, a / 36) * 1.25 * bright));
  c.lerp(cream, 0.94 * spot((a - 31) / 18, (y - 17) / 11) * bright);
  c.lerp(cream, 0.65 * spot((a - 27) / 18, (y + 5) / 8) * bright);
  // Broken narrow tabby markings along the brow, temples and cheeks.
  const yy = y + 1.6 * sin(0.31 * x) + 0.9 * sin(0.18 * y + 0.32 * x);
  const line = abs(x + 1.15 * sin(y * 0.38) + 0.65 * sin(y * 0.12));
  const key = spot((line - 0.14 * (y - 6)) / 5, (y - 34) / 27);
  const arc = spot((line - 13 - 0.32 * (y - 22)) / 3.4, (y - 34) / 16);
  const outward = spot((line - 34 - 0.5 * (y - 25)) / 3.2, (y - 40) / 16);
  c.lerp(ink, Math.min(0.91, 0.9 * key + 1.2 * arc + 0.72 * outward) * smooth(z, -30, 19));
  const cheek = spot((yy + 12 + 0.24 * (a - 55)) / 3.1, (a - 61) / 19);
  const temple = spot((yy - 11 - 0.21 * (a - 45)) / 3.9, (a - 59) / 15);
  c.lerp(shade, Math.min(0.85, 0.92 * cheek + 1.4 * temple));
  const socket = Math.hypot((a - 29) / 14.2, (y - 5 - (a - 29) * 0.16) / 12.75);
  c.lerp(ink, 0.58 * spot((socket - 0.97) / 0.2) * bright);
  c.lerp(shade, 0.54 * bright * spot((a - 14) / 3.5, (y + 5) / 7));
  c.lerp(ink, 0.62 * bright * spot(a / 12, (y + 28) / 4));
  c.lerp(shade, 0.38 * bright * spot((a - 34) / 17, (y + 21) / 2.4));
  c.multiplyScalar(1 + 0.3 * bright * spot(a / 28, (y + 21) / 11));
  return c;
}

function faceHair({ x, y, z }) {
  const a = abs(x);
  const eye = Math.hypot((a - 29) / 16.5, (y - 5 - (a - 29) * 0.16) / 14.5);
  if (z > 30 && eye < 1.06) return v();
  const cheek = smooth(a, 25, 72);
  const l = z < 15 ? 6.2 : 3.2 + 4.8 * cheek;
  if (z > 48 && Math.hypot(x / 10, (y + 12.5) / 7) < 1.08) return v();
  return v(0.95 * x, y < -6 ? -18 : 26 - 0.23 * a, -25).setLength(l);
}

function eye(parent, sign, coat) {
  const socket = joint(parent, sign * 29, 5, 51.7);
  socket.rotation.set(-0.07, sign * 0.285, sign * 0.175, "YXZ");
  // The cornea is a convex cap. Iris fibres and two soft reflected windows
  // are painted in corneal coordinates, with separate pinpoint catchlights.
  const iris = coat(
    socket,
    132,
    32,
    (u, r) => {
      const a = u * tau;
      const x = sin(a) * r,
        y = cos(a) * r;
      return v(15.4 * x, 12.8 * y * (1 - 0.13 * x * x), 7.1 - 6.9 * r * r - 2 * x * x);
    },
    ({ x, y }, u, r) => {
      const X = x / 14.5,
        Y = y / 12.8;
      const pupil = Math.hypot((X + sign * 0.113) * 1.03, Y * 0.878);
      const angle = u * tau;
      const fibers = 0.16 * sin(83 * angle + sin(angle * 41) + r * 4) + 0.13 * sin(164 * angle - r * 6);
      const c = color(0x9caa68)
        .lerp(color(0x57a082), 0.57 + fibers)
        .multiplyScalar(0.73 - Y * 0.45 + fibers);
      c.lerp(color(0xdbc272), 0.49 * spot((pupil - 0.736) / 0.064));
      c.lerp(color(0x0c0b0f), 1 - smooth(pupil, 0.672, 0.733));
      c.lerp(color(0x0b0d0b), smooth(Math.hypot(X, Y), 0.79, 0.955));
      c.lerp(color(0x251812), smooth(r, 0.91, 1));
      c.lerp(color(0xbde3ff), 0.082 * spot((X + 0.14) / 0.71, (Y - 0.39) / 0.29));
      c.lerp(color(0xffe5b6), 0.27 * spot((X - 0.46) / 0.078, (Y - 0.3) / 0.19));
      c.lerp(color(0xd5eeff), 0.48 * spot((X + 0.31) / 0.17, (Y - 0.31) / 0.18));
      return c;
    },
  );
  iris.material = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.16 });
  const gleam = new T.MeshBasicMaterial({ color: 0xfffef2 });
  for (const [x, y, r] of [
    [-4.4, 4.1, 1.04],
    [-2.1, 3.3, 0.42],
    [6.8, 1.9, 0.38],
  ]) {
    const z = 7.1 - 6.9 * ((x / 15.4) ** 2 + (y / 12.8) ** 2) - 2 * (x / 15.4) ** 2;
    joint(socket, x, y, z, new T.SphereGeometry(r, 8, 6), gleam);
  }
  return socket;
}

function ears(head, sign, coat) {
  const ear = joint(head, sign * 46.5, 20, 1);
  // A folded rim encloses a hollow front with pale tufts and a darker base.
  coat(
    ear,
    52,
    31,
    (s, t) => {
      const a = tau * s,
        w = (1 - t) ** 0.68;
      const x = sin(a) * w;
      const recess = 13.5 * spot(x / (0.59 * w + 0.001), (t - 0.36) / 0.38);
      const z = cos(a) * 16.4 * w + sign * x * 6 - Math.max(0, cos(a)) * recess;
      return v(sign * (24.4 * t - 5.0) + 29.8 * x, 69.5 * t + 1.3 * x * sign, z - 4 * t);
    },
    (p, s, t) => {
      const a = tau * s;
      const rim = smooth(cos(a), 0.36, 0.76);
      const c = shade.clone().lerp(honey, 0.66 + 0.27 * sin(a));
      c.lerp(cream, 0.95 * spot((cos(a) - 0.55) / 0.24));
      c.lerp(color(0xca8e82).lerp(ink, 0.68 * spot((t - 0.12) / 0.33)), rim * smooth(1 - t, 0, 0.21));
      return c;
    },
    ({ x, y, z }) => {
      const edge = (x - sign * (y * 0.37 - 3)) / 19;
      return v(-edge * 5, 6, 0.8).setLength((z > 2 ? 10 : 3.8) * (1 - (0.4 * y) / 58));
    },
    0.36,
  );
  return ear;
}

// Tapered curved tubes form the lips, whiskers, nostrils and brow vibrissae.
// Batching them avoids a draw call per whisker and keeps the fine ends sharp.
function muzzle(head, coat, random) {
  const vertices = [],
    normals = [],
    colors = [],
    indices = [];
  function line(path, radius, col, tip = 0.08) {
    const curve = new T.CatmullRomCurve3(path.map(([x, y, z]) => v(x, y, z ?? surfaceZ(x, y) + 0.8)));
    const steps = 13,
      edges = 5,
      frames = curve.computeFrenetFrames(steps, false);
    const start = vertices.length / 3;
    for (let i = 0; i <= steps; i++) {
      const p = curve.getPointAt(i / steps);
      const width = radius * (1 - ((1 - tip) * i) / steps);
      for (let j = 0; j < edges; j++) {
        const angle = (j / edges) * tau;
        const normal = frames.normals[i]
          .clone()
          .multiplyScalar(cos(angle))
          .addScaledVector(frames.binormals[i], sin(angle));
        vertices.push(p.x + width * normal.x, p.y + width * normal.y, p.z + width * normal.z);
        normals.push(...normal.toArray());
        colors.push(...col.toArray());
        const a = start + i * edges + j,
          b = start + i * edges + ((j + 1) % edges);
        if (i < steps) indices.push(a, b, a + edges, a + edges, b, b + edges);
      }
    }
  }
  coat(
    head,
    40,
    18,
    (s, r) => {
      const a = s * tau;
      const x = r * sin(a),
        y = r * cos(a);
      return v(x * (9.5 + 5.3 * y), -13.4 + 5.85 * y, 77.2 + y * 0.29 - 3.15 * r * r - 8 * smooth(r, 0.915, 1));
    },
    ({ x, y }, s, r) => {
      const c = color(0xca7466).lerp(color(0xf5b497), 0.82 * spot((x + 1) / 4, (y + 12) / 2));
      c.lerp(ink, smooth(r, 0.72, 0.895));
      return c;
    },
  );
  line(
    [
      [0, -16, 75.8],
      [0, -20, 70],
      [0, -25, surfaceZ(0, -25) + 1.1],
    ],
    0.84,
    ink,
    0.86,
  );
  for (const s of [-1, 1]) {
    line(
      [
        [s * 6, -13.1, 76.1],
        [s * 4.6, -13.7, 76.84],
        [s * 3.4, -15.9, 76.42],
      ],
      0.93,
      ink,
      0.32,
    );
    line(
      [
        [0, -24],
        [s * 5, -26],
        [s * 10, -27.5],
        [s * 17, -28],
      ],
      0.78,
      ink,
      0.16,
    );
    for (let i = 0; i < 14; ++i) {
      const x = s * (9 + (i % 4) * 4 + 1.7 * random()),
        y = -17 - 2.65 * Math.floor(i / 4) + random();
      const z = surfaceZ(x, y) + 0.7;
      line(
        [
          [x, y, z],
          [x + s * 1.25, y + 0.1, z + 0.33],
        ],
        0.69,
        shade,
        0.3,
      );
      const reach = 69 + 39 * random();
      const rise = (5 - i) * 2.15 + 2 * random();
      line(
        [
          [x, y, z],
          [s * 39, y + 0.59 * rise, z + 6],
          [s * (reach * 0.73), y + rise - 4, z + 11],
          [s * reach, y + rise * 2.21 - 18, z - 20 + random() * 40],
        ],
        0.28 + 0.14 * random(),
        cream,
      );
    }
    for (let i = 0; i < 4; ++i) {
      const x = s * (26 + i * 3);
      line(
        [
          [x, 21],
          [x + 4 * s, 33, 53],
          [x + (9 + i * 7) * s, 60 - i * 4, 58 - i],
        ],
        0.29,
        cream,
      );
    }
  }
  const geometry = new T.BufferGeometry();
  geometry.setAttribute("position", new T.Float32BufferAttribute(vertices, 3));
  geometry.setAttribute("normal", new T.Float32BufferAttribute(normals, 3));
  geometry.setAttribute("color", new T.Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  joint(head, 0, 0, 0, geometry, new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.72 }));
}
function torso(parent, coat) {
  // Across the hips, rib cage and shoulders. Lift the last sections into the neck.
  const section = profile([
    [-189, 201, 0, 0],
    [-179, 197, 43, 49],
    [-144, 194, 78, 82],
    [-92, 192, 87, 94],
    [-33, 188, 86, 91],
    [29, 190, 83, 91],
    [80, 201, 82, 90],
    [116, 211, 76, 90],
    [147, 216, 66, 83],
    [170, 232, 56, 67],
    [188, 247, 44, 48],
    [207, 251, 0, 0],
  ]);
  return coat(
    parent,
    74,
    57,
    (u, t) => {
      const [z, y, w, r] = section(t);
      return v(w * sin(tau * u), y - 193 - r * cos(tau * u), z);
    },
    ({ x, y, z }) => {
      const side = sin(z * 0.05 + 0.8 * sin(y * 0.044) + 0.73 * sin(z * 0.1));
      const c = honey.clone().lerp(shade, 0.76 * smooth(y + side * 13, -32, 84));
      c.lerp(cream, 0.63 * smooth(-y, 17, 83));
      c.lerp(cream, 0.87 * smooth(z + 0.5 * y, 130, 193));
      c.multiplyScalar(1 - 0.092 * side - 0.21 * spot(x / 18) * smooth(y, 10, 64));
      return c;
    },
    ({ x, y, z }) => v(x * 0.03, -6.7 - 0.046 * y, z > 147 ? 2 : -8.8),
    0.138,
  );
}

function limb(root, coat, side, front) {
  // Each row is height, distance from the spine, fore-aft position and two radii.
  const section = profile(
    front
      ? [
          [0, 42, 126, 0, 0],
          [3, 42, 128, 19, 28],
          [13, 42, 130, 22, 31],
          [23, 42, 126, 21, 26],
          [38, 42, 113, 17, 18],
          [66, 42, 112, 18, 20],
          [105, 44, 106, 22, 24],
          [136, 49, 98, 28, 31],
          [165, 48, 93, 32, 44],
          [201, 43, 100, 37, 45],
          [241, 39, 106, 32, 34],
          [264, 38, 99, 0, 0],
        ]
      : [
          [0, 47, -95, 0, 0],
          [3, 47, -95, 20, 29],
          [14, 47, -93, 22, 32],
          [24, 47, -99, 20, 29],
          [43, 48, -117, 17, 21],
          [77, 48, -134, 18, 22],
          [97, 49, -129, 23, 34],
          [123, 50, -104, 31, 46],
          [148, 49, -99, 39, 54],
          [195, 45, -110, 43, 63],
          [241, 42, -114, 36, 45],
          [263, 40, -112, 0, 0],
        ],
  );
  const pawZ = front ? 130 : -93;
  const leg = coat(
    root,
    38,
    38,
    (u, t) => {
      const [y, x, z, r, d] = section(t);
      const a = tau * u,
        dx = sin(a) * r;
      const grooves = (spot(dx / 1.4) + spot((abs(dx) - 11) / 1.63)) * smooth(cos(a), 0.43, 0.95);
      return v(x * side + dx, y, z + d * cos(a) - 4.75 * grooves * spot((y - 12) / 13));
    },
    ({ y, z }, u) => {
      const c = honey.clone();
      c.lerp(shade, 0.41 * smooth(y, 87, 242));
      c.lerp(cream, 0.83 * smooth(100 - y, 10, 84));
      const bar = sin(y * 0.233 + 0.54 * sin(y * 0.12) + 2.3 * cos(tau * u));
      c.lerp(shade, 0.73 * smooth(bar, 0.43, 1) * spot((y - 84) / 65));
      const toe = smooth(z - pawZ, 10, 32) * spot((y - 10) / 11);
      c.lerp(ink, 0.86 * toe * (0.5 + 0.5 * cos(u * tau * 11)) ** 5);
      return c;
    },
    ({ y }) => v(0, -Math.min(Math.max(0, y - 1) * 0.37, 7.6), -2.0),
    0.133,
  );
  // Short fur under the toes compresses where the foot contacts the ground.
  const positions = leg.geometry.attributes.position;
  for (let i = 0; i < positions.count; i++) {
    if (positions.getY(i) < 0) positions.setY(i, 0);
  }
  const stride = 50,
    lift = 31;
  const blend = morph(leg, [
    (x, y) => [0, 0, stride * (1 - smooth(y, 28, 222))],
    (x, y) => [0, lift * (1 - smooth(y, 24, 164)), (front ? -18 : 19) * spot((y - 108) / 38)],
  ]);
  return (time, walk) => {
    const phase = time * 9.3 + (side > 0 ? PI : 0) + (front ? 0 : PI * 0.64);
    blend[0] = sin(phase) * walk;
    blend[1] = Math.max(0, cos(phase)) ** 1.65 * walk;
  };
}

function tail(root, coat) {
  const pivot = joint(root, 0, 214, -151);
  const curve = new T.CatmullRomCurve3([
    v(0, 0, 0),
    v(-13, -1, -65),
    v(-44, -35, -122),
    v(-101, -61, -143),
    v(-160, -54, -116),
    v(-184, -8, -80),
    v(-183, 42, -61),
  ]);
  const frames = curve.computeFrenetFrames(62, false);
  const mesh = coat(
    pivot,
    24,
    62,
    (u, t) => {
      const index = Math.round(t * 62);
      const r = (24.8 - 5.6 * t) * sqrt(1 - smooth(t, 0.931, 1));
      return curve
        .getPointAt(t)
        .addScaledVector(frames.normals[index], r * cos(tau * u))
        .addScaledVector(frames.binormals[index], r * sin(tau * u));
    },
    (p, u, t) => {
      const ring = 0.5 + 0.5 * cos(t * 55 + 0.61 * sin(tau * u));
      const c = honey.clone().lerp(shade, 0.31 + 0.54 * ring);
      return c.lerp(ink, 0.86 * smooth(t, 0.85, 0.95));
    },
    ({ x }) => v(-4, x < -130 ? 9 : -4, x < -130 ? 4 : -8),
    0.17,
  );
  const blend = morph(mesh, [(x) => [0, 27 * smooth(-x, 20, 175), 31 * smooth(-x, 23, 187)]]);
  return (time, walk) => {
    pivot.rotation.x = 0.04 + 0.15 * sin(time * 1.25) + 0.34 * walk;
    pivot.rotation.y = 0.34 * sin(time * 0.9 + 0.6) - 0.16 + walk * 0.12 * cos(time * 4.65);
    blend[0] = sin(time * 1.5 - 0.89);
  };
}

export function createCat() {
  let seed = 8131;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const coat = furBuilder(random);
  const root = new T.Group();
  root.name = "Ребекка";
  const body = joint(root, 0, 0, 0);
  body.scale.setScalar(0.001);
  const trunk = torso(body, coat);
  trunk.position.y = 193;
  const head = joint(body, 0, 277, 176);
  coat(
    head,
    140,
    86,
    (s, t) => {
      const lat = (t - 0.5) * PI;
      const y = 62 * sin(lat),
        x = faceWidth(y) * cos(lat) * sin(tau * s);
      return v(x, y, profileFace(x, y, 58 * cos(lat) * cos(tau * s)));
    },
    headPaint,
    faceHair,
    0.4,
  );
  muzzle(head, coat, random);
  const sides = [-1, 1];
  const eyes = sides.map((s) => eye(head, s, coat));
  const pinnae = sides.map((s) => ears(head, s, coat));
  const legs = sides.flatMap((s) => [limb(body, coat, s, true), limb(body, coat, s, false)]);
  const sway = tail(body, coat);
  root.userData.pose = (seconds, walking = 0) => {
    const t = seconds,
      walk = T.MathUtils.clamp(walking, 0, 1);
    const breath = sin(t * 2.6);
    const bob = cos(t * 18.6) * walk;
    trunk.position.y = 193 + 1.9 * breath + 2.8 * bob;
    trunk.scale.x = 1 + 0.018 * breath;
    trunk.scale.y = 1 + 0.009 * breath;
    head.position.y = 277 + 1.23 * breath + 2.35 * bob;
    head.rotation.set(
      -0.127 + 0.045 * sin(t * 1.35) + walk * 0.071,
      0.13 * sin(t * 0.85) + 0.034 * sin(2.27 * t),
      0.047 * sin(1.24 * t),
      "YXZ",
    );
    const blink = Math.max(spot((((t + 1.67) % 5.4) - 3.3) / 0.085), spot((((t + 2.11) % 9.62) - 6.3) / 0.091));
    for (const eye of eyes) {
      eye.scale.set(1, 1 - 0.936 * blink, 1 - 0.61 * blink);
      eye.position.y = 5 - 2.3 * blink;
    }
    for (const [i, ear] of pinnae.entries()) {
      const twitch = spot((((t + i * 1.37) % 4.3) - 2.57) / 0.23);
      ear.rotation.z = sides[i] * (-0.027 * cos(1.2 * t) - 0.23 * twitch);
      ear.rotation.y = sides[i] * (0.09 * sin(t + i) - 0.24 * twitch);
    }
    for (const step of legs) step(t, walk);
    sway(t, walk);
  };
  root.userData.pose(0);
  return root;
}
