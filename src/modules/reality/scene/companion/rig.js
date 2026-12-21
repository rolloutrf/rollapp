import * as THREE from "three/webgpu";

// Wardrobe, body and hair are stored as compact, delta-coded vertex channels.

export async function loadOutfit(url, expectedBytes) {
  const response = await fetch(url);
  if (!response.ok) throw new Error("Не удалось загрузить костюм");
  const data = await new Response(response.body.pipeThrough(new DecompressionStream("deflate"))).arrayBuffer();
  if (data.byteLength !== expectedBytes) throw new Error("Повреждена модель одежды");
  let offset = 0;
  const consume = (type, n) => {
    const chunk = new type(data, offset, n);
    offset += chunk.byteLength;
    return chunk;
  };

  // Quantized deltas are channel-major, then converted to vertex-major floats.
  function channel(count, size, type, convert) {
    const source = consume(type, count * size);
    const output = new Float32Array(count * size);
    for (let k = 0; k < size; k++) {
      let accumulator = 0;
      for (let i = 0; i < count; i++) {
        accumulator += source[k * count + i];
        output[i * size + k] = convert(accumulator);
      }
    }
    return new THREE.BufferAttribute(output, size);
  }

  return function next(hair = false) {
    const [n, k] = consume(Uint32Array, 2);
    const mesh = new THREE.BufferGeometry();
    const position = channel(n, 3, Int16Array, (v) => v / 128);
    mesh.setAttribute("position", position);
    mesh.setAttribute(
      "normal",
      channel(n, 3, Int8Array, (v) => ((v << 24) >> 24) / 110),
    );
    mesh.setAttribute(
      "color",
      channel(n, 3, Int8Array, (v) => ((v & 255) / 255) ** (hair ? 2 : 2.2)),
    );
    if (hair) {
      mesh.setAttribute(
        "uv",
        channel(n, 2, Int16Array, (v) => v / 512),
      );
    } else {
      const uv = new Float32Array(2 * n);
      for (let i = 0; i < n; i++) {
        uv[2 * i] = (position.getX(i) + position.getZ(i) * 0.55) * 0.18;
        uv[2 * i + 1] = position.getY(i) * 0.05;
      }
      mesh.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
    }
    const deltas = consume(Int16Array, k);
    const indices = new (n < 65536 ? Uint16Array : Uint32Array)(k);
    let cursor = 0;
    for (let i = 0; i < k; i++) indices[i] = cursor += deltas[i];
    mesh.setIndex(new THREE.BufferAttribute(indices, 1));
    return mesh;
  };
}

// The same noise follows a lock or the nap of a sleeve as the joints move.
export function fibreMap(hair) {
  const width = 512,
    height = 128;
  const data = new Uint8Array(width * height * 4);
  let seed = 4837;
  function random() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  }
  const strands = Float32Array.from({ length: width }, random);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const j = (x + Math.round(1.55 * Math.sin((y * 2 * Math.PI) / height))) & (width - 1);
      const value = hair ? 102 + 95 * strands[j] + 50 * strands[j >> 3] : 197 + 52 * random();
      const index = (y * width + x) * 4;
      data[index] = data[index + 1] = data[index + 2] = value;
      data[index + 3] = 255;
    }
  }
  const map = new THREE.DataTexture(data, width, height);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.generateMipmaps = true;
  map.magFilter = THREE.LinearFilter;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.needsUpdate = true;
  return map;
}

export function joint(parent, x, y, z, geometry = null, material = null) {
  const node = geometry ? new THREE.Mesh(geometry, material) : new THREE.Group();
  node.position.set(x, y, z);
  node.rotation.order = "YXZ";
  if (geometry) node.castShadow = node.receiveShadow = true;
  parent.add(node);
  return node;
}
