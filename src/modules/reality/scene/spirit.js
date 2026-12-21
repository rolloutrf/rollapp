import * as T from "three/webgpu";
import {
  Fn,
  attribute,
  cameraProjectionMatrix,
  modelViewMatrix,
  positionGeometry,
  uniform,
  uv,
  vec3,
  vec4,
  sin,
  cos,
  fract,
  exp,
  fwidth,
  max,
  smoothstep,
} from "three/tsl";

// The two branches share a clock. Sample by arc length so the same pulse
// travels from the common origin to both observers at a constant speed.
export function makeSpirit(time, source, orb, side) {
  const top = orb.p.clone();
  top.y += orb.r;
  const span = top.clone().sub(source);
  const path = new T.CubicBezierCurve3(
    source,
    source.clone().add(new T.Vector3(0.54 * span.x, -0.035 * span.y, 0.5 * span.z)),
    top.clone().add(new T.Vector3(-0.03 * span.x, -0.67 * span.y, 0.11 * span.z)),
    top,
  );
  return ribbonPath(time, path, side, false);
}

// A different colour follows the same person's experience down to the figure.
export function makeEmbodiment(time, orb, side, chest) {
  const from = orb.p.clone();
  from.y -= orb.r;
  const path = new T.CubicBezierCurve3(
    from,
    from.clone().add(new T.Vector3(0, -1.23, 0.73)),
    chest.clone().add(new T.Vector3(1.1 * side, 1.04, 0.41)),
    chest,
  );
  return ribbonPath(time, path, side, true);
}

export function ribbonPath(time, path, side, blue, scale = 1) {
  const group = new T.Group(),
    geometry = new T.BufferGeometry();
  const xyz = [],
    tangents = [],
    coords = [],
    indices = [];
  const n = 96;
  for (let i = 0; i <= n; i++) {
    const u = i / n,
      k = 2 * i;
    const p = path.getPointAt(u),
      d = path.getTangentAt(u);
    for (const edge of [-1, 1]) {
      xyz.push(p.x, p.y, p.z);
      tangents.push(d.x, d.y, d.z);
      coords.push(u, edge);
    }
    if (i < n) indices.push(k, k + 1, k + 2, k + 2, k + 1, k + 3);
  }
  geometry.setIndex(indices);
  geometry.setAttribute("position", new T.Float32BufferAttribute(xyz, 3));
  geometry.setAttribute("along", new T.Float32BufferAttribute(tangents, 3));
  geometry.setAttribute("uv", new T.Float32BufferAttribute(coords, 2));
  geometry.computeBoundingSphere();
  geometry.boundingSphere.radius += 0.34;

  // Extrude toward the camera. The core, two winding filaments and the
  // travelling spark all live on one strip, including the soft outer glow.
  const focus = uniform(0);
  const material = new T.NodeMaterial();
  material.transparent = true;
  material.depthWrite = false;
  material.side = T.DoubleSide;
  material.forceSinglePass = true;
  material.blending = T.AdditiveBlending;
  const u = uv().x,
    y = uv().y.mul(0.34);
  material.vertexNode = Fn(() => {
    const origin = modelViewMatrix.mul(vec4(positionGeometry, 1));
    const dir = modelViewMatrix.mul(vec4(attribute("along", "vec3"), 0)).xyz;
    const across = dir.cross(origin.xyz.negate());
    const offset = across.mul(y.mul(scale).div(max(across.length(), 0.00001)));
    return cameraProjectionMatrix.mul(vec4(origin.xyz.add(offset), 1));
  })();
  material.fragmentNode = Fn(() => {
    const bell = (x, w) => exp(x.div(w).pow2().negate());
    const px = fwidth(y);
    const width = max(focus.mul(0.005).add(0.008), px.mul(0.6));
    const phase = u.mul(10).sub(time.mul(1.15)).add(0.7);
    const envelope = sin(u.mul(Math.PI)).mul(side);
    const crest = envelope.mul(focus.mul(0.02).add(0.086)).mul(sin(phase));
    const thread = max(0.0036, px.mul(0.46));
    const twist = bell(y.sub(crest), thread)
      .mul(cos(phase).mul(0.21).add(0.52))
      .add(bell(y.add(crest), thread).mul(cos(phase).mul(-0.21).add(0.52)));
    const distance = u.sub(
      fract(time.mul(0.27).add(blue ? -0.09 : 0.41))
        .mul(1.24)
        .sub(0.12),
    );
    const spark = bell(distance, 0.019).mul(bell(y, 0.031));
    const pulse = bell(distance, 0.074).mul(bell(y, 0.115));
    const tint = blue ? vec3(0.027, 0.42, 1) : vec3(1, 0.37, 0.055);
    const line = blue ? vec3(0.14, 0.7, 1) : vec3(1, 0.65, 0.24);
    const core = blue ? vec3(0.67, 0.94, 1) : vec3(1, 0.95, 0.69);
    // A finer caustic travels inside the broad glow, driven by the same clock.
    const thread2 = bell(y.add(sin(phase.mul(1.8)).mul(envelope).mul(0.046)), thread);
    const light = tint
      .mul(bell(y, 0.139).mul(0.128).add(bell(y, 0.04).mul(0.35)).add(pulse.mul(0.58)))
      .add(line.mul(twist.add(thread2.mul(0.3))))
      .add(core.mul(bell(y, width).mul(1.45).add(spark.mul(2.6))));
    const fade = smoothstep(0, 0.08, u).mul(smoothstep(0.972, 1, u).oneMinus());
    return vec4(light, fade.mul(focus.mul(0.45).add(0.94)));
  })();
  const ribbon = new T.Mesh(geometry, material);
  ribbon.renderOrder = 2;
  group.add(ribbon);
  return {
    group,
    anchor: path.getPointAt(0.64),
    samples: path.getSpacedPoints(32).slice(2, -1),
    update(emphasis = 0) {
      focus.value = emphasis;
    },
  };
}
