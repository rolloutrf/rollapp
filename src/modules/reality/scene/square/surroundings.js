import * as T from "three/webgpu";
import { atelier } from "./atelier.js";

const stone = 0xf4e5cf,
  bronze = 0x28434a,
  gilt = 0xe3ae51;
const greens = [0x80a45d, 0x798e45, 0x679044, 0x566e3e, 0x8d9948, 0x90974d];
const paint = [0xe6b574, 0xeccf9d, 0xe5c09f, 0xcd9684, 0xacc9bd, 0xabe0cf, 0xe7cfbc];
const slate = [0x718784, 0x768386, 0x886a60];

export function surroundings(group, rand, horizon = false) {
  const { box, part, commit } = atelier(group);
  const pick = (a) => a[Math.floor(rand() * a.length)];
  function facade(x, z, yaw, w, h, depth, tint, detail = 0) {
    const s = Math.sin(yaw),
      c = Math.cos(yaw);
    const local = (u, y, v, a, b, d, color, angle = 0) =>
      box(x + c * u + s * v, y, z - s * u + c * v, a, b, d, color, yaw, angle);
    local(0, h / 2, -depth / 2, w, h, depth, tint);
    local(0, 0.57, 0.05, w, 1.14, 0.32, 0xb0a397);
    const roof = pick(slate);
    local(0, h - 0.41, -depth / 2, w + 0.3, 0.79, depth + 0.5, stone);
    part("roof", x - (s * depth) / 2, h + 1.33, z - (c * depth) / 2, w * 0.712, 2.68, depth * 0.72, roof, yaw);
    local(0, h - 1.42, 0.09, w, 0.21, 0.48, stone);
    for (let i = 0; i < w / 15; i++) local(14 * i - w / 2 + 6, h + 2.35, -depth * 0.37, 0.95, 2.5, 1.3, 0x8b8068);
    const bays = Math.max(4, Math.floor(w / 4.26));
    const stories = Math.max(3, Math.round(h / 5.5));
    const step = w / bays;
    const floor = (h - 2) / stories;
    for (let j = 0; j < stories; j++) {
      const y = 1 + floor * (j + 0.5);
      if (j && detail) local(0, y - floor * 0.5, 0.17, w, 0.26, 0.53, stone);
      for (let i = 0; i < bays; i++) {
        const u = step * (i + 0.5) - w / 2;
        const glass = rand() < 0.31 ? 0xc78d56 : pick([0x34515a, 0x425c68, 0x596c72, 0x577380]);
        if (detail) {
          local(u, y, 0.09, 2, floor * 0.69, 0.24, stone);
          local(u, y - floor * 0.35, 0.21, 2.23, 0.18, 0.51, stone);
          local(u, y, 0.29, 0.093, floor * 0.64, 0.12, 0xe4d8c5);
          local(u, y + floor * 0.1, 0.29, 1.64, 0.1, 0.12, 0xe4d8c5);
        }
        local(u, y, 0.21, 1.63, floor * 0.6, 0.09, glass);
        if (detail === 2 && j === 0) {
          const shaft = step * (i + 1) - w / 2;
          local(shaft, h / 2, 0.46, 0.75, h - 1.7, 0.98, stone);
          local(shaft, h - 1.74, 0.46, 1.46, 0.7, 1.3, stone);
          local(shaft, 1.25, 0.46, 1.2, 0.95, 1.3, stone);
        }
      }
    }
  }
  const half = Math.PI * 0.5;
  // Guard Corps, Small Hermitage, Admiralty and the frontages on either
  // side of the General Staff. Distant blocks fade into the scene's fog.
  facade(120, -40, -half, 119, 20, 42, 0xecd2a1, 2);
  facade(127, -189, -half, 177, 21, 28, 0xe6c17c, 1);
  facade(181, -103, 0, 114, 22, 36, 0xa9c9b7, 1);
  facade(-175, 120, Math.PI, 179, 21.5, 35, 0xf5cc87, 2);
  facade(-429, -97, 0, 359, 18.8, 29, 0xf8d28b, 1);
  facade(-238, -188, half, 210, 18.8, 26, 0xe5c796, 2);
  for (let j = 0; j < 3; j++) {
    for (let i = 0; i < 16; i++) {
      const w = 63;
      const row = 221 + j * 95;
      const cross = (i - 7.5) * 66;
      const h = 14 + rand() * 15;
      facade(cross, row, Math.PI, w, h, 40, pick(paint));
      if (cross < 180 && cross > -303) {
        facade(row, cross, -half, w, h, 57, pick(paint));
        if (cross > 0) facade(-row - 133, cross, half, w, h, 57, pick(paint));
      }
    }
  }

  // Embankment and the Neva behind the northern façade.
  box(0, -0.97, -574, 1800, 1, 520, 0x538c9f);
  box(0, 0.31, -313, 1800, 1.1, 1.6, 0x898783);
  box(0, 0.055, -298, 1800, 0.16, 24, 0x757b82);
  for (let i = 0; i < 112; i++) box(550 - i * 10, 0.16, -298, 4.5, 0.08, 0.19, 0xd5d6c8);
  box(-175, 0.054, -65, 25, 0.15, 484, 0x777b7c);
  box(-175, 0.054, -501, 28, 0.15, 395, 0x717977);
  for (let i = 0; i < 63; i++) {
    box(-175, 0.16, 126 - i * 10, 0.18, 0.07, 4.5, 0xd5d6c8);
    box(-182, 0.16, 126 - i * 10, 0.18, 0.07, 4.5, 0xd5d6c8);
    box(-168, 0.16, 126 - i * 10, 0.18, 0.07, 4.5, 0xd5d6c8);
  }
  function lamp(x, z) {
    const near = Math.hypot(x, z) < 50;
    const steel = 0x24373a;
    const shaft = (y, r, h, tint) => part("drum", x, y, z, r, h, r, tint);
    box(x, 0.092, z, 1.03, 0.184, 1.03, 0x756662);
    shaft(0.24, 0.46, 0.16, steel);
    shaft(0.38, 0.367, 0.16, bronze);
    shaft(0.8, 0.255, 0.91, steel);
    shaft(3.24, 0.106, 4.56, bronze);
    for (const [y, r] of [
      [0.51, 0.32],
      [1.15, 0.297],
      [1.29, 0.25],
      [4.05, 0.16],
      [4.37, 0.18],
      [5.28, 0.17],
    ]) {
      shaft(y, r, 0.099, steel);
      if (near) shaft(y + 0.076, r * 0.91, 0.05, gilt);
    }
    for (let n = -1; n <= 1; n++) {
      const u = x + n * 0.91,
        y = n ? 5.47 : 6.14;
      if (n) {
        box(x + n * 0.45, 4.66, z, 1.17, 0.089, 0.1, bronze, 0, 0.69 * n);
        if (near) {
          // Curled ironwork beneath the two side arms.
          for (let i = 0; i < 14; i++) {
            const a = i * 0.405;
            box(
              x + n * (0.47 + 0.281 * Math.sin(a)),
              4.81 + 0.28 * Math.cos(a),
              z,
              0.138,
              0.051,
              0.056,
              steel,
              0,
              -n * a,
            );
          }
          part("leaf", x + n * 0.47, 4.81, z, 0.068, 0.088, 0.058, gilt);
        }
      }
      box(u, y - 0.44, z, 0.51, 0.096, 0.51, steel);
      box(u, y, z, 0.434, 0.794, 0.434, 0xffdf9c);
      box(u, y + 0.43, z, 0.622, 0.092, 0.622, steel);
      part("roof", u, y + 0.58, z, 0.437, 0.231, 0.437, bronze);
      part("cone", u, y + 0.78, z, 0.131, 0.27, 0.131, gilt);
      if (near) {
        box(u, y + 0.35, z, 0.525, 0.045, 0.525, bronze);
        box(u, y - 0.34, z, 0.525, 0.04, 0.525, bronze);
        box(u, y + 0.49, z, 0.57, 0.043, 0.57, gilt);
        for (const sx of [-1, 1])
          for (const sz of [-1, 1]) box(u + 0.217 * sx, y, z + 0.217 * sz, 0.05, 0.84, 0.05, steel);
      }
    }
  }
  if (!horizon)
    for (let i = 0; i < 8; i++) {
      const a = ((i + 0.5) * Math.PI) / 4;
      lamp(40 * Math.sin(a), 40 * Math.cos(a));
    }
  for (let i = -4; i <= 4; i++)
    if (i) {
      lamp(i * 23, -86);
      lamp(102, i * 20 - 10);
      lamp(-133, i * 24 + 10);
    }
  for (const dir of [-1, 1])
    for (let j = 0; j < 4; j++) {
      const a = 0.31 + j * 0.29;
      lamp(dir * (9 + 76 * Math.sin(a)), 36 + 76 * Math.cos(a));
    }
  // Box hedges and linden avenues along the Admiralty Garden.
  function tree(x, z, size) {
    part("drum", x, size * 0.22, z, size * 0.032, size * 0.47, size * 0.032, 0x5f4734);
    for (let i = 0; i < 5; i++) {
      const a = (i + rand() * 0.5) * half;
      const d = i === 4 ? 0 : size * 0.17;
      const r = size * (0.195 + rand() * 0.087);
      part(
        "leaf",
        x + d * Math.cos(a),
        size * (i === 4 ? 0.83 : 0.64),
        z + d * Math.sin(a),
        r,
        r * 1.24,
        r,
        pick(greens),
        a,
        rand() - 0.5,
      );
    }
  }
  for (let row = 0; row < 3; row++) {
    const x = row === 0 ? -146 : row === 1 ? -207 : -312;
    const width = row === 0 ? 19 : row === 1 ? 24 : 155;
    const depth = row === 2 ? 81 : 88;
    const start = row === 2 ? -36 : -210;
    for (let k = 0; k < 3; k++) {
      const z = start + k * (depth + 12);
      box(x, 0.11, z, width + 0.73, 0.22, depth + 0.73, 0xb5ae9d);
      box(x, 0.2, z, width, 0.29, depth, 0x75964c);
      for (const d of [-1, 1]) {
        box(x + d * (width / 2 - 0.5), 0.53, z, 0.66, 0.81, depth - 0.2, 0x416b3c);
        box(x, 0.53, z + d * (depth / 2 - 0.5), width - 0.2, 0.81, 0.66, 0x47763e);
      }
      for (let i = 0; i < Math.floor(depth / 10); i++) {
        for (let j = 0; j < Math.floor(width / 13); j++)
          tree(x - width / 2 + 9 + j * 13 + rand() * 2, z - depth / 2 + 6 + i * 10 + rand() * 1.2, 8 + rand() * 5);
      }
    }
  }
  commit();
}
