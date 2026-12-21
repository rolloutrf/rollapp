import * as T from "three/webgpu";

export function randomSequence(seed) {
  return () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296;
}

// Collect repeated mouldings, lamps, branches and columns by shape. One draw
// per shape, each with its own instance transforms and linear paint colours.
export function atelier(group) {
  const batches = new Map();
  const types = {
    box: () => new T.BoxGeometry(),
    drum: () => new T.CylinderGeometry(1, 1, 1, 16),
    ring: () => new T.CylinderGeometry(1, 1, 1, 48),
    cone: () => new T.CylinderGeometry(0, 1, 1, 12),
    leaf: () => new T.DodecahedronGeometry(1),
    ball: () => new T.SphereGeometry(1, 16, 12),
    roof: () => new T.CylinderGeometry(0.52, 1, 1, 4).rotateY(Math.PI / 4),
  };
  function part(type, x, y, z, sx, sy, sz, color, yaw = 0, roll = 0, pitch = 0) {
    if (!batches.has(type)) batches.set(type, []);
    batches.get(type).push([x, y, z, sx, sy, sz, color, yaw, roll, pitch]);
  }
  function commit(merge = false) {
    if (merge) {
      const shapes = [...batches].map(([name, items]) => [types[name](), items]);
      group.add(fuse(shapes));
      batches.clear();
      return;
    }
    const plaster = new T.MeshStandardMaterial({ roughness: 0.83 });
    const matrix = new T.Object3D();
    const color = new T.Color();
    for (const [type, items] of batches) {
      // Three r180 switches from uniform blocks to vertex attributes above
      // 1000 matrices. Some WebGL2 devices allow only 256 matrices per block.
      const capacity = items.length > 250 ? Math.max(1001, items.length) : items.length;
      const batch = new T.InstancedMesh(types[type](), plaster, capacity);
      batch.count = items.length;
      items.forEach(([x, y, z, sx, sy, sz, pigment, yaw, roll, pitch], i) => {
        matrix.position.set(x, y, z);
        matrix.rotation.set(pitch, yaw, roll, "YXZ");
        matrix.scale.set(sx, sy, sz);
        matrix.updateMatrix();
        batch.setMatrixAt(i, matrix.matrix);
        batch.setColorAt(i, color.set(pigment));
      });
      batch.castShadow = batch.receiveShadow = true;
      batch.name = type;
      batch.computeBoundingSphere();
      group.add(batch);
    }
    batches.clear();
  }
  return { part, commit, box: (...args) => part("box", ...args) };
}

// A small placed building stays rigid, so collapse it into a single draw.
function fuse(shapes) {
  const count = shapes.reduce((n, [shape, items]) => n + shape.attributes.position.count * items.length, 0);
  const faces = shapes.reduce(
    (n, [shape, items]) => n + (shape.index?.count ?? shape.attributes.position.count) * items.length,
    0,
  );
  const points = new Float32Array(3 * count);
  const normals = new Float32Array(points.length);
  const colors = new Float32Array(points.length);
  const indices = count < 65536 ? new Uint16Array(faces) : new Uint32Array(faces);
  const object = new T.Object3D();
  const normalMatrix = new T.Matrix3();
  const vector = new T.Vector3();
  const paint = new T.Color();
  let base = 0,
    index = 0;
  for (const [model, list] of shapes) {
    const { position, normal } = model.attributes;
    const size = model.index?.count ?? position.count;
    for (const [x, y, z, sx, sy, sz, pigment, yaw, roll, pitch] of list) {
      object.position.set(x, y, z);
      object.rotation.set(pitch, yaw, roll, "YXZ");
      object.scale.set(sx, sy, sz);
      object.updateMatrix();
      normalMatrix.getNormalMatrix(object.matrix);
      paint.set(pigment);
      for (let i = 0; i < position.count; i++) {
        const j = 3 * (i + base);
        vector.fromBufferAttribute(position, i).applyMatrix4(object.matrix).toArray(points, j);
        vector.fromBufferAttribute(normal, i).applyNormalMatrix(normalMatrix).toArray(normals, j);
        paint.toArray(colors, j);
      }
      for (let i = 0; i < size; i++) indices[index++] = base + (model.index ? model.index.getX(i) : i);
      base += position.count;
    }
    model.dispose();
  }
  const geometry = new T.BufferGeometry();
  geometry.setAttribute("position", new T.BufferAttribute(points, 3));
  geometry.setAttribute("normal", new T.BufferAttribute(normals, 3));
  geometry.setAttribute("color", new T.BufferAttribute(colors, 3));
  geometry.setIndex(new T.BufferAttribute(indices, 1));
  const obj = new T.Mesh(geometry, new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.72 }));
  obj.castShadow = obj.receiveShadow = true;
  return obj;
}
