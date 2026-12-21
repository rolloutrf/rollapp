import * as T from "three/webgpu";

// A repeating 10.24 m patch. The second texture carries bevel height in
// red and wet-stone roughness in green, with no second UV set or atlas.
function cobbles(rand) {
  const size = 1024;
  const paint = new Uint8ClampedArray(size * size * 4);
  const relief = new Uint8ClampedArray(paint.length);
  const wave = Float32Array.from({ length: size }, (_, i) => Math.sin((i * Math.PI * 2) / size));
  const vein = (i) => wave[i & (size - 1)];
  for (let row = 0; row < 64; row++) {
    for (let col = 0; col < 32; col++) {
      const tone = 130 + rand() * 53;
      const warmth = rand() * 15 - 7;
      const height = rand() * 24;
      const polish = rand() * 61;
      const shear = (rand() - 0.5) * 0.07;
      for (let j = 0; j < 16; j++) {
        for (let i = 0; i < 32; i++) {
          const x = (col * 32 + (row % 2) * 16 + i) % size,
            y = row * 16 + j;
          const offset = 4 * (x + y * size);
          const minerals = rand() - 0.5;
          const dx = Math.abs(i - 15.5 + shear * (j - 7.5));
          const dy = Math.abs(j - 7.5 + shear * (i - 15.5) * 0.39);
          const chip = rand() < 0.064 ? rand() * 1.63 : 0;
          const edge = Math.min(16 - dx, 8 - dy, (23 - dx - dy) * 0.71) - chip + minerals * 0.57;
          const bevel = Math.min(1, Math.max(0, (edge - 0.15) * 0.51));
          const cloud = vein(3 * x + y) + vein(2 * y - x) + vein(9 * x + 7 * y) * 0.32;
          const grain = minerals * 41 + cloud * 6 + vein(42 * x + 19 * y) * 5;
          const albedo = tone * (0.57 + 0.43 * bevel) + grain;
          paint[offset] = albedo + warmth;
          paint[offset + 1] = albedo + warmth * 0.42;
          paint[offset + 2] = albedo + 3;
          paint[offset + 3] = 255;
          relief[offset] = 24 + bevel * (156 + height + grain * 0.56);
          relief[offset + 1] = 78 + polish + cloud * 26 + grain * 0.7 + 51 * (1 - bevel);
          relief[offset + 2] = 0;
          relief[offset + 3] = 255;
        }
      }
    }
  }
  const make = (data, space) => {
    const texture = new T.DataTexture(new Uint8Array(data.buffer), size, size);
    texture.colorSpace = space;
    texture.wrapS = texture.wrapT = T.RepeatWrapping;
    texture.minFilter = T.LinearMipmapLinearFilter;
    texture.magFilter = T.LinearFilter;
    texture.generateMipmaps = true;
    texture.anisotropy = 8;
    texture.needsUpdate = true;
    return texture;
  };
  return [make(paint, T.SRGBColorSpace), make(relief, T.NoColorSpace)];
}

export function paving(group, rand) {
  const [stone, relief] = cobbles(rand);
  const material = new T.MeshStandardMaterial({
    map: stone,
    bumpMap: relief,
    bumpScale: 0.018,
    roughnessMap: relief,
    roughness: 0.74,
    metalness: 0.07,
    vertexColors: true,
  });
  const xyz = [],
    colors = [],
    uv = [],
    indices = [];
  const color = new T.Color();
  function slab(points, tint, level = 0) {
    const start = xyz.length / 3;
    color.set(tint);
    for (const [x, z] of points) {
      xyz.push(x, level, z);
      colors.push(color.r, color.g, color.b);
      uv.push(x / 10.24, -z / 10.24);
    }
    indices.push(start, start + 1, start + 2, start, start + 2, start + 3);
  }
  function band(radius, width, tint, level) {
    const angular = Math.PI / 160;
    for (let i = 0; i < 320; i++) {
      const a = angular * i,
        b = a + angular;
      const p = (r, t) => [Math.sin(t) * r, Math.cos(t) * r];
      slab([p(radius, a), p(radius + width, a), p(radius + width, b), p(radius, b)], tint, level);
    }
  }
  function path(angle, start, end, width, offset, tint, level) {
    const c = Math.cos(angle),
      s = Math.sin(angle);
    const p = (x, z) => [(x + offset) * c + z * s, z * c - (x + offset) * s];
    slab([p(-width, start), p(-width, end), p(width, end), p(width, start)], tint, level);
  }
  slab(
    [
      [-900, -315],
      [-900, 900],
      [900, 900],
      [900, -315],
    ],
    0xdcdadd,
  );
  const dark = 0x746964,
    trim = 0xf6e7d9;
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4;
    const length = [123, 131, 113, 158, 106, 158, 149, 126][i];
    path(a, 9.5, length, 0.64, 0, dark, 0.008);
    for (const dir of [-1, 1]) {
      path(a, 9.5, length, 0.19, dir * 0.89, trim, 0.008);
      path(a, 9.5, length, 0.095, dir * 1.16, dark, 0.008);
    }
    path(a, 12.4, length, 0.12, 0, 0xb1a29b, 0.015);
  }
  for (const [radius, width, tint] of [
    [13.5, 0.6, dark],
    [14.25, 0.26, trim],
    [14.65, 0.17, dark],
    [33.5, 0.2, dark],
    [33.7, 0.35, trim],
    [34.05, 0.66, dark],
    [34.71, 1.48, 0xc0ad9b],
    [36.2, 0.66, dark],
    [36.86, 0.35, trim],
    [37.21, 0.2, dark],
    [72, 0.44, dark],
    [72.44, 0.38, trim],
    [72.82, 0.19, dark],
  ])
    band(radius, width, tint, 0.023);
  for (let i = 0; i < 80; i++) {
    const a = (i * Math.PI) / 40;
    const c = Math.cos(a),
      s = Math.sin(a);
    const p = (x, z) => [x * c + (z + 35.45) * s, (z + 35.45) * c - x * s];
    slab([p(-0.81, 0), p(0, 0.71), p(0.81, 0), p(0, -0.71)], i % 10 ? dark : 0x795337, 0.032);
  }
  const geo = new T.BufferGeometry();
  geo.setAttribute("position", new T.Float32BufferAttribute(xyz, 3));
  geo.setAttribute("color", new T.Float32BufferAttribute(colors, 3));
  geo.setAttribute("uv", new T.Float32BufferAttribute(uv, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  const ground = new T.Mesh(geo, material);
  ground.receiveShadow = true;
  ground.name = "Мощение";
  group.add(ground);
}
