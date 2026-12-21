import * as THREE from "three/webgpu";
import { Fn, vec2, vec3, texture, positionWorld, mix as blend, smoothstep, exp, attribute } from "three/tsl";

// Four concentric ranges share a material. Bake slopes and lighting per
// angular tile, then sample the cliff detail and drifting mist on the GPU.
const TAU = 2 * Math.PI;
const sat = (x) => Math.min(1, Math.max(0, x));
const mix = (a, b, t) => a + (b - a) * t;
function ramp(a, b, x) {
  const t = sat((x - a) / (b - a));
  return t * t * (3 - 2 * t);
}
function hash(i, j) {
  let n = (Math.imul(i, 354161) ^ Math.imul(j, 707057)) | 0;
  n = Math.imul(n ^ (n >>> 13), 0x85ebca6b);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}
function noise(u, v, f, repeat = false) {
  const x = u * f,
    i = Math.floor(x),
    j = Math.floor(v);
  const a = ramp(0, 1, x - i),
    b = ramp(0, 1, v - j);
  const l = ((i % f) + f) % f,
    r = (l + 1) % f;
  const next = repeat ? (j + 1) % f : j + 1;
  return mix(mix(hash(l, j), hash(r, j), a), mix(hash(l, next), hash(r, next), a), b) * 2 - 1;
}

const grey = new THREE.Color(0x35486c);
const treeDark = new THREE.Color(0x0e223c);
const treeLight = new THREE.Color(0x18355a);
const fogBlue = new THREE.Color(0x7291b7);

// Periodic, locally generated relief. The red channel carries low-frequency
// cloud shapes, the green channel contains smaller, sharp erosion channels.
function detailMap() {
  const n = 256,
    data = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      let value = 0,
        ridge = 0;
      for (let i = 0; i < 6; i++) {
        const size = 4 << i;
        const h = noise(x / n, (y / n) * size, size, true);
        value += h * Math.pow(0.54, i);
        ridge += (Math.abs(h) - 0.38) * Math.pow(0.68, i);
      }
      const offset = 4 * (y * n + x);
      data[offset] = 255 * sat(0.5 + value * 0.34);
      data[offset + 1] = 255 * sat(0.5 + ridge * 0.42);
      data[offset + 3] = 255;
    }
  const map = new THREE.DataTexture(data, n, n);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.generateMipmaps = true;
  map.magFilter = THREE.LinearFilter;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.needsUpdate = true;
  return map;
}

function mountainMaterial(maps, time) {
  const detail = detailMap();
  const mat = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide, fog: false, toneMapped: false });
  mat.colorNode = Fn(() => {
    const info = attribute("ridgeData", "vec4");
    const az = info.x,
      h = positionWorld.y,
      layer = info.y,
      along = info.z;
    const light = info.w;
    const distant = attribute("color", "vec3");
    const east = positionWorld.x.add(10).mul(0.076).clamp(-1, 1);
    const sun = exp(east.mul(1.8).pow2().negate());
    // Interlocking ranges. A low sun grazes the inner side of both walls.
    const uv = vec2(az.mul(25), h.mul(0.038));
    const bend = texture(detail, uv.mul(0.8)).r.sub(0.5);
    const crag = uv.add(vec2(h.mul(-0.011).mul(east).add(bend.mul(0.08)), bend.mul(0.073)));
    const strata = texture(detail, crag.mul(vec2(2.4, 1.23))).g.sub(0.5);
    const grains = texture(maps.stone, crag.mul(0.92)).r.sub(0.22);
    const facets = texture(maps.cracks, crag.mul(0.64)).rg.sub(0.5);
    const face = light.add(facets.x.mul(1.6)).add(strata.mul(0.38)).add(bend.mul(0.41));
    const slope = along.add(facets.y.mul(0.82)).add(grains.mul(0.24)).add(strata.mul(0.46));
    const ice = smoothstep(0.5, 0.82, slope.add(h.sub(13.8).mul(0.055)).add(bend.mul(0.52)));
    const key = smoothstep(0.26, 0.69, face).mul(smoothstep(11.3, 17.8, h));
    const fill = blend(vec3(0.025, 0.037, 0.079), vec3(0.26, 0.34, 0.58), ice);
    const lit = blend(vec3(0.28, 0.12, 0.112), vec3(1.22, 0.68, 0.415), ice);
    const peak = blend(fill, lit, key).mul(grains.mul(0.72).add(strata.mul(0.55)).add(face.mul(0.17)).add(0.89));
    const cloud = vec3(0.154, 0.23, 0.388).add(vec3(0.39, 0.155, 0.052).mul(sun.mul(0.52)));
    const snow = blend(peak, cloud, smoothstep(8, 17.6, h).oneMinus().mul(0.64).add(0.086));
    const forest = distant.mul(grains.mul(0.69).add(bend.mul(0.41)).add(1));
    const mountains = blend(snow, forest, layer.saturate());
    // Horizontal ribbons of lake fog move at different speeds and depths.
    const p = vec2(az.mul(12).add(layer.mul(0.18)), h.mul(0.097).add(layer.mul(0.47)));
    const drift = time.mul(0.0017);
    const vapor = texture(detail, p.add(vec2(drift, 0))).r.sub(0.5);
    const wisps = texture(detail, p.mul(vec2(2.5, 3.5)).add(vec2(drift.mul(3), vapor.mul(0.19)))).r.sub(0.5);
    const pool = along.add(vapor.mul(0.62)).add(wisps.mul(0.33));
    const shallows = smoothstep(0.1, 1.25, h)
      .oneMinus()
      .mul(smoothstep(2, 3, layer));
    const fog = smoothstep(0.11, 1.1, pool).mul(0.54).mul(layer.saturate()).mul(shallows.mul(-0.55).add(1));
    const shade = blend(mountains, cloud, fog);
    const horizon = exp(az.sub(az.round()).add(0.016).mul(25).pow2().negate());
    return shade.add(vec3(0.33, 0.112, 0.032).mul(horizon).mul(layer.mul(-0.26).add(1)));
  })();
  return mat;
}

// Prominent peaks, azimuth in degrees and summit elevation above the lake.
const peaks = [
  [-29, 20.5],
  [-25.2, 21.3],
  [-22.5, 19.8],
  [-17.2, 16.1],
  [-14.6, 14.5],
  [-11.8, 11.7],
  [-9, 10.7],
  [-4, 9.3],
  [2, 10.9],
  [8, 13.5],
  [13.5, 17.7],
  [16.3, 16.2],
  [19.7, 20.5],
  [24.1, 21.2],
  [25.4, 23.1],
  [33, 16.4],
  [41, 17.1],
  [54, 20],
  [58, 21],
  [72, 16],
  [77, 14],
  [90, 20],
  [104, 17],
  [117, 19],
  [128, 15],
  [139, 20],
  [144, 21],
  [157, 16],
  [169, 19],
  [189, 14],
  [201, 20],
  [215, 15],
  [225, 19],
  [236, 21],
  [252, 15],
  [263, 18],
  [285, 19],
  [296, 20],
  [310, 13],
  [324, 16],
];
function horizon(u) {
  const deg = (u - Math.floor(u)) * 360;
  let max = 0;
  for (let i = 0; i < peaks.length; ++i) {
    const p = peaks[i],
      d = Math.abs(deg - p[0]) % 360;
    max = Math.max(max, p[1] - Math.min(d, 360 - d) * (i % 2 ? 1.26 : 1.6));
  }
  return max;
}

function profile(u, t, layer) {
  // t=0 is the divide, increasing down the near face. Shear valleys
  // to break up the ridgelines and make the snow run diagonally.
  const x = u + t * (0.023 * noise(u, layer + 5.1, 16) + 0.012 * noise(u, 81, 37));
  const mid = noise(x, layer + t * 1.2, 89);
  const small = noise(x + mid * 0.0007, layer + t * 3, 268);
  const fine = noise(x, layer + t * 6, 769);
  const relief = 1.3 * mid + small * 0.95 + fine * 0.54 + noise(x, t * 10, 1454) * 0.23;
  const hills = noise(u, layer * 10, 10) + 0.6 * noise(u, layer * 33, 19);
  if (layer === 0) {
    const crest = horizon(x) + relief * (0.89 + t * 0.83) + 0.23 * noise(x, t * 13, 1701);
    const dist = 116 + hills * 5 + mid * 2.3 + small * 0.94 + fine * 0.5 - t * 29;
    return [dist, crest * (1 - t * 0.86) + t * 2.8 * noise(x, 7, 43)];
  }
  const radius = [0, 79, 52, 34][layer];
  const height = [0, 6.47, 4.86, 2.58][layer];
  const amp = 0.93 + hills * 0.52 + noise(x, layer + 15, 44) * 0.1;
  return [radius * (1 + 0.09 * hills + 0.026 * mid - 0.2 * t), height * (amp + relief * 0.075) * (1 - t)];
}

function terrainColour(layer, u, t, slope, c) {
  const rough = noise(u, t * 14, 970);
  const fold = noise(u, layer * 18 + t, 74);
  const shade = 0.8 + 0.23 * fold + 0.18 * slope + 0.18 * rough;
  c.copy(layer === 1 ? grey : layer === 2 ? treeLight : treeDark).multiplyScalar(shade);
  c.lerp(fogBlue, (layer === 1 ? 0.17 : layer === 2 ? 0.08 : 0.02) + 0.11 * ramp(0.08, 0.76, t));
}
export function createMountains(maps, time) {
  const group = new THREE.Group();
  group.name = "Хребты над озером";
  const mat = mountainMaterial(maps, time);
  const c = new THREE.Color();
  const slices = 16;
  for (let segment = 0; segment < slices; ++segment) {
    const pos = [],
      rgb = [],
      index = [],
      info = [];
    function emit(x, y, z, color, u, layer, along, light) {
      pos.push(x, y, z);
      rgb.push(color.r, color.g, color.b);
      info.push(u, layer, along, light);
    }
    for (let layer = 0; layer < 4; ++layer) {
      const steps = [227, 94, 80, 80][layer];
      const rows = [19, 6, 6, 6][layer];
      const count = steps * slices,
        start = pos.length / 3;
      // Evaluate an extra sample on each side for a seamless lighting derivative.
      const grid = [];
      for (let y = 0; y <= rows; ++y) {
        const row = [];
        for (let x = -1; x <= steps + 1; ++x) {
          const u = (segment * steps + x) / count;
          const jitter = (hash(y, (segment * steps + x + count) % count) - 0.5) * (layer ? 0.32 : 0.79);
          const t = ((y === 0 || y === rows ? y : y + jitter) / rows) ** 1.27;
          const [d, h] = profile(u, t, layer);
          row.push([d, h, u, t]);
        }
        grid.push(row);
      }
      for (let y = 0; y <= rows; ++y)
        for (let x = 0; x <= steps; ++x) {
          const line = grid[y],
            [r, h, u, t] = line[x + 1];
          const a = line[x],
            b = line[x + 2];
          const d = grid[Math.max(0, y - 1)][x + 1],
            e = grid[Math.min(rows, y + 1)][x + 1];
          const gradient = (d[1] - e[1]) / Math.max(0.6, d[0] - e[0]);
          const dx = (a[1] - b[1] + gradient * (b[0] - a[0])) / ((2 * TAU * r) / count);
          const ny = 1 / Math.sqrt(1 + dx * dx + gradient * gradient);
          const lightDir = Math.tanh(-6 * (Math.sin(u * TAU) + 0.1));
          const diffuse = (lightDir * dx + 0.28 - 0.15 * gradient) * ny;
          if (layer) terrainColour(layer, u, t, diffuse, c);
          const angle = u * TAU + (layer === 0 ? t * 0.033 * noise(u, 10, 16) : 0);
          emit(
            r * Math.sin(angle),
            y === rows ? -0.95 : h,
            -r * Math.cos(angle),
            c,
            angle / TAU,
            layer,
            layer ? t : ny,
            diffuse,
          );
          const k = start + x + y * (steps + 1);
          if (x < steps && y < rows) index.push(k, k + 1, k + steps + 1, k + steps + 1, k + 1, k + steps + 2);
        }
      if (layer >= 2) {
        const n = layer === 2 ? 240 : 452;
        for (let i = 0; i < n; ++i) {
          const id = n * segment + i;
          const u = (id + hash(id, 1)) / (n * slices);
          const theta = u * TAU,
            sx = Math.sin(theta),
            cz = Math.cos(theta);
          const shore = layer === 3 && i % 2 === 1;
          const t = shore ? 0.987 : hash(id, 5) ** 3 * 0.67;
          const [r, height] = profile(u, t, layer);
          const crown =
            (0.13 + 0.31 * hash(id, 3) ** 2) *
            (0.95 + 0.28 * noise(u, layer, 98)) *
            (layer === 2 ? 1.25 : 1) *
            (shore ? 0.91 + 0.62 * noise(u, 98, 34) + 0.4 * noise(u, 66, 87) : 1);
          const top = height + crown,
            width = crown * ((shore ? 0.37 : 0.21) + hash(id, 2) * 0.14);
          const R = r - (shore ? 0.66 : 0.14);
          terrainColour(layer, u, t, hash(id, 9) * 1.4 - 0.5, c);
          c.multiplyScalar(shore ? 0.6 + 0.25 * hash(id, 12) : 0.7 + hash(id, 12) * 0.51);
          const count = layer === 2 ? 1 : 3;
          for (let j = 0; j < count; ++j) {
            const k = pos.length / 3;
            const w = width * (count === 1 ? 1 : 0.35 + j * 0.21);
            const lo = top - crown * (j === count - 1 ? 1.58 : 0.56 + j * 0.22);
            emit(R * sx, top - j * crown * 0.19, -R * cz, c, u, layer, t - (shore ? 0.39 : 0.16), 0.3);
            emit(R * sx - w * cz, lo, -R * cz - w * sx, c, u, layer, t, 0.3);
            emit(R * sx + w * cz, lo, -R * cz + w * sx, c, u, layer, t, 0.3);
            index.push(k, k + 1, k + 2);
          }
        }
      }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    geometry.setAttribute("color", new THREE.Float32BufferAttribute(rgb, 3));
    geometry.setAttribute("ridgeData", new THREE.Float32BufferAttribute(info, 4));
    geometry.setIndex(index);
    geometry.computeVertexNormals();
    group.add(new THREE.Mesh(geometry, mat));
  }
  return group;
}
