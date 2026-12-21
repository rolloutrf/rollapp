import * as T from "three/webgpu";
import { portraitLens } from "./portrait-lens.js";
import { uniform } from "three/tsl";
import { createSquare } from "./square/index.js";
import { createCompanion } from "./companion/index.js";
import { createLead } from "./companion/lead.js";
import { createCat } from "./companion/cat.js";
import { afterRain } from "./rain.js";
import { createSky, loadMaterials, vec } from "./world.js";

const clamp = T.MathUtils.clamp;

function dispose(root) {
  const used = new Set();
  root?.traverse((n) => {
    if (n.isInstancedMesh) used.add(n);
    if (n.geometry) used.add(n.geometry);
    if (n.material)
      for (const m of [n.material].flat()) {
        used.add(m);
        for (const k of ["map", "bumpMap", "normalMap", "roughnessMap", "alphaMap"]) if (m[k]) used.add(m[k]);
      }
  });
  for (const obj of used) obj.dispose();
}
function contact(parent, x, z, r) {
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const ctx = c.getContext("2d"),
    soft = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  soft.addColorStop(0, "#000719f0");
  soft.addColorStop(0.37, "#010414aa");
  soft.addColorStop(1, "#0a102000");
  ctx.fillStyle = soft;
  ctx.fillRect(0, 0, 128, 128);
  const mesh = new T.Mesh(
    new T.PlaneGeometry(r, r * 0.83),
    new T.MeshBasicMaterial({ map: new T.CanvasTexture(c), transparent: true, depthWrite: false }),
  );
  mesh.position.set(x, 0.038, z);
  mesh.rotation.x = -Math.PI / 2;
  mesh.renderOrder = -4;
  parent.add(mesh);
}

export async function createScene(canvas, options) {
  const { signal, onFailure, compatibility, onMode } = options;
  const fallback = compatibility || !navigator.gpu || new URLSearchParams(location.search).get("renderer") === "webgl2";
  const renderer = new T.WebGPURenderer({
    canvas,
    powerPreference: "high-performance",
    antialias: true,
    forceWebGL: fallback,
  });
  await renderer.init();
  if (signal.aborted) {
    renderer.dispose();
    return;
  }
  const gpu = !!renderer.backend.isWebGPUBackend;
  canvas.dataset.backend = gpu ? "WebGPU" : "WebGL 2";
  renderer.onDeviceLost = (e) => {
    if (!signal.aborted) onFailure(e);
  };
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFShadowMap;
  const scene = new T.Scene(),
    camera = new T.PerspectiveCamera(46, 1, 0.018, 1250);
  const lens = portraitLens(renderer, scene, camera);
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  let paused = reduce,
    suspended = false,
    frame = 0,
    resize,
    wet,
    maps;
  const time = uniform(0);
  const key = new T.DirectionalLight(0xffd7b1, 1.16);
  key.position.set(-72, 93, 125);
  key.target.position.set(24, 0, 55);
  key.castShadow = true;
  key.shadow.mapSize.setScalar(gpu ? 3072 : 2048);
  Object.assign(key.shadow.camera, { left: -12, right: 12, top: 12, bottom: -12, near: 2, far: 310 });
  key.shadow.camera.updateProjectionMatrix();
  key.shadow.bias = -0.00011;
  key.shadow.normalBias = 0.0045;
  key.shadow.radius = 2.4;
  const fill = new T.HemisphereLight(0x9bbafe, 0x8c92c4, 1.15);
  const rim = new T.DirectionalLight(0xffb777, 0.78);
  rim.position.set(0, 40, -150);
  scene.background = new T.Color(0x1c2c4b);
  scene.fog = new T.FogExp2(0x405785, 0.00222);
  scene.add(key, key.target, fill, rim);
  signal.addEventListener(
    "abort",
    () => {
      cancelAnimationFrame(frame);
      resize?.disconnect();
      wet?.dispose();
      lens.dispose();
      dispose(scene);
      maps?.dusk.dispose();
      key.shadow.dispose();
      renderer.dispose();
    },
    { once: true },
  );
  const [square, lead, mate, skyMaps] = await Promise.all([
    createSquare(),
    createLead(),
    createCompanion(),
    loadMaterials(true),
  ]);
  if (signal.aborted) {
    for (const g of [square, lead, mate]) dispose(g);
    skyMaps.dusk.dispose();
    return;
  }
  maps = skyMaps;
  const sky = createSky(time, maps);
  sky.scale.setScalar(4.7);
  sky.traverse((n) => {
    if (n.material) n.material.fog = false;
  });
  const family = new T.Group(),
    cat = createCat();
  family.position.set(24, 0, 55);
  scene.add(sky, square, family);
  wet = afterRain(scene, square);
  for (const obj of [lead, mate, cat]) {
    const isCat = obj === cat;
    obj.position.set(obj === mate ? -0.6 : isCat ? 0 : 0.6, 0.038, isCat ? 1.45 : 1);
    obj.rotation.y = obj === mate ? 0.14 : isCat ? 0.015 : -0.12;
    obj.traverse((n) => {
      if (n.isMesh) {
        n.castShadow = n.receiveShadow = true;
      }
    });
    family.add(obj);
    contact(family, obj.position.x, obj.position.z, isCat ? 0.57 : 0.77);
  }
  const pointer = new T.Vector2(),
    raycaster = new T.Raycaster(),
    ground = new T.Plane(vec(0, 1, 0), -0.04);
  let mode = "pair",
    drag = null;
  let az = 0,
    tilt = 0,
    dist = 14,
    toAz = az,
    toTilt = tilt,
    toDist = dist;
  const target = vec(),
    look = vec(),
    destination = family.position.clone();
  const local = (...coords) => vec(...coords).add(family.position);
  const bounce = new T.PointLight(0xffe6d3, 10.8, 6);
  bounce.position.set(-0.78, 2.34, 3.22);
  const glow = new T.PointLight(0xffce91, 8.4, 5);
  glow.position.set(0.48, 2.56, -0.08);
  family.add(glow, bounce);
  function size() {
    const w = canvas.clientWidth || 1,
      h = canvas.clientHeight || 1;
    camera.aspect = w / h;
    renderer.setPixelRatio(Math.min(devicePixelRatio || 1, Math.sqrt((gpu ? 6100000 : 3750000) / w / h), 2.5));
    renderer.setSize(w, h, false);
    camera.updateProjectionMatrix();
    wet.resize(canvas.width, canvas.height);
  }
  size();
  resize = new ResizeObserver(() => {
    size();
    setMode(mode);
  });
  resize.observe(canvas);
  function focus(v, d, pitch = 0, angle = 0) {
    target.copy(v);
    toDist = d;
    toTilt = pitch;
    toAz = az + Math.atan2(Math.sin(angle - az), Math.cos(angle - az));
  }
  function setMode(id) {
    mode = id;
    const aspect = camera.aspect;
    const view = (x, y, z, d, p = 0, a = 0) => focus(local(x, y, z), d, p, a);
    if (id === "pair") view(0, 1.02, 1.28, Math.max(3.58, 2.54 / aspect), 0.046, -0.045);
    else if (id === "cat") view(0, 0.241, 1.59, 0.808 * Math.max(1, 0.61 / aspect), 0.123, 0.018);
    else if (id === "woman") view(-0.6, 1.468, 1.02, 0.87 * Math.max(1, 0.77 / aspect), 0.12, 0.485);
    else if (id === "man") view(0.6, 1.545, 1, 0.9 * Math.max(1, 0.77 / aspect), 0.116, -0.39);
    onMode(id);
  }
  setMode("pair");
  look.copy(target);
  dist = toDist;
  tilt = toTilt;
  az = toAz;
  function poseCamera(dt) {
    const k = reduce ? 1 : 1 - Math.exp(-dt * 6.4);
    look.lerp(target, k);
    dist += (toDist - dist) * k;
    tilt += (toTilt - tilt) * k;
    az += (toAz - az) * k;
    const d = dist * Math.cos(tilt);
    const near = dist > 30 ? 0.65 : dist > 5 ? 0.24 : dist > 2 ? 0.1 : 0.035;
    if (camera.near !== near) {
      camera.near = near;
      camera.updateProjectionMatrix();
    }
    const x = look.x + d * Math.sin(az),
      z = look.z + d * Math.cos(az);
    camera.position.set(clamp(x, -99, 92), Math.max(0.127, look.y + dist * Math.sin(tilt)), clamp(z, -117, 106));
    camera.lookAt(look);
    camera.updateMatrixWorld(true);
    canvas.dataset.altitude = String(Math.round(camera.position.y * 10) / 10);
  }
  function zoom(factor) {
    const min = { man: 0.49, woman: 0.49, cat: 0.33, pair: 1.56 };
    toDist = clamp(toDist * factor, min[mode], 22);
  }
  function rotate(dx, dy) {
    toAz -= dx * 0.005;
    toTilt = clamp(toTilt + dy * 0.004, -0.59, 1.31);
  }
  function pan(dx, dy) {
    const m = (toDist * 0.74) / canvas.clientHeight;
    target.x = clamp(target.x - (Math.cos(az) * dx + Math.sin(az) * dy) * m, -83, 81);
    target.z = clamp(target.z + (Math.sin(az) * dx - Math.cos(az) * dy) * m, -105, 96);
  }
  function locate(e) {
    const b = canvas.getBoundingClientRect();
    pointer.set(((e.clientX - b.left) * 2) / b.width - 1, 1 - ((e.clientY - b.top) * 2) / b.height);
    raycaster.setFromCamera(pointer, camera);
    const ray = raycaster.ray;
    const hits = (pt, r) => ray.distanceToPoint(pt) < r;
    if (hits(local(0, 0.26, 1.54), 0.31)) return { id: "cat" };
    for (const sign of [-1, 1])
      for (const h of [0.37, 0.86, 1.23, 1.54]) {
        if (hits(local(sign * 0.6, h, 1), 0.34)) return { id: sign === 1 ? "man" : "woman" };
      }

    const p = ray.intersectPlane(ground, vec());
    if (p && Math.abs(p.x) < 91 && p.z < 107 && p.z > -120) return { p };
  }
  const held = new Map();
  let span = 0;
  function pinch() {
    const [a, b] = [...held.values()];
    return Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
  }
  canvas.addEventListener(
    "pointerdown",
    (e) => {
      if (e.button > 2) return;
      canvas.setPointerCapture(e.pointerId);
      held.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (held.size === 2) {
        span = pinch();
        drag = null;
        return;
      }
      drag = { x: e.clientX, y: e.clientY, pan: e.shiftKey || e.button > 0, travel: 0 };
    },
    { signal },
  );
  canvas.addEventListener("contextmenu", (e) => e.preventDefault(), { signal });
  canvas.addEventListener(
    "pointermove",
    (e) => {
      if (held.has(e.pointerId)) held.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (held.size === 2) {
        const len = pinch();
        zoom(span / len);
        span = len;
        return;
      }
      if (drag) {
        const dx = e.clientX - drag.x,
          dy = e.clientY - drag.y;
        drag.travel += Math.abs(dx) + Math.abs(dy);
        if (drag.travel > 4) (drag.pan ? pan : rotate)(dx, dy);
        drag.x = e.clientX;
        drag.y = e.clientY;
      } else if (e.pointerType !== "touch") {
        const c = locate(e);
        canvas.style.cursor = c?.id ? "pointer" : c?.p ? "crosshair" : "grab";
      }
    },
    { signal },
  );
  canvas.addEventListener(
    "pointerup",
    (e) => {
      held.delete(e.pointerId);
      if (drag && drag.travel <= 4 && !drag.pan) {
        const c = locate(e);
        if (c?.id) setMode(c.id);
        else if (c?.p) {
          wet.touch(c.p);
          if (mode === "pair" && !paused) {
            destination.set(clamp(c.p.x, 9, 39), 0, clamp(c.p.z - 1, 44, 72));
          }
        }
      }
      drag = null;
    },
    { signal },
  );
  canvas.addEventListener(
    "pointercancel",
    (e) => {
      held.delete(e.pointerId);
      drag = null;
    },
    { signal },
  );
  canvas.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      zoom(Math.exp(clamp(e.deltaY * 0.00165, -0.42, 0.42)));
    },
    { passive: false, signal },
  );
  let previous = performance.now(),
    speed = 0;
  function draw(now) {
    if (signal.aborted) return;
    frame = requestAnimationFrame(draw);
    const dt = clamp((now - previous) / 1000, 0.0001, 0.065);
    previous = now;
    if (suspended || document.hidden) return;
    try {
      if (!paused) {
        time.value += dt;
        square.userData.update(time.value);
        const step = destination.clone().sub(family.position);
        const moving = step.length() > 0.001;
        speed += ((moving ? 1 : 0) - speed) * Math.min(dt * 12, 1);
        if (moving) {
          step.clampLength(0, dt * 1.1);
          family.position.add(step);
          look.add(step);
          target.add(step);
          key.position.add(step);
          key.target.position.add(step);
        }
        for (const obj of [lead, mate, cat]) {
          const desired = moving ? Math.atan2(step.x, step.z) : obj === lead ? -0.12 : obj === mate ? 0.14 : 0.015;
          const diff = desired - obj.rotation.y;
          obj.rotation.y += Math.atan2(Math.sin(diff), Math.cos(diff)) * Math.min(1, dt * 9);
          obj.userData.pose(time.value + (obj === mate ? 0.32 : 0), speed);
        }
      }
      poseCamera(dt);
      lead.visible = mate.visible = mode !== "cat" || dist > 1.9;
      wet.render(renderer, camera, time.value);
      lens.draw(dist);
    } catch (e) {
      cancelAnimationFrame(frame);
      onFailure(e);
    }
  }

  draw(previous);
  return {
    rotate,
    pan,
    setMode,
    changeZoom: zoom,
    reset: () => setMode(mode),
    pause: () => (paused = !paused),
    get paused() {
      return paused;
    },
    suspend: (value) => {
      suspended = value;
    },
  };
}
