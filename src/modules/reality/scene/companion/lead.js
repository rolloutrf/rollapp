import { createLeadHead } from "./lead-head.js";
import * as THREE from "three/webgpu";
import { loadOutfit, fibreMap, joint } from "./rig.js";

export async function createLead() {
  const next = await loadOutfit(new URL("./traveller.bin", import.meta.url), 252856);
  const root = new THREE.Group();
  const rig = joint(root, 0, 0, 0);
  rig.scale.setScalar(0.01);

  const cloth = new THREE.MeshStandardMaterial({
    vertexColors: true,
    side: THREE.DoubleSide,
    roughness: 0.86,
    map: fibreMap(false),
  });
  cloth.addEventListener("dispose", () => cloth.map.dispose());
  const denim = new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 0.74 });

  const hips = joint(rig, 0, 88, 0);
  const torso = joint(hips, 0, 8, 0, next(), cloth);
  const head = joint(torso, 0, 57.17, 1.25);
  head.scale.setScalar(1.072);
  const blink = createLeadHead(head);

  const limbs = [-1, 1].map((side) => {
    const thigh = joint(hips, side * 8.35, 0, 0, next(), denim);
    const calf = joint(thigh, 0, -39.5, 0, next(), denim);
    const boot = joint(calf, 0, -39.5, 0, next(), cloth);
    const shoulder = joint(torso, side * 20.42, 45.22, 0.12, next(), cloth);
    const elbow = joint(shoulder, 0, -31, 0, next(), cloth);
    return { side, thigh, calf, boot, shoulder, elbow };
  });
  const foot = new THREE.Euler(0, 0, 0, "YXZ");
  const footTarget = new THREE.Quaternion();

  root.userData.pose = (seconds, walking = 0) => {
    const w = THREE.MathUtils.clamp(walking, 0, 1);
    const phase = seconds * 6.12;
    const breath = Math.sin(2.17 * seconds);
    const cycle = Math.sin(phase) * w;
    const z = cycle * 24;
    const lean = 0.94 * Math.sin(seconds * 0.86) * (1 - w) + 1.1 * Math.cos(phase) * w;
    const h = 9 + Math.sqrt(79 * 79 - z * z) - 0.37 - 0.52 * w;
    hips.position.set(lean, h, 0);
    torso.rotation.set(0.011 + 0.057 * w + 0.008 * breath, -0.12 * cycle, -0.01 * lean);
    torso.scale.y = 1 + 0.004 * breath;
    head.rotation.set(
      0.163 - 0.148 * w + 0.013 * Math.sin(seconds * 1.53),
      -0.103 * (1 - w) + 0.038 * Math.sin(seconds * 0.94) + 0.097 * cycle,
      -0.038 * (1 - w) + 0.021 * Math.cos(seconds * 1.08),
    );
    blink(seconds);

    for (const { side, thigh, calf, boot, shoulder, elbow } of limbs) {
      const swing = Math.max(side * Math.cos(phase), 0);
      const dy = h - 9 - 10 * w * swing * swing;
      const dx = 3.94 * side - lean;
      const bend = Math.acos(Math.min(1, Math.hypot(dx, dy, z) / 79));
      const forward = Math.atan2(-side * z, Math.hypot(dx, dy)) - bend;
      thigh.rotation.set(forward, 0, Math.atan2(dx, dy), "ZXY");
      calf.rotation.x = 2 * bend;
      footTarget.setFromEuler(foot.set(0.18 * w * swing * swing, 0.13 * side, 0));
      boot.quaternion.copy(thigh.quaternion).multiply(calf.quaternion).invert().multiply(footTarget);
      shoulder.rotation.set(
        0.077 + 0.39 * side * cycle + 0.017 * breath,
        0.033 * side,
        side * (0.115 + 0.023 * w + 0.009 * breath),
      );
      elbow.rotation.set(-0.181 - 0.168 * w + 0.12 * cycle * side, 0, -0.095 * side);
    }
  };
  root.userData.pose(0);
  return root;
}
