import { bronzeWork } from "./bronze.js";
import * as T from "three/webgpu";
import { lanterns } from "./illumination.js";
import { promenades } from "./promeneurs.js";
import { landmarks } from "./landmarks.js";
import { paving } from "./paving.js";
import { surroundings } from "./surroundings.js";

export async function createSquare() {
  const group = new T.Group();
  group.name = "Дворцовая площадь";
  let seed = 1834;
  const rand = () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296;
  await landmarks(group);
  paving(group, rand);
  surroundings(group, rand);
  bronzeWork(group);
  const walks = promenades();
  group.add(walks);
  group.userData.update = walks.userData.update;
  lanterns(group);
  return group;
}
