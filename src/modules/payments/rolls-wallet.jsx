import { lazy, Suspense, useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { ArrowUpRight, Coins, Search } from "lucide-react";
import { toast } from "sonner";
import { api } from "@/modules/runtime/api.js";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { DrawerFooter } from "@/components/form-surface";
import { Input } from "@/components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { PageActionButton } from "@/components/page-action-button";
import { readTonIntent, readTrackedTonOrder } from "./ton-topup-intent.js";
import { RollsTopup, restoreStarTopup } from "@/modules/payments/rolls-topup.jsx";
import { clearRollTransfer, restoreRollTransfer, rollTransferMatches, rollTransferWasRejected } from "./roll-transfer-intent.js";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { useIsMobile } from "@/hooks/use-mobile";
import { cn } from "@/lib/utils";
import { formatRolls, ROLLS_MAX_TRANSFER } from "../../../shared/modules/payments/rolls.js";
import { isCommerceFeatureEnabled } from "../../../shared/modules/profile/profile-commerce.js";
import { RollsHistory } from "../history/rolls-history.jsx";
import { FundraiserRollsHistory } from "../history/fundraiser-rolls-history.jsx";
import { useRollReceiptScreen } from "../history/roll-receipt.jsx";
import { FinanceAccounts, FundraiserAccountActions } from "./finance-accounts.jsx";
import { FinanceBalance } from "./finance-overview.jsx";
import "./finance.css";

const TonOrderStatus = lazy(() => import("./ton-topup.jsx").then((module) => ({ default: module.TonTopup })));
const TonWallet = lazy(() => import("@/modules/payments/ton-wallet.jsx").then((module) => ({ default: module.TonWallet })));

function PersonAvatar({ person }) {
  return <Avatar className="size-12 shrink-0">
    {person.avatarUrl && <AvatarImage src={person.avatarUrl} alt="" />}
    <AvatarFallback>{person.name.trim().slice(0, 1).toUpperCase()}</AvatarFallback>
  </Avatar>;
}

export function RollsWallet({ user, embedded = false }) {
  const transfersEnabled = isCommerceFeatureEnabled(user, "transfers");
  const fundraisersEnabled = isCommerceFeatureEnabled(user, "fundraisers");
  const isMobile = useIsMobile();
  const { openReceipt, receiptOpen, receiptScreen } = useRollReceiptScreen({ inDrawer: embedded && !isMobile });
  const transferFormId = useId();
  const storageKey = `rollapp:pending-roll-transfer:${user.id}`;
  const [pending, setPending] = useState(() => restoreRollTransfer(storageKey));
  const [wallet, setWallet] = useState(null);
  const [fundraiserId, setFundraiserId] = useState(null);
  const fundraiserAccounts = fundraisersEnabled ? wallet?.fundraiserAccounts ?? [] : [];
  const selectedFundraiser = fundraiserAccounts.find(account => account.id === fundraiserId);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [query, setQuery] = useState("");
  const [people, setPeople] = useState([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState("");
  const [recipient, setRecipient] = useState(pending?.recipient || null);
  const [amount, setAmount] = useState(pending ? String(pending.payload.amount) : "");
  const [note, setNote] = useState(pending?.payload.note || "");
  const [reviewOpen, setConfirmOpen] = useState(Boolean(pending));
  const [transferRequested, setTransferView] = useState(Boolean(pending));
  const confirmOpen = transfersEnabled && reviewOpen;
  const transferView = transfersEnabled && transferRequested;
  const [topupView, setTopupView] = useState(false);
  const [requestMode, setRequestMode] = useState(null);
  const busy = requestMode !== null;
  const [transferError, setTransferError] = useState("");
  const [verification, setVerification] = useState(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const mounted = useRef(false);
  const busyRef = useRef(false);
  const revision = useRef(0);
  const amountInput = useRef(null);
  const walletScrollArea = useRef(null);
  const transferOpener = useRef(null);
  const pendingTransferOpener = useRef(null);
  const restoreTransferFocus = useRef(false);
  const topupOpener = useRef(null);
  const pendingTopupOpener = useRef(null);
  const restoreTopupFocus = useRef(false);
  const pendingTopup = restoreStarTopup(user.id);
  const canTopup = wallet?.features?.starsPurchases && !pendingTopup;
  const hasTonStatus = useRef(false);
  if (!hasTonStatus.current) hasTonStatus.current = Boolean(readTonIntent(user.id) || readTrackedTonOrder(user.id));

  useLayoutEffect(() => {
    if (topupView || !restoreTopupFocus.current) return;
    restoreTopupFocus.current = false;
    (pendingTopupOpener.current ?? topupOpener.current ?? transferOpener.current)?.focus({ preventScroll: true });
  }, [topupView]);

  useLayoutEffect(() => {
    if (transferView || !restoreTransferFocus.current) return;
    restoreTransferFocus.current = false;
    (pendingTransferOpener.current ?? transferOpener.current)?.focus({ preventScroll: true });
  }, [transferView]);

  const refresh = useCallback(async ({ quiet = false } = {}) => {
    if (busyRef.current) return;
    const version = ++revision.current;
    if (!quiet) setLoading(true);
    try {
      const result = await api.get("/rolls");
      if (mounted.current && version === revision.current) {
        setWallet(result);
        setLoadError("");
      }
    } catch (error) {
      if (mounted.current && version === revision.current) setLoadError(error.message);
    } finally {
      if (mounted.current && version === revision.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    mounted.current = true;
    refresh();
    const onVisible = () => { if (document.visibilityState === "visible") refresh({ quiet: true }); };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    const interval = window.setInterval(onVisible, 30_000);
    return () => {
      mounted.current = false;
      revision.current += 1;
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
      window.clearInterval(interval);
    };
  }, [refresh]);

  useEffect(() => {
    let current = true;
    setPeople([]);
    setSearchError("");
    if (!transferView || recipient || query.trim().replace(/^@/, "").length < 2) {
      setSearching(false);
      return;
    }
    setSearching(true);
    const timer = setTimeout(async () => {
      try {
        const result = await api.get(`/rolls/recipients?q=${encodeURIComponent(query.trim())}`);
        if (current) setPeople(result.people);
      } catch (error) {
        if (current) setSearchError(error.message);
      } finally { if (current) setSearching(false); }
    }, 250);
    return () => { current = false; clearTimeout(timer); };
  }, [query, recipient, transferView]);

  const numericAmount = /^\d+$/.test(amount) ? Number(amount) : NaN;
  const validAmount = Number.isSafeInteger(numericAmount) && numericAmount > 0 && numericAmount <= ROLLS_MAX_TRANSFER;
  const insufficient = validAmount && wallet && numericAmount > wallet.balance;
  const canReview = wallet && recipient && validAmount && !insufficient && !busy;

  function restoreOutstandingTransfer() {
    const saved = !pending && restoreRollTransfer(storageKey);
    if (!saved) return false;
    setPending(saved);
    setRecipient(saved.recipient);
    setAmount(String(saved.payload.amount));
    setNote(saved.payload.note);
    return true;
  }

  function openTransferReview() {
    restoreOutstandingTransfer();
    setTransferError("");
    setVerification(null);
    setConfirmOpen(true);
  }

  function returnToWallet() {
    // Keep focus inside the drawer while React removes its footer.
    walletScrollArea.current?.focus({ preventScroll: true });
    restoreTransferFocus.current = true;
    setConfirmOpen(false);
    setTransferView(false);
  }

  function resetTransferForm() {
    setPending(null);
    setAmount("");
    setNote("");
    setRecipient(null);
    setQuery("");
    returnToWallet();
  }

  function completeTransfer(intent, updatedWallet) {
    clearRollTransfer(storageKey, intent.payload.idempotencyKey);
    if (!mounted.current) return;
    if (updatedWallet) setWallet(updatedWallet);
    setLoadError("");
    resetTransferForm();
    toast.success(`${formatRolls(intent.payload.amount)} переведено · ${intent.recipient.name}`);
  }

  function closeConflictingTransfer() {
    if (!pending || verification !== "conflict" || busyRef.current) return;
    clearRollTransfer(storageKey, pending.payload.idempotencyKey);
    resetTransferForm();
    void refresh({ quiet: true });
  }

  function startTransferRequest(mode) {
    busyRef.current = true;
    revision.current += 1;
    setRequestMode(mode);
    setTransferError("");
  }

  function finishTransferRequest() {
    busyRef.current = false;
    if (mounted.current) { setRequestMode(null); setLoading(false); }
  }

  async function sendTransfer() {
    if (busyRef.current || (!pending && !canReview) || restoreOutstandingTransfer()) return;
    const intent = pending || {
      recipient,
      payload: { recipientId: recipient.id, amount: numericAmount, note: note.trim(), idempotencyKey: crypto.randomUUID() },
    };
    if (!pending) {
      try { sessionStorage.setItem(storageKey, JSON.stringify(intent)); } catch {
        setTransferError("Разрешите хранение данных для Rollapp, чтобы безопасно повторять переводы.");
        return;
      }
      setPending(intent);
    }
    startTransferRequest("send");
    setVerification(null);
    try {
      const result = await api.post("/rolls/transfers", intent.payload);
      if (!result.transfer?.id || !Number.isSafeInteger(result.balance) || !Array.isArray(result.transactions)) {
        throw new Error("Неполный ответ о переводе");
      }
      completeTransfer(intent, result);
    } catch (error) {
      const rejected = rollTransferWasRejected(error);
      if (rejected) clearRollTransfer(storageKey, intent.payload.idempotencyKey);
      if (!mounted.current) return;
      if (rejected) setPending(null);
      if (error.code === "IDEMPOTENCY_CONFLICT") setVerification("conflict");
      setTransferError(rejected || error.code === "IDEMPOTENCY_CONFLICT" ? error.message
        : "Ответ о переводе пока не получен. Можно проверить, появился ли он в журнале.");
    } finally { finishTransferRequest(); }
  }

  async function checkTransfer() {
    if (!pending || busyRef.current) return;
    const intent = pending;
    startTransferRequest("check");
    setVerification(null);
    let posted = false;
    try {
      const result = await api.get(`/rolls/transfers/${encodeURIComponent(intent.payload.idempotencyKey)}`);
      if (!mounted.current) return;
      if (result.transfer === null) setVerification("missing");
      else if (!result.transfer?.id || typeof result.transfer.recipientId !== "string" ||
          !Number.isSafeInteger(result.transfer.amount) || typeof result.transfer.note !== "string") {
        throw new Error("Не удалось проверить перевод.");
      }
      else if (rollTransferMatches(result.transfer, intent.payload)) {
        posted = true;
        completeTransfer(intent);
      } else setVerification("conflict");
    } catch (error) {
      if (mounted.current) setTransferError(error.message || "Не удалось проверить перевод.");
    } finally {
      finishTransferRequest();
      if (posted && mounted.current) void refresh({ quiet: true });
    }
  }

  const loadMore = async () => {
    if (loadingMore || wallet?.nextOffset == null) return;
    setLoadingMore(true);
    const version = revision.current;
    try {
      const result = await api.get(`/rolls?offset=${wallet.nextOffset}`);
      if (!mounted.current || version !== revision.current) return;
      setWallet((current) => {
        const seen = new Set(current.transactions.map((item) => item.id));
        return { ...result, transactions: [...current.transactions, ...result.transactions.filter((item) => !seen.has(item.id))] };
      });
    } catch (error) { if (mounted.current) setLoadError(error.message); }
    finally { if (mounted.current) setLoadingMore(false); }
  };

  const transferLabel = pending ? "Проверить перевод" : "Продолжить";
  const transferSubmit = <Button type="submit" form={transferFormId} className={embedded ? undefined : "w-full"} disabled={busy || (!pending && !canReview)} aria-label={transferLabel}>
    {embedded && pending ? <><span className="md:hidden">Проверить</span><span className="hidden md:inline">{transferLabel}</span></> : transferLabel}
  </Button>;
  const content = <div className={cn("rolls-page rollapp-body", embedded ? "rolls-page--embedded min-w-0 px-4 pt-4 pb-6" : "app-page")}>
    {!embedded && !transferView && !topupView && <h1 className="font-heading text-4xl leading-10 font-semibold">Финансы</h1>}
    <div className="rollapp-body flex flex-col gap-6">
      {loadError && <Alert variant="destructive"><AlertDescription className="flex flex-wrap items-center justify-between gap-3">
        <span>{loadError}</span><Button variant="outline" onClick={() => refresh()} disabled={loading}>Повторить</Button>
      </AlertDescription></Alert>}

      {topupView ? <RollsTopup key={user.id} user={user} onBack={() => {
        restoreTopupFocus.current = true;
        setTopupView(false);
      }} onPaid={() => refresh({ quiet: true })} /> : transferView ? <section className="rolls-transfer flex min-w-0 flex-col gap-6" aria-labelledby="rolls-transfer-title">
          <header className="grid min-w-0 gap-2">
            <h1 id="rolls-transfer-title" className="font-heading text-3xl leading-9 font-semibold">Перевод</h1>
            <p className="text-muted-foreground">Выберите получателя и укажите сумму.</p>
          </header>
          <form id={transferFormId} className="flex flex-col gap-5" onSubmit={(event) => { event.preventDefault(); if (pending || canReview) openTransferReview(); }}>
              <Field>
                <FieldLabel htmlFor="rolls-recipient">Получатель</FieldLabel>
                {recipient ? <div className="flex min-w-0 items-center gap-3 rounded-xl border p-3">
                  <PersonAvatar person={recipient} />
                  <div className="flex min-w-0 flex-1 flex-col"><span className="truncate">{recipient.name}</span><span className="truncate text-xs text-muted-foreground">@{recipient.username}</span></div>
                  <Button type="button" variant="ghost" disabled={busy || Boolean(pending)} onClick={() => { setRecipient(null); setQuery(""); }}>Изменить</Button>
                </div> : <>
                  <InputGroup><InputGroupAddon><Search aria-hidden="true" /></InputGroupAddon><InputGroupInput id="rolls-recipient" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Имя или @username" maxLength={80} autoComplete="off" disabled={busy} aria-describedby="rolls-search-hint" /></InputGroup>
                  <FieldDescription id="rolls-search-hint" className="text-xs leading-4">Введите хотя бы 2 символа и выберите участника.</FieldDescription>
                  <div aria-live="polite">
                    {searching && <span className="flex items-center gap-2 text-muted-foreground"><Spinner />Ищем участников</span>}
                    {searchError && <span role="alert" className="text-destructive">{searchError}</span>}
                    {!searching && !searchError && query.trim().replace(/^@/, "").length >= 2 && people.length === 0 && <p className="text-muted-foreground">Никого не нашли. Попробуйте другой запрос.</p>}
                  </div>
                  {people.length > 0 && <ul className="flex max-h-64 flex-col gap-1 overflow-y-auto rounded-xl border p-1" aria-label="Найденные участники">
                    {people.map((person) => <li key={person.id}><Button type="button" variant="ghost" className="h-auto w-full justify-start gap-3 py-2 text-left" onClick={() => { setRecipient(person); amountInput.current?.focus(); }}>
                      <PersonAvatar person={person} /><span className="flex min-w-0 flex-col"><span className="truncate">{person.name}</span><span className="truncate text-xs text-muted-foreground">@{person.username}</span></span>
                    </Button></li>)}
                  </ul>}
                </>}
              </Field>
              <Field>
                <FieldLabel htmlFor="rolls-amount">Сколько роллов</FieldLabel>
                <Input ref={amountInput} id="rolls-amount" value={amount} onChange={(event) => setAmount(event.target.value)} inputMode="numeric" pattern="[0-9]+" placeholder="Например, 10" maxLength={10} required disabled={busy || Boolean(pending)} aria-invalid={Boolean(amount && (!validAmount || insufficient))} aria-describedby="rolls-amount-hint" />
                <FieldDescription id="rolls-amount-hint" className="text-xs leading-4">{insufficient ? "На балансе недостаточно роллов." : amount && !validAmount ? `Введите целое число от 1 до ${ROLLS_MAX_TRANSFER.toLocaleString("ru-RU")}.` : "Только целые роллы. Комиссия — 0."}</FieldDescription>
              </Field>
              <Field><FieldLabel htmlFor="rolls-note">Комментарий <span className="font-normal text-muted-foreground">· необязательно</span></FieldLabel>
                <Textarea id="rolls-note" value={note} onChange={(event) => setNote(event.target.value)} maxLength={280} rows={2} placeholder="Спасибо за помощь!" disabled={busy || Boolean(pending)} />
              </Field>
              {pending && <Alert><AlertDescription>У вас есть перевод, результат которого нужно проверить.</AlertDescription></Alert>}
              {!embedded && <div className="flex flex-col gap-2">
                {transferSubmit}
                <PageActionButton variant="ghost" type="button" onClick={returnToWallet} disabled={busy}>К кошельку</PageActionButton>
              </div>}
          </form>
        </section> : <section aria-label="Кошелёк" className="grid min-w-0 gap-6">
            {transfersEnabled && pending && <Alert><AlertDescription className="flex flex-wrap items-center justify-between gap-2">
              <span>Ожидает проверки перевод · {formatRolls(pending.payload.amount)}</span>
              <PageActionButton ref={pendingTransferOpener} variant="outline" onClick={() => { setTransferView(true); openTransferReview(); }}>Проверить перевод</PageActionButton>
            </AlertDescription></Alert>}
            {pendingTopup && <Alert><AlertDescription className="flex flex-wrap items-center justify-between gap-2">
              <span>Ожидает проверки пополнение через Telegram Stars</span>
              <PageActionButton ref={pendingTopupOpener} variant="outline" onClick={() => setTopupView(true)}>Открыть счёт Stars</PageActionButton>
            </AlertDescription></Alert>}

            <FinanceAccounts key={user.id} accounts={fundraiserAccounts} selectedId={selectedFundraiser?.id} onSelect={setFundraiserId}>
              <FinanceBalance wallet={wallet} loading={loading} certificatesEnabled={isCommerceFeatureEnabled(user, "certificates")} actions={(transfersEnabled || canTopup) && <>
                {transfersEnabled && <Button ref={transferOpener} type="button" size="icon" data-control-icon=""
                  variant={canTopup ? "outline" : "default"}
                  aria-label="Отправить роллы" onClick={() => {
                    walletScrollArea.current?.focus({ preventScroll: true });
                    setTransferError("");
                    setTransferView(true);
                  }} disabled={!wallet || busy || Boolean(pending)}>
                  <ArrowUpRight aria-hidden="true" />
                </Button>}
                {canTopup && <PageActionButton ref={topupOpener} type="button"
                  aria-label="Пополнить баланс" onClick={() => setTopupView(true)} disabled={busy}>
                  Пополнить
                </PageActionButton>}
              </>} />
            </FinanceAccounts>

            {wallet && (wallet.features?.tonWallet || hasTonStatus.current) && <div hidden={Boolean(selectedFundraiser)}>
              {wallet.features?.tonWallet ? <Suspense fallback={<p role="status" className="flex items-center gap-2"><Spinner />Загружаем TON Connect</p>}>
                <TonWallet key={user.id} userId={user.id} onPaid={refresh} />
              </Suspense> : <Suspense fallback={null}>
                <TonOrderStatus key={user.id} userId={user.id} onPaid={refresh} />
              </Suspense>}
            </div>}
            {selectedFundraiser && <FundraiserAccountActions key={selectedFundraiser.id} account={selectedFundraiser} ownerId={user.id}
              onChanged={() => refresh({ quiet: true })} />}
            <section className="grid min-w-0 gap-4" aria-label="Операции с роллами">
              <h2 className="font-heading text-2xl font-semibold">{selectedFundraiser ? "Операции по счёту" : "Операции с роллами"}</h2>
              {selectedFundraiser ? <FundraiserRollsHistory key={`${user.id}:${selectedFundraiser.id}`} accountId={selectedFundraiser.id}
                ownerId={user.id} refreshKey={selectedFundraiser.balance} onOpenReceipt={openReceipt} />
                : <RollsHistory transactions={wallet?.transactions ?? null} hasMore={wallet?.nextOffset != null}
                  loading={loading} loadingMore={loadingMore} busy={busy} onLoadMore={loadMore} onOpenReceipt={openReceipt} />}
            </section>
          </section>}
    </div>

    <AlertDialog open={confirmOpen} onOpenChange={(open) => { if (!busyRef.current) setConfirmOpen(open); }}>
      <AlertDialogContent className="rollapp-body flex w-[calc(100%-2rem)] flex-col overflow-hidden" data-roll-transfer-review="">
        <AlertDialogHeader className="shrink-0">
          <AlertDialogTitle>{pending ? "Проверить перевод" : `Перевести ${formatRolls(numericAmount || 0)}?`}</AlertDialogTitle>
          <AlertDialogDescription className="wrap-anywhere">
            {recipient && `${recipient.name}${recipient.username ? ` · @${recipient.username}` : ""}.`} Комиссия — 0 роллов.
          </AlertDialogDescription>
        </AlertDialogHeader>
        {(note.trim() || pending || transferError || insufficient) && <div className="grid min-h-0 min-w-0 gap-2 overflow-y-auto overscroll-contain px-px">
          {pending && <p>Сумма · {formatRolls(pending.payload.amount)}</p>}
          {verification === "missing" && <div className="grid gap-1" role="status">
            <p>В журнале пока нет перевода.</p>
            <p className="text-xs text-muted-foreground">Повторная отправка сохранит реквизиты. Роллы спишутся только один раз.</p>
          </div>}
          {verification === "conflict" && <Alert variant="destructive"><AlertDescription>По этому номеру уже проведён перевод с другими реквизитами. Сверьте его в истории.</AlertDescription></Alert>}
          {!pending && insufficient && <Alert variant="destructive"><AlertDescription>На балансе недостаточно роллов.</AlertDescription></Alert>}
          {transferError && <Alert variant="destructive"><AlertDescription>{transferError}</AlertDescription></Alert>}
          {note.trim() && <p className="wrap-anywhere whitespace-pre-wrap">{note.trim()}</p>}
        </div>}
        <AlertDialogFooter className="shrink-0 flex-row flex-wrap justify-end">
          <AlertDialogCancel className="rounded-full" disabled={busy}>{pending ? "Позже" : "Назад"}</AlertDialogCancel>
          {pending && verification === "missing" && <Button variant="outline" className="rounded-full" disabled={busy}
            aria-label="Повторить отправку" onClick={() => void sendTransfer()}>
            <span className="sm:hidden">Отправить снова</span><span className="hidden sm:inline">Повторить отправку</span>
          </Button>}
          {pending && verification === "conflict" && <Button variant="outline" className="rounded-full"
            disabled={busy} onClick={closeConflictingTransfer}>Закрыть запрос</Button>}
          <AlertDialogAction className="rounded-full" disabled={busy || (!pending && !canReview)} onClick={(event) => {
            event.preventDefault();
            void (pending ? checkTransfer() : sendTransfer());
          }} aria-busy={Boolean(busy) || undefined}>
            {busy ? (requestMode === "send" ? "Отправляем…" : "Проверяем…") : pending ? "Проверить перевод" : "Перевести"}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </div>;

  return <>
    <div inert={receiptOpen || undefined} aria-hidden={receiptOpen || undefined}
      className={embedded ? "flex min-h-0 min-w-0 w-full flex-1 flex-col gap-0" : "min-w-0"}>
      {!embedded ? content : <>
        <ScrollArea ref={walletScrollArea} tabIndex={-1} className="min-h-0 min-w-0 w-full flex-1">{content}</ScrollArea>
        <DrawerFooter className="empty:hidden">
          {transferView && <>
            {transferSubmit}
            <Button data-control-icon type="button" size="icon" variant="outline" aria-label="К кошельку" title="К кошельку" disabled={busy} onClick={returnToWallet}><Coins aria-hidden="true" /></Button>
          </>}
        </DrawerFooter>
      </>}
    </div>
    {receiptScreen}
  </>;
}
