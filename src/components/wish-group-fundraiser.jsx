import { LinkItem } from "@/modules/planning/entity-links.jsx";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/modules/card/wish-action-menu";
import { WISHLIST_SPACE_IDS } from "../../shared/modules/wishlist/wishlist-business.js";
import { Coins, MoreHorizontal, Share2, Wallet, X } from "lucide-react";
import { Link } from "react-router-dom";
import { api } from "@/modules/runtime/api.js";
import { useSession } from "@/modules/auth/session.jsx";
import { RollsWalletDrawerAction } from "@/modules/payments/rolls-wallet-drawer.jsx";
import { FundraiserVirtualCard } from "@/components/fundraiser-virtual-card";
import { GroupDialogHeader } from "@/components/group-dialog";
import { Button, buttonVariants } from "@/components/ui/button";
import { ControlBar } from "@/components/control-bar";
import { DrawerFooter, DrawerSectionHeader } from "@/components/form-surface";
import { Drawer, DrawerClose, DrawerContent, DrawerTrigger } from "@/components/ui/drawer";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { useIsMobile } from "@/hooks/use-mobile";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { formatRolls, ROLLS_MAX_TRANSFER } from "../../shared/modules/payments/rolls.js";
import { isCommerceFeatureEnabled } from "../../shared/modules/profile/profile-commerce.js";

function restorePending(key) {
  try {
    const value = JSON.parse(sessionStorage.getItem(key));
    return Number.isSafeInteger(value?.amount) && value.amount > 0 && value.amount <= ROLLS_MAX_TRANSFER
      && /^[0-9a-f-]{36}$/i.test(value?.idempotencyKey) ? value : null;
  } catch { return null; }
}

export function WishGroupHeader({ group, viewerId = "guest", shareToken = "", shareUrl, openFundraiser = false, request = api, ...props }) {
  const user = useSession()?.user;
  const supportsFundraising = WISHLIST_SPACE_IDS.includes(group.space);
  if (!supportsFundraising || !isCommerceFeatureEnabled(user, "fundraisers")) {
    return <GroupDialogHeader title={group.title} {...props} />;
  }
  return <WishGroupFundraisingHeader
    key={JSON.stringify([group.id, viewerId, shareToken])}
    group={group} viewerId={viewerId} shareToken={shareToken} request={request}
    shareUrl={shareUrl} openFundraiser={openFundraiser}
    financeUser={user && isCommerceFeatureEnabled(user, "finance") ? user : null}
    {...props}
  />;
}

function WishGroupFundraisingHeader({ group, viewerId, shareToken, request, financeUser, shareUrl, openFundraiser, ...props }) {
  const mobile = useIsMobile();
  const endpoint = `/wish-groups/${encodeURIComponent(group.id)}/fundraiser`;
  const [data, setData] = useState(null);
  const [loadError, setLoadError] = useState("");
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const readVersion = useRef(0);
  const hasOpened = useRef(openFundraiser);
  const refresh = useCallback(async () => {
    const version = ++readVersion.current;
    setLoadError("");
    try {
      const value = await request.get(`${endpoint}${shareToken ? `?shareToken=${encodeURIComponent(shareToken)}` : ""}`);
      if (version === readVersion.current) setData(value);
    } catch (failure) {
      if (version === readVersion.current) setLoadError(failure.message);
    }
  }, [endpoint, shareToken, request]);
  useEffect(() => {
    void refresh();
    return () => { readVersion.current++; };
  }, [refresh]);

  const summary = data
    ? `Собрано ${formatRolls(data.fundraiser?.raised ?? 0)}`
    : loadError ? "Сумма недоступна" : "Загрузка сбора…";

  const fundraiser = <Drawer defaultOpen={openFundraiser} swipeDirection={mobile ? "down" : "right"} onOpenChange={(open, details) => {
    if (!open) {
      if (busyRef.current) details.cancel();
      return;
    }
    if (hasOpened.current) {
      setData(null);
      void refresh();
    }
    hasOpened.current = true;
  }}>
    <ControlBar className="shrink-0">
      <DrawerTrigger
        render={<Button type="button" variant="secondary" size="icon" data-control-icon />}
        aria-label={`Открыть сбор группы «${group.title}»`}
        title="Открыть сбор"
      ><Coins aria-hidden="true" /></DrawerTrigger>
    </ControlBar>
    <DrawerContent className="app-drawer--form rollapp-body">
      <DrawerSectionHeader title="Сбор роллов" description={<span title={group.title}>{group.title}</span>}
        descriptionClassName="truncate" className="[[data-overlay-compact]_&]:py-1"
        endAction={
          <DrawerClose render={<Button type="button" variant="outline" size="icon" data-control-icon disabled={busy} />} aria-label="Закрыть сбор">
            <X aria-hidden="true" />
          </DrawerClose>
        } />
      <WishGroupFundraiser
        group={group} viewerId={viewerId} shareToken={shareToken} request={request} endpoint={endpoint}
        data={data} setData={setData} loadError={loadError} refresh={refresh}
        busy={busy} setBusy={setBusy} busyRef={busyRef}
        financeUser={financeUser} shareUrl={shareUrl}
      />
    </DrawerContent>
  </Drawer>;

  return <GroupDialogHeader title={group.title} {...props} description={<span role="status">{summary}</span>} icon={fundraiser} />;
}

function FundraiserActions({ fundId, financeUser, onShare, busy }) {
  const [open, setOpen] = useState(false);
  const [walletOpen, setWalletOpen] = useState(false);
  const trigger = useRef(null);
  if (!financeUser && !onShare && !fundId) return null;
  return <>
    <DropdownMenu mobileSheet open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger ref={trigger} aria-label="Действия со сбором"
        render={<Button type="button" variant="outline" size="icon" data-control-icon disabled={busy} />}>
        <MoreHorizontal />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" sideOffset={8} aria-label="Действия со сбором" className="w-64 rounded-2xl p-2">
        {fundId && <LinkItem entity={"fundraiser:" + fundId} disabled={busy} />}
        {financeUser && <DropdownMenuItem aria-haspopup="dialog" onClick={() => setWalletOpen(true)}>
          <Wallet /> Открыть «Финансы»
        </DropdownMenuItem>}
        {onShare && <DropdownMenuItem onClick={onShare}><Share2 /> Поделиться сбором</DropdownMenuItem>}
      </DropdownMenuContent>
    </DropdownMenu>
    {financeUser && <RollsWalletDrawerAction user={financeUser} open={walletOpen} onOpenChange={setWalletOpen} finalFocus={trigger} />}
  </>;
}

function WishGroupFundraiser({ group, viewerId, shareToken, request, endpoint, data, setData, loadError, refresh, busy, setBusy, busyRef, financeUser, shareUrl }) {
  const storageKey = `rollapp:group-contribution:${viewerId}:${group.id}`;
  const id = useId();
  const [error, setError] = useState("");
  const [editing, setEditing] = useState(false);
  const [target, setTarget] = useState("");
  const [amount, setAmount] = useState("");
  const alive = useRef(false);
  const [pending, setPending] = useState(() => restorePending(storageKey));
  const [confirming, setConfirming] = useState(Boolean(pending));
  const [confirmationAmount, setConfirmationAmount] = useState(pending?.amount || 0);
  const [success, setSuccess] = useState("");
  const [shareStatus, setShareStatus] = useState("");
  const [confirmingReserve, setConfirmingReserve] = useState(false);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);
  const fund = data?.fundraiser;
  const account = data?.account;
  const unavailable = data?.accountsAvailable === false;
  const creating = data?.isOwner && !fund && !unavailable;
  const showTargetForm = creating || editing;
  const numericTarget = Number(target);
  const numericAmount = Number(amount);
  const validTarget = /^\d+$/.test(target) && Number.isSafeInteger(numericTarget) && numericTarget >= Math.max(1, fund?.raised || 0) && numericTarget <= ROLLS_MAX_TRANSFER;
  const remaining = fund ? fund.target - fund.raised : 0;
  const validAmount = /^\d+$/.test(amount) && numericAmount > 0 && numericAmount <= Math.min(remaining, data?.balance || 0, ROLLS_MAX_TRANSFER);
  const mutate = async action => {
    if (busyRef.current) return;
    busyRef.current = true; setBusy(true); setError(""); setSuccess("");
    try { await action(); }
    catch (failure) { if (alive.current) setError(failure.message); }
    finally { busyRef.current = false; if (alive.current) setBusy(false); }
  };
  const save = event => {
    event.preventDefault();
    if (!validTarget) return;
    mutate(async () => {
      const result = fund
        ? await request.patch(endpoint, { target: numericTarget, accepting: fund.accepting })
        : await request.post(endpoint, { target: numericTarget });
      if (alive.current) {
        setData(current => ({ ...current, ...result }));
        setEditing(false);
        await refresh();
      }
    });
  };
  const contribute = () => mutate(async () => {
    const retrying = Boolean(pending);
    const intent = pending || { amount: numericAmount, idempotencyKey: crypto.randomUUID() };
    // Persist before sending: an unknown result after a disconnect/reload is
    // retried with exactly the same key and amount, never a second payment.
    try { sessionStorage.setItem(storageKey, JSON.stringify(intent)); }
    catch { throw new Error("Не удалось сохранить запрос в браузере. Разрешите хранилище и повторите попытку."); }
    setPending(intent);
    let result;
    try { result = await request.post(`${endpoint}/contributions`, { ...intent, shareToken }); }
    catch (failure) {
      // A later access/session failure cannot prove that an earlier request
      // with an unknown outcome was rolled back. Retain its key until resolved.
      if (!retrying && failure.status >= 400 && failure.status < 500 && ![408, 429].includes(failure.status)) {
        sessionStorage.removeItem(storageKey); setPending(null); setConfirming(false);
      }
      throw failure;
    }
    sessionStorage.removeItem(storageKey);
    if (alive.current) {
      setPending(null); setConfirming(false); setAmount("");
      setData(current => ({ ...current, fundraiser: result.fundraiser, balance: Math.max(0, current.balance - intent.amount) }));
      setSuccess(`Взнос ${formatRolls(intent.amount)} принят`);
      // A replay may already be reflected in the loaded balance.
      await refresh();
    }
  });
  const notice = error || loadError;
  const canContribute = fund && !data.isOwner && data.signedIn && ((!unavailable && fund.status === "active") || pending);
  const canSignIn = fund && !unavailable && !data.isOwner && !data.signedIn && fund.status === "active";
  const contributionForm = `${id}-contribution`;
  const targetForm = `${id}-target-form`;
  const share = async () => {
    try {
      if (typeof navigator.share === "function") await navigator.share({ title: `Сбор роллов · ${group.title}`, url: shareUrl });
      else { await navigator.clipboard.writeText(shareUrl); setShareStatus("Ссылка на сбор скопирована"); }
    } catch (failure) {
      if (failure?.name !== "AbortError") setShareStatus("Не удалось поделиться ссылкой на сбор");
    }
  };
  const ownerActions = fund && data.isOwner && !unavailable && !account?.card;
  const canShare = shareUrl && fund?.status === "active";
  const financeAction = financeUser && <RollsWalletDrawerAction user={financeUser} />;
  const renderDrawer = (cardBody, cardActions) => {
    let actions;
    if (data && showTargetForm) {
      actions = <Button key="target-submit" type="submit" form={targetForm} disabled={busy || !validTarget} aria-busy={Boolean(busy) || undefined}>{fund ? "Сохранить" : "Открыть сбор"}</Button>;
    } else if (account?.card) {
      actions = cardActions;
    } else if (ownerActions) {
      actions = <>
        {account?.legacyAmount > 0 && <Button type="button" disabled={busy} onClick={() => setConfirmingReserve(true)}>Зачислить прежние взносы</Button>}
        <Button type="button" variant={account?.legacyAmount > 0 ? "outline" : "default"} disabled={busy} aria-label="Изменить цель" onClick={event => { event.preventDefault(); setTarget(String(fund.target)); setEditing(true); }}>
          <span className="[[data-overlay-compact]_&]:hidden">Изменить цель</span>
          <span className="hidden [[data-overlay-compact]_&]:inline">Цель</span>
        </Button>
        <FundraiserActions fundId={fund.id} financeUser={account && financeUser} onShare={canShare ? share : null} busy={busy} />
        {fund.status === "closed" && <Button type="button" variant="outline" disabled={busy} onClick={() => mutate(async () => {
          const result = await request.patch(endpoint, { target: fund.target, accepting: true });
          if (alive.current) setData(current => ({ ...current, ...result }));
        })}>Возобновить</Button>}
      </>;
    } else if (canContribute) {
      actions = <Button type="submit" form={contributionForm} disabled={busy || (!validAmount && !pending)}>{pending ? "Проверить взнос" : "Внести роллы"}</Button>;
    } else if (canSignIn) {
      actions = <Link data-slot="button" className={buttonVariants()} to={`/login?next=${encodeURIComponent(location.pathname + location.search)}`}>Войти</Link>;
    }

    return <>
      <div className="app-drawer-body wish-group-fundraiser flex min-h-0 min-w-0 flex-1 flex-col gap-4 overflow-y-auto px-4 pt-[var(--layout-item-gap)] pb-[max(var(--layout-item-gap),env(safe-area-inset-bottom))]">
        {!data && !loadError && <p role="status">Загрузка сбора…</p>}
        {unavailable && <p role="status" className="text-muted-foreground">Счета сборов временно недоступны.</p>}
        {data && !fund && !data.isOwner && <p>Для этой группы пока нет сбора.</p>}
        {fund && <>
          <p className="text-caption text-muted-foreground">{account?.card ? "Сбор закрыт · карта выпущена" : fund.status === "completed" ? "Цель достигнута" : fund.status === "closed" ? "Приостановлен" : "Сбор открыт"}</p>
          <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-2">
            <strong className="text-2xl font-semibold">{formatRolls(fund.raised)}</strong><span className="text-muted-foreground">из {formatRolls(fund.target)}</span>
          </div>
          <Progress aria-label="Прогресс сбора" max={fund.target} value={fund.raised}
            getAriaValueText={() => `Собрано ${formatRolls(fund.raised)} из ${formatRolls(fund.target)}`} />
          <p className="text-caption text-muted-foreground">Участников: {fund.contributors}.{remaining > 0 && ` Осталось ${formatRolls(remaining)}.`}</p>
          {!unavailable && fund.status === "active" && <p className="text-caption text-muted-foreground">Новые взносы зачисляются на отдельный счёт сбора в роллах.</p>}
          {account && <div className="flex flex-wrap items-baseline justify-between gap-2">
            <p>На счёте <strong>{formatRolls(account.balance)}</strong></p>
            {!ownerActions && !account.card && financeAction}
          </div>}
          {canShare && !ownerActions && <Button type="button" variant="outline" className="self-start" onClick={share}>Поделиться сбором</Button>}
          {canShare && shareStatus && <p role="status">{shareStatus}</p>}
          {account?.legacyAmount > 0 && <p className="text-caption text-muted-foreground">Прежние взносы, {formatRolls(account.legacyAmount)}, были перечислены в ваш кошелёк. Для выпуска карты их нужно зачислить на счёт сбора.</p>}
          {!editing && cardBody}
          {canContribute && <form id={contributionForm} className="flex min-w-0 flex-col gap-3" onSubmit={event => { event.preventDefault(); if (validAmount || pending) { setConfirmationAmount(pending?.amount || numericAmount); setConfirming(true); } }}>
            <Field><FieldLabel htmlFor={`${id}-amount`}>Сумма взноса, роллы</FieldLabel>
              <Input id={`${id}-amount`} inputMode="numeric" value={pending ? String(pending.amount) : amount} disabled={busy || Boolean(pending)} onChange={event => setAmount(event.target.value)} aria-describedby={`${id}-balance`} />
              <FieldDescription id={`${id}-balance`}>На балансе {formatRolls(data.balance)}. {amount && !validAmount && !pending ? "Укажите целую сумму в пределах баланса и остатка до цели." : "Комиссия — 0 роллов."}</FieldDescription>
            </Field>
          </form>}
          {canSignIn && <p>Войдите, чтобы внести роллы.</p>}
        </>}
        {data && showTargetForm && <form id={targetForm} className="flex min-w-0 flex-col gap-3" onSubmit={save}>
          <Field><FieldLabel htmlFor={`${id}-target`}>Цель сбора, роллы</FieldLabel>
            <Input id={`${id}-target`} inputMode="numeric" autoFocus value={target} disabled={busy} onChange={event => setTarget(event.target.value)} aria-describedby={`${id}-target-hint`} />
            <FieldDescription id={`${id}-target-hint`}>Целое число от {Math.max(1, fund?.raised || 0).toLocaleString("ru-RU")} до {ROLLS_MAX_TRANSFER.toLocaleString("ru-RU")}. Валюта — роллы.</FieldDescription>
          </Field>
        </form>}
        {notice && <p role="alert">{notice}</p>}
        {success && <p role="status">{success}</p>}
      </div>
      {(actions || notice) && <DrawerFooter>
        {actions}
        {notice && <Button type="button" variant={actions ? "outline" : "default"} disabled={busy} onClick={() => mutate(refresh)}>{data ? "Обновить сбор" : "Повторить"}</Button>}
      </DrawerFooter>}
      <AlertDialog open={Boolean(fund && confirming)} onOpenChange={open => { if (!busy) setConfirming(open); }}>
        <AlertDialogContent>
          <AlertDialogHeader><AlertDialogTitle>{pending ? "Проверить взнос?" : `Внести ${formatRolls(confirmationAmount)}?`}</AlertDialogTitle><AlertDialogDescription>Сбор «{group.title}». Роллы поступят на его отдельный счёт. {pending ? "Проверим результат запроса без повторного списания." : "Отменить перевод после подтверждения нельзя."}</AlertDialogDescription></AlertDialogHeader>
          {error && <p role="alert">{error}</p>}
          <AlertDialogFooter><AlertDialogCancel disabled={busy}>Назад</AlertDialogCancel><AlertDialogAction disabled={busy || (!pending && !validAmount)} onClick={event => { event.preventDefault(); contribute(); }} aria-busy={Boolean(busy) || undefined}>{pending ? "Проверить взнос" : "Подтвердить взнос"}</AlertDialogAction></AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog open={Boolean(confirmingReserve && account?.legacyAmount > 0)} onOpenChange={open => { if (!busy) setConfirmingReserve(open); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Зачислить прежние взносы?</AlertDialogTitle>
            <AlertDialogDescription>Из вашего кошелька на счёт «{group.title}» перейдут {formatRolls(account?.legacyAmount || 0)}.</AlertDialogDescription>
          </AlertDialogHeader>
          {error && <p role="alert">{error}</p>}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Отмена</AlertDialogCancel>
            <AlertDialogAction disabled={busy} onClick={event => {
              event.preventDefault();
              void mutate(async () => {
                const result = await request.post(`${endpoint}/reserve-legacy`, { amount: account.legacyAmount });
                if (alive.current) { setData(current => ({ ...current, ...result })); setConfirmingReserve(false); }
              });
            }}>Зачислить</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>;
  };

  if (data?.isOwner && data.signedIn && account?.card) {
    return <FundraiserVirtualCard key={`${viewerId}:${fund.id}`} fundraiser={{ ...fund, account }} ownerId={viewerId} groupTitle={group.title} busy={busy || Boolean(loadError)} financeAction={financeAction}>{renderDrawer}</FundraiserVirtualCard>;
  }
  return renderDrawer();
}
