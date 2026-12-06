import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft, Check, Gift, X } from "lucide-react";
import { useIsMobile } from "@/hooks/use-mobile";
import { api } from "@/modules/runtime/api.js";
import { useOperationRecovery } from "../payments/use-operation-recovery.js";
import { PageActionButton } from "@/components/page-action-button";
import { Card } from "@/components/ui/card";
import { Drawer, DrawerBack, DrawerClose, DrawerContent, DrawerDescription, DrawerFooter, DrawerHeader, DrawerSectionHeader, DrawerTitle } from "@/components/form-surface";
import { Button, buttonVariants } from "@/components/ui/button";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { publicProfilePath } from "../../../shared/modules/profile/profile-links.js";
import { isCommerceFeatureEnabled } from "../../../shared/modules/profile/profile-commerce.js";
import { formatRolls, ROLLS_MAX_TRANSFER } from "../../../shared/modules/payments/rolls.js";
import { GiftCertificate, giftCertificateReference } from "./gift-certificate";

const giftCardPath = "/rolls/gift-cards";
const giftRejections = new Set(["INVALID_GIFT_CARD", "BUSINESS_NOT_FOUND", "GIFT_CARD_NOT_FOUND", "GIFT_CARD_LIMIT",
  "INSUFFICIENT_ROLLS", "SELF_TRANSFER", "EMPTY_GIFT_CARD", "RECIPIENT_NOT_FOUND", "GIFT_BALANCE_CHANGED"]);
const recoveryMessages = {
  unreadable: "Не удалось проверить операцию с картой.",
  unknown: "Ответ пока не получен. Проверьте, появилась ли операция в журнале.",
  storage: "Разрешите хранение данных, чтобы безопасно восстановить операцию с картой.",
};

function giftOperation(path) {
  if (path === giftCardPath) return { kind: "issue", cardId: null };
  const match = /^\/rolls\/gift-cards\/([a-zA-Z0-9-]+)\/(topup|send)$/.exec(path);
  return match ? { kind: match[2], cardId: match[1] } : null;
}

function giftStoragePrefix(userId) {
  return `rollapp:gift-intent:${userId}:`;
}

function readPending(key, userId, businessId) {
  try {
    const intent = JSON.parse(sessionStorage.getItem(key));
    const operation = giftOperation(intent?.path);
    const payload = intent?.payload;
    if (!operation || typeof payload?.idempotencyKey !== "string" ||
        !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(payload.idempotencyKey) ||
        typeof intent.label !== "string" || (intent.ownerId !== undefined && intent.ownerId !== userId)) return null;
    if (operation.kind === "issue" && payload.businessId !== businessId) return null;
    if (operation.kind === "topup" && (!Number.isSafeInteger(payload.amount) || payload.amount <= 0 || payload.amount > ROLLS_MAX_TRANSFER)) return null;
    if (operation.kind === "send" && typeof payload.recipientId !== "string") return null;
    return intent;
  } catch { return null; }
}

function readProfilePendingGifts(userId) {
  const prefix = giftStoragePrefix(userId);
  const pending = [];
  try {
    for (let index = 0; index < sessionStorage.length; index += 1) {
      const key = sessionStorage.key(index);
      if (!key?.startsWith(prefix)) continue;
      const businessId = key.slice(prefix.length);
      if (!businessId) continue;
      const intent = readPending(key, userId, businessId);
      if (!intent || (intent.ownerId === undefined && businessId.includes(":"))) continue;
      pending.push({ businessId, intent });
    }
  } catch { return []; }
  return pending;
}

function describePendingGift(intent) {
  const { kind } = giftOperation(intent.path);
  if (kind === "issue") return "Выпуск карты";
  if (kind === "topup") return `Пополнение карты · ${formatRolls(intent.payload.amount)}`;
  return ["Отправка карты", intent.recipientName,
    Number.isSafeInteger(intent.payload.expectedBalance) ? formatRolls(intent.payload.expectedBalance) : null].filter(Boolean).join(" · ");
}

function GiftSendResult({ gift, titleRef }) {
  const titleId = useId();
  return <section aria-labelledby={titleId} className="mx-auto my-auto flex w-full max-w-(--layout-compact-width) min-w-0 flex-col items-center gap-4 px-2 py-4 text-center [@media(max-height:480px)]:gap-3 [@media(max-height:480px)]:py-0">
    <span aria-hidden="true" className="flex size-12 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 [@media(max-height:480px)]:size-10">
      <Check className="size-7" />
    </span>
    <div className="grid min-w-0 gap-2">
      <h2 id={titleId} ref={titleRef} tabIndex={-1} className="wrap-anywhere text-2xl font-semibold outline-none">Карта отправлена</h2>
      {gift.recipient && <p className="wrap-anywhere text-muted-foreground">Получатель: <strong className="font-medium text-foreground">{gift.recipient}</strong></p>}
    </div>
    {(gift.amount || gift.business) && <div className="grid min-w-0 gap-1">
      {gift.amount && <p className="wrap-anywhere text-3xl font-semibold tabular-nums">{formatRolls(gift.amount)}</p>}
      {gift.business && <p className="wrap-anywhere text-muted-foreground">{gift.business}</p>}
    </div>}
  </section>;
}

export function GiftCardManager({ business, user, initialCardId = "", returnFocusRef, fallbackFocusRef, recoveryOnly = false, onClose, onChanged, onNavigate }) {
  const storageKey = `${giftStoragePrefix(user.id)}${business.id}`;
  // From the wallet a certificate opens as one record. The issuer manager
  // can still select between its cards and issue another one.
  const profileCard = Boolean(initialCardId);
  const mobile = useIsMobile();
  const [open, setOpen] = useState(true);
  const [step, setStep] = useState(null);
  const topupFormId = useId();
  const actionPanel = useRef(null);
  const topupAction = useRef(null);
  const giftAction = useRef(null);
  const previousStep = useRef(null);
  const sendFromTopup = useRef(false);
  const destination = useRef(null);
  const [cards, setCards] = useState([]);
  const [selectedId, setSelectedId] = useState(initialCardId || null);
  const [wallet, setWallet] = useState(null);
  const [amount, setAmount] = useState("");
  const [search, setSearch] = useState("");
  const [people, setPeople] = useState([]);
  const [recipient, setRecipient] = useState(null);
  const [loading, setLoading] = useState(true);
  const [cardsError, setCardsError] = useState("");
  const [walletLoading, setWalletLoading] = useState(true);
  const [walletError, setWalletError] = useState("");
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState("");
  const [message, setMessage] = useState("");
  const [sentGift, setSentGift] = useState(null);
  const bodyRef = useRef(null);
  const resultTitle = useRef(null);
  const cardReads = useRef(0);
  const walletReads = useRef(0);
  const selected = cards.find((card) => card.id === selectedId);

  useLayoutEffect(() => {
    if (sentGift || step || previousStep.current) {
      if (mobile) window.scrollTo({ top: 0, behavior: "instant" });
      else bodyRef.current?.scrollTo({ top: 0, behavior: "instant" });
    }
    if (sentGift) {
      previousStep.current = null;
      resultTitle.current?.scrollIntoView({ block: "nearest", behavior: "instant" });
      resultTitle.current?.focus({ preventScroll: true });
    } else if (step) {
      previousStep.current = step;
      actionPanel.current?.focus({ preventScroll: true });
    } else if (previousStep.current) {
      const opener = previousStep.current === "send" ? giftAction : topupAction;
      previousStep.current = null;
      opener.current?.focus({ preventScroll: true });
    }
  }, [step, mobile, sentGift]);

  async function loadCards() {
    const read = ++cardReads.current;
    setLoading(true);
    setCardsError("");
    try {
      const result = await api.get("/rolls/gift-cards");
      if (read !== cardReads.current) return;
      const available = result.cards.filter((card) => card.business.id === business.id);
      setCards(available);
      setSelectedId((current) => current ?? available[0]?.id ?? "");
    } catch (cause) {
      if (read === cardReads.current) setCardsError(cause.message || "Не удалось загрузить карту");
    } finally {
      if (read === cardReads.current) setLoading(false);
    }
  }

  async function loadWallet() {
    const read = ++walletReads.current;
    setWalletLoading(true);
    setWalletError("");
    try {
      const balance = await api.get("/rolls");
      if (read === walletReads.current) setWallet(balance);
    } catch (cause) {
      if (read === walletReads.current) {
        setWallet(null);
        setWalletError(cause.message || "Не удалось загрузить кошелёк");
      }
    } finally {
      if (read === walletReads.current) setWalletLoading(false);
    }
  }

  useEffect(() => {
    if (recoveryOnly) return;
    loadCards();
    loadWallet();
    return () => {
      cardReads.current += 1;
      walletReads.current += 1;
    };
  }, []);
  useEffect(() => {
    let active = true;
    setPeople([]);
    setSearchError("");
    const query = search.trim().replace(/^@/, "");
    if (recipient || query.length < 2) { setSearching(false); return; }
    setSearching(true);
    const timer = setTimeout(() => {
      api.get(`/rolls/recipients?q=${encodeURIComponent(query)}`).then((result) => {
        if (active) setPeople(result.people);
      }).catch((cause) => { if (active) setSearchError(cause.message); }).finally(() => { if (active) setSearching(false); });
    }, 250);
    return () => { active = false; clearTimeout(timer); };
  }, [search, recipient]);

  const recovery = useOperationRecovery({
    field: "card", messages: recoveryMessages, storageKey, loadSaved: () => readPending(storageKey, user.id, business.id),
    requestFor: ({ path, payload }) => ({
      path, payload, statusPath: `${giftCardPath}/operations/${giftOperation(path).kind}/${encodeURIComponent(payload.idempotencyKey)}`,
    }),
    acceptResponse: (card, mode) => typeof card?.id === "string" && (mode === "send" ||
      (typeof card.businessId === "string" && (card.kind === "issue" ||
        (card.kind === "topup" && Number.isSafeInteger(card.amount)) ||
        (card.kind === "send" && typeof card.recipientId === "string")))),
    readMatches(card, intent) {
      const { kind, cardId } = giftOperation(intent.path);
      if (card.kind !== kind || card.businessId !== business.id) return false;
      if (kind === "issue") return card.businessId === intent.payload.businessId;
      return card.id === cardId && (kind === "topup" ? card.amount === intent.payload.amount : card.recipientId === intent.payload.recipientId);
    },
    onComplete(card, intent) {
      const operation = giftOperation(intent.path);
      if (!profileCard) setSelectedId(operation.kind === "send" ? "" : card.id);
      else if (operation.kind === "send" && operation.cardId === initialCardId) {
        setSelectedId("");
        setStep(null);
      }
      setAmount(""); setRecipient(null); setSearch("");
      if (operation.kind === "send") {
        const amount = intent.payload.expectedBalance;
        setSentGift({
          recipient: typeof intent.recipientName === "string" ? intent.recipientName.trim() : "",
          business: business.name,
          amount: Number.isSafeInteger(amount) && amount > 0 && amount <= ROLLS_MAX_TRANSFER ? amount : null,
        });
      } else if (profileCard && operation.kind === "topup" && operation.cardId === initialCardId) {
        setStep("topped-up");
        setMessage("");
      } else setMessage(intent.label);
      if (!recoveryOnly) {
        void loadCards();
        void loadWallet();
      }
      onChanged?.();
    },
    onReject(cause) {
      if (!giftRejections.has(cause.code)) return false;
      if (recoveryOnly) onChanged?.();
      else if (cause.code === "GIFT_BALANCE_CHANGED" || cause.code === "GIFT_CARD_NOT_FOUND") void loadCards();
      return true;
    },
    onCloseConflict() {
      if (recoveryOnly) {
        setMessage("Запрос закрыт. Сверьте список карт и историю.");
        onChanged?.();
      } else {
        void loadCards();
        void loadWallet();
      }
    },
  });
  const { pending, busy, error, result, requestMode } = recovery;
  const locked = busy || Boolean(pending);

  function run(path, payload, label, recipientName) {
    setMessage("");
    recovery.send({ path, payload: { ...payload, idempotencyKey: crypto.randomUUID() }, label, recipientName,
      ownerId: user.id, businessName: business.name });
  }
  const value = /^\d+$/.test(amount) ? Number(amount) : NaN;
  const validInteger = Number.isSafeInteger(value) && value > 0 && value <= ROLLS_MAX_TRANSFER;
  const insufficient = validInteger && wallet && value > wallet.balance;
  const exceedsLimit = validInteger && selected && value + selected.balance > ROLLS_MAX_TRANSFER;
  const cardsReady = !loading && !cardsError;
  const walletReady = Boolean(wallet && !walletLoading && !walletError);
  const valid = validInteger && walletReady && cardsReady && selected && !insufficient && !exceedsLimit;
  const amountHint = amount && !validInteger ? "Введите положительное целое количество роллов."
    : insufficient ? "На вашем балансе недостаточно роллов."
      : exceedsLimit ? "На карте можно хранить не больше 1 000 000 000 роллов."
        : "Роллы спишутся с вашего баланса.";
  const title = recoveryOnly ? "Операция с подарочной картой"
    : step === "topup" ? "Пополнение карты"
    : step === "topped-up" ? "Карта пополнена"
    : step === "send" ? "Подарить карту"
    : step === "confirm" ? "Подтвердите подарок"
    : "Подарочная карта";
  const showGiftAction = selected && !profileCard;
  const showIssueAction = !profileCard && !selected && (!selectedId || cardsReady);
  const showCertificateActions = profileCard && selected;
  const showCertificateFooter = showCertificateActions && (step !== "send" || mobile);
  const hasFooterAction = pending || (!recoveryOnly && (showCertificateFooter || showGiftAction || showIssueAction));
  const canSendGift = !locked && cardsReady && recipient && selected?.balance > 0 && (!profileCard || step === "confirm");
  const recipientChoices = profileCard && recipient ? [recipient] : people;
  const topupLabel = valid ? `Пополнить на ${formatRolls(value)}` : "Пополнить карту";

  function beginGift() {
    sendFromTopup.current = step === "topped-up";
    setStep("send");
  }

  function chooseRecipient(person) {
    setRecipient(person);
    setSearch(`@${person.username}`);
    if (profileCard) setStep("confirm");
  }

  function backToPreviousStep() {
    if (step === "confirm") setStep("send");
    else setStep(step === "send" && sendFromTopup.current ? "topped-up" : null);
  }

  const stepBack = step && !pending && !sentGift ? backToPreviousStep : undefined;

  function sendGift() {
    if (!canSendGift) return;
    run(`/rolls/gift-cards/${selected.id}/send`, { recipientId: recipient.id, expectedBalance: selected.balance },
      `Карта отправлена: ${recipient.name}`, recipient.name);
  }
  const description = recoveryOnly ? business.name : profileCard ? undefined : "Роллы с карты можно потратить только у этого бизнеса.";
  function returnFocusTarget() {
    const opener = returnFocusRef?.current;
    return opener?.isConnected && !opener.closest("[hidden]") ? opener : fallbackFocusRef?.current;
  }
  function finishClosing() {
    if (destination.current) {
      onNavigate(destination.current);
      return;
    }
    if (!recoveryOnly && !sentGift) {
      returnFocusTarget()?.focus({ preventScroll: true });
      return;
    }
    const target = returnFocusTarget();
    onClose();
    // The completed operation's opener may disappear as the list becomes active.
    requestAnimationFrame(() => {
      const visibleTarget = target?.isConnected ? target : fallbackFocusRef?.current;
      if (!visibleTarget?.closest("[hidden], [inert]")) visibleTarget?.focus({ preventScroll: true });
    });
  }
  return <Drawer open={open} onAfterClose={recoveryOnly || sentGift || returnFocusRef ? finishClosing : undefined} onOpenChange={(nextOpen, event) => {
    if (nextOpen || destination.current) return;
    if (recovery.inFlight.current) event?.cancel?.();
    else if (recoveryOnly || sentGift) setOpen(false);
    else onClose();
  }}>
    <DrawerContent className="rollapp-body app-drawer--form" finalFocus={recoveryOnly ? false : returnFocusRef && returnFocusTarget}>
      {returnFocusRef ? <DrawerSectionHeader title={title} description={description} startAction={stepBack && !mobile ? (
        <Button type="button" variant="outline" size="icon" data-control-icon aria-label="Назад" onClick={stepBack}><ArrowLeft aria-hidden="true" /></Button>
      ) : <DrawerBack disabled={busy} />} /> : <>
        <DrawerClose render={<Button type="button" variant="ghost" size="icon" className="absolute top-2 right-2 size-12" disabled={busy} />} aria-label="Закрыть подарочную карту"><X aria-hidden="true" /></DrawerClose>
        <DrawerHeader className="pr-16"><DrawerTitle>{title}</DrawerTitle><DrawerDescription className="text-xs break-words">{description}</DrawerDescription></DrawerHeader>
      </>}
      <div ref={bodyRef} className="app-drawer-body flex min-h-0 min-w-0 flex-1 flex-col gap-6 overflow-y-auto p-4 break-words">
        {sentGift ? <GiftSendResult gift={sentGift} titleRef={resultTitle} /> : <>
        {!profileCard && !recoveryOnly && <div className="gift-certificate-rail">
          <GiftCertificate card={selected} business={business} />
          {cardsReady && !cards.length && !selectedId && !message &&
            <p className="text-center">Выпустите карту, пополните её со своего баланса и отправьте человеку в Rollapp.</p>}
        </div>}
        {!recoveryOnly && loading && <p role="status" className="flex items-center gap-2"><Spinner />Загружаем карты…</p>}
        {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
        {cardsError && <Alert variant="destructive"><AlertDescription>{cardsError}</AlertDescription></Alert>}
        {message && <p role="status">{message}</p>}
        {recoveryOnly && !pending && !error && !message && <p role="status">Сохранённый запрос уже закрыт.</p>}
        {cardsReady && !pending && selectedId && !selected &&
          <p role="status">{profileCard ? "Этот сертификат больше недоступен. Вернитесь к списку карт." : "Выбранная карта больше недоступна. Можно выбрать другую карту или выпустить новую."}</p>}
        {pending && <Alert><AlertDescription className="grid gap-2">
          <p className="wrap-anywhere">Ожидает проверки · {describePendingGift(pending)}</p>
          {result === "missing" && <><p role="status">Операция пока не записана.</p>
            <div><PageActionButton variant="outline" disabled={busy} onClick={() => recovery.send()}>Повторить операцию</PageActionButton></div>
          </>}
          {result === "conflict" && <><p role="status">По этому номеру записано другое действие. Сверьте список карт и историю.</p>
            <div><PageActionButton variant="outline" disabled={busy} onClick={recovery.closeConflict}>Закрыть запрос</PageActionButton></div>
          </>}
        </AlertDescription></Alert>}
        {!recoveryOnly && <>
          {!profileCard && (cards.length > 1 || (!selected && cards.length === 1)) && <div className="flex flex-col gap-2" role="group" aria-label="Мои карты этого бизнеса">
            {cards.map((card) => <Button data-content-control="" type="button" key={card.id} variant={card.id === selectedId ? "secondary" : "outline"} aria-pressed={card.id === selectedId} disabled={locked || !cardsReady} className="h-auto min-h-12 justify-start whitespace-normal text-left" onClick={() => {
              if (card.id === selectedId) return;
              setSelectedId(card.id);
              setAmount(""); setRecipient(null); setSearch("");
              recovery.resetNotice(); setMessage("");
            }}><span className="min-w-0 wrap-anywhere">Карта · {giftCertificateReference(card.id)} · {formatRolls(card.balance)}</span></Button>)}
          </div>}
          {selected && <div className="flex min-w-0 flex-col gap-6">
            {profileCard && !step && cardsReady && <div className="gift-certificate-rail">
              <GiftCertificate card={selected} />
              <div className="grid justify-items-center gap-2 text-center">
                <p>Действует только в этом магазине. При оплате роллами выберите подарочную карту.</p>
                <PageActionButton variant="outline" to={publicProfilePath(business)} onClick={(event) => {
                  if (!onNavigate || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
                  event.preventDefault();
                  if (recovery.inFlight.current) return;
                  // Leave the certificate's native history entry first, then
                  // let profile settings unwind its own entries.
                  destination.current = publicProfilePath(business);
                  setOpen(false);
                }}>Перейти в магазин</PageActionButton>
              </div>
            </div>}
            {step === "topped-up" && <section ref={actionPanel} tabIndex={-1} aria-label="Баланс после пополнения" className="grid gap-2 outline-none">
              {cardsReady && <><p className="text-muted-foreground">Теперь на карте</p>
                <p className="wrap-anywhere text-3xl font-semibold tabular-nums">{formatRolls(selected.balance)}</p></>}
            </section>}
            <section hidden={profileCard && step !== "topup"} ref={step === "topup" ? actionPanel : null}
              tabIndex={step === "topup" ? -1 : undefined} className="flex flex-col gap-3 outline-none"
              id="gift-topup-panel" aria-label="Пополнение карты">
              {walletError ? <>
                <Alert variant="destructive"><AlertDescription>{walletError}</AlertDescription></Alert>
                <Button type="button" variant="outline" disabled={busy} onClick={loadWallet}>Повторить загрузку кошелька</Button>
              </> : <p>Ваш баланс: {walletReady ? formatRolls(wallet.balance) : "загружается…"}</p>}
              {!profileCard && selected.balance === 0 && <p className="text-muted-foreground">Пополните карту, чтобы подарить её.</p>}
              <form id={topupFormId} className="flex flex-col gap-3" onSubmit={(event) => { event.preventDefault(); if (valid && !locked) run(`/rolls/gift-cards/${selected.id}/topup`, { amount: value }, `Карта пополнена на ${formatRolls(value)}`); }}>
                <Field>
                  <FieldLabel htmlFor="gift-amount">Сколько роллов добавить</FieldLabel>
                  <Input id="gift-amount" inputMode="numeric" pattern="[0-9]+" maxLength={10} required value={amount} disabled={locked || !cardsReady || !walletReady} onChange={(event) => setAmount(event.target.value)} aria-invalid={Boolean(amount && !valid)} aria-describedby="gift-amount-hint" />
                  <FieldDescription className="text-(length:--text-caption) leading-4" id="gift-amount-hint" aria-live="polite">{amountHint}</FieldDescription>
                </Field>
                {!profileCard && <Button type="submit" variant="outline" className="h-auto min-h-12 whitespace-normal" disabled={!valid || locked}>
                  {valid ? topupLabel : "Пополнить"}
                </Button>}
              </form>
            </section>
            <section hidden={profileCard && step !== "send"} ref={step === "send" ? actionPanel : null}
              tabIndex={step === "send" ? -1 : undefined} className="flex flex-col gap-3 outline-none"
              id="gift-send-panel" aria-label="Получатель подарочной карты">
              {profileCard && cardsReady && <p>На карте: <strong>{formatRolls(selected.balance)}</strong></p>}
              <Field>
                <FieldLabel htmlFor="gift-recipient">Кому подарить</FieldLabel>
                <Input id="gift-recipient" placeholder="Имя или @username" autoComplete="off" maxLength={80} value={search} disabled={locked} aria-describedby="gift-recipient-hint" onChange={(event) => { setSearch(event.target.value); setRecipient(null); }} />
                <FieldDescription className="text-(length:--text-caption) leading-4" id="gift-recipient-hint">
                  {profileCard ? "Сертификат и весь остаток перейдут получателю в Rollapp." : "Введите имя или @username в Rollapp. Для поиска нужно хотя бы два символа, не считая @. После отправки карта появится в разделе «Подарочные карты» профиля получателя и исчезнет из вашего списка."}
                </FieldDescription>
              </Field>
              {searching && <p role="status">Ищем получателя…</p>}
              {searchError && <p role="alert">{searchError}</p>}
              {!searching && !searchError && !recipient && search.trim().replace(/^@/, "").length >= 2 && !people.length && <p>Никого не нашли. Проверьте имя или username.</p>}
              {recipientChoices.map((person) => <Button type="button" key={person.id} variant="outline" className="h-auto min-h-12 justify-start whitespace-normal text-left" disabled={locked} onClick={() => chooseRecipient(person)}><span className="min-w-0 break-words">{person.name} · @{person.username}</span></Button>)}
              {!profileCard && recipient && <p>Получатель: <strong>{recipient.name}</strong> · @{recipient.username}<br />Подарок: {formatRolls(selected.balance)} у {business.name}.</p>}
            </section>
            {step === "confirm" && recipient && <section ref={actionPanel} tabIndex={-1} aria-label="Детали подарка" className="min-w-0 outline-none">
              <dl className="grid min-w-0 gap-6">
                <div className="grid min-w-0 gap-1">
                  <dt className="text-muted-foreground">Получатель</dt>
                  <dd className="wrap-anywhere text-xl font-semibold">{recipient.name}</dd>
                  <dd className="wrap-anywhere text-muted-foreground">@{recipient.username}</dd>
                </div>
                <div className="grid min-w-0 gap-1">
                  <dt className="text-muted-foreground">Сумма подарка</dt>
                  <dd className="wrap-anywhere text-3xl font-semibold tabular-nums">{formatRolls(selected.balance)}</dd>
                </div>
              </dl>
            </section>}
          </div>}
        {!profileCard && selected && !pending && <Button variant="outline" disabled={busy || !cardsReady} onClick={() => run("/rolls/gift-cards", { businessId: business.id }, "Новая карта выпущена")}>Выпустить ещё карту</Button>}
        {cardsError && !pending && <Button variant="outline" disabled={busy} onClick={loadCards}>Повторить загрузку</Button>}
        </>}
        </>}
      </div>
      {sentGift ? <DrawerFooter aria-label="Действия с подарочной картой">
        <Button type="button" onClick={() => setOpen(false)}>Готово</Button>
      </DrawerFooter> : hasFooterAction && <DrawerFooter aria-label="Действия с подарочной картой" onBack={stepBack}
        className={showCertificateActions && !pending && (!step || step === "topped-up") ? "gift-certificate-actions" : undefined}>
        {pending ? <Button disabled={busy} onClick={recovery.check} aria-busy={Boolean(busy) || undefined}>
          {busy ? (requestMode === "send" ? "Выполняем…" : "Проверяем…") : "Проверить результат"}
        </Button>
          : showCertificateActions ? step === "topup" ? (
            <Button key="topup-submit" type="submit" form={topupFormId} disabled={!valid || locked} aria-label={topupLabel}>Пополнить</Button>
          ) : step === "topped-up" ? <>
            <Button type="button" variant="outline" onClick={() => setStep(null)}>К карте</Button>
            <Button type="button" disabled={!cardsReady || selected.balance <= 0} onClick={beginGift}>Подарить</Button>
          </> : step === "confirm" ? (
            <Button type="button" disabled={!canSendGift} aria-label="Отправить подарочную карту" onClick={sendGift}>Отправить</Button>
          ) : step === "send" ? null : <>
            <Button key="topup-open" ref={topupAction} type="button" disabled={locked || !cardsReady} aria-controls="gift-topup-panel"
              onClick={(event) => { event.preventDefault(); setStep("topup"); }}>Пополнить</Button>
            <Button ref={giftAction} type="button" variant="outline" disabled={locked || !cardsReady || selected.balance <= 0}
              aria-controls="gift-send-panel" onClick={beginGift}>Подарить</Button>
          </>
            : showGiftAction ? <Button type="button" disabled={!canSendGift} onClick={sendGift}>Подарить карту</Button>
            : <Button disabled={busy || !cardsReady} onClick={() => run("/rolls/gift-cards", { businessId: business.id }, "Карта выпущена. Теперь её можно пополнить.")} aria-busy={Boolean(busy) || undefined}>Выпустить карту</Button>}
      </DrawerFooter>}
    </DrawerContent>
  </Drawer>;
}

export function BusinessGiftAction({ business, user, labelled = false }) {
  const [open, setOpen] = useState(false);
  if (!isCommerceFeatureEnabled(user, "certificates")) return null;
  const loginPath = `/login?next=${encodeURIComponent(publicProfilePath(business))}`;
  return <>
    {labelled ? (user
      ? <PageActionButton type="button" onClick={() => setOpen(true)}>Выпустить и подарить</PageActionButton>
      : <PageActionButton to={loginPath}>Войти и подарить</PageActionButton>
    ) : user
      ? <Button type="button" variant="outline" size="icon" data-control-icon aria-label={`Выпустить подарочную карту ${business.name}`} title="Подарочная карта" onClick={() => setOpen(true)}><Gift /></Button>
      : <Link className={buttonVariants({ variant: "outline", size: "icon" })} data-slot="button" data-control-icon to={loginPath} aria-label="Войти и выпустить подарочную карту"><Gift /></Link>}
    {open && user && <GiftCardManager key={`${user.id}:${business.id}`} business={business} user={user} onClose={() => setOpen(false)} />}
  </>;
}

export function BusinessGiftCertificates({ business, user }) {
  if (!isCommerceFeatureEnabled(user, "certificates")) return null;
  return <section className="typeset typeset-rollapp flex min-w-0 flex-col gap-4" aria-labelledby="business-certificates-title">
    <h2 id="business-certificates-title">Сертификаты</h2>
    <Card className="min-w-0 flex-row flex-wrap items-center justify-between gap-4 p-4 sm:p-5" data-not-typeset>
      <div className="rollapp-body flex min-w-0 flex-1 items-start gap-3 max-sm:basis-full">
        <span className="grid size-12 shrink-0 place-items-center rounded-full bg-muted"><Gift className="size-5" aria-hidden="true" /></span>
        <div className="flex min-w-0 flex-col gap-1">
          <h3 className="font-semibold">Подарочная карта</h3>
          <p className="text-muted-foreground">Выберите номинал в роллах и отправьте карту пользователю Rollapp. Картой можно оплатить покупки у этого бренда.</p>
        </div>
      </div>
      <BusinessGiftAction business={business} user={user} labelled />
    </Card>
  </section>;
}

export function ProfileGiftCards({ user, onNavigate }) {
  const [cards, setCards] = useState([]);
  const [manager, setManager] = useState(null);
  const [pendingGifts, setPendingGifts] = useState(() => readProfilePendingGifts(user.id));
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const revision = useRef(0);
  const cardOpener = useRef(null);
  const listRef = useRef(null);
  async function refresh() {
    setPendingGifts(readProfilePendingGifts(user.id));
    const version = ++revision.current;
    try { const result = await api.get("/rolls/gift-cards"); if (version === revision.current) { setCards(result.cards); setError(""); } }
    catch (cause) { if (version === revision.current) setError(cause.message); }
    finally { if (version === revision.current) setLoading(false); }
  }
  useEffect(() => {
    refresh();
    const visible = () => { if (document.visibilityState === "visible") refresh(); };
    window.addEventListener("focus", visible);
    const timer = setInterval(visible, 30000);
    return () => { revision.current += 1; window.removeEventListener("focus", visible); clearInterval(timer); };
  }, []);
  function closeManager() {
    setManager(null);
    void refresh();
  }
  function operationBusiness({ businessId, intent }) {
    return {
      id: businessId,
      name: cards.find((card) => card.business.id === businessId)?.business.name ||
        (typeof intent.businessName === "string" ? intent.businessName : ""),
    };
  }
  return <section ref={listRef} tabIndex={-1} className="flex min-w-0 flex-col gap-4 p-4" aria-label="Подарочные карты">
    {pendingGifts.length > 0 && <div className="flex min-w-0 flex-col gap-3" role="group" aria-label="Операции с картами, ожидающие проверки">
      {pendingGifts.map((operation) => {
        const business = operationBusiness(operation);
        const description = [business.name, describePendingGift(operation.intent)].filter(Boolean).join(" · ");
        return <article key={operation.businessId} className="flex min-w-0 flex-col gap-3 rounded-xl border bg-card p-4">
          <p className="wrap-anywhere">{description}</p>
          <PageActionButton variant="outline" aria-label={`Проверить операцию · ${description}`}
            onClick={(event) => { cardOpener.current = event.currentTarget; setManager({ business, recoveryOnly: true }); }}>Проверить операцию</PageActionButton>
        </article>;
      })}
    </div>}
    {loading && <p role="status">Загружаем карты…</p>}
    {error && <Alert variant="destructive"><AlertDescription>{error} <Button variant="outline" onClick={refresh}>Повторить</Button></AlertDescription></Alert>}
    {!loading && !error && !cards.length && <p className="text-muted-foreground">Полученные и выпущенные карты появятся здесь.</p>}
    {cards.length > 0 && <div className="gift-certificate-rail">
      {cards.map((card) => <GiftCertificate key={card.id} card={card} onOpen={(event) => {
        cardOpener.current = event.currentTarget;
        setManager({ business: card.business, initialCardId: card.id });
      }} />)}
    </div>}
    {manager && <GiftCardManager key={manager.initialCardId ?? `operation:${manager.business.id}`} user={user} {...manager}
      returnFocusRef={cardOpener} fallbackFocusRef={listRef} onClose={closeManager} onChanged={refresh} onNavigate={onNavigate} />}
  </section>;
}
