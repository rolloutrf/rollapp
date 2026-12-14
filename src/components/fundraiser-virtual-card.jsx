import { useEffect, useId, useRef, useState } from "react";
import { CreditCard } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { formatRolls } from "../../shared/modules/payments/rolls.js";
import { issueVirtualCard, purchaseWithVirtualCard } from "@/lib/virtual-card-emulator";

export function FundraiserVirtualCard({ fundraiser, ownerId, groupTitle, busy, financeAction, children }) {
  const [card, setCard] = useState(null);
  const [error, setError] = useState("");
  const [ready, setReady] = useState(false);
  const [merchant, setMerchant] = useState("");
  const [amount, setAmount] = useState("");
  const [intent, setIntent] = useState(null);
  const [success, setSuccess] = useState("");
  const locked = useRef(false);
  const id = useId();
  useEffect(() => {
    try {
      setCard(issueVirtualCard(sessionStorage, { ownerId, fundraiser, groupTitle, isOwner: true }));
      setReady(true);
      setError("");
    }
    catch {
      setReady(false);
      setError("Не удалось загрузить тестовую карту. Проверьте доступ к хранилищу браузера и перезагрузите страницу.");
    }
  }, [ownerId, fundraiser, groupTitle]);
  const run = action => {
    if (locked.current) return;
    locked.current = true;
    try { action(); setError(""); }
    catch (failure) { setError(failure.message); }
    finally { locked.current = false; }
  };
  const value = Number(amount);
  const valid = merchant.trim() && /^\d+$/.test(amount) && Number.isSafeInteger(value) && value > 0 && value <= (card?.balance || 0);
  const purchaseForm = `${id}-purchase`;
  const actions = !card ? null : intent ? <>
      <Button type="button" disabled={busy || !ready} onClick={() => run(() => {
        setCard(purchaseWithVirtualCard(sessionStorage, { ownerId, fundraiserId: fundraiser.id, ...intent }));
        setIntent(null);
        setAmount("");
        setSuccess("Тестовая покупка выполнена. Реальные средства не списаны.");
      })}>Подтвердить покупку</Button>
      <Button type="button" variant="outline" onClick={() => setIntent(null)}>Отмена</Button>
    </> : <Button type="submit" form={purchaseForm} disabled={busy || !ready || !valid} aria-label="Эмулировать покупку">
      <span className="[[data-overlay-compact]_&]:hidden">Эмулировать покупку</span>
      <span className="hidden [[data-overlay-compact]_&]:inline">Покупка</span>
    </Button>;
  const body = <Card role="region" className="min-w-0" aria-label="Виртуальная карта — эмулятор">
    <CardHeader className="flex flex-wrap items-center justify-between gap-2">
      <CardTitle role="heading" aria-level={3} className="flex items-center gap-2 text-rollapp-body leading-7 font-semibold"><CreditCard className="size-5 shrink-0" aria-hidden="true" />Виртуальная карта</CardTitle>
      <Badge variant="outline">Тестовый режим</Badge>
    </CardHeader>
    <CardContent className="rollapp-body flex min-w-0 flex-col gap-4">
      <p>Пробные покупки используют отдельный тестовый баланс.</p>
      {financeAction}
      {card && <>
        <div className="flex min-w-0 flex-col gap-2"><span className="text-caption text-muted-foreground">Тестовая карта · {card.id.slice(-8)}</span><strong>{formatRolls(card.balance)} · тестовый баланс</strong></div>
        <form id={purchaseForm} className="flex min-w-0 flex-col gap-3" onSubmit={event => { event.preventDefault(); if (valid && ready && !busy && !intent) { setSuccess(""); setIntent({ merchant: merchant.trim(), amount: value, idempotencyKey: crypto.randomUUID() }); } }}>
          <Field><FieldLabel htmlFor={`${id}-merchant`}>Тестовый магазин</FieldLabel><Input id={`${id}-merchant`} maxLength={100} value={merchant} disabled={Boolean(intent)} onChange={event => setMerchant(event.target.value)} /></Field>
          <Field><FieldLabel htmlFor={`${id}-amount`}>Сумма тестовой покупки, роллы</FieldLabel><Input id={`${id}-amount`} inputMode="numeric" value={amount} disabled={Boolean(intent)} onChange={event => setAmount(event.target.value)} /></Field>
        </form>
        {intent && <p className="break-words">Подтвердить тестовую покупку в «{intent.merchant}» на {formatRolls(intent.amount)}?</p>}
        {card.purchases.length > 0 && <div className="flex min-w-0 flex-col gap-2"><h4 className="font-semibold">Тестовые покупки</h4>{card.purchases.map(purchase => <p key={purchase.id} className="break-words">{purchase.merchant} · {formatRolls(purchase.amount)}</p>)}</div>}
      </>}
      {error && <p role="alert">{error}</p>}{success && <p role="status">{success}</p>}
    </CardContent>
  </Card>;
  return children(body, actions);
}
