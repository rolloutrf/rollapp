import { useEffect, useId, useState } from "react";
import { api } from "@/modules/runtime/api.js";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { maxPlanningAttendees } from "../../../shared/modules/planning/planning-attendees.js";

export function TaskAttendeePicker({ value = [], attendees = [], onChange, disabled = false }) {
  const id = useId();
  const [search, setSearch] = useState("");
  const [result, setResult] = useState(null);
  const [known, setKnown] = useState(() => new Map(attendees.map((person) => [person.id, person])));
  const term = search.trim().replace(/^@/, "").toLocaleLowerCase("ru");

  useEffect(() => {
    if (term.length < 2) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const { people } = await api.get(`/people?search=${encodeURIComponent(term)}`);
        if (cancelled) return;
        setResult({ term, people });
        setKnown((current) => new Map([...current, ...people.map((person) => [person.id, person])]));
      } catch (error) {
        if (!cancelled) setResult({ term, error: error.message });
      }
    }, 250);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [term]);

  const current = result?.term === term ? result : null;
  const matches = (current?.people || []).filter((person) => !value.includes(person.id));
  const atLimit = value.length >= maxPlanningAttendees;
  return <Field>
    <FieldLabel htmlFor={`${id}-search`}>Участники календаря</FieldLabel>
    <FieldDescription>После сохранения встреча появится в основном календаре выбранных пользователей. Для приглашения нужна дата.</FieldDescription>
    {value.length > 0 && <div className="flex min-w-0 flex-col gap-2" role="group" aria-label="Приглашённые участники">
      {value.map((userId) => <div key={userId} className="flex min-w-0 items-center gap-2 rounded-xl bg-muted px-3">
        <span className="min-w-0 flex-1 break-words">{known.get(userId)?.name || "Недоступный пользователь"}{known.get(userId)?.username ? <small className="block text-muted-foreground">@{known.get(userId).username}</small> : null}</span>
        <Button type="button" variant="destructive" disabled={disabled} onClick={() => onChange(value.filter((item) => item !== userId))} aria-label={`Убрать участника ${known.get(userId)?.name || "Недоступный пользователь"}`}>Убрать</Button>
      </div>)}
    </div>}
    <Input id={`${id}-search`} value={search} disabled={disabled || atLimit} autoComplete="off" maxLength={80} placeholder="Имя или @username"
      onKeyDown={(event) => { if (event.key === "Enter" && !event.nativeEvent.isComposing) event.preventDefault(); }}
      onChange={(event) => { setSearch(event.target.value); setResult(null); }} />
    {atLimit && <FieldDescription>Можно добавить до {maxPlanningAttendees} участников.</FieldDescription>}
    {!atLimit && term.length >= 2 && <FieldDescription role="status">{!current ? "Ищем пользователей…" : current.error || (!matches.length ? "Никого не нашли" : "")}</FieldDescription>}
    {matches.length > 0 && <div className="flex min-w-0 flex-col gap-2" role="group" aria-label="Результаты поиска пользователей">
      {matches.slice(0, 8).map((person) => <Button key={person.id} type="button" variant="outline" className="h-auto min-h-12 justify-start whitespace-normal text-left" disabled={disabled || atLimit} onClick={() => {
        onChange([...value, person.id]);
        setSearch("");
        setResult(null);
      }}>
        <span className="min-w-0 break-words">{person.name} <small className="text-muted-foreground">@{person.username}</small></span>
      </Button>)}
    </div>}
  </Field>;
}

