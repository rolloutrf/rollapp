import * as T from "three/webgpu";
import { landmarks } from "./landmarks.js";
import { surroundings } from "./surroundings.js";
import { lanterns } from "./illumination.js";
import { randomSequence } from "./atelier.js";
import { promenades } from "./promeneurs.js";

import { paving } from "./paving.js";

export async function palaceHorizon() {
  const group = new T.Group();
  await landmarks(group);
  const [column, palace, arch] = group.children;
  column.position.x = -5.1;
  column.position.z = -3.1;
  column.scale.setScalar(0.76);
  palace.position.x = 27;
  palace.position.z += 23;
  arch.position.z += 45;
  surroundings(group, randomSequence(1812), true);
  const walks = promenades(true);
  group.add(walks);
  group.userData.update = walks.userData.update;
  lanterns(group);
  group.scale.setScalar(0.305);
  group.position.set(-9.15, 0, -12.2);
  group.name = "Дворцовая площадь";
  const plaster = palace.material;
  plaster.colorNode = plaster.colorNode.mul(new T.Color(0x8294ba));
  plaster.emissiveNode = plaster.emissiveNode.mul(0.59).add(new T.Color(0x1e2d4a));
  group.traverse((obj) => {
    if (!obj.isMesh) return;
    obj.receiveShadow = obj.castShadow = false;
    if (obj.material.vertexColors || obj.isInstancedMesh) {
      obj.material.color?.set(0x687399);
      obj.material.roughness = 0.94;
    }
  });
  paving(group, randomSequence(1801));
  const ground = group.getObjectByName("Мощение");
  ground.material.color.set(0x707b94);
  ground.material.roughness = 1;
  ground.material.bumpScale = 0.015;
  ground.material.map.repeat.set(0.44, 0.44);
  ground.material.bumpMap.repeat.set(0.44, 0.44);
  return group;
}
