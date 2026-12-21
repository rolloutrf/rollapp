import * as T from "three/webgpu";
import { attribute, mix, texture } from "three/tsl";

// RGB describes weathered stone. The alpha channel stores a separate
// interior lighting profile sampled once across each window opening.
function patina() {
  const size = 256;
  const bytes = new Uint8ClampedArray(size * size * 4);
  let state = 1789;
  for (let j = 0; j < size; j++) {
    const h = j / size;
    for (let i = 0; i < size; i++) {
      const u = i / size,
        k = (j * size + i) * 4;
      const grain = (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296;
      const vein = Math.cos((u * 5 + h * 3) * Math.PI * 2 + Math.sin(8 * Math.PI * h));
      const light = 211 + grain * 37 + vein * 11 + Math.sin((u - h) * Math.PI * 6) * 6;
      bytes[k] = light;
      bytes[k + 1] = light - 2;
      bytes[k + 2] = light - 3;
      const x = Math.abs(u - 0.5);
      const framing = Math.min(1, (0.5 - x) * 11, h * 6, (1 - h) * 10);
      const folds = x > 0.27 + 0.1 * h ? 0.46 + 0.25 * Math.cos(u * 124) : 1;
      const chandelier = Math.exp(-113 * (x * x + (h - 0.76) ** 2));
      bytes[k + 3] = 28 + framing * (169 * folds + chandelier * 104);
    }
  }
  const map = new T.DataTexture(new Uint8Array(bytes.buffer), size, size);
  map.wrapS = map.wrapT = T.RepeatWrapping;
  map.minFilter = T.LinearMipmapLinearFilter;
  map.magFilter = T.LinearFilter;
  map.generateMipmaps = true;
  map.needsUpdate = true;
  return map;
}

export function luminousStone() {
  const map = patina();
  const plaster = new T.MeshStandardNodeMaterial({ map, vertexColors: true, roughness: 0.69 });
  const beam = attribute("illumination", "vec4");
  const surface = texture(map);
  plaster.colorNode = surface.rgb;
  plaster.emissiveNode = beam.rgb.mul(surface.rgb).mul(mix(1, surface.a, beam.w));
  return plaster;
}

export function floodlights(geometry, panes, monument) {
  const xyz = geometry.attributes.position.array;
  const colors = geometry.attributes.color.array;
  const normals = geometry.attributes.normal.array;
  const em = new Float32Array((xyz.length / 3) * 4);
  const uv = new Float32Array((xyz.length / 3) * 2);
  let paneVertex = 0;
  for (let i = 0; i < xyz.length; i += 3) {
    const x = xyz[i],
      y = xyz[i + 1],
      z = xyz[i + 2];
    const red = colors[i],
      green = colors[i + 1],
      blue = colors[i + 2];
    const v = i / 3,
      k = v * 4;
    const pane = panes[v];
    if (pane) {
      uv[v * 2] = [0, 1, 1, 0][paneVertex];
      uv[v * 2 + 1] = paneVertex > 1 ? 1 : 0;
      paneVertex = (paneVertex + 1) % 4;
      em[k + 3] = 1;
      // In the glass, light from ceilings falls off towards the sill.
      if (pane > 0) {
        em[k] = pane * 2.96;
        em[k + 1] = pane * (1.23 + 0.16 * green);
        em[k + 2] = pane * (0.29 + 0.25 * blue);
      } else {
        em[k] = blue * 0.08;
        em[k + 1] = green * 0.32;
        em[k + 2] = blue * 0.49;
      }
      continue;
    }
    const axisX = Math.abs(normals[i]),
      axisY = Math.abs(normals[i + 1]),
      axisZ = Math.abs(normals[i + 2]);
    uv[v * 2] = (axisX > axisZ ? z : x) / 3.75;
    uv[v * 2 + 1] = (axisY > 0.7 ? (axisX > axisZ ? x : z) : y) / 3.75;
    const rolloff = 0.63 + 0.37 * Math.cos(x * 0.45 + z * 0.41);
    const edge = 0.45 + 0.55 * Math.abs(normals[i + 2]);
    const down = Math.max(0, -normals[i + 1]);
    const accent = red > 0.69 && blue < 0.08;
    // Warm pools under the pilasters and porticoes fade into cooler shadows.
    let intensity = 0.026 + 0.082 * rolloff;
    if (monument === "column") {
      const copper = blue > red;
      intensity = copper ? 0.37 + 0.76 * rolloff : 0.23 + 0.62 * rolloff;
      if (y > 36) intensity *= 1.76;
      if (y > 2.6 && y < 7.7) intensity *= copper ? 0.32 : 1.46;
      if (y < 2.5) intensity *= 0.58;
    } else {
      const front = monument === "winter" ? z > 69 : true;
      const sill = 0.5 + 0.5 * Math.cos(x * 1.27 + z * 0.22);
      intensity += edge * (front ? 0.43 : 0.18) * (0.25 + 0.75 * sill) * (0.38 + Math.max(0, 1 - y / 24));
      intensity += down * 0.22;
      if (y > 19 && y < 22.5) intensity += 0.21;
      if (monument === "arch" && Math.abs(x) < 14.2) intensity += 0.39;
      if (monument === "spire") intensity += 0.34;
    }
    if (accent) intensity *= 1.28;
    const mint = green > red * 1.25;
    em[k] = intensity * red * (mint ? 0.78 : 1.03);
    em[k + 1] = intensity * green * (mint ? 0.8 : 0.72);
    em[k + 2] = intensity * blue * (mint ? 0.96 : 0.38);
  }
  geometry.setAttribute("illumination", new T.BufferAttribute(em, 4));
  geometry.setAttribute("uv", new T.BufferAttribute(uv, 2));
}

// Use one billboard batch for all coronas, and one ground batch for light
// falling onto the paving. Both are occluded by architecture and visitors.
function feather() {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext("2d");
  const ramp = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  for (const [r, a] of [
    [0, 1],
    [0.046, 0.92],
    [0.14, 0.56],
    [0.27, 0.27],
    [0.48, 0.115],
    [0.72, 0.043],
    [1, 0],
  ])
    ramp.addColorStop(r, "rgba(255,255,255," + a + ")");
  ctx.fillStyle = ramp;
  ctx.fillRect(0, 0, 128, 128);
  return new T.CanvasTexture(canvas);
}

export function lanterns(group) {
  const bulbs = [],
    pools = [];
  const matrix = new T.Matrix4(),
    pos = new T.Vector3(),
    color = new T.Color();
  const lit = new T.MeshStandardNodeMaterial({ roughness: 0.68 });
  lit.emissiveNode = attribute("incandescent", "vec3");
  group.traverse((mesh) => {
    if (!mesh.isInstancedMesh || mesh.name !== "box") return;
    const light = new Float32Array(mesh.count * 3);
    for (let i = 0; i < mesh.count; i++) {
      mesh.getColorAt(i, color);
      const value = color.getHex();
      if (value === 0xffdf9c || value === 0xffeca0) {
        mesh.getMatrixAt(i, matrix);
        pos.setFromMatrixPosition(matrix);
        light[3 * i] = 4.6;
        light[3 * i + 1] = 2.46;
        light[3 * i + 2] = 0.82;
        bulbs.push(pos.x, pos.y, pos.z, 6.95);
        if (pos.y > 6 || value === 0xffeca0) pools.push([pos.x, pos.z, value === 0xffeca0 ? 10 : 21]);
      } else if (value === 0xc78d56) {
        light[3 * i] = 1.21;
        light[3 * i + 1] = 0.5;
        light[3 * i + 2] = 0.11;
      } else if (value === 0xe4d8c5 || value === 0xf4e5cf) {
        light[3 * i] = 0.12;
        light[3 * i + 1] = 0.09;
        light[3 * i + 2] = 0.047;
      }
    }
    mesh.geometry.setAttribute("incandescent", new T.InstancedBufferAttribute(light, 3));
    mesh.material = lit;
  });
  const map = feather();
  const blend = { map, transparent: true, blending: T.AdditiveBlending, depthWrite: false, fog: false };
  const geo = new T.InstancedBufferGeometry().copy(new T.PlaneGeometry());
  geo.setAttribute("lantern", new T.InstancedBufferAttribute(new Float32Array(bulbs), 4));
  geo.instanceCount = bulbs.length / 4;
  const glow = new T.SpriteNodeMaterial({ ...blend, color: 0xffad53, opacity: 0.61 });
  const lantern = attribute("lantern", "vec4");
  glow.positionNode = lantern.xyz;
  glow.scaleNode = lantern.ww;
  const halo = new T.Mesh(geo, glow);
  halo.name = "Свет фонарей";
  halo.frustumCulled = false;
  group.add(halo);
  const floor = new T.InstancedMesh(
    new T.PlaneGeometry().rotateX(-Math.PI / 2),
    new T.MeshBasicMaterial({ ...blend, color: 0xffab54, opacity: 0.43 }),
    pools.length,
  );
  floor.name = "Свет на камне";
  pools.forEach(([x, z, size], i) => {
    matrix.makeScale(size, 1, size).setPosition(x, 0.052, z);
    floor.setMatrixAt(i, matrix);
  });
  group.add(floor);
}
