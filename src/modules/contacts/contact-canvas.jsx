import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown, Layers, Network, Pencil, Unlink, X } from "lucide-react";
import { FullscreenDialog } from "@/components/fullscreen-dialog";
import { ControlBar } from "@/components/control-bar";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { Avatar } from "../profile/profile-avatar.jsx";
import { api } from "../runtime/api.js";
import { useContactFeed } from "./use-contact-feed.js";
import { ContactBoard } from "./contact-board.jsx";
import "./contact-canvas.css";

const path = "/contacts/canvases";
const url = id => path + "/" + encodeURIComponent(id);

function Panel({ title, close, busy, error, children }) {
  return <Dialog open onOpenChange={open => { if (!open && !busy) close(); }}>
    <DialogContent showCloseButton={false} className="contact-panel rollapp-body">
      <div className="flex items-center justify-between gap-2">
        <DialogTitle className="min-w-0 break-words">{title}</DialogTitle>
        <ControlBar><Button size="icon" data-control-icon="" variant="outline" aria-label="Закрыть" disabled={busy} onClick={close}><X /></Button></ControlBar>
      </div>
      {error && <p role="alert" className="text-destructive">{error}</p>}
      {children}
    </DialogContent>
  </Dialog>;
}

function TitleForm({ title = "", busy, onSave }) {
  const [value, setValue] = useState(title);
  return <form className="grid gap-4" onSubmit={event => { event.preventDefault(); if (value.trim()) onSave(value.trim()); }}>
    <Input autoFocus placeholder="Например, команда проекта" aria-label="Название холста" maxLength={100} value={value}
      disabled={busy} onChange={event => setValue(event.target.value)} />
    <Button type="submit" disabled={busy || !value.trim()}>{title ? "Сохранить" : "Создать холст"}</Button>
  </form>;
}

export function CanvasLauncher({ current, onSelect, disabled }) {
  const [mode, setMode] = useState("");
  const [items, setItems] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  function open(next) { setMode(next); setError(""); }
  useEffect(() => {
    if (mode !== "list") return;
    const controller = new AbortController();
    const { signal } = controller;
    setItems(null);
    api.get(path, { signal }).then(({ canvases }) => { if (!signal.aborted) setItems(canvases); })
      .catch(err => { if (!signal.aborted) setError(err.message); });
    return () => controller.abort();
  }, [mode]);
  async function run(request) {
    if (busy) return;
    setBusy(true);
    try {
      const data = await request();
      if (!mounted.current) return;
      open("");
      onSelect(data);
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }
  return <ControlBar className="contact-launcher">
    <Button variant="outline" data-content-control="" className="min-w-0! max-w-full" aria-haspopup="dialog" disabled={disabled} onClick={() => open("list")}>
      <Layers /><span className="truncate">{current?.title || "Холсты"}</span><ChevronDown />
    </Button>
    {mode && <Panel title={mode === "create" ? "Новый холст" : "Холсты контактов"} close={() => open("")} busy={busy} error={error}>
      {mode === "create" ? <TitleForm busy={busy} onSave={title => run(() => api.post(path, { title }))} /> : <>
        <Button disabled={busy} onClick={() => open("create")}>Новый холст</Button>
        <Button data-content-control="" variant="ghost" className="justify-start" disabled={busy} onClick={() => { open(""); onSelect(null); }}>
          <Network />Общий граф{!current && <Check className="ml-auto" />}
        </Button>
        {!items && !error && <Spinner />}
        {items?.map(item => <Button key={item.id} data-content-control="" variant="ghost" className="min-w-0 justify-start" title={item.title}
          disabled={busy} onClick={() => run(() => api.get(url(item.id)))}>
          <Layers /><span className="truncate">{item.title}</span>{current?.id === item.id && <Check className="ml-auto" />}
        </Button>)}
      </>}
    </Panel>}
  </ControlBar>;
}

function ContactPicker({ placed, choose, busy }) {
  const [term, setTerm] = useState("");
  const [search, setSearch] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setSearch(term.trim()), 180);
    return () => clearTimeout(timer);
  }, [term]);
  const { data, loading, error, reload, loadMore, loadingMore } = useContactFeed(new URLSearchParams({ search, pageSize: "48" }).toString(), 0);
  return <>
    <Input type="search" autoFocus aria-label="Поиск контакта" placeholder="Имя или компания" maxLength={80} value={term} onChange={e => setTerm(e.target.value)} />
    {loading || search !== term.trim() ? <Spinner /> : error ? <>
      <p role="alert">{error.message}</p>
      <Button variant="outline" onClick={() => reload().catch(() => {})}>Повторить</Button>
    </> : <>
      {!data?.contacts.length && <p>Контакты не найдены</p>}
      {data?.contacts.map(person => <Button key={person.id} data-content-control="" variant="ghost" className="h-auto min-w-0 justify-start text-left"
        disabled={busy || placed.has(person.id)} onClick={() => choose(person)}>
        <Avatar user={person} size="sm" aria-hidden="true" />
        <span className="grid min-w-0"><span className="truncate">{person.name}</span>
          <span className="truncate text-caption text-muted-foreground">{[person.company, person.role].filter(Boolean).join(" · ")}</span>
        </span>
        {placed.has(person.id) && <Check className="ml-auto" aria-label="Уже на холсте" />}
      </Button>)}
      {data?.hasMore && <Button variant="outline" disabled={loadingMore} onClick={loadMore}>Загрузить ещё</Button>}
    </>}
  </>;
}

export function ContactCanvas({ initial, onSelect, onExit, exitFocus }) {
  const [canvas, setCanvas] = useState(initial.canvas);
  const [people, setPeople] = useState(() => new Map(initial.contacts.map(c => [c.id, c])));
  const [panel, setPanel] = useState(null);
  const [connecting, setConnecting] = useState(null);
  const [linkPreview, setLinkPreview] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pending = useRef(false);
  const { document, title, revision, id } = canvas;
  const { nodes, links } = document;
  const person = people.get(panel?.point);
  const connections = person ? links.filter(l => l.from === person.id || l.to === person.id) : [];
  const close = () => { setError(""); setPanel(null); };
  const confirm = (text, action) => setPanel({ title: "Подтвердите удаление", text, action });
  async function save(patch, added) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      if (!patch) {
        await api.delete(url(id), { revision });
        onSelect(null);
      } else {
        const updated = await api.patch(url(id), { revision, ...patch });
        setCanvas({ ...canvas, ...patch, revision: updated.revision });
        if (patch.document) setPeople(new Map(patch.document.nodes.map(n => [n.id, n.id === added?.id ? added : people.get(n.id)])));
        close();
      }
    } catch (err) { setError(err.message); }
    finally { pending.current = false; setBusy(false); setLinkPreview(null); }
  }
  function place(contact) {
    const previous = panel.replaceId;
    const replace = id => id === previous ? contact.id : id;
    const next = previous ? {
      nodes: nodes.map(n => ({ ...n, id: replace(n.id) })),
      links: links.map(l => ({ ...l, from: replace(l.from), to: replace(l.to) })),
    } : { nodes: [...nodes, { id: contact.id, ...panel.position }], links };
    return save({ document: next }, contact);
  }
  function removeLink(link) {
    const from = people.get(link.from).name, to = people.get(link.to).name;
    confirm(`Удалить связь между контактами «${from}» и «${to}»?`, () =>
      save({ document: { nodes, links: links.filter(l => l !== link) } }));
  }
  function select(point) {
    if (pending.current) return;
    setError("");
    if (connecting) return connect(connecting, point);
    setPanel({ title: people.get(point).name, point });
  }
  function connect(from, to) {
    if (pending.current) return;
    setConnecting(null);
    if (from === to || links.some(l => (l.from === from && l.to === to) || (l.to === from && l.from === to))) return;

    // Keep the existing wire format so saved canvases remain compatible.
    const link = { from, to, direction: "none", label: "", color: "amber" };
    const next = { nodes, links: [...links, link] };
    setLinkPreview(next);
    return save({ document: next });
  }
  const editTitle = () => setPanel({ title: "Настройки холста", rename: true });
  return <FullscreenDialog forceDark={false} busy={busy} onClose={connecting ? () => setConnecting(null) : onExit}
    finalFocus={exitFocus} aria-label={`Холст контактов «${title}»`}>
    <section className="fb-graph not-typeset rollapp-body" aria-label="Холст контактов">
      <ContactBoard document={linkPreview ?? document} people={people} busy={busy} connecting={connecting} onCancel={() => setConnecting(null)}
        onAdd={position => setPanel({ title: "Выберите контакт", position })} onSelect={select} onConnect={connect} onRemoveLink={removeLink}
        onMove={node => save({ document: { ...document, nodes: nodes.map(n => n.id === node.id ? node : n) } })}
        onExit={onExit}
        tools={<>
          <CanvasLauncher current={canvas} disabled={busy} onSelect={data => {
            if (data?.canvas.id === id) {
              setCanvas(data.canvas);
              setPeople(new Map(data.contacts.map(c => [c.id, c])));
              setError("");
              setConnecting(null);
            } else onSelect(data);
          }} />
          <Button size="icon" variant="outline" data-control-icon="" aria-label="Настройки холста" disabled={busy} onClick={editTitle}><Pencil /></Button>
        </>} />
      {!panel && (busy || error) && <div className="contact-board-message" role="status">{error || "Сохранение…"}</div>}
      {panel && <Panel title={panel.title} close={close} busy={busy} error={error}>
        {panel.rename && <>
          <TitleForm title={title} busy={busy} onSave={title => save({ title })} />
          <Button disabled={busy} variant="destructive" onClick={() => confirm("Холст и все его связи будут удалены. Карточки контактов сохранятся.", () => save(null))}>Удалить холст</Button>
        </>}
        {(panel.position || panel.replaceId) && <>
          {panel.replaceId && <p>Точка и её связи перейдут к выбранному контакту.</p>}
          <ContactPicker placed={people} busy={busy} choose={place} />
        </>}
        {person && <>
          <p className="text-muted-foreground break-words">{[person.company, person.role].filter(Boolean).join(" · ")}</p>
          {nodes.length === 1 && <p>Добавьте ещё один контакт, чтобы создать связь.</p>}
          {connections.length < nodes.length - 1 && <Button onClick={() => { close(); setConnecting(person.id); }}>Добавить связь</Button>}
          {connections.map(link => {
            const other = people.get(link.from === person.id ? link.to : link.from);
            return <div key={other.id} className="flex min-w-0 items-center gap-2">
              <span className="min-w-0 flex-1 truncate" title={other.name}>{other.name}</span>
              <Button variant="destructive" size="icon" aria-label={`Удалить связь с ${other.name}`}
                title="Удалить связь" onClick={() => removeLink(link)}><Unlink /></Button>
            </div>;
          })}
          <Button variant="outline" onClick={() => setPanel({ title: "Заменить контакт", replaceId: person.id })}>Заменить контакт</Button>
          <Button variant="destructive" onClick={() => confirm("Убрать точку и её связи с холста? Контакт сохранится в адресной книге.", () => save({
            document: { nodes: nodes.filter(n => n.id !== person.id), links: links.filter(l => l.from !== person.id && l.to !== person.id) },
          }))}>Убрать с холста</Button>
        </>}
        {panel.action && <><p className="break-words">{panel.text}</p><Button variant="destructive" disabled={busy} onClick={panel.action}>Удалить</Button></>}
      </Panel>}
    </section>
  </FullscreenDialog>;
}
