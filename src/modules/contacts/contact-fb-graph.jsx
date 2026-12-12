import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Maximize, Minus, Plus, Search, X } from "lucide-react";
import { api } from "../runtime/api.js";
import { ControlBar } from "@/components/control-bar";
import { PageActionButton } from "@/components/page-action-button";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { Spinner } from "@/components/ui/spinner";
import {
  Drawer, DrawerBody, DrawerClose, DrawerContent, DrawerFooter, DrawerSectionHeader,
} from "@/components/form-surface";
import { cn } from "@/lib/utils";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";
import "./contact-fb-graph.css";
import { buildGraph, runTick, DEFAULT_PHYSICS, ALPHA_FLOOR, ALPHA_DECAY } from "./fb-graph-engine.js";

// The simulation always runs with alpha decaying to ALPHA_FLOOR and pauses
// there; drags re-heat it. Early energy-based exits freeze under-relaxed layouts.
const REHEAT_TICKS = 150;
const number = new Intl.NumberFormat("ru-RU");
const plural = new Intl.PluralRules("ru-RU");
const participantWords = { one: "участник", few: "участника", many: "участников" };
const linkWords = { one: "связь", few: "связи", many: "связей" };

function countLabel(count, words) {
  return `${number.format(count)} ${words[plural.select(count)] || words.many}`;
}

function graphBounds(nodes) {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const { x, y } of nodes) {
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);
  }
  return { minX, maxX, minY, maxY };
}

function fitViewport(view, nodes, width, height) {
  if (!nodes.length || width <= 48 || height <= 48) return;
  const { minX, maxX, minY, maxY } = graphBounds(nodes);
  const scale = Math.min(2, (width - 48) / Math.max(1, maxX - minX), (height - 48) / Math.max(1, maxY - minY));
  view.scale = scale;
  view.minScale = Math.max(0.02, scale * 0.2);
  view.offset.x = -(minX + maxX) / 2 * scale;
  view.offset.y = -(minY + maxY) / 2 * scale;
}

function zoomViewport(view, factor, x = 0, y = 0) {
  view.autoFit = false;
  const next = Math.max(view.minScale || 0.05, Math.min(8, view.scale * factor));
  const ratio = next / view.scale;
  view.offset.x = x - (x - view.offset.x) * ratio;
  view.offset.y = y - (y - view.offset.y) * ratio;
  view.scale = next;
}

function ContactFbGraphCanvas({ graph, active, highlight, onSelect }) {
  const canvasRef = useRef(null);
  const wrapRef = useRef(null);
  const [hover, setHover] = useState(null);
  const stateRef = useRef({ drag: null, pan: null, pressed: null, offset: { x: 0, y: 0 }, scale: 1, hover: null, autoFit: true });
  const highlightRef = useRef(highlight);
  highlightRef.current = highlight;
  const selectRef = useRef(onSelect);
  selectRef.current = onSelect;
  const alphaRef = useRef(1);
  const resetViewport = () => {
    const { clientWidth, clientHeight } = wrapRef.current;
    stateRef.current.autoFit = true;
    fitViewport(stateRef.current, graph.nodes, clientWidth, clientHeight);
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    if (!active || !canvas || !wrap) return undefined;
    const context = canvas.getContext("2d");
    let frame = 0;
    let disposed = false;

    const resize = () => {
      const { clientWidth: width, clientHeight: height } = wrap;
      const ratio = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.max(1, Math.round(width * ratio));
      canvas.height = Math.max(1, Math.round(height * ratio));
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      if (stateRef.current.autoFit) fitViewport(stateRef.current, graph.nodes, width, height);
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(wrap);

    const cssVar = (name) => getComputedStyle(wrap).getPropertyValue(name).trim();

    let reheatTicks = 0;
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
    let paintedHighlight;
    let paintedTone;

    // Images arrive after the first layer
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
      const { minX, maxX, minY, maxY } = graphBounds(current.nodes);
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
      const edgeColor = cssVar("--muted-foreground");
      const defaultNodeColor = cssVar("--foreground");
      const highlightSet = highlightRef.current;
      const tone = cssVar("--fb-graph-node-tone");
      layerCtx.setTransform(layerScale, 0, 0, layerScale, 0, 0);
      layerCtx.translate(-layerOriginX, -layerOriginY);
      layerCtx.lineWidth = 1 / layerScale;
      layerCtx.strokeStyle = edgeColor;
      for (const link of current.links) {
        const a = current.byId.get(link.source);
        const b = current.byId.get(link.target);
        if (!a || !b) continue;
        const dimmed = highlightSet && !highlightSet.has(a.id) && !highlightSet.has(b.id);
        layerCtx.globalAlpha = dimmed ? 0.035 : 0.29;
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
        layerCtx.globalAlpha = dimmed ? 0.18 : 0.88;
        layerCtx.fillStyle = node.community == null
          ? defaultNodeColor
          : `oklch(${tone} 0.13 ${(node.community * 137.508 + 230) % 360})`;
        layerCtx.beginPath();
        layerCtx.arc(node.x, node.y, node.r, 0, Math.PI * 2);
        layerCtx.fill();
      }
      layerCtx.globalAlpha = 1;
      layerStale = false;
      paintedHighlight = highlightSet;
      paintedTone = tone;
    };

    const draw = () => {
      if (disposed) return;
      const now = performance.now();
      const elapsed = Math.min(120, now - lastFrame);
      lastFrame = now;
      const width = canvas.clientWidth;
      const height = canvas.clientHeight;
      const state = stateRef.current;
      let ticking = false;
      if (state.drag || reheatTicks > 0 || alphaRef.current > ALPHA_FLOOR) {
        const ticks = state.drag ? 1 : Math.min(2, Math.max(1, Math.round(elapsed / 16)));
        for (let i = 0; i < ticks; i += 1) {
          if (reheatTicks <= 0 && alphaRef.current <= ALPHA_FLOOR) break;
          physics.alpha = alphaRef.current;
          runTick(graph, width, height, physics);
          alphaRef.current = Math.max(ALPHA_FLOOR, alphaRef.current * ALPHA_DECAY);
          if (reheatTicks > 0) reheatTicks -= 1;
          ticking = true;
          if (performance.now() - now > 8) break;
        }
      }
      if (ticking && state.autoFit) fitViewport(state, graph.nodes, width, height);
      if (ticking || state.scale > layerDetail * 1.6) layerStale = true;
      if (layerStale || paintedHighlight !== highlightRef.current || paintedTone !== cssVar("--fb-graph-node-tone")) renderLayer(graph);

      const { offset, scale, hover: hoverNode } = state;
      context.clearRect(0, 0, width, height);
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
        const node = graph.byId.get(hoverNode.id);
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
      for (const node of graph.nodes) {
        const dist = Math.hypot(node.x - pos.x, node.y - pos.y);
        if (dist < bestDist + node.r) { best = node; bestDist = dist; }
      }
      return best;
    };

    const onPointerDown = (event) => {
      if (!event.isPrimary || event.button !== 0) return;
      stateRef.current.autoFit = false;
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
      if (!event.isPrimary) return;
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
    const finishPointer = (event, cancelled = false) => {
      if (!event.isPrimary) return;
      const state = stateRef.current;
      const pressed = state.pressed;
      if (state.drag) {
        // Let the neighbourhood relax around the dropped node.
        reheatTicks = REHEAT_TICKS;
        alphaRef.current = 1;
      }
      if (
        !cancelled && pressed?.node
        && Math.hypot(event.clientX - pressed.x, event.clientY - pressed.y) < 6
      ) {
        // Plain click (not a drag) on a node opens the friend card.
        selectRef.current(pressed.node, canvas);
      }
      state.pressed = null;
      state.drag = null;
      state.pan = null;
      if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
    };
    const onPointerUp = (event) => finishPointer(event);
    const onPointerCancel = (event) => finishPointer(event, true);
    const clearHover = () => {
      stateRef.current.hover = null;
      setHover(null);
    };
    const onWheel = (event) => {
      event.preventDefault();
      const state = stateRef.current;
      const rect = canvas.getBoundingClientRect();
      zoomViewport(state, Math.exp(-event.deltaY * 0.0015), event.clientX - rect.left - rect.width / 2, event.clientY - rect.top - rect.height / 2);
    };
    canvas.addEventListener("wheel", onWheel, { passive: false });
    canvas.addEventListener("pointerdown", onPointerDown);
    canvas.addEventListener("pointermove", onPointerMove);
    canvas.addEventListener("pointerup", onPointerUp);
    canvas.addEventListener("pointercancel", onPointerCancel);
    canvas.addEventListener("pointerleave", clearHover);
    canvas.addEventListener("lostpointercapture", onPointerCancel);

    return () => {
      disposed = true;
      cancelAnimationFrame(frame);
      observer.disconnect();
      canvas.removeEventListener("wheel", onWheel);
      canvas.removeEventListener("pointerdown", onPointerDown);
      canvas.removeEventListener("pointermove", onPointerMove);
      canvas.removeEventListener("pointerup", onPointerUp);
      canvas.removeEventListener("pointercancel", onPointerCancel);
      canvas.removeEventListener("pointerleave", clearHover);
      canvas.removeEventListener("lostpointercapture", onPointerCancel);
      stateRef.current.drag = null;
      stateRef.current.pan = null;
      stateRef.current.pressed = null;
    };
  }, [active, graph]);

  return (
    <div ref={wrapRef} className="fb-graph__canvas-wrap">
      <canvas
        ref={canvasRef}
        className="fb-graph__canvas"
        tabIndex={-1}
        aria-label="Интерактивный граф связей друзей Facebook"
      />
      {hover && (
        <Card size="sm" className="fb-graph__tooltip" role="status">
          <CardContent className="grid min-w-0 gap-1">
            <span className="wrap-anywhere font-medium">{hover.name}</span>
            <span className="text-caption text-muted-foreground">{countLabel(hover.degree ?? 0, linkWords)}</span>
          </CardContent>
        </Card>
      )}
      <ControlBar aria-label="Масштаб графа" className="fb-graph__zoom">
        <Button type="button" variant="outline" size="icon" data-control-icon="" aria-label="Уменьшить масштаб" title="Уменьшить масштаб" onClick={() => zoomViewport(stateRef.current, 1 / 1.3)}>
          <Minus aria-hidden="true" />
        </Button>
        <Button type="button" variant="outline" size="icon" data-control-icon="" aria-label="Увеличить масштаб" title="Увеличить масштаб" onClick={() => zoomViewport(stateRef.current, 1.3)}>
          <Plus aria-hidden="true" />
        </Button>
        <Button type="button" variant="outline" size="icon" data-control-icon="" aria-label="Показать весь граф" title="Показать весь граф" onClick={resetViewport}>
          <Maximize aria-hidden="true" />
        </Button>
      </ControlBar>
    </div>
  );
}

function ContactFbGraphDrawer({ participant, communitySize, open, onOpenChange, onAfterClose, returnFocus }) {
  if (!participant) return null;
  const initials = participant.name.trim().split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase();
  const mutualWords = { one: "общий друг", few: "общих друга", many: "общих друзей" };
  return (
    <Drawer mobileDrawer open={open} onOpenChange={onOpenChange} onAfterClose={onAfterClose}>
      <DrawerContent className="rollapp-body" finalFocus={returnFocus} data-fb-graph-drawer="">
        <DrawerSectionHeader
          title={<span className="flex min-w-0 items-center gap-3">
            <Avatar size="lg" aria-hidden="true">
              {participant.photoUrl && <AvatarImage src={participant.photoUrl} alt="" referrerPolicy="no-referrer" />}
              <AvatarFallback>{initials}</AvatarFallback>
            </Avatar>
            <span className="min-w-0 wrap-anywhere">{participant.name}</span>
          </span>}
          endAction={<DrawerClose render={<Button type="button" variant="outline" size="icon" />} aria-label="Закрыть карточку">
            <X aria-hidden="true" />
          </DrawerClose>}
        />
        <DrawerBody className="grid gap-4">
          {participant.mutual != null && <p className="text-muted-foreground">{countLabel(participant.mutual, mutualWords)}</p>}
          <Card size="sm">
            <CardContent>
              <dl className="grid grid-cols-2 gap-3">
                <div className="grid min-w-0 gap-1">
                  <dt className="text-caption text-muted-foreground">Связей в графе</dt>
                  <dd className="text-rollapp-body font-medium tabular-nums">{number.format(participant.degree ?? 0)}</dd>
                </div>
                <div className="grid min-w-0 gap-1">
                  <dt className="text-caption text-muted-foreground">Сообщество</dt>
                  <dd className="grid min-w-0 gap-1 tabular-nums">
                    <span className="text-rollapp-body font-medium">{participant.community != null ? `№${number.format(participant.community)}` : "—"}</span>
                    {communitySize > 0 && <span className="text-caption text-muted-foreground">{countLabel(communitySize, participantWords)}</span>}
                  </dd>
                </div>
              </dl>
            </CardContent>
          </Card>
        </DrawerBody>
        {participant.url && (
          <DrawerFooter>
            <a
              data-slot="button"
              className={cn(buttonVariants(), "min-w-0 flex-1 whitespace-normal text-center")}
              href={participant.url}
              target="_blank"
              rel="noopener noreferrer"
            >
              Профиль в Facebook
            </a>
          </DrawerFooter>
        )}
      </DrawerContent>
    </Drawer>
  );
}

export function ContactFbGraph({ active = true }) {
  const titleId = useId();
  const searchRef = useRef(null);
  const drawerOpener = useRef(null);
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [participant, setParticipant] = useState(null);
  const [drawerOpen, setDrawerOpen] = useState(false);

  useEffect(() => {
    if (!active || data || error) return undefined;
    let cancelled = false;
    api.get("/contacts/fb-graph")
      .then((payload) => { if (!cancelled) setData(buildGraph(payload)); })
      .catch((loadError) => { if (!cancelled) setError(loadError.message || "Не удалось загрузить граф"); });
    return () => { cancelled = true; };
  }, [active, data, error]);

  const query = search.trim().toLocaleLowerCase("ru");
  const matches = useMemo(() => (
    data && query ? data.nodes.filter((node) => node.name.toLocaleLowerCase("ru").includes(query)) : []
  ), [data, query]);
  const highlight = useMemo(() => {
    if (!data || !query) return null;
    const ids = new Set();
    for (const node of matches) {
      ids.add(node.id);
      for (const id of data.adjacency.get(node.id) || []) ids.add(id);
    }
    return ids;
  }, [data, matches, query]);
  const communitySizes = useMemo(() => {
    const sizes = new Map();
    for (const node of data?.nodes || []) {
      if (node.community != null) sizes.set(node.community, (sizes.get(node.community) || 0) + 1);
    }
    return sizes;
  }, [data]);

  const openParticipant = (node, opener) => {
    drawerOpener.current = opener;
    setParticipant(node);
    setDrawerOpen(true);
  };

  return (
    <section aria-labelledby={titleId} data-not-typeset="">
      <Card className="min-w-0">
        <CardHeader className="fb-graph__header">
          <div className="grid min-w-0 gap-1">
            <h2 id={titleId} data-slot="card-title" className="font-heading text-xl font-semibold">Сеть друзей Facebook</h2>
            {data?.nodes.length > 0 && (
              <p className="text-caption text-muted-foreground tabular-nums">
                {countLabel(data.nodes.length, participantWords)} · {countLabel(data.links.length, linkWords)}
              </p>
            )}
          </div>
          {data?.nodes.length > 0 && (
            <div className="fb-graph__search-wrap">
              <InputGroup className="fb-graph__search">
                <InputGroupAddon><Search aria-hidden="true" /></InputGroupAddon>
                <InputGroupInput
                  ref={searchRef}
                  type="search"
                  aria-label="Найти друга в графе"
                  placeholder="Поиск по имени"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && !event.nativeEvent.isComposing && matches.length === 1) openParticipant(matches[0], searchRef.current);
                  }}
                />
                {search && <InputGroupAddon align="inline-end">
                  <InputGroupButton size="icon-sm" className="rounded-full" aria-label="Очистить поиск" onClick={() => { setSearch(""); searchRef.current?.focus(); }}>
                    <X aria-hidden="true" />
                  </InputGroupButton>
                </InputGroupAddon>}
              </InputGroup>
              {query && <p role="status" className="text-caption text-muted-foreground">
                {matches.length ? `Найдено ${number.format(matches.length)}${matches.length === 1 ? " · Enter открывает карточку" : ""}` : "Ничего не найдено"}
              </p>}
            </div>
          )}
        </CardHeader>
        <CardContent>
          {error ? (
            <Empty className="fb-graph__state">
              <EmptyHeader role="alert">
                <EmptyTitle>Не удалось загрузить сеть друзей</EmptyTitle>
                <EmptyDescription>{error}</EmptyDescription>
              </EmptyHeader>
              <PageActionButton type="button" variant="outline" onClick={() => setError("")}>Попробовать снова</PageActionButton>
            </Empty>
          ) : !data ? (
            <Empty className="fb-graph__state" role="status">
              <Spinner aria-hidden="true" />
              <EmptyDescription>Загружаем сеть друзей…</EmptyDescription>
            </Empty>
          ) : data.nodes.length === 0 ? (
            <Empty className="fb-graph__state">
              <EmptyHeader><EmptyTitle>Пока нет участников</EmptyTitle></EmptyHeader>
            </Empty>
          ) : (
            <ContactFbGraphCanvas graph={data} active={active} highlight={highlight} onSelect={openParticipant} />
          )}
        </CardContent>
      </Card>
      <ContactFbGraphDrawer
        participant={participant}
        communitySize={communitySizes.get(participant?.community)}
        open={active && drawerOpen}
        onOpenChange={setDrawerOpen}
        onAfterClose={() => setParticipant(null)}
        returnFocus={drawerOpener}
      />
    </section>
  );
}

export default ContactFbGraph;
