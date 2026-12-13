import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ChevronRight, Maximize, Minus, Plus, Search, X } from "lucide-react";
import { api } from "../runtime/api.js";
import { ControlBar } from "@/components/control-bar";
import { FullscreenDialog } from "@/components/fullscreen-dialog";
import { PageActionButton } from "@/components/page-action-button";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { Spinner } from "@/components/ui/spinner";
import {
  Drawer, DrawerBody, DrawerClose, DrawerContent, DrawerFooter, DrawerSectionHeader, DrawerTitle,
} from "@/components/form-surface";
import { cn } from "@/lib/utils";
import { useIsMobile } from "@/hooks/use-mobile";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";
import "./contact-fb-graph.css";
import { buildGraph } from "./fb-graph-engine.js";

const number = new Intl.NumberFormat("ru-RU");
const plural = new Intl.PluralRules("ru-RU");
const byName = new Intl.Collator("ru", { sensitivity: "base", numeric: true });
const participantWords = { one: "участник", few: "участника", many: "участников" };
const linkWords = { one: "связь", few: "связи", many: "связей" };
const friendWords = { one: "друг", few: "друга", many: "друзей" };
const viewportInset = 24;
const maxScale = 8;

function countLabel(count, words) {
  return `${number.format(count)} ${words[plural.select(count)] || words.many}`;
}

function nodeRadius(node) {
  return node.photoUrl ? node.r * 1.35 : node.r;
}

function graphBounds(nodes) {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const node of nodes) {
    const { x, y } = node;
    const radius = nodeRadius(node);
    minX = Math.min(minX, x - radius);
    maxX = Math.max(maxX, x + radius);
    minY = Math.min(minY, y - radius);
    maxY = Math.max(maxY, y + radius);
  }
  return { minX, maxX, minY, maxY };
}

function fittedScale({ bounds: { minX, maxX, minY, maxY }, width, height, insets }) {
  return Math.min(
    2,
    Math.max(1, width - 2 * viewportInset) / Math.max(1, maxX - minX),
    Math.max(1, height - insets.top - insets.bottom - 2 * viewportInset) / Math.max(1, maxY - minY),
  );
}

function fitViewport(view) {
  const { minX, maxX, minY, maxY } = view.bounds;
  view.scale = fittedScale(view);
  view.offset.x = -(minX + maxX) / 2 * view.scale;
  view.offset.y = (view.insets.top - view.insets.bottom) / 2 - (minY + maxY) / 2 * view.scale;
}

function zoomViewport(view, factor, x = 0, y = 0) {
  const minScale = Math.min(0.02, fittedScale(view));
  const next = Math.max(minScale, Math.min(maxScale, view.scale * factor));
  if (view.scale === next) return false;
  const ratio = next / view.scale;
  view.offset.x = x - (x - view.offset.x) * ratio;
  view.offset.y = y - (y - view.offset.y) * ratio;
  view.scale = next;
  view.autoFit = false;
  return true;
}

function ContactFbGraphCanvas({ graph, stateRef, headerRef, highlight, onSelect }) {
  const canvasRef = useRef(null);
  const wrapRef = useRef(null);
  const zoomRef = useRef(null);
  const paintRef = useRef(null);
  const [hover, setHover] = useState(null);
  const highlightRef = useRef(highlight);
  highlightRef.current = highlight;
  const selectRef = useRef(onSelect);
  selectRef.current = onSelect;
  const resetViewport = () => {
    const state = stateRef.current;
    if (!state.width || !state.height) return;
    state.autoFit = true;
    fitViewport(state);
    paintRef.current?.();
  };
  const zoom = (factor) => {
    const state = stateRef.current;
    if (!state.width || !state.height || !zoomViewport(state, factor)) return;
    paintRef.current?.();
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    const controls = zoomRef.current;
    if (!canvas || !wrap || !controls) return undefined;
    const context = canvas.getContext("2d");
    let frame = 0;
    let disposed = false;
    stateRef.current.bounds = graphBounds(graph.nodes);

    const resize = () => {
      const { clientWidth: width, clientHeight: height } = wrap;
      const state = stateRef.current;
      state.width = width;
      state.height = height;
      if (!width || !height) return;
      const wrapBottom = wrap.getBoundingClientRect().bottom;
      state.insets = { top: headerRef.current?.offsetHeight ?? 0, bottom: wrapBottom - controls.getBoundingClientRect().top };
      const ratio = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.max(1, Math.round(width * ratio));
      canvas.height = Math.max(1, Math.round(height * ratio));
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      if (state.autoFit) fitViewport(state);
      layerStale = true;
      scheduleDraw();
    };

    const cssVar = (name) => getComputedStyle(wrap).getPropertyValue(name).trim();
    const gridSize = Number.parseFloat(getComputedStyle(wrap).backgroundSize) || 20;

    // Reuse the offscreen graph layer when the user pans or hovers.
    const layer = document.createElement("canvas");
    const layerCtx = layer.getContext("2d");
    let layerScale = 1; // device px per graph unit in the layer
    let layerOriginX = 0; // graph coordinate mapped to layer pixel (0, 0)
    let layerOriginY = 0;
    let layerDetail = 1; // zoom level the layer was rendered at
    let layerStale = true;
    let paintedHighlight;

    // Photos can arrive after the first paint, without changing node positions.
    const photoImages = new Map();
    const photoImageFor = (url) => {
      let image = photoImages.get(url);
      if (!image) {
        image = new Image();
        image.referrerPolicy = "no-referrer";
        image.crossOrigin = "anonymous";
        image.onload = () => {
          layerStale = true;
          scheduleDraw();
        };
        image.src = url;
        photoImages.set(url, image);
      }
      return image;
    };

    const renderLayer = (current) => {
      const pad = 16;
      const { minX, maxX, minY, maxY } = stateRef.current.bounds;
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
      const currentHighlight = highlightRef.current;
      layerCtx.setTransform(layerScale, 0, 0, layerScale, 0, 0);
      layerCtx.translate(-layerOriginX, -layerOriginY);
      layerCtx.lineWidth = 1 / layerScale;
      layerCtx.strokeStyle = edgeColor;
      for (const link of current.links) {
        const a = current.byId.get(link.source);
        const b = current.byId.get(link.target);
        if (!a || !b) continue;
        const dimmed = currentHighlight && (currentHighlight.source != null
          ? a.id !== currentHighlight.source && b.id !== currentHighlight.source
          : !currentHighlight.nodes.has(a.id) && !currentHighlight.nodes.has(b.id));
        layerCtx.globalAlpha = dimmed ? 0.035 : 0.29;
        layerCtx.beginPath();
        layerCtx.moveTo(a.x, a.y);
        layerCtx.lineTo(b.x, b.y);
        layerCtx.stroke();
      }
      layerCtx.fillStyle = cssVar("--foreground");
      for (const node of current.nodes) {
        const dimmed = currentHighlight && !currentHighlight.nodes.has(node.id);
        if (node.photoUrl) {
          const image = photoImageFor(node.photoUrl);
          if (image.complete && image.naturalWidth > 0) {
            // Circular cover-cropped photo; radius grows a touch so faces read.
            const pr = nodeRadius(node);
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
        layerCtx.beginPath();
        layerCtx.arc(node.x, node.y, node.r, 0, Math.PI * 2);
        layerCtx.fill();
      }
      layerCtx.globalAlpha = 1;
      layerStale = false;
      paintedHighlight = currentHighlight;
    };

    const draw = () => {
      frame = 0;
      if (disposed) return;
      const width = canvas.clientWidth;
      const height = canvas.clientHeight;
      const state = stateRef.current;
      if (!width || !height) return;
      if (layerStale || state.scale > layerDetail * 1.6
        || paintedHighlight !== highlightRef.current) renderLayer(graph);

      const { offset, scale, hover: hoverNode } = state;
      wrap.style.backgroundPosition = `${offset.x % gridSize}px ${offset.y % gridSize}px`;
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
    };
    const scheduleDraw = () => {
      if (!disposed && !frame) frame = requestAnimationFrame(draw);
    };
    paintRef.current = scheduleDraw;
    const observer = new ResizeObserver(resize);
    observer.observe(wrap);
    if (headerRef.current) observer.observe(headerRef.current);
    const themeObserver = new MutationObserver(() => {
      layerStale = true;
      scheduleDraw();
    });
    themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    resize();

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

    const panViewport = (dx, dy) => {
      const state = stateRef.current;
      if (!dx && !dy) return;
      state.offset.x += dx;
      state.offset.y += dy;
      state.autoFit = false;
      clearHover();
    };

    const touches = new Map();
    let pinch = null;
    const touchGeometry = () => {
      const [a, b] = touches.values();
      return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, distance: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)) };
    };
    const cancelDrag = () => {
      const state = stateRef.current;
      if (!state.drag) return;
      const { node, x, y } = state.drag;
      node.x = x;
      node.y = y;
      state.drag = null;
      state.bounds = graphBounds(graph.nodes);
      layerStale = true;
      scheduleDraw();
    };
    const onPointerDown = (event) => {
      if (event.pointerType === "touch") {
        if (touches.size === 2) return;
        touches.set(event.pointerId, { x: event.clientX, y: event.clientY });
        canvas.setPointerCapture(event.pointerId);
        if (touches.size === 2) {
          cancelDrag();
          stateRef.current.pressed = null;
          stateRef.current.pan = null;
          pinch = touchGeometry();
          clearHover();
          return;
        }
      }
      if (!event.isPrimary || event.button !== 0) return;
      const node = event.shiftKey ? null : nodeAt(event);
      stateRef.current.pressed = { x: event.clientX, y: event.clientY, node };
      if (node) {
        const pos = toGraph(event);
        stateRef.current.drag = { node, x: node.x, y: node.y, dx: node.x - pos.x, dy: node.y - pos.y };
      } else {
        stateRef.current.pan = { x: event.clientX, y: event.clientY };
      }
      canvas.setPointerCapture(event.pointerId);
    };
    const onPointerMove = (event) => {
      if (touches.has(event.pointerId)) {
        touches.set(event.pointerId, { x: event.clientX, y: event.clientY });
        if (pinch) {
          if (touches.size === 2) {
            const next = touchGeometry();
            const rect = canvas.getBoundingClientRect();
            const changed = zoomViewport(
              stateRef.current, next.distance / pinch.distance,
              pinch.x - rect.left - rect.width / 2, pinch.y - rect.top - rect.height / 2,
            );
            panViewport(next.x - pinch.x, next.y - pinch.y);
            if (changed) scheduleDraw();
            pinch = next;
          }
          return;
        }
      }
      if (!event.isPrimary) return;
      const state = stateRef.current;
      if (state.drag) {
        const pos = toGraph(event);
        const nextX = pos.x + state.drag.dx;
        const nextY = pos.y + state.drag.dy;
        if (state.drag.node.x === nextX && state.drag.node.y === nextY) return;
        state.drag.node.x = nextX;
        state.drag.node.y = nextY;
        state.bounds = graphBounds(graph.nodes);
        layerStale = true;
        scheduleDraw();
      } else if (state.pan) {
        panViewport(event.clientX - state.pan.x, event.clientY - state.pan.y);
        state.pan.x = event.clientX;
        state.pan.y = event.clientY;
      } else {
        const node = nodeAt(event);
        if (node !== state.hover) {
          state.hover = node;
          setHover(node);
          scheduleDraw();
        }
      }
    };
    const finishPointer = (event, cancelled = false) => {
      if (touches.delete(event.pointerId) && pinch) {
        if (!touches.size) pinch = null;
        if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
        return;
      }
      if (!event.isPrimary) return;
      const state = stateRef.current;
      const pressed = state.pressed;
      if (cancelled) cancelDrag();
      if (
        !cancelled && pressed?.node
        && Math.hypot(event.clientX - pressed.x, event.clientY - pressed.y) < 6
      ) {
        // Plain click (not a drag) on a node opens the friend card.
        selectRef.current(pressed.node, canvas);
      }
      if (!cancelled && state.drag && (state.drag.node.x !== state.drag.x || state.drag.node.y !== state.drag.y)) {
        state.autoFit = false;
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
      scheduleDraw();
    };
    const onWheel = (event) => {
      const state = stateRef.current;
      if (state.pressed) return;
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? state.height : 1;
      const { deltaX, deltaY } = event;
      if (!event.ctrlKey && !event.metaKey) {
        event.preventDefault();
        panViewport(-(event.shiftKey ? deltaX || deltaY : deltaX) * unit, event.shiftKey ? 0 : -deltaY * unit);
        return;
      }
      event.preventDefault();
      const rect = canvas.getBoundingClientRect();
      if (zoomViewport(state, Math.exp(-deltaY * unit * 0.0015), event.clientX - rect.left - rect.width / 2, event.clientY - rect.top - rect.height / 2)) {
        clearHover();
      }
    };
    const onKeyDown = (event) => {
      if (event.altKey || event.ctrlKey || event.metaKey || stateRef.current.pressed) return;
      const step = event.shiftKey ? 96 : 32;
      switch (event.key) {
        case "ArrowLeft": panViewport(step, 0); break;
        case "ArrowRight": panViewport(-step, 0); break;
        case "ArrowUp": panViewport(0, step); break;
        case "ArrowDown": panViewport(0, -step); break;
        default: return;
      }
      event.preventDefault();
    };
    canvas.addEventListener("wheel", onWheel, { passive: false });
    canvas.addEventListener("keydown", onKeyDown);
    canvas.addEventListener("pointerdown", onPointerDown);
    canvas.addEventListener("pointermove", onPointerMove);
    canvas.addEventListener("pointerup", onPointerUp);
    canvas.addEventListener("pointercancel", onPointerCancel);
    canvas.addEventListener("pointerleave", clearHover);
    canvas.addEventListener("lostpointercapture", onPointerCancel);

    return () => {
      disposed = true;
      cancelAnimationFrame(frame);
      paintRef.current = null;
      observer.disconnect();
      themeObserver.disconnect();
      canvas.removeEventListener("wheel", onWheel);
      canvas.removeEventListener("keydown", onKeyDown);
      canvas.removeEventListener("pointerdown", onPointerDown);
      canvas.removeEventListener("pointermove", onPointerMove);
      canvas.removeEventListener("pointerup", onPointerUp);
      canvas.removeEventListener("pointercancel", onPointerCancel);
      canvas.removeEventListener("pointerleave", clearHover);
      canvas.removeEventListener("lostpointercapture", onPointerCancel);
      cancelDrag();
      stateRef.current.pan = null;
      stateRef.current.pressed = null;
      stateRef.current.hover = null;
    };
  }, [graph, headerRef, stateRef]);

  useEffect(() => {
    paintRef.current?.();
  }, [highlight]);

  return (
    <div ref={wrapRef} className="fb-graph__canvas-wrap">
      <canvas
        ref={canvasRef}
        className="fb-graph__canvas"
        tabIndex={0}
        aria-label="Интерактивный граф связей друзей Facebook"
        aria-description="Перемещайте граф перетаскиванием, прокруткой или стрелками. Ctrl и прокрутка меняют масштаб."
      />
      {hover && (
        <Card size="sm" className="fb-graph__tooltip" role="status">
          <CardContent className="grid min-w-0 gap-1">
            <span className="wrap-anywhere font-medium">{hover.name}</span>
            <span className="text-caption text-muted-foreground">{countLabel(hover.degree ?? 0, linkWords)}</span>
          </CardContent>
        </Card>
      )}
      <ControlBar ref={zoomRef} aria-label="Масштаб графа" className="fb-graph__zoom">
        <Button type="button" variant="outline" size="icon" data-control-icon="" aria-label="Уменьшить масштаб" title="Уменьшить масштаб" onClick={() => zoom(1 / 1.3)}>
          <Minus aria-hidden="true" />
        </Button>
        <Button type="button" variant="outline" size="icon" data-control-icon="" aria-label="Увеличить масштаб" title="Увеличить масштаб" onClick={() => zoom(1.3)}>
          <Plus aria-hidden="true" />
        </Button>
        <Button type="button" variant="outline" size="icon" data-control-icon="" aria-label="Показать весь граф" title="Показать весь граф" onClick={resetViewport}>
          <Maximize aria-hidden="true" />
        </Button>
      </ControlBar>
    </div>
  );
}

function FriendGraphAvatar({ participant, size, allowLookup = false }) {
  const [savedPhotoFailed, setSavedPhotoFailed] = useState(false);
  const initials = participant.name.trim().split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase();
  const saved = savedPhotoFailed ? null : participant.photoUrl;
  const src = saved || (allowLookup ? participant.avatarPath : null);
  return (
    <Avatar size={size} aria-hidden="true">
      {src && <AvatarImage
        key={src}
        src={src}
        alt=""
        referrerPolicy="no-referrer"
        onLoadingStatusChange={status => {
          if (status === "error" && saved && allowLookup) setSavedPhotoFailed(true);
        }}
      />}
      <AvatarFallback>{initials}</AvatarFallback>
    </Avatar>
  );
}

function ContactFbGraphDrawer({ entry, friends, onSelectFriend, onBack, open, onOpenChange, onAfterClose, returnFocus, renderContact, panel, setPanel }) {
  const friendsHeadingId = useId();
  const headingRef = useRef(null);
  const friendsRef = useRef(null);
  const canGoBack = Boolean(onBack);
  const showingFriends = !renderContact || panel === "friends";
  const isMobile = useIsMobile();
  const nativePage = Boolean(renderContact) && isMobile;
  useLayoutEffect(() => {
    const friendsSection = friendsRef.current;
    if (!open || !entry) return;
    const scrollOwner = nativePage ? window : friendsSection?.closest('[data-slot="scroll-area-viewport"]');
    if (nativePage || showingFriends) scrollOwner?.scrollTo({ top: showingFriends ? entry.scrollTop ?? 0 : 0, behavior: "instant" });
    if (!canGoBack && entry.returnTo == null) return;
    const previousRow = !showingFriends || entry.returnTo == null ? null : friendsSection?.querySelector(
      `[data-fb-friend-id="${CSS.escape(String(entry.returnTo))}"]`,
    );
    (previousRow || headingRef.current)?.focus({ preventScroll: true });
  }, [open, entry, canGoBack, showingFriends, nativePage]);

  const participant = entry?.node;
  if (!participant) return null;
  const mutualWords = { one: "общий друг", few: "общих друга", many: "общих друзей" };
  const back = onBack && (
    <Button type="button" variant="outline" size="icon" data-control-icon="" onClick={onBack} aria-label="Назад к предыдущему участнику" title="Назад">
      <ArrowLeft aria-hidden="true" />
    </Button>
  );
  const close = <DrawerClose render={<Button type="button" variant="outline" size="icon" />} aria-label="Закрыть карточку">
    <X aria-hidden="true" />
  </DrawerClose>;
  const views = renderContact && <>
    <Button type="button" variant={showingFriends ? "outline" : "secondary"} aria-pressed={!showingFriends} onClick={() => setPanel("contact")}>Контакт</Button>
    <Button type="button" variant={showingFriends ? "secondary" : "outline"} aria-pressed={showingFriends} onClick={() => setPanel("friends")}>Друзья · {number.format(friends.length)}</Button>
  </>;
  return (
    <Drawer mobileDrawer={!renderContact} open={open} onOpenChange={onOpenChange} onAfterClose={onAfterClose}>
      <DrawerContent className={cn("rollapp-body", renderContact && "contact-detail-drawer app-drawer--form")} finalFocus={returnFocus} aria-label={participant.name} data-fb-graph-drawer="">
        {showingFriends ? <div className={cn("shrink-0", nativePage && "sticky top-0 z-10 bg-background")}>
          <DrawerSectionHeader
            titleRef={headingRef}
            title={<span className="flex min-w-0 items-center gap-3">
              <FriendGraphAvatar key={participant.id} participant={participant} size="lg" allowLookup />
              <span className="line-clamp-2 min-w-0 wrap-anywhere" title={participant.name}>{participant.name}</span>
            </span>}
            startAction={back}
            endAction={close}
          />
          {views && <ControlBar className="flex flex-wrap gap-2 px-4 py-2" role="group" aria-label="Карточка участника">{views}</ControlBar>}
        </div> : <ControlBar className="flex shrink-0 flex-wrap gap-2 px-4 pt-4 pb-2" role="group" aria-label="Карточка участника">
          <DrawerTitle className="sr-only" ref={headingRef} tabIndex={-1}>{participant.name}</DrawerTitle>
          {back}
          <div className="flex min-w-0 flex-1 flex-wrap gap-2">{views}</div>
          {close}
        </ControlBar>}
        {renderContact && <div className={showingFriends ? "hidden" : "contents"}>
          {renderContact(participant, () => onOpenChange(false), !showingFriends)}
        </div>}
        {showingFriends && <DrawerBody className={cn("grid gap-4", !participant.url && "fb-graph-drawer__body--without-footer")}>
          {participant.mutual != null && <p className="text-muted-foreground">{countLabel(participant.mutual, mutualWords)}</p>}
          <section ref={friendsRef} className="grid min-w-0 gap-2">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h3 id={friendsHeadingId} className="font-heading text-xl font-semibold">Друзья в графе</h3>
              <span className="text-caption text-muted-foreground tabular-nums">{countLabel(friends.length, friendWords)}</span>
            </div>
            {friends.length ? (
              <ul aria-labelledby={friendsHeadingId} role="list" className="grid min-w-0 gap-2">
                {friends.map((friend) => (
                  <li key={friend.id} className="min-w-0">
                    <Button
                      type="button"
                      variant="secondary"
                      size="lg"
                      className="h-auto min-h-12 w-full justify-between gap-2 px-3 py-2 text-left whitespace-normal"
                      data-content-control=""
                      data-fb-friend-id={friend.id}
                      onClick={() => {
                        const viewport = friendsRef.current?.closest('[data-slot="scroll-area-viewport"]');
                        onSelectFriend(friend, nativePage ? window.scrollY : viewport?.scrollTop ?? 0);
                      }}
                    >
                      <span className="flex min-w-0 items-center gap-3">
                        <FriendGraphAvatar participant={friend} />
                        <span className="min-w-0 wrap-anywhere text-rollapp-body font-normal">{friend.name}</span>
                      </span>
                      <ChevronRight aria-hidden="true" className="text-muted-foreground" />
                    </Button>
                  </li>
                ))}
              </ul>
            ) : <p className="text-muted-foreground">У этого участника нет связей в графе.</p>}
          </section>
        </DrawerBody>}
        {showingFriends && participant.url && (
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

export function ContactFbGraph({ active = true, onExit, exitFocus, renderContact }) {
  const titleId = useId();
  const searchRef = useRef(null);
  const drawerOpener = useRef(null);
  const headerRef = useRef(null);
  const cameraRef = useRef({ drag: null, pan: null, pressed: null, offset: { x: 0, y: 0 }, scale: 1, hover: null, autoFit: true });
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [trail, setTrail] = useState([]);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [panel, setPanel] = useState("contact");
  const entry = trail.at(-1);
  const participant = entry?.node;

  useEffect(() => {
    if (!active || data || error) return undefined;
    const controller = new AbortController();
    const { signal } = controller;
    let worker;

    api.get("/contacts/fb-graph", { signal })
      .then((payload) => {
        if (signal.aborted) return;
        if (!payload.nodes.length) {
          setData(buildGraph(payload));
          return;
        }
        worker = new Worker(new URL("./fb-graph-layout-worker.js", import.meta.url), { type: "module" });
        worker.onmessage = ({ data: positions }) => {
          if (!signal.aborted) setData(buildGraph(payload, positions));
        };
        worker.onerror = (event) => {
          event.preventDefault();
          if (!signal.aborted) setError("Не удалось построить граф");
        };
        worker.postMessage({
          nodes: payload.nodes.map(({ id }) => ({ id })),
          links: payload.links,
        });
      })
      .catch((loadError) => {
        if (!signal.aborted) setError(loadError.message || "Не удалось загрузить граф");
      });
    return () => {
      controller.abort();
      worker?.terminate();
    };
  }, [active, data, error]);

  const query = search.trim().toLocaleLowerCase("ru");
  const matches = useMemo(() => (
    data && query ? data.nodes.filter((node) => node.name.toLocaleLowerCase("ru").includes(query)) : []
  ), [data, query]);
  const friends = useMemo(() => {
    if (!data || !participant) return [];
    const ids = new Set(data.adjacency.get(participant.id));
    ids.delete(participant.id);
    return Array.from(ids, (id) => data.byId.get(id)).sort((a, b) => byName.compare(a.name, b.name));
  }, [data, participant]);
  const selectedId = active && drawerOpen ? participant?.id : null;
  const highlight = useMemo(() => {
    if (selectedId != null) {
      return { source: selectedId, nodes: new Set([selectedId, ...friends.map((friend) => friend.id)]) };
    }
    if (!data || !query) return null;
    const ids = new Set();
    for (const node of matches) {
      ids.add(node.id);
      for (const id of data.adjacency.get(node.id) || []) ids.add(id);
    }
    return { nodes: ids };
  }, [data, friends, matches, query, selectedId]);
  const openParticipant = (node, opener) => {
    drawerOpener.current = opener;
    setTrail([{ node }]);
    setPanel("contact");
    setDrawerOpen(true);
  };

  const selectFriend = (node, scrollTop) => {
    setPanel("contact");
    setTrail((current) => [
      ...current.slice(0, -1),
      { ...current.at(-1), returnTo: node.id, scrollTop },
      { node },
    ]);
  };
  const returnToParticipant = () => {
    setPanel("friends");
    setTrail((current) => current.slice(0, -1));
  };

  if (!active) return null;
  const workspace = (
    <section aria-labelledby={titleId} className="fb-graph" data-fb-graph-workspace="" data-not-typeset="">
      <header ref={headerRef} className="fb-graph__header">
        <div className="fb-graph__header-main">
          {onExit && (
            <ControlBar>
              <Button type="button" variant="outline" size="icon" data-control-icon="" aria-label="Вернуться к контактам" title="Вернуться к контактам" onClick={onExit}>
                <ArrowLeft aria-hidden="true" />
              </Button>
            </ControlBar>
          )}
          <div className="fb-graph__summary">
            <h2 id={titleId} className="font-heading text-xl font-semibold">Сеть друзей Facebook</h2>
            {data?.nodes.length > 0 && (
              <p className="text-caption text-muted-foreground tabular-nums">
                {countLabel(data.nodes.length, participantWords)} · {countLabel(data.links.length, linkWords)}
              </p>
            )}
          </div>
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
      </header>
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
        <ContactFbGraphCanvas graph={data} stateRef={cameraRef} headerRef={headerRef} highlight={highlight} onSelect={openParticipant} />
      )}
    </section>
  );
  return (
    <>
      {onExit ? (
        <FullscreenDialog forceDark={false} suspended={drawerOpen} onClose={onExit} finalFocus={exitFocus} aria-label="Сеть друзей Facebook">
          {workspace}
        </FullscreenDialog>
      ) : <div className="fb-graph__standalone">{workspace}</div>}
      <ContactFbGraphDrawer
        entry={entry}
        friends={friends}
        onSelectFriend={selectFriend}
        onBack={trail.length > 1 ? returnToParticipant : undefined}
        open={active && drawerOpen}
        onOpenChange={setDrawerOpen}
        onAfterClose={() => setTrail([])}
        returnFocus={drawerOpener}
        renderContact={renderContact}
        panel={panel}
        setPanel={setPanel}
      />
    </>
  );
}

export default ContactFbGraph;
