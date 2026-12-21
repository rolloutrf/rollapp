import * as THREE from "three/webgpu";
import {
  texture,
  vertexColor,
  normalLocal,
  positionLocal,
  positionGeometry,
  vec3,
  vec4,
  smoothstep,
  sin,
  mix,
  normalView,
  normalMap,
  uv,
  cameraViewMatrix,
  triplanarTexture,
} from "three/tsl";

// A wind-shaped pine grown along a small set of hand-drawn branch lines.
// Bake its colours and occlusion while growing, so the island can be drawn
// into the mirror and the monads without a separate shadow pass.
export function createIsland(maps, time) {
  const island = new THREE.Group();
  island.name = "Сосна на острове";
  const V = THREE.Vector3,
    C = THREE.Color;
  let seed = 23858;
  const rand = () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296;
  const range = (a, b) => a + (b - a) * rand();
  const tau = Math.PI * 2;
  const up = new V(0, 1, 0);

  function batch(name, doubleSided = false) {
    const p = [],
      n = [],
      c = [],
      coords = [],
      index = [];
    return {
      vertex(v, normal, color, u, t) {
        if (u != null) coords.push(u, t);
        p.push(v.x, v.y, v.z);
        n.push(normal.x, normal.y, normal.z);
        c.push(color.r, color.g, color.b);
        return p.length / 3 - 1;
      },
      face(a, b, c) {
        index.push(a, b, c);
      },
      build() {
        const g = new THREE.BufferGeometry();
        g.setAttribute("position", new THREE.Float32BufferAttribute(p, 3));
        g.setAttribute("normal", new THREE.Float32BufferAttribute(n, 3));
        g.setAttribute("color", new THREE.Float32BufferAttribute(c, 3));
        g.setIndex(index);
        const material = new THREE.MeshStandardNodeMaterial({ roughness: 0.86 });
        const pLocal = positionLocal;
        const tint = vertexColor().rgb;
        if (coords.length) {
          // The UV seam follows the twisting centreline of each branch so the
          // long fibres do not shear at the elbows of the pine.
          g.setAttribute("uv", new THREE.Float32BufferAttribute(coords, 2));
          const fibre = texture(maps.bark, uv()).rgb;
          material.colorNode = tint.mul(fibre.mul(5.1).add(0.24));
          material.normalNode = normalMap(texture(maps.ribs, uv()), 0.84);
        } else if (!doubleSided) {
          // Smoothly blend rock projections on sloping faces. Transform the
          // tangent perturbations onto each plane before taking the sum.
          const p = pLocal.mul(0.74);
          const weight = normalLocal.abs().pow(4);
          const w = weight.div(weight.x.add(weight.y).add(weight.z).max(0.001));
          const detail = triplanarTexture(texture(maps.stone), null, null, 1, p, w).rgb;
          const surface = detail.dot(vec3(0.29, 0.61, 0.1));
          const moss = smoothstep(0.2, 0.6, normalLocal.y.mul(0.44).add(surface.mul(1.32)).sub(0.32));
          const dry = smoothstep(0.01, 0.125, pLocal.y);
          material.colorNode = mix(tint.mul(surface.mul(4.1).add(0.15)), vec3(0.103, 0.168, 0.052), moss.mul(0.75)).mul(
            dry.mul(0.56).add(0.44),
          );
          material.roughnessNode = dry.mul(0.64).add(0.21);
          const sample = (coord) => texture(maps.cracks, coord).xy.mul(2).sub(1);
          const x = sample(p.yz),
            y = sample(p.zx),
            z = sample(p.xy);
          const perturb = vec3(0, x)
            .mul(w.x)
            .add(vec3(y.y, 0, y.x).mul(w.y))
            .add(vec3(z, 0).mul(w.z));
          material.normalNode = normalView.add(cameraViewMatrix.mul(vec4(perturb, 0)).xyz.mul(0.69)).normalize();
        } else {
          material.side = THREE.DoubleSide;
          material.colorNode = tint;
          material.emissiveNode = tint.mul(0.11);
          const pt = positionGeometry;
          const wind = sin(time.mul(1.34).add(pt.z.mul(2.4)).add(pt.x)).mul(0.006);
          material.positionNode = pt.add(vec3(wind, wind.mul(0.48), 0));
        }
        const mesh = new THREE.Mesh(g, material);
        mesh.name = name;
        island.add(mesh);
      },
    };
  }
  const stone = batch("Гранит"),
    wood = batch("Кора и ветви"),
    needles = batch("Хвоя", true);

  // Tilted, fractured granite slabs. A shared displacement field maintains
  // continuity across the facets. Darken the waterline and recesses.
  const rocks = [
    [0, -0.06, 0, 1.53, 0.66, 1.02],
    [0.2, 0.28, -0.28, 0.98, 0.59, 0.78],
    [-0.34, 0.08, 0.23, 0.68, 0.77, 0.63],
    [0.07, 0.07, 0.68, 0.73, 0.66, 0.55],
    [-1.24, 0.11, -0.1, 0.6, 0.53, 0.67],
    [-1.62, 0.04, 0.28, 0.5, 0.39, 0.48],
    [-0.97, 0.04, 0.7, 0.49, 0.38, 0.44],
    [1.07, 0.16, 0.12, 0.53, 0.51, 0.62],
    [1.52, 0.03, 0.05, 0.54, 0.42, 0.51],
    [1.91, 0.03, 0.08, 0.35, 0.26, 0.32],
    [0.99, 0, 0.72, 0.45, 0.4, 0.43],
    [0.47, 0.04, -0.91, 0.52, 0.38, 0.35],
    [-0.85, 0.05, -0.75, 0.55, 0.33, 0.38],
  ];
  for (let i = 0; i < 44; i++) {
    const a = rand() * tau,
      l = range(0.76, 1),
      r = range(0.065, 0.26);
    rocks.push([1.9 * l * Math.cos(a), 0.018, l * Math.sin(a), r * 1.21, r * range(0.38, 0.83), r]);
  }
  const rockGeometry = [0, 1, 3].map((d) => new THREE.IcosahedronGeometry(1, d));
  const slate = new C("#56637b"),
    granite = new C("#b0b6bf");
  const moss = new C("#577232");
  for (const [x, y, z, w, h, d] of rocks) {
    const p = rockGeometry[w < 0.14 ? 0 : w < 0.45 ? 1 : 2].attributes.position;
    const tilt = range(-0.24, 0.24),
      slant = range(-0.22, 0.22),
      phase = rand() * tau;
    const base = new C().lerpColors(slate, granite, range(0.08, 0.85));
    const shape = (i) => {
      const v = new V().fromBufferAttribute(p, i);
      const a = v.x,
        b = v.y,
        c = v.z;
      const relief = 1 + 0.07 * Math.sin(4 * a + 6 * b + 2 * c + phase) + 0.042 * Math.cos(11 * c - 7 * b + phase);
      const f = 1 / Math.pow(a ** 4 + b ** 4 + c ** 4, 0.075);
      const ht = Math.min(0.94, b * f * relief);
      return new V(x + w * (a * f * relief + b * tilt), y + h * (ht + slant * a), z + d * (c * f * relief + 0.09 * b));
    };
    for (let i = 0; i < p.count; i += 3) {
      const a = shape(i),
        b = shape(i + 1),
        c = shape(i + 2);
      if (Math.max(a.y, b.y, c.y) < -0.04) continue;
      const face = new V().subVectors(b, a).cross(new V().subVectors(c, a)).normalize();
      const col = base.clone().multiplyScalar(range(0.73, 1.13));
      const id = [];
      for (const v of [a, b, c]) {
        const norm = new V((v.x - x) / (w * w), (v.y - y) / (h * h), (v.z - z) / (d * d))
          .normalize()
          .lerp(face, 0.7)
          .normalize();
        const patch = Math.sin(9 * v.x + 11 * v.z) + Math.sin(14 * v.y + v.z * 16);
        const green = THREE.MathUtils.clamp((norm.y - 0.46) * 2.1 + patch * 0.34, 0, 0.74);
        const light = 0.31 + 0.69 * THREE.MathUtils.smoothstep(v.y, 0, 0.31);
        const shade = 1 - 0.48 * Math.exp(-3 * ((v.x - 0.35) ** 2 + v.z ** 2));
        id.push(
          stone.vertex(
            v,
            norm,
            col
              .clone()
              .lerp(moss, green)
              .multiplyScalar(light * shade),
          ),
        );
      }
      stone.face(...id);
    }
  }
  rockGeometry.forEach((g) => g.dispose());

  // Swept irregular sections. The slow twist of the ridges follows the
  // grain all the way along a branch, even around very tight bends.
  function branch(points, sides = 9, steps = 12, twist = 0.5) {
    const path = new THREE.CatmullRomCurve3(points.map((p) => new V(...p)));
    const angle = range(0, tau);
    const ridges = Array.from({ length: sides }, (_, j) => range(0.88, 1.06) * (j % 3 === 0 ? 0.89 : 1));
    const brown = new C("#65422f"),
      pale = new C("#ae8760"),
      dark = new C("#382428");
    let u = new V(0, 0, 1);
    const radii = points.map((p) => p[3]);
    let length = 0,
      prev;
    const columns = sides + 1;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps,
        pos = path.getPoint(t),
        dir = path.getTangent(t);
      if (Math.abs(dir.dot(u)) > 0.993) u = new V(1, 0, 0);
      u.addScaledVector(dir, -u.dot(dir)).normalize();
      const v = new V().crossVectors(dir, u).normalize();
      const f = t * (radii.length - 1),
        j = Math.min(radii.length - 2, Math.floor(f));
      const radius = THREE.MathUtils.lerp(radii[j], radii[j + 1], f - j);
      if (prev) length += pos.distanceTo(prev);
      prev = pos;
      let start, first;
      for (let k = 0; k <= sides; k++) {
        const a = t * twist + angle + (tau * k) / sides;
        const normal = u.clone().multiplyScalar(Math.cos(a)).addScaledVector(v, Math.sin(a));
        const r = radius * ridges[k % sides] * (1 + 0.052 * Math.sin(a * 4 + t * 6) + range(-0.043, 0.043));
        const vv = pos.clone().addScaledVector(normal, r);
        const groove = ridges[k % sides] - 0.93;
        const col = brown.clone().lerp(groove > 0 ? pale : dark, Math.min(Math.abs(groove) * 6, 0.88));
        col.multiplyScalar((0.92 + 0.16 * normal.y) * range(0.71, 1.21));
        if (vv.y > 1.6) col.multiplyScalar(0.68);
        if (k === 0) first = [vv, normal, col];
        const i0 = wood.vertex(
          ...(k === sides ? first : [vv, normal, col]),
          (k / sides) * (sides > 18 ? 2 : 1),
          length * 1.26,
        );
        if (k === 0) start = i0;
        if (i && k < sides) {
          const i1 = start + k + 1;
          wood.face(i0 - columns, i1 - columns, i0);
          wood.face(i1 - columns, i1, i0);
        }
      }
    }
    return path;
  }
  branch(
    [
      [0.33, 0.49, -0.05, 0.31],
      [0.43, 0.77, -0.07, 0.25],
      [0.55, 0.97, -0.02, 0.195],
      [0.85, 1.21, 0.05, 0.174],
      [0.91, 1.45, 0.13, 0.168],
      [0.75, 1.63, 0.12, 0.156],
      [0.5, 1.77, 0.08, 0.132],
      [0.2, 1.89, 0.02, 0.118],
      [-0.12, 2.04, 0.01, 0.101],
      [-0.29, 2.17, -0.11, 0.085],
      [-0.54, 2.3, -0.09, 0.062],
      [-0.83, 2.54, -0.06, 0.042],
      [-0.91, 2.73, -0.04, 0.025],
      [-1.03, 2.9, -0.06, 0.008],
    ],
    38,
    65,
    1.8,
  );
  // Exposed lateral roots and bleached seams along the main trunk.
  for (let i = 0; i < 13; i++) {
    const a = (tau * i) / 13,
      dx = Math.cos(a),
      dz = Math.sin(a);
    const reach = range(0.65, 1.25);
    branch(
      [
        [0.61 + dx * 0.1, 1.01, dz * 0.1, 0.096],
        [0.43 + dx * 0.22, 0.87, dz * 0.22, 0.104],
        [0.4 + dx * 0.43, 0.77, dz * 0.4, 0.073],
        [0.36 + dx * 0.68 * reach, 0.62, dz * 0.53 * reach, 0.049],
        [0.34 + dx * reach, 0.39, dz * 0.78 * reach, 0.029],
        [0.29 + dx * 1.23 * reach, 0.04, dz * reach, 0.003],
      ],
      8,
      12,
    );
  }
  branch(
    [
      [0.46, 0.71, 0.12, 0.091],
      [0.53, 0.94, 0.14, 0.065],
      [0.91, 1.25, 0.18, 0.044],
      [1.02, 1.44, 0.17, 0.033],
      [0.86, 1.62, 0.18, 0.022],
      [0.52, 1.78, 0.16, 0.004],
    ],
    8,
    19,
  );
  branch(
    [
      [0.26, 0.86, 0.02, 0.079],
      [0.41, 1.08, 0.04, 0.049],
      [0.74, 1.32, 0.12, 0.029],
      [0.78, 1.44, 0.13, 0.015],
      [0.63, 1.62, 0.12, 0.004],
    ],
    7,
    15,
  );

  // Crown scaffold, long windswept grain on the leeward side.
  const limbs = [
    [
      [-0.11, 2.04, 0.01, 0.088],
      [-0.43, 2.08, 0.13, 0.078],
      [-0.72, 2.03, 0.2, 0.063],
      [-1.12, 2.09, 0.18, 0.05],
      [-1.56, 2.08, 0.23, 0.043],
      [-1.94, 2.1, 0.24, 0.036],
      [-2.43, 2.06, 0.2, 0.024],
      [-2.87, 2.03, 0.21, 0.01],
    ],
    [
      [-0.57, 2.04, 0.15, 0.063],
      [-0.84, 1.94, 0.35, 0.049],
      [-1.13, 1.76, 0.46, 0.04],
      [-1.58, 1.63, 0.54, 0.033],
      [-1.95, 1.57, 0.6, 0.027],
      [-2.36, 1.52, 0.65, 0.012],
    ],
    [
      [-0.29, 2.16, -0.1, 0.071],
      [-0.73, 2.31, -0.35, 0.057],
      [-1.22, 2.38, -0.43, 0.037],
      [-1.68, 2.34, -0.54, 0.026],
      [-2.37, 2.24, -0.6, 0.011],
    ],
    [
      [0.58, 1.72, 0.09, 0.074],
      [0.46, 1.94, -0.11, 0.06],
      [0.35, 2.17, -0.24, 0.05],
      [0.05, 2.34, -0.24, 0.029],
      [-0.03, 2.69, -0.25, 0.009],
    ],
    [
      [0.37, 2.16, -0.22, 0.046],
      [0.58, 2.23, -0.34, 0.04],
      [0.88, 2.32, -0.42, 0.016],
    ],
    [
      [0.67, 1.67, 0.06, 0.052],
      [0.78, 1.83, -0.17, 0.037],
      [1.09, 1.8, -0.26, 0.017],
    ],
    [
      [0.13, 1.92, 0.03, 0.051],
      [-0.05, 1.81, 0.29, 0.031],
      [-0.26, 1.73, 0.51, 0.022],
      [-0.56, 1.67, 0.64, 0.011],
    ],
    [
      [-0.62, 2.37, -0.08, 0.046],
      [-1, 2.52, 0.23, 0.031],
      [-1.39, 2.55, 0.37, 0.025],
      [-1.83, 2.56, 0.29, 0.013],
    ],
    [
      [-0.48, 2.3, -0.08, 0.071],
      [-0.54, 2.37, 0.31, 0.049],
      [-0.55, 2.55, 0.62, 0.03],
      [-0.71, 2.67, 0.92, 0.011],
    ],
    [
      [-0.63, 2.38, -0.1, 0.047],
      [-0.48, 2.57, -0.42, 0.037],
      [-0.54, 2.63, -0.86, 0.011],
    ],
    [
      [-0.84, 2.05, 0.18, 0.037],
      [-1.06, 2.16, 0.53, 0.031],
      [-1.4, 2.25, 0.86, 0.013],
    ],
    [
      [0.51, 1.78, 0.08, 0.047],
      [0.48, 1.88, 0.36, 0.038],
      [0.45, 1.98, 0.64, 0.012],
    ],
  ];
  limbs.forEach((l) => branch(l, 10, l.length * 3));
  // Attach layered fans of short twigs to hand-selected crown positions.
  // Each leaf tuft is tapered towards its base, with bright new growth.
  function tuft(center, size, sun) {
    const a = rand() * tau;
    const dir = new V(0.23 * Math.cos(a) - 0.37, 1, 0.36 * Math.sin(a)).normalize();
    const col = new C("#244236").lerp(new C("#558043"), sun * 0.87);
    const dark = col.clone().multiplyScalar(0.3);
    const n = 17;
    for (let j = 0; j < n; j++) {
      const angle = a + 2.4 * j,
        reach = (j + 1) / n;
      const norm = new V(Math.cos(angle), 0, Math.sin(angle));
      const side = new V(-norm.z, 0, norm.x).multiplyScalar(size * range(0.051, 0.136));
      const stem = dir
        .clone()
        .multiplyScalar(1 - 0.57 * reach)
        .addScaledVector(norm, reach * 0.78);
      const pt = center.clone().addScaledVector(stem, size * range(0.93, 1.48));
      const mid = center.clone().addScaledVector(stem, size * 0.43);
      const nr = norm
        .clone()
        .multiplyScalar(0.86)
        .addScaledVector(up, 0.46 + reach * 0.42)
        .normalize();
      const tint = col.clone().multiplyScalar(range(0.67, 1.51));
      const p = needles.vertex(center, nr, dark);
      needles.vertex(mid.clone().add(side), nr, tint);
      needles.vertex(pt, nr, tint.clone().lerp(new C("#cfc66c"), rand() ** 2 * 0.5));
      needles.vertex(mid.clone().sub(side), nr, tint);
      needles.face(p, p + 2, p + 1);
      needles.face(p, p + 3, p + 2);
    }
  }
  const pads = [
    // limb index, joint, canopy centre, spread xz, light
    [0, 6, -2.82, 2.13, 0.16, 0.42, 0.31, 0.58],
    [0, 5, -2.28, 2.26, 0.27, 0.41, 0.43, 0.78],
    [0, 4, -1.66, 2.28, 0.2, 0.54, 0.4, 0.63],
    [0, 2, -1.08, 2.28, 0.21, 0.44, 0.36, 0.63],
    [1, 5, -2.35, 1.62, 0.65, 0.43, 0.23, 0.57],
    [1, 3, -1.68, 1.77, 0.66, 0.44, 0.32, 0.65],
    [1, 2, -1.25, 1.89, 0.53, 0.21, 0.18, 0.36],
    [2, 4, -2.23, 2.42, -0.67, 0.55, 0.48, 0.8],
    [2, 3, -1.7, 2.55, -0.57, 0.4, 0.44, 0.59],
    [2, 2, -1.24, 2.63, -0.73, 0.39, 0.35, 0.88],
    [3, 2, 0.21, 2.46, -0.1, 0.4, 0.41, 0.74],
    [3, 4, -0.04, 2.74, -0.29, 0.48, 0.39, 0.97],
    [4, 2, 0.78, 2.43, -0.34, 0.37, 0.35, 0.94],
    [5, 2, 1.04, 1.95, -0.28, 0.29, 0.26, 0.67],
    [6, 3, -0.49, 1.79, 0.69, 0.35, 0.21, 0.55],
    [7, 3, -1.77, 2.68, 0.25, 0.56, 0.34, 0.86],
    [7, 2, -1.38, 2.78, 0.21, 0.52, 0.45, 0.84],
    [8, 3, -0.68, 2.77, 0.81, 0.46, 0.39, 0.87],
    [9, 2, -0.53, 2.74, -0.93, 0.51, 0.41, 0.73],
    [10, 2, -1.49, 2.35, 0.99, 0.5, 0.38, 0.66],
    [11, 2, 0.47, 2.08, 0.69, 0.31, 0.29, 0.68],
    [3, 3, -0.44, 2.72, 0.12, 0.53, 0.46, 0.9],
    [7, 1, -0.98, 2.84, -0.14, 0.57, 0.46, 0.98],
  ];
  for (const [limb, j, x, y, z, w, d, sun] of pads) {
    const root = new V(...limbs[limb][j]);
    const num = Math.round(5 + w * d * 34);
    for (let i = 0; i < num; i++) {
      const a = i * 2.39996,
        radius = Math.sqrt((i + 0.28) / num);
      const tip = new V(
        x + Math.cos(a) * w * radius,
        y + range(-0.05, 0.04) - 0.105 * radius ** 2,
        z + Math.sin(a) * d * radius,
      );
      const joint = root
        .clone()
        .lerp(tip, 0.63)
        .add(new V(range(-0.045, 0.045), -0.031, range(-0.04, 0.04)));
      branch(
        [
          [...root, 0.018],
          [...joint, 0.011],
          [...tip, 0.005],
        ],
        5,
        4,
      );
      const scale = range(0.083, 0.125);
      for (let m = 0; m < 8; m++) {
        const r = scale * Math.sqrt(m / 7) * 1.42,
          t = a + 2.4 * m;
        const end = tip.clone().add(new V(Math.cos(t) * r, 0.042 - 0.45 * r, Math.sin(t) * r));
        tuft(end, scale * range(0.83, 1.23), Math.max(0, sun * range(0.77, 1.29) - 0.039 * m));
      }
    }
  }
  stone.build();
  wood.build();
  needles.build();
  return island;
}
