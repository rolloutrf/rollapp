import { atelier } from "./atelier.js";

const aged = 0x426261,
  patina = 0x5e8172,
  bronze = 0x916e45,
  gilt = 0xe1b062;
const ink = 0x23353b,
  pearl = 0xe1d6c2;

// Small-scale trim is in a single static mesh so it can share the same
// shadow and reflection passes as the larger models from the archive.
export function bronzeWork(group) {
  const { part, commit } = atelier(group);
  const tau = Math.PI * 2;
  for (let side = 0; side < 4; side++) {
    const yaw = (side * Math.PI) / 2;
    const s = Math.sin(yaw),
      c = Math.cos(yaw);
    const place = (type, u, y, v, w, h, d, paint, roll = 0, pitch = 0) =>
      part(type, c * u + s * v, y, c * v - s * u, w, h, d, paint, yaw, roll, pitch);
    const strip = (...args) => place("box", ...args);
    const jewel = (...args) => place("leaf", ...args);
    for (const dir of [-1, 1]) {
      // Bronze frames and rosettes inset in the granite pedestal.
      strip(0, 5.02 + dir * 2.13, 4.34, 7.32, 0.09, 0.11, bronze);
      strip(dir * 3.58, 5.02, 4.34, 0.094, 4.28, 0.11, bronze);
      strip(0, 5.02 + dir * 0.9, 4.548, 2.24, 0.056, 0.075, gilt);
      strip(dir * 1.09, 5.02, 4.548, 0.048, 1.76, 0.075, gilt);
      for (const corner of [-1, 1]) {
        jewel(dir * 3.31, 5.02 + corner * 1.86, 4.44, 0.124, 0.127, 0.105, gilt);
        jewel(dir * 0.946, 5.02 + corner * 0.745, 4.56, 0.055, 0.055, 0.053, bronze);
      }
      for (let j = 0; j < 13; j++) {
        const a = j * 0.22;
        jewel(
          dir * 0.76 * Math.sin(a),
          5.02 - 0.693 * Math.cos(a),
          4.562,
          0.069,
          0.154,
          0.041,
          j % 2 ? gilt : bronze,
          dir * (a - 0.68),
        );
      }
      strip(dir * 0.141, 5.045, 4.54, 0.068, 0.637, 0.042, gilt, dir * 0.38);
      strip(dir * 0.252, 4.752, 4.54, 0.18, 0.051, 0.042, gilt);
      // Layered feathers, folds of fabric and diadem on the bronze relief.
      const centre = dir * 1.76;
      for (let feather = 0; feather < 6; feather++) {
        const rise = 1.24 - feather * 0.39;
        const span = Math.hypot(1.42, rise);
        const angle = -dir * Math.atan2(1.42, rise);
        jewel(centre + dir * 0.71, 5.66 + rise * 0.5, 4.577, 0.136, span * 0.52, 0.072, aged, angle);
        strip(centre + dir * 0.73, 5.66 + rise * 0.5, 4.643, 0.025, span * 0.85, 0.027, bronze, angle);
        jewel(centre + dir * 0.395, 5.66 + rise * 0.37, 4.703, 0.113, span * 0.27, 0.06, patina, angle);
      }
      jewel(centre, 5.15, 4.731, 0.362, 0.55, 0.13, aged);
      for (let fold = -2; fold <= 2; fold++) {
        jewel(centre + fold * 0.122, 4.57, 4.706, 0.11, 0.651, 0.09, fold % 2 ? aged : patina, fold * 0.116);
      }
      jewel(centre, 5.041, 4.84, 0.316, 0.067, 0.039, bronze);
      jewel(centre, 5.724, 4.717, 0.278, 0.42, 0.116, aged);
      jewel(centre, 6.163, 4.721, 0.216, 0.221, 0.118, patina);
      jewel(centre - dir * 0.101, 6.171, 4.833, 0.071, 0.078, 0.057, aged);
      jewel(centre, 4.014, 4.705, 0.312, 0.071, 0.089, bronze);
      jewel(centre, 6.35, 4.704, 0.286, 0.146, 0.117, aged);
      jewel(centre, 6.294, 4.79, 0.292, 0.044, 0.09, bronze);
      jewel(centre - dir * 0.265, 5.76, 4.787, 0.366, 0.11, 0.114, patina, dir * 0.06);
      jewel(centre - dir * 0.646, 5.77, 4.758, 0.102, 0.13, 0.115, aged);
      // Scalloped garlands and reliefs around the winged figures.
      for (let j = 0; j < 16; j++) {
        const a = (Math.PI * j) / 15;
        jewel(
          dir * (1.18 + j * 0.139),
          3.76 - 0.55 * Math.sin(a),
          4.509,
          0.115,
          0.146,
          0.082,
          j % 2 ? aged : patina,
          dir * (a - 0.8),
        );
      }
      for (let j = 0; j < 8; j++) {
        const u = dir * (0.3 + j * 0.407);
        strip(u, 7.8, 4.475, 0.21, 0.174, 0.1, bronze);
        strip(u, 2.263, 4.48, 0.19, 0.15, 0.07, aged);
      }
    }
    strip(0, 4.99, 4.56, 0.344, 0.045, 0.043, gilt);
    for (let j = 0; j < 10; j++) {
      const u = (j - 5) * 2;
      strip(u, 1.66, 10, 0.417, 0.087, 0.418, bronze);
      strip(u, 1.74, 10, 0.33, 0.09, 0.33, aged);
      jewel(u, 2.078, 10, 0.087, 0.144, 0.087, gilt);
      for (const dir of [-1, 1]) {
        strip(u + 1, 0.97, 10.082, 0.093, 1.19, 0.082, bronze, dir * 0.87);
        strip(u + 1, 0.97, 10.102, 0.062, 0.53, 0.071, gilt, dir * 0.65);
      }
      jewel(u + 1, 0.97, 10.165, 0.121, 0.121, 0.068, bronze);
    }
  }
  for (let i = 0; i < 40; i++) {
    const a = (tau * i) / 40;
    for (const [y, r] of [
      [9.908, 2.914],
      [37.99, 2.225],
    ]) {
      part("leaf", r * Math.sin(a), y, r * Math.cos(a), 0.091, 0.086, 0.103, bronze, a);
    }
  }

  // Curls and carved dentils on the southern front of the Winter Palace.
  function cornice(center, z, width, bays, gate = false) {
    const dx = width / bays;
    const x0 = 6.24 + center - width / 2;
    for (let i = 0; i < bays; i++) {
      const x = x0 + (i + 0.5) * dx;
      for (let j = 0; j < 8; j++) {
        const u = x + dx * ((j + 0.5) / 8 - 0.5);
        part("box", u, 20.62, z + 0.758, 0.32, 0.384, 0.437, pearl);
      }
      for (const sign of [-1, 1]) {
        for (let j = 0; j < 7; j++) {
          const q = j / 6;
          part(
            "leaf",
            x + sign * (0.37 + q * 0.94),
            13.37 + 0.23 * Math.sin(q * Math.PI),
            z + 0.455,
            0.112,
            0.138,
            0.101,
            j % 2 ? bronze : gilt,
            0,
            sign * (q - 0.43),
          );
        }
      }
      part("leaf", x, 13.405, z + 0.627, 0.15, 0.204, 0.084, gilt);
      if (!gate)
        for (const sign of [-1, 1]) {
          part("box", x + sign * 1.09, 3.4, z + 0.203, 0.073, 3.48, 0.11, pearl);
        }
    }
    for (let i = 0; i <= bays; i++) {
      const x = x0 + i * dx + (i === 0 ? 0.65 : i === bays ? -0.65 : 0);
      for (const y of [6.21, 18.8]) {
        for (const sign of [-1, 1]) {
          part("leaf", x + sign * 0.405, y, z + 1.003, 0.212, 0.212, 0.13, pearl);
          part("leaf", x + sign * 0.405, y, z + 1.107, 0.104, 0.105, 0.065, bronze);
        }
      }
    }
  }
  cornice(0, -108.25, 22.5, 3, true);
  for (const sign of [-1, 1]) {
    cornice(sign * 80, -108.25, 52, 10);
    cornice(sign * 32.625, -114.25, 42.75, 9);
  }
  commit(true);
  const ornament = group.children.at(-1);
  ornament.name = "Бронзовая отделка";
  ornament.material.metalness = 0.19;
  ornament.material.roughness = 0.41;
  ornament.material.emissive.setHex(0x473725);
  ornament.material.emissiveIntensity = 0.33;
}
