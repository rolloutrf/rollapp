import { LinkItem } from "@/modules/planning/entity-links.jsx";
import { useContext, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  Check, Download, FileUp, Focus, Hand, Link2, Map as MapIcon, Maximize2, MoreHorizontal, MousePointer2,
  Network, Palette, Pencil, Plus, Redo2, RotateCcw, SquarePen, StickyNote, Trash2, Type, Undo2, ZoomIn, ZoomOut,
} from "lucide-react";
import { toast } from "sonner";
import { useSession } from "@/modules/auth/session.jsx";
import { api } from "@/modules/runtime/api.js";
import { ControlBar } from "@/components/control-bar";
import { AddFab } from "@/components/add-fab";
import { PageActionButton } from "@/components/page-action-button";
import { EmptyState } from "@/modules/shell/page-feedback.jsx";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ScreenPortal } from "@/components/ui/screen-portal";
import { cn } from "@/lib/utils";
import { CANVAS_EDGE_LIMIT, CANVAS_NODE_LIMIT, canvasString } from "../../../shared/modules/planning/planning-canvas-document.js";
import {
  CANVAS_COLORS, CANVAS_MAX_ZOOM, CANVAS_MIN_ZOOM, canvasBounds, canvasEdgePath, canvasNodeSize, canvasSelectionOffset,
  childCanvasPosition, copyCanvasSelection, createCanvasId, createCanvasNode, emptyCanvasDocument, fitCanvasViewport,
  freeCanvasPosition, mindMapCanvasDocument, nodesInCanvasRect, normalizeCanvasDocument,
} from "./planning-canvas-model.js";
import { usePlanningCanvasSync } from "./use-planning-canvas-sync.js";
import { PlanningCanvasChromeContext } from "./planning-space-switcher.jsx";
import "./document-library.css";
import "./planning-canvas.css";

const COLOR_LABELS = {
  violet: "Фиолетовый", blue: "Синий", mint: "Мятный", amber: "Жёлтый", rose: "Розовый", slate: "Серый",
};
const HISTORY_LIMIT = 100;
const GRID_STEP = 20;
const DRAG_THRESHOLD = 5;
const canvasDateFormat = new Intl.DateTimeFormat("ru", { day: "numeric", month: "short", year: "numeric" });
const menuClass = "w-(--layout-menu-width) max-w-(--available-width) rounded-2xl p-2";
const menuItemClass = "min-h-12 gap-2 rounded-xl px-3 text-rollapp-body whitespace-normal";

function canvasFileName() {
  return `rollapp-canvas-${new Date().toISOString().slice(0, 10)}.json`;
}

function downloadCanvas(value) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(value, null, 2)], { type: "application/json;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = canvasFileName();
  link.click();
  URL.revokeObjectURL(url);
}

function MiniMap({ nodes, viewport, size, onCenter }) {
  const bounds = canvasBounds(nodes);
  if (!bounds) return null;
  const padding = 100;
  const x = bounds.minX - padding;
  const y = bounds.minY - padding;
  const width = Math.max(400, bounds.maxX - bounds.minX + padding * 2);
  const height = Math.max(280, bounds.maxY - bounds.minY + padding * 2);
  const visible = {
    x: -viewport.x / viewport.zoom,
    y: -viewport.y / viewport.zoom,
    width: size.width / viewport.zoom,
    height: size.height / viewport.zoom,
  };
  return <Button type="button" variant="outline" data-content-control className="planning-canvas__minimap" aria-label="Переместиться по миникарте"
    onClick={(event) => {
      if (!event.detail) { onCenter(x + width / 2, y + height / 2); return; }
      const matrix = event.currentTarget.querySelector("svg").getScreenCTM();
      if (!matrix) return;
      const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
      onCenter(point.x, point.y);
    }}>
    <svg viewBox={`${x} ${y} ${width} ${height}`} aria-hidden="true" preserveAspectRatio="xMidYMid meet">
      {nodes.map((node) => {
        const nodeSize = canvasNodeSize(node);
        return <rect key={node.id} x={node.x} y={node.y} width={nodeSize.width} height={nodeSize.height} rx="18" data-color={node.color} />;
      })}
      <rect className="planning-canvas__minimap-viewport" {...visible} />
    </svg>
  </Button>;
}

function CanvasNode({ node, zoom, selected, editing, connecting, showBranchHandles, onPointerDown, onPointerMove, onPointerUp, onSelect,
  onEdit, onTextChange, onFinishEdit, onCancelEdit, onAddChild, onBranchPointerDown, linkTarget }) {
  const nodeRef = useRef(null);
  const restoreFocus = useRef(false);
  useLayoutEffect(() => {
    if (editing || !restoreFocus.current) return;
    restoreFocus.current = false;
    nodeRef.current?.focus({ preventScroll: true });
  }, [editing]);
  return <article ref={nodeRef} className="planning-canvas-node" data-node-id={node.id} data-kind={node.kind} data-color={node.color}
    data-selected={selected || undefined} data-connecting={connecting || undefined} data-link-target={linkTarget || undefined}
    style={{
      transform: `translate3d(${node.x}px, ${node.y}px, 0)`,
      "--canvas-inverse-zoom": 1 / zoom,
      "--canvas-branch-outset": `${24 + 28 / zoom}px`,
    }} tabIndex={editing ? -1 : 0}
    aria-label={`${node.kind === "sticky" ? "Стикер" : node.kind === "text" ? "Текст" : "Узел"}: ${node.text || "Без текста"}`}
    onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp}
    onDoubleClick={(event) => { event.stopPropagation(); onEdit(event); }}
    onClick={(event) => { event.stopPropagation(); onSelect(event); }}
    onKeyDown={(event) => {
      if (event.target !== event.currentTarget) return;
      if (event.key === "Enter" && !event.metaKey && !event.ctrlKey) { event.preventDefault(); onEdit(event); }
      if (event.key === " " && !editing) { event.preventDefault(); onSelect(event); }
    }}>
    {editing ? <Textarea className="planning-canvas-node__editor" autoFocus value={node.text} maxLength={500}
      aria-label="Текст узла" onPointerDown={(event) => event.stopPropagation()}
      onFocus={(event) => { event.currentTarget.select(); }}
      onChange={(event) => onTextChange(event.target.value)}
      onBlur={onFinishEdit}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === "Escape") {
          event.preventDefault(); restoreFocus.current = true; onCancelEdit();
        }
        if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
          event.preventDefault(); restoreFocus.current = true; onFinishEdit();
        }
      }} /> : <div className="planning-canvas-node__text">{node.text || "Без текста"}</div>}
    {showBranchHandles && !editing && !connecting && <>
      {[
        ["left", "Добавить ветвь слева"], ["right", "Добавить ветвь справа"],
        ["up", "Добавить ветвь сверху"], ["down", "Добавить ветвь снизу"],
      ].map(([direction, label]) => <Button key={direction} type="button" variant="outline" size="icon" className="planning-canvas-node__branch"
        data-direction={direction} aria-label={label} title={`${label} · перетащите на карточку для связи`}
        onPointerDown={(event) => onBranchPointerDown(event, direction)}
        onClick={(event) => { event.stopPropagation(); onAddChild(event, direction); }}>
        <Plus aria-hidden="true" />
      </Button>)}
    </>}
  </article>;
}

export function PlanningCanvas({ client = api }) {
  const { user } = useSession();
  return user?.id ? <AccountCanvas key={user.id} accountId={user.id} client={client} /> : null;
}

function AccountCanvas({ accountId, client }) {
  const [search, setSearch] = useSearchParams();
  const canvasId = search.get("canvas");
  const [canvases, setCanvases] = useState([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState("");
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let current = true;
    setLoading(true);
    setError("");
    client.get("/planning/canvas", { accountId }).then(result => {
      if (current) setCanvases(result.canvases || (result.canvas?.id ? [result.canvas] : []));
    }).catch(cause => { if (current) setError(cause.message); })
      .finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [accountId, canvasId, client, version]);
  const open = id => setSearch(current => {
    const next = new URLSearchParams(current);
    next.set("tab", "canvas");
    next.set("canvas", id);
    next.delete("space");
    next.delete("spaceKind");
    return next;
  });
  const create = async () => {
    if (creating) return;
    setCreating(true);
    setError("");
    try {
      const { canvas } = await client.post("/planning/canvas", { title: "Без названия" }, { accountId });
      setCanvases(current => [canvas, ...current]);
      open(canvas.id);
    } catch (cause) { setError(cause.message); }
    finally { setCreating(false); }
  };
  const interaction = useRef({});
  const primaryCanvasId = canvases.reduce((oldest, canvas) => !oldest
    || `${canvas.createdAt || ""}:${canvas.id}` < `${oldest.createdAt || ""}:${oldest.id}` ? canvas : oldest, null)?.id;
  if (!canvasId) return <section className="app-page planning-canvas-library page-stack rollapp-body" aria-label="Холсты">
    <CanvasLibrary accountId={accountId} canvases={canvases} loading={loading} creating={creating} error={error} client={client}
      onCreate={create} onRetry={() => setVersion(current => current + 1)} onChange={setCanvases} />
  </section>;
  const summary = canvases.find(canvas => canvas.id === canvasId) || (error ? { id: canvasId, title: "Холст" } : null);
  if (loading) return <section className="app-page planning-space planning-space--canvas rollapp-body" aria-label="Холст планирования">
    <div className="planning-canvas__load"><div className="planning-space__status" role="status"><Spinner />Загружаем холст…</div></div>
  </section>;
  if (!summary) return <section className="app-page planning-space planning-space--canvas rollapp-body" aria-label="Холст планирования">
    <div className="planning-canvas__load"><Alert variant="destructive"><AlertTitle>Не удалось открыть холст</AlertTitle>
      <AlertDescription>Холст не найден или был удалён.</AlertDescription>
      <div className="planning-canvas__sync-actions"><PageActionButton type="button" variant="outline" onClick={() => setSearch({ tab: "canvas" })}>К списку холстов</PageActionButton></div>
    </Alert></div>
  </section>;
  return <CanvasDocument key={canvasId} accountId={accountId} summary={summary} migrateLegacy={!canvases.length || primaryCanvasId === canvasId} interaction={interaction} />;
}

function canvasUpdatedLabel(canvas) {
  const date = new Date(canvas.updatedAt || canvas.createdAt);
  return Number.isNaN(date.getTime()) ? "Холст" : `Изменено ${canvasDateFormat.format(date)}`;
}

function CanvasLibrary({ accountId, canvases, loading, creating, error, client, onCreate, onRetry, onChange }) {
  const [action, setAction] = useState(null);
  const actionsDisabled = loading || creating || Boolean(error);
  return <>
    <h1 className="sr-only">Холсты</h1>
    {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription><Button variant="outline" onClick={onRetry}>Повторить</Button></Alert>}
    {loading && <p role="status" className="sr-only">Загружаем холсты…</p>}
    {creating && <p role="status" className="sr-only">Создаём холст…</p>}
    {!loading && !error && canvases.length === 0
      ? <EmptyState icon={Network} title="Холстов пока нет" text="Создайте холст, чтобы свободно раскладывать идеи и связи." />
      : <div className="document-library-grid planning-canvas-library__grid">
        {loading ? [0, 1, 2].map(index => <Skeleton key={index} className="document-library-tile" aria-hidden="true" />) : !error && canvases.map(canvas =>
          <div key={canvas.id} className="document-library-card">
            <Link className={cn(buttonVariants({ variant: "outline" }), "document-library-tile")} data-content-control aria-label={canvas.title}
              to={`?${new URLSearchParams({ tab: "canvas", canvas: canvas.id })}`}>
              <Network className="size-6 text-muted-foreground" aria-hidden="true" />
              <span className="document-library-tile__label">
                <span className="document-library-tile__title text-rollapp-body font-medium" title={canvas.title}>{canvas.title}</span>
                <span className="text-xs text-muted-foreground">{canvasUpdatedLabel(canvas)}</span>
              </span>
            </Link>
            <ControlBar className="document-library-card__actions">
              <DropdownMenu>
                <DropdownMenuTrigger render={<Button data-control-icon type="button" variant="outline" size="icon" disabled={actionsDisabled} />}
                  aria-label={`Действия: ${canvas.title}`}><MoreHorizontal aria-hidden="true" /></DropdownMenuTrigger>
                <DropdownMenuContent align="end" sideOffset={8} className={menuClass}>
                  <LinkItem entity={"canvas:" + canvas.id} />
                  <DropdownMenuItem className={menuItemClass} onClick={() => setAction({ type: "rename", canvas })}><Pencil aria-hidden="true" />Переименовать</DropdownMenuItem>
                  <DropdownMenuItem variant="destructive" className={menuItemClass} onClick={() => setAction({ type: "delete", canvas })}><Trash2 aria-hidden="true" />Удалить</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </ControlBar>
          </div>) }
      </div>}
    <AddFab actions={[{ label: "Создать холст", disabled: actionsDisabled, onSelect: onCreate }]} />
    {action && <CanvasLibraryAction key={`${action.type}:${action.canvas.id}`} accountId={accountId} action={action} client={client}
      onClose={() => setAction(null)} onSaved={canvas => { onChange(current => current.map(item => item.id === canvas.id ? canvas : item)); setAction(null); }}
      onDeleted={id => { onChange(current => current.filter(item => item.id !== id)); setAction(null); }} />}
  </>;
}

function CanvasLibraryAction({ accountId, action, client, onClose, onSaved, onDeleted }) {
  const titleId = useId();
  const [title, setTitle] = useState(action.canvas.title);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const rename = async event => {
    event.preventDefault();
    if (busy || !title.trim()) return;
    setBusy(true); setError("");
    try {
      const { canvas } = await client.patch(`/planning/canvas/${encodeURIComponent(action.canvas.id)}`, { revision: action.canvas.revision, title: title.trim() }, { accountId });
      onSaved(canvas);
    } catch (cause) { setError(cause.message); }
    finally { setBusy(false); }
  };
  const remove = async () => {
    if (busy) return;
    setBusy(true); setError("");
    try {
      await client.delete(`/planning/canvas/${encodeURIComponent(action.canvas.id)}`, { revision: action.canvas.revision }, { accountId });
      onDeleted(action.canvas.id);
    } catch (cause) { setError(cause.message); setBusy(false); }
  };
  if (action.type === "delete") return <AlertDialog open onOpenChange={open => { if (!open && !busy) onClose(); }}>
    <AlertDialogContent className="rollapp-body"><AlertDialogHeader><AlertDialogTitle>Удалить холст?</AlertDialogTitle>
      <AlertDialogDescription>«{action.canvas.title}» будет удалён вместе со всеми элементами и связями. Это действие нельзя отменить.</AlertDialogDescription></AlertDialogHeader>
      {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
      <AlertDialogFooter><AlertDialogCancel disabled={busy}>Отмена</AlertDialogCancel><AlertDialogAction variant="destructive" disabled={busy} onClick={remove}>Удалить</AlertDialogAction></AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>;
  return <Dialog open onOpenChange={open => { if (!open && !busy) onClose(); }}>
    <DialogContent className="rollapp-body" showCloseButton={false}><DialogHeader><DialogTitle>Переименовать холст</DialogTitle>
      <DialogDescription>Название будет видно в библиотеке холстов.</DialogDescription></DialogHeader>
      <form className="grid gap-4" onSubmit={rename}><div className="grid gap-2"><label htmlFor={titleId}>Название холста</label>
        <Input id={titleId} autoFocus required maxLength={200} disabled={busy} value={title} onChange={event => setTitle(event.target.value)} /></div>
        {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
        <DialogFooter><Button type="button" variant="outline" disabled={busy} onClick={onClose}>Отмена</Button><Button type="submit" disabled={busy || !title.trim()}>Сохранить</Button></DialogFooter>
      </form>
    </DialogContent>
  </Dialog>;
}

function CanvasDocument({ accountId, summary, migrateLegacy, interaction }) {
  const sync = usePlanningCanvasSync(accountId, summary.id, interaction, { migrateLegacy });
  return <section className="app-page planning-space planning-space--canvas rollapp-body" aria-label="Холст планирования">
    {sync.board && sync.status !== "loading"
      ? <CanvasEditor syncedCanvas={sync.board} title={summary.title} sync={sync} interaction={interaction} />
      : <div className="planning-canvas__load">
        {sync.status === "error"
          ? <Alert variant="destructive">
            <AlertTitle>Не удалось открыть холст</AlertTitle>
            <AlertDescription>{sync.message}</AlertDescription>
            <div className="planning-canvas__sync-actions"><PageActionButton type="button" variant="outline" onClick={sync.retry}>Повторить</PageActionButton></div>
          </Alert>
          : <div className="planning-space__status" role="status"><Spinner />Загружаем холст…</div>}
      </div>}
  </section>;
}

function CanvasEditor({ syncedCanvas, title, sync, interaction }) {
  const actionsHost = useContext(PlanningCanvasChromeContext)?.actionsHost;
  const [canvas, setCanvas] = useState(() => normalizeCanvasDocument(syncedCanvas));
  const canvasRef = useRef(canvas);
  canvasRef.current = canvas;
  const [selectedNodes, setSelectedNodes] = useState([]);
  const [selectedEdge, setSelectedEdge] = useState(null);
  const [editingId, setEditingId] = useState(null);
  const [tool, setTool] = useState("select");
  const [connectingFrom, setConnectingFrom] = useState(null);
  const [connectionPreview, setConnectionPreview] = useState(null);
  const [showMiniMap, setShowMiniMap] = useState(false);
  const [viewport, setViewport] = useState({ x: 0, y: 0, zoom: 1 });
  const viewportRef = useRef(viewport);
  viewportRef.current = viewport;
  const [surfaceSize, setSurfaceSize] = useState({ width: 0, height: 0 });
  const [lasso, setLasso] = useState(null);
  const [pastCount, setPastCount] = useState(0);
  const [futureCount, setFutureCount] = useState(0);
  const [clearConfirm, setClearConfirm] = useState(false);
  const [conflictOpen, setConflictOpen] = useState(false);
  const surfaceRef = useRef(null);
  const viewRef = useRef(null);
  const importRef = useRef(null);
  const pastRef = useRef([]);
  const futureRef = useRef([]);
  const gestureRef = useRef(null);
  const suppressBranchClick = useRef(false);
  const suppressNodeClick = useRef(null);
  const editingSnapshotRef = useRef(null);
  const textSaveTimer = useRef(null);
  const initializedViewportRef = useRef(false);
  const spacePressedRef = useRef(false);
  const menuRef = useRef(null);
  const resolveButtonRef = useRef(null);
  const appliedEpoch = useRef(sync.epoch);
  interaction.current = {
    active: Boolean(editingId || gestureRef.current || clearConfirm || conflictOpen),
    unsavedText: () => {
      const id = editingId;
      const before = editingSnapshotRef.current;
      return id && before && before !== canvasRef.current ? canvasRef.current : null;
    },
  };

  const syncHistoryCounts = () => {
    setPastCount(pastRef.current.length);
    setFutureCount(futureRef.current.length);
  };
  const recordPast = (snapshot) => {
    pastRef.current = [...pastRef.current.slice(-(HISTORY_LIMIT - 1)), snapshot];
    futureRef.current = [];
    syncHistoryCounts();
  };
  const replaceCanvas = (nextValue, { record = true, snapshot = canvasRef.current } = {}) => {
    const value = normalizeCanvasDocument(typeof nextValue === "function" ? nextValue(canvasRef.current) : nextValue);
    value.updatedAt = new Date().toISOString();
    if (record) recordPast(snapshot);
    canvasRef.current = value;
    setCanvas(value);
    sync.commit(value);
  };
  const setCanvasTransient = (value) => {
    canvasRef.current = value;
    setCanvas(value);
  };
  const undo = () => {
    const previous = pastRef.current.pop();
    if (!previous) return;
    futureRef.current.push(canvasRef.current);
    canvasRef.current = previous;
    setCanvas(previous);
    sync.commit(previous);
    setSelectedNodes([]); setSelectedEdge(null); setEditingId(null); setConnectingFrom(null);
    syncHistoryCounts();
  };
  const redo = () => {
    const next = futureRef.current.pop();
    if (!next) return;
    pastRef.current.push(canvasRef.current);
    canvasRef.current = next;
    setCanvas(next);
    sync.commit(next);
    setSelectedNodes([]); setSelectedEdge(null); setEditingId(null); setConnectingFrom(null);
    syncHistoryCounts();
  };

  useLayoutEffect(() => {
    const surface = surfaceRef.current;
    if (!surface) return;
    const measure = () => setSurfaceSize({ width: surface.clientWidth, height: surface.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(surface);
    return () => observer.disconnect();
  }, []);

  const fitView = (nodes = canvasRef.current.nodes) => {
    const surface = surfaceRef.current.getBoundingClientRect();
    const view = viewRef.current.getBoundingClientRect();
    if (!view.width || !view.height) return;
    const next = fitCanvasViewport(nodes, view, 16);
    setViewport({ ...next, x: next.x + view.left - surface.left, y: next.y + view.top - surface.top });
  };
  useLayoutEffect(() => {
    if (appliedEpoch.current === sync.epoch) return;
    appliedEpoch.current = sync.epoch;
    cancelGesture(gestureRef.current?.pointerId);
    window.clearTimeout(textSaveTimer.current);
    editingSnapshotRef.current = null;
    interaction.current.active = false;
    setEditingId(null);
    const next = normalizeCanvasDocument(syncedCanvas);
    if (!canvasRef.current.nodes.length && next.nodes.length) fitView(next.nodes);
    canvasRef.current = next;
    setCanvas(next);
    setSelectedNodes([]);
    setSelectedEdge(null);
    setConnectingFrom(null);
    pastRef.current = [];
    futureRef.current = [];
    syncHistoryCounts();
  }, [sync.epoch]);
  useEffect(() => {
    if (initializedViewportRef.current || !surfaceSize.width) return;
    initializedViewportRef.current = true;
    fitView();
  }, [surfaceSize.width, surfaceSize.height]);

  const clientToWorld = (clientX, clientY) => {
    const rect = surfaceRef.current.getBoundingClientRect();
    const current = viewportRef.current;
    return { x: (clientX - rect.left - current.x) / current.zoom, y: (clientY - rect.top - current.y) / current.zoom };
  };
  const centerOn = (worldX, worldY) => setViewport((current) => ({
    ...current, x: surfaceSize.width / 2 - worldX * current.zoom, y: surfaceSize.height / 2 - worldY * current.zoom,
  }));
  const zoomAt = (nextZoom, clientX, clientY) => {
    const rect = surfaceRef.current.getBoundingClientRect();
    const pointX = clientX - rect.left;
    const pointY = clientY - rect.top;
    setViewport((current) => {
      const zoom = Math.max(CANVAS_MIN_ZOOM, Math.min(CANVAS_MAX_ZOOM, nextZoom));
      const worldX = (pointX - current.x) / current.zoom;
      const worldY = (pointY - current.y) / current.zoom;
      return { zoom, x: pointX - worldX * zoom, y: pointY - worldY * zoom };
    });
  };
  const zoomFromCenter = (factor) => {
    const rect = viewRef.current.getBoundingClientRect();
    zoomAt(viewportRef.current.zoom * factor, rect.left + rect.width / 2, rect.top + rect.height / 2);
  };
  useEffect(() => {
    const surface = surfaceRef.current;
    const onWheel = event => {
      if (event.target.closest("textarea")) return;
      event.preventDefault();
      if (gestureRef.current) return;
      if (event.ctrlKey || event.metaKey) {
        zoomAt(viewportRef.current.zoom * Math.exp(-event.deltaY * 0.006), event.clientX, event.clientY);
      } else {
        setViewport(current => ({ ...current, x: current.x - event.deltaX, y: current.y - event.deltaY }));
      }
    };
    surface.addEventListener("wheel", onWheel, { passive: false });
    return () => surface.removeEventListener("wheel", onWheel);
  }, []);

  const startEditing = (id) => {
    if (editingSnapshotRef.current) return;
    interaction.current.active = true;
    editingSnapshotRef.current = canvasRef.current;
    setSelectedNodes([id]);
    setSelectedEdge(null);
    setEditingId(id);
  };
  useEffect(() => () => window.clearTimeout(textSaveTimer.current), []);
  const changeText = (id, text) => {
    const current = canvasRef.current;
    setCanvasTransient({ ...current, nodes: current.nodes.map(node => node.id === id ? { ...node, text: canvasString(text, 500) } : node) });
    window.clearTimeout(textSaveTimer.current);
    textSaveTimer.current = window.setTimeout(() => sync.commit(canvasRef.current), 650);
  };
  const finishEditing = () => {
    window.clearTimeout(textSaveTimer.current);
    if (editingId && editingSnapshotRef.current) {
      const before = editingSnapshotRef.current.nodes.find(({ id }) => id === editingId)?.text;
      const after = canvasRef.current.nodes.find(({ id }) => id === editingId)?.text;
      if (before !== after) replaceCanvas(canvasRef.current, { snapshot: editingSnapshotRef.current });
    }
    editingSnapshotRef.current = null;
    interaction.current.active = Boolean(gestureRef.current);
    setEditingId(null);
  };
  const cancelEditing = () => {
    window.clearTimeout(textSaveTimer.current);
    if (editingSnapshotRef.current) {
      canvasRef.current = editingSnapshotRef.current;
      setCanvas(editingSnapshotRef.current);
      sync.commit(editingSnapshotRef.current);
    }
    editingSnapshotRef.current = null;
    interaction.current.active = Boolean(gestureRef.current);
    setEditingId(null);
  };

  const addNode = (kind = "idea", position) => {
    if (canvasRef.current.nodes.length >= CANVAS_NODE_LIMIT) return;
    const view = viewRef.current.getBoundingClientRect();
    const center = position || clientToWorld(view.left + view.width / 2, view.top + view.height / 2);
    const size = canvasNodeSize({ kind });
    let node = createCanvasNode({ kind, x: Math.round((center.x - size.width / 2) / GRID_STEP) * GRID_STEP,
      y: Math.round((center.y - size.height / 2) / GRID_STEP) * GRID_STEP,
      text: kind === "sticky" ? "Заметка" : kind === "text" ? "Текст" : "Новая идея",
      color: kind === "sticky" ? "amber" : kind === "text" ? "slate" : "violet" });
    node = { ...node, ...freeCanvasPosition(node, canvasRef.current.nodes) };
    replaceCanvas((current) => ({ ...current, nodes: [...current.nodes, node] }));
    setConnectingFrom(null); setTool("select");
    startEditing(node.id);
    return node;
  };
  const addBranch = (node, direction, from = node.id) => {
    const { nodes, edges } = canvasRef.current;
    if (nodes.length >= CANVAS_NODE_LIMIT || (from && edges.length >= CANVAS_EDGE_LIMIT)) return;
    const position = childCanvasPosition(node, direction, nodes);
    const branch = createCanvasNode({ ...position, kind: node.kind, text: "Новая ветвь", color: node.color });
    const edge = { id: createCanvasId("edge"), from, to: branch.id };
    replaceCanvas(current => ({ ...current, nodes: [...nodes, branch], edges: from ? [...edges, edge] : edges }));
    startEditing(branch.id);
  };
  const deleteSelection = () => {
    if (!selectedNodes.length && !selectedEdge) return;
    const selected = new Set(selectedNodes);
    replaceCanvas((current) => ({
      ...current,
      nodes: current.nodes.filter(({ id }) => !selected.has(id)),
      edges: current.edges.filter(({ id, from, to }) => id !== selectedEdge && !selected.has(from) && !selected.has(to)),
    }));
    setSelectedNodes([]); setSelectedEdge(null); setConnectingFrom(null);
  };
  const duplicateSelection = () => {
    if (!selectedNodes.length) return;
    const copies = copyCanvasSelection(canvasRef.current, selectedNodes);
    if (!copies) { toast.error("Достигнут предел элементов холста"); return; }
    const offset = canvasSelectionOffset(copies.nodes, 40, 40);
    const nodes = copies.nodes.map(node => ({ ...node, x: node.x + offset.x, y: node.y + offset.y }));
    replaceCanvas(current => ({ ...current, nodes: [...current.nodes, ...nodes], edges: [...current.edges, ...copies.edges] }));
    setSelectedNodes(nodes.map(node => node.id)); setSelectedEdge(null);
  };
  const addConnection = (from, to) => {
    if (from === to || canvasRef.current.edges.length >= CANVAS_EDGE_LIMIT || canvasRef.current.edges.some(edge =>
      (edge.from === from && edge.to === to) || (edge.to === from && edge.from === to))) return;
    replaceCanvas(current => ({ ...current, edges: [...current.edges, { id: createCanvasId("edge"), from, to }] }));
  };
  const connectNode = (id) => {
    if (connectingFrom === "pick") { setConnectingFrom(id); setSelectedNodes([id]); return; }
    addConnection(connectingFrom, id);
    setConnectingFrom(null); setSelectedNodes([id]);
  };

  const connectionTarget = (event, sourceId) => {
    const target = document.elementFromPoint(event.clientX, event.clientY)?.closest("[data-node-id]");
    return surfaceRef.current.contains(target) && target.dataset.nodeId !== sourceId ? target.dataset.nodeId : null;
  };
  const onBranchPointerDown = (event, node, direction) => {
    event.stopPropagation();
    if (event.button !== 0 || !event.isPrimary || gestureRef.current) return;
    suppressBranchClick.current = false;
    const { width, height } = canvasNodeSize(node);
    const start = {
      x: node.x + (direction === "left" ? 0 : direction === "right" ? width : width / 2),
      y: node.y + (direction === "up" ? 0 : direction === "down" ? height : height / 2),
    };
    const owner = event.currentTarget;
    gestureRef.current = { type: "connection", pointerId: event.pointerId, owner, sourceId: node.id, start,
      clientX: event.clientX, clientY: event.clientY, moved: false };
    interaction.current.active = true;
    owner.setPointerCapture(event.pointerId);
  };

  const onNodePointerDown = (event, node) => {
    if (event.button !== 0 || !event.isPrimary || gestureRef.current) return;
    suppressNodeClick.current = null;
    if (tool === "pan" || spacePressedRef.current) return;
    event.stopPropagation();
    if (connectingFrom) return;
    if (editingId) finishEditing();
    const ids = selectedNodes.includes(node.id) ? selectedNodes : event.shiftKey ? [...selectedNodes, node.id] : [node.id];
    const snapshot = canvasRef.current;
    const owner = event.currentTarget;
    gestureRef.current = {
      type: "nodes", pointerId: event.pointerId, owner, sourceId: node.id,
      startX: event.clientX, startY: event.clientY, zoom: viewportRef.current.zoom,
      snapshot, ids, previousSelection: selectedNodes, previousEdge: selectedEdge, copyOnDrag: event.altKey, moved: false,
    };
    interaction.current.active = true;
    owner.setPointerCapture(event.pointerId);
  };
  const onNodePointerMove = (event) => {
    const gesture = gestureRef.current;
    if (!gesture || gesture.type !== "nodes" || gesture.pointerId !== event.pointerId) return;
    const deltaX = event.clientX - gesture.startX;
    const deltaY = event.clientY - gesture.startY;
    if (!gesture.moved) {
      if (Math.hypot(deltaX, deltaY) < DRAG_THRESHOLD) return;
      gesture.moved = true;
      suppressNodeClick.current = gesture.sourceId;
      if (gesture.copyOnDrag) gesture.copies = copyCanvasSelection(gesture.snapshot, gesture.ids);
      if (gesture.copyOnDrag && !gesture.copies) { toast.error("Достигнут предел элементов холста"); return; }
      gesture.moving = gesture.copies?.nodes ?? gesture.snapshot.nodes.filter(node => gesture.ids.includes(node.id));
      gesture.movingIds = new Set(gesture.moving.map(node => node.id));
      setSelectedNodes([...gesture.movingIds]);
      setSelectedEdge(null);
    }
    if (!gesture.moving) return;

    const horizontal = Math.abs(deltaX) >= Math.abs(deltaY);
    const dx = event.shiftKey && !horizontal ? 0 : deltaX / gesture.zoom;
    const dy = event.shiftKey && horizontal ? 0 : deltaY / gesture.zoom;
    const offset = canvasSelectionOffset(gesture.moving, dx, dy);
    gesture.changed = Boolean(offset.x || offset.y);
    const translate = node => ({ ...node, x: node.x + offset.x, y: node.y + offset.y });
    const { nodes, edges } = gesture.snapshot;
    setCanvasTransient({
      ...gesture.snapshot,
      nodes: gesture.copies ? [...nodes, ...gesture.copies.nodes.map(translate)]
        : nodes.map(node => gesture.movingIds.has(node.id) ? translate(node) : node),
      edges: gesture.copies ? [...edges, ...gesture.copies.edges] : edges,
    });
  };
  const onNodePointerUp = (event) => {
    const gesture = gestureRef.current;
    if (!gesture || gesture.type !== "nodes" || gesture.pointerId !== event.pointerId) return;
    const { left, top, right, bottom } = surfaceRef.current.getBoundingClientRect();
    if (event.clientX < left || event.clientX >= right || event.clientY < top || event.clientY >= bottom) {
      cancelGesture(event.pointerId);
      return;
    }
    onNodePointerMove(event);
    gestureRef.current = null;
    interaction.current.active = false;
    if (gesture.changed) replaceCanvas(canvasRef.current, { snapshot: gesture.snapshot });
    else if (gesture.moved) {
      setCanvasTransient(gesture.snapshot);
      if (gesture.copies) {
        setSelectedNodes(gesture.previousSelection);
        setSelectedEdge(gesture.previousEdge);
      }
    }
  };

  const cancelGesture = (pointerId) => {
    const gesture = gestureRef.current;
    if (!gesture || pointerId !== gesture.pointerId) return;
    gestureRef.current = null;
    if (gesture.type === "nodes") {
      suppressNodeClick.current = gesture.sourceId;
      setCanvasTransient(gesture.snapshot);
    }
    if (gesture.type === "nodes" || gesture.type === "lasso") {
      setSelectedNodes(gesture.previousSelection);
      setSelectedEdge(gesture.previousEdge);
    }
    if (gesture.type === "pan") setViewport(gesture.viewport);
    if (gesture.type === "connection") {
      suppressBranchClick.current = true;
      setConnectionPreview(null);
    }
    if (gesture.owner.hasPointerCapture(pointerId)) gesture.owner.releasePointerCapture(pointerId);
    setLasso(null);
    interaction.current.active = false;
  };
  useEffect(() => {
    const onBlur = () => {
      spacePressedRef.current = false;
      cancelGesture(gestureRef.current?.pointerId);
    };
    window.addEventListener("blur", onBlur);
    return () => window.removeEventListener("blur", onBlur);
  }, []);

  const onSurfacePointerDown = (event) => {
    if (!event.isPrimary || gestureRef.current || (event.button !== 0 && event.button !== 1)) return;
    if (editingId) finishEditing();
    interaction.current.active = true;
    setConnectingFrom(null);
    const owner = event.currentTarget;
    const panTool = event.button === 1 || tool === "pan" || spacePressedRef.current;
    const pan = panTool || event.pointerType === "touch";
    if (pan) {
      gestureRef.current = { type: "pan", pointerId: event.pointerId, owner,
        x: event.clientX, y: event.clientY, viewport: viewportRef.current, clearOnTap: !panTool, moved: false };
    } else {
      const point = clientToWorld(event.clientX, event.clientY);
      gestureRef.current = { type: "lasso", pointerId: event.pointerId, owner, start: point,
        x: event.clientX, y: event.clientY, previousSelection: selectedNodes, previousEdge: selectedEdge, moved: false };
    }
    owner.setPointerCapture(event.pointerId);
  };
  const onSurfacePointerMove = (event) => {
    const gesture = gestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    if (gesture.type === "connection") {
      if (!gesture.moved && Math.hypot(event.clientX - gesture.clientX, event.clientY - gesture.clientY) < 6) return;
      gesture.moved = true;
      suppressBranchClick.current = true;
      setConnectionPreview({ sourceId: gesture.sourceId, start: gesture.start,
        end: clientToWorld(event.clientX, event.clientY), targetId: connectionTarget(event, gesture.sourceId) });
      return;
    }
    if (gesture.type !== "pan" && gesture.type !== "lasso") return;
    if (!gesture.moved && Math.hypot(event.clientX - gesture.x, event.clientY - gesture.y) < DRAG_THRESHOLD) return;
    gesture.moved = true;
    if (gesture.type === "pan") {
      setViewport({ ...gesture.viewport, x: gesture.viewport.x + event.clientX - gesture.x, y: gesture.viewport.y + event.clientY - gesture.y });
    } else {
      const point = clientToWorld(event.clientX, event.clientY);
      const rect = { x1: gesture.start.x, y1: gesture.start.y, x2: point.x, y2: point.y };
      const ids = nodesInCanvasRect(canvasRef.current.nodes, rect);
      setLasso(rect);
      setSelectedNodes(event.shiftKey ? [...new Set([...gesture.previousSelection, ...ids])] : ids);
      setSelectedEdge(null);
    }
  };
  const onSurfacePointerUp = (event) => {
    const gesture = gestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId || gesture.type === "nodes") return;
    onSurfacePointerMove(event);
    gestureRef.current = null;
    interaction.current.active = false;
    if (gesture.type === "connection") {
      const targetId = gesture.moved && connectionTarget(event, gesture.sourceId);
      if (targetId) addConnection(gesture.sourceId, targetId);
      setConnectionPreview(null);
    } else if (!gesture.moved && !event.shiftKey && (gesture.type === "lasso" || gesture.clearOnTap)) {
      setSelectedNodes([]);
      setSelectedEdge(null);
    }
    setLasso(null);
  };

  useEffect(() => {
    const keyDown = (event) => {
      const target = event.target;
      if (event.defaultPrevented || clearConfirm || conflictOpen || target?.closest?.('[data-slot="dropdown-menu-content"],[data-slot="popover-content"],[data-slot="dialog-content"],[data-slot="alert-dialog-content"]')) return;
      const gesture = gestureRef.current;
      if (gesture) {
        if (event.key === "Escape") { event.preventDefault(); cancelGesture(gesture.pointerId); }
        return;
      }
      const typing = target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target?.isContentEditable;
      const control = target?.closest?.("button, a");
      if (control && (event.code === "Space" || event.key === "Enter")) return;
      if (event.code === "Space" && !typing) { spacePressedRef.current = true; event.preventDefault(); }
      if (typing) return;
      const command = event.metaKey || event.ctrlKey;
      if (command && event.key.toLowerCase() === "z") { event.preventDefault(); event.shiftKey ? redo() : undo(); return; }
      if (command && event.key.toLowerCase() === "y") { event.preventDefault(); redo(); return; }
      if (command && event.key.toLowerCase() === "d") { event.preventDefault(); duplicateSelection(); return; }
      if (command && event.key.toLowerCase() === "a") {
        event.preventDefault();
        setSelectedNodes(canvasRef.current.nodes.map(node => node.id));
        setSelectedEdge(null);
        setConnectingFrom(null);
        return;
      }
      if (event.key === "Delete" || event.key === "Backspace") { event.preventDefault(); deleteSelection(); return; }
      if (event.key === "Escape") { setConnectingFrom(null); setSelectedNodes([]); setSelectedEdge(null); setTool("select"); return; }
      if (event.key === "Enter" && selectedNodes.length === 1) {
        const node = canvasRef.current.nodes.find(item => item.id === selectedNodes[0]);
        if (!node) return;
        event.preventDefault();
        if (!command) startEditing(node.id);
        else if (event.shiftKey) {
          const parent = canvasRef.current.edges.find(edge => edge.to === node.id)?.from ?? null;
          addBranch(node, "down", parent);
        } else addBranch(node, "right");
        return;
      }
      if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key) && selectedNodes.length) {
        event.preventDefault();
        const step = event.shiftKey ? GRID_STEP : 4;
        const dx = event.key === "ArrowLeft" ? -step : event.key === "ArrowRight" ? step : 0;
        const dy = event.key === "ArrowUp" ? -step : event.key === "ArrowDown" ? step : 0;
        const selected = new Set(selectedNodes);
        const offset = canvasSelectionOffset(canvasRef.current.nodes.filter(node => selected.has(node.id)), dx, dy);
        if (offset.x || offset.y) {
          replaceCanvas(current => ({ ...current, nodes: current.nodes.map(node =>
            selected.has(node.id) ? { ...node, x: node.x + offset.x, y: node.y + offset.y } : node) }));
        }
        return;
      }
      if (command || event.altKey) return;
      if (event.key === "1") fitView();
      else if (event.key === "0") setViewport((current) => ({ ...current, zoom: 1 }));
      else if (event.key.toLowerCase() === "v") setTool("select");
      else if (event.key.toLowerCase() === "h") setTool("pan");
      else if (event.key.toLowerCase() === "n") addNode("idea");
      else if (event.key.toLowerCase() === "s") addNode("sticky");
      else if (event.key.toLowerCase() === "t") addNode("text");
      else if (event.key.toLowerCase() === "l") setConnectingFrom(selectedNodes[0] || "pick");
    };
    const keyUp = (event) => { if (event.code === "Space") spacePressedRef.current = false; };
    window.addEventListener("keydown", keyDown);
    window.addEventListener("keyup", keyUp);
    return () => { window.removeEventListener("keydown", keyDown); window.removeEventListener("keyup", keyUp); };
  });

  const startTemplate = () => {
    const next = mindMapCanvasDocument();
    replaceCanvas(next);
    setSelectedNodes(["root"]);
    window.requestAnimationFrame(() => fitView(next.nodes));
  };
  const clearCanvas = () => {
    replaceCanvas(emptyCanvasDocument());
    setSelectedNodes([]); setSelectedEdge(null);
    setClearConfirm(false);
  };
  const importCanvas = async (file) => {
    if (!file) return;
    try {
      const next = normalizeCanvasDocument(JSON.parse(await file.text()));
      if (!next.nodes.length) { toast.error("Файл не содержит элементов холста"); return; }
      replaceCanvas(next);
      setSelectedNodes([]); setSelectedEdge(null);
      window.requestAnimationFrame(() => fitView(next.nodes));
      toast.success("Холст импортирован");
    } catch {
      toast.error("Не удалось прочитать файл холста");
    } finally {
      if (importRef.current) importRef.current.value = "";
    }
  };
  const selectedSet = new Set(selectedNodes);
  const selectionBounds = selectedNodes.length > 1 && canvasBounds(canvas.nodes.filter(node => selectedSet.has(node.id)));
  const gesture = gestureRef.current;
  const previewingSelection = gesture?.moved && (gesture.type === "nodes" || gesture.type === "lasso");
  const canShowBranchHandles = tool === "select" && selectedNodes.length === 1 && !previewingSelection;
  const nodesById = new Map(canvas.nodes.map((node) => [node.id, node]));
  const gridStep = GRID_STEP * viewport.zoom;
  const gridSize = gridStep * 2 ** Math.max(0, Math.ceil(Math.log2(12 / gridStep)));
  const previewSource = nodesById.get(connectionPreview?.sourceId);
  const previewTarget = nodesById.get(connectionPreview?.targetId);
  const previewPath = previewSource && (previewTarget
    ? canvasEdgePath(previewSource, previewTarget)
    : `M ${connectionPreview.start.x} ${connectionPreview.start.y} L ${connectionPreview.end.x} ${connectionPreview.end.y}`);
  const saveLabel = {
    saving: "Сохраняем в аккаунте…",
    error: sync.pending ? "Изменения ждут синхронизации" : "Не удалось обновить холст",
    conflict: "Есть две версии холста",
    saved: "Сохранено в аккаунте",
  }[sync.status];
  const syncProblem = sync.status === "conflict" || sync.status === "error";
  const resolveSync = (choice) => {
    sync.resolve(choice);
    setConflictOpen(false);
  };

  return <>
    <div className="planning-canvas" data-tool={tool} data-connecting={Boolean(connectingFrom) || undefined}>
      <h1 className="sr-only">{title}</h1>
      <p className="sr-only" role="status">{!syncProblem && saveLabel}</p>
      <Input ref={importRef} type="file" accept="application/json,.json" className="sr-only" tabIndex={-1} aria-hidden="true" onChange={(event) => importCanvas(event.target.files?.[0])} />
      <ScreenPortal container={actionsHost}>
        <DropdownMenu>
          <DropdownMenuTrigger render={<Button ref={menuRef} type="button" variant="outline" size="icon" data-control-icon aria-label="Другие действия" title="Другие действия" />}><MoreHorizontal aria-hidden="true" /></DropdownMenuTrigger>
          <DropdownMenuContent className="rollapp-body min-w-56" align="end">
            <DropdownMenuItem className="planning-canvas__compact-action" disabled={!pastCount} onClick={undo}><Undo2 aria-hidden="true" />Отменить</DropdownMenuItem>
            <DropdownMenuItem className="planning-canvas__compact-action" disabled={!futureCount} onClick={redo}><Redo2 aria-hidden="true" />Повторить</DropdownMenuItem>
            <DropdownMenuItem className="planning-canvas__compact-action" onClick={() => zoomFromCenter(1.25)}><ZoomIn aria-hidden="true" />Увеличить</DropdownMenuItem>
            <DropdownMenuItem className="planning-canvas__compact-action" onClick={() => zoomFromCenter(0.8)}><ZoomOut aria-hidden="true" />Уменьшить</DropdownMenuItem>
            <DropdownMenuSeparator className="planning-canvas__compact-action" />
            <DropdownMenuCheckboxItem className="planning-canvas__minimap-action" closeOnClick checked={showMiniMap} onCheckedChange={setShowMiniMap}><MapIcon aria-hidden="true" />Миникарта</DropdownMenuCheckboxItem>
            <DropdownMenuItem onClick={() => downloadCanvas(canvas)}><Download aria-hidden="true" />Экспортировать JSON</DropdownMenuItem>
            <DropdownMenuItem onClick={() => importRef.current?.click()}><FileUp aria-hidden="true" />Импортировать JSON</DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={startTemplate}><RotateCcw aria-hidden="true" />Шаблон майндмэпа</DropdownMenuItem>
            <DropdownMenuItem variant="destructive" onClick={() => setClearConfirm(true)}><Trash2 aria-hidden="true" />Очистить холст</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        {selectedNodes.length > 0 && !editingId && <Popover>
          <PopoverTrigger render={<Button type="button" variant="outline" size="icon" data-control-icon aria-label="Оформление выделения" title="Оформление выделения" />}><Palette aria-hidden="true" /></PopoverTrigger>
          <PopoverContent className="planning-canvas__selection" aria-label="Оформление выделения" align="end" sideOffset={8}>
            <ControlBar className="planning-canvas__swatches" aria-label="Цвет карточки">
              {CANVAS_COLORS.map((color) => {
                const active = selectedNodes.every(id => nodesById.get(id)?.color === color);
                return <Button key={color} type="button" variant="outline" size="icon" data-control-icon aria-label={COLOR_LABELS[color]} aria-pressed={active}
                  onClick={() => {
                    if (active) return;
                    replaceCanvas(current => ({ ...current, nodes: current.nodes.map(node => selectedSet.has(node.id) ? { ...node, color } : node) }));
                  }}><span className="planning-canvas__swatch-dot" data-color={color}>{active && <Check aria-hidden="true" />}</span></Button>;
              })}
            </ControlBar>
          </PopoverContent>
        </Popover>}
        {(selectedNodes.length > 0 || selectedEdge) && !editingId && <Button type="button" variant="destructive" size="icon" data-control-icon
          aria-label="Удалить выделение" title="Удалить выделение" onClick={deleteSelection}><Trash2 aria-hidden="true" /></Button>}
      </ScreenPortal>

      <div className="planning-canvas__workspace">
        <div ref={surfaceRef} className="planning-canvas__surface" role="application" aria-label="Рабочая область холста"
          style={{ "--canvas-grid-size": `${gridSize}px`, "--canvas-grid-x": `${viewport.x}px`, "--canvas-grid-y": `${viewport.y}px` }}
          onPointerDown={onSurfacePointerDown} onPointerMove={onSurfacePointerMove} onPointerUp={onSurfacePointerUp}
          onPointerCancel={(event) => cancelGesture(event.pointerId)}
          onLostPointerCapture={(event) => cancelGesture(event.pointerId)}
          onDoubleClick={(event) => {
            if (tool === "select" && !connectingFrom && !event.target.closest(".planning-canvas__edge-hit")) {
              addNode("idea", clientToWorld(event.clientX, event.clientY));
            }
          }}>
          <div className="planning-canvas__world" style={{ transform: `translate3d(${viewport.x}px, ${viewport.y}px, 0) scale(${viewport.zoom})` }}>
            <svg className="planning-canvas__edges" aria-hidden="true">
              <defs><marker id="planning-canvas-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M 0 0 L 10 5 L 0 10 z" /></marker></defs>
              {canvas.edges.map((edge) => {
                const from = nodesById.get(edge.from); const to = nodesById.get(edge.to);
                if (!from || !to) return null;
                const path = canvasEdgePath(from, to);
                return <g key={edge.id} data-selected={selectedEdge === edge.id || undefined}
                  onPointerDown={(event) => event.stopPropagation()} onClick={(event) => { event.stopPropagation(); setSelectedEdge(edge.id); setSelectedNodes([]); }}>
                  <path className="planning-canvas__edge-hit" d={path} />
                  <path className="planning-canvas__edge" d={path} markerEnd="url(#planning-canvas-arrow)" />
                </g>;
              })}
              {previewPath && <path className="planning-canvas__edge planning-canvas__edge--preview" d={previewPath} />}
            </svg>
            {canvas.nodes.map((node) => <CanvasNode key={node.id} node={node} zoom={viewport.zoom} selected={selectedSet.has(node.id)} editing={editingId === node.id}
              showBranchHandles={canShowBranchHandles && selectedSet.has(node.id)}
              connecting={Boolean(connectingFrom)} linkTarget={previewTarget?.id === node.id}
              onPointerDown={(event) => onNodePointerDown(event, node)} onPointerMove={onNodePointerMove} onPointerUp={onNodePointerUp}
              onSelect={(event) => {
                if (tool === "pan" || spacePressedRef.current || (event.detail && suppressNodeClick.current === node.id)) return;
                if (connectingFrom) { connectNode(node.id); return; }
                if (event.code === "Space") spacePressedRef.current = true;
                setSelectedEdge(null);
                setSelectedNodes((current) => event.shiftKey ? current.includes(node.id) ? current.filter((id) => id !== node.id) : [...current, node.id] : [node.id]);
              }}
              onEdit={event => {
                if (tool === "select" && !connectingFrom && !spacePressedRef.current
                  && (!event.detail || suppressNodeClick.current !== node.id)) startEditing(node.id);
              }}
              onTextChange={(text) => changeText(node.id, text)}
              onFinishEdit={finishEditing} onCancelEdit={cancelEditing}
              onBranchPointerDown={(event, direction) => onBranchPointerDown(event, node, direction)}
              onAddChild={(event, direction) => {
                if (!event.detail || !suppressBranchClick.current) addBranch(node, direction);
              }} />)}
            {selectionBounds && <div className="planning-canvas__selection-bounds" aria-hidden="true"
              style={{ left: selectionBounds.minX, top: selectionBounds.minY,
                width: selectionBounds.maxX - selectionBounds.minX, height: selectionBounds.maxY - selectionBounds.minY,
                "--canvas-inverse-zoom": 1 / viewport.zoom }} />}
            {lasso && <div className="planning-canvas__lasso" style={{ left: Math.min(lasso.x1, lasso.x2), top: Math.min(lasso.y1, lasso.y2),
              width: Math.abs(lasso.x2 - lasso.x1), height: Math.abs(lasso.y2 - lasso.y1) }} />}
          </div>

        </div>

        <ControlBar className="planning-canvas__modes" aria-label="Режим холста">
          <Button type="button" variant={tool === "select" ? "default" : "outline"} size="icon" data-control-icon
            aria-pressed={tool === "select"} aria-label="Выделение" title="Выделение (V)" onClick={() => { setTool("select"); setConnectingFrom(null); }}><MousePointer2 aria-hidden="true" /></Button>
          <Button type="button" variant={tool === "pan" ? "default" : "outline"} size="icon" data-control-icon
            aria-pressed={tool === "pan"} aria-label="Перемещение холста" title="Рука (H)" onClick={() => { setTool("pan"); setConnectingFrom(null); }}><Hand aria-hidden="true" /></Button>
        </ControlBar>

        <div className="planning-canvas__view" ref={viewRef}>
          {!canvas.nodes.length && <div className="planning-canvas__welcome">
            <h2>Пустой холст</h2>
            <p>Добавьте карточку двойным нажатием на поле или с панели внизу.</p>
            <PageActionButton type="button" variant="outline" onClick={startTemplate}>Начать с майндмэпа</PageActionButton>
          </div>}
        </div>

        <div className="planning-canvas__side">
          <ControlBar className="planning-canvas__zoom" aria-label="Масштаб холста">
            <Button type="button" variant="outline" size="icon" data-control-icon className="planning-canvas__zoom-step" aria-label="Увеличить" title="Увеличить" onClick={() => zoomFromCenter(1.25)}><ZoomIn aria-hidden="true" /></Button>
            <Button type="button" variant="outline" className="planning-canvas__zoom-value" onClick={() => zoomFromCenter(1 / viewport.zoom)} aria-label={`Масштаб ${Math.round(viewport.zoom * 100)} процентов. Установить 100 процентов`}>{Math.round(viewport.zoom * 100)}%</Button>
            <Button type="button" variant="outline" size="icon" data-control-icon aria-label="Показать всё" title="Показать всё (1)" onClick={() => fitView()}>{canvas.nodes.length ? <Focus aria-hidden="true" /> : <Maximize2 aria-hidden="true" />}</Button>
            <Button type="button" variant="outline" size="icon" data-control-icon className="planning-canvas__zoom-step" aria-label="Уменьшить" title="Уменьшить" onClick={() => zoomFromCenter(0.8)}><ZoomOut aria-hidden="true" /></Button>
          </ControlBar>
          <ControlBar className="planning-canvas__history" aria-label="История изменений">
            <Button type="button" variant="outline" size="icon" data-control-icon disabled={!pastCount} aria-label="Отменить" title="Отменить (⌘Z)" onClick={undo}><Undo2 aria-hidden="true" /></Button>
            <Button type="button" variant="outline" size="icon" data-control-icon disabled={!futureCount} aria-label="Повторить" title="Повторить (⇧⌘Z)" onClick={redo}><Redo2 aria-hidden="true" /></Button>
          </ControlBar>
        </div>

        {showMiniMap && <MiniMap nodes={canvas.nodes} viewport={viewport} size={surfaceSize} onCenter={centerOn} />}
        {syncProblem && <Alert variant={sync.status === "error" ? "destructive" : "default"} className="planning-canvas__sync" data-canvas-sync-state={sync.status}>
          <AlertTitle>{saveLabel}</AlertTitle>
          <AlertDescription>{sync.status === "conflict" ? "Выберите, какую версию сохранить." : sync.message}</AlertDescription>
          <div className="planning-canvas__sync-actions">
            <PageActionButton ref={resolveButtonRef} type="button" variant="outline" onClick={sync.status === "conflict" ? () => setConflictOpen(true) : sync.retry}>
              {sync.status === "conflict" ? "Выбрать версию" : "Повторить синхронизацию"}
            </PageActionButton>
          </div>
        </Alert>}
        {connectingFrom && <p className="planning-canvas__hint" role="status">
          {connectingFrom === "pick" ? "Выберите первую карточку" : "Выберите вторую карточку"}
        </p>}
        <ControlBar className="planning-canvas__create" aria-label="Добавление на холст">
          <Button type="button" variant="default" size="icon" data-control-icon aria-label="Добавить идею" title="Карточка (N)" onClick={() => addNode("idea")}><SquarePen aria-hidden="true" /></Button>
          <Button type="button" variant="outline" size="icon" data-control-icon aria-label="Добавить стикер" title="Стикер (S)" onClick={() => addNode("sticky")}><StickyNote aria-hidden="true" /></Button>
          <Button type="button" variant="outline" size="icon" data-control-icon aria-label="Добавить текст" title="Текст (T)" onClick={() => addNode("text")}><Type aria-hidden="true" /></Button>
          <Button type="button" variant={connectingFrom ? "default" : "outline"} size="icon" data-control-icon aria-pressed={Boolean(connectingFrom)}
            aria-label="Соединить узлы" title="Связь (L)" onClick={() => setConnectingFrom(current => current ? null : selectedNodes[0] || "pick")}><Link2 aria-hidden="true" /></Button>
        </ControlBar>
      </div>
    </div>
    <AlertDialog open={clearConfirm} onOpenChange={setClearConfirm}>
      <AlertDialogContent className="rollapp-body">
        <AlertDialogHeader><AlertDialogTitle>Очистить весь холст?</AlertDialogTitle><AlertDialogDescription>Все узлы и связи исчезнут. Сразу после очистки действие можно отменить.</AlertDialogDescription></AlertDialogHeader>
        <AlertDialogFooter><AlertDialogCancel>Отмена</AlertDialogCancel><AlertDialogAction variant="destructive" onClick={clearCanvas}>Очистить</AlertDialogAction></AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
    <AlertDialog open={conflictOpen} onOpenChange={setConflictOpen}>
      <AlertDialogContent className="rollapp-body" finalFocus={() => resolveButtonRef.current || menuRef.current}>
        <AlertDialogHeader>
          <AlertDialogTitle>Какую версию холста оставить?</AlertDialogTitle>
          <AlertDialogDescription>{sync.localConflict
            ? "В этом браузере остался предыдущий холст, а в аккаунте уже есть другая версия. Можно скачать текущий холст в JSON перед выбором."
            : "Холст изменился на другом устройстве. Можно скачать текущую версию в JSON перед выбором."}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter className="flex-wrap">
          <Button type="button" variant="outline" onClick={() => downloadCanvas(canvas)}>Скачать JSON</Button>
          <AlertDialogCancel>Отмена</AlertDialogCancel>
          <AlertDialogAction variant="outline" onClick={() => resolveSync("account")}>Открыть из аккаунта</AlertDialogAction>
          <AlertDialogAction onClick={() => resolveSync("local")}>Сохранить этот холст</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </>;
}
