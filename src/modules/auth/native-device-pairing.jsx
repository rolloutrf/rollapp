import { useEffect, useId, useState } from "react";
import { api } from "../runtime/api.js";
import { DrawerFooter } from "@/components/form-surface";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { useIsMobile } from "@/hooks/use-mobile";

function pairingCode(value) {
  const normalized = String(value || "").toUpperCase().replace(/[^23456789ABCDEFGHJKMNPQRSTUVWXYZ]/g, "").slice(0, 12);
  return normalized.match(/.{1,4}/g)?.join("-") || "";
}

export function NativeDevicePairing({ disabled = false, onBusyChange }) {
  const inputId = useId();
  const Body = useIsMobile() ? "div" : ScrollArea;
  const [enabled, setEnabled] = useState(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [approved, setApproved] = useState(false);
  const canSubmit = enabled === true && !disabled && !busy && code.replaceAll("-", "").length === 12;

  useEffect(() => {
    let active = true;
    api.get("/auth/native-device/config")
      .then((result) => { if (active) setEnabled(result.enabled === true); })
      .catch(() => { if (active) setEnabled(false); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    onBusyChange?.(busy);
    return () => onBusyChange?.(false);
  }, [busy, onBusyChange]);

  const submit = async event => {
    event.preventDefault();
    if (!canSubmit) return;
    setBusy(true);
    setError("");
    setApproved(false);
    try {
      await api.post("/auth/native-device/approve", { code });
      setCode("");
      setApproved(true);
    } catch (requestError) {
      setError(requestError.message || "Не удалось подтвердить iPhone.");
    } finally {
      setBusy(false);
    }
  };

  return <form className="flex min-h-0 flex-1 flex-col" onSubmit={submit}>
    <Body className="min-h-0 w-full flex-1">
      <div className="grid gap-4 p-4">
        <header className="typeset typeset-rollapp">
          <h3>Подключить iPhone</h3>
          <p>Откройте Rollapp на iPhone и введите показанный там одноразовый код. Приложение не откроет браузер и не передаст пароль.</p>
        </header>
        {enabled === null && <p role="status" className="text-muted-foreground">Проверяем доступность подключения…</p>}
        {enabled === false && <Alert variant="destructive"><AlertDescription>Подключение нативного приложения пока не включено на сервере.</AlertDescription></Alert>}
        {approved && <Alert><AlertDescription>iPhone подтверждён. Приложение завершит вход автоматически.</AlertDescription></Alert>}
        {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
        <Field data-invalid={Boolean(error)}>
          <FieldLabel htmlFor={inputId}>Код с iPhone</FieldLabel>
          <Input
            id={inputId}
            required
            inputMode="text"
            autoCapitalize="characters"
            autoCorrect="off"
            spellCheck={false}
            placeholder="XXXX-XXXX-XXXX"
            value={code}
            disabled={disabled || busy || enabled !== true}
            aria-invalid={Boolean(error) || undefined}
            onChange={event => { setCode(pairingCode(event.target.value)); setError(""); setApproved(false); }}
          />
          <FieldDescription>Код действует десять минут и подходит только для одной попытки входа.</FieldDescription>
          {error && <FieldError>{error}</FieldError>}
        </Field>
      </div>
    </Body>
    <DrawerFooter>
      <Button type="submit" disabled={!canSubmit} aria-busy={busy || undefined}>
        Подтвердить iPhone
      </Button>
    </DrawerFooter>
  </form>;
}
