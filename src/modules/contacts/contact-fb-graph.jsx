import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Search, X } from "lucide-react";
import { api } from "../runtime/api.js";
import { Spinner } from "@/components/ui/spinner";
import { Button } from "../shell/page-feedback.jsx";
import { Button as UiButton, buttonVariants } from "@/components/ui/button";
import {
  Drawer, DrawerClose, DrawerContent, DrawerDescription, DrawerFooter, DrawerHeader, DrawerTitle,
} from "@/components/form-surface";
import { cn } from "@/lib/utils";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";
import "./contact-fb-graph.css";
import { buildGraph, runTick, DEFAULT_PHYSICS, ALPHA_FLOOR, ALPHA_DECAY } from "./fb-graph-engine.js";

// The simulation always runs with alpha decaying to ALPHA_FLOOR and pauses
// there; drags re-heat it. Early energy-based exits freeze under-relaxed layouts.
const REHEAT_TICKS = 150;

function ContactFbGraphCanvas({ graph, meta, highlight, communitySizes }) {
  const canvasRef = useRef(null);
  const wrapRef = useRef(null);
  const [hover, setHover] = useState(null);
  const [selected, setSelected] = useState(null);
  const stateRef = useRef({ drag: null, pan: null, pressed: null, offset: { x: 0, y: 0 }, scale: 1, hover: null });
  const graphRef = useRef(graph);
  graphRef.current = graph;
  const alphaRef = useRef(1);
  const fitDoneRef = useRef(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    if (!canvas || !wrap) return undefined;
    const context = canvas.getContext("2d");
    let frame = 0;
    let disposed = false;

    const resize = () => {
      const rect = wrap.getBoundingClientRect();
      const ratio = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.max(1, Math.round(rect.width * ratio));
      canvas.height = Math.max(1, Math.round(rect.height * ratio));
      canvas.style.width = `${rect.width}px`;
      canvas.style.height = `${rect.height}px`;
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(wrap);

    // Initial fit-to-view: the settled cloud is larger than the canvas, so
    // without a transform the user would see a small random window into it.
    // Computed once per graph; pan keeps the user's transform afterwards.
    if (!fitDoneRef.current && graphRef.current.nodes.length > 0) {
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      for (const node of graphRef.current.nodes) {
        if (node.x < minX) minX = node.x;
        if (node.x > maxX) maxX = node.x;
        if (node.y < minY) minY = node.y;
        if (node.y > maxY) maxY = node.y;
      }
      const scale = Math.min(
        (canvas.clientWidth - 48) / Math.max(1, maxX - minX),
        (canvas.clientHeight - 48) / Math.max(1, maxY - minY),
      );
      if (Number.isFinite(scale) && scale > 0) {
        const state = stateRef.current;
        state.scale = Math.min(scale, 2);
        state.offset.x = (-(minX + maxX) / 2) * state.scale;
        state.offset.y = (-(minY + maxY) / 2) * state.scale;
        state.minScale = Math.max(0.02, state.scale * 0.2);
      }
      fitDoneRef.current = true;
    }

    const cssVar = (name) => getComputedStyle(wrap).getPropertyValue(name).trim();

    let reheatTicks = REHEAT_TICKS * 2; // initial settle from the seed layout
    const physics = { ...DEFAULT_PHYSICS };
    let lastFrame = performance.now();

    // Static layer: edges and nodes render once into an offscreen bitmap at
    // graph resolution; frames then blit it. Re-stroking 7.7k edges and
    // re-filling 5.3k nodes every rAF frame kept the main thread busy
    // permanently — the blit costs ~1 ms, so idle pan/zoom is now cheap.
    const layer = document.createElement("canvas");
    const layerCtx = layer.getContext("2d");
    let layerScale = 1; // device px per graph unit in the layer
    let layerOriginX = 0; // graph coordinate mapped to layer pixel (0, 0)
    let layerOriginY = 0;
    let layerDetail = 1; // zoom level the layer was rendered at
    let layerStale = true;

    // Photo cache shared across mounts; images arrive after the first layer
    // paint, so each load marks the layer dirty and the next frame repaints.
    const photoImages = new Map();
    const photoImageFor = (url) => {
      let image = photoImages.get(url);
      if (!image) {
        image = new Image();
        image.referrerPolicy = "no-referrer";
        image.crossOrigin = "anonymous";
        image.onload = () => { layerStale = true; };
        image.src = url;
        photoImages.set(url, image);
      }
      return image;
    };

    const renderLayer = (current) => {
      const pad = 16;
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      for (const node of current.nodes) {
        if (node.x < minX) minX = node.x;
        if (node.x > maxX) maxX = node.x;
        if (node.y < minY) minY = node.y;
        if (node.y > maxY) maxY = node.y;
      }
      if (!Number.isFinite(minX)) return;
      const ratio = Math.min(2, window.devicePixelRatio || 1);
      const detail = Math.max(1, Math.min(4, stateRef.current.scale));
      const spanX = maxX - minX + pad * 2;
      const spanY = maxY - minY + pad * 2;
      const maxDim = 4200; // ~70 MB bitmap ceiling
      layerScale = Math.max(0.05, Math.min(ratio * detail, maxDim / Math.max(spanX, spanY)));
      layerDetail = detail;
      layerOriginX = minX - pad;
      layerOriginY = minY - pad;
      layer.width = Math.max(1, Math.ceil(spanX * layerScale));
      layer.height = Math.max(1, Math.ceil(spanY * layerScale));
      const edgeColor = cssVar("--foreground") || "#1c1f24";
      const highlightSet = highlight?.size ? highlight : null;
      layerCtx.setTransform(layerScale, 0, 0, layerScale, 0, 0);
      layerCtx.translate(-layerOriginX, -layerOriginY);
      layerCtx.lineWidth = 1 / layerScale;
      layerCtx.strokeStyle = edgeColor;
      for (const link of current.links) {
        const a = current.byId.get(link.source);
        const b = current.byId.get(link.target);
        if (!a || !b) continue;
        const dimmed = highlightSet && !highlightSet.has(a.id) && !highlightSet.has(b.id);
        layerCtx.globalAlpha = dimmed ? 0.06 : 0.35;
        layerCtx.beginPath();
        layerCtx.moveTo(a.x, a.y);
        layerCtx.lineTo(b.x, b.y);
        layerCtx.stroke();
      }
      for (const node of current.nodes) {
        const dimmed = highlightSet && !highlightSet.has(node.id);
        if (node.photoUrl) {
          const image = photoImageFor(node.photoUrl);
          if (image.complete && image.naturalWidth > 0) {
            // Circular cover-cropped photo; radius grows a touch so faces read.
            const pr = node.r * 1.35;
            layerCtx.save();
            layerCtx.globalAlpha = dimmed ? 0.3 : 1;
            layerCtx.beginPath();
            layerCtx.arc(node.x, node.y, pr, 0, Math.PI * 2);
            layerCtx.clip();
            const side = Math.min(image.naturalWidth, image.naturalHeight);
            layerCtx.drawImage(
              image,
              (image.naturalWidth - side) / 2,
              (image.naturalHeight - side) / 2,
              side,
              side,
              node.x - pr,
              node.y - pr,
              pr * 2,
              pr * 2,
            );
            layerCtx.restore();
            continue;
          }
        }
        layerCtx.globalAlpha = dimmed ? 0.3 : 0.9;
        layerCtx.fillStyle = dimmed ? edgeColor : "#5b8def";
        layerCtx.beginPath();
        layerCtx.arc(node.x, node.y, node.r, 0, Math.PI * 2);
        layerCtx.fill();
      }
      layerCtx.globalAlpha = 1;
      layerStale = false;
    };

    const draw = () => {
      if (disposed) return;
      const now = performance.now();
      const elapsed = Math.min(120, now - lastFrame);
      lastFrame = now;
      const current = graphRef.current;
      const width = canvas.clientWidth;
      const height = canvas.clientHeight;
      const state = stateRef.current;
      let ticking = false;
      if (state.drag || reheatTicks > 0 || alphaRef.current > ALPHA_FLOOR) {
        // Batched catch-up: background tabs throttle rAF to a few fps, which
        // would otherwise stretch the settle phase into minutes of wall time.
        const ticks = state.drag ? 1 : Math.max(1, Math.round(elapsed / 16));
        for (let i = 0; i < ticks; i += 1) {
          if (reheatTicks <= 0 && alphaRef.current <= ALPHA_FLOOR) break;
          physics.alpha = alphaRef.current;
          runTick(current, width, height, physics);
          alphaRef.current = Math.max(ALPHA_FLOOR, alphaRef.current * ALPHA_DECAY);
          if (reheatTicks > 0) reheatTicks -= 1;
          ticking = true;
        }
      }
      if (ticking || state.scale > layerDetail * 1.6) layerStale = true;
      if (layerStale) renderLayer(current);

      const { offset, scale, hover: hoverNode } = state;
      context.clearRect(0, 0, width, height);
      context.fillStyle = cssVar("--background") || "#ffffff";
      context.fillRect(0, 0, width, height);
      context.save();
      context.translate(width / 2 + offset.x, height / 2 + offset.y);
      context.scale(scale, scale);
      context.drawImage(
        layer,
        layerOriginX,
        layerOriginY,
        layer.width / layerScale,
        layer.height / layerScale,
      );
      // Hover ring on top — no layer re-render needed.
      if (hoverNode) {
        const node = current.byId.get(hoverNode.id);
        if (node) {
          context.globalAlpha = 1;
          context.lineWidth = 2 / scale;
          context.strokeStyle = cssVar("--foreground") || "#1c1f24";
          context.beginPath();
          context.arc(node.x, node.y, node.r + 2 / scale, 0, Math.PI * 2);
          context.stroke();
        }
      }
      context.restore();
      frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);

    const toGraph = (event) => {
      const rect = canvas.getBoundingClientRect();
      const state = stateRef.current;
      return {
        x: (event.clientX - rect.left - rect.width / 2 - state.offset.x) / state.scale,
        y: (event.clientY - rect.top - rect.height / 2 - state.offset.y) / state.scale,
      };
    };

    const nodeAt = (event) => {
      const pos = toGraph(event);
      let best = null;
      let bestDist = 14 / stateRef.current.scale;
      for (const node of graphRef.current.nodes) {
        const dist = Math.hypot(node.x - pos.x, node.y - pos.y);
        if (dist < bestDist + node.r) { best = node; bestDist = dist; }
      }
      return best;
    };

    const onPointerDown = (event) => {
      const node = nodeAt(event);
      stateRef.current.pressed = { x: event.clientX, y: event.clientY, node };
      if (node) {
        const pos = toGraph(event);
        stateRef.current.drag = { node, dx: node.x - pos.x, dy: node.y - pos.y };
      } else {
        stateRef.current.pan = { x: event.clientX - stateRef.current.offset.x, y: event.clientY - stateRef.current.offset.y };
      }
      canvas.setPointerCapture(event.pointerId);
    };
    const onPointerMove = (event) => {
      const state = stateRef.current;
      if (state.drag) {
        const pos = toGraph(event);
        state.drag.node.x = pos.x + state.drag.dx;
        state.drag.node.y = pos.y + state.drag.dy;
        state.drag.node.vx = 0; state.drag.node.vy = 0;
      } else if (state.pan) {
        state.offset.x = event.clientX - state.pan.x;
        state.offset.y = event.clientY - state.pan.y;
      } else {
        const node = nodeAt(event);
        if (node !== state.hover) {
          state.hover = node;
          setHover(node ? { id: node.id, name: node.name, degree: node.degree, url: node.url } : null);
        }
      }
    };
    const onPointerUp = (event) => {
      const state = stateRef.current;
      const pressed = state.pressed;
      if (state.drag) {
        // Let the neighbourhood relax around the dropped node.
        reheatTicks = REHEAT_TICKS;
        alphaRef.current = 1;
      }
      if (
        pressed?.node
        && Math.hypot(event.clientX - pressed.x, event.clientY - pressed.y) < 6
      ) {
        // Plain click (not a drag) on a node opens the friend card.
        const node = pressed.node;
        setSelected({
          id: node.id,
          name: node.name,
          url: node.url,
          degree: node.degree,
          mutual: node.mutual,
          community: node.community,
          photoUrl: node.photoUrl,
        });
      }
      state.pressed = null;
      state.drag = null;
      state.pan = null;
      if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
    };
    const onWheel = (event) => {
      event.preventDefault();
      const state = stateRef.current;
      const rect = canvas.getBoundingClientRect();
      const cx = event.clientX - rect.left;
      const cy = event.clientY - rect.top;
      const factor = Math.exp(-event.deltaY * 0.0015);
      const next = Math.max(state.minScale || 0.05, Math.min(8, state.scale * factor));
      const k = next / state.scale;
      // Anchor the zoom at the cursor: the graph point under the cursor
      // stays under the cursor after the scale change.
      state.offset.x = cx - rect.width / 2 - (cx - rect.width / 2 - state.offset.x) * k;
      state.offset.y = cy - rect.height / 2 - (cy - rect.height / 2 - state.offset.y) * k;
      state.scale = next;
    };
    canvas.addEventListener("wheel", onWheel, { passive: false });
    canvas.addEventListener("pointerdown", onPointerDown);
    canvas.addEventListener("pointermove", onPointerMove);
    canvas.addEventListener("pointerup", onPointerUp);
    canvas.addEventListener("pointercancel", onPointerUp);

    return () => {
      disposed = true;
      cancelAnimationFrame(frame);
      observer.disconnect();
      canvas.removeEventListener("wheel", onWheel);
      canvas.removeEventListener("pointerdown", onPointerDown);
      canvas.removeEventListener("pointermove", onPointerMove);
      canvas.removeEventListener("pointerup", onPointerUp);
      canvas.removeEventListener("pointercancel", onPointerUp);
    };
  }, [highlight]);

  const selectedCommunitySize = selected?.community != null ? communitySizes?.get(selected.community) : null;
  const initials = selected?.name
    ?.split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join("") || "?";
  // Stable hue per friend so the avatar colour is the same on every open.
  const avatarHue = selected ? [...selected.id].reduce((acc, ch) => acc + ch.charCodeAt(0), 0) % 360 : 0;

  return (
    <div ref={wrapRef} className="fb-graph__canvas-wrap">
      <canvas
        ref={canvasRef}
        className="fb-graph__canvas"
        role="application"
        aria-label="Интерактивный граф связей друзей Facebook. Колёсико мыши — масштаб, перетаскивание — панорама и узлы, нажатие на узел открывает карточку друга."
      />
      {hover && !selected && (
        <div className="fb-graph__tooltip" role="status">
          <span className="fb-graph__tooltip-name">{hover.name}</span>
          <span className="fb-graph__tooltip-meta">{hover.degree} {hover.degree === 1 ? "связь" : "связей"} в графе</span>
        </div>
      )}
      {selected && (
        <Drawer
          mobileDrawer
          open={!!selected}
          onOpenChange={(open) => { if (!open) setSelected(null); }}
        >
          <DrawerContent className="rollapp-body fb-graph__card">
            <DrawerClose
              render={<UiButton className="absolute top-2 right-2 z-10 size-12" variant="ghost" size="icon" type="button" />}
              aria-label="Закрыть карточку"
            >
              <X aria-hidden="true" />
            </DrawerClose>
            <DrawerHeader className="pr-16 text-left!">
              <div className="fb-graph__drawer-head">
                {selected.photoUrl ? (
                  <img
                    className="fb-graph__drawer-photo"
                    src={selected.photoUrl}
                    alt=""
                    referrerPolicy="no-referrer"
                    onError={(event) => { event.currentTarget.style.display = "none"; }}
                  />
                ) : (
                  <span
                    className="fb-graph__drawer-avatar"
                    style={{ background: `hsl(${avatarHue} 65% 45%)` }}
                    aria-hidden="true"
                  >
                    {initials}
                  </span>
                )}
                <div className="fb-graph__drawer-title">
                  <DrawerTitle className="wrap-anywhere">{selected.name}</DrawerTitle>
                  <DrawerDescription>
                    {selected.mutual != null ? `${selected.mutual} общих ${selected.mutual === 1 ? "друг" : selected.mutual < 5 ? "друга" : "друзей"}` : "Друг Facebook"}
                  </DrawerDescription>
                </div>
              </div>
            </DrawerHeader>
            <div className="app-drawer-body flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4">
              <dl className="fb-graph__drawer-facts">
                <div className="fb-graph__drawer-fact">
                  <dt>Связей в графе</dt>
                  <dd>{selected.degree ?? "—"}</dd>
                </div>
                <div className="fb-graph__drawer-fact">
                  <dt>Сообщество</dt>
                  <dd>
                    {selected.community != null
                      ? `№${selected.community}${selectedCommunitySize ? ` · ${selectedCommunitySize} чел.` : ""}`
                      : "—"}
                  </dd>
                </div>
              </dl>
            </div>
            {selected.url && (
              <DrawerFooter>
                <a
                  className={cn(buttonVariants({ size: "lg" }), "gap-2")}
                  href={selected.url}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Открыть профиль в Facebook
                </a>
              </DrawerFooter>
            )}
          </DrawerContent>
        </Drawer>
      )}
    </div>
  );
}

export function ContactFbGraph() {
  const searchId = useId();
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    api.get("/contacts/fb-graph")
      .then((payload) => { if (!cancelled) setData(buildGraph(payload)); })
      .catch((loadError) => { if (!cancelled) setError(loadError.message || "Не удалось загрузить граф"); });
    return () => { cancelled = true; };
  }, [reloadKey]);

  const query = search.trim().toLowerCase();
  const highlight = useMemo(() => {
    if (!data || !query) return null;
    const matched = new Set();
    for (const node of data.nodes) {
      if (node.name.toLowerCase().includes(query)) {
        matched.add(node.id);
        for (const neighbor of data.adjacency.get(node.id) || []) matched.add(neighbor);
      }
    }
    return matched.size ? matched : new Set();
  }, [data, query]);

  const communitySizes = useMemo(() => {
    if (!data) return null;
    const sizes = new Map();
    for (const node of data.nodes) {
      if (node.community == null) continue;
      sizes.set(node.community, (sizes.get(node.community) || 0) + 1);
    }
    return sizes;
  }, [data]);

  if (error) {
    return (
      <div className="fb-graph__state">
        <p className="fb-graph__state-text">{error}</p>
        <Button variant="outline" onClick={() => { setError(""); setData(null); setReloadKey((value) => value + 1); }}>Попробовать снова</Button>
      </div>
    );
  }
  if (!data) {
    return <div className="fb-graph__state"><Spinner aria-label="Загрузка графа" /><p className="fb-graph__state-text">Загружаем граф…</p></div>;
  }

  const meta = data.meta || {};

  return (
    <div className="fb-graph" data-not-typeset>
      <div className="fb-graph__bar">
        <InputGroup className="fb-graph__search">
          <InputGroupAddon align="inline-start"><Search aria-hidden="true" /></InputGroupAddon>
          <InputGroupInput id={searchId} type="search" aria-label="Найти друга в графе" placeholder="Найти друга в графе" value={search} onChange={(event) => setSearch(event.target.value)} />
          {search && <InputGroupAddon align="inline-end"><InputGroupButton type="button" size="icon-sm" className="fb-graph__search-clear rounded-full" aria-label="Очистить поиск" onClick={() => setSearch("")}><X /></InputGroupButton></InputGroupAddon>}
        </InputGroup>
        <p className="fb-graph__stats">
          {data.nodes.length} человек · {data.links.length} связей
          {meta.visited_pages ? ` · обход: ${meta.visited_pages} страниц` : ""}
        </p>
      </div>
      <ContactFbGraphCanvas graph={data} meta={meta} highlight={highlight} communitySizes={communitySizes} />
    </div>
  );
}

export default ContactFbGraph;
