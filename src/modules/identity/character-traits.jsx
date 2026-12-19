import { AddFab } from "@/components/add-fab";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { X } from "lucide-react";
import { CareerContentError } from "@/modules/career/career-content.jsx";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { IdentityChecklistGroup } from "./identity-checklist.jsx";
import { Button } from "@/components/ui/button";
import { Drawer, DrawerClose, DrawerContent, DrawerFooter, DrawerSectionHeader } from "@/components/form-surface";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { PERSONAL_CHARACTER_TRAIT_GROUPS, PERSONAL_CHARACTER_TRAITS } from "@/modules/identity/personal-character-traits.js";
import { useSphereSharing } from "@/modules/access/sphere-sharing.jsx";
import { IdentitySelectionFeedback, useIdentitySelection } from "./identity-selection.jsx";

import "../../components/character-traits.css";

const EMPTY_CHARACTER_TRAITS = { selected: [], custom: [] };

function normalizeLegacyTrait(trait) {
  if (typeof trait === "string") return { label: trait.trim(), description: "" };
  if (!trait || typeof trait !== "object" || Array.isArray(trait)) return null;
  const label = typeof trait.title === "string" ? trait.title.trim() : "";
  const description = typeof trait.description === "string" ? trait.description.trim() : "";
  return label ? { label, description } : null;
}

function normalizeCharacterTraits(content) {
  if (Array.isArray(content)) {
    const traits = content.map(normalizeLegacyTrait).filter(Boolean);
    return {
      selected: traits.map((_, index) => `legacy:${index}`),
      custom: traits.map((trait, index) => ({ id: `legacy:${index}`, ...trait })),
    };
  }
  if (!content || typeof content !== "object") return EMPTY_CHARACTER_TRAITS;
  const selected = Array.isArray(content.selected)
    ? [...new Set(content.selected.filter((trait) => typeof trait === "string"))]
    : [];
  const custom = Array.isArray(content.custom)
    ? content.custom.filter((trait) => (
      trait && typeof trait === "object" && typeof trait.id === "string" && typeof trait.label === "string"
    )).map((trait) => ({
      id: trait.id,
      label: trait.label,
      description: typeof trait.description === "string" ? trait.description : "",
    }))
    : [];
  return { selected, custom };
}

function CharacterTraitDetails({ trait, readOnly, onClose, onSave }) {
  const fieldId = useId();
  const [label, setLabel] = useState(trait.label);
  const [description, setDescription] = useState(trait.description);
  const [busy, setBusy] = useState(false);
  const submitLock = useRef(false);
  const [error, setError] = useState("");
  const changeOpen = (open) => { if (!open && !submitLock.current) onClose(); };
  const submit = async (event) => {
    event.preventDefault();
    if (readOnly || submitLock.current || !label.trim()) return;
    submitLock.current = true;
    setBusy(true);
    setError("");
    try {
      await onSave({ label: label.trim().replace(/\s+/g, " "), description: description.trim() });
      onClose();
    } catch (cause) { setError(cause.message || "Не удалось сохранить черту"); }
    finally { submitLock.current = false; setBusy(false); }
  };
  return <Drawer open onOpenChange={changeOpen}>
    <DrawerContent className="rollapp-body app-drawer--form" aria-busy={busy}>
      <form className="flex min-h-0 min-w-0 flex-1 flex-col" onSubmit={submit}>
        <DrawerSectionHeader title="Детали черты"
          description="Название черты и то, как она проявляется в вашей жизни."
          endAction={<DrawerClose render={<Button variant="outline" size="icon" type="button" disabled={busy} />} aria-label="Закрыть детали черты"><X aria-hidden="true" /></DrawerClose>} />
        <div className="app-drawer-body flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4">
          {error && <Alert variant="destructive"><AlertTitle>Не удалось сохранить черту</AlertTitle><AlertDescription>{error}</AlertDescription></Alert>}
          <Field><FieldLabel htmlFor={`${fieldId}-label`}>Черта</FieldLabel><Input id={`${fieldId}-label`} maxLength={120} value={label} onChange={(event) => setLabel(event.target.value)} readOnly={readOnly} disabled={busy} required /></Field>
          <Field><FieldLabel htmlFor={`${fieldId}-description`}>Как эта черта проявляется у вас</FieldLabel><Textarea id={`${fieldId}-description`} rows={6} maxLength={20_000} value={description} onChange={(event) => setDescription(event.target.value)} readOnly={readOnly} disabled={busy} /></Field>
        </div>
        <DrawerFooter>
          {!readOnly && <Button type="submit" disabled={busy || !label.trim()} aria-busy={Boolean(busy) || undefined}>{busy ? "Сохраняем" : "Сохранить"}</Button>}
          <DrawerClose render={<Button variant="outline" type="button" disabled={busy} />}>{readOnly ? "Закрыть" : "Отмена"}</DrawerClose>
        </DrawerFooter>
      </form>
    </DrawerContent>
  </Drawer>;
}

export function CharacterTraits() {
  const { readOnly, owner } = useSphereSharing();
  const selection = useIdentitySelection("character", EMPTY_CHARACTER_TRAITS, normalizeCharacterTraits);
  const { document: characterContent, draft, change } = selection;
  const [addingCustom, setAddingCustom] = useState(false);
  const [customTrait, setCustomTrait] = useState("");
  const [details, setDetails] = useState(null);
  const [savingDetails, setSavingDetails] = useState(false);
  const editingDisabled = savingDetails || selection.disabled;

  useEffect(() => { setDetails(null); }, [characterContent.content, characterContent.loading, readOnly, owner?.id]);

  const selected = useMemo(() => new Set(draft.selected), [draft.selected]);
  const selectedCount = draft.selected.length;

  const toggle = (id, checked) => {
    change((current) => ({
      ...current,
      selected: checked ? [...new Set([...current.selected, id])] : current.selected.filter((trait) => trait !== id),
    }));
  };

  const addCustom = (event) => {
    event.preventDefault();
    if (editingDisabled) return;
    const label = customTrait.trim().replace(/\s+/g, " ");
    if (!label) return;
    setAddingCustom(false);
    const normalizedLabel = label.toLocaleLowerCase("ru-RU");
    const standardTrait = PERSONAL_CHARACTER_TRAITS.find((trait) => trait.label.toLocaleLowerCase("ru-RU") === normalizedLabel);
    if (standardTrait) {
      toggle(standardTrait.id, true);
    } else {
      const existing = draft.custom.find((trait) => trait.label.toLocaleLowerCase("ru-RU") === normalizedLabel);
      if (existing) {
        change((current) => ({
          selected: [...new Set([...current.selected, existing.id])],
          custom: current.custom,
        }));
      } else {
        const id = `custom:${crypto.randomUUID()}`;
        change((current) => ({
          selected: [...current.selected, id],
          custom: [...current.custom, { id, label, description: "" }],
        }));
      }
    }
    setCustomTrait("");
  };

  const saveDetails = async (changes) => {
    if (editingDisabled || selection.status !== "saved" || !details || details.source !== characterContent.content || details.owner !== owner?.id || !draft.custom.some((trait) => trait.id === details.trait.id)) throw new Error("Эта черта сейчас недоступна для редактирования.");
    const normalized = changes.label.toLocaleLowerCase("ru-RU");
    const renamed = normalized !== details.trait.label.trim().replace(/\s+/g, " ").toLocaleLowerCase("ru-RU");
    if (renamed && (draft.custom.some((trait) => trait.id !== details.trait.id && trait.label.toLocaleLowerCase("ru-RU") === normalized) || PERSONAL_CHARACTER_TRAITS.some((trait) => trait.label.toLocaleLowerCase("ru-RU") === normalized))) throw new Error("Черта с таким названием уже существует.");
    const next = { ...draft, custom: draft.custom.map((trait) => trait.id === details.trait.id ? { ...trait, ...changes } : trait) };
    setSavingDetails(true);
    try { await characterContent.save(next); }
    finally { setSavingDetails(false); }
  };

  const removeCustom = (id) => {
    change((current) => ({
      selected: current.selected.filter((trait) => trait !== id),
      custom: current.custom.filter((trait) => trait.id !== id),
    }));
  };

  const reset = () => {
    change((current) => ({ ...current, selected: [] }));
  };

  return (
    <div className="identity-checklist not-typeset rollapp-body page-stack page-stack--sections" aria-busy={characterContent.loading}>
      {!readOnly && <AddFab actions={[{ label: "Добавить черту характера", disabled: editingDisabled, onSelect: () => setAddingCustom(true) }]} />}
      <CareerContentError error={characterContent.error} onRetry={characterContent.retry} />
      <IdentitySelectionFeedback selection={selection} />

      <IdentityChecklistGroup id="custom-traits-title" title="Мои черты" items={draft.custom}
        selected={selected} disabled={editingDisabled} onToggle={toggle}
        onRemove={readOnly ? undefined : removeCustom} removeLabel="Удалить черту"
        onDetails={trait => setDetails({ trait, source: characterContent.content, owner: owner?.id })}
        detailsDisabled={savingDetails || characterContent.loading || Boolean(characterContent.error) || (!readOnly && selection.status !== "saved")} />
      {PERSONAL_CHARACTER_TRAIT_GROUPS.map(group => (
        <IdentityChecklistGroup key={group.id} id={`traits-${group.id}`} title={group.label} items={group.traits}
          selected={selected} disabled={editingDisabled} onToggle={toggle} />
      ))}

      {!readOnly && addingCustom && <Drawer open onOpenChange={open => {
        if (!open) { setAddingCustom(false); setCustomTrait("");  }
      }}>
        <DrawerContent className="rollapp-body app-drawer--form">
          <form className="flex min-h-0 flex-1 flex-col" onSubmit={addCustom}>
            <DrawerSectionHeader title="Добавить черту характера" description="Добавьте свою формулировку." />
            <div className="app-drawer-body flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4">
              <Input aria-label="Название" value={customTrait} onChange={event => setCustomTrait(event.target.value)} disabled={editingDisabled} required maxLength={120} />

            </div>
            <DrawerFooter><Button type="submit" disabled={editingDisabled || !customTrait.trim()}>Добавить</Button></DrawerFooter>
          </form>
        </DrawerContent>
      </Drawer>}

      {details && <CharacterTraitDetails key={details.trait.id} trait={details.trait} readOnly={readOnly} onClose={() => setDetails(null)} onSave={saveDetails} />}

      <footer className="flex flex-col items-start justify-between gap-4 border-t pt-6 sm:flex-row sm:items-center">
        <p className="m-0 max-w-(--layout-text-width) text-sm text-muted-foreground">Выберите качества, которые чаще всего проявляются в ваших решениях, общении и работе.</p>
        {!readOnly && <div className="flex flex-wrap gap-2">
          <Button variant="ghost" type="button" disabled={selectedCount === 0 || editingDisabled} onClick={reset}>Снять выбор</Button>
        </div>}
      </footer>
    </div>
  );
}
