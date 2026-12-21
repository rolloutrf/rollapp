import { useCallback, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { api } from "../runtime/api.js";
import { loadRealityPeople } from "./reality-people.js";

const pending = { viewer: null, friends: [], loading: true, error: null };

function samePerson(a, b) {
  return a?.id === b?.id && a?.name === b?.name && a?.username === b?.username && a?.avatarUrl === b?.avatarUrl;
}

// Preserve identity on a successful recheck so focus does not rebuild the
// Three.js characters or restart their textures when nothing has changed.
function complete(current, result) {
  if (
    !current.loading &&
    !current.error &&
    samePerson(current.viewer, result.viewer) &&
    current.friends.length === result.friends.length &&
    current.friends.every((friend, index) => samePerson(friend, result.friends[index]))
  )
    return current;
  return { ...result, loading: false, error: null };
}

export function useRealityPeople() {
  const [people, setPeople] = useState(pending);
  const reload = useRef(null);
  const retry = useCallback(() => reload.current?.(), []);

  useEffect(() => {
    let request;
    let away = false;
    function suspend() {
      request?.abort();
      // Clear the rendered identities before the browser captures the page
      // for back/forward navigation. Never restore them from a cached list.
      flushSync(() => setPeople(pending));
    }
    async function refresh() {
      if (away || document.hidden) return;
      request?.abort();
      request = new AbortController();
      const { signal } = request;
      try {
        const result = await loadRealityPeople(api.get, signal, (id) => {
          // A normal focus recheck need not tear down a visible circle.
          // Drop the old account before loading any more pages for a new one.
          setPeople((current) => (current.viewer && current.viewer.id !== id ? pending : current));
        });
        if (!signal.aborted) setPeople((current) => complete(current, result));
      } catch {
        if (!signal.aborted) setPeople({ ...pending, loading: false, error: "Не удалось загрузить список друзей." });
      }
    }
    function visibility() {
      if (document.hidden) suspend();
      else refresh();
    }
    function hide() {
      away = true;
      suspend();
    }
    function show(event) {
      if (!away && !event.persisted) return;
      away = false;
      refresh();
    }
    reload.current = () => {
      setPeople(pending);
      refresh();
    };
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("pagehide", hide);
    window.addEventListener("pageshow", show);
    window.addEventListener("focus", refresh);
    queueMicrotask(() => { if (reload.current && !away) refresh(); });
    return () => {
      away = true;
      request?.abort();
      reload.current = null;
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("pagehide", hide);
      window.removeEventListener("pageshow", show);
      window.removeEventListener("focus", refresh);
    };
  }, []);

  return { ...people, retry };
}
