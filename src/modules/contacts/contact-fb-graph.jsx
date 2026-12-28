import { filteredPhoto, graphPhotoLoader } from "./fb-graph-photos.js";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ChevronRight, Focus, Maximize, Minus, Plus, Search, Trash2, X } from "lucide-react";
import { useProfileTileMood } from "@/modules/profile/profile-tile-mood.js";
import { api } from "../runtime/api.js";
import { ControlBar } from "@/components/control-bar";
import { FullscreenDialog } from "@/components/fullscreen-dialog";
import { PageActionButton } from "@/components/page-action-button";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@/components/ui/popover";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Spinner } from "@/components/ui/spinner";
import {
  Drawer, DrawerBody, DrawerClose, DrawerContent, DrawerFooter, DrawerSectionHeader, DrawerTitle,
} from "@/components/form-surface";
import { cn } from "@/lib/utils";
import { useIsMobile } from "@/hooks/use-mobile";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";
import { ContactFilters } from "./contact-filters.jsx";
import { ContactMarkingBadge } from "./contact-marking.jsx";
import "./contact-fb-graph.css";
import { avatarRadius, dotOpacity, edgeOpacity, hoveredBackground, hoverLight, maxScale } from "./contact-graph-style.js";
import { buildGraph, contactOnlyNeighbors, splitGraphTopology, withOwnerContacts } from "./fb-graph-engine.js";
import { createGraphDrag } from "./fb-graph-drag.js";
import { focusEdgeRoutes, traceFocusEdge } from "./fb-graph-focus-edges.js";

const number = new Intl.NumberFormat("ru-RU");
const plural = new Intl.PluralRules("ru-RU");
const byName = new Intl.Collator("ru", { sensitivity: "base", numeric: true });
const linkWords = { one: "связь", few: "связи", many: "связей" };
const friendWords = { one: "друг", few: "друга", many: "друзей" };
const contactWords = { one: "контакт", few: "контакта", many: "контактов" };
const contactListBatch = 80;
const viewportInset = 24;
const focusedAvatarRadius = 16;
const dragThreshold = 6;
const focusDuration = 620;
const focusPulseDuration = 560;
const focusedBackground = 0.11;
const emptyFilters = { company: "", category: "", favoriteOnly: false };

function filterCounts(map, field) {
  return Array.from(map, ([value, count]) => ({ [field]: value, count }))
    .sort((a, b) => b.count - a.count || byName.compare(a[field], b[field]));
}

function countLabel(count, words) {
  return `${number.format(count)} ${words[plural.select(count)] || words.many}`;
}

// Both graphs draw around the centre of the viewport. Keep the label outside
// the scaled layer so its text stays readable at every zoom level.
export function ContactGraphTooltip({ node, radius, camera, syncRef, name, count, words = linkWords }) {
  const ref = useRef(null);
  useLayoutEffect(() => {
    const label = ref.current;
    const surface = label.parentElement;
    const actions = surface.parentElement.querySelector(".fb-graph__actions");
    const position = () => {
      const { scale, offset } = camera;
      const { clientWidth: width, clientHeight: height } = surface;
      const x = width / 2 + offset.x + node.x * scale;
      const y = height / 2 + offset.y + node.y * scale;
      const gap = Math.max(6, radius * scale) + 8;
      const left = Math.max(8, Math.min(x - label.offsetWidth / 2, width - label.offsetWidth - 8));
      // Prefer the outside of the graph, leaving lines towards the centre visible.
      const bottomInset = height - actions.offsetTop;
      const above = y - gap - label.offsetHeight;
      const below = y + gap;
      const fitsAbove = above >= (camera.insets?.top ?? bottomInset) + 8;
      const fitsBelow = below + label.offsetHeight <= height - bottomInset - 8;
      const useAbove = y < height / 2 ? fitsAbove : !fitsBelow;
      const top = Math.max(8, Math.min(useAbove ? above : below, height - label.offsetHeight - 8));
      label.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
      label.style.visibility = x < 0 || x > width || y < 0 || y > height ? "hidden" : "";
    };
    position();
    const observer = new ResizeObserver(position);
    observer.observe(surface);
    observer.observe(label);
    // The overview camera and node positions can animate without React renders.
    if (syncRef) syncRef.current = position;
    return () => {
      observer.disconnect();
      if (syncRef) syncRef.current = null;
    };
  }, [node, radius, camera, syncRef]);
  return <Card ref={ref} size="sm" className="fb-graph__tooltip py-1.5" role="status">
    <CardContent className="grid min-w-0 gap-0.5 px-2.5">
      <span className="wrap-anywhere font-medium">{name}</span>
      <span className="text-caption text-muted-foreground">{countLabel(count, words)}</span>
    </CardContent>
  </Card>;
}

function focusAvatarPath(node) {
  if (!node.avatarPath) return null;
  return node.contactId ? `/api/contacts/${encodeURIComponent(node.contactId)}/avatar` : node.avatarPath;
}

function nodeRadius(node, focused = false) {
  if (node.photoRadius) return node.photoRadius;
  return node.photoUrl || (focused && focusAvatarPath(node)) ? avatarRadius : node.r;
}

function graphBounds(nodes, centerId) {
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
  const center = centerId && nodes.find(node => node.id === centerId);
  if (center) {
    const dx = Math.max(center.x - minX, maxX - center.x);
    const dy = Math.max(center.y - minY, maxY - center.y);
    return { minX: center.x - dx, maxX: center.x + dx, minY: center.y - dy, maxY: center.y + dy };
  }
  return { minX, maxX, minY, maxY };
}

function buildVisibleGraph(nodes, links, ownerId) {
  const { connected, isolated } = splitGraphTopology({ nodes, links });
  const positions = connected.nodes.flatMap(({ x, y }) => [x, y]);
  if (isolated.length) {
    const bounds = connected.nodes.length ? graphBounds(connected.nodes) : null;
    const spacing = 28;
    if (bounds && nodes.some(node => node.id === ownerId)) {
      // Fill the same footprint as the connected nodes. Expand only when it is too small to hold the extra points.
      const centerX = (bounds.minX + bounds.maxX) / 2;
      const centerY = (bounds.minY + bounds.maxY) / 2;
      const radiusX = Math.max(spacing, (bounds.maxX - bounds.minX) / 2);
      const radiusY = Math.max(spacing, (bounds.maxY - bounds.minY) / 2);
      const scale = Math.max(1, Math.sqrt(isolated.length * spacing ** 2 / (Math.PI * radiusX * radiusY)));
      const goldenAngle = Math.PI * (3 - Math.sqrt(5));
      isolated.forEach((_, index) => {
        const radius = scale * Math.sqrt((index + 0.5) / isolated.length);
        const angle = index * goldenAngle;
        positions.push(centerX + Math.cos(angle) * radiusX * radius, centerY + Math.sin(angle) * radiusY * radius);
      });
    } else {
      const columns = Math.ceil(Math.sqrt(isolated.length));
      const rows = Math.ceil(isolated.length / columns);
      const centerX = bounds ? (bounds.minX + bounds.maxX) / 2 : 0;
      const top = bounds ? bounds.maxY + spacing : -(rows - 1) * spacing / 2;
      isolated.forEach((_, index) => {
        const row = Math.floor(index / columns);
        const column = index % columns;
        const rowLength = Math.min(columns, isolated.length - row * columns);
        positions.push(centerX + (column - (rowLength - 1) / 2) * spacing, top + row * spacing);
      });
    }
  }
  const visibleNodes = [...connected.nodes, ...isolated.map((node) => ({ ...node, degree: 0 }))];
  const graph = buildGraph({ nodes: visibleNodes, links: connected.links }, positions);
  return { ...withOwnerContacts(graph, ownerId), isolated: [] };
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

function GraphReturnAction({ onExit, href, className }) {
  if (!onExit && !href) return null;
  const label = "Вернуться к контактам";
  const action = onExit
    ? { type: "button", onClick: onExit }
    : { nativeButton: false, role: "link", render: <a href={href} /> };

  return (
    <ControlBar className={className}>
      <Button {...action} variant="outline" size="icon" data-control-icon="" aria-label={label} title={label}>
        <ArrowLeft aria-hidden="true" />
      </Button>
    </ControlBar>
  );
}

export function ContactFbGraphCanvas({ graph, stateRef, headerRef, highlight, focus, onFocus, onSelect, returnAction, moodLevel, label = "Интерактивный граф контактов", renderFocus, paintLabels, linkAction, onLinkDrop }) {
  const canvasRef = useRef(null);
  const wrapRef = useRef(null);
  const dropRef = useRef(onLinkDrop);
  dropRef.current = onLinkDrop;
  const actionsRef = useRef(null);
  const syncTooltip = useRef(null);
  const moodStyle = useProfileTileMood(moodLevel);
  const accent = moodStyle["--list-tile-accent"];
  const saturation = moodStyle["--list-tile-saturation"];
  const focusCardRef = useRef(null);
  const focusDetailsId = useId();
  const paintRef = useRef(null);
  const refreshPaletteRef = useRef(null);
  const settleRef = useRef(null);
  const flightRef = useRef(null);
  const [hoverId, setHoverId] = useState(null);
  const hover = graph.byId.get(hoverId);
  const focusedNode = graph.byId.get(focus?.id);
  const focusedRef = useRef(focusedNode);
  focusedRef.current = focusedNode;
  const focusChangeRef = useRef(onFocus);
  focusChangeRef.current = onFocus;
  const highlightRef = useRef(highlight);
  highlightRef.current = highlight;
  const selectRef = useRef(onSelect);
  selectRef.current = onSelect;
  const resetViewport = () => {
    const state = stateRef.current;
    if (!state.width || !state.height || state.pressed) return;
    settleRef.current?.();
    focusChangeRef.current(null);
    state.autoFit = true;
    fitViewport(state);
    paintRef.current?.();
  };
  const zoom = (factor) => {
    const state = stateRef.current;
    if (!state.width || !state.height || state.pressed) return;
    flightRef.current?.(null);
    if (!zoomViewport(state, factor)) return;
    paintRef.current?.();
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    const controls = actionsRef.current;
    if (!canvas || !wrap || !controls) return undefined;
    const context = canvas.getContext("2d");
    let frame = 0;
    let disposed = false;
    const motionPreference = window.matchMedia("(prefers-reduced-motion: reduce)");
    let gesture = null;
    let movingGraph = null;
    let stationaryGraph = graph;
    let lastFrame = 0;
    let flight = null;
    let focusPulse = null;
    let paintedFocus = { source: null, background: 1, light: 0 };
    let neighborhood = null;
    stateRef.current.bounds = graphBounds(graph.nodes, graph.centerId);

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
    let palette;
    const readPalette = () => ({
      background: cssVar("--background"),
      caption: `${cssVar("--text-caption")} ${getComputedStyle(canvas).fontFamily}`,
      edge: cssVar("--fb-graph-edge-color"),
      node: cssVar("--foreground"),
      focus: cssVar("--fb-graph-focus-color"),
      edgeEnd: cssVar("--fb-graph-focus-edge-end"),
      glow: cssVar("--fb-graph-focus-glow"),
      pulse: cssVar("--fb-graph-focus-pulse"),
    });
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
    const thumbnails = graph.loadThumbnails ? new Map() : null;
    const photos = graphPhotoLoader(() => {
      layerStale = true;
      scheduleDraw();
    });

    const paintGraph = (ctx, { nodes, links }, pixel, grabbed, currentHighlight = highlightRef.current, focusedPhoto) => {
      for (const link of links) {
        const a = graph.byId.get(link.source);
        const b = graph.byId.get(link.target);
        const active = grabbed && (a === grabbed || b === grabbed);
        const dimmed = currentHighlight && (currentHighlight.source != null
          ? a.id !== currentHighlight.source && b.id !== currentHighlight.source
          : !currentHighlight.nodes.has(a.id) && !currentHighlight.nodes.has(b.id));
        const personal = graph.personalLinks && link.kind === "manual";
        ctx.strokeStyle = personal && link.relation === "conflicts" ? "oklch(62% 0.22 25)" : active || personal ? palette.focus : palette.edge;
        ctx.lineWidth = (personal ? 2 : active ? 1.5 : 1) * pixel;
        ctx.globalAlpha = active ? 0.68 : dimmed ? 0.035 : personal ? 0.85 : edgeOpacity;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
      }
      ctx.fillStyle = palette.node;
      for (const node of nodes) {
        const dimmed = currentHighlight && !currentHighlight.nodes.has(node.id);
        const showFocusedPhoto = node === focusedPhoto;
        const radius = nodeRadius(node, showFocusedPhoto);
        const saved = node.photoUrl && !thumbnails ? photos.get(node.photoUrl) : null;
        const fallback = showFocusedPhoto && (!saved || (saved.complete && !saved.naturalWidth))
          ? focusAvatarPath(node)
          : null;
        const candidate = fallback ? photos.get(fallback) : saved;
        const image = thumbnails ? thumbnails.get(node.id) : candidate?.complete && candidate.naturalWidth > 0 && candidate;
        if (Number.isFinite(node.progress)) {
          ctx.save();
          ctx.lineWidth = 2 * pixel;
          ctx.strokeStyle = palette.focus;
          const start = -Math.PI / 2;
          for (const [fraction,alpha] of [[1,0.2],[node.progress/100,1]]) {
            ctx.globalAlpha = dimmed ? alpha*0.15 : alpha;
            ctx.beginPath();
            ctx.arc(node.x,node.y,radius+5*pixel,start,start+fraction*Math.PI*2);
            ctx.stroke();
          }
          ctx.restore();
        }
        if (node.entityColor) {
          ctx.globalAlpha = dimmed ? 0.18 : 1;
          ctx.fillStyle = node.entityColor;
          ctx.beginPath();
          ctx.arc(node.x, node.y, radius + 2 * pixel, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = palette.node;
          if (!image) continue;
        }
        if (image) {
          ctx.save();
          ctx.globalAlpha = dimmed ? 0.3 : 1;
          ctx.beginPath();
          ctx.arc(node.x, node.y, radius, 0, Math.PI * 2);
          ctx.clip();
          const width = image.naturalWidth || image.width;
          const height = image.naturalHeight || image.height;
          const side = Math.min(width, height);
          ctx.drawImage(
            image,
            (width - side) / 2,
            (height - side) / 2,
            side,
            side,
            node.x - radius,
            node.y - radius,
            radius * 2,
            radius * 2,
          );
          ctx.restore();
          continue;
        }
        ctx.globalAlpha = dimmed ? 0.18 : dotOpacity;
        ctx.beginPath();
        ctx.arc(node.x, node.y, radius, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    };

    const paintFocus = (source, scale, light, pulseProgress) => {
      const routeScale = flight?.toScale ?? scale;
      if (neighborhood?.source !== source || Math.abs(neighborhood.routeScale - routeScale) > 0.1) {
        const neighbors = [...new Set(graph.adjacency.get(source.id))]
          .filter(id => id !== source.id)
          .map(id => graph.byId.get(id));
        neighborhood = {
          source,
          routeScale,
          nodes: [...neighbors, source],
          routes: focusEdgeRoutes(source, neighbors, 1 / routeScale),
        };
      }

      const pixel = 1 / scale;
      const { x, y } = source;
      const showFocusedPhoto = source === focusedRef.current;
      const ring = Math.max(nodeRadius(source, showFocusedPhoto) + 2 * pixel, 5 * pixel);
      const radius = ring + 16 * pixel;
      const glow = context.createRadialGradient(x, y, ring * 0.65, x, y, radius);
      glow.addColorStop(0, palette.glow);
      glow.addColorStop(1, "transparent");
      context.fillStyle = glow;
      context.globalAlpha = light;
      context.fillRect(x - radius, y - radius, radius * 2, radius * 2);

      context.save();
      if (graph.contactOnlyIds?.size) {
        context.lineWidth = 0.8 * pixel;
        const density = source.id === graph.ownerId ? Math.min(1, 24 / Math.sqrt(graph.contactOnlyIds.size)) : 1;
        context.globalAlpha = 0.27 * light * density;
        context.strokeStyle = palette.focus;
        context.beginPath();
        for (const id of contactOnlyNeighbors(graph, source.id)) {
          const target = graph.byId.get(id);
          context.moveTo(x, y);
          context.lineTo(target.x, target.y);
        }
        context.stroke();
      }
      context.lineCap = "round";
      context.lineWidth = 1.05 * pixel;
      context.globalAlpha = 0.88 * light;
      for (const route of neighborhood.routes) {
        const gradient = context.createLinearGradient(x, y, route.neighbor.x, route.neighbor.y);
        gradient.addColorStop(0.2, palette.focus);
        gradient.addColorStop(1, palette.edgeEnd);
        context.strokeStyle = gradient;
        context.beginPath();
        traceFocusEdge(context, source, route);
        context.stroke();
      }
      context.restore();

      if (pulseProgress > 0 && pulseProgress < 1) {
        context.save();
        context.beginPath();
        for (const route of neighborhood.routes) {
          const { distance, neighbor } = route;
          const length = distance - ring - nodeRadius(neighbor);
          if (length <= 0) continue;
          const head = ring + length * pulseProgress;
          const tail = Math.max(ring, head - (8 * pixel + length * 0.18));
          traceFocusEdge(context, source, route, tail / distance, head / distance);
        }
        context.lineCap = "round";
        context.globalAlpha = Math.sin(Math.PI * pulseProgress) ** 0.7;
        context.strokeStyle = palette.glow;
        context.lineWidth = 4.5 * pixel;
        context.stroke();
        context.strokeStyle = palette.pulse;
        context.lineWidth = 1.8 * pixel;
        context.stroke();
        context.restore();
      }

      paintGraph(context, { nodes: neighborhood.nodes, links: [] }, pixel, null, null,
        showFocusedPhoto ? source : null);

      context.strokeStyle = palette.focus;
      context.lineWidth = 1.6 * pixel;
      context.globalAlpha = 0.4 + 0.6 * light;
      context.beginPath();
      context.arc(x, y, ring, 0, Math.PI * 2);
      context.stroke();
      context.globalAlpha = 1;
    };

    const renderLayer = () => {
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
      palette = readPalette();
      layerCtx.setTransform(layerScale, 0, 0, layerScale, 0, 0);
      layerCtx.translate(-layerOriginX, -layerOriginY);
      paintGraph(layerCtx, stationaryGraph, 1 / layerScale);
      layerStale = false;
      paintedHighlight = highlightRef.current;
    };

    const endMotion = (cancelled = false) => {
      if (!gesture) return;
      gesture.finish(cancelled);
      neighborhood = null;
      gesture = null;
      stationaryGraph = graph;
      movingGraph = null;
      lastFrame = 0;
      stateRef.current.bounds = graphBounds(graph.nodes, graph.centerId);
      layerStale = true;
    };

    const stopFocusMotion = () => {
      flight = null;
      focusPulse = null;
    };
    settleRef.current = () => {
      stopFocusMotion();
      if (gesture?.released) endMotion();
    };
    // Keep the cached bitmap for the rest of the network. Only the moving
    // neighborhood and its incident edges need to be repainted on each frame.
    const startMotion = (node) => {
      endMotion();
      gesture = createGraphDrag(graph, node, stateRef.current.scale, !motionPreference.matches);
      const movingIds = new Set(gesture.movingNodes.map(item => item.id));
      movingGraph = { nodes: gesture.movingNodes, links: [] };
      stationaryGraph = { nodes: graph.nodes.filter(item => !movingIds.has(item.id)), links: [] };
      for (const link of graph.links) {
        const layerGraph = movingIds.has(link.source) || movingIds.has(link.target) ? movingGraph : stationaryGraph;
        layerGraph.links.push(link);
      }
      layerStale = true;
    };

    const advanceFlight = (time) => {
      if (!flight) return;
      const state = stateRef.current;
      const { node, start, fromScale, toScale, fromX, fromY, fromBackground, fromLight, dockHeight } = flight;
      const progress = motionPreference.matches ? 1 : Math.min(1, Math.max(0, (time - start) / focusDuration));
      const ease = 1 - (1 - progress) ** 3;
      const toY = (state.insets.top - state.insets.bottom - dockHeight) / 2;
      state.scale = fromScale * (toScale / fromScale) ** ease;
      state.offset.x = fromX * (1 - ease) - node.x * state.scale;
      state.offset.y = fromY + (toY - fromY) * ease - node.y * state.scale;
      if (progress < 1) scheduleDraw();
      else {
        flight = null;
        if (!motionPreference.matches && graph.adjacency.get(node.id).some(id => id !== node.id)) {
          focusPulse = { source: node, start: time };
        }
      }
      return {
        source: node,
        background: fromBackground + (focusedBackground - fromBackground) * ease,
        light: fromLight + (1 - fromLight) * ease,
      };
    };

    flightRef.current = (node) => {
      stopFocusMotion();
      const state = stateRef.current;
      if (node && state.width && state.height && !state.pressed) {
        if (gesture?.released) endMotion();
        if (node.id === graph.ownerId) {
          state.autoFit = true;
          fitViewport(state);
          scheduleDraw();
          return;
        }
        state.autoFit = false;
        const targetScale = node.photoUrl || focusAvatarPath(node)
          ? focusedAvatarRadius / avatarRadius
          : Math.min(2.15, Math.max(0.9, 16 / nodeRadius(node)));
        flight = {
          node,
          start: performance.now(),
          fromScale: state.scale,
          toScale: Math.max(state.scale, targetScale),
          fromX: node.x * state.scale + state.offset.x,
          fromY: node.y * state.scale + state.offset.y,
          fromBackground: paintedFocus.background,
          fromLight: paintedFocus.source === node ? paintedFocus.light : 0.28,
          dockHeight: (focusCardRef.current?.offsetHeight ?? 0) + 8,
        };
        if (motionPreference.matches) advanceFlight(performance.now());
      }
      scheduleDraw();
    };

    const draw = (time) => {
      frame = 0;
      if (disposed) return;
      const width = canvas.clientWidth;
      const height = canvas.clientHeight;
      const state = stateRef.current;
      if (!width || !height) return;
      const currentHighlight = highlightRef.current;
      if (currentHighlight?.source != null) stopFocusMotion();
      const flightLight = advanceFlight(time);
      if (gesture) {
        const moving = gesture.step(lastFrame ? time - lastFrame : 1000 / 60);
        lastFrame = time;
        if (moving) scheduleDraw();
        else if (gesture.released) endMotion();
      }
      // Keep the background bitmap through the flight while participant photos decode.
      if (!palette || paintedHighlight !== highlightRef.current
        || (!flight && (layerStale || state.scale > layerDetail * 1.6))) renderLayer();

      const { offset, scale, hover: hoverNode } = state;
      syncTooltip.current?.();
      const focusSource = !gesture && (currentHighlight?.source != null
        ? graph.byId.get(currentHighlight.source)
        : focusedRef.current ?? (!currentHighlight ? hoverNode : null));
      const isLocked = focusedRef.current || currentHighlight?.source != null;
      paintedFocus = flightLight && flightLight.source === focusSource ? flightLight : {
        source: focusSource,
        background: focusSource ? (isLocked && focusSource.id !== graph.ownerId ? focusedBackground : hoveredBackground) : 1,
        light: focusSource && isLocked ? 1 : hoverLight,
      };
      let pulseProgress = 0;
      if (focusPulse) {
        const elapsed = (time - focusPulse.start) / focusPulseDuration;
        if (focusPulse.source === focusSource && elapsed < 1) {
          pulseProgress = elapsed;
          scheduleDraw();
        } else focusPulse = null;
      }
      wrap.style.backgroundPosition = `${offset.x % gridSize}px ${offset.y % gridSize}px`;
      context.clearRect(0, 0, width, height);
      context.save();
      context.translate(width / 2 + offset.x, height / 2 + offset.y);
      context.scale(scale, scale);
      context.globalAlpha = paintedFocus.background;
      context.drawImage(
        layer,
        layerOriginX,
        layerOriginY,
        layer.width / layerScale,
        layer.height / layerScale,
      );
      context.globalAlpha = 1;
      if (focusSource) paintFocus(focusSource, scale, paintedFocus.light, pulseProgress);
      const grabbed = gesture && !gesture.released ? gesture.node : null;
      if (movingGraph) paintGraph(context, movingGraph, 1 / scale, grabbed);
      const ring = grabbed || (!focusSource && hoverNode);
      if (ring) {
        const radius = nodeRadius(ring) + 2 / scale;
        context.lineWidth = 2 / scale;
        context.strokeStyle = grabbed ? palette.focus : palette.node;
        context.beginPath();
        context.arc(ring.x, ring.y, grabbed ? Math.max(radius, 5 / scale) : radius, 0, Math.PI * 2);
        context.stroke();
      }
      const drag = state.pressed;
      if (drag?.linkPoint) {
        const end = drag.linkTarget || drag.linkPoint;
        context.strokeStyle = palette.focus;
        context.lineWidth = 2 / scale;
        context.beginPath();
        context.moveTo(drag.node.x,drag.node.y);
        context.lineTo(end.x,end.y);
        context.stroke();
        context.beginPath();
        context.arc(end.x,end.y,(drag.linkTarget ? nodeRadius(end) : 0) + 6/scale,0,Math.PI*2);
        context.stroke();
      }
      context.restore();
      paintLabels?.(context, graph, state, palette, focusSource);
    };
    const scheduleDraw = () => {
      if (!disposed && !frame) frame = requestAnimationFrame(draw);
    };
    paintRef.current = scheduleDraw;
    const observer = new ResizeObserver(resize);
    observer.observe(wrap);
    observer.observe(controls);
    if (headerRef.current) observer.observe(headerRef.current);
    const refreshPalette = () => {
      palette = null;
      scheduleDraw();
    };
    refreshPaletteRef.current = refreshPalette;
    const themeObserver = new MutationObserver(refreshPalette);
    themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    const stopThumbnails = graph.loadThumbnails?.(graph.nodes, (id, tile) => {
      thumbnails.set(id, tile);
      layerStale = true;
      scheduleDraw();
    });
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
      const slop = 9 / stateRef.current.scale;
      let bestScore = 2;
      for (const node of graph.nodes) {
        const radius = nodeRadius(node, node === focusedRef.current);
        const dist = Math.hypot(node.x - pos.x, node.y - pos.y);
        const score = dist <= radius ? dist / radius : 1 + (dist - radius) / slop;
        if (score < bestScore) {
          best = node;
          bestScore = score;
        }
      }
      return best;
    };

    const panViewport = (dx, dy) => {
      const state = stateRef.current;
      if (!dx && !dy) return;
      stopFocusMotion();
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
    const clearPress = () => {
      const state = stateRef.current;
      const pointerId = state.pressed?.pointerId;
      state.pressed = null;
      state.pan = null;
      return pointerId;
    };
    const cancelPress = () => {
      const pointerId = clearPress();
      if (pointerId != null && gesture && !gesture.released) endMotion(true);
      scheduleDraw();
      return pointerId;
    };
    const releaseCapture = (pointerId) => {
      if (pointerId != null && canvas.hasPointerCapture(pointerId)) canvas.releasePointerCapture(pointerId);
    };
    const cancelPointers = () => {
      stopFocusMotion();
      const pointerId = cancelPress();
      if (gesture?.released) endMotion();
      const touchIds = [...touches.keys()];
      touches.clear();
      pinch = null;
      releaseCapture(pointerId);
      touchIds.forEach(releaseCapture);
      clearHover();
    };
    const onMotionPreference = () => {
      if (!motionPreference.matches) return;
      gesture?.reduceMotion();
      advanceFlight(performance.now());
      stopFocusMotion();
      scheduleDraw();
    };
    const onPointerDown = (event) => {
      const state = stateRef.current;
      if (event.pointerType === "touch") {
        if (touches.size === 2 || (state.pressed && !touches.has(state.pressed.pointerId))) return;
        touches.set(event.pointerId, { x: event.clientX, y: event.clientY });
        canvas.setPointerCapture(event.pointerId);
        if (touches.size === 2) {
          cancelPress();
          pinch = touchGeometry();
          clearHover();
          return;
        }
      }
      if (!event.isPrimary || event.button !== 0 || state.pressed) return;
      const hit = event.shiftKey ? null : nodeAt(event);
      const linking = Boolean(dropRef.current && hit?.entity);
      const node = hit && (linking || (!dropRef.current && hit.id !== graph.centerId)) ? hit : null;
      const anchor = !dropRef.current && graph.personalLinks && hit?.id === graph.centerId ? hit : null;
      if (flight || focusPulse) {
        stopFocusMotion();
        scheduleDraw();
      }
      const pos = toGraph(event);
      state.pressed = {
        x: event.clientX, y: event.clientY, pointerId: event.pointerId, node, linking, anchor,
        dx: node ? node.x - pos.x : 0, dy: node ? node.y - pos.y : 0,
      };
      if (!node) state.pan = { x: event.clientX, y: event.clientY };
      canvas.setPointerCapture(event.pointerId);
    };
    const pastThreshold = (event, pressed) => (
      Math.hypot(event.clientX - pressed.x, event.clientY - pressed.y) >= dragThreshold
    );
    const dropTarget = (event, pressed) => {
      if (document.elementFromPoint(event.clientX,event.clientY) !== canvas) return null;
      const target = nodeAt(event);
      return target?.entity && target.entity !== pressed.node.entity ? target : null;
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
      const { pressed } = state;
      if (pressed && pressed.pointerId !== event.pointerId) return;
      if (pressed?.linking) {
        if (!pressed.linkPoint && !pastThreshold(event,pressed)) return;
        clearHover();
        pressed.linkPoint = toGraph(event);
        pressed.linkTarget = dropTarget(event,pressed);
        scheduleDraw();
      } else if (pressed?.node) {
        if (!gesture || gesture.released) {
          if (!pastThreshold(event, pressed)) return;
          startMotion(pressed.node);
          clearHover();
        }
        const pos = toGraph(event);
        gesture.move(pos.x + pressed.dx, pos.y + pressed.dy, event.timeStamp);
        scheduleDraw();
      } else if (state.pan) {
        panViewport(event.clientX - state.pan.x, event.clientY - state.pan.y);
        state.pan.x = event.clientX;
        state.pan.y = event.clientY;
      } else {
        const node = nodeAt(event);
        if (node !== state.hover) {
          state.hover = node;
          setHoverId(node?.id ?? null);
          scheduleDraw();
        }
      }
    };
    const finishPointer = (event, cancelled = false) => {
      if (touches.delete(event.pointerId) && pinch) {
        if (!touches.size) pinch = null;
        releaseCapture(event.pointerId);
        return;
      }
      const { pressed } = stateRef.current;
      if (pressed?.pointerId !== event.pointerId) return;
      clearPress();
      if (pressed.linking && pressed.linkPoint) {
        const target = !cancelled && dropTarget(event,pressed);
        if (target) dropRef.current?.(pressed.node.entity,target.entity);
        scheduleDraw();
      } else if (gesture && !gesture.released) {
        if (cancelled) endMotion(true);
        else {
          const pos = toGraph(event);
          gesture.move(pos.x + pressed.dx, pos.y + pressed.dy, event.timeStamp);
          stateRef.current.autoFit = false;
          gesture.release(event.timeStamp);
        }
        scheduleDraw();
      } else if (!cancelled && !event.shiftKey && !pastThreshold(event, pressed)) {
        const selected = pressed.node || (pressed.anchor?.entity ? pressed.anchor : null);
        if (selected && selected.id === focusedRef.current?.id) selectRef.current(selected, canvas);
        else focusChangeRef.current(selected);
      }
      releaseCapture(event.pointerId);
    };
    const onPointerUp = (event) => finishPointer(event);
    const onPointerCancel = (event) => finishPointer(event, true);
    const clearHover = () => {
      stateRef.current.hover = null;
      setHoverId(null);
      scheduleDraw();
    };
    const onWheel = (event) => {
      const state = stateRef.current;
      if (state.pressed) return;
      if (flight || focusPulse) {
        stopFocusMotion();
        scheduleDraw();
      }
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
    const cancelOnEscape = (event) => {
      if (event.key !== "Escape") return;
      if (stateRef.current.pressed) cancelPointers();
      else if (focusedRef.current && highlightRef.current?.source == null) resetViewport();
      else return;
      event.preventDefault();
      event.stopPropagation();
    };
    const cancelWhenHidden = () => {
      if (document.hidden) cancelPointers();
    };
    window.addEventListener("keydown", cancelOnEscape, true);
    window.addEventListener("blur", cancelPointers);
    document.addEventListener("visibilitychange", cancelWhenHidden);
    motionPreference.addEventListener("change", onMotionPreference);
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
      photos.dispose();
      stopThumbnails?.();
      cancelAnimationFrame(frame);
      paintRef.current = null;
      refreshPaletteRef.current = null;
      settleRef.current = null;
      flightRef.current = null;
      observer.disconnect();
      themeObserver.disconnect();
      window.removeEventListener("keydown", cancelOnEscape, true);
      window.removeEventListener("blur", cancelPointers);
      document.removeEventListener("visibilitychange", cancelWhenHidden);
      motionPreference.removeEventListener("change", onMotionPreference);
      canvas.removeEventListener("wheel", onWheel);
      canvas.removeEventListener("keydown", onKeyDown);
      canvas.removeEventListener("pointerdown", onPointerDown);
      canvas.removeEventListener("pointermove", onPointerMove);
      canvas.removeEventListener("pointerup", onPointerUp);
      canvas.removeEventListener("pointercancel", onPointerCancel);
      canvas.removeEventListener("pointerleave", clearHover);
      canvas.removeEventListener("lostpointercapture", onPointerCancel);
      cancelPress();
      if (gesture?.released) endMotion();
      stateRef.current.hover = null;
    };
  }, [graph, headerRef, stateRef, paintLabels]);

  useEffect(() => {
    refreshPaletteRef.current?.();
  }, [accent, saturation]);

  useEffect(() => {
    paintRef.current?.();
  }, [highlight]);

  useEffect(() => {
    if (stateRef.current.focusRequest === focus) return;
    stateRef.current.focusRequest = focus;
    flightRef.current?.(focusedRef.current);
  }, [focus, stateRef]);

  return (
    <div ref={wrapRef} className="fb-graph__canvas-wrap" style={moodStyle}>
      <canvas
        ref={canvasRef}
        className="fb-graph__canvas"
        tabIndex={0}
        aria-label={label}
        aria-description="Перемещайте граф перетаскиванием, прокруткой или стрелками. Щипок и Ctrl с прокруткой меняют масштаб. Нажатие на узел приближает его, повторное открывает карточку."
      />
      {hover && hover !== focusedNode && highlight?.source == null && (
        <ContactGraphTooltip node={hover} radius={nodeRadius(hover)} camera={stateRef.current} syncRef={syncTooltip}
          name={hover.name} count={hover.id === graph.ownerId ? graph.nodes.length - 1 : hover.degree ?? 0}
          words={hover.id === graph.ownerId ? contactWords : graph.ownerId != null ? friendWords : linkWords} />
      )}
      <div ref={actionsRef} className="fb-graph__actions">
        {focusedNode && (
          <div
            ref={focusCardRef}
            className="fb-graph__focus-card"
            data-fb-focus-card=""
            hidden={highlight?.source != null}
          >
            {renderFocus ? renderFocus(focusedNode) : <Button
              type="button"
              variant="outline"
              className="h-auto w-full justify-start gap-3 rounded-xl bg-card px-3 py-2 text-left dark:bg-card"
              data-content-control=""
              aria-label={`Открыть карточку «${focusedNode.name}»`}
              aria-describedby={focusDetailsId}
              onClick={(event) => onSelect(focusedNode, event.currentTarget)}
            >
              <FriendGraphAvatar key={focusedNode.id} participant={focusedNode} size="lg" allowLookup />
              <span className="fb-graph__focus-caption min-w-0 flex-1" role="status">
                <span className="truncate text-rollapp-body font-medium" title={focusedNode.name}>{focusedNode.name}</span>
                <span id={focusDetailsId} className="flex flex-wrap items-center gap-1">
                  <span className="text-caption text-muted-foreground">{focusedNode.id === graph.ownerId
                    ? countLabel(graph.nodes.length - 1, contactWords)
                    : countLabel(focusedNode.degree ?? 0, graph.ownerId != null ? friendWords : linkWords)}</span>
                  <ContactMarkingBadge marking={focusedNode.marking} />
                </span>
              </span>
            </Button>}
          </div>
        )}
        {returnAction}
        {linkAction}
        <ControlBar aria-label="Масштаб графа" className="fb-graph__zoom">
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

function ParticipantsWithoutLinks({ id, participants, onSelect }) {
  const headingId = `${id}-heading`;
  return (
    <ScrollArea id={id} className="fb-graph__isolated-list" role="region" aria-labelledby={headingId}>
      <div className="fb-graph__isolated-content">
        <h2 id={headingId} className="font-heading text-xl font-semibold">Участники без связей</h2>
        {participants.length ? (
          <ul role="list" className="fb-graph__isolated-rows">
            {participants.map((participant) => (
              <li key={participant.id}>
                <Button
                  type="button"
                  variant="ghost"
                  size="lg"
                  className="h-auto min-h-12 w-full justify-between gap-2 px-3 py-2 text-left whitespace-normal"
                  data-content-control=""
                  onClick={(event) => onSelect(participant, event.currentTarget)}
                >
                  <span className="flex min-w-0 items-center gap-3">
                    <FriendGraphAvatar participant={participant} />
                    <span className="min-w-0 wrap-anywhere text-rollapp-body font-normal">{participant.name}</span>
                  </span>
                  <ChevronRight aria-hidden="true" className="text-muted-foreground" />
                </Button>
              </li>
            ))}
          </ul>
        ) : (
          <Empty role="status">
            <EmptyHeader><EmptyTitle>Ничего не найдено</EmptyTitle></EmptyHeader>
          </Empty>
        )}
      </div>
    </ScrollArea>
  );
}

function RemoveGraphParticipant({ participant, onRemove }) {
  const [open, setOpen] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [error, setError] = useState("");
  const remove = async () => {
    if (removing) return;
    setRemoving(true);
    setError("");
    try {
      await onRemove(participant);
      setOpen(false);
    } catch (failure) {
      setError(failure.message || "Не удалось удалить участника из графа.");
    } finally {
      setRemoving(false);
    }
  };
  return (
    <AlertDialog open={open} onOpenChange={(next) => {
      if (removing) return;
      setError("");
      setOpen(next);
    }}>
      <AlertDialogTrigger render={<Button type="button" variant="destructive" size="icon" data-control-icon="" />}
        aria-label="Удалить из графа" title="Удалить из графа">
        <Trash2 aria-hidden="true" />
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle className="wrap-anywhere">Удалить «{participant.name}» из графа?</AlertDialogTitle>
          <AlertDialogDescription>Участник и его связи исчезнут из сети друзей.</AlertDialogDescription>
        </AlertDialogHeader>
        {error && <p role="alert" className="text-destructive">{error}</p>}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={removing}>Отмена</AlertDialogCancel>
          <AlertDialogAction type="button" variant="destructive" disabled={removing} aria-busy={removing || undefined} onClick={remove}>
            Удалить из графа
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function AddGraphLink({ participants, source, neighbors, onSave }) {
  const [editing, setEditing] = useState(false);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(null);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [pending, setPending] = useState(false);
  const sending = useRef(false);
  const trigger = useRef(null);
  const input = useRef(null);
  const saveButton = useRef(null);
  const restoreFocus = useRef(false);
  const resultsId = useId();
  useLayoutEffect(() => {
    if (editing && !pending) (selected ? saveButton : input).current?.focus({ preventScroll: true });
    if (!editing && !pending && restoreFocus.current) {
      restoreFocus.current = false;
      trigger.current?.focus({ preventScroll: true });
    }
  }, [editing, pending, selected]);

  const normalized = query.trim().toLocaleLowerCase("ru");
  const results = useMemo(() => {
    if (!normalized) return [];
    const linked = new Set(neighbors);
    return participants.filter(node => node.id !== source.id && !linked.has(node.id) && node.name.toLocaleLowerCase("ru").includes(normalized))
      .sort((a, b) => byName.compare(a.name, b.name));
  }, [participants, source.id, neighbors, normalized]);
  const close = () => {
    restoreFocus.current = true;
    setEditing(false);
    setQuery("");
    setSelected(null);
    setError("");
  };
  const submit = async (event) => {
    event.preventDefault();
    if (!selected || sending.current) return;
    sending.current = true;
    setPending(true);
    setError("");
    try {
      await onSave(source, selected);
      setStatus(`Связь с «${selected.name}» добавлена`);
      close();
    } catch (failure) {
      setError(failure.message || "Не удалось добавить связь");
    } finally {
      sending.current = false;
      setPending(false);
    }
  };

  return <div className="grid min-w-0 gap-2">
    <div className="flex flex-wrap items-center gap-2">
      <PageActionButton ref={trigger} type="button" variant="outline" aria-expanded={editing} disabled={pending}
        onClick={() => { if (editing) close(); else { setStatus(""); setEditing(true); } }}>
        Добавить связь
      </PageActionButton>
      {status && <span className="text-caption text-muted-foreground" role="status">{status}</span>}
    </div>
    {editing && <form className="grid min-w-0 gap-2" onSubmit={submit} aria-label="Новая связь">
      <InputGroup>
        <InputGroupAddon><Search aria-hidden="true" /></InputGroupAddon>
        <InputGroupInput ref={input} type="search" aria-label="Найти участника для связи" placeholder="Имя участника"
          aria-controls={selected ? undefined : resultsId} value={query} disabled={pending}
          onChange={(event) => { setQuery(event.target.value); setSelected(null); setError(""); }} />
      </InputGroup>
      {selected ? (
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <span className="min-w-0 wrap-anywhere">{selected.name}</span>
          <PageActionButton ref={saveButton} type="submit" disabled={pending}>{pending ? "Сохраняем…" : "Сохранить связь"}</PageActionButton>
        </div>
      ) : (
        <div id={resultsId} className="grid gap-2">
          {normalized && !results.length && <p role="status" className="text-caption text-muted-foreground">Нет подходящих участников</p>}
          {results.slice(0, 12).map(node => (
            <Button type="button" key={node.id} variant="secondary" size="lg"
              className="h-auto min-h-12 w-full justify-start gap-3 px-3 py-2 text-left whitespace-normal"
              data-content-control="" onClick={() => setSelected(node)}>
              <FriendGraphAvatar participant={node} />
              <span className="min-w-0 wrap-anywhere">{node.name}</span>
              {node.contactFilters?.company && <span className="min-w-0 wrap-anywhere text-caption text-muted-foreground">{node.contactFilters.company}</span>}
            </Button>
          ))}
          {results.length > 12 && <p className="text-caption text-muted-foreground">Уточните имя, чтобы сузить поиск</p>}
        </div>
      )}
      {error && <p role="alert" className="text-destructive">{error}</p>}
    </form>}
  </div>;
}

function ContactFbGraphDrawer({ entry, friends, ownerSelected, manualNeighbors, participants, neighbors, onAddLink, onSelectFriend, onRemove, onContactUpdated, onBack, open, onOpenChange, onAfterClose, returnFocus, renderContact, panel, setPanel }) {
  const friendsHeadingId = useId();
  const headingRef = useRef(null);
  const friendsRef = useRef(null);
  const moreContactsRef = useRef(null);
  const [contactLimit, setContactLimit] = useState(contactListBatch);
  const canGoBack = Boolean(onBack);
  const showingFriends = !renderContact || panel === "friends";
  const isMobile = useIsMobile();
  const nativePage = Boolean(renderContact) && isMobile;
  const hasMoreContacts = ownerSelected && friends.length > contactLimit;
  useEffect(() => {
    const button = moreContactsRef.current;
    if (!open || !showingFriends || !hasMoreContacts || !button) return undefined;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) {
        observer.disconnect();
        setContactLimit(limit => limit + contactListBatch);
      }
    });
    observer.observe(button);
    return () => observer.disconnect();
  }, [open, showingFriends, hasMoreContacts, contactLimit]);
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
  const linkListLabel = ownerSelected ? "Контакты" : manualNeighbors.size ? "Связи" : "Друзья";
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
    <Button type="button" variant={showingFriends ? "secondary" : "outline"} aria-pressed={showingFriends} onClick={() => setPanel("friends")}>
      {linkListLabel} · {number.format(friends.length)}
    </Button>
  </>;
  return (
    <Drawer mobileDrawer={!renderContact} open={open} onOpenChange={onOpenChange} onAfterClose={() => {
      setContactLimit(contactListBatch);
      onAfterClose();
    }}>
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
          {!participant.contactId && (
            <RemoveGraphParticipant key={participant.id} participant={participant} onRemove={onRemove} />
          )}
          {close}
        </ControlBar>}
        {renderContact && <div className={showingFriends ? "hidden" : "contents"}>
          {renderContact(participant, () => onOpenChange(false), !showingFriends, (contact) => onContactUpdated(participant, contact))}
        </div>}
        {showingFriends && <DrawerBody className={cn("grid gap-4", !participant.url && "fb-graph-drawer__body--without-footer")}>
          {participant.mutual != null && <p className="text-muted-foreground">{countLabel(participant.mutual, mutualWords)}</p>}
          {onAddLink && <AddGraphLink key={participant.id} source={participant} participants={participants} neighbors={neighbors} onSave={onAddLink} />}
          <section ref={friendsRef} className="grid min-w-0 gap-2">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h3 id={friendsHeadingId} className="font-heading text-xl font-semibold">{ownerSelected ? "Мои контакты" : `${linkListLabel} в графе`}</h3>
              <span className="text-caption text-muted-foreground tabular-nums">{countLabel(friends.length, ownerSelected ? contactWords : manualNeighbors.size ? linkWords : friendWords)}</span>
            </div>
            {friends.length ? (
              <ul aria-labelledby={friendsHeadingId} role="list" className="grid min-w-0 gap-2">
                {(ownerSelected ? friends.slice(0, contactLimit) : friends).map((friend) => (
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
                        <span className="grid min-w-0 gap-1">
                          <span className="wrap-anywhere text-rollapp-body font-normal">{friend.name}</span>
                          {manualNeighbors.has(friend.id) && <span className="text-caption text-muted-foreground">Ручная связь</span>}
                        </span>
                      </span>
                      <ChevronRight aria-hidden="true" className="text-muted-foreground" />
                    </Button>
                  </li>
                ))}
              </ul>
            ) : <p className="text-muted-foreground">{ownerSelected ? "Пока нет контактов." : "У этого участника нет друзей в графе."}</p>}
            {hasMoreContacts && <Button ref={moreContactsRef} type="button" variant="outline" onClick={() => setContactLimit(limit => limit + contactListBatch)}>
              Показать ещё контакты
            </Button>}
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

export function ContactFbGraph({ launcher, active = true, onExit, contactsHref, exitFocus, renderContact, canEditLinks = false, contactsRevision = 0, moodLevel }) {
  const isolatedListId = useId();
  const searchRef = useRef(null);
  const drawerOpener = useRef(null);
  const headerRef = useRef(null);
  const cameraRef = useRef({ pan: null, pressed: null, offset: { x: 0, y: 0 }, scale: 1, hover: null, autoFit: true });
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [filters, setFilters] = useState(emptyFilters);
  const { company, category, favoriteOnly } = filters;
  const activeFilterCount = Number(Boolean(company)) + Number(Boolean(category)) + Number(favoriteOnly);
  const [isolatedView, setIsolatedView] = useState(false);
  const [focus, setFocus] = useState(null);
  const selectFocus = (node) => setFocus(node ? { id: node.id } : null);
  const updateSearch = (value) => {
    setSearch(value);
    selectFocus(null);
  };
  const changeFilters = (next) => {
    cameraRef.current.autoFit = true;
    selectFocus(null);
    setIsolatedView(false);
    setFilters(next);
  };
  const clearFilters = () => {
    changeFilters(emptyFilters);
    updateSearch("");
  };
  const [trail, setTrail] = useState([]);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [panel, setPanel] = useState("contact");
  const entry = trail.at(-1);
  const entryRef = useRef(entry);
  entryRef.current = entry;
  const participant = entry?.node;

  useEffect(() => {
    if (!active || data?.revision === contactsRevision || error) return undefined;
    const controller = new AbortController();
    const { signal } = controller;
    let worker;

    api.get("/contacts/fb-graph", { signal })
      .then((payload) => {
        if (signal.aborted) return;
        const { connected, isolated } = splitGraphTopology(payload);
        const storeGraph = positions => setData({
          ...buildGraph(connected, positions), isolated, ownerId: payload.ownerId, revision: contactsRevision,
        });
        if (!connected.nodes.length) {
          storeGraph();
          return;
        }
        worker = new Worker(new URL("./fb-graph-layout-worker.js", import.meta.url), { type: "module" });
        worker.onmessage = ({ data: positions }) => {
          if (!signal.aborted) storeGraph(positions);
        };
        worker.onerror = (event) => {
          event.preventDefault();
          if (!signal.aborted) setError("Не удалось построить граф");
        };
        worker.postMessage({
          nodes: connected.nodes.map(({ id }) => ({ id })),
          links: connected.links,
        });
      })
      .catch((loadError) => {
        if (!signal.aborted) setError(loadError.message || "Не удалось загрузить граф");
      });
    return () => {
      controller.abort();
      worker?.terminate();
    };
  }, [active, contactsRevision, data?.revision, error]);

  const participants = useMemo(() => data ? [...data.nodes, ...data.isolated] : [], [data]);
  const facets = useMemo(() => {
    const companies = new Map();
    const categories = new Map();
    let favoriteTotal = 0;
    for (const { contactFilters } of participants) {
      if (!contactFilters) continue;
      const { company: value, category: direction, favorite } = contactFilters;
      const companyName = value?.trim();
      const categoryName = direction?.trim();
      if (companyName) companies.set(companyName, (companies.get(companyName) || 0) + 1);
      if (categoryName) categories.set(categoryName, (categories.get(categoryName) || 0) + 1);
      if (favorite) favoriteTotal += 1;
    }
    return { companies: filterCounts(companies, "company"), categories: filterCounts(categories, "category"), favoriteTotal };
  }, [participants]);

  const graph = useMemo(() => {
    if (!data) return data;
    if (!activeFilterCount) return data.ownerId == null ? data : buildVisibleGraph(participants, data.links, data.ownerId);
    const nodes = participants.filter(({ contactFilters }) => contactFilters
      && (!company || contactFilters.company?.trim() === company)
      && (!category || contactFilters.category?.trim() === category)
      && (!favoriteOnly || contactFilters.favorite));
    return buildVisibleGraph(nodes.map(filteredPhoto), data.links, data.ownerId);
  }, [data, participants, activeFilterCount, company, category, favoriteOnly]);
  const query = search.trim().toLocaleLowerCase("ru");
  const isolatedCount = graph?.isolated.length ?? 0;
  const hasParticipants = Boolean(graph?.nodes.length || isolatedCount);
  const showingIsolated = isolatedCount > 0 && (isolatedView || !graph.nodes.length);
  const matches = useMemo(() => (
    graph && query ? (showingIsolated ? graph.isolated : [...graph.nodes, ...graph.isolated])
      .filter((node) => node.name.toLocaleLowerCase("ru").includes(query)) : []
  ), [graph, query, showingIsolated]);
  const isolatedList = useMemo(() => (
    showingIsolated ? (query ? matches : graph.isolated).toSorted((a, b) => byName.compare(a.name, b.name)) : []
  ), [graph, matches, query, showingIsolated]);
  const ownerSelected = data?.ownerId != null && data.ownerId === participant?.id;
  const neighbors = data?.adjacency.get(participant?.id);
  const manualNeighbors = useMemo(() => {
    const ids = new Set();
    for (const link of data?.links || []) {
      if (link.kind !== "manual") continue;
      if (link.source === participant?.id) ids.add(link.target);
      if (link.target === participant?.id) ids.add(link.source);
    }
    return ids;
  }, [data, participant?.id]);
  const friends = useMemo(() => {
    if (!data || !participant) return [];
    if (ownerSelected) return participants.filter(node => node.contactId && node.id !== data.ownerId)
      .sort((a, b) => byName.compare(a.name, b.name));
    const ids = new Set(data.adjacency.get(participant.id));
    ids.delete(participant.id);
    return Array.from(ids, (id) => data.byId.get(id)).sort((a, b) => byName.compare(a.name, b.name));
  }, [data, participants, participant, ownerSelected]);
  const selectedId = active && drawerOpen ? participant?.id : null;
  const highlight = useMemo(() => {
    if (selectedId != null) {
      return { source: selectedId, nodes: new Set([
        selectedId, ...friends.map((friend) => friend.id), ...(graph ? contactOnlyNeighbors(graph, selectedId) : []),
      ]) };
    }
    if (!graph || !query) return null;
    const ids = new Set();
    for (const node of matches) {
      if (!graph.byId.has(node.id)) continue;
      ids.add(node.id);
      for (const id of graph.adjacency.get(node.id) || []) ids.add(id);
    }
    return ids.size ? { nodes: ids } : null;
  }, [graph, friends, matches, query, selectedId]);
  const openParticipant = (node, opener) => {
    drawerOpener.current = opener;
    if (node.id === data?.ownerId) selectFocus(node);
    setTrail([{ node }]);
    setPanel("contact");
    setDrawerOpen(true);
  };

  const selectFriend = (node, scrollTop) => {
    if (node.id === data?.ownerId) selectFocus(node);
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

  const removeVisibleParticipant = (id) => {
    if (entryRef.current?.node.id === id) setDrawerOpen(false);
    setFocus((current) => current?.id === id ? null : current);
    if (isolatedCount === 1 && graph.isolated[0]?.id === id) setIsolatedView(false);
    setData((current) => {
      if (!current) return current;
      if (!current.byId.has(id)) return { ...current, isolated: current.isolated.filter((node) => node.id !== id) };
      const neighbors = new Set(current.adjacency.get(id));
      const nodes = current.nodes.filter((node) => node.id !== id).map((node) => neighbors.has(node.id) ? {
        ...node,
        degree: new Set(current.adjacency.get(node.id).filter((neighbor) => neighbor !== id)).size,
      } : node);
      const links = current.links.filter(({ source, target }) => source !== id && target !== id);
      const { connected, isolated } = splitGraphTopology({ nodes, links });
      return {
        ...current,
        ...buildGraph(connected, connected.nodes.flatMap(({ x, y }) => [x, y])),
        isolated: [...current.isolated, ...isolated],
      };
    });
    setTrail((current) => current.filter(({ node }, index) => node.id !== id || index === current.length - 1));
  };

  const removeParticipant = async ({ id, removalKey = id }) => {
    await api.delete(`/contacts/fb-graph/${encodeURIComponent(removalKey)}`);
    removeVisibleParticipant(id);
  };
  const addParticipantLink = async (from, to) => {
    const { link } = await api.post("/contacts/fb-graph/links", { source: from.id, target: to.id });
    setData((current) => {
      if (!current || current.adjacency.get(link.source)?.includes(link.target)) return current;
      const nodes = [...current.nodes, ...current.isolated];
      const ids = new Set(nodes.map(node => node.id));
      if (!ids.has(link.source) || !ids.has(link.target)) return current;
      const positions = current.byId.has(link.source) && current.byId.has(link.target)
        ? current.byId : buildVisibleGraph(nodes, current.links, current.ownerId).byId;
      const changed = nodes.map(node => node.id === link.source || node.id === link.target
        ? { ...node, degree: new Set(current.adjacency.get(node.id)).size + 1 } : node);
      const { connected, isolated } = splitGraphTopology({ nodes: changed, links: [...current.links, link] });
      return {
        ...current,
        ...buildGraph(connected, connected.nodes.flatMap(({ id }) => [positions.get(id).x, positions.get(id).y])),
        isolated,
      };
    });
  };
  const updateParticipantContact = ({ id, contactId }, contact) => {
    if (!contact && contactId) {
      removeVisibleParticipant(id);
      return;
    }
    const company = contact?.company || "";
    const category = contact?.category || "";
    const favorite = contact?.favorite === true;
    setData((current) => {
      if (!current) return current;
      const connected = current.byId.get(id);
      const node = connected || current.isolated.find((item) => item.id === id);
      if (!node) return current;
      const previous = node.contactFilters;
      const name = (node.contactId && contact?.name) || node.name;
      const marking = contact?.marking !== undefined ? contact.marking : node.marking;
      if ((previous?.company || "") === company && (previous?.category || "") === category
        && Boolean(previous?.favorite) === favorite && node.name === name && node.marking === marking) return current;
      const contactFilters = company || category || favorite ? { company, category, favorite } : undefined;
      const next = { ...node, name, contactFilters, marking };
      const replace = (item) => item.id === id ? next : item;
      if (!connected) return { ...current, isolated: current.isolated.map(replace) };
      return { ...current, nodes: current.nodes.map(replace), byId: new Map(current.byId).set(id, next) };
    });
  };

  if (!active) return null;
  const workspace = (
    <section aria-label="Граф контактов" className="fb-graph" data-fb-graph-workspace="" data-isolated-view={showingIsolated || undefined} data-not-typeset="">
      <header ref={headerRef} className="fb-graph__header">
        {(error || !data || !hasParticipants || showingIsolated) && (
          <GraphReturnAction onExit={onExit} href={contactsHref} className="fb-graph__back" />
        )}
        {participants.length > 0 && (
          <div className="fb-graph__search-wrap">
            <InputGroup className="fb-graph__search">
              <InputGroupAddon><Search aria-hidden="true" /></InputGroupAddon>
              <InputGroupInput
                ref={searchRef}
                type="search"
                aria-label={showingIsolated ? "Найти участника без связей" : "Найти друга в графе"}
                placeholder="Поиск по имени"
                value={search}
                onChange={(event) => updateSearch(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.nativeEvent.isComposing && matches.length === 1) openParticipant(matches[0], searchRef.current);
                }}
              />
              {search && <InputGroupAddon align="inline-end">
                {matches.length === 1 && graph.byId.has(matches[0].id) && (
                  <InputGroupButton
                    size="icon-sm"
                    className="rounded-full"
                    aria-label="Приблизить найденного участника"
                    title="Приблизить найденного участника"
                    onClick={() => selectFocus(matches[0])}
                  >
                    <Focus aria-hidden="true" />
                  </InputGroupButton>
                )}
                <InputGroupButton size="icon-sm" className="rounded-full" aria-label="Очистить поиск" onClick={() => { updateSearch(""); searchRef.current?.focus(); }}>
                  <X aria-hidden="true" />
                </InputGroupButton>
              </InputGroupAddon>}
            </InputGroup>
            <ControlBar className="fb-graph__filter-action">
              <Popover>
                <PopoverTrigger render={<Button type="button" variant={activeFilterCount ? "secondary" : "outline"} />}>
                  Фильтры{activeFilterCount ? ` · ${activeFilterCount}` : ""}
                </PopoverTrigger>
                <PopoverContent align="end" sideOffset={8} collisionPadding={12} className="fb-graph__filter-popover">
                  <PopoverTitle className="sr-only">Фильтры контактов</PopoverTitle>
                  <ContactFilters company={company} category={category} favoriteOnly={favoriteOnly}
                    {...facets} hasFilters={Boolean(search || activeFilterCount)}
                    onCompanyChange={(value) => changeFilters({ ...filters, company: value })}
                    onCategoryChange={(value) => changeFilters({ ...filters, category: value })}
                    onFavoriteChange={(value) => changeFilters({ ...filters, favoriteOnly: value })}
                    onReset={clearFilters}
                  />
                </PopoverContent>
              </Popover>
            </ControlBar>
            {isolatedCount > 0 && graph.nodes.length > 0 && (
              <ControlBar className="fb-graph__isolated-action">
                <Button
                  type="button" variant={showingIsolated ? "secondary" : "outline"}
                  aria-expanded={showingIsolated} aria-controls={showingIsolated ? isolatedListId : undefined}
                  onClick={() => { selectFocus(null); setIsolatedView(!showingIsolated); }}
                >
                  {showingIsolated ? "К графу" : `Без связей · ${number.format(isolatedCount)}`}
                </Button>
              </ControlBar>
            )}
            {query && !focus && (!showingIsolated || matches.length > 0) && <p role="status" className="text-caption text-muted-foreground">
              {matches.length ? `Найдено ${number.format(matches.length)}${matches.length === 1 ? " · Enter открывает карточку" : ""}` : "Ничего не найдено"}
            </p>}
          </div>
        )}
        {launcher}
      </header>
      {error ? (
        <Empty className="fb-graph__state">
          <EmptyHeader role="alert">
            <EmptyTitle>Не удалось загрузить граф контактов</EmptyTitle>
            <EmptyDescription>{error}</EmptyDescription>
          </EmptyHeader>
          <PageActionButton type="button" variant="outline" onClick={() => setError("")}>Попробовать снова</PageActionButton>
        </Empty>
      ) : !data ? (
        <Empty className="fb-graph__state" role="status">
          <Spinner aria-hidden="true" />
          <EmptyDescription>Загружаем граф контактов…</EmptyDescription>
        </Empty>
      ) : !hasParticipants ? (
        <Empty className="fb-graph__state">
          <EmptyHeader role="status"><EmptyTitle>{activeFilterCount ? "Участники не найдены" : "Пока нет участников"}</EmptyTitle></EmptyHeader>
        </Empty>
      ) : showingIsolated ? (
        <ParticipantsWithoutLinks id={isolatedListId} participants={isolatedList} onSelect={openParticipant} />
      ) : (
        <ContactFbGraphCanvas graph={graph} stateRef={cameraRef} headerRef={headerRef} highlight={highlight} focus={focus} onFocus={selectFocus} onSelect={openParticipant}
          returnAction={<GraphReturnAction onExit={onExit} href={contactsHref} />} moodLevel={moodLevel} />
      )}
    </section>
  );
  return (
    <>
      {onExit ? (
        <FullscreenDialog forceDark={false} suspended={drawerOpen} onClose={onExit} finalFocus={exitFocus} aria-label="Граф контактов">
          {workspace}
        </FullscreenDialog>
      ) : <div className="fb-graph__standalone">{workspace}</div>}
      <ContactFbGraphDrawer
        entry={entry}
        friends={friends}
        ownerSelected={ownerSelected}
        participants={participants}
        neighbors={neighbors}
        manualNeighbors={manualNeighbors}
        onAddLink={canEditLinks ? addParticipantLink : undefined}
        onSelectFriend={selectFriend}
        onRemove={removeParticipant}
        onContactUpdated={updateParticipantContact}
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
