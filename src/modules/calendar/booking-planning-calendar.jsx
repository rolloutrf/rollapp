import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Copy, ExternalLink } from "lucide-react";
import { toast } from "sonner";
import { api } from "@/modules/runtime/api.js";
import { useSession } from "@/modules/auth/session.jsx";
import { sharePageUrl } from "@/applications/location.js";
import { PlanningCalendar } from "@/modules/calendar/planning-calendar.jsx";
import { usePlanningSpaceSelection } from "@/modules/planning/planning-space-switcher.jsx";
import { BookingPaymentFields, bookingPaymentPayload, formatBookingPrice, initialBookingPayment } from "@/modules/profile/booking-payment.jsx";
import { Drawer, DrawerBack, DrawerContent, DrawerFooter, DrawerSectionHeader } from "@/components/form-surface";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Button, buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  BOOKING_CALENDAR_ID, BOOKING_SLOT_TITLE, BOOKING_WINDOW_MS, bookingSlotOverlaps, bookingSlotPayload, bookingSlotSchedule, bookingSlotWindowError,
} from "../../../shared/modules/calendar/booking-calendar.js";
import { publicBookingPath, publicProfileAddress } from "../../../shared/modules/profile/profile-links.js";
import { localDateKey } from "../../../shared/modules/planning/planning.js";

const columns = [{ id: "booking", title: "Бронирование", complete: false }];
const startLabel = new Intl.DateTimeFormat("ru-RU", { dateStyle: "long", timeStyle: "short" });

function NewBookingSlot({ draft, onClose, onAfterClose, onPublish }) {
  const headingId = useId();
  const heading = useRef(null);
  const [title, setTitle] = useState(BOOKING_SLOT_TITLE);
  const [payment, setPayment] = useState(initialBookingPayment);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const submitting = useRef(false);

  async function submit(event) {
    event.preventDefault();
    if (submitting.current || !title.trim()) return;
    submitting.current = true;
    setBusy(true);
    setError("");
    try {
      await onPublish({ ...draft.slot, title: title.trim(), ...bookingPaymentPayload(payment) });
      onClose();
    } catch (cause) {
      setError(cause.message);
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  return <Drawer open={draft.open} onOpenChange={(open, details) => {
    if (!open) {
      details?.cancel();
      if (!submitting.current) onClose();
    }
  }} onAfterClose={onAfterClose}>
    <DrawerContent className="app-drawer--form rollapp-body" data-booking-slot-editor=""
      aria-labelledby={headingId} initialFocus={heading} finalFocus={draft.opener}>
      <DrawerSectionHeader title="Новый слот" titleId={headingId} titleRef={heading}
        description={`${startLabel.format(new Date(draft.slot.startsAt))} · ${draft.slot.duration} мин`}
        endAction={<DrawerBack disabled={busy} />} />
      <form className="form-surface flex min-h-0 min-w-0 flex-1 flex-col" onSubmit={submit} aria-busy={busy || undefined}>
        <div className="app-drawer-body flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-(--layout-page-inset) py-5 md:px-6">
          <Field>
            <FieldLabel htmlFor={`${headingId}-title`}>Название сессии</FieldLabel>
            <Input id={`${headingId}-title`} value={title} onChange={event => setTitle(event.target.value)} maxLength={160} required disabled={busy} />
          </Field>
          <BookingPaymentFields value={payment} onChange={setPayment} disabled={busy} />
          {error && <p role="alert" className="wrap-anywhere text-destructive">{error}</p>}
        </div>
        <DrawerFooter>
          <Button type="submit" disabled={busy || !title.trim()}>Опубликовать слот</Button>
        </DrawerFooter>
      </form>
    </DrawerContent>
  </Drawer>;
}

export function BookingPlanningCalendar() {
  const { user } = useSession();
  const createSpace = usePlanningSpaceSelection()?.createAction;
  const [slots, setSlots] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState(null);
  const [draft, setDraft] = useState(null);
  const [responding, setResponding] = useState(false);
  const [searchParams, setSearchParams] = useSearchParams();
  const mutation = useRef(false);
  const fetchSequence = useRef(0);
  const loadedEndpoint = useRef(null);
  const [loadedBookingIntent, setLoadedBookingIntent] = useState(null);
  const requestedBooking = searchParams.get("booking");
  const address = publicProfileAddress(user);
  const endpoint = `/profile/${encodeURIComponent(address)}/calendar`;
  const sharePath = publicBookingPath(user);
  const selectedDate = searchParams.get("date");
  const today = localDateKey(new Date());
  const lastDate = localDateKey(new Date(Date.now() + BOOKING_WINDOW_MS));
  const selectedDateNotice = selectedDate && selectedDate < today
    ? "Этот день уже прошёл. Слоты можно добавлять только на будущее."
    : selectedDate && selectedDate > lastDate
      ? "Этот день находится дальше чем через 365 дней. Выберите более близкую дату."
      : "";

  const load = useCallback(async ({ quiet = false } = {}) => {
    const sequence = ++fetchSequence.current;
    if (!quiet) setLoading(true);
    try {
      const data = await api.get(`${endpoint}?summary=1`);
      if (sequence !== fetchSequence.current) return;
      loadedEndpoint.current = endpoint;
      setLoadedBookingIntent(requestedBooking);
      setSlots(data.slots || []);
      setError("");
    } catch (cause) {
      if (sequence === fetchSequence.current) setError(cause.message);
    } finally {
      if (sequence === fetchSequence.current) setLoading(false);
    }
  }, [endpoint, requestedBooking]);

  useEffect(() => {
    // A request can arrive while the expert already has this calendar open.
    if (!requestedBooking) setLoadedBookingIntent(null);
    if (requestedBooking || loadedEndpoint.current !== endpoint) void load();
  }, [endpoint, load, requestedBooking]);

  const tasks = useMemo(() => slots.map(bookingSlotSchedule), [slots]);

  useEffect(() => {
    if (!requestedBooking || requestedBooking !== loadedBookingIntent || selected || loading || error) return;
    const requested = tasks.find(task => task.bookingId === requestedBooking);
    if (requested?.bookingStatus === "pending") {
      setSelected(requested);
      return;
    }
    const next = new URLSearchParams(searchParams);
    next.delete("booking");
    setSearchParams(next, { replace: true });
  }, [error, loadedBookingIntent, loading, requestedBooking, searchParams, selected, setSearchParams, tasks]);

  function closeSelected() {
    setSelected(null);
    if (!requestedBooking) return;
    const next = new URLSearchParams(searchParams);
    next.delete("booking");
    setSearchParams(next, { replace: true });
  }

  function createSlot(schedule) {
    if (mutation.current || draft) return;
    const payload = bookingSlotPayload(schedule, { id: crypto.randomUUID(), title: BOOKING_SLOT_TITLE });
    if (!payload) return toast.error("Это локальное время недоступно. Выберите другой интервал.");
    if (payload.duration < 15 || payload.duration > 480) return toast.error("Слот может длиться от 15 минут до 8 часов.");
    const windowError = bookingSlotWindowError(schedule);
    if (windowError === "past") return toast.error("Нельзя добавить слот в прошлом.");
    if (windowError === "too-far") return toast.error("Слот можно добавить не более чем на 365 дней вперёд.");
    if (slots.length >= 200) return toast.error("В календаре может быть до 200 предстоящих слотов.");
    if (bookingSlotOverlaps(slots, schedule)) return toast.error("Это время пересекается с другим слотом.");
    setDraft({ slot: payload, open: true, opener: document.activeElement });
  }

  async function publishSlot(payload) {
    try {
      await api.post(endpoint, { slots: [payload] });
    } catch (cause) {
      await load({ quiet: true });
      throw cause;
    }
    const { id, title, startsAt, duration, priceRub } = payload;
    const endsAt = new Date(Date.parse(startsAt) + duration * 60_000).toISOString();
    setSlots(current => [...current.filter(slot => slot.id !== id), { id, title, startsAt, endsAt, priceRub, bookingId: null }]
      .sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt)));
    toast.success("Слот доступен для бронирования");
  }

  async function confirmSelected() {
    if (!selected || mutation.current) return;
    mutation.current = true;
    setResponding(true);
    const booking = Boolean(selected.bookingId);
    try {
      await api.delete(booking
        ? `${endpoint}/${selected.id}/bookings/${selected.bookingId}`
        : `${endpoint}/${selected.id}`);
      setSlots((current) => booking
        ? current.map((slot) => slot.id === selected.id ? { ...slot, bookingId: null, bookingStatus: null, requestedAt: null, guestName: undefined, guestAvatarUrl: undefined } : slot)
        : current.filter((slot) => slot.id !== selected.id));
      closeSelected();
      toast.success(booking ? "Запись отменена, слот снова доступен" : "Слот удалён");
    } catch (cause) {
      toast.error(cause.message);
      closeSelected();
      await load({ quiet: true });
    } finally {
      mutation.current = false;
      setResponding(false);
    }
  }

  async function respondSelected(decision) {
    if (!selected?.bookingId || selected.bookingStatus !== "pending" || mutation.current) return;
    mutation.current = true;
    setResponding(true);
    try {
      const result = await api.patch(`/profile-bookings/${encodeURIComponent(selected.bookingId)}`, {
        decision, ...(selected.priceRub && decision === "confirm" ? { paymentReceived: true } : {}),
      });
      setSlots((current) => current.map((slot) => slot.id !== selected.id ? slot : decision === "confirm"
        ? { ...slot, bookingStatus: result.bookingStatus }
        : { ...slot, bookingId: null, bookingStatus: null, requestedAt: null, guestName: undefined, guestAvatarUrl: undefined }));
      closeSelected();
      toast.success(decision === "confirm" ? "Запись подтверждена" : "Запрос отклонён, слот снова доступен");
    } catch (cause) {
      toast.error(cause.message);
      closeSelected();
      await load({ quiet: true });
    } finally {
      mutation.current = false;
      setResponding(false);
    }
  }

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(sharePageUrl(sharePath));
      toast.success("Ссылка на бронирование скопирована");
    } catch {
      toast.error("Не удалось скопировать ссылку");
    }
  }

  const toolbarActions = <>
    <Button type="button" variant="outline" size="icon" data-control-icon className="rounded-full"
      aria-label="Копировать ссылку на бронирование" title="Копировать ссылку" onClick={copyLink}>
      <Copy aria-hidden="true" />
    </Button>
    <Link to={sharePath} data-slot="button" data-control-icon className={cn(buttonVariants({ variant: "outline", size: "icon" }), "rounded-full")}
      aria-label="Открыть страницу бронирования" title="Открыть страницу бронирования">
      <ExternalLink aria-hidden="true" />
    </Link>
  </>;

  return <section className="app-page planning-space typeset typeset-rollapp planning-space--calendar">
    <h1 className="sr-only">Календарь для бронирования</h1>
    <div className="not-typeset planning-tools rollapp-body">
      {loading ? <p className="planning-space__status" role="status">Загружаем слоты…</p>
        : error ? <Alert variant="destructive"><AlertDescription>{error}<Button variant="outline" onClick={() => load()}>Повторить</Button></AlertDescription></Alert>
          : <>{selectedDateNotice && <Alert><AlertDescription>{selectedDateNotice}</AlertDescription></Alert>}
            <PlanningCalendar booking createSpace={createSpace} spaceId={BOOKING_CALENDAR_ID}
              tasks={tasks} columns={columns} onEdit={setSelected} onCreate={createSlot} onSave={() => {}}
              canCreateSchedule={(schedule) => !bookingSlotWindowError(schedule)} toolbarActions={toolbarActions} /></>}
    </div>
    {draft && <NewBookingSlot draft={draft} onPublish={publishSlot} onClose={() => setDraft(current => ({ ...current, open: false }))}
      onAfterClose={() => setDraft(null)} />}
    <AlertDialog open={Boolean(selected)} onOpenChange={(open) => { if (!open && !mutation.current) closeSelected(); }}>
      {selected && <AlertDialogContent className="not-typeset rollapp-body max-h-[calc(100dvh-2rem)] max-w-[calc(100%-2rem)] overflow-y-auto wrap-anywhere sm:max-w-sm">
        <AlertDialogHeader>
          <AlertDialogTitle>{selected.bookingStatus === "pending" ? "Запрос на запись" : selected.bookingId ? "Отменить запись?" : "Убрать слот?"}</AlertDialogTitle>
          <AlertDialogDescription>{selected.bookingStatus === "pending"
            ? selected.priceRub
              ? `${selected.guestName || "Участник"} хочет записаться на «${selected.title}». Проверьте в банке, что перевод на ${formatBookingPrice(selected.priceRub)} поступил, и подтвердите встречу.`
              : `${selected.guestName || "Участник"} хочет забронировать это время. Подтвердите или отклоните запрос.`
            : selected.bookingId
            ? `${selected.guestName ? `${selected.guestName}: ` : ""}после отмены это время снова смогут забронировать.`
            : "Это время исчезнет со страницы бронирования."}</AlertDialogDescription>
          {Boolean(selected.priceRub) && selected.bookingStatus === "pending" &&
            <p className="text-sm">{startLabel.format(new Date(selected.startsAt))} · {selected.durationMinutes} мин</p>}
          {Boolean(selected.priceRub && selected.bookingId) &&
            <p className="text-sm text-muted-foreground">Если перевод уже прошёл, договоритесь о возврате напрямую.</p>}
          {Boolean(selected.priceRub) && selected.bookingStatus !== "pending" &&
            <p className="text-sm text-muted-foreground">{selected.title} · {formatBookingPrice(selected.priceRub)}</p>}
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={responding}>Назад</AlertDialogCancel>
          {selected.bookingStatus === "pending" ? <>
            <Button type="button" variant="outline" disabled={responding} onClick={() => respondSelected("decline")}>Отклонить</Button>
            <AlertDialogAction disabled={responding} onClick={() => respondSelected("confirm")}>
              {selected.priceRub ? "Перевод получен" : "Подтвердить"}
            </AlertDialogAction>
          </> : <AlertDialogAction variant="destructive" disabled={responding} onClick={confirmSelected}>
              {selected.bookingId ? "Отменить запись" : "Убрать слот"}
            </AlertDialogAction>}
        </AlertDialogFooter>
      </AlertDialogContent>}
    </AlertDialog>
  </section>;
}
