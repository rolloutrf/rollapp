import { createContext, useContext, useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowLeftRight, Ellipsis, Link2, Unlink, X } from "lucide-react";
import { useSession } from "../auth/session.jsx";
import { api } from "../runtime/api.js";
import { linkLabels, namedEntity, directedRelation, relationLabels } from "../../../shared/modules/planning/entity-links.js";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "../card/wish-action-menu.jsx";
import { Drawer, DrawerFooter, DrawerBody, DrawerClose, DrawerContent, DrawerSectionHeader } from "@/components/form-surface";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

const Context = createContext(null);
const path = "/planning/entity-links";
const types = { all: "Все типы", ...linkLabels };
export const useEntityLinks = () => useContext(Context);

export function EntityLinksProvider({children}) {
  const user = useSession()?.user;
  const [panel, setPanel] = useState(null);
  const [revision, setRevision] = useState(0);
  const visible = user?.id && panel?.account === user.id;
  const open = (key, target) => setPanel({key, target, account:user.id});
  return <Context.Provider value={user?.id ? {open, revision, visible} : null}>
    {children}
    {visible && <Picker key={panel.key} initial={panel.key} target={panel.target} accountId={user.id}
      changed={() => setRevision(r => r+1)} close={() => setPanel(null)} />}
  </Context.Provider>;
}

export function LinkItem({entity, disabled}) {
  const links = useEntityLinks();
  return links && entity ? <DropdownMenuItem className="min-h-12 gap-2" disabled={disabled} aria-haspopup="dialog"
    onClick={() => links.open(entity)}><Link2 aria-hidden="true" />Связать с…</DropdownMenuItem> : null;
}

export function LinkMenu({entity, disabled, children, label = "Действия с объектом"}) {
  const links = useEntityLinks();
  const [open,setOpen] = useState(false);
  if (!links && !children) return null;
  return <DropdownMenu mobileSheet open={open} onOpenChange={setOpen}>
    <DropdownMenuTrigger data-slot="button" aria-label={label} render={<Button type="button" size="icon" variant="outline" data-control-icon disabled={disabled} />}>
      <Ellipsis aria-hidden="true" />
    </DropdownMenuTrigger>
    <DropdownMenuContent aria-label={label} align="end" className="rollapp-body min-w-52">
      <LinkItem entity={entity} />
      {children}
    </DropdownMenuContent>
  </DropdownMenu>;
}

export function LinkedTileMenu({entity, trigger, onSettings}) {
  const opener = useRef(null);
  const [open,setOpen] = useState(false);
  return <DropdownMenu mobileSheet open={open} onOpenChange={setOpen}>
    <DropdownMenuTrigger ref={opener} render={trigger} />
    <DropdownMenuContent aria-label={trigger.props["aria-label"]} align="end" className="rollapp-body min-w-52">
      <DropdownMenuItem aria-haspopup="dialog" onClick={() => onSettings(opener.current)}>Настройки</DropdownMenuItem>
      <LinkItem entity={entity} />
    </DropdownMenuContent>
  </DropdownMenu>;
}

export function useGraphLinks(accountId) {
  const context = useEntityLinks();
  const revision = context?.revision;
  const [data,setData] = useState(null);
  useEffect(() => {
    if (!accountId || revision == null) return;
    // Keep requests tied to the signed-in account.
    const controller = new AbortController();
    api.get(path + "?graph=1", {accountId, signal:controller.signal})
      .then(result => { if (!controller.signal.aborted) setData({...result,accountId}); })
      .catch(() => { if (!controller.signal.aborted) setData({error:true,accountId}); });
    return () => controller.abort();
  }, [accountId, revision]);
  return context && data?.accountId === accountId ? data : null;
}

function RelationSelect({label, value, disabled, onChange}) {
  return <Select items={relationLabels} value={value} disabled={disabled}
    onValueChange={next => { if (next && next !== value) onChange(next); }}>
    <SelectTrigger aria-label={label} className="w-full min-w-0 flex-1"><SelectValue /></SelectTrigger>
    <SelectContent alignItemWithTrigger={false} className="min-w-60">
      {Object.entries(relationLabels).map(([id,title]) => <SelectItem key={id} value={id}>{title}</SelectItem>)}
    </SelectContent>
  </Select>;
}

function Picker({initial, target, accountId, changed, close}) {
  const [showPair,setShowPair] = useState(Boolean(target));
  const [stack,setStack] = useState([initial]);
  const [data,setData] = useState(null);
  const [query,setQuery] = useState("");
  const [relation,setRelation] = useState("related");
  const [kind,setKind] = useState("all");
  const [error,setError] = useState("");
  const [busy,setBusy] = useState(false);
  const [retry,setRetry] = useState(0);
  const [limit,setLimit] = useState(40);
  const source = stack.at(-1);
  useEffect(() => {
    const controller = new AbortController();
    api.get(path,{accountId,signal:controller.signal}).then(result => {
      if (!controller.signal.aborted) setData(result);
    }).catch(() => { if (!controller.signal.aborted) setError("Не удалось загрузить объекты"); });
    return () => controller.abort();
  },[accountId,retry]);
  const entities = new Map(data?.entities.map(item => [item.key,item]));
  const current = entities.get(source);
  const availableKinds = new Set(["all", "goal", "project", "value", "result", ...[...entities.values()].map(item => item.kind)]);
  const related = new Map();
  for (const edge of data?.edges || []) {
    if (edge.source === source) related.set(edge.target, edge);
    else if (edge.target === source) related.set(edge.source, edge);
  }
  const text = query.trim().toLocaleLowerCase("ru");
  const choices = [...entities.values()].filter(item => item.key !== source && !related.has(item.key)
    && (kind === "all" || kind === item.kind) && item.title.toLocaleLowerCase("ru").includes(text));
  const destination = showPair && entities.get(target);
  const custom = namedEntity(kind + ":" + query.trim());
  function move(next) {
    setStack(next);
    setQuery("");
    setKind("all");
    setRelation("related");
    setError("");
    setLimit(40);
  }
  async function toggle(item, linked, type = relation, reverse = false) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const edge = {
        source: reverse ? item.key : source,
        target: reverse ? source : item.key,
        relation: type,
      };
      await api.patch(path, {...edge,linked}, {accountId});
      const previous = related.get(item.key);
      const edges = data.edges.filter(e => e !== previous);
      if (linked) edges.push(edge);
      entities.set(item.key,item);
      setData({entities:[...entities.values()],edges});
      changed();
      if (showPair) close();
      if (linked && !previous) setQuery("");
    } catch (err) { setError(err.message || "Не удалось изменить связь"); }
    finally { setBusy(false); }
  }
  function row(item, linked) {
    const edge = related.get(item.key);
    const fixed = edge?.inherited;
    const type = edge?.relation || "related";
    const reverse = directedRelation(type) && edge.target === source;
    return <div key={item.key} className="flex min-w-0 flex-col gap-2">
      <div className="flex min-w-0 items-center gap-2">
        <Button type="button" variant="ghost" disabled={busy} data-content-control=""
          className="h-auto min-h-12 min-w-0 flex-1 flex-col items-start gap-0 px-3 py-2 text-left whitespace-normal"
          aria-label={(linked ? "Открыть связи" : "Связать с") + " «" + item.title + "»"}
          onClick={() => {
            if (!linked) return toggle(item,true);
            setShowPair(false);
            move([...stack,item.key]);
          }}>
          <span className="w-full wrap-anywhere">{item.title}</span>
          <span className="text-sm text-muted-foreground">{linkLabels[item.kind]}{fixed && " · Меняется в задаче"}</span>
        </Button>
        {linked && !fixed && <Button type="button" variant="outline" size="icon" disabled={busy}
          aria-label={"Убрать связь с «" + item.title + "»"} onClick={() => toggle(item,false)}><Unlink /></Button>}
      </div>
      {linked && !fixed && <>
        <div className="flex min-w-0 items-center gap-2">
          <RelationSelect label={"Тип связи с «" + item.title + "»"} value={type} disabled={busy}
            onChange={next => toggle(item,true,next,reverse && directedRelation(next))} />
          {directedRelation(type) && <Button type="button" size="icon" variant="outline" disabled={busy}
            aria-label="Поменять направление связи" title="Поменять направление связи"
            onClick={() => toggle(item,true,type,!reverse)}><ArrowLeftRight /></Button>}
        </div>
        {type !== "related" && <p className="text-caption wrap-anywhere text-muted-foreground" role="status">
          «{entities.get(edge.source).title}» {relationLabels[type].toLocaleLowerCase("ru")} «{entities.get(edge.target).title}»
        </p>}
      </>}
    </div>;
  }
  return <Drawer open mobileDrawer onOpenChange={open => { if (!open && !busy) close(); }}>
    <DrawerContent className="app-drawer--form rollapp-body">
      <DrawerSectionHeader title="Связать с…" description={current?.title || "Личные связи"}
        startAction={stack.length > 1 && <Button type="button" variant="outline" size="icon" aria-label="Назад" disabled={busy}
          onClick={() => move(stack.slice(0,-1))}><ArrowLeft /></Button>}
        endAction={<DrawerClose aria-label="Закрыть связи" render={<Button type="button" size="icon" variant="outline" disabled={busy} />}><X /></DrawerClose>} />
      <DrawerBody className="flex flex-col gap-3">
        {error && <p role="alert">{error}</p>}
        {!data && (error ? <Button onClick={() => { setError(""); setRetry(r => r+1); }}>Повторить</Button> : <p role="status">Загружаем объекты…</p>)}
        {data && !current && <p role="status">Объект больше недоступен</p>}
        {current && showPair && <>
          {!destination ? <p role="status">Второй объект больше недоступен</p> :
            related.has(target) ? <>
              <strong>Связь уже существует</strong>
              {row(destination,true)}
            </> : <>
              <p className="wrap-anywhere">{current.title} → {destination.title}</p>
              <span className="text-sm font-medium">Тип новой связи</span>
              <RelationSelect label="Тип новой связи" value={relation} disabled={busy} onChange={setRelation} />
            </>}
        </>}
        {current && !showPair && <>
          <p className="text-muted-foreground">Связи видны только вам. Изменения сохраняются сразу.</p>
          <span className="text-sm font-medium">Тип новой связи</span>
          <RelationSelect label="Тип новой связи" value={relation} disabled={busy} onChange={setRelation} />
          <Select items={types} value={kind} onValueChange={value => { if (value) { setKind(value); setLimit(40); } }}>
            <SelectTrigger className="w-full" aria-label="Тип объекта"><SelectValue /></SelectTrigger>
            <SelectContent alignItemWithTrigger={false}>{Object.entries(types).filter(([id]) => availableKinds.has(id)).map(([id,label]) =>
              <SelectItem key={id} value={id}>{label}</SelectItem>)}</SelectContent>
          </Select>
          <Input type="search" aria-label="Поиск объектов" placeholder={["goal","project","value","result"].includes(kind) ? "Найти или ввести название" : "Поиск по названию"}
            value={query} onChange={e => { setQuery(e.target.value); setLimit(40); }} />
          {["goal","project","value","result"].includes(kind) && query.trim() && !custom && <p role="status">Введите название до 100 символов</p>}
          {custom && !entities.has(custom.key) && ![...entities.values()].some(item => item.kind === kind && item.title === custom.title) && <Button disabled={busy} onClick={() => toggle(custom,true)}>Создать и связать</Button>}
          <strong role="status">Связано · {related.size}</strong>
          {[...related.keys()].map(key => row(entities.get(key),true))}
          <strong>Выберите объект</strong>
          {choices.slice(0,limit).map(item => row(item,false))}
          {!choices.length && !custom && <p>Нет подходящих объектов</p>}
          {choices.length > limit && <Button variant="outline" onClick={() => setLimit(limit+40)}>Показать ещё</Button>}
        </>}
      </DrawerBody>
      {current && destination && !related.has(target) && <DrawerFooter>
        <Button type="button" disabled={busy} onClick={() => toggle(destination,true)}>Связать</Button>
      </DrawerFooter>}
    </DrawerContent>
  </Drawer>;
}
