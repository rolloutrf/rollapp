import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Search, X } from "lucide-react";
import { api } from "../runtime/api.js";
import { Spinner } from "@/components/ui/spinner";
import { Button } from "../shell/page-feedback.jsx";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";
import "./contact-fb-graph.css";
import { buildGraph, runTick, DEFAULT_PHYSICS, ALPHA_FLOOR, ALPHA_DECAY } from "./fb-graph-engine.js";

// The simulation always runs with alpha decaying to ALPHA_FLOOR and pauses
// there; drags re-heat it. Early energy-based exits freeze under-relaxed layouts.
const REHEAT_TICKS = 150;

function ContactFbGraphCanvas({ graph, meta, highlight }) {
  const canvasRef = useRef(null);
  const wrapRef = useRef(null);
  const [hover, setHover] = useState(null);
  const stateRef = useRef({ drag: null, pan: null, offset: { x: 0, y: 0 }, hover: null });
  const graphRef = useRef(graph);
  graphRef.current = graph;
  const alphaRef = useRef(1);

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

    const cssVar = (name) => getComputedStyle(wrap).getPropertyValue(name).trim();

    let reheatTicks = REHEAT_TICKS * 2; // initial settle from the seed layout
    const physics = { ...DEFAULT_PHYSICS };

    const draw = () => {
      if (disposed) return;
      const current = graphRef.current;
      const width = canvas.clientWidth;
      const height = canvas.clientHeight;
      const state = stateRef.current;
      if (state.drag || reheatTicks > 0 || alphaRef.current > ALPHA_FLOOR) {
        physics.alpha = alphaRef.current;
        runTick(current, width, height, physics);
        alphaRef.current = Math.max(ALPHA_FLOOR, alphaRef.current * ALPHA_DECAY);
        if (reheatTicks > 0) reheatTicks -= 1;
      }
      const { offset, hover: hoverNode } = state;
      const highlightSet = highlight?.size ? highlight : null;

      context.clearRect(0, 0, width, height);
      context.fillStyle = cssVar("--background") || "#ffffff";
      context.fillRect(0, 0, width, height);
      context.save();
      context.translate(width / 2 + offset.x, height / 2 + offset.y);

      context.lineWidth = 0.6;
      for (const link of current.links) {
        const a = current.byId.get(link.source);
        const b = current.byId.get(link.target);
        if (!a || !b) continue;
        const dimmed = highlightSet && !highlightSet.has(a.id) && !highlightSet.has(b.id);
        context.strokeStyle = hoverNode && (hoverNode.id === a.id || hoverNode.id === b.id)
          ? "rgba(120,130,150,0.55)"
          : dimmed ? "rgba(140,145,155,0.05)" : "rgba(140,145,155,0.16)";
        context.beginPath();
        context.moveTo(a.x, a.y);
        context.lineTo(b.x, b.y);
        context.stroke();
      }

      for (const node of current.nodes) {
        const dimmed = highlightSet && !highlightSet.has(node.id);
        const isHover = hoverNode?.id === node.id;
        context.beginPath();
        context.arc(node.x, node.y, isHover ? node.r + 2 : node.r, 0, Math.PI * 2);
        context.fillStyle = dimmed ? "rgba(140,145,155,0.18)" : "#5b8def";
        context.globalAlpha = dimmed ? 0.5 : 0.9;
        context.fill();
        if (isHover) {
          context.globalAlpha = 1;
          context.lineWidth = 2;
          context.strokeStyle = cssVar("--foreground") || "#1c1f24";
          context.stroke();
        }
        context.globalAlpha = 1;
      }
      context.restore();
      frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);

    const nodeAt = (event) => {
      const rect = canvas.getBoundingClientRect();
      const x = event.clientX - rect.left - rect.width / 2 - stateRef.current.offset.x;
      const y = event.clientY - rect.top - rect.height / 2 - stateRef.current.offset.y;
      let best = null;
      let bestDist = 14;
      for (const node of graphRef.current.nodes) {
        const dist = Math.hypot(node.x - x, node.y - y);
        if (dist < bestDist + node.r) { best = node; bestDist = dist; }
      }
      return best;
    };

    const onPointerDown = (event) => {
      const node = nodeAt(event);
      if (node) stateRef.current.drag = { node, dx: node.x - (event.clientX - canvas.getBoundingClientRect().left - canvas.clientWidth / 2 - stateRef.current.offset.x), dy: node.y - (event.clientY - canvas.getBoundingClientRect().top - canvas.clientHeight / 2 - stateRef.current.offset.y) };
      else stateRef.current.pan = { x: event.clientX - stateRef.current.offset.x, y: event.clientY - stateRef.current.offset.y };
      canvas.setPointerCapture(event.pointerId);
    };
    const onPointerMove = (event) => {
      const state = stateRef.current;
      if (state.drag) {
        state.drag.node.x = event.clientX - canvas.getBoundingClientRect().left - canvas.clientWidth / 2 - state.offset.x + state.drag.dx;
        state.drag.node.y = event.clientY - canvas.getBoundingClientRect().top - canvas.clientHeight / 2 - state.offset.y + state.drag.dy;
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
      if (state.drag) {
        // Let the neighbourhood relax around the dropped node.
        reheatTicks = REHEAT_TICKS;
        alphaRef.current = 1;
      }
      if (state.drag && Math.hypot(state.drag.node.vx, state.drag.node.vy) === 0 && event.type === "pointerup") {
        // Click (not drag) opens the profile below via click handler.
      }
      state.drag = null;
      state.pan = null;
      if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
    };
    canvas.addEventListener("pointerdown", onPointerDown);
    canvas.addEventListener("pointermove", onPointerMove);
    canvas.addEventListener("pointerup", onPointerUp);
    canvas.addEventListener("pointercancel", onPointerUp);

    return () => {
      disposed = true;
      cancelAnimationFrame(frame);
      observer.disconnect();
      canvas.removeEventListener("pointerdown", onPointerDown);
      canvas.removeEventListener("pointermove", onPointerMove);
      canvas.removeEventListener("pointerup", onPointerUp);
      canvas.removeEventListener("pointercancel", onPointerUp);
    };
  }, [highlight]);

  return (
    <div ref={wrapRef} className="fb-graph__canvas-wrap">
      <canvas
        ref={canvasRef}
        className="fb-graph__canvas"
        role="application"
        aria-label="Интерактивный граф связей друзей Facebook. Перетаскивайте узлы, двигайте поле, нажимайте на узел, чтобы открыть профиль."
        onClick={() => {
          const node = stateRef.current.hover;
          if (node?.url) window.open(node.url, "_blank", "noopener,noreferrer");
        }}
      />
      {hover && (
        <div className="fb-graph__tooltip" role="status">
          <span className="fb-graph__tooltip-name">{hover.name}</span>
          <span className="fb-graph__tooltip-meta">{hover.degree} {hover.degree === 1 ? "связь" : "связей"} в графе</span>
        </div>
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
      <ContactFbGraphCanvas graph={data} meta={meta} highlight={highlight} />
    </div>
  );
}

export default ContactFbGraph;
