import { LinkMenu, useEntityLinks, useGraphLinks } from "../planning/entity-links.jsx";
import { linkLabels } from "../../../shared/modules/planning/entity-links.js";
import { api } from "../runtime/api.js";
import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft } from "lucide-react";
import { ControlBar } from "@/components/control-bar";
import { FullscreenDialog } from "@/components/fullscreen-dialog";
import { Button } from "@/components/ui/button";
import { useIsMobile } from "@/hooks/use-mobile";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { isGeneralList } from "../categories/list-navigation.js";
import { SPACES, listSpace, wishBelongsToSpace, wishSpaceId } from "../categories/wish-spaces.jsx";
import { ContactFbGraphCanvas } from "../contacts/contact-fb-graph.jsx";
import { friendBranches, layoutWishGraph, linkedBranches, wishBranches, wishGraphStatus } from "./wish-graph.js";
import { wishCardImageSources } from "./wish-preview.jsx";

const spaceLabels = { all: "Все пространства", ...Object.fromEntries(SPACES.map(({ id, label }) => [id, label])) };
const audiences = { mine: "Только мои", friends: "Мои и друзей" };
const noFriends = [];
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
    const { x, y, radius } = screen(node);
    if (x < 0 || x > width || y < insets.top || y > height - insets.bottom) continue;
    occupied.push({ x, y, half: radius + 2, height: radius + 2 });
  }
  for (const node of nodes) {
    const { x: cx, y: cy, radius } = screen(node);
    if (cx < 0 || cx > width || cy < insets.top || cy > height - insets.bottom) continue;
    if (!focus && ((node.wish && radius < 3) || (node.unsorted && radius < 8))) continue;
    const name = node.name.length > 22 ? node.name.slice(0, 21) + "…" : node.name;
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
  ctx.restore();
}

export function WishGraph({ owner, onOpen, onClose, suspended, view = {}, lists, wishes, groups, generalList, shared }) {
  const links = useEntityLinks();
  const connections = useGraphLinks(owner.id);
  const header = useRef(null);
  const camera = useRef({ offset: { x: 0, y: 0 }, scale: 1, autoFit: true, focusRequest: view.focus, ...view.camera });
  const [focus, setFocus] = useState(view.focus || null);
  const [search, setSearch] = useState(view.search || "");
  const [spaceFilter, setSpaceFilter] = useState(view.spaceFilter || "all");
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
  const mobile = useIsMobile();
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
  const graph = useMemo(() => {
    const result = layoutWishGraph(owner.name, ...linkedBranches(branches, connections, query, status !== "all" || spaceFilter !== "all"));
    result.loadThumbnails = loadWishThumbnails;
    const profile = result.byId.get(result.centerId);
    profile.photoRadius = profile.r;
    profile.photoUrl = owner.avatarUrl || owner.avatar_url;
    for (const node of result.nodes) {
      if (node.friend) {
        node.photoUrl = node.friend.avatarUrl;
        node.photoRadius = node.r;
      }
      if (!node.wish) continue;
      const { src, fallbackSrc } = wishCardImageSources(node.wish);
      node.photoUrl = src || fallbackSrc;
      node.fallbackPhotoUrl = fallbackSrc;
      if (node.photoUrl) node.photoRadius = node.r;
      else node.r = 5;
    }
    return result;
  }, [branches, connections, status, spaceFilter, query, owner.name, owner.avatarUrl, owner.avatar_url]);
  const select = node => {
    if (!node.wish) return node.entity && links?.open(node.entity);
    const { offset, scale, autoFit } = camera.current;
    onOpen(node.wish, { search, status, spaceFilter, audience, focus, camera: { offset: { ...offset }, scale, autoFit } });
  };
  const selectFocus = node => setFocus(node ? { id: node.id } : null);
  const matches = query ? graph.nodes.filter(node => node.name.toLocaleLowerCase("ru").includes(query)) : [];
  const filtered = Boolean(query) || status !== "all" || spaceFilter !== "all";
  const empty = !graph.nodes.some(node => node.wish || node.kind) && !graph.links.some(link => link.kind === "manual");
  const notice = connections?.error ? "Не удалось загрузить связи"
    : withFriends && !response ? "Загружаем желания друзей…"
    : response?.error ? "Не удалось загрузить желания друзей"
    : empty ? (filtered ? "Ничего не найдено" : "Пока нет желаний")
    : withFriends && !friends.length ? "У друзей пока нет доступных желаний" : null;
  const focusLabel = node => node.wish
    ? <Button type="button" variant="outline" className="min-h-12 max-w-full rounded-full bg-card dark:bg-card"
        onClick={() => select(node)} title={node.name}><span className="truncate">Открыть «{node.name}»{node.wish.graphOwner && ` · ${node.wish.graphOwner.name}`}</span></Button>
    : <span className="block truncate rounded-full bg-card px-4 py-2" role="status">{node.kind && linkLabels[node.kind] + " · "}{node.name}</span>;
  const renderFocus = node => node.entity && links ? <ControlBar className="flex min-w-0 max-w-full items-center gap-2">
    <div className="min-w-0">{focusLabel(node)}</div>
    <LinkMenu entity={node.entity} label={"Действия · " + node.name} />
  </ControlBar> : focusLabel(node);

  return <FullscreenDialog forceDark={false} suspended={suspended || links?.visible} onClose={onClose} aria-label="Граф желаний">
    <div className="fb-graph rollapp-body">
      <div ref={header} className="fb-graph__header flex-wrap">
        <div className="pointer-events-auto flex min-w-0 basis-full flex-wrap gap-2 lg:flex-nowrap">
          <ControlBar className="flex min-w-0 max-w-xl flex-1 items-center gap-2">
            <Button type="button" size="icon" data-control-icon="" variant="outline" aria-label="Вернуться к вишлисту" onClick={onClose}>
              <ArrowLeft aria-hidden="true" />
            </Button>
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
            {mobile ? (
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
            ) : Object.entries(statuses).map(([value, label]) => (
              <Button key={value} type="button" variant={status === value ? "default" : "outline"}
                className="rounded-full px-4" aria-pressed={status === value}
                onClick={() => changeStatus(value)}>{label}</Button>
            ))}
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
                <SelectValue />
              </SelectTrigger>
              <SelectContent align="end" alignItemWithTrigger={false}>
                {Object.entries(audiences).map(([value, label]) => (
                  <SelectItem key={value} value={value}>{label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </ControlBar>
        </div>
        {notice && <p role="status" className="rounded-xl bg-background p-2">{notice}</p>}
      </div>
      <ContactFbGraphCanvas graph={graph} stateRef={camera} headerRef={header} focus={focus}
        label={`Интерактивный граф желаний · ${spaceLabels[spaceFilter]}`} onFocus={selectFocus} onSelect={select}
        renderFocus={renderFocus} paintLabels={paintLabels} />
    </div>
  </FullscreenDialog>;
}
