import * as T from "three/webgpu";
import { luminousStone, floodlights } from "./illumination.js";
import { unzlibSync } from "three/addons/libs/fflate.module.js";

// These meshes are the four hand-built architectural models from the native
// scene. The archive stores the pigments once per face, followed by the four
// byte planes of the signed millimetre deltas for each world axis.
function readMesh(data, offset, monument) {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const uint = () => view.getUint32((offset += 4) - 4, true);
  const count = uint(),
    indexCount = uint(),
    faces = uint(),
    paletteSize = uint();
  const palette = new Float32Array(paletteSize * 3);
  const paint = new T.Color();
  for (let i = 0; i < paletteSize; i++) {
    paint.setRGB(data[offset] / 255, data[offset + 1] / 255, data[offset + 2] / 255, T.SRGBColorSpace);
    paint.toArray(palette, 3 * i);
    offset += 3;
  }

  const indices = count > 65535 ? new Uint32Array(indexCount) : new Uint16Array(indexCount);
  const colors = new Float32Array(count * 3);
  const panes = new Float32Array(count);
  const vertices = new Float32Array(count * 3);
  let v = 0,
    i = 0;
  for (let n = 0; n < faces; n++) {
    const flag = view.getUint16(offset + 2 * n, true);
    const first = 3 * (flag & 32767);
    const last = 3 * view.getUint16(offset + 2 * (n + faces), true);
    const size = flag & 32768 ? 4 : 3;
    for (let j = 0; j < size; j++) {
      const color = j < 2 ? first : last;
      const pos = (v + j) * 3;
      colors[pos] = palette[color];
      colors[pos + 1] = palette[color + 1];
      colors[pos + 2] = palette[color + 2];
    }
    // Only the glass panels use the archive's two-tone gradient.
    if (first !== last) {
      const phase = (Math.imul(n + 1, 2654435761) >>> 0) / 4294967296;
      const glow = phase < 0.47 || palette[last] > 0.35 ? 0.47 + phase * 1.15 : -1;
      panes[v] = panes[v + 1] = glow * 0.43;
      panes[v + 2] = panes[v + 3] = glow * 1.34;
    }
    indices[i++] = v;
    indices[i++] = v + 1;
    indices[i++] = v + 2;
    if (size === 4) {
      indices[i++] = v;
      indices[i++] = v + 2;
      indices[i++] = v + 3;
    }
    v += size;
  }
  offset += faces * 4;
  for (let axis = 0; axis < 3; axis++) {
    let pos = 0;
    for (let n = 0; n < count; n++) {
      const p = n + offset;
      pos += data[p] | (data[p + count] << 8) | (data[p + 2 * count] << 16) | (data[p + 3 * count] << 24);
      vertices[3 * n + axis] = pos / 1000;
    }
    offset += count * 4;
  }
  const geometry = new T.BufferGeometry();
  geometry.setAttribute("position", new T.BufferAttribute(vertices, 3));
  geometry.setAttribute("color", new T.BufferAttribute(colors, 3));
  geometry.setIndex(new T.BufferAttribute(indices, 1));
  geometry.computeVertexNormals();
  floodlights(geometry, panes, monument);
  geometry.computeBoundingSphere();
  return { geometry, offset };
}

export async function landmarks(group) {
  const source = await fetch(new URL("./palace.bin", import.meta.url));
  if (!source.ok) throw new Error("Не удалось загрузить здания Дворцовой площади");
  const data = unzlibSync(new Uint8Array(await source.arrayBuffer()));
  const plaster = luminousStone();
  let cursor = 0;
  for (const [monument, name, x, y, z, angle] of [
    ["column", "Александровская колонна", 0, 0, 0, 0],
    ["winter", "Зимний дворец", 6.24, 0, -192.25, 0],
    ["arch", "Арка Главного штаба", 1.25, 0, 135.35, Math.PI],
    ["spire", "Шпиль Адмиралтейства", -429, 18.8, -97, 0],
  ]) {
    const { geometry, offset } = readMesh(data, cursor, monument);
    cursor = offset;
    const mesh = new T.Mesh(geometry, plaster);
    mesh.position.set(x, y, z);
    mesh.rotation.y = angle;
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.name = name;
    group.add(mesh);
  }
}
