import { createPerson } from "./people.js";
import { leadActors } from "./cast/index.js";
import * as T from "three/webgpu";
import { uniform } from "three/tsl";
import { stage } from "./square/stage.js";
import { createSky, loadMaterials, vec, clamp } from "./world.js";
import { makeHeavens } from "./light.js";
import { palaceHorizon } from "./square/horizon.js";

import { makeNotes } from "./notes.js";

const lerp = T.MathUtils.lerp;
const Y = vec(0, 1, 0);
const duration = 1.25;
const smooth = (x) => x * x * x * (x * (x * 6 - 15) + 10);
function cameraAt(p, a, fov) {
  return { p, a, fov };
}
function makeCamera() {
  return new T.PerspectiveCamera(38, 1, 0.013, 220);
}
function pose(cam, v) {
  cam.position.copy(v.p);
  cam.lookAt(v.a);
  cam.fov = v.fov;
  cam.updateProjectionMatrix();
  cam.updateMatrixWorld();
}

function disposeObjects(root) {
  const resources = new Set();
  root.traverse((node) => {
    if (node.isInstancedMesh) resources.add(node);
    if (node.geometry) resources.add(node.geometry);
    if (node.material)
      for (const material of [node.material].flat()) {
        resources.add(material);
        if (material.map) resources.add(material.map);
      }
  });
  for (const resource of resources) resource.dispose();
}

export async function createScene(
  canvas,
  { signal, compatibility, onMode, onHover, onFailure, members = [], onMarkers, onPick },
) {
  const settings = new URLSearchParams(location.search);
  const renderer = new T.WebGPURenderer({
    canvas,
    antialias: true,
    alpha: false,
    forceWebGL: compatibility || settings.get("renderer") === "webgl2" || !navigator.gpu,
    powerPreference: "high-performance",
  });
  await renderer.init();
  renderer.onDeviceLost = (info) => {
    if (!signal.aborted) onFailure(info);
  };
  if (signal.aborted) {
    renderer.dispose();
    return;
  }
  let releaseResources;
  signal.addEventListener(
    "abort",
    () => {
      try {
        releaseResources?.();
      } finally {
        renderer.dispose();
      }
    },
    { once: true },
  );
  const [maps, palace, actor] = await Promise.all([loadMaterials(true), palaceHorizon(), leadActors()]);
  if (signal.aborted) {
    Object.values(maps).forEach((map) => map.dispose());
    disposeObjects(palace);
    return;
  }
  const gpu = !!renderer.backend.isWebGPUBackend;
  canvas.dataset.backend = gpu ? "WebGPU" : "WebGL 2";
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFShadowMap;
  const scene = new T.Scene();
  const camera = makeCamera(),
    extra = makeCamera();
  const time = uniform(0);
  const hemi = new T.HemisphereLight(0xdbe6ff, 0x7997bd, 1.61);
  const key = new T.DirectionalLight(0xffe1c4, 2.28);
  key.position.set(-5, 6.2, 2);
  key.castShadow = true;
  key.shadow.mapSize.setScalar(gpu ? 2048 : 1024);
  Object.assign(key.shadow.camera, { left: -6, right: 6, top: 6, bottom: -6, near: 0.2, far: 20 });
  key.shadow.camera.updateProjectionMatrix();
  key.shadow.normalBias = 0.006;
  key.shadow.bias = -0.00022;
  key.shadow.radius = 2;
  key.shadow.autoUpdate = false;
  const rim = new T.DirectionalLight(0xffc274, 1.25);
  rim.position.set(-1.3, 2.2, -6);
  // The two historical pose keys describe the camera rigs, not profile attributes.
  let cast = [],
    woman,
    man;
  function enableShadows(group) {
    group.traverse((obj) => {
      if (obj.isMesh) obj.castShadow = obj.receiveShadow = true;
    });
  }
  function populate(people) {
    const slots = people.length ? people : [null, null];
    const previous = new Set(cast);
    cast = slots.map((identity, index) => {
      const kind = index % 2 ? "man" : "woman";
      const existing = cast.find(
        (person) =>
          person.kind === kind && person.identity?.id === identity?.id && person.identity?.gender === identity?.gender,
      );
      if (existing) {
        previous.delete(existing);
        return existing;
      }
      const person =
        identity && !identity.gender
          ? createPerson(kind, identity)
          : actor(kind, identity?.gender ? identity.gender === "female" : undefined);
      enableShadows(person.group);
      scene.add(person.group);
      return { ...person, kind, identity };
    });
    for (const person of previous) {
      scene.remove(person.group);
      disposeObjects(person.group);
    }
    [woman, man] = cast;
  }
  populate(members);

  const plaza = stage(scene, palace, time);
  const sky = createSky(time, maps);
  scene.add(hemi, key, rim, sky, palace);
  const views = [512, 512, 512, 192, 192, 192, 192].map(
    (w) => new T.RenderTarget(w, w, { samples: w > 200 && gpu ? 4 : 0 }),
  );
  const pointer = new T.Vector2(),
    ray = new T.Raycaster();
  const notes = makeNotes(canvas);
  const plane = new T.Plane(Y, 0);
  let mobile = -1,
    width,
    height,
    aspect,
    heavens,
    cameras,
    dirty = true,
    reflect = true,
    hover = null,
    mode = "all";
  let start = null,
    transition = 0,
    target = vec(),
    slow = false,
    frameCost = 0,
    frames = 0,
    lastFrame = 0,
    lastResize = null;
  let az = 0,
    pol = 0,
    zoom = 1,
    az0 = 0,
    pol0 = 0,
    z0 = 1,
    paused = matchMedia("(prefers-reduced-motion: reduce)").matches;
  let moving = false,
    suspended = false,
    request = 0;
  const reduce = matchMedia("(prefers-reduced-motion: reduce)");
  const pov = () => mode === "woman" || mode === "man";
  function personCamera(person) {
    const p = person.eye.clone().add(person.group.position);
    const a = person.focus.clone().add(person.group.position);
    if (person === woman) {
      p.add(vec(0.012, 0.01, -0.01));

      return cameraAt(p, a, 62);
    }
    return cameraAt(p, a, 60);
  }
  function buildCameraPoses() {
    const m = mobile;
    const vertical = clamp((0.56 - aspect) * 11, 0, 2.55);
    const worldAngle = clamp(41 / aspect, 33, 51);
    const extraZ = 2 * vertical;
    const distance = 3.41 - 1.61 * m;
    const focusZ = 0.66 + Math.max(8.96 + 1.35 * m, (distance + 1.47) / (aspect * 0.344));
    const tall = clamp((0.94 - aspect) * 7);
    const compact = tall * clamp((740 - height) / 160);
    const experience = (sign) =>
      cameraAt(
        vec(sign * (1.7 - 0.16 * m), 1.47, 12.2 + 4.04 * m + 0.9 * compact),
        vec(sign * (1.08 + 0.35 * m), 2.36 + 0.61 * m + 0.82 * tall + 0.13 * compact, 1),
        41,
      );
    const portrait = (side) => {
      const x = side * (3.22 - 1.52 * m),
        z = 4.32 - 0.7 * m;
      return cameraAt(vec(x - side * (1.35 + 0.6 * m), 1.42, z + 1.28 + 0.56 * m), vec(x, 1.23, z), 37);
    };
    cameras = {
      leftPortrait: portrait(-1),
      rightPortrait: portrait(1),
      all: cameraAt(vec(0, 1.63 + 0.85 * m, 14.7 + 2.14 * m + extraZ * 0.85), vec(0, 3.12 + 0.79 * m, 0), 38 + 4 * m),
      spirit: cameraAt(vec(0, 4.8 + 1.5 * m, focusZ), vec(0, 5.64 - 0.59 * m, 0), 38),
      soul: experience(-1),
      soulMan: experience(1),
      source: cameraAt(vec(0, 4.66 + m * 1.6, 6.67 + 3 * m), vec(0, 6.87 + 1.42 * m, -0.65), 36 + 7 * m),
      orbs: cameraAt(
        vec(0, 1.85 + 0.32 * m, 1.38 + (9.84 - 4.45 * m) / (0.65 * clamp(aspect, 0.4, 2.35))),
        vec(0, 4.56 + m, 0.12),
        36 + 3 * m,
      ),
      lake: cameraAt(
        vec(
          0,
          2.02 + m * 1.35,
          4.44 + ((0.95 + 3.04 - 1.29 * m) / Math.tan((worldAngle * Math.PI) / 360) / Math.min(aspect, 2.07)) * 1.12,
        ),
        vec(0, 1.14, 1.5),
        worldAngle,
      ),
      pine: cameraAt(vec(0.11, 1.28, 4.94 + 4.7 * m), vec(-0.36, 1.5, 0), 42 + 10 * m),
      woman: personCamera(woman),
      man: man ? personCamera(man) : null,
      together:
        man && woman.identity
          ? cameraAt(
              vec(0, 5.7 + 5.4 * m, 12.6),
              vec(0, 1.12, 1.15),
              Math.max(38 + m * 12, (2 * Math.atan((0.48 - m * 0.22) / aspect) * 180) / Math.PI),
            )
          : null,
      high: cameraAt(vec(3, 16, 17 + 2 * m), vec(-2, 0, -3), 53),
      shore: cameraAt(vec(3, 2.3, 2), vec(-10.7, 5.2, -13), 42),
      reflection: cameraAt(vec(-4, 2, -6), vec(-6, 4.1, 34), 48),
      near: cameraAt(vec(0.55, 2.6, -3.2), vec(-4 + 3.35 * m, 4.85, -29), 39),
    };
  }
  function draw(cam, hide, updateMirror) {
    if (hide) hide.visible = false;
    if (updateMirror) plaza.reflect(renderer, cam);
    renderer.render(scene, cam);
    if (hide) hide.visible = true;
  }
  function takeViews() {
    if (heavens) heavens.sky.visible = false;
    const alt = ["woman", "pine", "man", "high", "shore", "reflection", "near"];
    const eyeCam = makeCamera();
    pose(eyeCam, { ...cameras.woman, fov: 53 });
    renderer.setRenderTarget(views[0]);
    draw(eyeCam, woman.head, true);
    for (let i = 1; i < views.length; i++) {
      if (i === 2 && !man) continue;
      const def = cameras[alt[i]];
      pose(extra, i === 1 ? cameraAt(vec(0.01, 1.04, 6.4), vec(-0.29, 1.43, 0), 44) : def);
      renderer.setRenderTarget(views[i]);
      draw(extra, i === 2 ? man.head : null, true);
    }
    renderer.setRenderTarget(null);
    if (heavens) heavens.sky.visible = true;
  }
  function arrange(together) {
    const m = mobile;
    const rows = [
      [2.64 - 1.02 * m, 4.72],
      [4.3 - 2.0 * m, 0.96],
      [5.35 - 2.85 * m, -4.8 - 1.75 * m],
    ];
    for (const [i, person] of cast.entries()) {
      person.group.visible = together || i < 2;
      if (!person.group.visible) continue;
      const [x, z] = together ? rows[Math.floor(i / 2)] : [3.22 - 1.52 * m, 4.32 - 0.7 * m];
      person.group.position.set(i % 2 ? x : -x, 0, z);
      person.group.rotation.y = together ? [0, 0, -0.3, 0.36, -0.78, 0.76][i] : 0;
    }
    key.shadow.needsUpdate = true;
    scene.updateMatrixWorld(true);
  }
  function compose() {
    const m = mobile;
    arrange(false);
    buildCameraPoses();
    if (heavens) {
      scene.remove(heavens.sky);
      heavens.dispose();
      heavens = null;
    }
    takeViews();
    heavens = makeHeavens(time, views, m, { woman, man });
    scene.add(heavens.sky);
    if (mode === "together") arrange(true);
  }

  function resize() {
    width = Math.max(1, canvas.clientWidth);
    height = Math.max(1, canvas.clientHeight);
    aspect = width / height;
    camera.aspect = aspect;
    const ratio = Math.min(
      devicePixelRatio || 1,
      slow ? 1 : 1.85,
      Math.sqrt((slow ? 1080000 : 2700000) / (width * height)),
    );
    renderer.setPixelRatio(ratio);
    renderer.setSize(width, height, false);
    plaza.resize(width * ratio, height * ratio);
    const v = Math.round(10 * clamp((1.23 - aspect) / 0.7)) / 10;
    if (v !== mobile) {
      mobile = v;
      compose();
    } else buildCameraPoses();
    start = null;
    dirty = reflect = true;
  }
  function setMode(id, immediate = false) {
    if (!cameras[id] || (!man && id === "soulMan")) return;
    if ((mode === "together") !== (id === "together")) arrange(id === "together");
    if (!immediate && !reduce.matches) {
      start = cameraAt(camera.position.clone(), target.clone(), camera.fov);
      transition = 0;
    } else start = null;
    mode = id;
    az0 = az = pol0 = pol = 0;
    zoom = z0 = 1;
    clearHover();
    dirty = reflect = true;
    onMode(id);
  }
  function updateCam(delta) {
    const k = 1 - Math.exp(-delta * 14);
    const deltaControl = Math.abs(az0 - az) + Math.abs(pol0 - pol) + Math.abs(z0 - zoom);
    if (deltaControl > 1e-5) {
      az = lerp(az, az0, k);
      pol = lerp(pol, pol0, k);
      zoom = lerp(zoom, z0, k);
      dirty = reflect = true;
    }
    if (!dirty && !start) return;
    const base = cameras[mode];
    const a = base.a.clone(),
      p = base.p.clone();
    let vFov = base.fov;
    if (pov()) {
      const s = new T.Spherical().setFromVector3(a.clone().sub(p));
      s.theta += az;
      s.phi = clamp(s.phi + pol, 0.12, Math.PI - 0.03);
      a.setFromSpherical(s).add(p);
      vFov = clamp((base.fov + mobile * (mode === "man" ? 24 : 8)) * zoom, 20, 93);
    } else {
      const s = new T.Spherical().setFromVector3(p.clone().sub(a));
      s.theta += az;
      s.radius *= zoom;
      const lowest = Math.acos(clamp((0.36 - a.y) / s.radius, -0.99, 0.99));
      s.phi = clamp(s.phi + pol, 0.12, lowest);
      p.setFromSpherical(s).add(a);
    }
    if (start) {
      transition = clamp(transition + delta / duration);
      const k = smooth(transition);
      p.lerp(start.p, 1 - k);
      p.y += Math.sin(k * Math.PI) * (pov() ? 1.52 : 0.45);
      a.lerp(start.a, 1 - k);
      vFov = lerp(start.fov, vFov, k);
      reflect = true;
      if (transition >= 1) start = null;
    }
    target.copy(a);
    pose(camera, cameraAt(p, a, vFov));
    const show = ["all", "source", "orbs", "spirit", "soul", "soulMan"].includes(mode);
    heavens.sky.visible = show;
    if (!show && start && transition < 0.5) heavens.sky.visible = true;
    const resting = !start && Math.abs(az) < 0.018 && Math.abs(pol) < 0.018 && Math.abs(zoom - 1) < 0.025;
    canvas.parentNode.classList.toggle("free", !resting);
    notes.layout(resting ? mode : null, camera, heavens.links, width, height);
    if (woman.identity && onMarkers) {
      const markers = [];
      if (resting && ["all", "together", "lake"].includes(mode)) {
        for (const [index, person] of cast.entries()) {
          if (!person.group.visible) continue;
          const projected = person.group.position
            .clone()
            .add(vec(0, 1.83, 0))
            .project(camera);
          markers.push({ index, x: ((1 + projected.x) * width) / 2, y: ((1 - projected.y) * height) / 2 });
        }
      }
      onMarkers(markers);
    }
  }
  function frame(ms) {
    if (signal.aborted) return;
    try {
      drawFrame(ms);
    } catch (error) {
      onFailure(error);
      return;
    }
    request = requestAnimationFrame(frame);
  }
  function drawFrame(ms) {
    if (document.hidden || suspended) {
      lastFrame = 0;
      return;
    }
    if (paused && !dirty && !start && Math.abs(az0 - az) + Math.abs(pol0 - pol) + Math.abs(z0 - zoom) < 1e-5) {
      lastFrame = ms;
      return;
    }
    const dt = lastFrame === 0 ? 0.016 : Math.min(0.08, (ms - lastFrame) * 0.001);
    lastFrame = ms;
    if (!paused) time.value += dt;
    plaza.update(time.value);
    updateCam(dt);
    heavens.update(hover, mode);
    let head = null;
    if (camera.position.distanceTo(cameras.woman.p) < 0.38) head = woman.head;
    if (man && camera.position.distanceTo(cameras.man.p) < 0.34) head = man.head;
    draw(camera, head, reflect || (!paused && frames % (slow ? 12 : 5) === 0));
    dirty = false;
    reflect = false;
    frames++;
    if (!paused && frames > 4 && frames < 60) frameCost += dt;
    if (frames === 60 && frameCost > 2.1 && !slow) {
      slow = true;
      resize();
    }
  }
  function castRay(x, y) {
    const rect = canvas.getBoundingClientRect();
    pointer.set(((x - rect.left) / rect.width) * 2 - 1, 1 - ((y - rect.top) / rect.height) * 2);
    ray.setFromCamera(pointer, camera);
  }
  function hit(x, y) {
    if (start || pov()) return;
    castRay(x, y);
    const label = notes.hit(((pointer.x + 1) * width) / 2, ((1 - pointer.y) * height) / 2);
    if (label) return { id: label === "soul" && man ? "soulMan" : label };
    const choices = [];
    const check = (p, r, id, orb) => {
      const t = ray.ray.intersectSphere(new T.Sphere(p, r), vec());
      if (t) choices.push({ id, orb, d: t.distanceTo(camera.position) });
    };
    if (heavens.sky.visible) {
      for (const link of heavens.links) {
        if (!link.orb.cluster.visible) continue;
        const experience = link.id === "man" ? "soulMan" : "soul";
        for (const part of link.spirit.samples) check(part, 0.135, "spirit");
        if (link.body.group.visible) {
          if (ray.ray.intersectsSphere(new T.Sphere(link.chest, 0.16))) return { id: experience };
          for (const part of link.body.samples) check(part, 0.13, experience);
        }
        check(link.orb.p, link.orb.r * 1.2, experience);
      }
      for (const o of heavens.orbs)
        if (o.cluster.visible)
          check(
            o.p,
            Math.max(0.14, o.r),
            o.id === "minor" ? ["high", "shore", "reflection", "near"][o.view - 3] : o.id,
            o,
          );
      check(heavens.source, 0.88, "source");
    }
    for (const [i, person] of cast.entries()) {
      if (!person.group.visible) continue;
      const id = i < 2 ? person.kind : person.identity;
      const pos = person.group.position;
      check(pos.clone().add(vec(0, 0.97, 0)), 0.76, id);
      check(pos.clone().add(person.eye), 0.3, id);
    }
    check(vec(-0.5, 2.3, 0), 1.23, "pine");
    check(vec(0, 1, 0), 1.15, "pine");
    const ordered = choices.sort((a, b) => a.d - b.d);
    // The view inside a sphere remains selectable even when its halo is nearer.
    return ordered.find((x) => x.orb?.main) || ordered[0];
  }
  function clearHover() {
    if (hover) dirty = true;
    hover = null;
    onHover(null);
    canvas.style.cursor = "";
  }
  function rotate(x, y) {
    az0 += (x * (pov() ? 1 : -1) * 3.25) / height;
    pol0 = clamp(pol0 + (y * (pov() ? -1 : 1) * 2.3) / height, -1.36, 1.1);
    dirty = true;
  }
  function changeZoom(factor) {
    z0 = clamp(z0 * factor, mode === "all" ? 0.4 : mode === "lake" ? 0.67 : 0.48, pov() ? 1.52 : 1.63);
    dirty = true;
  }
  const touches = new Map();
  function pinch() {
    const [a, b] = [...touches.values()];
    return Math.hypot(a.x - b.x, a.y - b.y);
  }
  function listen(type, callback, options) {
    canvas.addEventListener(type, callback, { ...options, signal });
  }
  listen("pointerdown", (e) => {
    if (e.button > 0) return;
    canvas.setPointerCapture(e.pointerId);
    clearHover();
    canvas.style.cursor = "grabbing";
    if (!touches.size) moving = false;
    else moving = true;
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY });
  });
  listen("pointermove", (e) => {
    const pt = touches.get(e.pointerId);
    const x = e.clientX,
      y = e.clientY;
    if (!pt) {
      if (e.pointerType === "touch") return;
      const v = hit(x, y);
      if (hover !== v?.orb) dirty = true;
      hover = v?.orb;
      onHover(v?.id, x, y);
      canvas.style.cursor = v ? "pointer" : "";
      return;
    }
    const a = touches.size === 2 ? pinch() : 0,
      dx = x - pt.x,
      dy = y - pt.y;
    pt.x = x;
    pt.y = y;
    if (Math.hypot(x - pt.x0, y - pt.y0) > 4) moving = true;
    if (a > 1 && pinch() > 1) changeZoom(a / pinch());
    else if (moving) rotate(dx, dy);
  });
  listen("pointerup", (e) => {
    if (!touches.has(e.pointerId)) return;
    touches.delete(e.pointerId);
    if (!moving) {
      const choice = hit(e.clientX, e.clientY);
      if (typeof choice?.id === "object") onPick(choice.id.id);
      else if (choice) setMode(choice.id);
      else {
        castRay(e.clientX, e.clientY);
        const w = ray.ray.intersectPlane(plane, vec());
        if (w) {
          plaza.touch(w);
          dirty = true;
        }
      }
    }
    if (!touches.size) clearHover();
  });
  listen("lostpointercapture", (e) => {
    touches.delete(e.pointerId);
    if (!touches.size) clearHover();
  });
  listen("pointerleave", clearHover);
  listen(
    "wheel",
    (e) => {
      e.preventDefault();
      clearHover();
      changeZoom(Math.exp(clamp(e.deltaY * (e.deltaMode === 1 ? 0.04 : 0.0013), -0.34, 0.34)));
    },
    { passive: false },
  );
  const observer = new ResizeObserver(() => {
    // Projected labels still refer to the previous viewport during the debounce.
    if (width === canvas.clientWidth && height === canvas.clientHeight && !lastResize) return;
    onMarkers?.([]);
    clearTimeout(lastResize);
    lastResize = setTimeout(() => {
      lastResize = null;
      if (signal.aborted) return;
      try {
        resize();
      } catch (error) {
        onFailure(error);
      }
    }, 75);
  });
  releaseResources = () => {
    clearTimeout(lastResize);
    observer.disconnect();
    cancelAnimationFrame(request);
    notes.dispose();
    key.shadow.dispose();
    for (const target of [...views, plaza, ...Object.values(maps)]) target.dispose();
    disposeObjects(scene);
    scene.clear();
  };
  listen("webglcontextlost", (e) => {
    e.preventDefault();
    onFailure(new Error("WebGL context lost"));
  });
  resize();
  observer.observe(canvas);
  target.copy(cameras.all.a);
  pose(camera, cameras.all);
  drawFrame(performance.now());
  request = requestAnimationFrame(frame);
  return {
    setMode,
    setCast(people, nextMode) {
      try {
        populate(people);
        compose();
        setMode(nextMode, true);
      } catch (error) {
        onFailure(error);
      }
    },
    rotate,
    changeZoom,
    get paused() {
      return paused;
    },
    pause() {
      paused = !paused;
      dirty = true;
      return paused;
    },
    suspend(value) {
      suspended = value;
      lastFrame = 0;
    },
  };
}
