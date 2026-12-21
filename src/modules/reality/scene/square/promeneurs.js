import * as T from "three/webgpu";
import { atelier, randomSequence } from "./atelier.js";

const iron = 0x213d40,
  gilt = 0xdba556,
  stone = 0xe1cbad,
  wood = 0x9e5732;
const leaves = [0x597b38, 0x698944, 0x829746, 0x467344];
const flowers = [0xffb99b, 0xdb6455, 0xffdf87, 0xf8ecd0];

// Freestanding planters and seats leave the eight granite paths uninterrupted.
function plant(group, rand, horizon) {
  const { part, commit } = atelier(group);
  function terrace(x, z, yaw) {
    const c = Math.cos(yaw),
      s = Math.sin(yaw);
    const put = (type, u, y, v, w, h, d, paint, roll = 0) =>
      part(type, x + u * c + v * s, y, z + v * c - u * s, w, h, d, paint, yaw, roll);
    const box = (...args) => put("box", ...args);
    box(0, 0.077, 0, 12.4, 0.15, 3.48, 0xad9885);
    box(0, 0.16, 0, 12.06, 0.08, 3.18, stone);
    for (const sign of [-1, 1]) {
      const u = sign * 4.49;
      box(u, 0.32, 0, 3.09, 0.26, 2.94, iron);
      box(u, 0.67, 0, 2.94, 0.52, 2.81, 0x396357);
      box(u, 0.92, 0, 3.15, 0.16, 3, gilt);
      box(u, 1.12, 0, 2.98, 0.36, 2.88, 0x375c30);
      const h = 3.86 + rand() * 0.98;
      const green = leaves[Math.floor(rand() * leaves.length)];
      put("drum", u, 2.13, 0, 0.134, 1.94, 0.134, 0x694934);
      put("leaf", u, h, 0, 1.58, 1.85, 1.58, green, rand() * 0.65);
      put("leaf", u, h + 1.01, -0.06, 1.19, 1.31, 1.16, 0x81984d, rand());
      for (let i = 0; i < 16; i++) {
        const a = i * 2.39996;
        const rise = i * 0.178 - 1;
        const reach = 1.27 * Math.sqrt(1 - ((i - 7.5) / 9) ** 2);
        const r = 0.55 + (0.36 * ((i * 7) % 9)) / 9;
        put(
          "leaf",
          u + Math.cos(a) * reach,
          h + rise,
          Math.sin(a) * reach,
          r,
          r * 1.17,
          r,
          leaves[(i + (sign > 0 ? 1 : 0)) % 4],
          a,
        );
      }
      for (let i = 0; i < 12; i++) {
        const a = (i * Math.PI) / 6;
        put("leaf", u + 1.13 * Math.cos(a), 1.37, 1.13 * Math.sin(a), 0.32, 0.25, 0.32, flowers[(i >> 1) % 4], a);
      }

      const seat = sign * 1.62;
      for (const end of [-0.94, 0.94]) {
        box(seat + end, 0.6, 0.21, 0.1, 0.87, 0.66, iron);
        box(seat + end, 0.89, -0.11, 0.1, 0.75, 0.1, iron);
      }
      for (let i = 0; i < 3; i++) {
        box(seat, 0.7, 0.06 + i * 0.19, 2.22, 0.092, 0.17, wood);
        box(seat, 0.87 + i * 0.17, -0.05, 2.22, 0.14, 0.094, wood);
      }
    }
    // Pair of opal lanterns above a gilded cast-iron crossarm.
    put("drum", 0, 0.74, 0, 0.235, 1.13, 0.235, iron);
    put("drum", 0, 3, 0, 0.089, 3.95, 0.089, iron);
    for (const y of [1.23, 3.92, 4.38]) put("drum", 0, y, 0, 0.16, 0.16, 0.16, gilt);
    put("cone", 0, 5.12, 0, 0.16, 0.63, 0.16, gilt);
    box(0, 4.22, 0, 1.93, 0.1, 0.12, iron);
    for (const side of [-1, 1]) {
      const u = side * 0.82;
      box(u * 0.5, 3.95, 0, 1.03, 0.093, 0.1, iron, side * 0.62);
      box(u, 4.31, 0, 0.55, 0.13, 0.55, iron);
      box(u, 4.76, 0, 0.48, 0.78, 0.48, 0xffeca0);
      box(u, 5.17, 0, 0.68, 0.095, 0.68, iron);
      put("cone", u, 5.4, 0, 0.43, 0.43, 0.43, iron);
      put("leaf", u, 5.68, 0, 0.1, 0.16, 0.1, gilt);
    }
  }
  for (const side of [-1, 1]) {
    for (const x of horizon ? [15, 34, 51, 88] : [15, 34, 68, 88]) terrace(x * side, -55, 0);
    for (const z of [14, 35]) terrace(-64, z * side, Math.PI / 2);
  }
  for (const z of [-25, 15, 41]) terrace(94, z, -Math.PI / 2);
  commit();
}

// Rounded walking circuits use arc length so visitors maintain their pace
// through each bend. Companions share a phase, with a slight lateral offset.
function visitors(group, rand) {
  const coats = [0xbc664f, 0x345679, 0x8a383a, 0x416b62, 0xddae63, 0x6b7489, 0xddd0ba];
  const hair = [0x49332e, 0x29232a, 0xcd9554, 0x7f5a41];
  const crowd = [];
  function walk(x, z, half, r, turn, phases) {
    for (const phase of phases) {
      const pace = 0.75 + 0.35 * rand();
      const count = rand() < 0.46 ? 2 : 1;
      for (let i = 0; i < count; i++) {
        const coat = coats[Math.floor(rand() * coats.length)];
        const style = hair[Math.floor(rand() * hair.length)];
        crowd.push({ x, z, half, r, turn, phase, pace, coat, style, offset: i * 1.03, scale: 0.94 + 0.24 * rand() });
      }
    }
  }
  walk(0, -55, 89, 11, 0, [0.025, 0.135, 0.22, 0.32, 0.429, 0.53, 0.617, 0.72, 0.806, 0.915]);
  walk(-64, 7, 36, 8, Math.PI / 2, [0.05, 0.34, 0.62, 0.83]);
  walk(94, 7, 40, 6.03, -Math.PI / 2, [0.13, 0.54, 0.75]);

  const people = new T.InstancedMesh(
    new T.DodecahedronGeometry(0.5),
    new T.MeshStandardMaterial({ roughness: 0.84 }),
    crowd.length * 10,
  );
  people.name = "Прохожие";
  people.castShadow = true;
  people.instanceMatrix.setUsage(T.DynamicDrawUsage);
  people.boundingSphere = new T.Sphere(new T.Vector3(), 140);
  group.add(people);
  const dummy = new T.Object3D(),
    paint = new T.Color();
  let painted = false;
  function update(t) {
    let index = 0;
    for (const p of crowd) {
      const span = 2 * p.half + Math.PI * p.r;
      const along = (2 * span * p.phase + t * 1.17 + 0.33 * Math.sin(t * p.pace)) % (2 * span);
      const side = along < span ? 1 : -1;
      const distance = along % span;
      const arc = Math.max(0, distance - 2 * p.half) / p.r;
      const u = (Math.min(distance, 2 * p.half) - p.half + p.r * Math.sin(arc)) * side;
      const v = -p.r * Math.cos(arc) * side;
      const angle = p.turn + (side * Math.PI) / 2 - arc;
      const c = Math.cos(angle),
        s = Math.sin(angle);
      const x = p.x + u * Math.cos(p.turn) + v * Math.sin(p.turn) + p.offset * c;
      const z = p.z - u * Math.sin(p.turn) + v * Math.cos(p.turn) - p.offset * s;
      const stride = Math.sin(along * 4.86 + p.offset);
      const size = p.scale;
      function shape(a, y, b, w, h, d, color, tilt = 0) {
        dummy.position.set(x + (a * c + b * s) * size, y * size, z + (b * c - a * s) * size);
        dummy.rotation.set(tilt, angle, 0, "YXZ");
        dummy.scale.set(w * size, h * size, d * size);
        dummy.updateMatrix();
        people.setMatrixAt(index, dummy.matrix);
        if (!painted) people.setColorAt(index, paint.set(color));
        index++;
      }
      const trousers = 0x303440;
      shape(0, 1.11, 0, 0.61, 0.91, 0.46, p.coat);
      shape(0, 1.44, 0, 0.48, 0.18, 0.42, 0xe1c897);
      shape(0, 1.65, 0.037, 0.36, 0.45, 0.38, 0xd79e74);
      shape(0, 1.77, -0.035, 0.413, 0.31, 0.44, p.style);
      for (const d of [-1, 1]) {
        const f = d * stride;
        shape(d * 0.121, 0.46, 0.151 * f, 0.225, 0.94, 0.23, trousers, -0.39 * f);
        shape(d * 0.121, 0.095, 0.07 + 0.296 * f, 0.221, 0.17, 0.38, 0x3d3030);
        shape(d * 0.291, 1.1, -0.124 * f, 0.18, 0.73, 0.21, p.coat, 0.394 * f);
      }
    }
    people.instanceMatrix.needsUpdate = true;
    painted = true;
  }
  update(0);
  return update;
}

export function promenades(horizon = false) {
  const group = new T.Group();
  group.name = "Прогулка у дворца";
  const rand = randomSequence(1842);
  plant(group, rand, horizon);
  group.userData.update = visitors(group, rand);
  return group;
}
