import * as T from "three/webgpu";
import {
  Fn,
  vec2,
  vec3,
  vec4,
  screenUV,
  cameraPosition,
  positionWorld,
  texture,
  smoothstep,
  uniform,
  sin,
  exp,
  fract,
} from "three/tsl";
import { vec, rng } from "./world.js";

// The real mirrored camera looks through the paving. The mask varies with the
// joint, the rain film and the observer's grazing angle rather than a flat alpha.
export function afterRain(scene, square, sheen = 1) {
  const ground = square.getObjectByName("Мощение");
  const bump = ground.material.bumpMap;
  const target = new T.RenderTarget(1, 1, { type: T.HalfFloatType });
  const mirror = new T.PerspectiveCamera();
  const mat = new T.MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
  const time = uniform(0),
    splash = uniform(vec(24, -10, 55));
  const random = rng(1204);
  const noise = new Uint8Array(128 * 128 * 4);
  for (let i = 0; i < noise.length; i++) noise[i] = Math.floor(255 * random());
  const drops = new T.DataTexture(noise, 128, 128);
  drops.wrapS = drops.wrapT = T.RepeatWrapping;
  drops.minFilter = drops.magFilter = T.LinearFilter;
  drops.needsUpdate = true;
  mat.fragmentNode = Fn(() => {
    const p = positionWorld.xz,
      v = cameraPosition.sub(positionWorld);
    const details = texture(bump, p.mul(vec2(1, -1).div(10.24)));
    const film = texture(drops, p.mul(0.0016))
      .r.mul(0.55)
      .add(texture(drops, p.mul(0.0072)).r.mul(0.28))
      .add(texture(drops, p.mul(0.029)).g.mul(0.17));
    const puddle = smoothstep(0.27, 0.73, film);
    const surface = details.r.mul(0.47).add(0.53);
    const fresnel = v.normalize().y.abs().oneMinus().pow(3);
    const scatter = texture(drops, p.mul(0.31))
      .rg.sub(0.5)
      .mul(0.38)
      .add(details.rg.sub(vec2(0.68, 0.54)));
    const r = p.sub(splash.xz).length(),
      elapsed = time.sub(splash.y);
    const ring = r.sub(elapsed.mul(1.6));
    const wave = exp(ring.abs().mul(-4))
      .mul(sin(ring.mul(22)))
      .mul(exp(elapsed.mul(-0.9)));
    const q = screenUV
      .flipX()
      .add(scatter.mul(vec2(0.009, 0.063)).mul(puddle.mul(-0.72).add(1)))
      .add(vec2(0, wave.mul(0.042)))
      .clamp(0.001, 0.999);
    const reflected = texture(target.texture, q).rgb;
    const light = reflected.mul(vec3(0.99, 1.035, 1.18)).add(vec3(0.2, 0.7, 1).mul(wave.abs()));
    const strength = fresnel.mul(0.44).add(0.11).add(puddle.mul(0.33)).mul(surface);
    return vec4(light, strength.mul(sheen));
  })();
  const film = new T.Mesh(new T.PlaneGeometry(610, 550), mat);
  film.rotation.x = -Math.PI / 2;
  film.position.y = 0.035;
  film.renderOrder = -5;
  scene.add(film);
  const dir = vec();
  function render(renderer, cam, seconds) {
    time.value = seconds;
    mirror.copy(cam);
    mirror.position.y *= -1;
    cam.getWorldDirection(dir);
    dir.y *= -1;
    mirror.up.set(0, 1, 0).applyQuaternion(cam.quaternion);
    mirror.up.y *= -1;
    mirror.lookAt(dir.add(mirror.position));
    mirror.updateMatrixWorld();
    const previous = renderer.getRenderTarget();
    ground.visible = film.visible = false;
    try {
      renderer.setRenderTarget(target);
      renderer.render(scene, mirror);
    } finally {
      ground.visible = film.visible = true;
      renderer.setRenderTarget(previous);
    }
  }
  return {
    render,
    film,
    touch(p) {
      splash.value.set(p.x, time.value, p.z);
    },
    resize(w, h) {
      const scale = Math.min(0.74, 1440 / Math.max(w, h));
      target.setSize(Math.ceil(w * scale), Math.ceil(h * scale));
    },
    dispose() {
      target.dispose();
      drops.dispose();
    },
  };
}
