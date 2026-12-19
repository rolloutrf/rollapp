import { Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";

export function IdentityChecklistGroup({ id, title, items, selected, disabled, onToggle, onRemove, removeLabel, onDetails, detailsDisabled }) {
  if (!items.length) return null;
  const count = items.filter(item => selected.has(item.id)).length;
  return (
    <section className="flex min-w-0 flex-col gap-2" aria-labelledby={id}>
      <div className="flex items-center justify-between gap-3">
        <h3 className="m-0 min-w-0 text-xl font-semibold" id={id}>{title}</h3>
        <Badge variant="outline" className="shrink-0"><span className="sr-only">Выбрано </span>{count} из {items.length}</Badge>
      </div>
      <ul role="list" aria-labelledby={id} className="flex min-w-0 flex-col divide-y">
        {items.map(item => {
          const labelId = `${id}-${item.id}`;
          const checkbox = <Checkbox checked={selected.has(item.id)} disabled={disabled} aria-label={item.label}
            aria-labelledby={labelId} aria-describedby={!onDetails && item.description ? `${labelId}-description` : undefined}
            onCheckedChange={checked => onToggle(item.id, checked)} />;
          return (
            <li key={item.id} className="flex min-w-0 items-center gap-3">
              {onDetails ? <>
                {checkbox}
                <Button variant="ghost" type="button" className="h-auto min-w-0 flex-1 justify-start whitespace-normal px-0 text-left"
                  disabled={detailsDisabled} aria-label={`Открыть детали черты «${item.label}»`} onClick={() => onDetails(item)}>
                  <strong id={labelId} className="min-w-0 wrap-anywhere font-medium">{item.label}</strong>
                </Button>
              </> : (
                <label className="flex min-h-12 min-w-0 flex-1 cursor-pointer items-center gap-3 py-3 has-disabled:cursor-default">
                  {checkbox}
                  <span className="flex min-w-0 flex-1 flex-col gap-1 wrap-anywhere">
                    <strong id={labelId} className="font-medium">{item.label}</strong>
                    {item.description && <span id={`${labelId}-description`} className="text-xs text-muted-foreground">{item.description}</span>}
                  </span>
                </label>
              )}
              {onRemove && <Button className="shrink-0" variant="destructive" size="icon" type="button"
                disabled={disabled} onClick={() => onRemove(item.id)} aria-label={`${removeLabel} «${item.label}»`}>
                <Trash2 aria-hidden="true" />
              </Button>}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
