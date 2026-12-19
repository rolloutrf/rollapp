import { memo, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, Link2, Maximize, Minus, Plus, UserRoundPlus, X } from "lucide-react";
import { ControlBar } from "@/components/control-bar";
import { Button } from "@/components/ui/button";
import { PhotoImage } from "@/components/photo-image";
import { useProfileTileMood } from "../profile/profile-tile-mood.js";
import { ContactGraphTooltip } from "./contact-fb-graph.jsx";
import { avatarRadius, dotOpacity, edgeOpacity, graphDotRadius, hoveredBackground, hoverLight, maxScale } from "./contact-graph-style.js";

const touchHoldMs = 500;
const origin = { x: 0, y: 0, zoom: 1 };
const clamp = value => Math.min(maxScale, Math.max(0.1, value));
const coord = value => Math.max(-100000, Math.min(100000, Math.round(value)));
const offset = (camera, x, y) => ({ x: coord((x - camera.x) / camera.zoom), y: coord((y - camera.y) / camera.zoom) });

function fit(nodes, box) {
  if (!nodes.length) return origin;
  const xs = nodes.map(n => n.x), ys = nodes.map(n => n.y);
  const left = Math.min(...xs), top = Math.min(...ys);
  const width = Math.max(...xs) - left, height = Math.max(...ys) - top;
  const zoom = clamp(Math.min(1, (box.width - 32) / (width + 144), (box.height - 144) / (height + 120)));
  return { zoom, x: -(left + width / 2) * zoom, y: -(top + height / 2) * zoom };
}

// Moving the camera only changes the parent transform. Keep avatar and edge
// rendering independent of pointer and wheel events outside a node drag.
const BoardItems = memo(function BoardItems({ nodes, links, people, neighbors, preview, active, target, touchSource, onHover, busy, connecting, onRemoveLink, onSelect, onMove }) {
  const gradientPrefix = useId();
  const positions = new Map(nodes.map(node => [node.id, node]));
  if (preview) positions.set(preview.id, preview);
  const adjacent = neighbors.get(active);
  const light = connecting || preview || target ? 1 : hoverLight;
  const edges = links.map((link, index) => {
    // Draw outward from the highlighted person regardless of the stored order.
    const reversed = link.to === active;
    const a = positions.get(reversed ? link.to : link.from);
    const b = positions.get(reversed ? link.from : link.to);
    const highlighted = a.id === active;
    const gradient = `${gradientPrefix}-edge-${index}`;
    const line = { x1: a.x, y1: a.y, x2: b.x, y2: b.y };
    return <g key={JSON.stringify([link.from, link.to])} data-board-edge="" className="cursor-pointer"
      onClick={() => { if (!busy && !connecting) onRemoveLink(link); }}>
      {highlighted && <linearGradient id={gradient} gradientUnits="userSpaceOnUse" {...line}>
        <stop offset="20%" stopColor="var(--fb-graph-focus-color)" />
        <stop offset="100%" stopColor="var(--fb-graph-focus-edge-end)" />
      </linearGradient>}
      <line {...line} stroke={highlighted ? `url(#${gradient})` : "var(--fb-graph-edge-color)"}
        strokeOpacity={highlighted ? 0.88 * light : edgeOpacity * (active ? hoveredBackground : 1)}
        strokeWidth={highlighted ? "calc(1.05 * var(--contact-pixel))" : "var(--contact-pixel)"} />
      <line {...line} stroke="transparent" strokeWidth="calc(20 * var(--contact-pixel))" />
    </g>;
  });
  return <>
    <svg width="1" height="1" overflow="visible" className="absolute overflow-visible" aria-hidden="true">
      {edges}
    </svg>
    {[...positions.values()].map(node => {
      const person = people.get(node.id);
      const radius = person.avatarUrl ? avatarRadius : graphDotRadius(neighbors.get(node.id).size);
      const dimmed = active && active !== node.id && target !== node.id && !adjacent?.has(node.id);
      return <Button key={node.id} variant="ghost" size="icon" className="contact-point bg-transparent! transition-none"
        data-content-control="" data-point={node.id} data-touch-source={touchSource === node.id || undefined}
        data-highlighted={node.id === active || node.id === target || undefined} onDragStart={e => e.preventDefault()}
        style={{ "--point-x": `${node.x}px`, "--point-y": `${node.y}px`, "--dot-radius": `${radius}px`, "--dot-opacity": dotOpacity,
          "--dot-light": light }}
        aria-label={person.name} disabled={busy} aria-pressed={connecting === node.id}
        onPointerEnter={e => { if (e.pointerType !== "touch") onHover(node.id); }}
        onPointerLeave={() => onHover(null)}
        onFocus={e => { if (e.currentTarget.matches(":focus-visible")) onHover(node.id); }}
        onBlur={() => onHover(null)}
        onClick={e => { if (!e.detail) onSelect(node.id); }}
        onKeyDown={e => {
          const delta = { ArrowLeft: [-1,0], ArrowRight: [1,0], ArrowUp: [0,-1], ArrowDown: [0,1] }[e.key];
          if (!delta) return;
          e.preventDefault();
          onMove({ ...node, x: coord(node.x + delta[0]*20), y: coord(node.y + delta[1]*20) });
        }}>
        <span className="contact-dot" aria-hidden="true" style={{ opacity: dimmed ? hoveredBackground : 1 }}>
          {person.avatarUrl && <PhotoImage src={person.avatarUrl} className="size-full rounded-full object-cover" />}
        </span>
        {connecting && node.id !== connecting && <span className="contact-target-name text-caption">{person.name}</span>}
      </Button>;
    })}
  </>;
});

export function ContactBoard({ document: { nodes, links }, people, busy, connecting, onCancel, onAdd, onSelect, onConnect, onRemoveLink, onMove, onExit, tools }) {
  const moodStyle = useProfileTileMood();
  const [hover, setHover] = useState(null);
  const neighbors = useMemo(() => {
    const map = new Map(nodes.map(node => [node.id, new Set()]));
    for (const { from, to } of links) {
      map.get(from).add(to);
      map.get(to).add(from);
    }
    return map;
  }, [nodes, links]);
  const surface = useRef(null);
  const gesture = useRef(null);
  const touches = useRef(new Map());
  const [camera, setCamera] = useState(origin);
  const [preview, setPreview] = useState(null);
  const [drag, setDrag] = useState(null);
  const initialNodes = useRef(nodes);
  useLayoutEffect(() => {
    setCamera(fit(initialNodes.current, surface.current.getBoundingClientRect()));
  }, []);

  function cancel() {
    clearTimeout(gesture.current?.timer);
    gesture.current = null;
    touches.current.clear();
    setDrag(null);
    setPreview(null);
  }
  useLayoutEffect(() => {
    const g = gesture.current;
    if (g && !g.pinch && (busy || g.nodes !== nodes || g.links !== links)) cancel();
  }, [busy, nodes, links]);
  useEffect(() => {
    const escape = event => {
      if (gesture.current && event.key === "Escape") {
        event.stopPropagation();
        cancel();
      }
    };
    const hide = () => { if (document.hidden) cancel(); };
    document.addEventListener("visibilitychange", hide);
    window.addEventListener("blur", cancel);
    window.addEventListener("keydown", escape, true);
    return () => {
      clearTimeout(gesture.current?.timer);
      document.removeEventListener("visibilitychange", hide);
      window.removeEventListener("blur", cancel);
      window.removeEventListener("keydown", escape, true);
    };
  }, []);
  function local(event) {
    const box = surface.current.getBoundingClientRect();
    return { x: event.clientX - box.left - box.width/2, y: event.clientY - box.top - box.height/2 };
  }
  function pinch() {
    const [a,b] = touches.current.values();
    return { x: (a.x+b.x)/2, y: (a.y+b.y)/2, distance: Math.max(1, Math.hypot(a.x-b.x, a.y-b.y)) };
  }
  function down(e) {
    if (busy || e.button !== 0 || (!gesture.current && e.target.closest("[data-board-edge]"))) return;
    const start = local(e);
    const id = e.target.closest("[data-point]")?.dataset.point;
    e.currentTarget.setPointerCapture(e.pointerId);
    touches.current.set(e.pointerId, start);
    if (touches.current.size > 1) {
      clearTimeout(gesture.current?.timer);
      setDrag(null);
      setPreview(null);
      gesture.current = { camera, pinch: pinch() };
    } else {
      // Latch the mode at pointer-down so changing Shift mid-drag cannot
      // turn a move into a link or displace the source of a link.
      const node = id ? nodes.find(n => n.id === id) : null;
      const g = { start, camera, nodes, links, node, linking: e.shiftKey };
      gesture.current = g;
      if (node && e.pointerType === "touch" && !connecting && !g.linking) {
        g.timer = setTimeout(() => {
          if (gesture.current !== g || g.moved) return;
          g.linking = true;
          g.hold = { from: node, touch: true };
          setDrag(g.hold);
          navigator.vibrate?.(15);
        }, touchHoldMs);
      }
    }
  }
  function move(e) {
    const g = gesture.current;
    if (!g || !touches.current.has(e.pointerId)) return;
    const pos = local(e);
    touches.current.set(e.pointerId, pos);
    if (g.pinch) {
      const now = pinch(), zoom = clamp(g.camera.zoom * now.distance / g.pinch.distance);
      setCamera({ zoom, x: now.x - (g.pinch.x-g.camera.x)*zoom/g.camera.zoom, y: now.y - (g.pinch.y-g.camera.y)*zoom/g.camera.zoom });
      return;
    }
    const dx = pos.x-g.start.x, dy = pos.y-g.start.y;
    if (!g.moved) {
      if (Math.hypot(dx, dy) < 5) return;
      clearTimeout(g.timer);
      g.moved = true;
    }
    if (!g.node) {
      setCamera({ ...g.camera, x: g.camera.x+dx, y: g.camera.y+dy });
      return;
    }
    if (!g.linking) {
      g.next = { ...g.node, x: coord(g.node.x + dx / g.camera.zoom), y: coord(g.node.y + dy / g.camera.zoom) };
      setPreview(g.next);
      return;
    }
    // With pointer capture, the event target is the surface, not the drop target.
    const hit = document.elementFromPoint(e.clientX, e.clientY);
    const id = hit?.closest("[data-point]")?.dataset.point;
    if (!surface.current.contains(hit) || (id === g.node.id && hit.closest(".contact-dot"))) {
      g.drag = g.hold ?? null;
    } else {
      const target = id && id !== g.node.id ? nodes.find(node => node.id === id) : null;
      const end = target ?? { x: (pos.x - g.camera.x) / g.camera.zoom, y: (pos.y - g.camera.y) / g.camera.zoom };
      g.drag = { from: g.node, target, end, touch: Boolean(g.hold) };
    }
    setDrag(g.drag);
  }
  function up(e) {
    const g = gesture.current;
    if (!g || !touches.current.has(e.pointerId)) return;
    move(e);
    cancel();
    if (g.pinch || busy || g.nodes !== nodes || g.links !== links) return;
    if (g.drag?.target) return onConnect(g.node.id, g.drag.target.id);
    if (g.next) {
      if (g.next.x === g.node.x && g.next.y === g.node.y) return;
      if (!surface.current.contains(document.elementFromPoint(e.clientX, e.clientY))) return;
      setPreview(g.next);
      return onMove(g.next).finally(() => setPreview(null));
    }
    if (g.moved || g.hold) return;
    if (g.node) onSelect(g.node.id);
    else if (connecting) onCancel();
    else onAdd(offset(camera, g.start.x, g.start.y));
  }
  function zoomBy(factor) {
    setCamera(c => {
      const zoom = clamp(c.zoom * factor);
      return { zoom, x: c.x*zoom/c.zoom, y: c.y*zoom/c.zoom };
    });
  }
  useEffect(() => {
    const element = surface.current;
    const wheel = e => {
      e.preventDefault();
      if (gesture.current) return;
      const p = local(e);
      setCamera(c => {
        if (!e.ctrlKey && !e.metaKey) return { ...c, x: c.x-e.deltaX, y: c.y-e.deltaY };
        const zoom = clamp(c.zoom * Math.exp(-e.deltaY/250));
        return { zoom, x: p.x-(p.x-c.x)*zoom/c.zoom, y: p.y-(p.y-c.y)*zoom/c.zoom };
      });
    };
    element.addEventListener("wheel", wheel, { passive: false });
    return () => element.removeEventListener("wheel", wheel);
  }, []);
  function addNearCenter() {
    const p = offset(camera, 0, 0);
    // Keep successive keyboard additions reachable without placing points on top of each other.
    for (let i = 0; i <= nodes.length; i++) {
      const x = coord(p.x + i*156);
      if (!nodes.some(n => Math.abs(n.x-x) < 120 && Math.abs(n.y-p.y) < 90)) {
        setCamera({ ...camera, x: -x*camera.zoom });
        onAdd({ ...p, x });
        return;
      }
    }
  }
  const target = drag?.target?.id;
  const tooltipId = drag ? target : hover;
  const hovered = !busy && !preview && people.get(tooltipId);
  const tooltipNode = hovered && (drag?.target ?? nodes.find(node => node.id === tooltipId));
  const active = drag?.from.id ?? preview?.id ?? connecting ?? (hovered ? hover : null);
  return <>
    <div className="fb-graph__canvas-wrap contact-surface" ref={surface} role="group" aria-label="Поле холста"
      aria-description="Перетащите точку, чтобы переместить контакт. Для связи удерживайте точку полсекунды пальцем или зажмите Shift с мышью, затем тяните к другому контакту."
      onContextMenu={e => { if (gesture.current?.timer != null || e.nativeEvent.pointerType === "touch") e.preventDefault(); }}
      style={{ ...moodStyle, backgroundPosition: `${camera.x}px ${camera.y}px` }}
      onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={cancel} onLostPointerCapture={() => { if (gesture.current) cancel(); }}>
      <div className="contact-world" style={{ transform: `translate(${camera.x}px,${camera.y}px) scale(${camera.zoom})`,
        "--contact-pixel": `${1 / camera.zoom}px`, "--contact-zoom": camera.zoom }}>
        {drag?.end && <svg width="1" height="1" className="pointer-events-none absolute overflow-visible" aria-hidden="true">
          <line data-link-preview="" x1={drag.from.x} y1={drag.from.y} x2={drag.end.x} y2={drag.end.y}
            stroke="var(--fb-graph-focus-color)" strokeWidth="calc(1.5 * var(--contact-pixel))" />
          {!target && <circle cx={drag.end.x} cy={drag.end.y} r="calc(4 * var(--contact-pixel))" fill="var(--fb-graph-focus-color)" />}
        </svg>}
        <BoardItems nodes={nodes} links={links} people={people} preview={preview}
          active={active} target={target} touchSource={drag?.touch ? drag.from.id : null} onHover={setHover} neighbors={neighbors}
          busy={busy} connecting={connecting} onRemoveLink={onRemoveLink} onSelect={onSelect} onMove={onMove} />
      </div>
      {tooltipNode && <ContactGraphTooltip node={tooltipNode} camera={{ offset: camera, scale: camera.zoom }}
        radius={hovered.avatarUrl ? avatarRadius : graphDotRadius(neighbors.get(tooltipId).size)}
        name={hovered.name} count={neighbors.get(tooltipId).size} />}
      {!nodes.length && <div className="contact-board-hint">
        <UserRoundPlus className="size-8" />
        <strong>Добавьте первый контакт</strong>
        <span className="text-muted-foreground">Нажмите в любом месте холста</span>
      </div>}
    </div>
    <ControlBar className="contact-board-top" aria-label="Управление холстом">
      {tools}
      <Button data-control-icon="" size="icon" title="Добавить точку" aria-label="Добавить точку" disabled={busy || Boolean(connecting)} onClick={addNearCenter}><UserRoundPlus /></Button>
    </ControlBar>
    {connecting && <ControlBar className="contact-board-message">
      <Link2 /><span role="status" className="min-w-0 truncate">Выберите второй контакт</span>
      <Button variant="outline" data-control-icon="" size="icon" aria-label="Отменить связь" onClick={onCancel}><X /></Button>
    </ControlBar>}
    <div className="fb-graph__actions">
      <ControlBar><Button size="icon" data-control-icon="" variant="outline" disabled={busy} aria-label="Вернуться к контактам" onClick={onExit}><ArrowLeft /></Button></ControlBar>
      <ControlBar className="fb-graph__zoom" aria-label="Масштаб холста">
        <Button size="icon" data-control-icon="" variant="outline" aria-label="Уменьшить" onClick={() => zoomBy(0.8)}><Minus /></Button>
        <Button size="icon" data-control-icon="" variant="outline" aria-label="Увеличить" onClick={() => zoomBy(1.25)}><Plus /></Button>
        <Button size="icon" data-control-icon="" variant="outline" aria-label="Показать весь холст" onClick={() => setCamera(fit(nodes, surface.current.getBoundingClientRect()))}><Maximize /></Button>
      </ControlBar>
    </div>
  </>;
}
