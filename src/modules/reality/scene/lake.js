import * as T from "three/webgpu";
import {
  Fn,
  cameraPosition,
  cameraViewMatrix,
  positionWorld,
  float,
  vec2,
  vec3,
  vec4,
  dot,
  length,
  max,
  mix,
  normalize,
  smoothstep,
  screenUV,
  texture,
  uniform,
  sin,
  cos,
} from "three/tsl";

// One tile of short, directional waves. Integer wave numbers close the seams.
// RG stores derivatives of the blue height field, so the facets meet smoothly.
// Reuse it across cameras and frequency bands. Mipmaps suppress distant sparkle.
function windTile() {
  const size = 256,
    waves = 38;
  const field = new Float32Array(size * size * 3);
  const data = new Uint8ClampedArray(size * size * 4);
  const circle = new Float32Array(size);
  for (let i = 0; i < size; i++) circle[i] = Math.sin((i * Math.PI * 2) / size);
  let seed = 4273;
  const random = () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296;
  for (let n = 0; n < waves; n++) {
    const kx = Math.round((random() - 0.5) * 19),
      kz = Math.round(7 + random() ** 2 * 22);
    const phase = Math.floor(random() * size);
    const amplitude = 1 / Math.hypot(kx, kz);
    for (let z = 0, i = 0; z < size; z++) {
      let at = phase + z * kz;
      for (let x = 0; x < size; x++, at += kx) {
        const slope = circle[(at + 64) & 255] * amplitude;
        field[i++] -= kx * slope;
        field[i++] -= kz * slope;
        field[i++] += circle[at & 255] * amplitude;
      }
    }
  }
  // The spare channel holds rounded gravel. Generate it on a torus to keep
  // the refracted bed continuous when it is viewed at arm's length.
  const pebbles = Array.from({ length: 16 * 16 }, () => [
    0.2 + random() * 0.6,
    0.2 + random() * 0.6,
    0.38 + random() * 0.37,
    0.4 + random() * 0.6,
  ]);
  function gravel(x, y) {
    let shade = 0;
    const ix = Math.floor(x),
      iy = Math.floor(y);
    for (let i = ix - 1; i <= ix + 1; i++)
      for (let j = iy - 1; j <= iy + 1; j++) {
        const stone = pebbles[(i & 15) + (j & 15) * 16];
        const u = (x - i - stone[0]) / stone[2],
          v = ((y - j - stone[1]) * 1.21) / stone[2];
        const r = u * u + v * v;
        if (r >= 1) continue;
        const light = 0.6 + 0.27 * u - 0.34 * v;
        shade = Math.max(shade, light * stone[3] * Math.min(1, (1 - r) * 4));
      }
    return Math.min(1, 0.04 + shade + random() * 0.12);
  }
  for (let i = 0, j = 0; i < data.length; i += 4) {
    data[i] = 127.5 + field[j++] * 24;
    data[i + 1] = 127.5 + field[j++] * 10;
    data[i + 2] = 127.5 + field[j++] * 114;
    data[i + 3] = gravel(((i / 4) % size) / 16, Math.floor(i / 4 / size) / 16) * 255;
  }
  const tile = new T.DataTexture(new Uint8Array(data.buffer), size, size);
  tile.wrapS = tile.wrapT = T.RepeatWrapping;
  tile.generateMipmaps = true;
  tile.magFilter = T.LinearFilter;
  tile.minFilter = T.LinearMipmapLinearFilter;
  tile.anisotropy = 4;
  tile.needsUpdate = true;
  return tile;
}
const tile = windTile();

export function createLake(time) {
  const mirror = new T.PerspectiveCamera();
  const target = new T.RenderTarget(768, 512, { type: T.HalfFloatType });
  const finger = uniform(new T.Vector2()),
    tap = uniform(new T.Vector3(0, 0, -50));
  const water = new T.MeshBasicNodeMaterial({ fog: false });
  water.colorNode = Fn(() => {
    const p = positionWorld.xz;
    const eye = cameraPosition.sub(positionWorld);
    const v = normalize(eye);
    const distance = length(eye);
    const swell = (q, dx, dz) => texture(tile, q.add(vec2(dx, dz).mul(time))).sub(0.5);
    // Longer waves outrun the short capillaries. Change winding and direction
    // between bands so that close-ups show intersecting crests rather than rows.
    const broad = swell(p.mul(0.102), 0.013, -0.093);
    const cross = swell(p.mul(vec2(0.36, -0.38)).add(broad.rg.mul(0.011)), 0.037, 0.172);
    const fine = swell(p.mul(0.98).add(cross.gr.mul(0.016)), -0.058, -0.318);
    const micro = swell(p.mul(2.91), -0.083, -0.47);
    const wind = broad.b.mul(0.68).add(1.05);
    const toFinger = p.sub(finger),
      radius = length(toFinger);
    const toTap = p.sub(tap.xy),
      age = time.sub(tap.z);
    const front = length(toTap).sub(age.mul(0.86));
    const phaseNoise = cross.b.mul(0.69).add(broad.b.mul(0.91)).add(fine.b.mul(0.38));
    const wavelet = radius.mul(56).sub(time.mul(6.7)).add(phaseNoise);
    const splashPhase = front.mul(43).add(phaseNoise);
    const nearTouch = smoothstep(0.003, 0.042, radius).mul(smoothstep(0.04, 0.65, radius).oneMinus());
    const swellTap = smoothstep(0, 0.12, age)
      .mul(smoothstep(0.43, 2.5, age).oneMinus())
      .mul(smoothstep(0, 0.44, front.abs()).oneMinus());
    const outward = (q) => q.div(max(0.001, length(q)));
    const rings = outward(toFinger)
      .mul(sin(wavelet).mul(nearTouch))
      .add(outward(toTap).mul(sin(splashPhase).mul(swellTap)));
    const island = length(p.mul(vec2(0.67, 1))).sub(0.95);
    // Layout moves both banks symmetrically on narrow screens. Tie the shelf
    // to the existing fingertip anchor instead of hard-coding desktop centres.
    const toBank = vec2(p.x.abs().add(finger.x).sub(0.98), p.y.sub(finger.y).sub(0.53));
    const bank = length(toBank.mul(vec2(0.58, 0.93))).sub(0.52);
    const shelf = bank.min(island);
    const contact = smoothstep(-0.13, 0.33, shelf);
    const shore = smoothstep(0, 1.6, island).oneMinus();
    const wake = sin(island.mul(26).sub(time.mul(2.3)).add(broad.b.mul(2))).mul(shore);
    const calm = smoothstep(0.2, 1.2, radius).mul(0.65).add(0.35);
    const slope = broad.rg
      .mul(0.045)
      .add(cross.rg.mul(vec2(0.055, -0.055)))
      .add(fine.rg.mul(0.043))
      .add(micro.rg.mul(0.028))
      .mul(vec2(0.48, 1))
      .mul(wind)
      .mul(calm)
      .add(outward(p).mul(wake.mul(0.007)))
      .add(rings.mul(0.084));
    const normal = normalize(vec3(slope.x, 1, slope.y));
    const incidence = dot(v, normal).saturate();

    // Mirror camera has reversed handedness. TSL screen UVs and target samples
    // use the same top-left convention on both the WebGPU and WebGL backends.
    const viewSlope = cameraViewMatrix.mul(vec4(slope.x, 0, slope.y, 0));
    const deviation = vec2(viewSlope.x.mul(-0.31), viewSlope.z.mul(0.69).sub(viewSlope.y.mul(0.46))).mul(
      smoothstep(0, 7, distance).mul(0.52).add(0.48),
    );
    const reflectionUV = screenUV
      .flipX()
      .add(deviation.mul(contact.mul(0.87).add(0.13)))
      .clamp(0.001, 0.999);
    const reflection = texture(target.texture, reflectionUV).rgb;

    // Mist over the deep blue water and light scattering off shallow granite.
    const depth = smoothstep(0.05, 1.72, shelf.add(broad.b.mul(0.23)));
    const refraction = p.sub(v.xz.mul(0.29)).add(slope.mul(0.54));
    const refracted = refraction.add(texture(tile, refraction.mul(0.11)).rg.mul(0.1));
    const mineral = texture(tile, refracted.mul(0.71)).ba;
    const silt = texture(tile, refracted.mul(1.41)).a;
    const bottom = mix(vec3(0.012, 0.08, 0.077), vec3(0.002, 0.024, 0.043), depth)
      .mul(mix(mineral.x.mul(0.35).add(mineral.y.mul(0.79)).add(silt.mul(0.32)).add(0.43), float(1), depth))
      .mul(contact.mul(0.61).add(0.39));
    const fresnel = incidence.oneMinus().pow(5).mul(0.93).add(0.07);
    const self = smoothstep(1.4, 3.9, length(cameraPosition.xz.sub(finger)).add(cameraPosition.y.mul(0.81))).oneMinus();
    const reflectivity = mix(fresnel.mul(0.84).add(0.14), float(0.7), self);
    const surface = mix(bottom, reflection.mul(vec3(0.91, 0.971, 0.995)), reflectivity).mul(
      contact.mul(0.36).add(0.64),
    );

    // Narrow moving highlights inside the broader path of the rising sun.
    const sun = normalize(vec3(-0.1, 0.106, -1));
    const rough = normalize(vec3(slope.x.mul(4), 1, slope.y.mul(4)));
    const h = normalize(v.add(sun));
    const spec = dot(h, rough).saturate();
    const shadow = smoothstep(-0.6, 0.2, p.y).mul(smoothstep(0.5, 1.4, p.x.sub(p.y.mul(0.1)).abs()).oneMinus());
    const coarse = smoothstep(0.12, 0.35, broad.r.mul(0.49).add(broad.g).add(cross.b.mul(0.63)));
    const trail = spec
      .pow(56)
      .mul(0.22)
      .add(spec.pow(370).mul(coarse.mul(3.8)))
      .mul(smoothstep(0.038, 0.1, v.y))
      .mul(smoothstep(0.0, 0.16, dot(rough, sun)))
      .mul(shadow.oneMinus());
    const rim = (phase) => cos(phase).max(0).pow(31);
    const trough = (phase) => sin(phase).max(0).pow(5);
    const ringsUV = outward(toFinger).mul(nearTouch).add(outward(toTap).mul(swellTap));
    const brightArc = dot(ringsUV, vec2(0.68, 0.74)).abs().pow(2);
    const rims = rim(wavelet).mul(nearTouch).add(rim(splashPhase).mul(swellTap));
    const dark = trough(wavelet).mul(nearTouch).add(trough(splashPhase).mul(swellTap));
    const color = surface
      .mul(dark.mul(0.29).oneMinus())
      .add(vec3(1, 0.62, 0.3).mul(trail))
      .add(vec3(0.98, 0.87, 0.67).mul(rims.mul(brightArc.add(0.11)).mul(wind).mul(micro.b.add(0.68)).mul(0.43)));
    return mix(color, vec3(0.21, 0.3, 0.41), smoothstep(12, 68, distance).mul(0.33));
  })();
  const lake = new T.Mesh(new T.PlaneGeometry(158, 158), water);
  lake.name = "Озеро";
  lake.rotation.x = -Math.PI / 2;
  const dir = new T.Vector3(),
    clip = new T.Plane(),
    corner = new T.Vector4();
  const plane = new T.Plane(new T.Vector3(0, 1, 0), 0.001);
  function reflect(renderer, scene, cam, hiddenHead) {
    mirror.position.copy(cam.position);
    mirror.position.y *= -1;
    cam.getWorldDirection(dir);
    dir.y *= -1;
    mirror.up.set(0, 1, 0).applyQuaternion(cam.quaternion);
    mirror.up.y *= -1;
    mirror.lookAt(dir.add(mirror.position));
    mirror.updateMatrixWorld();
    mirror.coordinateSystem = renderer.coordinateSystem;
    mirror.near = cam.near;
    mirror.far = cam.far;
    mirror.aspect = cam.aspect;
    mirror.fov = cam.fov;
    mirror.zoom = cam.zoom;
    mirror.updateProjectionMatrix();
    // Make the water plane the mirror's near plane. Without this, submerged
    // rocks occlude reflections and the camera occasionally sees their bases.
    clip.copy(plane).applyMatrix4(mirror.matrixWorldInverse);
    const n = clip.normal,
      d = clip.constant;
    corner.set(Math.sign(n.x), Math.sign(n.y), 1, 1).applyMatrix4(mirror.projectionMatrixInverse);
    const extent = n.x * corner.x + n.y * corner.y + n.z * corner.z + d * corner.w;
    if (extent > 1e-4) {
      const gl = mirror.coordinateSystem === T.WebGLCoordinateSystem;
      const m = mirror.projectionMatrix.elements,
        k = (gl ? 2 : 1) / extent;
      m[2] = n.x * k;
      m[6] = n.y * k;
      m[10] = n.z * k + (gl ? 1 : 0);
      m[14] = d * k;
      mirror.projectionMatrixInverse.copy(mirror.projectionMatrix).invert();
    }
    const old = renderer.getRenderTarget(),
      wasVisible = lake.visible,
      head = hiddenHead?.visible;
    try {
      if (hiddenHead) hiddenHead.visible = true;
      lake.visible = false;
      renderer.setRenderTarget(target);
      renderer.render(scene, mirror);
    } finally {
      renderer.setRenderTarget(old);
      lake.visible = wasVisible;
      if (hiddenHead) hiddenHead.visible = head;
    }
  }
  function resize(w, h) {
    const k = Math.min(1, 1536 / Math.max(w, h));
    target.setSize(Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k)));
  }
  return { lake, reflect, resize, dispose: () => target.dispose(), finger: finger.value, tap: tap.value };
}
