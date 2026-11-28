import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronRight, NotebookText } from "lucide-react";
import { Drawer, DrawerBack, DrawerContent, DrawerFooter, DrawerSectionHeader } from "@/components/form-surface";
import { api } from "../runtime/api.js";
import { createLatestSaveQueue } from "../rich-documents/latest-save-queue.js";
import { MEDIA_NOTE_MAX_LENGTH, mediaNoteContent } from "../../../shared/modules/wishlist/media-note.js";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button as ShadcnButton } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "../shell/toast.jsx";

export function MediaNotesPanel({ wish }) {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [loading, setLoading] = useState(false);
  const [content, setContent] = useState("");
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [savedAt, setSavedAt] = useState(null);
  const contentRef = useRef(content);
  const triggerRef = useRef(null);
  const saveRequestRef = useRef(0);
  const saveQueue = useMemo(
    () => createLatestSaveQueue((draft) => api.patch(`/wishes/${wish.id}/media-note`, { content: draft })),
    [wish.id],
  );

  useEffect(() => {
    setOpen(false);
    setLoaded(false);
    setLoading(false);
    setContent("");
    contentRef.current = "";
    setDirty(false);
    setSaving(false);
    setLoadError("");
    setSavedAt(null);
    saveRequestRef.current += 1;
    return () => { saveRequestRef.current += 1; };
  }, [wish.id]);

  const loadNote = useCallback(async () => {
    if (loaded || loading) return;
    setLoading(true);
    setLoadError("");
    try {
      const result = await api.get(`/wishes/${wish.id}/media-note`);
      const noteContent = mediaNoteContent(result.note);
      setContent(noteContent);
      contentRef.current = noteContent;
      setSavedAt(result.note?.updatedAt || null);
      setLoaded(true);
    } catch (error) {
      setLoadError(error.message);
    } finally {
      setLoading(false);
    }
  }, [loaded, loading, wish.id]);

  const saveNote = useCallback(async (candidate = contentRef.current, { announce = false } = {}) => {
    if (!loaded) return false;
    const requestId = saveRequestRef.current + 1;
    saveRequestRef.current = requestId;
    setSaving(true);
    try {
      const { value: savedDraft, result } = await saveQueue(candidate);
      if (requestId !== saveRequestRef.current) return false;
      setSavedAt(result.note?.updatedAt || new Date().toISOString());
      if (contentRef.current === savedDraft) setDirty(false);
      if (announce) toast("Конспект сохранён");
      return true;
    } catch (error) {
      if (requestId === saveRequestRef.current) {
        setDirty(true);
        toast(error.message, "error");
      }
      return false;
    } finally {
      if (requestId === saveRequestRef.current) setSaving(false);
    }
  }, [loaded, saveQueue, toast]);

  useEffect(() => {
    if (!loaded || !dirty) return undefined;
    const timeoutId = window.setTimeout(() => saveNote(), 800);
    return () => window.clearTimeout(timeoutId);
  }, [content, dirty, loaded, saveNote]);

  const openNote = () => {
    setOpen(true);
    void loadNote();
  };
  const updateContent = (value) => {
    contentRef.current = value;
    setContent(value);
    setDirty(true);
  };
  const hasContent = Boolean(content.trim());
  const saveStatus = saving
    ? "Сохраняем…"
    : dirty
      ? "Есть изменения"
      : savedAt
        ? "Сохранено"
        : hasContent
          ? "Есть записи"
          : "Личный конспект";

  return <>
    <section className="mx-auto w-full max-w-(--layout-compact-width) overflow-hidden rounded-2xl border bg-card" aria-label="Конспект медиа-айтема">
      <ShadcnButton ref={triggerRef} data-content-control="" type="button" variant="ghost" className="h-auto min-h-16 w-full justify-start gap-3 rounded-none px-4 py-3 text-left" aria-haspopup="dialog" onClick={openNote}>
        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-muted text-muted-foreground"><NotebookText className="size-5" /></span>
        <span className="min-w-0 flex-1">
          <strong className="block text-base font-semibold">Конспект</strong>
          <small className="block truncate text-sm text-muted-foreground">{saveStatus}</small>
        </span>
        <ChevronRight className="size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
      </ShadcnButton>
    </section>
    <Drawer open={open} onOpenChange={(nextOpen) => { setOpen(nextOpen); if (nextOpen) void loadNote(); }}>
      <DrawerContent className="rollapp-body app-drawer--form" finalFocus={() => triggerRef.current}>
        <DrawerSectionHeader title="Конспект" description="Один личный документ для всех заметок по материалу." startAction={<DrawerBack disabled={saving} />} />
        <div className="app-drawer-body flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4">
          {loading && <div className="flex min-h-28 items-center justify-center gap-2 text-muted-foreground"><Spinner /> Загружаем конспект…</div>}
          {!loading && loadError && <Alert variant="destructive"><AlertTitle>Не удалось открыть конспект</AlertTitle><AlertDescription className="grid gap-3">{loadError}<ShadcnButton variant="outline" onClick={loadNote}>Повторить</ShadcnButton></AlertDescription></Alert>}
          {!loading && loaded && <>
            <Textarea
              className="min-h-72 flex-1 resize-y"
              rows={16}
              maxLength={MEDIA_NOTE_MAX_LENGTH}
              value={content}
              aria-label="Текст конспекта"
              placeholder="Записывайте мысли, выводы, цитаты и то, что хотите применить"
              onChange={(event) => updateContent(event.target.value)}
              onBlur={() => dirty && saveNote()}
            />
            <small className="text-muted-foreground">Конспект виден только вам</small>
          </>}
        </div>
        <DrawerFooter onBack={() => setOpen(false)}>
          <ShadcnButton type="button" disabled={!loaded || !dirty || saving} aria-busy={saving || undefined} onClick={() => saveNote(contentRef.current, { announce: true })}>{saving ? "Сохраняем…" : "Сохранить"}</ShadcnButton>
        </DrawerFooter>
      </DrawerContent>
    </Drawer>
  </>;
}
