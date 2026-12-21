import * as T from "three/webgpu";
import { unzlibSync } from "three/addons/libs/fflate.module.js";
const female = new URL("./female.bin", import.meta.url);
const male = new URL("./male.bin", import.meta.url);
import f0 from "./female0.webp";
import f1 from "./female1.webp";
import f2 from "./female2.webp";
import m0 from "./male0.webp";
import m1 from "./male1.webp";
import m2 from "./male2.webp";

// Microsoft Rocketbox, Female_Adult_01 and Male_Adult_08. The chair pose
// and arm adjustments are baked in metres. Keep heads separate for POV.
export async function leadActors() {
  const loader = new T.TextureLoader();
  async function load(url, files) {
    const [bytes, ...maps] = await Promise.all([
      fetch(url).then((r) => r.arrayBuffer()),
      ...files.map((file) => loader.loadAsync(file)),
    ]);
    const buffer = unzlibSync(new Uint8Array(bytes));
    const words = new Uint16Array(buffer.buffer, buffer.byteOffset, buffer.byteLength / 2);
    const signed = new Int16Array(words.buffer, words.byteOffset, words.length);
    const parts = [];
    let k = 0;
    while (k < words.length) {
      const n = words[k++],
        size = words[k++],
        slot = words[k++];
      const xyz = new Float32Array(n * 3),
        uv = new Float32Array(n * 2);
      for (let i = 0; i < n; i++) {
        for (let j = 0; j < 3; j++) xyz[i * 3 + j] = signed[k++] / 10000;
        for (let j = 0; j < 2; j++) uv[i * 2 + j] = signed[k++] / 16000;
      }
      const geo = new T.BufferGeometry();
      geo.setAttribute("position", new T.BufferAttribute(xyz, 3));
      geo.setAttribute("uv", new T.BufferAttribute(uv, 2));
      geo.setIndex(new T.BufferAttribute(words.slice(k, k + size), 1));
      k += size;
      geo.computeVertexNormals();
      const map = maps[slot];
      map.flipY = false;
      map.colorSpace = T.SRGBColorSpace;
      map.anisotropy = 4;
      parts.push({ geo, slot, map });
    }
    return parts;
  }
  const sets = await Promise.all([load(female, [f0, f1, f2]), load(male, [m0, m1, m2])]);
  return function actor(kind, feminine = kind === "woman") {
    const left = kind === "woman",
      group = new T.Group(),
      head = new T.Group(),
      figure = new T.Group();
    group.name = kind;
    group.add(figure);
    figure.add(head);
    for (const { geo, slot, map } of sets[feminine ? 0 : 1]) {
      const mat = new T.MeshStandardMaterial({
        map: map.clone(),
        roughness: 0.81,
        side: T.DoubleSide,
        alphaTest: slot === 2 ? 0.48 : 0,
      });
      (slot ? head : figure).add(new T.Mesh(geo.clone(), mat));
    }
    const seat = new T.Mesh(new T.BoxGeometry(0.82, 0.53, 0.69), new T.MeshStandardMaterial({ color: 0x485264 }));
    seat.position.set(0, 0.265, -0.34);
    figure.add(seat);
    const rim = new T.Mesh(
      new T.BoxGeometry(0.84, 0.023, 0.71),
      new T.MeshStandardMaterial({ color: 0xc49555, metalness: 0.42 }),
    );
    rim.position.set(0, 0.49, -0.34);
    figure.add(rim);
    const eye = feminine ? new T.Vector3(0.02, 1.324, -0.009) : new T.Vector3(-0.015, 1.566, -0.054);
    const focus = feminine ? new T.Vector3(-0.131, 1.084, 0.23) : new T.Vector3(0.195, 1.482, 0.275);
    if (feminine) {
      const bead = new T.Mesh(new T.SphereGeometry(0.016, 24, 16), new T.MeshBasicMaterial({ color: 0xffedac }));
      bead.position.copy(focus);
      figure.add(bead);
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 128;
      const ctx = canvas.getContext("2d"),
        gradient = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
      gradient.addColorStop(0, "#fffbcf");
      gradient.addColorStop(0.18, "#ffb43c99");
      gradient.addColorStop(0.48, "#ffae3d28");
      gradient.addColorStop(1, "#ff882200");
      ctx.fillStyle = gradient;
      ctx.fillRect(0, 0, 128, 128);
      const halo = new T.Sprite(
        new T.SpriteMaterial({ map: new T.CanvasTexture(canvas), blending: T.AdditiveBlending, depthWrite: false }),
      );
      halo.position.copy(focus);
      halo.scale.setScalar(0.19);
      figure.add(halo);
      const glow = new T.PointLight(0xffb247, 0.065, 0.27);
      glow.position.copy(focus);
      figure.add(glow);
    }
    figure.rotation.y = left ? 1.08 : -1.08;
    figure.updateMatrix();
    const chest = new T.Vector3(0, feminine ? 1.1 : 1.19, feminine ? -0.1 : -0.15).applyMatrix4(figure.matrix);
    return { group, head, chest, eye: eye.applyMatrix4(figure.matrix), focus: focus.applyMatrix4(figure.matrix) };
  };
}
