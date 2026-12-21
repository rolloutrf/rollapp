import * as T from "three/webgpu";
import { pass, uniform, vec2, vec4, screenUV, smoothstep, mix } from "three/tsl";

// Keep the near silhouette sharp. The smaller mip levels integrate overlapping
// circles of confusion without a large full-resolution blur kernel.
export function portraitLens(renderer, scene, camera) {
  const frame = pass(scene, camera);
  const color = frame.getTextureNode();
  color.value.generateMipmaps = true;
  color.value.minFilter = T.LinearMipmapLinearFilter;
  const focus = uniform(1);
  const aperture = uniform(new T.Vector2());
  const depth = frame.getViewZNode().negate();
  const far = smoothstep(focus.add(0.35), focus.add(4.5), depth);
  let blur = color.level(1.5).rgb;
  for (let i = 0; i < 14; i++) {
    const a = i * 2.399963;
    const offset = vec2(Math.cos(a), Math.sin(a))
      .mul(Math.sqrt((i + 1) / 14))
      .mul(aperture);
    blur = blur.add(color.sample(screenUV.add(offset)).level(1.5).rgb);
  }
  const vignette = smoothstep(0.08, 0.57, screenUV.sub(0.5).length().pow2()).mul(0.29).oneMinus();
  const post = new T.PostProcessing(renderer);
  post.outputNode = vec4(mix(color.rgb, blur.div(15), far).mul(vignette), 1);
  return {
    draw(distance) {
      focus.value = distance;
      const radius = 0.008 / Math.max(1, distance * 0.65);
      aperture.value.set(radius / camera.aspect, radius);
      post.render();
    },
    dispose() {
      post.dispose();
      frame.dispose();
    },
  };
}
