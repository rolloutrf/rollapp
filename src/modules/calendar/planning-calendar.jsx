import { EmptyState } from "@/modules/shell/page-feedback.jsx";
import { AddFab } from "@/components/add-fab";
import { ControlBar } from "@/components/control-bar";
import { CalendarSyncButton } from "@/modules/calendar/calendar-sync-button.jsx";
import { Avatar } from "@/modules/profile/profile-avatar.jsx";
import { useDeviceCalendar } from "@/modules/calendar/use-device-calendar.js";
import { calendarTaskSchedules } from "../../../shared/modules/calendar/planning-calendar.js";
import { createContext, useContext, useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { CalendarDays, Check, ChevronLeft, ChevronRight, Clock3, Plus } from "lucide-react";
import { useCalendarGesture } from "@/modules/calendar/use-calendar-gesture.js";
import { useIsMobile } from "@/hooks/use-mobile";
import { toast } from "sonner";
import { MiniMonth } from "@/modules/calendar/calendar-mini-month.jsx";
import { SubscriptionDayCellAmounts, SubscriptionDayTotals, subscriptionTotalsLabel } from "@/modules/calendar/subscription-calendar-amounts.jsx";
import { SubscriptionMonthSummary } from "@/modules/calendar/subscription-month-summary.jsx";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@/components/ui/popover";
import { ScrollArea, ScrollBar } from "@/components/ui/scroll-area";
import { calendarDays, isPlanningDate, localDateKey } from "../../../shared/modules/planning/planning.js";
import { CALENDAR_VIEWS, calendarMove, timeMinutes, calendarWeek, dateFromKey, layoutCalendarEvents, minutesTime, shiftCalendarDate, sortCalendarTasks, taskTimeLabel } from "../../../shared/modules/calendar/planning-calendar.js";
import { expandRecurringTasks } from "../../../shared/modules/planning/planning-recurrence.js";
import { formatSubscriptionPrice, subscriptionChargeTotals, subscriptionMonthTotals } from "../../../shared/modules/calendar/subscription-calendar.js";
import "./planning-calendar.css";

const label = (key, options = { day: "numeric", month: "long" }) => new Intl.DateTimeFormat("ru-RU", options).format(dateFromKey(key));
const weekdays = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];
const serviceLabel = (value) => {
  try { return new URL(value).hostname.replace(/^www\./, ""); }
  catch { return value; }
};

const CalendarActions = createContext(null);
function CalendarTaskButton({ task, children, className, onMove, ...props }) {
  const { onEdit, busy, startDrag, endDrag } = useContext(CalendarActions);
  const [open, setOpen] = useState(false);
  const interaction = {
    draggable: !task.external && !task.shared && !task.bookingSlot && !onMove && !busy && !task.recurrence,
    onPointerDown: onMove && !task.external && !task.shared && !task.bookingSlot ? (event) => onMove(event, task) : undefined,
    onDragStart: (event) => startDrag(event, task),
    onDragEnd: endDrag,
  };
  if (task.external || task.shared) return <Popover open={open} onOpenChange={setOpen}>
    <PopoverTrigger render={<Button variant="ghost" className={className} data-calendar-readonly={task.external || undefined} {...props} />} {...interaction}>{children}</PopoverTrigger>
    <PopoverContent className="rollapp-body schedule-preview" side="right" align="start">
      <PopoverTitle className="text-xl font-semibold">{task.title}</PopoverTitle>
      <p className="schedule-caption">{task.external ? "Apple Calendar" : `Организатор: ${task.organizer?.name || "пользователь"}`} · {label(task.dueOn)} · {taskTimeLabel(task)}</p>
      {task.location && <p><strong>Локация:</strong> {task.location}</p>}
      {task.description && <p className="schedule-preview__description">{task.description}</p>}
      {task.shared && task.attendees?.length > 0 && <p className="schedule-caption">Участники: {task.attendees.map(({ name }) => name).join(", ")}</p>}
      <p className="schedule-caption">{task.external ? "Изменяйте это событие в календаре устройства. Изменения появятся после следующей синхронизации." : "Изменить встречу может организатор."}</p>
    </PopoverContent>
  </Popover>;
  return <Button variant="ghost" className={className} {...props} {...interaction} onClick={() => { if (!busy) onEdit(task); }}>{children}</Button>;
}
function BookingGuest({ task, compact = false }) {
  const pending = task.bookingStatus === "pending";
  const name = task.guestName || "Участник";
  const status = pending ? "Ожидает подтверждения" : "Запись подтверждена";
  const StatusIcon = pending ? Clock3 : Check;
  return <span className="schedule-booking-guest" data-compact-guest={compact || undefined} title={`${name} · ${status}`}>
    <Avatar user={{ name, avatarUrl: task.guestAvatarUrl }} size={compact ? "xs" : "sm"} className="schedule-booking-guest__avatar" />
    {compact && <StatusIcon className="size-3.5 shrink-0" aria-hidden="true" />}
    <span className="schedule-booking-guest__copy">
      <strong>{name}</strong>
      <span className={compact ? "sr-only" : undefined}>{status}</span>
    </span>
  </span>;
}

function EventButton({ task, compact = false, style, onResize, onMove, subscriptions = false, birthdays = false }) {
  const amount = subscriptions && task.subscriptionPrice ? formatSubscriptionPrice(task.subscriptionPrice) : "";
  const compactBooking = compact && Boolean(task.bookingId);
  return <div className="schedule-event-wrap" style={style} data-calendar-event={task.id} data-compact={compact || undefined}
    data-booking-slot={task.bookingSlot || undefined} data-booked={task.bookingId ? true : undefined}
    data-booking-status={task.bookingStatus || undefined}>
    <CalendarTaskButton task={task} onMove={onMove} className={`schedule-event ${compact ? "schedule-event--compact" : ""}`} data-completed={task.completed || undefined} aria-description={subscriptions ? `Списание ${label(task.dueOn)}${task.location ? `. ${serviceLabel(task.location)}` : ""}` : birthdays ? `День рождения ${label(task.dueOn)}` : `${taskTimeLabel(task)}${task.location ? `. ${task.location}` : ""}`}>
      <span className="schedule-event__content">{!subscriptions && !birthdays && compact && !compactBooking && task.startTime && <span className="schedule-event__start">{task.startTime}</span>}{" "}
        <span className={compactBooking ? "sr-only" : "schedule-event__title"}>{task.title}</span>{" "}
        {task.bookingId && <BookingGuest task={task} compact={compactBooking} />}
        {subscriptions ? <span className="schedule-event__subscription-amount schedule-caption">{amount || "Без суммы"}</span>
          : birthdays ? <span className="schedule-caption schedule-event__time">День рождения</span>
            : !compact && <span className="schedule-caption schedule-event__time">{taskTimeLabel(task)}</span>}
        {!compact && task.location && <span className="schedule-caption schedule-event__related">{subscriptions ? serviceLabel(task.location) : task.location}</span>}
        {task.relatedItems?.length > 0 && <span className="schedule-caption schedule-event__related">{task.relatedItems.map((item) => item.title).join(", ")}</span>}
      </span>
    </CalendarTaskButton>
    {onResize && !subscriptions && !task.external && !task.shared && !task.bookingSlot && !task.recurrence && <Button variant="ghost" className="schedule-resize" aria-label={`Изменить длительность: ${task.title}`} onPointerDown={(event) => onResize(event, task)} onClick={(event) => event.stopPropagation()} onKeyDown={(event) => { if (["ArrowUp", "ArrowDown"].includes(event.key)) { event.preventDefault(); onResize(event, task, event.key === "ArrowUp" ? -15 : 15); } }}><span /></Button>}
  </div>;
}

function Agenda({ date, tasks, columns, heading = true, subscriptions = false, birthdays = false }) {
  return <section className="planning-agenda schedule-agenda" aria-label={`${subscriptions ? "Списания" : birthdays ? "Дни рождения" : "Задачи"} на ${label(date)}`}>
    {heading && <header className="schedule-agenda__header"><h3 className="text-lg font-semibold">{label(date, { weekday: "long", day: "numeric", month: "long" })}</h3></header>}
    {subscriptions && tasks.length > 1 && <SubscriptionDayTotals tasks={tasks} className="schedule-subscription-totals" />}
    {tasks.length ? tasks.map((task) => <div className="schedule-agenda__row" key={task.id}><CalendarTaskButton task={task} className="schedule-agenda__task" data-completed={task.completed || undefined} aria-description={subscriptions ? `Списание ${label(task.dueOn)}${task.location ? `. ${serviceLabel(task.location)}` : ""}` : birthdays ? `День рождения ${label(task.dueOn)}` : undefined}>
      <span>{task.title}</span>
      {task.bookingId && <BookingGuest task={task} />}
      {!task.bookingId && <span className="schedule-caption">{subscriptions ? "Списание по подписке" : birthdays ? "День рождения" : task.bookingSlot ? "Доступен для бронирования" : task.shared ? `Организатор: ${task.organizer?.name || "пользователь"}` : columns.find((column) => column.id === task.columnId)?.title}</span>}
      {task.location && <span className="schedule-caption">{subscriptions ? serviceLabel(task.location) : task.location}</span>}
      {task.relatedItems?.length > 0 && <span className="schedule-caption">{task.relatedItems.map((item) => item.title).join(", ")}</span>}
    </CalendarTaskButton>{!birthdays && <span className="schedule-caption schedule-agenda__time">{subscriptions ? (task.subscriptionPrice ? formatSubscriptionPrice(task.subscriptionPrice) : "Без суммы") : taskTimeLabel(task)}</span>}</div>) : <p className="text-muted-foreground">{subscriptions ? "На этот день списаний нет." : birthdays ? "На этот день дней рождения нет." : "На этот день планов нет."}</p>}
  </section>;
}

function Timeline({ dates, selected, today, tasks, onSelect, onCreate, canCreateSchedule, booking = false, subscriptions = false, birthdays = false }) {
  const { saveSchedule, dropTask, allowDrop, busy, cancelInteractionRef, sourceTasks } = useContext(CalendarActions);
  const scroll = useRef(null);
  const { preview, beginMove, beginRange, beginResize, guardClick, resetClick } = useCalendarGesture({ scroll, sourceTasks, scopeKey: dates.join(), busy, onCreate, saveSchedule, canCreate: canCreateSchedule, cancelInteractionRef });
  const [now, setNow] = useState(() => new Date());
  const dateSignature = dates.join();
  const hasAllDayTasks = tasks.some((task) => dates.includes(task.dueOn) && task.startTime === "00:00" && task.durationMinutes === 1440);
  useEffect(() => { const timer = setInterval(() => setNow(new Date()), 60000); return () => clearInterval(timer); }, []);
  useEffect(() => {
    const viewport = scroll.current?.querySelector('[data-slot="scroll-area-viewport"]');
    if (viewport) viewport.scrollTop = hasAllDayTasks ? 0 : 8 * 96;
  }, [dateSignature, hasAllDayTasks]);
  useEffect(() => {
    const viewport = scroll.current?.querySelector('[data-slot="scroll-area-viewport"]');
    if (!viewport || dates.length < 2) return;
    const revealSelectedDay = () => {
      const column = viewport.querySelectorAll(".schedule-time-column")[dates.indexOf(selected)];
      if (!column || viewport.scrollWidth <= viewport.clientWidth) return;
      const bounds = column.getBoundingClientRect();
      viewport.scrollLeft += bounds.left - viewport.getBoundingClientRect().left - Math.max(viewport.querySelector(".schedule-hour-labels").offsetWidth, (viewport.clientWidth - bounds.width) / 2);
    };
    const observer = new ResizeObserver(revealSelectedDay);
    observer.observe(viewport); revealSelectedDay();
    return () => observer.disconnect();
  }, [dateSignature, selected]);
  const minuteAt = (event, column) => Math.max(0, Math.min(1440, (event.clientY - column.getBoundingClientRect().top) / 1.6));
  const rendered = preview?.kind === "resize" ? tasks.map(task => task.id === preview.task.id ? { ...task, durationMinutes: preview.durationMinutes } : task) : tasks;
  return <ScrollArea ref={scroll} className="schedule-timeline" role="region" aria-label="Расписание по времени">
    {tasks.some((task) => dates.includes(task.dueOn) && !task.startTime) && <section className="flex flex-col gap-2 p-4" aria-label="Задачи без свободного получасового слота">
      <p className="schedule-caption">{subscriptions ? "Списания без свободного места на шкале" : "Нет свободного получасового слота"}</p>
      {tasks.filter((task) => dates.includes(task.dueOn) && !task.startTime).map((task) => <CalendarTaskButton key={task.id} task={task}>
        {label(task.dueOn)} · {task.title}{subscriptions && task.subscriptionPrice && ` · ${formatSubscriptionPrice(task.subscriptionPrice)}`}
      </CalendarTaskButton>)}
    </section>}
    <div className={`schedule-timegrid ${dates.length > 1 ? "schedule-timegrid--week" : ""}`} style={{ "--days": dates.length }} onClickCapture={guardClick} onPointerDownCapture={resetClick}>
      <div className="schedule-timegrid__head">
        {dates.length > 1 && <><span className="schedule-timezone" aria-hidden="true" />
        {dates.map((date) => {
          const totals = subscriptions ? subscriptionTotalsLabel(subscriptionChargeTotals(tasks.filter((task) => task.dueOn === date))) : "";
          return <Button variant="ghost" key={date} className="schedule-day-heading" aria-pressed={selected === date} title={totals || undefined} onClick={() => onSelect(date, "day")}>
            <span data-today={date === today || undefined}>{label(date, { weekday: "short" })}, {dateFromKey(date).getDate()}</span>
            {totals && <small className="schedule-caption schedule-subscription-week-total">{totals}</small>}
          </Button>;
        })}</>}

      </div>
      <div className="schedule-timegrid__body">
        <div className="schedule-hour-labels" aria-hidden="true">{Array.from({ length: 24 }, (_, hour) => <span key={hour} className="schedule-caption" style={{ top: hour * 96 }}>{minutesTime(hour * 60)}</span>)}</div>
        {dates.map((date) => <div className="schedule-time-column" key={date} data-date={date} role="group" aria-label={label(date)} data-weekend={[0, 6].includes(dateFromKey(date).getDay()) || undefined} onDragOver={allowDrop} onDrop={(event) => dropTask(event, date, minuteAt(event, event.currentTarget))}>
          {Array.from({ length: 48 }, (_, slot) => {
            const schedule = { dueOn: date, startTime: minutesTime(slot * 30), durationMinutes: slot === 47 ? 30 : 60 };
            const createEnabled = !canCreateSchedule || canCreateSchedule(schedule);
            return <Button variant="ghost" key={slot} className="schedule-slot" disabled={!createEnabled} aria-label={`${booking ? "Добавить слот" : subscriptions ? "Добавить подписку" : birthdays ? "Добавить день рождения" : "Добавить задачу"} ${label(date)}, ${schedule.startTime}`} onPointerDown={createEnabled ? (event) => beginRange(event, date) : undefined} onClick={() => { if (!busy && createEnabled) onCreate(schedule); }} />;
          })}
          {layoutCalendarEvents(rendered.filter((task) => task.dueOn === date)).map(({ task, start, end, lane, lanes }) => <EventButton key={task.id} task={task} compact={end - start < 60} subscriptions={subscriptions} birthdays={birthdays} onResize={beginResize} onMove={beginMove} style={{ position: "absolute", top: start * 1.6, height: (end - start) * 1.6 - 2, left: `calc(${lane / lanes * 100}% + 2px)`, width: `calc(${100 / lanes}% - 4px)` }} />)}
          {preview && preview.kind !== "resize" && preview.date === date && <div className="schedule-range" data-calendar-preview={preview.kind} aria-live="polite" style={{ top: timeMinutes(preview.startTime) * 1.6, height: preview.durationMinutes * 1.6 }}><span className={preview.kind === "move" ? "sr-only" : undefined}>{preview.task && <strong>{preview.task.title} · </strong>}{taskTimeLabel(preview)}</span></div>}
          {date === today && <div role="img" className="schedule-now" style={{ top: (now.getHours() * 60 + now.getMinutes()) * 1.6 }} aria-label={`Сейчас ${minutesTime(now.getHours() * 60 + now.getMinutes())}`} />}
        </div>)}
      </div>
    </div><ScrollBar orientation="horizontal" />
  </ScrollArea>;
}
export function PlanningCalendar({ tasks: sourceTasks, columns, onEdit, onCreate, onSave, spaceId = "main", subscriptionTransport, deviceSync = false, createSpace, booking = false, subscriptions = false, birthdays = false, canCreateSchedule, toolbarActions = null }) {
  const tasks = sourceTasks;
  // Display slots are projections. Editing must always start from stored data.
  const editTask = (task) => onEdit(sourceTasks.find((item) => item.id === (task.sourceId || task.id)) || task);
  const [search, setSearch] = useSearchParams();
  const deviceCalendar = useDeviceCalendar(spaceId, deviceSync, subscriptionTransport);
  const today = localDateKey(new Date());
  const selected = isPlanningDate(search.get("date")) ? search.get("date") : today;
  const dateOnly = subscriptions || birthdays;
  const availableViews = CALENDAR_VIEWS.filter((item) => !dateOnly || item.id !== "week");
  const view = availableViews.some((item) => item.id === search.get("view")) ? search.get("view") : "month";
  const mobile = useIsMobile();
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const latestTasks = useRef(sourceTasks);
  latestTasks.current = sourceTasks;
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const dragOwner = useRef(null);
  const endDrag = () => { dragOwner.current = null; };
  const startDrag = (event, task) => {
    const source = sourceTasks.find(item => item.id === task.id);
    if (saving.current || task.recurrence || task.shared || task.bookingSlot || !source) { event.preventDefault(); return false; }
    dragOwner.current = source;
    event.dataTransfer.setData("application/x-rollapp-calendar", task.id);
    event.dataTransfer.effectAllowed = "move";
    return true;
  };
  const allowDrop = event => {
    if (!saving.current && dragOwner.current && sourceTasks.includes(dragOwner.current) && event.dataTransfer.types.includes("application/x-rollapp-calendar")) {
      event.preventDefault(); event.dataTransfer.dropEffect = "move";
    }
  };
  useEffect(() => {
    endDrag();
    const visibility = () => { if (document.hidden) endDrag(); };
    const key = event => { if (event.key === "Escape") endDrag(); };
    window.addEventListener("blur", endDrag); document.addEventListener("visibilitychange", visibility); document.addEventListener("keydown", key, true);
    return () => { endDrag(); window.removeEventListener("blur", endDrag); document.removeEventListener("visibilitychange", visibility); document.removeEventListener("keydown", key, true); };
  }, [selected, view, sourceTasks]);
  const cancelInteractionRef = useRef(null);
  useEffect(() => { cancelInteractionRef.current?.(); }, [deviceCalendar.events]);
  const navigate = (date, mode = view) => { cancelInteractionRef.current?.(); setSearch((current) => { const next = new URLSearchParams(current); next.set("date", date); next.set("view", mode); return next; }); };
  const saveSchedule = async (task, patch) => {
    const original = sourceTasks.find((item) => item.id === task.id);
    const payload = subscriptions ? { ...patch, startTime: "", durationMinutes: 30 } : { startTime: task.startTime, durationMinutes: task.durationMinutes, ...patch };
    if (saving.current || !original || original.shared || original.bookingSlot || Object.entries(payload).every(([key, value]) => value === original[key])) return;
    saving.current = true; setBusy(true);
    try {
      await onSave(task.id, payload, { quiet: true });
      const previous = Object.fromEntries([...new Set(["startTime", "durationMinutes", ...Object.keys(patch)])].map((key) => [key, original[key] ?? (key === "durationMinutes" ? 60 : "")]));
      const expected = { ...original, ...payload };
      toast.success(subscriptions ? "Дата списания обновлена" : "Расписание обновлено", { action: { label: "Отменить", onClick: async () => {
        if (!mounted.current || saving.current) return;
        const current = latestTasks.current.find(item => item.id === task.id);
        if (!current || ["dueOn", "startTime", "durationMinutes"].some(key => expected[key] !== current[key])) { toast.error("Расписание уже изменилось. Откройте событие для редактирования."); return; }
        saving.current = true; setBusy(true);
        try { await onSave(task.id, previous, { quiet: true }); }
        catch (error) { toast.error(error.message); }
        finally { saving.current = false; if (mounted.current) setBusy(false); }
      } } });
    } catch (error) { toast.error(error.message); }
    finally { saving.current = false; if (mounted.current) setBusy(false); }
  };
  const dropTask = (event, date, minute, preserveTime = false) => {
    event.preventDefault(); event.stopPropagation();
    const owner = dragOwner.current; endDrag();
    const task = owner && sourceTasks.includes(owner) && visible.find((item) => item.id === owner.id && item.id === event.dataTransfer.getData("application/x-rollapp-calendar"));
    if (task && !task.recurrence && !saving.current) saveSchedule(preserveTime ? owner : task, preserveTime ? { dueOn: date } : calendarMove(task, date, minute));
  };
  const dates = view === "year" ? [`${selected.slice(0, 4)}-01-01`, `${selected.slice(0, 4)}-12-31`]
    : view === "week" ? calendarWeek(selected)
    : view === "day" ? [selected]
    : calendarDays(dateFromKey(selected)).map(localDateKey);
  const visible = sortCalendarTasks(calendarTaskSchedules([...expandRecurringTasks(tasks, dates[0], dates.at(-1)), ...deviceCalendar.events.filter(event => event.dueOn >= dates[0] && event.dueOn <= dates.at(-1))]));
  const dayTasks = visible.filter((task) => task.dueOn === selected);
  const month = selected.slice(0, 7);
  const listed = visible.filter((task) => task.dueOn?.startsWith(month));
  const groupedDates = [...new Set(listed.map((task) => task.dueOn))];
  const periodLabel = label(selected, view === "day" ? { day: "numeric", month: "long" } : { month: "long" });
  const title = view === "year" ? selected.slice(0, 4) : <><strong className="font-semibold">{periodLabel[0].toLocaleUpperCase("ru") + periodLabel.slice(1)}</strong> {selected.slice(0, 4)} г.</>;
  const agendaProps = { columns, subscriptions, birthdays };
  const listContent = <div className="schedule-list">{groupedDates.length ? groupedDates.map((date) => <Agenda key={date} date={date} tasks={listed.filter((task) => task.dueOn === date)} {...agendaProps} />) : <EmptyState icon={CalendarDays} title={booking ? "В этом месяце нет слотов." : subscriptions ? "В этом месяце нет списаний." : birthdays ? "В этом месяце нет дней рождения." : "В этом месяце планов нет."} text={booking ? "Откройте день или неделю и отметьте доступное время." : subscriptions ? "Добавьте подписку, чтобы видеть даты следующих платежей." : birthdays ? "Добавьте человека, чтобы день рождения повторялся в календаре каждый год." : "Задачи и события с датой появятся в этом списке."} />}</div>;
  const keyboard = (event) => {
    if (event.target.closest('input, textarea, [contenteditable="true"], [data-slot="popover-content"], [data-calendar-sync]') || !(event.metaKey || event.ctrlKey)) return;
    if (["ArrowLeft", "ArrowRight"].includes(event.key)) { event.preventDefault(); navigate(shiftCalendarDate(selected, view, event.key === "ArrowLeft" ? -1 : 1)); }
    if (event.key.toLowerCase() === "t") { event.preventDefault(); navigate(today); }
    const mode = availableViews[Number(event.key) - 1];
    if (mode) { event.preventDefault(); navigate(selected, mode.id); }
  };
  const navigation = <div className="schedule-navigation"><Button data-control-icon variant="outline" size="icon" className="rounded-full" aria-label="Предыдущий период" onClick={() => navigate(shiftCalendarDate(selected, view, -1))}><ChevronLeft /></Button><Button variant="outline" className="schedule-current-date rounded-full" aria-description="Перейти к сегодняшней дате" title="Перейти к сегодняшней дате" onClick={() => navigate(today)}><span className="sr-only">Сегодня. Выбрано: </span><span className="hidden xl:inline">{label(selected, { day: "numeric", month: "long", year: "numeric" })}, {label(selected, { weekday: "long" })}</span><span className="xl:hidden">{label(selected, { day: "2-digit", month: "2-digit" })}<span className="schedule-current-date__weekday">, {label(selected, { weekday: "short" })}</span></span></Button><Button data-control-icon variant="outline" size="icon" className="rounded-full" aria-label="Следующий период" onClick={() => navigate(shiftCalendarDate(selected, view, 1))}><ChevronRight /></Button></div>;
  const toolbar = (currencySelect) => <ControlBar className="schedule-toolbar">
    {navigation}
    <TabsList className="rounded-full" aria-label="Вид календаря">{availableViews.filter((item) => item.id !== "list").map((item, index) => <TabsTrigger className="rounded-full" key={item.id} value={item.id} title={`⌘ / Ctrl + ${index + 1}`}>{item.label}</TabsTrigger>)}</TabsList>
    <div className="schedule-window-actions">{currencySelect}{toolbarActions}{!booking && !subscriptions && !birthdays && <CalendarSyncButton spaceId={spaceId} transport={subscriptionTransport} onUpdate={deviceCalendar.refresh} />}</div>
  </ControlBar>;
  return <CalendarActions.Provider value={{ onEdit: editTask, onCreate, columns, busy, saveSchedule, dropTask, allowDrop, startDrag, endDrag, cancelInteractionRef, sourceTasks }}><div className="schedule" aria-busy={busy} data-view={view} data-calendar-mode={booking ? "booking" : subscriptions ? "subscriptions" : birthdays ? "birthdays" : "planning"} onKeyDown={keyboard}>
    <AddFab disabled={busy} actions={[
      { label: booking ? "Разметить слот" : subscriptions ? "Новая подписка" : birthdays ? "Добавить день рождения" : "Новая задача в календаре", onSelect: () => booking ? navigate(selected, "day") : onCreate({ dueOn: selected }) },
      createSpace,
    ]} />
    <Tabs value={view} onValueChange={(value) => navigate(selected, value)} className="schedule-window">
      {subscriptions ? <SubscriptionMonthSummary label={`За месяц · ${label(selected, { month: "long", year: "numeric" })}`}
        totals={subscriptionMonthTotals(tasks, selected)} toolbar={toolbar} /> : toolbar()}
      {deviceCalendar.error && <p role="status" className="schedule-caption px-4">Не удалось обновить события устройства: {deviceCalendar.error} <Button variant="outline" onClick={deviceCalendar.refresh}>Повторить</Button></p>}
      <div className="schedule-layout">
        <div className="schedule-main">
          <h2 className="sr-only" aria-live="polite">{title}{view === "day" && `, ${label(selected, { weekday: "long" })}`}</h2>
          <TabsContent value="month" className="schedule-month-panel"><div className="schedule-month" role="group" aria-label="Дни месяца"><div className="schedule-weekdays">{weekdays.map((day) => <span className="schedule-caption" key={day}>{day}</span>)}</div><div className="schedule-month__grid">{calendarDays(dateFromKey(selected)).map((date) => {
            const key = localDateKey(date);
            const events = visible.filter((task) => task.dueOn === key);
            const totals = subscriptions && subscriptionChargeTotals(events);
            const amountLabel = totals ? subscriptionTotalsLabel(totals) : "";
            const dayLabel = date.getDate() === 1 ? label(key, { day: "numeric", month: "short" }) : date.getDate();
            return <div className="schedule-month__cell" key={key} data-date={key} data-weekend={[0, 6].includes(date.getDay()) || undefined} data-outside={!key.startsWith(month) || undefined} data-selected={selected === key || undefined} onClick={(event) => { if (!event.target.closest("button, a, [role='button']")) navigate(key, "day"); }} onDragOver={allowDrop} onDrop={(event) => dropTask(event, key, null, true)}>
              <Button variant="ghost" className="schedule-month__date" aria-pressed={selected === key} aria-current={key === today ? "date" : undefined}
                title={amountLabel || undefined}
                aria-label={`${dayLabel}. ${label(key, { day: "numeric", month: "long", year: "numeric" })}, ${subscriptions ? "подписок" : birthdays ? "дней рождения" : "задач"}: ${events.length}${amountLabel ? `. ${amountLabel}` : ""}`}
                onClick={() => navigate(key, "day")}>
                <span className="schedule-month__number" data-today={key === today || undefined}>{dayLabel}<span className="schedule-month__indicator" aria-hidden="true" data-has-events={events.length > 0 || undefined} /></span>
                {totals && <SubscriptionDayCellAmounts totals={totals} />}
              </Button>
            </div>;
          })}</div></div>{mobile && <Agenda date={selected} tasks={dayTasks} {...agendaProps} heading={false} />}</TabsContent>
          <TabsContent value="day" className={dateOnly ? "schedule-list-panel" : "schedule-timeline-panel"}>{view === "day" && (dateOnly
            ? <Agenda date={selected} tasks={dayTasks} {...agendaProps} heading={false} />
            : <Timeline dates={[selected]} selected={selected} today={today} tasks={visible} onSelect={navigate} onCreate={onCreate} canCreateSchedule={canCreateSchedule} booking={booking} />)}</TabsContent>
          {!dateOnly && <TabsContent value="week" className="schedule-timeline-panel">{view === "week" && <Timeline dates={calendarWeek(selected)} selected={selected} today={today} tasks={visible} onSelect={navigate} onCreate={onCreate} canCreateSchedule={canCreateSchedule} booking={booking} />}</TabsContent>}
          <TabsContent value="year" className="schedule-year-panel"><div className="schedule-year">{Array.from({ length: 12 }, (_, index) => <MiniMonth key={index} month={`${selected.slice(0, 4)}-${String(index + 1).padStart(2, "0")}-01`} selected={selected} today={today} tasks={visible} onSelect={(date) => navigate(date, "day")} onOpenMonth={(date) => navigate(date, "month")} />)}</div></TabsContent>
          <TabsContent value="list" className="schedule-list-panel">{listContent}</TabsContent>
        </div>
      </div>
    </Tabs>
  </div></CalendarActions.Provider>;
}
