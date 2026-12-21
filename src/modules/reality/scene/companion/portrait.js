import { crossSection, patches } from "./sculpt.js";
import * as T from "three/webgpu";

// Anatomical cross-sections in the same centimetre space as the hair and neck.
// Ring columns: height above chin, half-width, front, back.
const rings = [
  [0, 0.04, 6.58, 6.53],
  [0.19, 1.53, 7.52, 4.7],
  [0.65, 2.72, 8.01, 1.9],
  [1.36, 3.91, 8.24, -1],
  [2.45, 4.99, 8.19, -3.9],
  [3.68, 5.98, 8.24, -5.8],
  [5.2, 6.78, 8.29, -7.8],
  [7.6, 7.49, 8.49, -9.11],
  [9.6, 7.67, 8.36, -9.53],
  [11.7, 7.63, 8.61, -9.53],
  [14.6, 7.51, 8.52, -9.24],
  [17.9, 6.98, 7.42, -8.24],
  [20, 5.38, 5.54, -6.9],
  [21.5, 3.32, 3.22, -4.46],
  [22.34, 0.02, -0.52, -0.57],
];
const section = (y) => crossSection(rings, y);

const { sin, cos, PI, exp, abs, hypot, atan2, max } = Math;
const bell = (x, y) => exp(-(x * x + y * y));
const smile = (u) => 4.16 + 0.55 * u * u + 0.04 * cos(PI * 2 * u) - 0.065 * abs(u) ** 7 + 0.028 * u;
function relief(x, y) {
  const a = abs(x),
    h = (y - 4.25) / 1.7;
  const brows = 0.33 * bell((a - 3) / 2.9, (y - 12.33) / 0.92);
  const sockets = 0.79 * bell((a - 3.18) / 2.21, (y - 10.62) / 1.29);
  const cheeks = 0.41 * bell((a - 4.2) / 2.1, (y - 8.09) / 1.53);
  const bridge = 1.22 * bell(x / 0.93, (y - 9.09) / 2.26);
  const nose =
    1.27 * bell(x / 1.03, (y - 7.21) / 0.94) +
    0.68 * bell((a - 1.05) / 0.58, (y - 6.9) / 0.54) -
    0.18 * bell((a - 0.83) / 0.33, (y - 6.65) / 0.22);
  const muzzle =
    0.56 * bell(x / 2.55, h) +
    0.12 * bell((a - 0.37) / 0.25, (y - 5.66) / 0.73) -
    0.23 * bell((a - 2.65) / 0.53, (y - 4.51) / 0.52) -
    0.18 * bell(x / 1.44, (y - 2.95) / 0.4);
  return brows - sockets + cheeks + bridge + nose + muzzle;
}
function front(x, y) {
  const [r, f, b] = section(y);
  const w = max(0, 1 - (x / r) ** 2);
  return (f + b) / 2 + ((f - b) / 2) * w ** 0.39 + relief(x, y) * w;
}

const skin = new T.Color(0xe4a486),
  rouge = new T.Color(0xd56360);
const shadow = new T.Color(0x753835),
  cream = new T.Color(0xffcca6);
const liner = new T.Color(0x21161c),
  brow = new T.Color(0x754d37);
const white = new T.Color(0xfff5ed),
  iris = new T.Color(0x6aa5bc);
const pupil = new T.Color(0x151a21),
  rim = new T.Color(0x283c46);
const rose = new T.Color(0xbf6667),
  cherry = new T.Color(0x773231);
const gloss = new T.Color(0xffbeb6);
function skinColor(x, y) {
  const a = abs(x);
  return skin
    .clone()
    .lerp(rouge, 0.42 * bell((a - 4.37) / 2.11, (y - 8.16) / 1.21) + 0.18 * bell(x / 1.54, (y - 7.4) / 1.14))
    .lerp(
      shadow,
      0.48 * bell((a - 3.56) / 2.32, (y - 11.02) / 0.76) +
        0.27 * bell((a - 2.71) / 0.55, (y - 4.51) / 0.55) +
        0.31 * bell(x / 1.25, (y - 6.43) / 0.29),
    )
    .lerp(cream, 0.16 * bell((a - 2.9) / 1.38, (y - 9.24) / 0.56));
}

function sculptEyes(eyes, face, side) {
  const flipped = side === -1;
  const arch = (u) => max(0, sin(PI * u)) ** 0.79;
  const base = (u) => 10.09 + u * 0.31;
  const upper = (u) => base(u) + 0.77 * arch(u) * (1.2 - 0.43 * u);
  const lower = (u) => base(u) - 0.39 * arch(u);
  const x = (u) => side * (1.43 + u * 3.57);
  const eye = (u, y, z, color) => [x(u), y - 10.28, front(x(u), y) + z, color];

  eyes.grid(
    84,
    30,
    (u, t) => {
      const y = lower(u) * (1 - t) + upper(u) * t;
      const dx = x(u) - side * 3.17,
        dy = y - 10.36,
        r = hypot(dx, dy);
      const spoke = sin(atan2(dy, dx) * 41) + 0.57 * sin(atan2(dy, dx) * 67);
      const shade = 0.62 + 0.22 * arch(u) - 0.31 * t ** 3;
      let color = white.clone();
      if (r < 0.765) {
        color = iris.clone().multiplyScalar(0.85 + 0.13 * spoke - 0.45 * dy);
        color.lerp(rim, T.MathUtils.smoothstep(r, 0.57, 0.76));
        color.lerp(pupil, 1 - T.MathUtils.smoothstep(r, 0.35, 0.405));
      }
      color.multiplyScalar(shade);
      color.lerp(
        white,
        0.96 * bell((dx + 0.218) / 0.134, (dy - 0.241) / 0.135) +
          0.89 * bell((dx - 0.211) / 0.08, (dy + 0.174) / 0.077),
      );
      return eye(u, y, 0.045 + 0.212 * arch(u) * 4 * t * (1 - t), color);
    },
    flipped,
  );

  face.grid(
    40,
    6,
    (u, t) => {
      const y = upper(u) + (0.09 + 0.47 * t) * arch(u);
      return [
        x(u),
        y,
        front(x(u), y) + 0.026 + 0.099 * sin(PI * t) * arch(u),
        skinColor(x(u), y)
          .lerp(cream, 0.32 * arch(u))
          .lerp(shadow, 0.37 * t ** 6),
      ];
    },
    flipped,
  );
  // Dark upper lash line with a swept wing, and a finer lower rim.
  eyes.grid(
    52,
    4,
    (u, t) => {
      const wing = max(0, (u - 0.84) / 0.16);
      const w = Math.min(1, u / 0.84);
      const y = upper(w) + wing * 0.55 + (t - 0.2) * (0.039 + 0.21 * w) * (1 - wing);
      return eye(u / 0.84, y, 0.083 + 0.055 * sin(t * PI), liner);
    },
    flipped,
  );
  eyes.grid(
    45,
    3,
    (u, t) => eye(u, lower(u) + (t - 0.65) * (0.042 + 0.036 * u), 0.073, shadow.clone().lerp(liner, u ** 2)),
    flipped,
  );
  for (let i = 0; i < 8; i++) {
    const start = 0.57 + i * 0.053;
    eyes.grid(
      2,
      5,
      (u, t) => {
        const at = start + 0.018 * (u - 0.5) * (1 - t) + t * (0.044 + i * 0.007);
        return eye(at, upper(start) + 0.11 + t * 0.25, 0.12 + t * 0.126, liner);
      },
      flipped,
    );
  }
  face.grid(
    42,
    6,
    (u, t) => {
      const a = side * (1.49 + u * 4.15);
      const y = 11.92 + 0.64 * sin(PI * u * 0.875) + (t - 0.5) * (0.43 - 0.42 * u ** 2);
      return [
        a,
        y,
        front(a, y) + 0.025 + 0.014 * sin(t * PI),
        brow.clone().lerp(skin, 0.25 * (1 - u) ** 8 + 0.16 * t ** 4),
      ];
    },
    flipped,
  );
}

export function createHead(parent) {
  const face = patches(parent, 0.72),
    detail = patches(parent, 0.36),
    eyes = patches(parent, 0.31);
  face.grid(150, 136, (u, t) => {
    const a = (u - 0.5) * 2 * PI,
      angle = a - 0.5 * sin(a);
    const y = 22.34 * t,
      [r, f, b] = section(y);
    const x = r * sin(angle),
      c = cos(angle);
    const z = c >= 0 ? front(x, y) : (f + b) / 2 + ((f - b) / 2) * c;
    return [x, y, z, c >= 0 ? skinColor(x, y) : skin];
  });
  for (const side of [-1, 1]) {
    sculptEyes(eyes, face, side);
    face.oval(6.99 * side, 7.19, 0.94, 0.99, 2.54, 1.02, skin);
    detail.oval(7 * side, 4.97, 1.66, 0.43, 0.62, 0.39, new T.Color(0xfec97c));
    detail.oval(7 * side, 4.84, 1.95, 0.34, 0.4, 0.22, white);
    face.grid(
      16,
      4,
      (u, t) => {
        const x = side * (0.5 + u * 0.59),
          y = 6.62 + u * 0.08 + (t - 0.5) * 0.18 * sin(PI * u);
        return [x, y, front(x, y) + 0.044, shadow];
      },
      side < 0,
    );
  }
  detail.oval(-1.24, 7.29, front(-1.24, 7.29) + 0.052, 0.124, 0.124, 0.124, white);
  for (const direction of [-1, 1]) {
    detail.grid(
      62,
      12,
      (s, t) => {
        const u = 2 * s - 1,
          a = abs(u),
          x = 2.61 * u;
        const height =
          direction > 0 ? (0.55 + 0.15 * bell((a - 0.27) / 0.2, 0)) * (1 - a ** 1.63) : 0.75 * (1 - a ** 2.04);
        const y = smile(u) + direction * t * height;
        const z = (0.24 * (1 - t) + 0.17 * sin(t * PI)) * (1 - a * a);
        const color = rose.clone().lerp(cherry, (1 - t) ** 8 + (direction > 0 ? 0.17 * t : 0));
        if (direction < 0) color.lerp(gloss, 0.52 * bell((x + 0.31) / 1.15, (t - 0.53) / 0.21));
        return [x, y, front(x, y) + z + 0.035, color];
      },
      direction < 0,
    );
  }
  face.mesh();
  detail.mesh();
  const lids = eyes.mesh();
  lids.position.y = 10.28;
  return function blink(seconds) {
    const elapsed = abs(((seconds + 1.45) % 4.88) - 2.92);
    lids.scale.y = 0.046 + 0.954 * T.MathUtils.smoothstep(elapsed, 0.01, 0.115);
  };
}
