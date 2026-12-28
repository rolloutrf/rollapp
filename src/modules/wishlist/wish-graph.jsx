import { LinkMenu, useEntityLinks, useGraphLinks } from "../planning/entity-links.jsx";
import { linkLabels, relationLabels, directedRelation } from "../../../shared/modules/planning/entity-links.js";
import { api } from "../runtime/api.js";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { GraphDiagnostics } from "./graph-diagnostics.jsx";
import {analysisIndex, analysisView, modes} from "./graph-analysis.js";
import {GraphAnalysisPanel} from "./graph-analysis-panel.jsx";
import { Network, Activity, ArrowLeft, ListFilter, Crosshair, Link2 } from "lucide-react";
import { ControlBar } from "@/components/control-bar";
import { FullscreenDialog } from "@/components/fullscreen-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuGroup, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { isGeneralList } from "../categories/list-navigation.js";
import { SPACES, listSpace, wishBelongsToSpace, wishSpaceId } from "../categories/wish-spaces.jsx";
import { ContactFbGraphCanvas } from "../contacts/contact-fb-graph.jsx";
import { entityColor, filterRelations, goalFocus, focusNeighborhood, filterGraphTypes, graphEntityKind, friendBranches, layoutWishGraph, linkedBranches, wishBranches, wishGraphStatus } from "./wish-graph.js";
import { wishCardImageSources } from "./wish-preview.jsx";

const spaceLabels = { all: "Все пространства", ...Object.fromEntries(SPACES.map(({ id, label }) => [id, label])) };
const audiences = { mine: "Только мои", friends: "Мои и друзей" };
const noFriends = [];
const depths = { 1: "1 уровень", 2: "2 уровня", 3: "3 уровня", all: "Все уровни" };
const statuses = { all: "Все", wanted: "Хочу", owned: "Есть", selling: "Продаю" };

// Limit simultaneous downloads and retain only small square crops. Like
// wish cards, these photos can come from shops without CORS support.
function loadWishThumbnails(nodes, publish) {
  const queue = new Map();
  for (const node of nodes) {
    if (!node.photoUrl) continue;
    if (!queue.has(node.photoUrl)) queue.set(node.photoUrl, []);
    queue.get(node.photoUrl).push(node);
  }
  const active = new Set();
  function next() {
    if (!queue.size) return;
    const [url, targets] = queue.entries().next().value;
    queue.delete(url);
    const image = new Image();
    active.add(image);
    image.referrerPolicy = "no-referrer";
    image.onload = () => {
      const side = Math.min(image.naturalWidth, image.naturalHeight);
      const tile = document.createElement("canvas");
      tile.width = tile.height = Math.min(192, side);
      tile.getContext("2d").drawImage(image, (image.naturalWidth - side) / 2,
        (image.naturalHeight - side) / 2, side, side, 0, 0, tile.width, tile.height);
      for (const node of targets) publish(node.id, tile);
      active.delete(image);
      next();
    };
    image.onerror = () => {
      active.delete(image);
      for (const node of targets) {
        const fallback = node.fallbackPhotoUrl;
        if (!fallback || fallback === url) continue;
        if (!queue.has(fallback)) queue.set(fallback, []);
        queue.get(fallback).push(node);
      }
      next();
    };
    image.src = url;
  }
  for (let i = 0; i < 6; i++) next();
  return () => {
    for (const image of active) {
      image.onload = image.onerror = null;
      image.removeAttribute("src");
    }
  };
}

// Labels stay at the caption size as the canvas zooms. Prioritize the focused
// neighborhood and omit overlapping labels until the user zooms closer.
function paintLabels(ctx, graph, camera, palette, focus) {
  const { width, height, offset, scale, insets } = camera;
  const occupied = [];
  const screen = node => ({
    x: width / 2 + offset.x + node.x * scale,
    y: height / 2 + offset.y + node.y * scale,
    radius: node.r * scale,
  });
  const nodes = focus && graph.byId.has(focus.id) ? [graph.byId.get(focus.id), ...graph.adjacency.get(focus.id).map(id => graph.byId.get(id))] : graph.nodes;
  ctx.save();
  ctx.font = palette.caption;
  ctx.fillStyle = palette.node;
  ctx.strokeStyle = palette.background;
  ctx.lineWidth = 4;
  ctx.lineJoin = "round";
  ctx.textAlign = "center";
  for (const node of nodes) {
    if (graph.highlight && !graph.highlight.nodes.has(node.id)) continue;
    const { x, y, radius } = screen(node);
    if (x < 0 || x > width || y < insets.top || y > height - insets.bottom) continue;
    occupied.push({ x, y, half: radius + 2, height: radius + 2 });
  }
  for (const node of nodes) {
    const { x: cx, y: cy, radius } = screen(node);
    if (cx < 0 || cx > width || cy < insets.top || cy > height - insets.bottom) continue;
    if (!focus && ((node.wish && radius < 3) || (node.unsorted && radius < 8))) continue;
    if (graph.highlight && !graph.highlight.nodes.has(node.id)) continue;
    const label=node.caption || node.name;
    const name = label.length > 28 ? label.slice(0, 27) + "…" : label;
    const half = ctx.measureText(name).width / 2 + 6;
    const below = cy + radius + 12;
    const above = cy - radius - 12;
    const aligned = Math.max(half, Math.min(width - half, cx));
    const candidates = [[aligned, below], [aligned, above]];
    if (node.isSpace) {
      const side = Math.sign(node.x);
      if (node.y < 0) candidates.reverse();
      for (const shift of [0.3, 0.6, 0.9]) {
        const x = cx - side * shift * half;
        candidates.push([x, below], [x, above]);
      }
      candidates.push([cx + side * (radius + half), cy], [cx - side * (radius + half), cy]);
      for (const shift of [0.3, 0.6, 0.9]) {
        const x = cx + side * shift * half;
        candidates.push([x, below], [x, above]);
      }
    }
    const position = candidates.find(([x, y]) =>
      x >= half && x <= width - half && y > insets.top + 8 && y < height - insets.bottom - 8 &&
      !occupied.some(box => Math.abs(box.y - y) < 8 + box.height && Math.abs(box.x - x) < half + box.half));
    if (!position) continue;
    const [x, center] = position;
    occupied.push({ x, y: center, half, height: 8 });
    const y = center + 5;
    ctx.strokeText(name, x, y);
    ctx.fillText(name, x, y);
  }
  // Draw in screen coordinates so arrows and text stay legible at any zoom.
  for (const edge of graph.links) {
    if (graph.highlight && (!graph.highlight.nodes.has(edge.source) || !graph.highlight.nodes.has(edge.target))) continue;
    if (!edge.relation || edge.relation === "related" || !Object.hasOwn(relationLabels,edge.relation)) continue;
    if (focus && edge.source !== focus.id && edge.target !== focus.id) continue;
    const a = screen(graph.byId.get(edge.source));
    const b = screen(graph.byId.get(edge.target));
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    const gap = length - a.radius - b.radius;
    if (gap < 12) continue;
    const dx = (b.x - a.x) / length, dy = (b.y - a.y) / length;
    ctx.fillStyle = palette.focus;
    const directed = directedRelation(edge.relation);
    if (directed) {
      const x = b.x - dx * (b.radius + 2), y = b.y - dy * (b.radius + 2);
      ctx.beginPath();
      ctx.moveTo(x,y);
      ctx.lineTo(x - 9*dx + 5*dy,y - 9*dy - 5*dx);
      ctx.lineTo(x - 9*dx - 5*dy,y - 9*dy + 5*dx);
      ctx.closePath();
      ctx.fill();
      occupied.push({x:x - dx*5, y:y - dy*5, half:6, height:6});
    }
    const label = relationLabels[edge.relation];
    ctx.fillStyle = edge.relation === "conflicts" ? "oklch(62% 0.22 25)" : palette.focus;
    const half = ctx.measureText(label).width / 2 + 5;
    // Prefer a caption beside the middle of the line. Crowded graphs reveal
    // additional captions when a node is focused or the user zooms in.
    let placed = false;
    for (const t of [0.5,0.35,0.65,0.22,0.78]) {
      const distance = a.radius + gap*t;
      for (const shift of [-12,12,0,-23,23,-half-8,half+8]) {
        const x = a.x + dx*distance - dy*shift;
        const y = a.y + dy*distance + dx*shift;
        if (x < half || x > width-half || y < insets.top+9 || y > height-insets.bottom-9) continue;
        if (occupied.some(box => Math.abs(box.y-y) < 9+box.height && Math.abs(box.x-x) < half+box.half)) continue;
        occupied.push({x,y,half,height:9});
        ctx.strokeText(label,x,y+5);
        ctx.fillText(label,x,y+5);
        placed = true;
        break;
      }
      if (placed) break;
    }
  }
  ctx.restore();
}

function GraphTypeFilter({ options, selected, onChange, relations, onRelations }) {
  const count = selected.length + relations.length;
  const active = count > 0;
  const summary = active ? [...selected.map(kind => linkLabels[kind]), ...relations.map(id => relationLabels[id])].join(", ") : "Все типы";
  return <DropdownMenu>
    <div className="relative shrink-0">
      <DropdownMenuTrigger aria-label="Типы сущностей и связей" aria-description={summary} title={"Типы сущностей и связей · " + summary}
        render={<Button type="button" size="icon" data-control-icon="" variant={active ? "default" : "outline"} />}>
        <ListFilter aria-hidden="true" />
      </DropdownMenuTrigger>
      {active && <Badge aria-hidden="true" variant="secondary" className="pointer-events-none absolute top-0 right-0 h-5 min-w-5 rounded-full px-1 text-caption">{count}</Badge>}
    </div>
    <DropdownMenuContent align="end" aria-label="Типы сущностей и связей" className="rollapp-body w-72 max-w-(--available-width)">
      <DropdownMenuGroup>
        <DropdownMenuLabel>Типы сущностей</DropdownMenuLabel>
        <DropdownMenuCheckboxItem checked={!selected.length} closeOnClick={false} onCheckedChange={() => onChange([])}>
          Все типы
        </DropdownMenuCheckboxItem>
        {options.map(kind => <DropdownMenuCheckboxItem key={kind} checked={selected.includes(kind)} closeOnClick={false}
          onCheckedChange={checked => onChange(checked ? [...selected, kind] : selected.filter(item => item !== kind))}>
          <span aria-hidden="true" className="size-3 shrink-0 rounded-full" style={{backgroundColor:entityColor(kind)}} />
          {linkLabels[kind]}
        </DropdownMenuCheckboxItem>)}
      </DropdownMenuGroup>
      <DropdownMenuSeparator />
      <DropdownMenuGroup>
        <DropdownMenuLabel>Типы связей</DropdownMenuLabel>
        <DropdownMenuCheckboxItem checked={!relations.length} closeOnClick={false} onCheckedChange={() => onRelations([])}>
          Все связи
        </DropdownMenuCheckboxItem>
        {Object.entries(relationLabels).map(([id,label]) => <DropdownMenuCheckboxItem key={id}
          checked={relations.includes(id)} closeOnClick={false}
          onCheckedChange={checked => onRelations(checked ? [...relations,id] : relations.filter(item => item !== id))}>
          {label}
        </DropdownMenuCheckboxItem>)}
      </DropdownMenuGroup>
    </DropdownMenuContent>
  </DropdownMenu>;
}

export function WishGraph({ owner, onOpen, onClose, suspended, view = {}, lists, wishes, groups, generalList, shared }) {
  const links = useEntityLinks();
  const [choice,setChoice]=useState(view.choice || {mode:"all"});
  const [analysis,setAnalysis]=useState(false);
  const [diagnostics,setDiagnostics] = useState(false);
  const connections = useGraphLinks(owner.id);
  const header = useRef(null);
  const camera = useRef({ offset: { x: 0, y: 0 }, scale: 1, autoFit: true, focusRequest: view.focus, ...view.camera });
  const [focus, setFocus] = useState(view.focus || null);
  const previousLinks = useRef(connections);
  useLayoutEffect(() => {
    // A new edge can move the entire focused branch outside the old viewport.
    if (previousLinks.current && connections !== previousLinks.current) {
      camera.current.autoFit = true;
      camera.current.focusRequest = null;
      setFocus(null);
    }
    previousLinks.current = connections;
  }, [connections]);
  const [search, setSearch] = useState(view.search || "");
  const [spaceFilter, setSpaceFilter] = useState(view.spaceFilter || "all");
  const [entityTypes, setEntityTypes] = useState(view.entityTypes || []);
  const [relations,setRelations] = useState(view.relations || []);
  const [center,setCenter] = useState(view.center || null);
  const [depth,setDepth] = useState(view.depth || "1");
  const [linkMode,setLinkMode] = useState(false);
  const linkAvailable = Boolean(links && !suspended && !links.visible);
  const [status, setStatus] = useState(view.status || "all");
  const [audience, setAudience] = useState(view.audience === "friends" ? "friends" : "mine");
  const [friendResult, setFriendResult] = useState(null);
  const withFriends = audience === "friends";
  useEffect(() => {
    if (!withFriends) return;
    const controller = new AbortController();
    const { signal } = controller;
    api.get("/wish-graph/friends", { signal, accountId: owner.id }).then(({ friends }) => {
      if (!signal.aborted) setFriendResult({ account: owner.id, friends });
    }).catch(() => {
      if (!signal.aborted) setFriendResult({ account: owner.id, error: true });
    });
    return () => controller.abort();
  }, [withFriends, owner.id]);
  const response = withFriends && friendResult?.account === owner.id ? friendResult : null;
  const friends = response?.friends || noFriends;
  const changeFilter = (current, setValue) => value => {
    if (!value || value === current) return;
    camera.current.autoFit = true;
    setFocus(null);
    setValue(value);
  };
  const changeStatus = changeFilter(status, setStatus);
  const query = search.trim().toLocaleLowerCase("ru");
  const branches = useMemo(() => {
    const sharedIds = new Set(shared?.map(wish => wish.id));
    const matchesStatus = wish => wishGraphStatus(wish) === status;
    const visible = status === "all" ? wishes : wishes.filter(matchesStatus);
    const visibleShared = status === "all" ? shared : shared?.filter(matchesStatus);
    const listsById = new Map(lists.map(list => [list.id, list]));
    const categories = lists.filter(list => !isGeneralList(list));
    return SPACES.filter(({ id }) => spaceFilter === "all" || id === spaceFilter).map(({ id, label }) => ({
      id: "space:" + id,
      title: label,
      children: [...wishBranches({
        space: id, generalList, groups,
        lists: categories.filter(list => listSpace(list) === id),
        wishes: visible.filter(wish => wishBelongsToSpace(wish, listsById, id)),
        shared: visibleShared?.filter(wish => wishSpaceId(wish) === id),
      }), ...friendBranches(friends, id, status, sharedIds)],
    })).map(space => status === "all" ? space : {
      ...space, children: space.children.filter(list => list.children.length),
    }).filter(space => status === "all" || space.children.length);
  }, [lists, wishes, groups, generalList, shared, status, spaceFilter, friends]);
  const typeOptions = useMemo(() => {
    const available = new Set(entityTypes);
    function collect(nodes) {
      for (const node of nodes) {
        available.add(graphEntityKind(node));
        if (node.children) collect(node.children);
      }
    }
    collect(branches);
    for (const item of connections?.entities || []) available.add(item.kind);
    return Object.keys(linkLabels).filter(kind => available.has(kind));
  }, [branches, connections, entityTypes]);
  const base = useMemo(() => {
    const [roots, edges] = linkedBranches(branches, connections, center ? "" : query, status !== "all" || spaceFilter !== "all");
    const tree = layoutWishGraph(owner.name, ...filterRelations(filterGraphTypes(roots, entityTypes), edges, relations));
    const spotlight = depth === "goal" && tree.byId.get(center)?.kind === "goal";
    const result = center && !spotlight ? focusNeighborhood(tree, center, depth === "all" ? Infinity : Number(depth)) : tree;
    if (spotlight) result.highlight = goalFocus(tree,center);
    const progress = new Map(connections?.entities?.map(item=>[item.key,item]));
    result.loadThumbnails = loadWishThumbnails;
    const profile = result.byId.get("owner");
    if (profile) {
      profile.photoRadius = profile.r;
      profile.photoUrl = owner.avatarUrl || owner.avatar_url;
    }
    for (const node of result.nodes) {
      const info = progress.get(node.entity);
      node.progress = info?.progress;
      node.updatedAt = info?.updatedAt;
      node.deadline = info?.deadline;
      node.archived = info?.archived;
      node.entityColor = entityColor(graphEntityKind(node));
      if (node.friend) {
        node.photoUrl = node.friend.avatarUrl;
        node.photoRadius = node.r;
      }
      if (!node.wish) continue;
      const { src, fallbackSrc } = wishCardImageSources(node.wish);
      node.photoUrl = src || fallbackSrc;
      node.fallbackPhotoUrl = fallbackSrc;
      if (node.photoUrl) node.photoRadius = node.r;
      else if (node.id !== center) node.r = 5;
    }
    return result;
  }, [branches, connections, entityTypes, relations, center, depth, status, spaceFilter, query, owner.name, owner.avatarUrl, owner.avatar_url]);
  const index=useMemo(()=>analysisIndex(base),[base]);
  const projected=useMemo(()=>analysisView(base,index,choice),[base,index,choice]);
  const graph=projected || base;
  const activeMode=choice.mode!=="all";
  function applyMode(next) {
    camera.current.autoFit=true;
    camera.current.focusRequest=null;
    setFocus(null);
    setLinkMode(false);
    setChoice(next);
    setAnalysis(false);
  }
  const select = node => {
    if (!node.wish) return node.entity && links?.open(node.entity);
    const { offset, scale, autoFit } = camera.current;
    onOpen(node.wish, { choice, search, status, spaceFilter, audience, entityTypes, relations, center, depth, focus, camera: { offset: { ...offset }, scale, autoFit } });
  };
  const selectFocus = node => setFocus(node ? { id: node.id } : null);
  const matches = query ? graph.nodes.filter(node => node.name.toLocaleLowerCase("ru").includes(query)) : [];
  const filtered = relations.length > 0 || entityTypes.length > 0 || Boolean(query) || status !== "all" || spaceFilter !== "all";
  const empty = center || relations.length || entityTypes.length ? !graph.nodes.some(graphEntityKind)
    : !graph.nodes.some(node => node.wish || node.kind) && !graph.links.some(link => link.kind === "manual");
  const notice = connections?.error ? "Не удалось загрузить связи"
    : !projected ? "Нет объектов для режима. Показан исходный граф." : withFriends && !response ? "Загружаем желания друзей…"
    : response?.error ? "Не удалось загрузить желания друзей"
    : center && !graph.byId.has(center) ? "Объект недоступен"
    : empty ? (filtered ? "Ничего не найдено" : "Пока нет желаний")
    : withFriends && !friends.length ? "У друзей пока нет доступных желаний" : null;
  const focusLabel = node => node.wish
    ? <Button type="button" variant="outline" className="min-h-12 max-w-full rounded-full bg-card dark:bg-card"
        onClick={() => select(node)} title={node.name}><span className="truncate">Открыть «{node.name}»{node.wish.graphOwner && ` · ${node.wish.graphOwner.name}`}</span></Button>
    : <span className="block truncate rounded-full bg-card px-4 py-2" role="status">{node.kind && linkLabels[node.kind] + " · "}{node.name}{node.progress != null && " · "+node.progress+"%"}{node.score != null && " · "+node.score+"/100"}</span>;
  const levels = graph.byId.get(center)?.kind === "goal" ? {...depths,goal:"Путь к цели"} : depths;
  function showCenter(id) {
    if (id) setDepth(graph.byId.get(id)?.kind === "goal" ? "goal" : "1");
    camera.current.autoFit = true;
    camera.current.focusRequest = null;
    setFocus(null);
    setLinkMode(false);
    setCenter(id);
  }
  const renderFocus = node => graphEntityKind(node) ? <ControlBar className="flex min-w-0 max-w-full items-center gap-2">
    <div className="min-w-0">{focusLabel(node)}</div>
    {!activeMode && node.id !== center && <Button type="button" data-control-icon size="icon" variant="outline" aria-label={"В фокус · " + node.name}
      title="Показать связи объекта" onClick={() => showCenter(node.id)}><Crosshair /></Button>}
    {node.entity && links && <LinkMenu entity={node.entity} label={"Действия · " + node.name} />}
  </ControlBar> : focusLabel(node);

  return <><FullscreenDialog forceDark={false} suspended={suspended || analysis || diagnostics || links?.visible} onClose={onClose} aria-label="Граф желаний">
    <div className="fb-graph rollapp-body">
      <div ref={header} className="fb-graph__header flex-wrap">
        {activeMode ? <div className="pointer-events-auto flex min-w-0 basis-full flex-col items-center gap-1">
          <ControlBar className="flex w-full min-w-0 items-center gap-2">
            <Button variant="outline" size="icon" data-control-icon aria-label="Вернуться к исходному графу" onClick={()=>applyMode({mode:"all"})}><ArrowLeft/></Button>
            <Button className="min-w-0 flex-1" variant="outline" aria-label="Режим графа" onClick={()=>setAnalysis(true)}>{modes[choice.mode]}</Button>
          </ControlBar>
          {projected?.legend && <span className="text-caption text-center">{projected.legend}</span>}
        </div> : center ? <ControlBar className="pointer-events-auto flex min-w-0 basis-full items-center gap-2">
          <Button type="button" data-control-icon size="icon" variant="outline" aria-label="Выйти из фокуса" onClick={() => showCenter(null)}><ArrowLeft /></Button>
          <span className="min-w-0 flex-1 truncate">{graph.byId.get(center)?.name || "Фокус"}{graph.byId.get(center)?.progress != null && " · "+graph.byId.get(center).progress+"%"}</span>
          <Select items={levels} value={depth} onValueChange={changeFilter(depth,setDepth)}>
            <SelectTrigger aria-label="Глубина связей" className="space-select shrink-0 bg-background dark:bg-background"><SelectValue /></SelectTrigger>
            <SelectContent alignItemWithTrigger={false}>
              {Object.entries(levels).map(([id,label]) => <SelectItem key={id} value={id}>{label}</SelectItem>)}
            </SelectContent>
          </Select>
        </ControlBar> : <div className="pointer-events-auto flex min-w-0 basis-full flex-wrap gap-2 lg:flex-nowrap">
          <ControlBar className="flex min-w-0 max-w-xl flex-1 items-center gap-2">
            <Button type="button" size="icon" data-control-icon="" variant="outline" aria-label="Вернуться к вишлисту" onClick={onClose}>
              <ArrowLeft aria-hidden="true" />
            </Button>
            <Button size="icon" variant="outline" data-control-icon aria-label="Режим графа" title="Режим графа" onClick={()=>setAnalysis(true)}><Network/></Button>
            <Input type="search" className="min-h-12 min-w-0 rounded-full bg-background dark:bg-background"
              aria-label="Поиск по графу" placeholder="Поиск" value={search}
              onKeyDown={event => {
                if (event.key !== "Enter" || event.nativeEvent.isComposing || !matches.length) return;
                if (matches[0].wish && focus?.id === matches[0].id) select(matches[0]);
                else selectFocus(matches[0]);
              }}
              onChange={event => {
                camera.current.autoFit = true;
                setFocus(null);
                setSearch(event.target.value);
              }} />
          </ControlBar>
          <ControlBar aria-label="Статус желания" className="flex shrink-0 gap-1">
            <Select items={statuses} value={status} onValueChange={changeStatus}>
              <SelectTrigger aria-label="Статус желания" className="rounded-full bg-background dark:bg-background">
                <SelectValue />
              </SelectTrigger>
              <SelectContent align="end" alignItemWithTrigger={false}>
                {Object.entries(statuses).map(([value, label]) => (
                  <SelectItem key={value} value={value}>{label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </ControlBar>
          <ControlBar className="flex min-w-0 basis-full items-center gap-2 lg:basis-auto">
            <Select items={spaceLabels} value={spaceFilter} onValueChange={changeFilter(spaceFilter, setSpaceFilter)}>
              <SelectTrigger aria-label="Пространство графа" className="space-select flex-1 bg-background lg:flex-none dark:bg-background">
                <SelectValue>
                  <span className="space-select__label" title={spaceLabels[spaceFilter]}>
                    {spaceFilter === "all" ? <>Все<span className="max-[420px]:hidden"> пространства</span></> : spaceLabels[spaceFilter]}
                  </span>
                </SelectValue>
              </SelectTrigger>
              <SelectContent align="start" alignItemWithTrigger={false}>
                {Object.entries(spaceLabels).map(([value, label]) => (
                  <SelectItem key={value} value={value}>{label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select items={audiences} value={audience} onValueChange={value => {
              if (!value || value === audience) return;
              setFriendResult(null);
              changeFilter(audience, setAudience)(value);
            }}>
              <SelectTrigger aria-label="Чьи желания" className="space-select shrink-0 bg-background dark:bg-background">
                <SelectValue>
                  <span className="max-[359px]:hidden">{audiences[audience]}</span>
                  <span className="min-[360px]:hidden">{withFriends ? "С друзьями" : "Мои"}</span>
                </SelectValue>
              </SelectTrigger>
              <SelectContent align="end" alignItemWithTrigger={false}>
                {Object.entries(audiences).map(([value, label]) => (
                  <SelectItem key={value} value={value}>{label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <GraphTypeFilter relations={relations} onRelations={changeFilter(relations,setRelations)} options={typeOptions} selected={entityTypes} onChange={changeFilter(entityTypes, setEntityTypes)} />
          </ControlBar>
        </div>}
        {linkMode && <p role="status" className="text-caption rounded-xl bg-background p-2">Перетащите один объект на другой</p>}
        {notice && <p role="status" className="rounded-xl bg-background p-2">{notice}</p>}
      </div>
      <ContactFbGraphCanvas graph={graph} highlight={graph.highlight} stateRef={camera} headerRef={header} focus={focus}
        label={`Интерактивный граф желаний · ${spaceLabels[spaceFilter]}`} onFocus={selectFocus} onSelect={select}
        linkAction={links && <ControlBar className="gap-2">
          <Button type="button" size="icon" variant="outline" data-control-icon aria-label="Диагностика графа" title="Диагностика графа" onClick={()=>setDiagnostics(true)}><Activity/></Button>
          <Button type="button" size="icon" data-control-icon variant={linkMode ? "default" : "outline"}
            aria-label="Связать перетаскиванием" title="Связать перетаскиванием" aria-pressed={linkMode}
            onClick={() => { setFocus(null); camera.current.autoFit = true; setLinkMode(!linkMode); }}><Link2 /></Button>
        </ControlBar>}
        onLinkDrop={linkMode && linkAvailable ? (source,target) => { setLinkMode(false); links.open(source,target); } : null}
        renderFocus={renderFocus} paintLabels={paintLabels} />
    </div>
  </FullscreenDialog>
  {analysis && <GraphAnalysisPanel index={index} initial={focus && index.nodes.has(focus.id) ? {mode:"impact",source:focus.id} : choice}
    close={()=>setAnalysis(false)} apply={applyMode}/>}
  {diagnostics && <GraphDiagnostics key={owner.id} accountId={owner.id} close={()=>setDiagnostics(false)} openLinks={key=>{setDiagnostics(false);links.open(key);}}/>}
  </>;
}
