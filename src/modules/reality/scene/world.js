import * as T from "three/webgpu";
import {
  Fn,
  vec2,
  vec3,
  texture,
  cameraPosition,
  positionWorld,
  smoothstep,
  mix,
  atan,
  asin,
  max,
  dot,
  normalize,
} from "three/tsl";
import dusk from "../assets/dusk.webp";

export const vec = (x = 0, y = 0, z = 0) => new T.Vector3(x, y, z);
export const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(x, b));
export function rng(seed) {
  return () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
}

export async function loadMaterials(skyOnly = false) {
  const loader = new T.TextureLoader();
  const files = { dusk };
  return Object.fromEntries(
    await Promise.all(
      Object.entries(files).map(async ([key, src]) => {
        const map = await loader.loadAsync(src);
        if (key !== "ribs" && key !== "cracks") map.colorSpace = T.SRGBColorSpace;
        map.wrapS = T.RepeatWrapping;
        if (key !== "dusk") map.wrapT = T.RepeatWrapping;
        map.anisotropy = 4;
        return [key, map];
      }),
    ),
  );
}

// Only the upper hemisphere of the panorama is stored. Reconstruct a bright
// disk at the measured horizon. The atmosphere is sampled by all nine views.
export function createSky(time, maps) {
  const dome = new T.MeshBasicNodeMaterial({ side: T.BackSide, depthWrite: false });
  dome.colorNode = Fn(() => {
    const dir = normalize(positionWorld.sub(cameraPosition));
    const h = dir.y.max(0);
    const u = atan(dir.x, dir.z.negate()).mul(0.15915494).add(0.639);
    const v = asin(h.min(0.99999)).mul(0.63661977);
    const uv = vec2(u.add(time.mul(0.00036).sin().mul(0.12)), v);
    const sky = texture(maps.dusk, uv).rgb;
    const sun = max(0, dot(dir, normalize(vec3(-0.1, 0.106, -1))));
    const altitude = smoothstep(0.061, 0.248, h);
    const daylight = sky.pow(1.43).mul(vec3(0.7, 0.53, 0.56));
    const zenith = vec3(0.001, 0.005, 0.018).add(sky.pow(2.1).mul(vec3(0.028, 0.053, 0.115)));
    const gradient = mix(daylight, zenith, altitude);
    const horizon = mix(vec3(0.063, 0.128, 0.218), vec3(0.89, 0.36, 0.127), sun.pow(17));
    const dawn = mix(horizon, gradient, smoothstep(0.035, 0.163, h));
    return dawn.add(
      vec3(1, 0.53, 0.17).mul(sun.pow(140).mul(0.27).add(sun.pow(1500).mul(0.63)).add(sun.pow(46000).mul(7))),
    );
  })();
  const sky = new T.Mesh(new T.SphereGeometry(175, 48, 24), dome);
  sky.renderOrder = -100;
  // A sparse shell of real triangles keeps stars subpixel and round on both
  // APIs (hardware WebGPU point primitives have a fixed one-pixel size).
  const rand = rng(910),
    stars = [],
    colors = [];
  for (let i = 0; i < 7600; i++) {
    const a = rand() * Math.PI * 2,
      y = 0.158 + 0.842 * rand(),
      r = Math.sqrt(1 - y * y);
    const p = vec(r * Math.sin(a), y, r * Math.cos(a)).multiplyScalar(142);
    const x = vec(Math.cos(a), 0, -Math.sin(a)),
      z = vec().crossVectors(x, p).normalize();
    const size = 0.035 + 0.13 * rand() ** 6,
      lum = (0.12 + 0.83 * rand() ** 4) * clamp((y - 0.158) * 5);
    const red = 0.75 + 0.42 * rand();
    for (let j = 0; j < 3; j++) {
      const t = (j * 2 * Math.PI) / 3;
      stars.push(
        ...p
          .clone()
          .addScaledVector(x, Math.cos(t) * size)
          .addScaledVector(z, Math.sin(t) * size),
      );
      colors.push(red * lum, lum, lum * (2 - red));
    }
  }
  const field = new T.BufferGeometry();
  field.setAttribute("position", new T.Float32BufferAttribute(stars, 3));
  field.setAttribute("color", new T.Float32BufferAttribute(colors, 3));
  field.computeVertexNormals();
  const points = new T.Mesh(
    field,
    new T.MeshBasicMaterial({
      vertexColors: true,
      side: T.DoubleSide,
      depthWrite: false,
      blending: T.AdditiveBlending,
      transparent: true,
    }),
  );
  points.renderOrder = -90;
  sky.add(points);
  return sky;
}
