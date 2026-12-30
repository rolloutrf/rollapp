import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Avatar } from "@/modules/profile/profile-avatar.jsx";
import { api } from "../runtime/api.js";
import { ContactMarkingBadge } from "./contact-marking.jsx";

export function ContactReview({ initial, query, onClose }) {
  const [cards, setCards] = useState(initial.contacts);
  const [pending, setPending] = useState([]);
  const [kept, setKept] = useState(0);
  const [deleted, setDeleted] = useState(0);
  const [more, setMore] = useState(initial.hasMore);
  const [error, setError] = useState("");
  const [offset, setOffset] = useState(0);
  const drag = useRef(null);
  const seen = useRef(new Set());
  const card = cards[0];
  const first = pending[0];
  const restore = item => {
    seen.current.delete(item.card.id);
    setCards(list => [item.card, ...list]);
    setPending(list => list.filter(entry => entry !== item));
    setOffset(0);
    drag.current = null;
  };

  // Serialize deletes so a page boundary never races a change to the server offset.
  useEffect(() => {
    if (!first) return;
    const timer = setTimeout(async () => {
      first.started = true;
      try {
        const result = await api.delete(`/contacts/${encodeURIComponent(first.card.id)}/permanent`);
        if (result?.permanentlyDeleted !== first.card.id) throw new Error("Удаление не подтверждено");
        setDeleted(n => n + 1);
        setPending(list => list.filter(entry => entry !== first));
      } catch {
        restore(first);
        setError("Удалить не удалось. Карточка возвращена.");
      }
    }, Math.max(0, first.until - Date.now()));
    return () => clearTimeout(timer);
  }, [first]);

  useEffect(() => {
    if (card || first || !more || error) return;
    const controller = new AbortController();
    async function nextPage() {
      // Only retained contacts still occupy positions in the sorted feed.
      let page = Math.floor(kept / initial.pageSize) + 1;
      while (!controller.signal.aborted) {
        const result = await api.get(`/contacts?${query}&page=${page++}`, { signal: controller.signal });
        if (controller.signal.aborted) return;
        const fresh = result.contacts.filter(c => !seen.current.has(c.id));
        if (fresh.length || !result.hasMore) {
          setCards(fresh);
          setMore(result.hasMore);
          return;
        }
      }
    }
    nextPage().catch(() => {
      if (!controller.signal.aborted) setError("Не удалось загрузить карточки");
    });
    return () => controller.abort();
  }, [card, first, more, kept, initial.pageSize, query, error]);

  function decide(remove) {
    drag.current = null;
    setOffset(0);
    if (!card || seen.current.has(card.id) || error) return;
    seen.current.add(card.id);
    if (remove) setPending(list => [...list, { card, until: Date.now() + 5000 }]);
    else setKept(n => n + 1);
    setCards(list => list.slice(1));
  }
  const close = () => { if (!first) onClose(deleted); };
  const last = pending.at(-1);
  return (
    <Dialog open onOpenChange={open => { if (!open) close(); }}>
      <DialogContent showCloseButton={false} className="rollapp-body not-typeset max-h-[90dvh] overflow-y-auto overflow-x-hidden rounded-3xl sm:max-w-md"
        onKeyDown={event => {
          if (!["ArrowLeft", "ArrowRight"].includes(event.key) || event.altKey || event.metaKey || event.ctrlKey) return;
          event.preventDefault();
          if (!event.repeat) decide(event.key === "ArrowLeft");
        }}>
        <div className="flex items-center justify-between gap-2">
          <div>
            <DialogTitle>Ревизия контактов</DialogTitle>
            <DialogDescription>Проверено {kept + deleted + pending.length} из {initial.total}</DialogDescription>
          </div>
          <Button variant="ghost" size="icon" className="rounded-full" aria-label="Закрыть ревизию" disabled={!!first} onClick={close}><X /></Button>
        </div>
        {card ? <>
          <div key={card.id} className="grid min-w-0 touch-pan-y cursor-grab select-none justify-items-center gap-2 rounded-3xl border bg-muted/40 p-4 text-center active:cursor-grabbing"
            style={{ transform: `translateX(${offset}px) rotate(${offset / 16}deg)`, transition: offset ? "none" : "transform 150ms" }}
            onPointerDown={e => {
              if (!e.isPrimary || e.button !== 0 || error) return;
              e.currentTarget.setPointerCapture(e.pointerId);
              drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY };
            }}
            onPointerMove={e => { if (drag.current?.id === e.pointerId) setOffset(e.clientX - drag.current.x); }}
            onLostPointerCapture={() => { drag.current = null; setOffset(0); }}
            onPointerUp={e => {
              const start = drag.current;
              if (start?.id !== e.pointerId) return;
              drag.current = null;
              setOffset(0);
              const dx = e.clientX - start.x;
              if (Math.abs(dx) >= 72 && Math.abs(dx) > Math.abs(e.clientY - start.y) * 1.5) decide(dx < 0);
            }}>
            <Avatar user={card} size="review" className="pointer-events-none !size-[min(42vw,28dvh,12rem)]" />
            <strong className="max-w-full wrap-anywhere text-xl">{card.name}</strong>
            <ContactMarkingBadge marking={card.marking} />
            <div className="max-w-full wrap-anywhere text-muted-foreground">{[card.company, card.role].filter(Boolean).join(" · ")}</div>
            <div className="text-caption">{offset <= -72 ? "Удалить" : offset >= 72 ? "Оставить" : "Свайп или стрелки клавиатуры"}</div>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button className="flex-1 rounded-full" disabled={!!error} variant="destructive" onClick={() => decide(true)}>Удалить</Button>
            <Button className="flex-1 rounded-full" disabled={!!error} onClick={() => decide(false)}>Оставить</Button>
          </div>
        </> : !error && <p role="status">{first ? "Завершаем удаление…" : more ? "Загружаем контакты…" : `Готово! Оставлено ${kept}, удалено ${deleted}.`}</p>}
        {last && <div className="grid gap-2" aria-live="polite">
          <span className="text-caption wrap-anywhere">К удалению ({pending.length}) · {last.card.name}</span>
          <Button variant="outline" className="rounded-full" onClick={() => { if (!last.started) restore(last); }}>Отменить удаление</Button>
        </div>}
        {error && <div role="alert">{error} <Button variant="outline" onClick={() => setError("")}>Продолжить</Button></div>}
        <div className="text-caption text-muted-foreground">Свайп влево через 5 секунд безвозвратно удаляет карточку из базы и графа Rollapp. Вправо — оставляет.</div>
      </DialogContent>
    </Dialog>
  );
}
