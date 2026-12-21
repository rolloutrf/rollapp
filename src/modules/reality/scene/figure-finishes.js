import * as T from "three/webgpu";
import { positionLocal as P, normalLocal, texture, vec2, vec3, smoothstep, mix, max, float, bumpMap } from "three/tsl";

// A small, seamless atlas shared by all the people and their rocks. Its RGB
// channels contain eroded stone, fine grit, and crossed threads respectively.
let grains;
function getGrain() {
  if (grains) return grains;
  const n = 256,
    pixels = new Uint8Array(n * n * 4);
  let seed = 87;
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  const base = Float32Array.from({ length: n * n }, random);
  const noise = (x, y, period) => {
    const i = Math.floor(x),
      j = Math.floor(y),
      k = period - 1;
    const get = (a, b) => base[(a & k) * n + (b & k)];
    const u = x - i,
      v = y - j;
    return (get(i, j) * (1 - u) + get(i + 1, j) * u) * (1 - v) + (get(i, j + 1) * (1 - u) + get(i + 1, j + 1) * u) * v;
  };
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const index = (j * n + i) * 4;
      let height = 0;
      for (let w = 8; w <= n; w *= 2) height += noise((i * w) / n, (j * w) / n, w) * Math.pow(8 / w, 0.47);
      pixels[index] = Math.min(255, height * 92);
      pixels[index + 1] = Math.round(random() * 255);
      const knot = Math.sin(Math.PI * (i + j * 0.5)) * 0.5 + 0.5;
      pixels[index + 2] = 80 + 54 * knot + 53 * ((i & 3) === 2 ? 1 : 0) + 60 * random();
      pixels[index + 3] = 255;
    }
  grains = new T.DataTexture(pixels, n, n);
  grains.wrapS = grains.wrapT = T.RepeatWrapping;
  grains.generateMipmaps = true;
  grains.magFilter = T.LinearFilter;
  grains.minFilter = T.LinearMipMapLinearFilter;
  grains.needsUpdate = true;
  return grains;
}

export function stoneFinish(stone, w) {
  const mat = stone.material;
  // Use a different projection for steep facets to avoid stretched veins.
  const side = mix(P.xy, P.zy, smoothstep(0.39, 0.76, normalLocal.x.abs()));
  const uv = mix(side, P.xz, smoothstep(0.35, 0.82, normalLocal.y.abs()));
  const detail = texture(getGrain(), uv.mul(1.81));
  const g = texture(getGrain(), uv.mul(0.48)).r.mul(0.64).add(detail.r.mul(0.36));
  const dry = smoothstep(0.002, 0.144, P.y);
  const up = smoothstep(0.04, 0.93, normalLocal.y);
  const moss = smoothstep(0.555, 0.71, g.add(up.mul(0.102))).mul(dry);
  const rock = vec3(0.23, 0.235, 0.244).add(g.mul(0.93)).add(detail.g.mul(0.53));
  const growth = vec3(0.36, 0.55, 0.184).mul(detail.g.mul(0.74).add(0.5));
  const contact = (x, z, rx, rz) => smoothstep(0.58, 1.36, P.xz.sub(vec2(x, z)).div(vec2(rx, rz)).length()).oneMinus();
  const occlusion = max(
    contact(-0.16, 0, 0.408, 0.422),
    max(contact(w ? 0.097 : 0.879, 0.15, 0.234, 0.142), contact(w ? 0.16 : 0.709, -0.15, 0.234, 0.142)),
  );
  mat.colorNode = mix(rock, growth, moss).mul(dry.mul(0.56).add(0.44)).mul(occlusion.mul(0.8).oneMinus());
  mat.normalNode = bumpMap(detail.r, float(1.35));
  mat.roughnessNode = dry.mul(0.21).add(0.685);
  return stone;
}

// A procedural map in the plane of the hand. Draw the flexion lines relative to
// each joint, so they stay attached to the fingers when the camera orbits.
function palmarTexture(fingers) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 512;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, 512, 512);
  ctx.setTransform(1024, 0, 0, -1024, 404, 1676);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  function crease(a, b, c, width = 0.0014) {
    for (const [k, alpha, y, bright] of [
      [4, 0.08, 0, false],
      [1, 0.35, 0, false],
      [0.58, 0.26, 0.0013, true],
    ]) {
      ctx.beginPath();
      ctx.moveTo(a[0], a[1] + y);
      ctx.quadraticCurveTo(b[0], b[1] + y, c[0], c[1] + y);
      ctx.strokeStyle = bright ? "#fff7db" : "#812e20";
      ctx.globalAlpha = alpha;
      ctx.lineWidth = k * width;
      ctx.stroke();
    }
  }
  function blush(x, y, r, ink = "#e9665c", strength = 0.24) {
    const dye = ctx.createRadialGradient(x, y, 0, x, y, r);
    dye.addColorStop(0, ink);
    dye.addColorStop(1, "#fff");
    ctx.globalCompositeOperation = "multiply";
    ctx.fillStyle = dye;
    ctx.globalAlpha = strength;
    ctx.fillRect(x - r, y - r, 2 * r, 2 * r);
    ctx.globalCompositeOperation = "source-over";
  }
  blush(-0.225, 1.29, 0.08);
  blush(-0.125, 1.338, 0.064);
  blush(-0.19, 1.355, 0.076, "#b5765f", 0.21);
  blush(-0.354, 1.426, 0.047);
  fingers.forEach(([len, , dz], i) => {
    const x = -0.27 + i * 0.049,
      y = 1.421 - Math.max(0, i - 1.5) * 0.014;
    blush(x + dz, y + len, 0.038);
    blush(x, y, 0.035);
    for (const f of [0.025, 0.075, 0.437, 0.477, 0.777]) {
      const cx = x + dz * f,
        cy = y + len * f,
        w = 0.015 - i * 0.001;
      const m = -dz / len;
      crease([cx - w, cy - m * w], [cx, cy - 0.006], [cx + w, cy + m * w], f === 0.437 ? 0.0019 : 0.00115);
    }
  });
  crease([-0.256, 1.406], [-0.189, 1.369], [-0.111, 1.38], 0.002);
  crease([-0.272, 1.396], [-0.19, 1.369], [-0.146, 1.316], 0.0023);
  crease([-0.28, 1.401], [-0.178, 1.358], [-0.228, 1.289], 0.0021);
  crease([-0.278, 1.393], [-0.186, 1.346], [-0.225, 1.31], 0.0011);
  crease([-0.213, 1.294], [-0.186, 1.368], [-0.201, 1.397], 0.0011);
  crease([-0.26, 1.281], [-0.21, 1.268], [-0.166, 1.285]);
  crease([-0.253, 1.272], [-0.21, 1.266], [-0.177, 1.274]);
  crease([-0.337, 1.39], [-0.321, 1.399], [-0.323, 1.415]);
  crease([-0.309, 1.366], [-0.286, 1.38], [-0.302, 1.396]);
  const t = new T.CanvasTexture(canvas);
  return t;
}

export function figureFinish(mesh, fingers) {
  const mat = mesh.material;
  const atlas = getGrain();
  const detail = texture(atlas, P.xy.add(P.z.mul(vec2(0.61, 0.37))).mul(2.53));
  const weave = detail.b.mul(0.56).add(detail.g.mul(0.127)).add(0.61);
  mat.colorNode = vec3(weave);
  if (fingers) {
    const uv = P.zy.mul(2).add(vec2(404 / 512, 1 - 1676 / 512));
    const lines = palmarTexture(fingers);
    mat.addEventListener("dispose", () => lines.dispose());
    const palm = texture(lines, uv);
    const surface = smoothstep(0.695, 0.79, P.x).mul(smoothstep(-0.12, 0.63, normalLocal.x.negate()));
    mat.colorNode = mix(
      mat.colorNode,
      vec3(1.11, 1.12, 1.13).mul(palm.rgb.pow(1.1)).mul(detail.g.mul(0.13).add(0.94)),
      surface,
    );
  }
  mat.roughnessNode = detail.r.mul(0.3).add(0.57);
  return mesh;
}
