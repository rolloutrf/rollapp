import * as T from "three/webgpu";
import { afterRain } from "../rain.js";

// The bronze inlay in the stone and the three rotating meridians share an axis.
export function stage(scene, square, clock) {
  const wet = afterRain(scene, square, 0.42);
  wet.film.position.y = 0.013;
  const brass = new T.MeshStandardMaterial({ color: 0xffc774, emissive: 0x8c4f17, metalness: 0.46, roughness: 0.29 });
  const bronze = new T.MeshStandardMaterial({ color: 0x243848, roughness: 0.5 });
  const light = new T.MeshBasicMaterial({ color: 0xffdc8e });
  const axis = new T.Group();
  axis.position.y = 1.48;
  scene.add(axis);
  function add(parent, geo, mat, y = 0) {
    const mesh = new T.Mesh(geo, mat);
    mesh.position.y = y;
    parent.add(mesh);
    return mesh;
  }
  for (const [r, h, y, m] of [
    [1.12, 0.14, 0.08, bronze],
    [1.1, 0.035, 0.162, brass],
    [0.97, 0.12, 0.23, bronze],
    [0.83, 0.05, 0.31, brass],
    [0.45, 0.2, 0.4, bronze],
  ]) {
    const disk = add(scene, new T.CylinderGeometry(r, r * 1.04, h, 96), m, y);
    disk.castShadow = true;
  }
  for (const r of [1.33, 1.42, 2.71, 2.79, 5.72, 5.8]) {
    add(scene, new T.RingGeometry(r, r + 0.024, 160), brass, 0.019).rotation.x = -Math.PI / 2;
  }
  const ticks = new T.InstancedMesh(new T.BoxGeometry(), brass, 120);
  const matrix = new T.Matrix4();
  for (let i = 0; i < 120; i++) {
    const a = (i * Math.PI) / 60;
    matrix
      .makeRotationY(a)
      .scale(new T.Vector3(0.022, 0.009, i % 10 === 0 ? 0.35 : 0.11))
      .setPosition(2.57 * Math.sin(a), 0.022, 2.57 * Math.cos(a));
    ticks.setMatrixAt(i, matrix);
  }
  scene.add(ticks);
  const hoops = [];
  for (let i = 0; i < 4; i++) {
    const radius = 1.04 - 0.103 * i;
    const hoop = add(axis, new T.TorusGeometry(radius, i === 0 ? 0.032 : 0.018, 12, 124), brass);
    hoop.rotation.x = 0.37 + i * 0.6;
    const star = add(hoop, new T.SphereGeometry(0.046, 18, 12), light, radius);
    star.castShadow = true;
    hoops.push(hoop);
  }
  const heart = add(
    axis,
    new T.IcosahedronGeometry(0.315, 2),
    new T.MeshStandardMaterial({ color: 0x269bb4, emissive: 0x0b455c, flatShading: true }),
  );
  const spark = new T.PointLight(0xffc168, 3, 4);
  spark.position.set(0.2, 0.48, 0.45);
  axis.add(spark);
  const pulse = add(
    scene,
    new T.RingGeometry(0.96, 1, 96),
    new T.MeshBasicMaterial({ color: 0xffecb1, transparent: true, depthWrite: false, blending: T.AdditiveBlending }),
  );
  pulse.rotation.x = -Math.PI / 2;
  pulse.renderOrder = 2;
  let touched = -10;
  return {
    update(time) {
      square.userData.update(time);
      heart.rotation.y = time * 0.27;
      hoops.forEach((hoop, i) => {
        hoop.rotation.y = 0.4 + i * 0.87 + time * (i % 2 ? -0.17 : 0.12);
      });
      const age = time - touched;
      pulse.visible = age < 2.4;
      pulse.material.opacity = Math.max(0, 1 - age / 2.4);
      pulse.scale.setScalar(0.08 + age * 1.12);
      spark.intensity = 2.4 + Math.sin(time * 1.7) * 0.6 + 4 * Math.exp(-age * 2);
    },
    touch(p) {
      wet.touch(p);
      pulse.position.set(p.x, 0.037, p.z);
      touched = clock.value;
    },
    reflect(renderer, cam) {
      wet.render(renderer, cam, clock.value);
    },
    resize: wet.resize,
    dispose: wet.dispose,
  };
}

export function stepSeat(group, woman) {
  const stone = new T.MeshStandardMaterial({ color: 0x596073, roughness: 0.73 });
  const trim = new T.MeshStandardMaterial({ color: 0xb58750, metalness: 0.33 });
  const block = (x, y, width, height, depth, material) => {
    const part = new T.Mesh(new T.BoxGeometry(width, height, depth), material);
    part.position.set(x, y, 0);
    group.add(part);
  };
  const center = woman ? -0.405 : -0.275;
  const width = woman ? 0.69 : 1.06;
  block(center, 0.195, width, 0.39, 0.84, stone);
  block(center, 0.38, width + 0.024, 0.022, 0.86, trim);
  block(center, 0.402, width + 0.046, 0.028, 0.882, stone);
  block(woman ? 0.217 : 0.817, 0.067, woman ? 0.56 : 0.91, 0.134, 0.78, stone);
  block(woman ? 0.217 : 0.817, 0.135, woman ? 0.575 : 0.93, 0.018, 0.8, trim);
}
