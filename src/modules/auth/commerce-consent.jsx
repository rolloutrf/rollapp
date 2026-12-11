import { useState } from "react";
import { Navigate, useLocation } from "react-router-dom";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { LoadingScreen } from "../shell/page-feedback.jsx";
import { api } from "../runtime/api.js";
import { safeNextPath } from "./auth.js";
import { useSession } from "./session.jsx";

const rights = {
  "commerce:checkout": "Передавать корзину в магазин для оформления.",
  "commerce:orders": "Узнавать статус и сумму заказов из Алисы.",
  "commerce:cancel": "Отменять такие заказы после вашего подтверждения и возвращать роллы в кошелёк.",
};

export function CommerceConsent() {
  const { user, loading } = useSession();
  const { pathname, search } = useLocation();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (loading) return <LoadingScreen />;
  if (!user) return <Navigate to={`/login?next=${encodeURIComponent(safeNextPath(pathname + search))}`} replace />;
  const request = Object.fromEntries(new URLSearchParams(search));
  const scopes = [...new Set((request.scope ?? "commerce:checkout commerce:orders").split(" "))];
  const valid = window.self === window.top && request.client_id && request.code_challenge
    && scopes.every(scope => Object.hasOwn(rights, scope));
  async function respond(allow) {
    setBusy(true);
    try {
      const result = await api.post("/commerce/authorize", { request, allow });
      window.location.replace(result.redirect);
    } catch (failure) {
      setBusy(false);
      setError(failure.message);
    }
  }
  return <main className="auth-page rollapp-body">
    <section className="auth-panel">
      <div className="auth-form min-w-0 wrap-anywhere">
        <div className="typeset typeset-rollapp">
          <h1>Покупки через Алису</h1>
          {valid ? <>
            <p>Алиса AI просит доступ к магазину на один час для аккаунта @{user.username}.</p>
            <ul>{scopes.map(scope => <li key={scope}>{rights[scope]}</li>)}</ul>
            <p>Подтверждать оплату вы будете в Роллапп.</p>
          </> : <p>Начните подключение заново в Алисе и откройте ссылку в браузере.</p>}
        </div>
        {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
        {valid && <>
          <Button type="button" disabled={busy} onClick={() => respond(true)}>Разрешить</Button>
          <Button type="button" variant="outline" disabled={busy} onClick={() => respond(false)}>Отказать</Button>
        </>}
      </div>
    </section>
  </main>;
}
