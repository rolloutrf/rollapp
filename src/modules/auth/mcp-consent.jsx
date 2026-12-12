import { useEffect, useRef, useState } from "react";
import { Navigate, useLocation } from "react-router-dom";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { api } from "../runtime/api.js";
import { LoadingScreen } from "../shell/page-feedback.jsx";
import { safeNextPath } from "./auth.js";
import { McpPermissions } from "./mcp-permissions.jsx";
import { useSession } from "./session.jsx";

function ErrorMessage({ children }) {
  return <Alert variant="destructive"><AlertDescription>{children}</AlertDescription></Alert>;
}

export function McpConsent() {
  const { user, loading } = useSession();
  const { pathname, search } = useLocation();
  const next = safeNextPath(pathname + search, "");
  if (loading) return <LoadingScreen />;
  if (!next || window.self !== window.top) return <main className="auth-page rollapp-body">
    <div className="auth-panel"><ErrorMessage>Откройте подключение заново в клиенте.</ErrorMessage></div>
  </main>;
  if (!user) return <Navigate to={`/login?next=${encodeURIComponent(next)}`} replace />;
  return <ConsentForm key={user.id + search} user={user} search={search} />;
}

function ConsentForm({ user, search }) {
  const [client, setClient] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [write, setWrite] = useState(false);
  const [all, setAll] = useState(false);
  const active = useRef(false);

  useEffect(() => {
    active.current = true;
    let cancelled = false;
    api.post("/mcp/oauth/preview", { search }).then(
      result => { if (!cancelled) setClient(result.clientHost); },
      failure => { if (!cancelled) setError(failure.message); },
    );
    return () => { cancelled = true; active.current = false; };
  }, [search]);

  async function respond(allow) {
    if (busy) return;
    setError("");
    setBusy(true);
    try {
      const result = await api.post("/mcp/oauth/authorize", { search, accountId: user.id, allow, write, all });
      if (active.current) window.location.replace(result.redirect);
    } catch (failure) {
      setBusy(false);
      setError(failure.message);
    }
  }

  if (!client && !error) return <LoadingScreen />;
  return <main className="auth-page rollapp-body">
    <section className="auth-panel">
      <div className="auth-form min-w-0 wrap-anywhere">
        <div className="typeset typeset-rollapp">
          <h1>Доступ к Rollapp</h1>
          {client && <>
            <p><strong><bdi>{client}</bdi></strong> просит доступ к аккаунту @{user.username} на срок до 30 дней.</p>
            <p>Можно будет читать профиль, задачи, заметки, календарь, холсты и вишлист.</p>
          </>}
        </div>
        {client && <McpPermissions allowWrite={write} setAllowWrite={setWrite}
          allSections={all} setAllSections={setAll} busy={busy} />}
        {error && <ErrorMessage>{error}</ErrorMessage>}
        {client && <>
          <p className="text-xs text-muted-foreground">Подтвердите, только если сами начали подключение. Отключить приложение можно в профиле.</p>
          <Button type="button" disabled={busy} onClick={() => respond(true)}>Разрешить доступ</Button>
          <Button type="button" variant="outline" disabled={busy} onClick={() => respond(false)}>Отказать</Button>
        </>}
      </div>
    </section>
  </main>;
}
