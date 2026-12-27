import { useEffect, useId, useState } from "react";
import { X } from "lucide-react";
import { api } from "@/modules/runtime/api.js";
import { ControlBar } from "@/components/control-bar";
import { PageActionButton } from "@/components/page-action-button";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldLabel, FieldLegend, FieldSet } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { maxWishParticipants } from "../../../shared/modules/wishlist/wish-participants.js";

export function WishParticipantField({ participants, onChange, spaceLabel, disabled, open, onClose, searchRef, triggerRef }) {
  const id = useId();
  const [search, setSearch] = useState("");
  const [result, setResult] = useState(null);
  const term = search.trim().replace(/^@/, "").toLowerCase();

  useEffect(() => {
    if (!open || term.length < 2) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const { people } = await api.get(`/people?search=${encodeURIComponent(term)}`);
        if (!cancelled) setResult({ term, people });
      } catch (error) {
        if (!cancelled) setResult({ term, error: error.message });
      }
    }, 250);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [open, term]);

  const selectedIds = new Set(participants.map((person) => person.id));
  const currentResult = term.length >= 2 && result?.term === term ? result : null;
  const matches = currentResult?.people?.filter((person) => !selectedIds.has(person.id)) ?? [];
  matches.sort((a, b) => Number(b.username === term) - Number(a.username === term));
  const atLimit = participants.length >= maxWishParticipants;
  const searchOpen = open && !atLimit;

  function close() {
    onClose();
    setSearch("");
    setResult(null);
    triggerRef.current?.focus({ preventScroll: true });
  }
  if (!searchOpen && !participants.length) return null;
  return <FieldSet className="min-w-0 gap-3" disabled={disabled} aria-describedby={`${id}-description`}>
    <FieldLegend variant="label" className="mb-2">Совместное желание</FieldLegend>
    <FieldDescription id={`${id}-description`} className="nth-last-2:mt-0">
      После сохранения желание появится у участников в пространстве «{spaceLabel}».
    </FieldDescription>
    {participants.length > 0 && <ul className="grid gap-2" aria-label="Участники желания">
      {participants.map((person) => <li key={person.id} className="flex min-w-0 items-center gap-2 rounded-xl bg-muted px-3">
        <div className="min-w-0 flex-1">
          <span className="block break-words">{person.name}</span>
          <span className="block break-words text-xs text-muted-foreground">@{person.username}</span>
        </div>
        <ControlBar>
          <Button data-control-icon type="button" variant="destructive" size="icon" aria-label={`Убрать участника ${person.name}`} onClick={() => {
            onChange(participants.filter((item) => item.id !== person.id));
            (searchRef.current || triggerRef.current)?.focus({ preventScroll: true });
          }}>
            <X aria-hidden="true" />
          </Button>
        </ControlBar>
      </li>)}
    </ul>}
    {searchOpen && <Field id={id}>
      <FieldLabel htmlFor={`${id}-search`}>Имя или @username</FieldLabel>
      <Input ref={searchRef} id={`${id}-search`} value={search} autoComplete="off" maxLength={80}
        onKeyDown={(event) => { if (event.key === "Enter" && !event.nativeEvent.isComposing) event.preventDefault(); }}
        onChange={(event) => setSearch(event.target.value)} />
      {term.length >= 2 && <FieldDescription role="status">
        {!currentResult ? "Ищем пользователей…" : currentResult.error || (!matches.length ? "Никого не нашли" : "")}
      </FieldDescription>}
      {matches.length > 0 && <ul className="grid gap-2" aria-label="Результаты поиска">
        {matches.slice(0, 8).map((person) => <li key={person.id} className="min-w-0">
          <Button type="button" variant="outline" className="h-auto min-h-12 w-full min-w-0 justify-start whitespace-normal px-3 py-2 text-left" onClick={() => {
            onChange([...participants, person]);
            close();
          }}>
            <span className="min-w-0 break-words">{person.name} <span className="text-xs text-muted-foreground">@{person.username}</span></span>
          </Button>
        </li>)}
      </ul>}
      <PageActionButton type="button" variant="outline" className="self-start" onClick={close}>Закрыть поиск</PageActionButton>
    </Field>}
  </FieldSet>;
}
