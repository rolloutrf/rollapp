import { AddFab } from "@/components/add-fab";
import { useMemo, useState } from "react";
import { CareerContentError } from "@/modules/career/career-content.jsx";
import { IdentityChecklistGroup } from "./identity-checklist.jsx";
import { Button } from "@/components/ui/button";
import { Drawer, DrawerContent, DrawerFooter, DrawerSectionHeader } from "@/components/form-surface";
import { Input } from "@/components/ui/input";
import { PERSONAL_VALUE_GROUPS, PERSONAL_VALUES } from "@/modules/identity/personal-values.js";
import { useSphereSharing } from "@/modules/access/sphere-sharing.jsx";
import { IdentitySelectionFeedback, useIdentitySelection } from "./identity-selection.jsx";

const EMPTY_VALUES = { selected: [], custom: [] };

function normalizeValues(content) {
  if (!content || typeof content !== "object" || Array.isArray(content)) return EMPTY_VALUES;
  const selected = Array.isArray(content.selected)
    ? [...new Set(content.selected.filter((value) => typeof value === "string"))]
    : [];
  const custom = Array.isArray(content.custom)
    ? content.custom.filter((value) => (
      value && typeof value === "object" && typeof value.id === "string" && typeof value.label === "string"
    )).map((value) => ({
      id: value.id,
      label: value.label,
      description: typeof value.description === "string" ? value.description : "",
    }))
    : [];
  return { selected, custom };
}

export function Values() {
  const { readOnly } = useSphereSharing();
  const selection = useIdentitySelection("values", EMPTY_VALUES, normalizeValues);
  const { document: valuesContent, draft, change, disabled: editingDisabled } = selection;
  const [addingCustom, setAddingCustom] = useState(false);
  const [customValue, setCustomValue] = useState("");
  const [customDescription, setCustomDescription] = useState("");
  const selected = useMemo(() => new Set(draft.selected), [draft.selected]);

  const toggle = (id, checked) => {
    change((current) => ({
      ...current,
      selected: checked
        ? [...new Set([...current.selected, id])]
        : current.selected.filter((value) => value !== id),
    }));
  };

  const addCustom = (event) => {
    event.preventDefault();
    if (editingDisabled) return;
    const label = customValue.trim().replace(/\s+/g, " ");
    const description = customDescription.trim().replace(/\s+/g, " ");
    if (!label || !description) return;
    setAddingCustom(false);
    const normalizedLabel = label.toLocaleLowerCase("ru-RU");
    const standardValue = PERSONAL_VALUES.find((value) => value.label.toLocaleLowerCase("ru-RU") === normalizedLabel);
    if (standardValue) {
      toggle(standardValue.id, true);
      setCustomValue("");
      setCustomDescription("");
      return;
    }
    const existing = draft.custom.find((value) => value.label.toLocaleLowerCase("ru-RU") === normalizedLabel);
    if (existing) {
      change((current) => ({
        selected: [...new Set([...current.selected, existing.id])],
        custom: current.custom.map((value) => value.id === existing.id ? { ...value, description } : value),
      }));
      setCustomValue("");
      setCustomDescription("");
      return;
    }
    const id = `custom:${crypto.randomUUID()}`;
    change((current) => ({
      selected: [...current.selected, id],
      custom: [...current.custom, { id, label, description }],
    }));
    setCustomValue("");
    setCustomDescription("");
  };

  const removeCustom = (id) => {
    change((current) => ({
      selected: current.selected.filter((value) => value !== id),
      custom: current.custom.filter((value) => value.id !== id),
    }));
  };

  return (
    <div className="identity-checklist not-typeset rollapp-body page-stack page-stack--sections" aria-busy={valuesContent.loading}>
      {!readOnly && <AddFab actions={[{ label: "Добавить ценность", disabled: editingDisabled, onSelect: () => setAddingCustom(true) }]} />}
      <CareerContentError error={valuesContent.error} onRetry={valuesContent.retry} />
      <IdentitySelectionFeedback selection={selection} />

      <IdentityChecklistGroup id="custom-values-title" title="Мои ценности" items={draft.custom}
        selected={selected} disabled={editingDisabled} onToggle={toggle}
        onRemove={readOnly ? undefined : removeCustom} removeLabel="Удалить ценность" />
      {PERSONAL_VALUE_GROUPS.map(group => (
        <IdentityChecklistGroup key={group.id} id={`values-${group.id}`} title={group.label} items={group.values}
          selected={selected} disabled={editingDisabled} onToggle={toggle} />
      ))}

      {!readOnly && addingCustom && <Drawer open onOpenChange={open => {
        if (!open) { setAddingCustom(false); setCustomValue(""); setCustomDescription(""); }
      }}>
        <DrawerContent className="rollapp-body app-drawer--form">
          <form className="flex min-h-0 flex-1 flex-col" onSubmit={addCustom}>
            <DrawerSectionHeader title="Добавить ценность" description="Добавьте свою формулировку." />
            <div className="app-drawer-body flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4">
              <Input aria-label="Название" value={customValue} onChange={event => setCustomValue(event.target.value)} disabled={editingDisabled} required maxLength={80} />
              <Input aria-label="Описание" value={customDescription} onChange={event => setCustomDescription(event.target.value)} disabled={editingDisabled} required maxLength={240} />
            </div>
            <DrawerFooter><Button type="submit" disabled={editingDisabled || !customValue.trim() || !customDescription.trim()}>Добавить</Button></DrawerFooter>
          </form>
        </DrawerContent>
      </Drawer>}
    </div>
  );
}
