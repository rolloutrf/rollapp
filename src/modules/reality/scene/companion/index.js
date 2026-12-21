import * as THREE from "three/webgpu";
import { positionLocal, sin, smoothstep, uniform, vec3 } from "three/tsl";
import { createHead } from "./portrait.js";

import { loadOutfit, fibreMap, joint } from "./rig.js";

export async function createCompanion() {
  const next = await loadOutfit(new URL("./ensemble.bin", import.meta.url), 2773032);
  const root = new THREE.Group();
  const coat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    side: THREE.DoubleSide,
    map: fibreMap(false),
    roughness: 0.91,
  });
  const textile = new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 0.77 });
  const leather = new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 0.36 });
  const rig = joint(root, 0, 0, 0);
  rig.scale.setScalar(0.01);
  const hips = joint(rig, 0, 91.65, 0);
  const torso = joint(hips, 0, 0, 0);
  joint(torso, 0, -91.65, 0, next(), coat);
  const head = joint(torso, 0, 53.5, 1.65);
  head.scale.setScalar(1.055);
  const limbs = [-1, 1].map((side) => {
    const thigh = joint(hips, 8.44 * side, 0, 0, next(), textile);
    const calf = joint(thigh, 0, -41, 0, next(), textile);
    const boot = joint(calf, 0, -41, 0, next(), leather);
    const shoulder = joint(torso, 19.61 * side, 41.34, 0.07, next(), coat);
    const elbow = joint(shoulder, 0, -29, 0, next(), coat);
    const hand = joint(elbow, 0, -25.51, 0, next(), textile);
    hand.rotation.set(0.05, 0.18 * side, 0);
    return { side, thigh, calf, boot, shoulder, elbow };
  });
  const hair = new THREE.MeshStandardNodeMaterial({
    vertexColors: true,
    side: THREE.DoubleSide,
    roughness: 0.61,
    map: fibreMap(true),
  });
  hair.addEventListener("dispose", () => hair.map.dispose());
  coat.addEventListener("dispose", () => coat.map.dispose());
  const time = uniform(0);
  const gait = uniform(0);
  const flex = smoothstep(1.2, 26, positionLocal.y.negate());
  const phase = positionLocal.y.mul(0.114).add(positionLocal.x.abs().mul(0.088));
  const bend = (speed, amplitude) => sin(time.mul(speed).add(phase)).mul(amplitude);
  hair.positionNode = positionLocal.add(
    vec3(
      bend(1.6, 0.16).add(bend(6.93, gait.mul(0.91))),
      0,
      bend(1.4, 0.12)
        .add(bend(7.18, gait.mul(0.62)))
        .mul(positionLocal.z.sign()),
    ).mul(flex),
  );
  joint(head, 0, 0, 0, next(true), hair);
  const blink = createHead(head);
  const foot = new THREE.Euler(0, 0, 0, "YXZ");
  const footTarget = new THREE.Quaternion();
  root.userData.pose = (seconds, walking = 0) => {
    const w = THREE.MathUtils.clamp(walking, 0, 1);
    blink(seconds);
    time.value = seconds;
    gait.value = w;
    const cycle = seconds * 6.12;
    const breath = Math.sin(seconds * 1.88);
    const stride = w * Math.sin(cycle);
    const dz = stride * 25;
    const lean = 0.76 * Math.sin(0.8 * seconds) * (1 - w) + 1.28 * Math.cos(cycle) * w;
    const h = 10.1 + Math.sqrt(81.55 ** 2 - dz ** 2) - 0.44 * w;
    hips.position.set(lean, h, 0);
    torso.rotation.set(0.042 * w + 0.006 * breath, -0.086 * stride, -0.008 * lean);
    torso.scale.y = 1 + 0.003 * breath;
    head.rotation.set(
      -0.029 * w + 0.011 * Math.sin(seconds * 1.19),
      0.114 * (1 - w) + 0.027 * Math.sin(0.92 * seconds) + 0.063 * stride,
      0.072 * (1 - w) + 0.018 * Math.sin(0.8 * seconds),
    );
    for (const { side, thigh, calf, boot, shoulder, elbow } of limbs) {
      // Solve both knees to keep the supporting foot planted on each stride.
      const lift = w * Math.max(side * Math.cos(cycle), 0) ** 2;
      const dy = h - 10.1 - lift * 9.45;
      const dx = side * (-0.56 - w * 2.75) - lean;
      const bend = Math.acos(Math.min(1, Math.hypot(dz, dy, dx) / 82));
      const swing = Math.atan2(-side * dz, Math.hypot(dy, dx)) - bend;
      thigh.rotation.set(swing, 0, Math.atan2(dx, dy), "ZXY");
      calf.rotation.x = 2 * bend;
      footTarget.setFromEuler(foot.set(0.21 * lift, 0.1 * side, 0));
      boot.quaternion.copy(thigh.quaternion).multiply(calf.quaternion).invert().multiply(footTarget);
      shoulder.rotation.set(
        0.068 + 0.347 * side * stride + 0.015 * breath,
        -0.028 * side,
        side * (0.149 + 0.01 * breath),
      );
      elbow.rotation.set(-0.207 - 0.159 * w + 0.095 * side * stride, 0, -side * 0.119);
    }
  };
  root.userData.pose(0);
  return root;
}
