import { useEffect, useRef, useState } from "react";
import { api } from "@/modules/runtime/api.js";
import { canvasContentSchema } from "../../../shared/modules/planning/planning-canvas-document.js";
import { normalizeCanvasDocument } from "./planning-canvas-model.js";

const refreshInterval = 20_000;
const loading = { board: null, epoch: 0, status: "loading" };

function content(value) {
  const { version, nodes, edges } = normalizeCanvasDocument(value);
  return { version, nodes, edges };
}

function sameBoard(a, b) {
  return JSON.stringify(content(a)) === JSON.stringify(content(b));
}

function readStorage(key) {
  try { return window.localStorage.getItem(key); } catch { return null; }
}

function removeIfUnchanged(key, value) {
  try {
    if (value !== null && window.localStorage.getItem(key) === value) window.localStorage.removeItem(key);
  } catch { /* Browser storage can be disabled. */ }
}

function readDraft(raw) {
  try {
    const value = JSON.parse(raw);
    if (!Number.isSafeInteger(value?.revision) || value.revision < 0) return null;
    const document = canvasContentSchema.safeParse(value.document);
    if (!document.success) return null;
    const sent = canvasContentSchema.safeParse(value.sent);
    return { revision: value.revision, document: document.data, sent: sent.success ? sent.data : undefined };
  } catch { return null; }
}

function conflictCopy(value) {
  return value?.code === "CANVAS_CONFLICT" ? value.canvas : null;
}

export function usePlanningCanvasSync(accountId, canvasId, interaction, { migrateLegacy = false } = {}) {
  const [state, setState] = useState(loading);
  const actions = useRef(null);

  useEffect(() => {
    const controller = new AbortController();
    const path = `/planning/canvas/${encodeURIComponent(canvasId)}`;
    const legacyKey = `rollapp:planning-canvas:v1:${accountId}`;
    const oldDraftKey = `rollapp:planning-canvas:pending:v1:${accountId}`;
    const draftKey = `rollapp:planning-canvas:pending:v2:${accountId}:${canvasId}`;
    let legacyRaw = migrateLegacy ? readStorage(legacyKey) : null;
    let legacy = null;
    try {
      const document = content(JSON.parse(legacyRaw));
      if (document.nodes.length) legacy = document;
    } catch { /* Preserve unrecognized legacy data. */ }
    let draftSourceKey = draftKey;
    let draftRaw = readStorage(draftKey);
    if (draftRaw === null && migrateLegacy) {
      draftRaw = readStorage(oldDraftKey);
      if (draftRaw !== null) draftSourceKey = oldDraftKey;
    }
    let draft = readDraft(draftRaw);
    let current = null;
    let conflict = null;
    let board = draft?.document ?? legacy;
    let epoch = 0;
    let running = false;
    let alive = true;

    const publish = (status, message) => {
      if (alive) setState({ board, epoch, status, message, pending: Boolean(draft || legacy), localConflict: Boolean(conflict?.legacy) });
    };
    const saveDraft = () => {
      try {
        if (draft) {
          draftRaw = JSON.stringify(draft);
          window.localStorage.setItem(draftKey, draftRaw);
          if (draftSourceKey !== draftKey) removeIfUnchanged(draftSourceKey, readStorage(draftSourceKey));
          draftSourceKey = draftKey;
        } else {
          removeIfUnchanged(draftKey, draftRaw);
          if (draftSourceKey !== draftKey) removeIfUnchanged(draftSourceKey, draftRaw);
          draftRaw = null;
          draftSourceKey = draftKey;
        }
      } catch { /* The open editor and JSON export remain available. */ }
    };
    const clearLegacy = () => {
      if (!legacy) return;
      removeIfUnchanged(legacyKey, legacyRaw);
      legacy = null;
      legacyRaw = null;
    };
    const adopt = (remote) => {
      current = remote;
      if (!board || !sameBoard(board, remote.document)) {
        board = remote.document;
        epoch += 1;
      }
    };
    const reconcile = (remote) => {
      current = remote;
      if (!draft) return;
      if (sameBoard(draft.document, remote.document) && remote.revision > 0) {
        draft = null;
        saveDraft();
        return;
      }
      if (remote.revision === draft.revision) return;
      // A request may have committed before the device received its response.
      if (remote.revision === draft.revision + 1 && draft.sent && sameBoard(draft.sent, remote.document)) {
        draft = { revision: remote.revision, document: draft.document };
        saveDraft();
        return;
      }
      conflict = { remote, legacy: false };
    };
    const initialize = (remote) => {
      if (draft) {
        reconcile(remote);
      } else if (legacy && remote.revision === 0) {
        current = remote;
        draft = { revision: 0, document: legacy };
        saveDraft();
      } else if (legacy && !sameBoard(legacy, remote.document)) {
        current = remote;
        conflict = { remote, legacy: true };
      } else {
        clearLegacy();
        adopt(remote);
      }
    };
    const requestOptions = () => ({
      accountId,
      signal: AbortSignal.any?.([controller.signal, AbortSignal.timeout(12_000)]) ?? controller.signal,
    });
    const sync = async ({ refresh = false } = {}) => {
      if (!alive || running || conflict || (current && !draft && (!refresh || interaction.current.active))) return;
      running = true;
      try {
        if (!current || !draft || draft.sent) {
          const { canvas } = await api.get(path, requestOptions());
          if (!alive) return;
          if (!current) initialize(canvas);
          else if (draft) reconcile(canvas);
          else if (!interaction.current.active) adopt(canvas);
        }
        while (draft && !conflict) {
          const { revision, document } = draft;
          draft = { revision, document, sent: document };
          saveDraft();
          publish("saving");
          try {
            const keepalive = new Blob([JSON.stringify(document)]).size < 60_000;
            const { canvas } = await api.patch(path, { revision, document }, {
              accountId, keepalive, signal: AbortSignal.timeout?.(12_000),
            });
            if (!alive) return;
            current = canvas;
            draft = draft.document === document ? null : { revision: canvas.revision, document: draft.document };
            saveDraft();
            clearLegacy();
          } catch (error) {
            if (!alive) return;
            const remote = conflictCopy(error.payload);
            if (!remote) throw error;
            reconcile(remote);
          }
        }
        if (conflict) publish("conflict");
        else {
          clearLegacy();
          publish("saved");
        }
      } catch (error) {
        publish("error", error.message);
      } finally {
        running = false;
      }
    };
    const commit = (value, send = true) => {
      if (!alive) return;
      const next = content(value);
      if (!current && !draft) {
        if (!legacy) return;
        board = legacy = next;
        try {
          legacyRaw = JSON.stringify(next);
          window.localStorage.setItem(legacyKey, legacyRaw);
        } catch { /* The open editor and JSON export remain available. */ }
        return;
      }
      if (sameBoard(next, draft?.document ?? current.document)) return;
      // Preserve the original revision and the request's snapshot while a write is in flight.
      draft = { revision: draft?.revision ?? current.revision, document: next, sent: draft?.sent };
      board = next;
      saveDraft();
      if (!conflict && send) {
        publish("saving");
        void sync();
      }
    };
    actions.current = {
      commit,
      retry: () => {
        publish(draft || legacy ? "saving" : current ? "saved" : "loading");
        void sync({ refresh: true });
      },
      resolve: (choice) => {
        if (!conflict) return;
        const { remote } = conflict;
        conflict = null;
        if (choice === "account") {
          draft = null;
          saveDraft();
          clearLegacy();
          adopt(remote);
          publish("saved");
          return;
        }
        draft = { revision: remote.revision, document: board };
        saveDraft();
        void sync();
      },
    };
    const refresh = () => {
      if (document.visibilityState === "visible") void sync({ refresh: true });
    };
    const preserveText = (send) => {
      const value = interaction.current.unsavedText?.();
      if (value) commit(value, send);
    };
    const onPageHide = () => preserveText(true);
    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden") onPageHide();
      else refresh();
    };
    if (board) publish("loading");
    void sync({ refresh: true });
    const timer = window.setInterval(refresh, refreshInterval);
    window.addEventListener("focus", refresh);
    window.addEventListener("online", refresh);
    window.addEventListener("pagehide", onPageHide);
    document.addEventListener("visibilitychange", onVisibilityChange, { signal: controller.signal });
    return () => {
      preserveText(false);
      alive = false;
      controller.abort();
      actions.current = null;
      window.clearInterval(timer);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("online", refresh);
      window.removeEventListener("pagehide", onPageHide);
    };
  }, [accountId, canvasId, interaction, migrateLegacy]);

  return {
    ...state,
    commit: value => actions.current?.commit(value),
    retry: () => actions.current?.retry(),
    resolve: choice => actions.current?.resolve(choice),
  };
}
