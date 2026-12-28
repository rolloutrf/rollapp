import { LinkMenu } from "@/modules/planning/entity-links.jsx";
import { EmptyState } from "@/modules/shell/page-feedback.jsx";
import { useEffect, useId, useState } from "react";
import { Link, Navigate, useSearchParams } from "react-router-dom";
import { DropdownMenuItem } from "../card/wish-action-menu.jsx";
import { Plans } from "./plans.jsx";
import { Target, FolderKanban, ArrowLeft, CalendarDays, ChevronDown, Columns3, FileText, Link2, ListTodo, Network, Search, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { TaskContactPicker } from "@/modules/planning/task-contact-picker.jsx";
import { TaskAttendeePicker } from "@/modules/planning/task-attendee-picker.jsx";
import { planningApi } from "@/modules/planning/planning-api.js";
import { api as runtimeApi } from "@/modules/runtime/api.js";
import { PREVIEW_NOTIFICATION_EVENT } from "@/modules/notifications/notification-drawer.jsx";
import { usePlanningAssistantDraft } from "@/modules/assistant/planning-assistant.js";
import { loadRelatedContacts, loadRelatedItems, RELATED_KINDS, relatedKindLabel } from "@/modules/planning/planning-related-items.js";
import { ControlBar } from "@/components/control-bar";
import { Button } from "@/components/ui/button";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Drawer, DrawerClose, DrawerContent, DrawerFooter, DrawerSectionHeader } from "@/components/form-surface";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { PlanningCalendar } from "@/modules/calendar/planning-calendar.jsx";
import { BookingPlanningCalendar } from "@/modules/calendar/booking-planning-calendar.jsx";
import { PlanningDailyTodo } from "@/modules/daily-todo/planning-daily-todo.jsx";
import { RelatedChoiceCard } from "@/modules/planning/planning-related-card.jsx";
import { PlanningDatePicker } from "@/modules/planning/planning-date-picker.jsx";
import { planningNotePath } from "../../../shared/modules/assistant/assistant-note-tasks.js";
import { scheduleError } from "../../../shared/modules/calendar/planning-calendar.js";
import { BOOKING_CALENDAR_ID } from "../../../shared/modules/calendar/booking-calendar.js";
import { BIRTHDAY_CALENDAR_ID, BIRTHDAY_RECURRENCE, birthdayCalendarTaskError } from "../../../shared/modules/calendar/birthday-calendar.js";
import { SUBSCRIPTION_CALENDAR_ID, SUBSCRIPTION_REMINDER_MAX_DAYS, SUBSCRIPTION_REMINDER_TIME, subscriptionAmountInput, subscriptionAmountMinor, subscriptionCalendarTaskError } from "../../../shared/modules/calendar/subscription-calendar.js";
import { SubscriptionCurrencySelect } from "@/modules/calendar/subscription-currency-select.jsx";
import { RECURRENCE_OPTIONS, recurrenceError } from "../../../shared/modules/planning/planning-recurrence.js";
import { PlanningKanban } from "@/modules/kanban/planning-kanban.jsx";
import { PlanningNotes } from "@/modules/planning/planning-notes.jsx";
import { PlanningCanvas } from "@/modules/planning/planning-canvas.jsx";
import { useIsMobile } from "@/hooks/use-mobile";
import { usePlanningSpaceSelection } from "@/modules/planning/planning-space-switcher.jsx";
import { AddFab } from "@/components/add-fab";
import { WishPurchaseReview } from "@/modules/wishlist/wish-purchase-review";
import { WishSubscription } from "@/modules/wishlist/wish-subscription";
import { WishPurchaseCare } from "@/modules/wishlist/wish-purchase-care";
import { subscriptionItem } from "../../../shared/modules/planning/subscription-renewal.js";
import { purchaseCareItem } from "../../../shared/modules/planning/purchase-care.js";
import { plannedPurchaseItem } from "../../../shared/modules/planning/purchase-plan.js";
import "./planning-space.css";
import { useSession } from "@/modules/auth/session.jsx";
import { isPlanningSectionEnabled, resolvePlanningSectionId } from "../../../shared/modules/profile/profile-planning.js";
import { APP_HOME } from "@/modules/shell/home-path.jsx";

export const PLANNING_TABS = [
  { id: "goals", label: "Цели", icon: Target },
  { id: "projects", label: "Проекты", icon: FolderKanban },
  { id: "canvas", label: "Холст", icon: Network },
  { id: "notes", label: "Заметки", icon: FileText },
  { id: "kanban", label: "Kanban-доска", icon: Columns3 },
  { id: "calendar", label: "Календарь", icon: CalendarDays },
  { id: "todo", label: "To Do на каждый день", icon: ListTodo },
];
const EMPTY_TASK = { contactIds: [], attendeeUserIds: [], location: "", title: "", description: "", expectedResult: "", actualResult: "", status: "todo", dueOn: "", startTime: "", durationMinutes: 60, recurrence: null, relatedItems: [] };
const reminderDayPlural = new Intl.PluralRules("ru-RU");
const reminderDays = { one: "день", few: "дня", many: "дней" };
const subscriptionReminderOptions = [
  { value: "off", label: "Не напоминать" },
  { value: "0", label: "В день списания" },
  ...Array.from({ length: SUBSCRIPTION_REMINDER_MAX_DAYS }, (_, index) => {
    const days = index + 1;
    return { value: String(days), label: `За ${days} ${reminderDays[reminderDayPlural.select(days)]}` };
  }),
];
function TaskEditor({ task, columns, onClose, onSave, onDelete, searchContacts, variant = "task" }) {
  const id = useId();
  const mobile = useIsMobile();
  const subscriptions = variant === "subscription";
  const birthdays = variant === "birthday";
  const previewSubscriptions = useSession()?.user?.previewSubscriptionNotifications;
  const [form, setForm] = useState({
    ...EMPTY_TASK,
    ...task,
    dueOn: task.dueOn || "",
    startTime: subscriptions || birthdays || task.unscheduled ? "" : task.startTime || (task.id ? "" : "09:00"),
    durationMinutes: subscriptions || birthdays ? 30 : task.durationMinutes || 60,
    recurrence: task.recurrence || (!task.id && subscriptions ? { frequency: "monthly", until: "" } : birthdays ? BIRTHDAY_RECURRENCE : null),
    amount: task.subscriptionPrice ? subscriptionAmountInput(task.subscriptionPrice) : "",
    currency: task.subscriptionPrice?.currency || "RUB",
    reminderDays: task.subscriptionReminder ? String(task.subscriptionReminder.daysBefore) : "off",
  });
  const reminderTimeZone = task.subscriptionReminder?.timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone || "Europe/Moscow";
  const [busy, setBusy] = useState(false);
  const [reminderCheck, setReminderCheck] = useState("idle");
  const [error, setError] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [choices, setChoices] = useState([]);
  const [choicesLoaded, setChoicesLoaded] = useState(false);
  const [relatedOpen, setRelatedOpen] = useState(Boolean(task.openRelated));
  const [failedKinds, setFailedKinds] = useState([]);
  const [choicesLoading, setChoicesLoading] = useState(true);
  const [relatedSearch, setRelatedSearch] = useState("");
  const [relatedKind, setRelatedKind] = useState("all");
  const [contactResults, setContactResults] = useState(null);
  useEffect(() => {
    if ((!relatedOpen && !(task.relatedItems || []).length) || choicesLoaded) return;
    let live = true;
    loadRelatedItems().then(({ items, failedKinds: failed }) => { if (live) { setChoices(items); setFailedKinds(failed); } })
      .catch(() => { if (live) setFailedKinds(RELATED_KINDS.map(({ id }) => id)); })
      .finally(() => { if (live) { setChoicesLoading(false); setChoicesLoaded(true); } });
    return () => { live = false; };
  }, [relatedOpen, choicesLoaded, task.relatedItems]);
  useEffect(() => {
    if (!relatedOpen || !["all", "contact"].includes(relatedKind) || !relatedSearch.trim()) { setContactResults(null); return; }
    let live = true;
    setContactResults(null);
    const timer = setTimeout(() => loadRelatedContacts(relatedSearch)
      .then((contacts) => { if (live) setContactResults(contacts); })
      .catch(() => { if (live) setContactResults([]); }), 250);
    return () => { live = false; clearTimeout(timer); };
  }, [relatedOpen, relatedKind, relatedSearch]);
  const change = (key, value) => { setError(""); setForm((current) => ({ ...current, [key]: value })); };
  const toggleRelated = (item) => setForm((current) => {
    const selected = current.relatedItems || [];
    const exists = selected.some(({ kind, id }) => kind === item.kind && id === item.id);
    if (!exists && selected.length >= 30) { setError("К задаче можно прикрепить до 30 объектов."); return current; }
    return { ...current, relatedItems: exists ? selected.filter(({ kind, id }) => kind !== item.kind || id !== item.id) : [...selected, item] };
  });
  const availableChoices = contactResults ? [...choices.filter((item) => item.kind !== "contact"), ...contactResults] : choices;
  const visibleChoices = availableChoices.filter((item) => (relatedKind === "all" || item.kind === relatedKind) && `${item.title} ${item.snippet || ""}`.toLocaleLowerCase("ru").includes(relatedSearch.trim().toLocaleLowerCase("ru")));
  const save = async (event) => {
    event.preventDefault();
    if (busy) return;
    const amountMinor = subscriptions ? subscriptionAmountMinor(form.amount, form.currency) : null;
    if (subscriptions && form.amount.trim() && amountMinor === null) {
      setError("Укажите допустимую сумму в выбранной валюте");
      return;
    }
    const invalid = (subscriptions && subscriptionCalendarTaskError(form)) || (birthdays && birthdayCalendarTaskError(form)) || (form.attendeeUserIds.length && !form.dueOn ? "Укажите дату встречи с участниками" : "") || scheduleError({ ...form, startTime: subscriptions || birthdays ? "" : form.dueOn ? form.startTime : "" }) || recurrenceError(form);
    if (invalid) { setError(invalid); return; }
    setBusy(true);
    setError("");
    try {
      const payload = {
        title: form.title.trim(),
        description: form.description.trim(),
        location: form.location.trim(),
        columnId: form.columnId || columns[0]?.id,
        completed: form.completed ?? false,
        dueOn: form.dueOn,
        startTime: form.dueOn ? form.startTime : "",
        durationMinutes: form.durationMinutes || 60,
        recurrence: form.recurrence,
      };
      await onSave(task.id, birthdays ? {
        title: payload.title,
        dueOn: payload.dueOn,
        contactIds: form.contactIds,
      } : subscriptions ? {
        ...payload,
        subscriptionPrice: amountMinor === null ? null : { amountMinor, currency: form.currency },
        subscriptionReminder: form.reminderDays === "off" ? null : { daysBefore: Number(form.reminderDays), timeZone: reminderTimeZone },
      } : {
        ...payload,
        expectedResult: form.expectedResult.trim(),
        actualResult: form.actualResult.trim(),
        contactIds: form.contactIds,
        attendeeUserIds: form.attendeeUserIds,
        relatedItems: (form.relatedItems || []).map(({ kind, id, title }) => ({ kind, id, title })),
      });
      task.onCreated?.();
      onClose();
    } catch (cause) { setError(cause.message); } finally { setBusy(false); }
  };
  const remove = async () => {
    if (busy) return;
    setBusy(true);
    setError("");
    try { await onDelete(task.id); onClose(); }
    catch (cause) { setError(cause.message); }
    finally { setBusy(false); setConfirmDelete(false); }
  };
  const testReminder = async () => {
    if (!previewSubscriptions || !task.id || reminderCheck === "pending" || busy) return;
    setReminderCheck("pending");
    setError("");
    try {
      await runtimeApi.post(`/notifications/preview/subscriptions/${encodeURIComponent(task.id)}`, {});
      window.dispatchEvent(new Event(PREVIEW_NOTIFICATION_EVENT));
      setReminderCheck("delivered");
    } catch (cause) {
      setError(cause.message);
      setReminderCheck("idle");
    }
  };
  const cancelRelated = () => { if (task.relatedOnly) onClose(); else setRelatedOpen(false); };
  const finishRelated = () => {
    if (task.relatedOnly) {
      task.onRelatedSelected?.((form.relatedItems || []).map((item) => availableChoices.find(({ kind, id }) => kind === item.kind && id === item.id) || item));
      onClose();
    } else setRelatedOpen(false);
  };
  const serviceUrlValid = subscriptions && form.location && !subscriptionCalendarTaskError({ ...form, dueOn: form.dueOn || "2000-01-01" });
  const editorTitle = subscriptions ? (task.id ? "Редактировать подписку" : "Новая подписка") : birthdays ? (task.id ? "Редактировать день рождения" : "Новый день рождения") : (task.id ? "Редактировать задачу" : "Новая задача");
  const deleteLabel = subscriptions ? "Удалить подписку" : birthdays ? "Удалить день рождения" : task.recurrence ? "Удалить всю серию" : "Удалить задачу";
  return <>
    <Drawer open onOpenChange={(open) => { if (!open && !busy) { if (relatedOpen) cancelRelated(); else onClose(); } }} swipeDirection={mobile ? "down" : "right"}>
      <DrawerContent className="rollapp-body app-drawer--form">
        {relatedOpen ? <section className="planning-related__screen" aria-label="Выбор связанных объектов">
          <DrawerSectionHeader title="Связанные объекты" description="Выберите объекты для этой задачи"
            startAction={<Button data-control-icon variant="outline" type="button" onClick={cancelRelated} aria-label="Назад к задаче"><ArrowLeft aria-hidden="true" /></Button>} />
          <div id={`${id}-related-picker`} className="planning-related__screen-body">
            {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
            <div className="planning-related__search"><Search size={18} aria-hidden="true" /><Input id={`${id}-related-search`} aria-label="Поиск по объектам" placeholder="Найти объект" value={relatedSearch} onChange={(event) => setRelatedSearch(event.target.value)} /></div>
            <div className="planning-related__kinds" role="group" aria-label="Раздел объектов">{[{ id: "all", label: "Все" }, ...RELATED_KINDS].map(({ id: kind, label }) => <Button variant="ghost" key={kind} type="button" aria-pressed={relatedKind === kind} onClick={() => setRelatedKind(kind)}>{label}</Button>)}</div>
            <div className="planning-related__choices" role="group" aria-label="Доступные объекты">{choicesLoading ? <p className="planning-related__message" role="status">Загружаем объекты…</p> : visibleChoices.length ? visibleChoices.map((item) => <RelatedChoiceCard key={`${item.kind}:${item.id}`} item={item} selected={(form.relatedItems || []).some(({ kind, id }) => kind === item.kind && id === item.id)} onToggle={toggleRelated} />) : <p className="planning-related__message">Объекты не найдены.</p>}</div>
            {failedKinds.length > 0 && <p role="status" className="planning-related__message">Не удалось загрузить: {failedKinds.map(relatedKindLabel).join(", ")}. Выбранные связи сохранятся.</p>}
          </div>
          <DrawerFooter className="planning-related__screen-footer"><Button type="button" onClick={finishRelated}>Готово{form.relatedItems?.length ? ` · ${form.relatedItems.length}` : ""}</Button></DrawerFooter>
        </section> : <>
        <form className="flex min-h-0 flex-1 flex-col" onSubmit={save}>
          <DrawerSectionHeader title={editorTitle}
            description={subscriptions ? "Укажите сервис, ссылку, дату следующего списания и период оплаты." : birthdays ? "Выберите человека из контактов или введите имя вручную. День рождения будет повторяться каждый год." : task.id && task.recurrence ? "Изменения применяются ко всей серии событий." : "Добавьте дату, чтобы задача появилась в календаре."}
            endAction={<DrawerClose render={<Button variant="outline" size="icon" disabled={busy} />} aria-label={subscriptions ? "Закрыть подписку" : birthdays ? "Закрыть день рождения" : "Закрыть задачу"}><X aria-hidden="true" /></DrawerClose>} />
          <div className="app-drawer-body flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4">
            {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
            <FieldGroup>
              <Field><FieldLabel htmlFor={`${id}-title`}>{subscriptions ? "Сервис" : birthdays ? "Имя" : "Название"}</FieldLabel><Input id={`${id}-title`} required maxLength={200} placeholder={subscriptions ? "Например, Яндекс Плюс" : birthdays ? undefined : "Что нужно сделать?"} value={form.title} onChange={(e) => change("title", e.target.value)} /></Field>
              {subscriptions ? <>
                <div className="grid grid-cols-2 gap-4">
                  <Field>
                    <FieldLabel htmlFor={`${id}-amount`}>Сумма списания</FieldLabel>
                    <Input id={`${id}-amount`} inputMode="decimal" maxLength={16} placeholder="Не указана"
                      value={form.amount} disabled={busy} onChange={(event) => change("amount", event.target.value)} />
                  </Field>
                  <Field>
                    <FieldLabel htmlFor={`${id}-currency`}>Валюта</FieldLabel>
                    <SubscriptionCurrencySelect id={`${id}-currency`} value={form.currency} disabled={busy}
                      className="w-full" onChange={(value) => change("currency", value)} />
                  </Field>
                </div>
                <Field><FieldLabel htmlFor={`${id}-location`}>Ссылка на сервис</FieldLabel><Input id={`${id}-location`} type="url" inputMode="url" autoCapitalize="none" autoCorrect="off" maxLength={500} placeholder="https://example.com" value={form.location} onChange={(e) => change("location", e.target.value)} />{serviceUrlValid && <a className="w-fit underline underline-offset-4" href={form.location} target="_blank" rel="noreferrer">Открыть сервис</a>}</Field>
                <Field><FieldLabel htmlFor={`${id}-description`}>Заметка</FieldLabel><Textarea id={`${id}-description`} maxLength={5000} rows={4} placeholder="Тариф, стоимость и другие детали" value={form.description} onChange={(e) => change("description", e.target.value)} /></Field>
              </> : birthdays ? <TaskContactPicker searchContacts={searchContacts} value={form.contactIds} contacts={task.contacts} max={1}
                label="Контакт" selectedLabel="Выбранный контакт" removeLabel="Убрать контакт" placeholder="Найти человека в контактах"
                description="Необязательно. Если выбрать контакт, его имя подставится выше. Без контакта сохранится имя, введённое вручную."
                onChange={(value) => change("contactIds", value)} onContactSelected={(contact) => change("title", contact.name)} disabled={busy} /> : <>
                <Field><FieldLabel htmlFor={`${id}-description`}>Описание</FieldLabel><Textarea id={`${id}-description`} maxLength={5000} rows={4} placeholder="Детали и заметки" value={form.description} onChange={(e) => change("description", e.target.value)} /></Field>
                <Field><FieldLabel htmlFor={`${id}-location`}>Локация</FieldLabel><Input id={`${id}-location`} maxLength={500} placeholder="Адрес, кабинет или ссылка на звонок" value={form.location} onChange={(e) => change("location", e.target.value)} /></Field>
                <Field><FieldLabel htmlFor={`${id}-expected-result`}>Ожидаемый результат</FieldLabel><Textarea id={`${id}-expected-result`} maxLength={5000} rows={4} placeholder="Какой результат нужно получить?" value={form.expectedResult} onChange={(e) => change("expectedResult", e.target.value)} /></Field>
                <Field><FieldLabel htmlFor={`${id}-actual-result`}>Факт</FieldLabel><Textarea id={`${id}-actual-result`} maxLength={5000} rows={4} placeholder="Что получилось на самом деле?" value={form.actualResult} onChange={(e) => change("actualResult", e.target.value)} /></Field>
                <Field className="planning-related">
                  <FieldLabel>Связанные объекты</FieldLabel>
                  {(task.relatedItems || []).filter(item => item.kind === "note").map(item => <Link key={item.id} className="text-start underline underline-offset-4" to={planningNotePath(item.id)}>Заметка «{item.title}»</Link>)}
                  <Button data-content-control="" variant="outline" id={`${id}-related-toggle`} className="planning-related__trigger" type="button" onClick={() => setRelatedOpen(true)}>
                    <span className="planning-related__trigger-icon"><Link2 size={20} aria-hidden="true" /></span>
                    <span className="planning-related__trigger-text"><strong>{(form.relatedItems || []).length ? `Выбрано: ${form.relatedItems.length}` : "Добавить связь"}</strong><small>Вишлист, здоровье, образование, контакты</small></span>
                    <ChevronDown className="planning-related__chevron" size={20} aria-hidden="true" />
                  </Button>
                  {(form.relatedItems || []).length > 0 && <div className="planning-related__selected" role="group" aria-label="Выбранные объекты">{form.relatedItems.map((item) => <RelatedChoiceCard key={`${item.kind}:${item.id}`} item={choices.find(({ kind, id }) => kind === item.kind && id === item.id) || item} selected removable onToggle={toggleRelated} />)}</div>}
                </Field>
                <TaskContactPicker searchContacts={searchContacts} value={form.contactIds} contacts={task.contacts} onChange={(value) => change("contactIds", value)} disabled={busy} />
                <TaskAttendeePicker value={form.attendeeUserIds} attendees={task.attendees} onChange={(value) => change("attendeeUserIds", value)} disabled={busy} />
                <Field><FieldLabel htmlFor={`${id}-status`}>Список</FieldLabel><Select value={form.columnId || columns[0]?.id} onValueChange={(value) => { change("columnId", value); change("completed", columns.find((column) => column.id === value)?.complete || false); }}><SelectTrigger id={`${id}-status`}><SelectValue>{columns.find((column) => column.id === (form.columnId || columns[0]?.id))?.title}</SelectValue></SelectTrigger><SelectContent><SelectGroup>{columns.map((column) => <SelectItem key={column.id} value={column.id}>{column.title}</SelectItem>)}</SelectGroup></SelectContent></Select></Field>
              </>}
              <Field><FieldLabel htmlFor={`${id}-date`}>{subscriptions ? "Следующее списание" : birthdays ? "Дата рождения" : form.recurrence ? "Начало серии" : "Дата"}</FieldLabel><PlanningDatePicker id={`${id}-date`} value={form.dueOn} onChange={(date) => { change("dueOn", date); if (!date && !birthdays) { change("recurrence", null); } }} label={subscriptions ? "Дата следующего списания" : birthdays ? "Дата рождения" : "Дата задачи"} clearable={!subscriptions && !birthdays} className="w-full" /></Field>
              {subscriptions && <Field>
                <FieldLabel htmlFor={`${id}-reminder`}>Напомнить перед списанием</FieldLabel>
                <Select value={form.reminderDays} disabled={busy} onValueChange={(value) => { if (value) change("reminderDays", value); }}>
                  <SelectTrigger id={`${id}-reminder`} className="w-full" aria-describedby={`${id}-reminder-details`}>
                    <SelectValue>{subscriptionReminderOptions.find(({ value }) => value === form.reminderDays)?.label}</SelectValue>
                  </SelectTrigger>
                  <SelectContent alignItemWithTrigger={false}>
                    <SelectGroup>{subscriptionReminderOptions.map(({ value, label }) => <SelectItem key={value} value={value}>{label}</SelectItem>)}</SelectGroup>
                  </SelectContent>
                </Select>
                <FieldDescription id={`${id}-reminder-details`}>Во «Входящих» Rollapp в {SUBSCRIPTION_REMINDER_TIME} ({reminderTimeZone}).</FieldDescription>
                {previewSubscriptions && task.id && task.subscriptionReminder && form.reminderDays !== "off" && <Button type="button"
                  variant="outline" className="self-start" disabled={busy || reminderCheck === "pending"} onClick={() => void testReminder()}>
                  Проверить напоминание
                </Button>}
                {reminderCheck === "delivered" && <FieldDescription role="status">Проверочное напоминание во «Входящих»</FieldDescription>}
              </Field>}
            {form.dueOn && !birthdays && <>
                <Field><FieldLabel htmlFor={`${id}-repeat`}>{subscriptions ? "Период оплаты" : "Повторение"}</FieldLabel><Select value={form.recurrence?.frequency || "none"} onValueChange={(frequency) => change("recurrence", frequency === "none" ? null : { frequency, until: form.recurrence?.until || "" })}><SelectTrigger id={`${id}-repeat`}><SelectValue>{RECURRENCE_OPTIONS.find(({ id }) => id === (form.recurrence?.frequency || "none"))?.label}</SelectValue></SelectTrigger><SelectContent><SelectGroup>{RECURRENCE_OPTIONS.map(({ id, label }) => <SelectItem key={id} value={id}>{label}</SelectItem>)}</SelectGroup></SelectContent></Select></Field>
                {form.recurrence && <Field><FieldLabel htmlFor={`${id}-repeat-until`}>{subscriptions ? "Последнее списание" : "Окончание повторения"}</FieldLabel><PlanningDatePicker id={`${id}-repeat-until`} value={form.recurrence.until} onChange={(until) => change("recurrence", { ...form.recurrence, until })} label={subscriptions ? "Дата последнего списания" : "Окончание повторения"} clearable className="w-full">{form.recurrence.until ? undefined : subscriptions ? "Без даты окончания" : "Без окончания"}</PlanningDatePicker><p className="text-muted-foreground text-xs">{form.recurrence.until ? "Включая выбранную дату. " : subscriptions ? "Списания повторяются без даты окончания. " : "Повторяется без ограничения по дате. "}{["monthly", "yearly"].includes(form.recurrence.frequency) && "Если такой даты нет в месяце, повтор пропускается."}{form.recurrence.frequency === "weekdays" && "С понедельника по пятницу."}</p></Field>}
                  {!subscriptions && <><Field><FieldLabel htmlFor={`${id}-time`}>Начало</FieldLabel><Input id={`${id}-time`} type="time" value={form.startTime} onChange={(event) => change("startTime", event.target.value)} /></Field>
                  <Field><FieldLabel htmlFor={`${id}-duration`}>Длительность, минут</FieldLabel><Input id={`${id}-duration`} type="number" min={15} max={1440} step={1} required value={form.durationMinutes} onChange={(event) => change("durationMinutes", event.target.value === "" ? "" : Number(event.target.value))} /></Field></>}
              </>}
            </FieldGroup>
          </div>
          <DrawerFooter className="planning-task-editor__actions gap-2" data-task-editing={task.id ? true : undefined}>
            <Button type="submit" disabled={busy || !form.title.trim()} aria-busy={Boolean(busy) || undefined}>Сохранить</Button>
            {task.id && <LinkMenu entity={"task:" + task.id} label="Действия с задачей" disabled={busy}>
              <DropdownMenuItem variant="destructive" aria-haspopup="dialog" onClick={() => setConfirmDelete(true)}><Trash2 />{deleteLabel}</DropdownMenuItem>
            </LinkMenu>}
          </DrawerFooter>
        </form>
        </>}
      </DrawerContent>
    </Drawer>
    <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
      <AlertDialogContent className="rollapp-body">
        <AlertDialogHeader><AlertDialogTitle>{subscriptions ? "Удалить подписку?" : birthdays ? "Удалить день рождения?" : task.recurrence ? "Удалить всю серию?" : "Удалить задачу?"}</AlertDialogTitle><AlertDialogDescription>{subscriptions ? `«${task.title}» и все будущие списания исчезнут из календаря.` : birthdays ? `День рождения «${task.title}» и все его повторы исчезнут из календаря.` : <>«{task.title}» исчезнет из доски и календаря.{task.recurrence && " Все повторы будут удалены."}</>}</AlertDialogDescription></AlertDialogHeader>
        <AlertDialogFooter><AlertDialogCancel disabled={busy}>Отмена</AlertDialogCancel><AlertDialogAction variant="destructive" disabled={busy} onClick={remove}>Удалить</AlertDialogAction></AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </>;
}

export function PlanningSpace() {
  const [search] = useSearchParams();
  const user = useSession()?.user;
  const requestedTab = search.get("tab");
  const activeTab = resolvePlanningSectionId(user, requestedTab);
  if (!activeTab) return <Navigate to={APP_HOME} replace />;
  if (requestedTab && !isPlanningSectionEnabled(user, requestedTab)) {
    return <Navigate to={`?tab=${activeTab}`} replace />;
  }
  const spaceId = search.get("space") || "main";
  if (activeTab === "goals" || activeTab === "projects") return <Plans key={user.id + activeTab} kind={activeTab === "goals" ? "goal" : "project"} />;
  if (activeTab === "canvas") return <PlanningCanvas />;
  if (activeTab === "notes") return <PlanningNotes />;
  if (activeTab === "kanban" && spaceId === "main") return <PlanningBoardStart />;
  if (activeTab === "calendar" && spaceId === BOOKING_CALENDAR_ID) return <BookingPlanningCalendar />;
  return <PlanningSpaceContent key={spaceId} spaceId={spaceId} activeTab={activeTab} />;
}

function PlanningBoardStart() {
  const [, setSearch] = useSearchParams();
  const { spaces = [], loading = true, error, reload, createAction } = usePlanningSpaceSelection() || {};
  const firstBoardId = spaces[0]?.id;
  useEffect(() => {
    if (loading || error || !firstBoardId) return;
    setSearch((current) => {
      const next = new URLSearchParams(current);
      next.set("space", firstBoardId);
      return next;
    }, { replace: true });
  }, [loading, error, firstBoardId, setSearch]);
  return <section className="app-page planning-space typeset typeset-rollapp planning-space--kanban">
    <h1 className="sr-only">Kanban-доска</h1>
    {!loading && !error && !firstBoardId && <AddFab actions={[createAction]} />}
    <div className="not-typeset planning-tools rollapp-body">
      {error ? <Alert variant="destructive"><AlertDescription>{error}<Button variant="outline" onClick={reload}>Повторить</Button></AlertDescription></Alert> : loading || firstBoardId ? <div className="planning-space__status" role="status"><Spinner />Загружаем доски…</div> : <EmptyState icon={Columns3} title="Пока нет досок" text="Нажмите «+», чтобы создать первую." />}
    </div>
  </section>;
}

function PlanningSpaceContent({ spaceId, activeTab }) {
  const createSpace = usePlanningSpaceSelection()?.createAction;
  const subscriptions = activeTab === "calendar" && spaceId === SUBSCRIPTION_CALENDAR_ID;
  const birthdays = activeTab === "calendar" && spaceId === BIRTHDAY_CALENDAR_ID;
  const api = planningApi(spaceId, activeTab);
  const [tasks, setTasks] = useState([]);
  const [columns, setColumns] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [editor, setEditor] = useState(null);
  const [reviewTask, setReviewTask] = useState(null);
  const reviewedCare = purchaseCareItem(reviewTask);
  const reviewedSubscription = subscriptionItem(reviewTask);
  const [assistantDraft, clearAssistantDraft] = usePlanningAssistantDraft(activeTab === "todo" ? "draft_task" : activeTab === "calendar" && !subscriptions && !birthdays ? "draft_event" : null);
  useEffect(() => {
    let current = true;
    setLoading(true);
    setError("");
    api.get("tasks").then(({ tasks: loaded, columns: loadedColumns }) => { if (current) { setTasks(loaded); setColumns(loadedColumns); } })
      .catch((cause) => { if (current) setError(cause.message); })
      .finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [retry]);
  const save = async (id, payload, { quiet = false } = {}) => {
    const { task } = id ? await api.patch(`tasks/${id}`, payload) : await api.post("tasks", payload);
    setTasks((current) => id ? current.map((item) => item.id === id ? task : item) : [...current, task]);
    if (!quiet) toast.success(subscriptions ? (id ? "Подписка сохранена" : "Подписка добавлена") : birthdays ? (id ? "День рождения сохранён" : "День рождения добавлен") : (id ? "Задача сохранена" : "Задача добавлена"));
    return task;
  };
  const edit = (task) => {
    if (subscriptionItem(task) || purchaseCareItem(task) || plannedPurchaseItem(task)) setReviewTask(task);
    else setEditor(task.sourceId ? tasks.find((item) => item.id === task.sourceId) : task);
  };
  const finishReview = (task, decision) => {
    setTasks((current) => current.map((item) => item.id === task.id ? { ...item, ...task } : item));
    if (decision.action !== "replace") setReviewTask(null);
  };
  const syncCareReminders = (reminders) => {
    setTasks((current) => [...current.filter((task) => purchaseCareItem(task)?.id !== reviewedCare.id), ...reminders]);
  };
  const remove = async (id) => {
    await api.delete(`tasks/${id}`);
    setTasks((current) => current.filter((task) => task.id !== id));
    toast.success(subscriptions ? "Подписка удалена" : birthdays ? "День рождения удалён" : "Задача удалена");
  };
  const assistantColumn = columns.find((column) => !column.complete) || columns[0];
  const task = editor || (assistantDraft && !loading && !error && assistantColumn ? {
    ...EMPTY_TASK, ...assistantDraft, unscheduled: !assistantDraft.startTime,
    columnId: assistantColumn.id, completed: false,
  } : null);
  return <section className={`app-page planning-space typeset typeset-rollapp planning-space--${activeTab}`}>
    <h1 className="sr-only">{subscriptions ? "Календарь подписок" : birthdays ? "Календарь дней рождения" : activeTab === "calendar" ? "Календарь планирования" : activeTab === "todo" ? "To Do на каждый день" : "Kanban-доска"}</h1>
    <div className="not-typeset planning-tools rollapp-body">
      {loading ? <div className="planning-space__status" role="status"><Spinner />Загружаем задачи…</div> : error ? <Alert variant="destructive"><AlertDescription>{error}<Button variant="outline" onClick={() => setRetry((value) => value + 1)}>Повторить</Button></AlertDescription></Alert> : activeTab === "kanban" ? (
        <PlanningKanban spaceId={spaceId} createSpace={createSpace} onCreate={(column) => setEditor({ ...EMPTY_TASK, unscheduled: true, columnId: column?.id, completed: column?.complete || false })} api={api} tasks={tasks} columns={columns} onTasksChange={setTasks} onColumnsChange={setColumns} onSave={save} onEdit={edit} />
      ) : activeTab === "calendar" ? (
        <PlanningCalendar subscriptions={subscriptions} birthdays={birthdays} createSpace={createSpace} deviceSync={!subscriptions && !birthdays} spaceId={spaceId} onSave={save} tasks={tasks} columns={columns} onEdit={edit} onCreate={(schedule) => setEditor({ ...EMPTY_TASK, ...(subscriptions ? { recurrence: { frequency: "monthly", until: "" }, unscheduled: true, durationMinutes: 30 } : birthdays ? { recurrence: BIRTHDAY_RECURRENCE, unscheduled: true, durationMinutes: 30 } : {}), columnId: columns[0]?.id, completed: columns[0]?.complete || false, ...schedule, ...(subscriptions || birthdays ? { startTime: "", durationMinutes: 30 } : {}) })} />
      ) : (
        <PlanningDailyTodo createSpace={createSpace} tasks={tasks} columns={columns} onSave={save} onEdit={edit} onReview={setReviewTask} onCreate={(dueOn, startTime, draft = {}) => setEditor({ ...EMPTY_TASK, ...draft, dueOn, startTime: startTime || "", unscheduled: !startTime, durationMinutes: 30, columnId: columns.find((column) => !column.complete)?.id || columns[0]?.id, completed: false })} />
      )}
    </div>
    {task && !reviewTask && <TaskEditor variant={subscriptions ? "subscription" : birthdays ? "birthday" : "task"} task={task} columns={columns} onClose={() => { setEditor(null); clearAssistantDraft(); }} onSave={save} onDelete={remove} />}
    {reviewTask && (reviewedCare ? <WishPurchaseCare key={reviewTask.id} purchaseId={reviewedCare.id}
      onClose={() => setReviewTask(null)} onChanged={syncCareReminders} />
      : reviewedSubscription ? <WishSubscription key={reviewTask.id} id={reviewedSubscription.id}
      onClose={() => setReviewTask(null)} onSaved={(task, action) => finishReview(task, { action })} />
      : <WishPurchaseReview key={reviewTask.id} purchase={plannedPurchaseItem(reviewTask)} onClose={() => setReviewTask(null)} onSaved={finishReview} />)}
  </section>;
}
