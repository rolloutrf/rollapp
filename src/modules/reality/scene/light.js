import * as T from "three/webgpu";
import { vec, rng } from "./world.js";
import { makeSpirit, makeEmbodiment } from "./spirit.js";
import {
  Fn,
  uniform,
  attribute,
  cameraProjectionMatrix,
  modelViewMatrix,
  cameraViewMatrix,
  normalViewGeometry,
  positionViewDirection,
  positionWorld,
  positionGeometry,
  uv,
  varying,
  float,
  vec2,
  vec3,
  vec4,
  sin,
  cos,
  abs,
  atan,
  fwidth,
  max,
  mix,
  smoothstep,
  exp,
  texture,
} from "three/tsl";

const additive = { transparent: true, depthWrite: false, blending: T.AdditiveBlending };

// Project on axes perpendicular to the eye ray so the image stays centred
// even when the observer turns around an off-axis sphere.
function lens() {
  const eye = positionViewDirection,
    n = normalViewGeometry;
  const x = vec3(0, 1, 0).cross(eye).normalize();
  const p = vec2(n.dot(x), n.dot(eye.cross(x)));
  return { p, theta: atan(p.y, p.x), edge: n.dot(eye).saturate().oneMinus(), eye, n };
}

function glass(time, view, source, soul, main, phase) {
  const mat = new T.MeshBasicNodeMaterial({ transparent: !main, depthWrite: main });
  const hover = uniform(0),
    intensity = uniform(1),
    seed = uniform(phase);
  mat.fragmentNode = Fn(() => {
    const { p, theta, edge, eye, n } = lens();
    const amber = soul ? vec3(0.085, 0.59, 1) : vec3(1, 0.55, 0.16);
    // Radial magnification, with slight dispersion in the thicker outer ring.
    // Both TSL backends expose render targets from the top left.
    const imagePlane = p.mul(vec2(1, -1));
    const centre = imagePlane
      .mul(edge.mul(0.101).add(0.392))
      .add(0.5)
      .add(eye.xy.mul(vec2(0.018, 0.012)));
    const vision = texture(view, centre);
    const separation = imagePlane.mul(edge.pow2().mul(0.013));
    const image = main
      ? vec3(vision.sample(centre.add(separation)).r, vision.g, vision.sample(centre.sub(separation)).b)
      : vision.rgb;
    const fresnel = edge.pow(3.7).mul(0.965).add(0.035);
    const angle = theta.mul(5).add(time.mul(0.67)).add(seed);
    const coast = sin(angle)
      .mul(0.021)
      .add(cos(theta.mul(9).sub(time)).mul(0.013));
    const ripple = exp(abs(edge.sub(0.53).add(coast)).mul(-62));
    const arc = sin(theta.mul(4).add(time.mul(0.42)).add(seed))
      .mul(0.29)
      .add(sin(theta.mul(9).sub(time)).mul(0.15))
      .add(0.5);
    const sky = smoothstep(0.18, 0.87, p.y);
    const glint = abs(p.y).pow(18);
    // Reflect the common light in every glass shell, including during orbit.
    const light = cameraViewMatrix.mul(vec4(vec3(...source.toArray()).sub(positionWorld), 0)).xyz.normalize();
    const spec = n.dot(light.add(eye).normalize()).saturate();
    const reflex = vec3(1, 0.82, 0.56).mul(spec.pow(142).mul(0.28).add(spec.pow(1280).mul(2.7)));
    const environment = vec3(0.44, 0.68, 1).mul(sky.mul(0.21).add(edge.pow2().mul(0.15)));
    const caustic = amber.mul(
      arc
        .mul(ripple)
        .mul(0.25)
        .add(hover.mul(0.14))
        .add(edge.pow(1.7).mul(arc.add(hover).add(0.16)).mul(0.43))
        .add(fresnel.mul(arc.add(glint).add(hover)).mul(3.8)),
    );
    const rim = (soul ? vec3(0.38, 0.85, 1) : vec3(1, 0.79, 0.45)).mul(glint.mul(0.85));
    const base = mix(image, vec3(0.006, 0.024, 0.056), fresnel.mul(0.58).add(0.035));
    return vec4(base.add(caustic).add(environment).add(reflex).add(rim), intensity);
  })();
  return { mat, hover, intensity };
}

function spriteMap(type) {
  const canvas = document.createElement("canvas");
  const n = 256;
  canvas.width = canvas.height = n;
  const c = canvas.getContext("2d");
  let gradient = c.createRadialGradient(128, 128, 0, 128, 128, 128);
  const stops =
    type === "globe"
      ? [
          [0, 0],
          [0.52, 0],
          [0.62, 0.02],
          [0.65, 0.12],
          [0.662, 0.84],
          [0.668, 0.97],
          [0.68, 0.4],
          [0.705, 0.14],
          [0.76, 0.045],
          [0.92, 0.007],
          [1, 0],
        ]
      : [
          [0, 1],
          [0.045, 1],
          [0.095, 0.91],
          [0.18, 0.53],
          [0.32, 0.23],
          [0.56, 0.065],
          [0.8, 0.011],
          [1, 0],
        ];
  for (const [p, a] of stops) gradient.addColorStop(p, "rgba(255,255,255," + a + ")");
  c.fillStyle = gradient;
  c.fillRect(0, 0, n, n);
  const tex = new T.CanvasTexture(canvas);
  return tex;
}
const glowMap = spriteMap("point"),
  auraMap = spriteMap("globe");
const geometry = new T.SphereGeometry(1, 64, 48);
const smallGeo = new T.SphereGeometry(1, 24, 16);
// Fixed light positions, animated radiance. Batch a hundred-plus halos into
// three instanced draws (rims, glows and the two depth-independent heart lights).
function flarePool(sky) {
  const entries = [];
  const batches = [];
  function flare(parent, pos, w, h, color, opacity = 1, map = glowMap, depthTest = true) {
    const item = {
      parent,
      pos: pos.clone().add(parent.position),
      w,
      h,
      color: new T.Color(color),
      opacity,
      map,
      depthTest,
    };
    entries.push(item);
    return item;
  }
  function build() {
    for (const [map, depthTest] of [
      [glowMap, true],
      [auraMap, true],
      [glowMap, false],
    ]) {
      const list = entries.filter((e) => e.map === map && e.depthTest === depthTest);
      const g = new T.InstancedBufferGeometry().copy(new T.PlaneGeometry());
      g.instanceCount = list.length;
      function attrib(name, n, get) {
        const values = new Float32Array(list.flatMap(get));
        const a = new T.InstancedBufferAttribute(values, n);
        g.setAttribute(name, a);
        return a;
      }
      attrib("flareCenter", 3, (s) => s.pos.toArray());
      attrib("flareSize", 2, (s) => [s.w, s.h]);
      const light = attrib("radiance", 4, (s) => [...s.color.toArray(), s.opacity]);
      light.setUsage(T.DynamicDrawUsage);
      const mat = new T.MeshBasicNodeMaterial({ ...additive, depthTest });
      const origin = modelViewMatrix.mul(vec4(attribute("flareCenter", "vec3"), 1));
      const offset = attribute("flareSize", "vec2").mul(positionGeometry.xy);
      mat.vertexNode = cameraProjectionMatrix.mul(vec4(origin.xy.add(offset), origin.zw));
      const rgba = attribute("radiance", "vec4");
      mat.fragmentNode = vec4(rgba.rgb, rgba.a.mul(texture(map, uv()).a));
      const billboards = new T.Mesh(g, mat);
      billboards.frustumCulled = false;
      billboards.renderOrder = 3;
      sky.add(billboards);
      batches.push({ list, light });
    }
  }
  function refresh() {
    for (const { list, light } of batches) {
      for (let i = 0; i < list.length; i++) {
        const item = list[i],
          owner = item.parent;
        light.setW(i, owner.visible && owner.parent.visible ? item.opacity : 0);
      }
      light.needsUpdate = true;
    }
  }
  return { flare, build, refresh };
}

// Interference of light on a thin shell. The image at the centre stays clear.
export function makeField(time, p, r, side) {
  const material = new T.MeshBasicNodeMaterial(additive);
  const emphasis = uniform(0);
  material.fragmentNode = Fn(() => {
    const { p, theta } = lens();
    const a = theta.mul(side),
      d = p.length().mul(1.32);
    const width = max(0.004, fwidth(d).mul(0.62));
    const k = sin(a.mul(5).add(time.mul(1.3)))
      .mul(0.5)
      .add(0.5);
    const b = cos(a.mul(7).sub(time.mul(0.78)))
      .mul(0.5)
      .add(0.5);
    let v = float(0);
    for (let i = 0; i < 5; i++) {
      const m = i / 4;
      const r = sin(
        a
          .mul(4)
          .add(time)
          .add(m * 2),
      )
        .mul(0.025)
        .add(
          cos(
            a
              .mul(3)
              .sub(time.mul(0.73))
              .sub(m * 6),
          ).mul(0.029),
        )
        .add(1.035 + m * 0.109);
      const pulse = sin(
        a
          .mul(6)
          .add(time.mul(1.6))
          .add(m * 3),
      )
        .mul(0.4)
        .add(0.42);
      v = v.add(exp(abs(d.sub(r)).div(width).negate()).mul(pulse));
    }
    const edge = exp(abs(d.sub(1.01)).mul(-13));
    const glint = max(0, sin(a.mul(11).add(time.mul(0.4))))
      .pow(62)
      .mul(exp(abs(d.sub(1.118)).mul(-62)));
    const color = vec3(0.035, 0.49, 1)
      .mul(edge.mul(k.mul(0.21).add(0.51)).add(v.mul(0.24)))
      .add(vec3(0.42, 0.98, 1).mul(glint.mul(1.8).add(v.mul(b.mul(0.31).add(0.27)))));
    const mask = smoothstep(0.918, 1, d).mul(smoothstep(1.22, 1.302, d).oneMinus());
    return vec4(color, emphasis.mul(0.32).add(0.7).mul(mask));
  })();
  const field = new T.Mesh(geometry, material);
  field.emphasis = emphasis;
  field.position.copy(p);
  field.scale.setScalar(1.32 * r);
  field.renderOrder = 3;
  return field;
}

// Woven filaments share an animated shader, so no CPU geometry updates are needed.
export function currents(paths, time, visibility) {
  const random = rng(883),
    p = [],
    data = [],
    seeds = [],
    anchors = [];
  function vertex(v, a, b, c, d) {
    p.push(...v.toArray());
    data.push(a, b, c, d);
  }
  for (const [a, b, c, d, count, power, shake] of paths) {
    for (let j = 0; j < count; j++) {
      const spread = 0.92 * random() ** 2;
      const bend = () => vec(random() - 0.5, random() - 0.5, random() - 0.5).multiplyScalar(spread);
      const curve = new T.CubicBezierCurve3(a, b.clone().add(bend()), c.clone().add(bend()), d);
      const brightness = power * (0.14 + random() ** 4 * 0.88);
      const s = random() * 27;
      const step = 42;
      for (let i = 0; i <= step; i++) {
        const x = i / step;
        const point = curve.getPoint(x);
        if (i > 0) vertex(point, x, brightness, s, shake);
        if (i < step) vertex(point, x, brightness, s, shake);
        if (random() < 0.042) {
          anchors.push(point.x, point.y, point.z);
          seeds.push(random(), s, 0.8 + random() * 2);
        }
      }
    }
  }
  const g = new T.BufferGeometry();
  g.setAttribute("position", new T.Float32BufferAttribute(p, 3));
  g.setAttribute("strandInfo", new T.Float32BufferAttribute(data, 4));
  const lineMaterial = new T.LineBasicNodeMaterial(additive);
  const meta = attribute("strandInfo", "vec4");
  const u = meta.x,
    seed = meta.z;
  const speed = u.mul(9).sub(time.mul(0.6)).add(seed);
  const phase = seed.add(time.mul(0.47));
  lineMaterial.positionNode = Fn(() => {
    const offset = vec3(
      cos(speed).add(sin(speed.mul(2.35)).mul(0.46)),
      sin(phase.add(u.mul(13))).add(cos(seed.mul(0.6).sub(u.mul(7)).add(time.mul(0.8))).mul(0.64)),
      cos(phase.add(u.mul(8))),
    );
    return positionGeometry.add(offset.mul(sin(u.mul(Math.PI)).mul(meta.w)));
  })();
  const light = varying(
    Fn(() => {
      const pulse = max(0, cos(u.mul(7.3).sub(time.mul(1.15)).add(seed))).pow(18);
      const warmth = sin(speed.mul(0.8)).mul(0.17).add(pulse.mul(0.44)).add(0.79);
      const intensity = meta.y.mul(
        sin(phase.add(u.mul(4)))
          .mul(0.13)
          .add(pulse.mul(0.65))
          .add(0.32),
      );
      return vec4(1, warmth.mul(0.53), warmth.mul(0.19), intensity.mul(visibility));
    })(),
  );
  lineMaterial.fragmentNode = light;
  const lines = new T.LineSegments(g, lineMaterial);
  lines.renderOrder = 1;

  // WebGPU points are always one pixel. A single instanced draw of
  // eye-facing quads keeps dust round and softly luminous on either backend.
  const dustGeo = new T.InstancedBufferGeometry();
  dustGeo.copy(new T.PlaneGeometry(1, 1));
  dustGeo.instanceCount = anchors.length / 3;
  dustGeo.setAttribute("anchor", new T.InstancedBufferAttribute(new Float32Array(anchors), 3));
  dustGeo.setAttribute("trail", new T.InstancedBufferAttribute(new Float32Array(seeds), 3));
  const sparkMat = new T.MeshBasicNodeMaterial(additive);
  const trail = attribute("trail", "vec3");
  const k = time.mul(0.56).add(trail.y);
  const origin = attribute("anchor", "vec3").add(
    vec3(sin(k.mul(1.2)), cos(k.mul(1.64)), sin(k)).mul(trail.x.mul(0.165)),
  );
  const center = modelViewMatrix.mul(vec4(origin, 1));
  sparkMat.vertexNode = cameraProjectionMatrix.mul(
    vec4(center.xy.add(positionGeometry.xy.mul(trail.z.mul(0.033))), center.zw),
  );
  const glow = varying(
    sin(k.mul(3))
      .mul(0.5)
      .add(0.5)
      .pow(3)
      .mul(0.96)
      .add(0.05)
      .mul(smoothstep(0.5, 3, center.z.negate())),
  );
  const d2 = uv().sub(0.5).length().pow2();
  const alpha = exp(d2.mul(-51))
    .add(exp(d2.mul(-18)).mul(0.27))
    .mul(glow)
    .mul(visibility);
  sparkMat.fragmentNode = vec4(1, 0.71, 0.32, alpha);
  const sparks = new T.Mesh(dustGeo, sparkMat);
  sparks.frustumCulled = false;
  lines.add(sparks);
  return lines;
}

// A narrow diffraction star inside the broader luminous crown. The camera
// sees the same six blades at every angle, while fine rays shift with time.
function sourceGlare(time) {
  const material = new T.SpriteNodeMaterial(additive);
  material.fragmentNode = Fn(() => {
    const xy = uv().sub(0.5).mul(2);
    const a = atan(xy.y, xy.x);
    const r = xy.length();
    const f = sin(a.mul(3).add(0.18)).abs();
    const streak = exp(f.mul(r).mul(-49)).mul(exp(r.mul(-3.9)));
    const phase = cos(a.mul(23).sub(time.mul(0.18)))
      .mul(2.7)
      .add(time.mul(0.14));
    const fine = sin(a.mul(54).add(phase)).mul(0.5).add(0.5);
    const haze = exp(r.mul(-7.7)).mul(fine.pow(3).mul(1.4).add(0.12));
    const edge = smoothstep(0.6, 1, r).oneMinus();
    return vec4(vec3(1, 0.69, 0.27), streak.mul(0.88).add(haze).mul(edge));
  })();
  const star = new T.Sprite(material);
  star.scale.setScalar(3.85);
  star.renderOrder = 3;
  return star;
}

export function makeHeavens(time, views, m, people) {
  const sky = new T.Group();
  const pool = flarePool(sky),
    flare = pool.flare;
  const rand = rng(71);
  const orbs = [],
    paths = [],
    links = [],
    visibility = uniform(1);
  const source = vec(0, 7.66 + m * 1.95, -0.85);
  const core = new T.Group();
  core.position.copy(source);
  sky.add(core);
  flare(core, vec(), 17, 5.4, 0xff781b, 0.57);
  const corona = flare(core, vec(), 10.3, 3.45, 0xffa327, 0.83);
  flare(core, vec(), 10, 0.8, 0xffbf61, 0.72);
  flare(core, vec(), 6, 0.22, 0xffedb6, 0.66);
  flare(core, vec(), 2.25, 1.84, 0xffe793, 1.25);
  flare(core, vec(), 1.1, 1.1, 0xfff8dc, 1.72);
  flare(core, vec(), 0.44, 3.2, 0xffd794, 0.5);
  const bead = new T.Mesh(new T.SphereGeometry(0.104, 32, 24), new T.MeshBasicMaterial({ color: 0xffffff }));
  core.add(bead, sourceGlare(time));
  // A broad, rotating crown of light above the emission point.
  for (let n = 0; n < 63; n++) {
    const angle = n * 2.39996;
    const d = vec(Math.cos(angle), 0, Math.sin(angle));
    const h = rand();
    paths.push([
      source,
      source
        .clone()
        .addScaledVector(d, rand() + 0.82)
        .add(vec(0, h * 0.51 - 0.48, 0)),
      source
        .clone()
        .addScaledVector(d, 2.6 + rand() * 2)
        .add(vec(0, h * 0.88 - 0.64, 0)),
      source
        .clone()
        .addScaledVector(d, 4 + rand() * 6)
        .add(vec(0, 1.4 + rand() * 3, 0)),
      5,
      0.57,
      0.056,
    ]);
  }
  sky.add(currents(paths.splice(0), time, uniform(0.88)));
  function orb(id, x, y, z, r, view, main = false) {
    const p = vec(x, y, z);
    const cluster = new T.Group();
    sky.add(cluster);
    const soul = id === "woman" || id === "man";
    const { mat, hover, intensity } = glass(time, views[view].texture, source, soul, main, rand() * 6.28);
    const ball = new T.Mesh(main ? geometry : smallGeo, mat);
    ball.scale.setScalar(r);
    ball.position.copy(p);
    cluster.add(ball);
    const halo = flare(cluster, p, 3 * r, 3 * r, soul ? 0x5decff : 0xffbf64, main ? 0.85 : 0.68, auraMap);
    const top = p.clone().add(vec(0, r, 0));
    const foot = p.clone().sub(vec(0, r, 0));
    const glints = [];
    for (const x of [top, foot]) {
      if (main) {
        flare(cluster, x, r * 0.97, r * 0.135, soul ? 0x95ffff : 0xffdb90);
        flare(cluster, x, r * 0.27, r * 0.3, soul ? 0xd2ffff : 0xffedd1);
      }
      glints.push(flare(cluster, x, r * 1.03, r * 0.58, soul ? 0x39b6ff : 0xffad3f, 0.65));
    }
    const record = { id, ball, hover, intensity, halo, main, p, r, view, glints, cluster, soul };
    orbs.push(record);
    if (soul) {
      const side = Math.sign(x);
      const chest = people[id].group.position
        .clone()
        .add(people[id].chest ?? (id === "woman" ? vec(0.33, 1.035, 0.25) : vec(-0.27, 1.1, 0.25)));
      const spirit = makeSpirit(time, source, record, side);
      const body = makeEmbodiment(time, record, side, chest);
      const field = makeField(time, p, r, side);
      const spark = new T.Group();
      cluster.add(spark);
      const heart = flare(spark, chest, 0.92, 0.92, 0x1dafff, 0.86, glowMap, false);
      flare(spark, chest, 0.38, 0.38, 0xa7ffff, 1, glowMap, false);
      flare(spark, chest, 0.55, 0.043, 0x8ffbff, 0.86, glowMap, false);
      links.push({ id, spirit, body, field, heart, chest, spark, orb: record });
      cluster.add(spirit.group, body.group, field);
      return;
    }
    const midx = x * 0.57;
    paths.push([
      source,
      vec(midx, 0.75 * source.y + 0.25 * top.y, z * 0.44 - 1.2),
      vec(x * 0.99, top.y + 0.45, z - 0.17),
      top,
      main ? 26 : 7,
      main ? 1.0 : 0.67,
      0.067,
    ]);
    const end = vec(rand() * 2.45 - 1.48, 2.85 + rand() * 0.18, -0.09 + rand() * 0.4);
    if (main || rand() < 0.79)
      paths.push([
        foot,
        foot.clone().add(vec(0.26 - x * 0.085, -0.68, -0.34)),
        end.clone().add(vec(x * 0.13, 0.45, 0.08)),
        end,
        main ? 19 : 5,
        main ? 0.97 : 0.7,
        0.059,
      ]);
  }
  const dx = 3.41 - 1.61 * m;
  const yy = 4.67 + m * 0.91;
  orb("woman", -dx, yy, 0.6, 0.984 - 0.34 * m, 0, true);
  orb("pine", 0, 4.97 + m * 1.01, 0.14, 1.024 - 0.29 * m, 1, true);
  if (people.man) orb("man", dx, yy, 0.6, 0.984 - 0.34 * m, 2, true);
  const groups = [
    [1.87, 5.83, -0.22, 0.275],
    [1.67, 4.07, 0.78, 0.233],
    [2.38, 3.56, 0.09, 0.141],
    [4.98, 5.63, -0.25, 0.316],
    [5.56, 4.28, -0.62, 0.46],
    [5.2, 3.76, -2.35, 0.148],
    [6.32, 5.95, -1.6, 0.23],
    [7.08, 4.95, -0.8, 0.26],
    [0.78, 3.72, 0.27, 0.11],
    [2.84, 6.4, -1.25, 0.104],
    [7.02, 3.84, -1.92, 0.14],
    [2.07, 5.1, 1.05, 0.074],
    [1.52, 6.78, -2.3, 0.119],
    [5.27, 4.78, 0.62, 0.123],
  ];
  for (const side of [-1, 1]) {
    for (const [x, y, z, r] of groups) {
      if (m > 0.5 && x > 5.8) continue;
      const choice = 3 + Math.floor(rand() * 4);
      orb(
        "minor",
        side * x * (1 - 0.47 * m),
        y + (y - 3) * m * 0.57 + (rand() - 0.5) * 0.24,
        z + rand() * 0.25,
        r * (1 - 0.29 * m),
        choice,
      );
    }
  }
  const rays = currents(paths, time, visibility);
  sky.add(rays);
  const islandGlow = new T.Group();
  sky.add(islandGlow);
  for (let i = 0; i < 14; i++) {
    const w = 0.43 + rand() * 0.53;
    flare(islandGlow, vec(rand() * 1.63 - 1.66, 2.87 + rand() * 0.17, rand() * 0.67), w, w * 0.77, 0xffab37, 0.64);
  }
  pool.build();
  function update(choice, mode) {
    const v = time.value;
    const soul = mode === "soul" || mode === "soulMan";
    const focus = mode === "spirit" || soul;
    const overview = mode === "all";
    islandGlow.visible = rays.visible = !focus;
    visibility.value = overview ? 0.36 : 0.76;
    for (const link of links) {
      link.spirit.update(mode === "spirit" ? 1 : 0.34);
      link.body.update(soul ? 0.93 : 0.12);
      link.spark.visible = link.body.group.visible = mode !== "spirit";
      link.field.emphasis.value = soul ? 1 : 0.12;
      link.heart.opacity = 0.77 + 0.21 * Math.sin(v * 2.9 + link.chest.x);
    }
    corona.opacity = 0.82 + 0.13 * Math.sin(v * 1.09);
    for (const o of orbs) {
      o.cluster.visible = !focus || (soul ? o.id === (mode === "soul" ? "woman" : "man") : o.soul);
      const isHover = o === choice;
      const a = o.main || isHover ? 1 : overview ? 0.31 : 0.77;
      o.hover.value = isHover ? 0.72 : 0;
      o.intensity.value = a;
      for (const light of o.glints) light.opacity = a * 0.65;
      o.halo.opacity = isHover ? 1 : a * ((o.main ? 0.83 : 0.67) + 0.13 * Math.sin(v * 1.22 + o.p.x));
    }
    pool.refresh();
  }
  function dispose() {
    sky.traverse((child) => {
      if (child.isMesh || child.isPoints || child.isLine || child.isSprite) child.material.dispose();
      if (!child.isSprite && child.geometry && child.geometry !== geometry && child.geometry !== smallGeo)
        child.geometry.dispose();
    });
  }
  return { sky, orbs, source, links, update, dispose };
}
