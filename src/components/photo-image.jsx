import { useCallback, useRef, useState } from "react";

function PhotoCandidate({ src, loadingFallback, onFailure, alt = "", loading = "lazy", ...props }) {
  const imageRef = useRef(null);
  const [state, setState] = useState("loading");

  const attachImage = useCallback((image) => {
    imageRef.current = image;
    if (image?.complete && image.naturalWidth > 0) setState("cached");
  }, []);

  async function reveal({ currentTarget: image }) {
    try {
      await image.decode();
    } catch {
      // A browser can paint a loaded image even when its decode promise rejects.
    }
    if (imageRef.current !== image) return;
    if (image.naturalWidth > 0) {
      setState((current) => current === "loading" ? "ready" : current);
    } else {
      onFailure();
    }
  }

  return <>
    {state === "loading" && loadingFallback}
    <img {...props} ref={attachImage} alt={alt} loading={loading} decoding="async"
      data-photo-state={state} onLoad={reveal} onError={onFailure} src={src} />
  </>;
}

function PhotoSources({ candidates, fallback, ...props }) {
  const [index, setIndex] = useState(0);
  const src = candidates[index];
  return src ? (
    <PhotoCandidate key={src} src={src} {...props}
      onFailure={() => setIndex((current) => current === index ? index + 1 : current)} />
  ) : fallback;
}

export function PhotoImage({ src, sources, fallback = null, ...props }) {
  const candidates = [...new Set((sources ?? [src]).filter(Boolean))];
  if (!candidates.length) return fallback;
  return <PhotoSources key={JSON.stringify(candidates)} candidates={candidates} fallback={fallback} {...props} />;
}
