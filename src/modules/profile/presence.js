import { useEffect, useState } from "react";
import { api } from "../runtime/api.js";

export function usePresence(accountId, profileId) {
  const [active, setActive] = useState(null);
  useEffect(() => {
    if (!accountId) return;
    let timer;
    let pending;
    function stop() {
      clearTimeout(timer);
      pending?.abort();
      setActive(null);
    }
    async function poll() {
      if (document.hidden || !navigator.onLine) return;
      const request = new AbortController();
      pending = request;
      const options = { accountId, signal: AbortSignal.any?.([request.signal, AbortSignal.timeout(8000)]) ?? request.signal };
      try {
        const result = profileId
          ? await api.get("/presence/" + encodeURIComponent(profileId), options)
          : await api.post("/presence", {}, options);
        if (!request.signal.aborted) setActive(result.online ? { accountId, profileId } : null);
      } catch {
        if (!request.signal.aborted) setActive(null);
      } finally {
        if (!request.signal.aborted) timer = setTimeout(poll, 15000);
      }
    }
    function restart() {
      stop();
      void poll();
    }
    document.addEventListener("visibilitychange", restart);
    window.addEventListener("online", restart);
    window.addEventListener("offline", stop);
    window.addEventListener("pagehide", stop);
    window.addEventListener("pageshow", restart);
    void poll();
    return () => {
      stop();
      document.removeEventListener("visibilitychange", restart);
      window.removeEventListener("online", restart);
      window.removeEventListener("offline", stop);
      window.removeEventListener("pagehide", stop);
      window.removeEventListener("pageshow", restart);
    };
  }, [accountId, profileId]);
  return Boolean(accountId && active?.accountId === accountId && active.profileId === profileId);
}
