import * as T from "three/webgpu";
import { crossSection, patches } from "./sculpt.js";

const { PI, abs, max, sin, cos, exp, hypot, sign } = Math;
const ramp = (x, a, b) => T.MathUtils.smoothstep(x, a, b);
const bell = (x, y) => exp(-x * x - y * y);
const skin = new T.Color(0xd69374),
  rose = new T.Color(0xc57057),
  crease = new T.Color(0x854631);
const beard = new T.Color(0x312927),
  charcoal = new T.Color(0x201e20),
  ash = new T.Color(0xb9aea0);
const flesh = new T.Color(0xe5a17d),
  hazel = new T.Color(0x8c9976),
  dark = new T.Color(0x191514);
const bone = new T.Color(0xfff3e1),
  black = new T.Color(0x141319),
  lips = new T.Color(0xb55a59);

// Cross-sections of the jaw, temples and dome from the tip of the beard up.
const profile = [
  [0, 0.02, 6.69, 6.66],
  [0.21, 1.74, 7.78, 4.1],
  [0.64, 3.21, 8.63, 1.7],
  [1.51, 4.78, 9.08, -1.77],
  [2.91, 6.14, 9.29, -4.37],
  [4.35, 6.96, 8.97, -6.39],
  [5.61, 7.29, 8.92, -7.48],
  [7.34, 7.43, 8.91, -8.86],
  [9.61, 7.57, 8.79, -9.79],
  [11.46, 7.81, 8.7, -10.15],
  [13.74, 7.66, 8.78, -10.23],
  [15.73, 7.51, 8.97, -10.12],
  [17.88, 7.34, 8.29, -9.65],
  [19.65, 6.85, 7.39, -8.96],
  [21.51, 5.68, 6.03, -7.49],
  [22.94, 4.03, 4.04, -5.65],
  [23.72, 2.58, 2.28, -3.68],
  [24.09, 1.47, 1.1, -2.55],
  [24.26, 0.52, -0.16, -1.19],
  [24.29, 0.016, -0.64, -0.67],
];
function shape(x, y) {
  const a = abs(x);
  const eye = 0.99 * bell((a - 3.33) / 2.27, (y - 13.65) / 1.44);
  const brow = 0.53 * bell((a - 2.74) / 2.54, (y - 15.39) / 0.96);
  const cheeks = 0.36 * bell((a - 4.43) / 2.31, (y - 10.77) / 1.52) + 0.2 * bell((a - 3.2) / 1.69, (y - 12.34) / 0.46);
  const bridge = 1.69 * bell(x / 1.07, (y - 12.07) / 2.45);
  const tip =
    1.96 * bell(x / 1.33, (y - 10.32) / 0.97) +
    1.09 * bell((a - 1.32) / 0.65, (y - 9.86) / 0.66) -
    0.26 * bell((a - 0.99) / 0.43, (y - 9.57) / 0.31);
  const mouth =
    0.82 * bell(x / 2.74, (y - 7.29) / 1.87) -
    0.31 * bell((a - 2.5) / 0.79, (y - 6.91) / 0.51) +
    0.34 * bell((a - 1.31) / 1.65, (y - 8.27) / 0.64);
  const chin = 0.48 * bell(x / 3.3, (y - 3.58) / 1.87);
  return brow - eye + cheeks + bridge + tip + mouth + chin;
}

function front(x, y) {
  const [r, f, b] = crossSection(profile, y);
  const w = max(0, 1 - (x / r) ** 2);
  return (f + b) / 2 + ((f - b) / 2) * w ** 0.42 + shape(x, y) * w;
}
function growth(x, y, angle) {
  const a = abs(x);
  const moustache = 1 - ramp(hypot((y - 8.17 + 0.072 * x * x) / 0.79, x / 3.31), 0.76, 1.23);
  const cheeks = 5.15 + 0.057 * x * x + 2.47 * ramp(angle, 1.02, 1.74) + 0.62 * bell((a - 2.99) / 0.67, 0);
  const chin = 0.69 * bell(x / 1.36, 0);
  const jaw = 1 - ramp(y - cheeks - chin, -0.39, 1.03);
  return max(moustache, jaw) * (1 - ramp(angle, 1.67, 2.03));
}
function complexion(x, y, angle) {
  const a = abs(x);
  const skinColor = skin
    .clone()
    .lerp(flesh, 0.36 * bell(x / 6.5, (y - 19.63) / 5.6))
    .lerp(rose, 0.26 * bell((a - 4.69) / 2.36, (y - 10.57) / 1.58) + 0.23 * bell(x / 2.26, (y - 10.21) / 1.11))
    .lerp(crease, 0.24 * bell((a - 3.47) / 2.6, (y - 13.4) / 1.55) + 0.42 * bell(x / 1.58, (y - 9.33) / 0.42))
    .lerp(beard, 0.18 * ramp(angle, 1.1, 2.2) * (1 - ramp(y, 14.12, 19.3)));
  const pigment = 0.85 + 0.094 * sin(x * 29 + sin(y * 19)) + 0.058 * cos(y * 31);
  return skinColor.lerp(beard.clone().multiplyScalar(pigment), growth(x, y, angle));
}
function hairStrands(fur) {
  let seed = 892167;
  const rand = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  // Individual tapered, curved strands follow the jaw and the parted moustache.
  for (let i = 0; i < 6300; i++) {
    const y = 0.42 + rand() * 10.77,
      angle = (rand() - 0.5) * 3.45;
    const [r, f, b] = crossSection(profile, y);
    const x = r * sin(angle),
      c = cos(angle);
    if (rand() > growth(x, y, abs(angle))) continue;
    const z = c > 0 ? front(x, y) : (f + b) / 2 + (c * (f - b)) / 2;
    const lip = y > 7.64 - 0.133 * x * x && abs(x) < 3.4;
    const drift = (lip ? 0.43 * sign(x) : -0.055 * x) + 0.44 * (rand() - 0.5);
    const length = (lip ? 0.54 : 0.62 + 0.67 * bell(x / 4, (y - 3.66) / 3.6)) * (0.55 + rand() * 0.61);
    const width = 0.032 + rand() * 0.071;
    const depth = 0.079 + rand() * 0.128;
    const gray = rand() < 0.059 + 0.166 * bell((abs(x) - 2.11) / 1.8, (y - 3.75) / 2.6);
    const color = (gray ? ash : charcoal).clone().multiplyScalar(gray ? 0.12 + rand() * 0.54 : 0.31 + rand() * 1.67);
    const bend = (rand() - 0.5) * 0.28;
    fur.grid(
      1,
      3,
      (u, t) => {
        const q = (u - 0.5) * width * (1 - t * t) + sin(PI * t) * bend;
        const d = depth * (0.4 + 0.6 * sin(PI * t)) + 0.061;
        return [
          x + drift * t + d * sin(angle) + q * c,
          y - length * t,
          z + d * c - q * sin(angle) - 0.47 * max(0, 1 - y / 3) * t,
          color,
        ];
      },
      true,
    );
  }
}

function eye(socket, eyes, side) {
  const flip = side < 0;
  const arch = (u) => max(0, sin(PI * u)) ** 0.76;
  const a = (u) => side * (1.76 + 3.36 * u);
  const upper = (u) => 13.64 + (0.68 - 0.064 * u) * arch(u);
  const lower = (u) => 13.64 - (0.26 + 0.087 * u) * arch(u);
  const at = (u, y, z, color) => [a(u), y - 13.67, front(a(u), y) + z, color];
  eyes.grid(
    68,
    28,
    (u, t) => {
      const y = lower(u) * (1 - t) + t * upper(u);
      const x = a(u) - 3.34 * side,
        v = y - 13.75,
        r = hypot(x, v);
      const color = bone.clone();
      if (r < 0.68) {
        color.copy(hazel).multiplyScalar(0.83 - v * 0.48 + 0.17 * cos(44 * Math.atan2(v, x)));
        color.lerp(charcoal, ramp(r, 0.47, 0.66)).lerp(dark, 1 - ramp(r, 0.284, 0.36));
      }
      color.multiplyScalar(0.59 + 0.18 * arch(u) - 0.27 * t ** 3);
      color.lerp(
        bone,
        0.94 * bell((x + 0.204) / 0.12, (v - 0.23) / 0.11) + 0.53 * bell((x - 0.19) / 0.069, (v + 0.15) / 0.061),
      );
      return at(u, y, 0.055 + 0.275 * arch(u) * 4 * t * (1 - t), color);
    },
    flip,
  );
  eyes.grid(44, 3, (u, t) => at(u, upper(u) + (t - 0.5) * 0.109, 0.081, beard), flip);
  for (const dir of [-1, 1]) {
    socket.grid(
      46,
      8,
      (u, t) => {
        const y = (dir > 0 ? upper : lower)(u) + (dir > 0 ? 0.53 : -0.35) * t * arch(u);
        const color = skin.clone().lerp(crease, 0.21 + 0.36 * t ** 5);
        return [a(u), y, front(a(u), y) + 0.062 + 0.14 * arch(u) * sin(PI * t), color];
      },
      flip !== dir < 0,
    );
  }
  socket.grid(
    54,
    10,
    (u, t) => {
      const x = side * (1.18 + 4.7 * u);
      const y = 15.67 + 0.34 * sin(PI * u) - u ** 3 * 0.57 + (t - 0.5) * (0.64 - 0.57 * u ** 2);
      const color = beard.clone().lerp(skin, 0.13 + 0.43 * (1 - sin(PI * t)) + 0.087 * sin(u * 161 - t * 6));
      return [x, y, front(x, y) + 0.04 + 0.081 * sin(PI * t), color];
    },
    flip,
  );
}

function glasses(parent) {
  const lenses = patches(parent, 0.24);
  const frame = patches(parent, 0.27);
  const bend = (x, power) => sign(x) * abs(x) ** power;
  function line(p, q, radius) {
    const direction = q.clone().sub(p).normalize();
    const a = new T.Vector3().crossVectors(direction, new T.Vector3(0, 1, 0)).normalize();
    const b = new T.Vector3().crossVectors(direction, a);
    frame.grid(10, 1, (s, t) => {
      const pos = p
        .clone()
        .lerp(q, t)
        .addScaledVector(a, cos(2 * PI * s) * radius)
        .addScaledVector(b, sin(2 * PI * s) * radius);
      return [pos.x, pos.y, pos.z, black];
    });
  }
  for (const side of [-1, 1]) {
    frame.grid(
      78,
      10,
      (s, t) => {
        const u = PI * 2 * s,
          v = PI * 2 * t;
        const radius = 0.115 + 0.12 * ramp(sin(u), 0, 1);
        const x = side * (3.66 + bend(cos(u), 0.54) * (2.86 + radius * cos(v)) + 0.28 * sin(u));
        const y = 13.31 + bend(sin(u), 0.54) * (2.22 + radius * cos(v));
        return [x, y, 10.1 - 0.028 * x * x + radius * sin(v), black];
      },
      side < 0,
    );
    lenses.grid(
      78,
      4,
      (s, t) => {
        const u = 2 * PI * s;
        const x = side * (3.66 + t * (bend(cos(u), 0.54) * 2.86 + 0.28 * sin(u)));
        const y = 13.31 + t * bend(sin(u), 0.54) * 2.22;
        return [x, y, 10.1 - 0.028 * x * x + 0.088 * (1 - t), bone];
      },
      side > 0,
    );
    const outer = new T.Vector3(side * 6.61, 14.55, 8.89);
    const hinge = new T.Vector3(side * 7.48, 14.23, 8.06);
    const ear = new T.Vector3(side * 7.94, 12.37, 0.64);
    line(outer, hinge, 0.27);
    line(hinge, ear, 0.214);
    line(ear, new T.Vector3(7.65 * side, 10.26, -2.16), 0.19);
    frame.oval(6.74 * side, 14.54, 9.04, 0.17, 0.075, 0.06, ash);
  }
  frame.grid(18, 10, (s, t) => {
    const a = 2 * PI * t;
    return [(s - 0.5) * 2.28, 14.65 + 0.35 * sin(s * PI) + 0.26 * sin(a), 10.07 + 0.26 * cos(a), black];
  });
  frame.mesh();
  const lens = lenses.mesh();
  lens.castShadow = false;
  lens.material.transparent = true;
  lens.material.opacity = 0.06;
  lens.material.depthWrite = false;
  lens.material.color.setHex(0x8caac1);
}

export function createLeadHead(parent) {
  const face = patches(parent, 0.67),
    fur = patches(parent, 0.91),
    eyes = patches(parent, 0.32);
  face.grid(164, 158, (u, t) => {
    const a = (u - 0.5) * PI * 2;
    const angle = a - 0.41 * sin(a),
      c = cos(angle);
    const y = (24.29 * (1 - cos(PI * t))) / 2,
      [r, f, b] = crossSection(profile, y);
    const x = r * sin(angle);
    const z = c >= 0 ? front(x, y) : (f + b) / 2 + ((f - b) / 2) * c;
    return [x, y, z, complexion(x, y, abs(angle))];
  });
  for (const side of [-1, 1]) {
    eye(face, eyes, side);
    face.oval(side * 7.62, 9.82, 0.42, 1.16, 2.98, 1.13, skin);
    face.oval(side * 7.94, 10.32, 1.34, 0.59, 1.84, 0.24, rose);
    face.oval(side * 7.84, 9.74, 1.49, 0.3, 0.68, 0.13, crease);
    face.grid(
      21,
      6,
      (u, t) => {
        const x = side * (0.58 + 0.81 * u);
        const y = 9.49 + 0.1 * u + (t - 0.5) * 0.347 * sin(PI * u);
        return [x, y, front(x, y) + 0.059, beard];
      },
      side < 0,
    );
    face.grid(
      54,
      10,
      (u, t) => {
        const s = 2 * u - 1,
          x = 2.64 * s;
        const h = side > 0 ? 0.48 + 0.092 * bell((abs(s) - 0.36) / 0.21, 0) : 0.63;
        const y = 6.97 + 0.061 * s + 0.39 * s * s + side * t * h * (1 - abs(s) ** 2.2);
        const tint = lips
          .clone()
          .lerp(crease, side > 0 ? 0.21 : 0)
          .lerp(beard, 0.88 * (1 - t) ** 6);
        return [x, y, front(x, y) + 0.061 + 0.29 * (1 - s * s) * (1 - t + 0.73 * sin(PI * t)), tint];
      },
      side < 0,
    );
  }
  hairStrands(fur);
  face.mesh();
  fur.mesh();
  glasses(parent);
  const lids = eyes.mesh();
  lids.position.y = 13.67;
  return function blink(seconds) {
    const elapsed = abs(((seconds + 1.65) % 4.41) - 2.35);
    lids.scale.y = 0.052 + 0.948 * ramp(elapsed, 0, 0.108);
  };
}
