import { useEffect, useId, useRef, useState } from 'react';
import { AlarmClock, ArrowLeft, Bell, Settings, CalendarCheck, CalendarDays, CreditCard, MapPin, Pill, X } from 'lucide-react';
import { Link } from 'react-router-dom';
import { MessageDrawer, MessageDrawerHeading } from '@/components/messenger';
import { ControlBar } from '@/components/control-bar';
import { EditorDeleteAction } from '@/components/editor-delete-action';
import { useNativeFormPageActive } from '@/components/mobile-form-pages';
import { Drawer, DrawerBody, DrawerClose, DrawerContent, DrawerFooter, DrawerSectionHeader } from '@/components/form-surface';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Field, FieldContent, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Item, ItemContent, ItemDescription, ItemFooter, ItemGroup, ItemMedia, ItemTitle } from '@/components/ui/item';
import { Switch } from '@/components/ui/switch';
import { EmptyState } from '@/modules/shell/page-feedback.jsx';
import { api } from '@/modules/runtime/api.js';
import { useSession } from '@/modules/auth/session.jsx';
import { ProfileMoodSettings } from '@/modules/profile/profile-mood-settings.jsx';
import { ReminderEditor } from './reminder-editor.jsx';

const path = '/notifications';
const dateFormat = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', timeZone: 'UTC' });
const formatDay = day => dateFormat.format(new Date(`${day}T00:00:00Z`));

function applicationServerKey(value) {
  const padding = '='.repeat((4 - value.length % 4) % 4);
  const bytes = atob((value + padding).replaceAll('-', '+').replaceAll('_', '/'));
  return Uint8Array.from(bytes, character => character.charCodeAt(0));
}

export const PREVIEW_NOTIFICATION_EVENT = 'rollapp:preview-subscription-notification';

export function NotificationDrawer({ userId, open, onOpenChange, canAccessHealth, previewSubscriptions = false }) {
  const { user } = useSession();
  const bell = useRef(null);
  const nativePageActive = useNativeFormPageActive();
  const restoreBell = useRef(false);
  const heading = useRef(null);
  const nextEditor = useRef(null);
  const [section, setSection] = useState('inbox');
  const [editor, setEditor] = useState(null);
  const [inbox, setInbox] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);
  const [pushRegistration, setPushRegistration] = useState(null);
  const [devicePushEnabled, setDevicePushEnabled] = useState(false);
  const notifications = inbox?.notifications ?? [];
  const unread = notifications.filter(notice => !notice.read);
  const preferences = inbox?.preferences ?? {
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, medicationReminders: false, dailyOverview: false,
    bookingEmail: true, bookingPush: false,
  };
  const reminders = inbox?.reminders ?? [];
  const [showRemoved, setShowRemoved] = useState(false);
  const storageKey = `rollapp:removed-reminders:${userId}`;
  const [removed, setRemoved] = useState(() => {
    try {
      const keys = userId && JSON.parse(localStorage.getItem(storageKey));
      return Array.isArray(keys) ? keys : [];
    } catch { return []; }
  });
  function setRemovedKeys(keys) {
    if (!keys.length) setShowRemoved(false);
    setRemoved(keys);
    try {
      if (userId) localStorage.setItem(storageKey, JSON.stringify(keys));
    } catch { /* Server preference remains disabled when storage is unavailable. */ }
  }
  const schedules = [
    ...(canAccessHealth ? [{
      key: 'medicationReminders', icon: Pill, title: 'Приём препаратов',
      schedule: 'По расписанию активных препаратов в «Здоровье»',
    }] : []),
    { key: 'dailyOverview', icon: CalendarDays, title: 'Утренний обзор', schedule: 'Задачи и встречи каждый день в 08:00' },
  ];
  const automaticReminders = schedules.filter(({ key }) => preferences[key] || !removed.includes(key));
  const deletedSchedules = schedules.filter(({ key }) => !preferences[key] && removed.includes(key));
  const enabledCount = reminders.length + automaticReminders.filter(({ key }) => preferences[key]).length;
  const subscriptionBackground = inbox?.previewSubscriptionBackground;
  const delivery = inbox?.delivery ?? {};
  const pushAvailable = Boolean(delivery.pushEnabled && delivery.pushPublicKey && 'serviceWorker' in navigator
    && 'PushManager' in window && 'Notification' in window);

  function editReminder(reminder, initialTitle) {
    nextEditor.current = { reminder, initialTitle, timeZone: preferences.timeZone };
    onOpenChange(false);
  }

  useEffect(() => {
    if (busy) return;
    const request = new AbortController();
    let pending = false;
    const refresh = async () => {
      if (pending || document.hidden) return;
      pending = true;
      try {
        if (previewSubscriptions && subscriptionBackground === false) {
          await api.post(`${path}/preview/subscriptions/check`, {}, { signal: request.signal });
        }
        const data = await api.get(open ? `${path}?preview=1` : path, { signal: request.signal });
        if (!request.signal.aborted) { setInbox(data); setError(''); }
      } catch (err) {
        if (!request.signal.aborted) setError(err.message);
      } finally { pending = false; }
    };
    void refresh();
    const timer = window.setInterval(refresh, 60_000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      request.abort();
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [open, busy, reload, previewSubscriptions, subscriptionBackground]);

  useEffect(() => {
    if (!previewSubscriptions) return;
    const refresh = () => setReload((revision) => revision + 1);
    window.addEventListener(PREVIEW_NOTIFICATION_EVENT, refresh);
    return () => window.removeEventListener(PREVIEW_NOTIFICATION_EVENT, refresh);
  }, [previewSubscriptions]);

  useEffect(() => {
    if (!open || section !== 'settings' || !pushAvailable) return;
    let current = true;
    setPushRegistration(null);
    async function preparePush() {
      try {
        const registered = await navigator.serviceWorker.register('/rollapp-notifications-sw.js', { scope: '/' });
        const ready = registered.active ? registered : await navigator.serviceWorker.ready;
        const subscription = await ready.pushManager.getSubscription();
        const status = subscription ? await api.post(`${path}/push-subscriptions/status`, { endpoint: subscription.endpoint }) : null;
        if (current) {
          setDevicePushEnabled(status?.subscribed === true);
          setPushRegistration(ready);
        }
      } catch {
        if (current) setError('Не удалось подготовить push-оповещения');
      }
    }
    void preparePush();
    return () => { current = false; };
  }, [open, section, pushAvailable]);

  async function updatePreference(key, value) {
    const data = await api.patch(`${path}/preferences`, {
      ...preferences, medicationReminders: canAccessHealth && preferences.medicationReminders, [key]: value,
    });
    setInbox(current => ({ ...current, preferences: data.preferences }));
  }

  async function savePreference(key, value) {
    setBusy(true);
    setError('');
    try {
      await updatePreference(key, value);
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }

  async function saveSubscriptionBackground(enabled) {
    setBusy(true);
    setError('');
    try {
      const data = await api.patch(`${path}/preview/subscriptions/background`, { enabled });
      setInbox(current => ({ ...current, previewSubscriptionBackground: data.previewSubscriptionBackground }));
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }

  async function savePushPreference(value) {
    setBusy(true);
    setError('');
    try {
      if (!pushAvailable || !pushRegistration) {
        throw new Error('Push-оповещения не поддерживаются на этом устройстве');
      }
      const manager = pushRegistration.pushManager;
      if (value) {
        if (Notification.permission === 'denied') throw new Error('Разрешите push-оповещения в настройках браузера');
        // Calling subscribe directly in the toggle gesture lets the browser request permission.
        const subscription = await manager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: applicationServerKey(delivery.pushPublicKey),
        });
        const serialized = subscription.toJSON();
        await api.post(`${path}/push-subscriptions`, { endpoint: serialized.endpoint, keys: serialized.keys });
        if (!preferences.bookingPush) {
          const data = await api.patch(`${path}/preferences`, {
            ...preferences, medicationReminders: canAccessHealth && preferences.medicationReminders, bookingPush: true,
          });
          setInbox(current => ({ ...current, preferences: data.preferences }));
        }
        setDevicePushEnabled(true);
      } else {
        const subscription = await manager.getSubscription();
        if (subscription) await api.delete(`${path}/push-subscriptions`, { endpoint: subscription.endpoint });
        setDevicePushEnabled(false);
        if (subscription) await subscription.unsubscribe();
      }
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }

  async function respondToBooking(notice, decision) {
    setBusy(true);
    setError('');
    try {
      const data = await api.patch(`/profile-bookings/${encodeURIComponent(notice.bookingId)}`, { decision });
      setInbox(current => ({ ...current, notifications: current.notifications.map(item => item.id === notice.id
        ? { ...item, bookingStatus: data.bookingStatus, read: true }
        : item) }));
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }

  async function markRead(ids = unread.map(notice => notice.id)) {
    setBusy(true);
    setError('');
    try {
      await api.post(`${path}/read`, { ids });
      setInbox(current => ({ ...current, notifications: current.notifications.map(notice =>
        ids.includes(notice.id) ? { ...notice, read: true } : notice) }));
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }

  // Wait until the native page host removes inert from the underlying app.
  useEffect(() => {
    if (open && nativePageActive) restoreBell.current = true;
    if (open || nativePageActive || !restoreBell.current) return;
    restoreBell.current = false;
    if (!editor && !nextEditor.current && document.activeElement === document.body) {
      bell.current?.focus({ preventScroll: true });
    }
  }, [open, nativePageActive, editor]);

  function returnToInbox() {
    setEditor(null);
    if (!editor?.mood) setReload(value => value + 1);
    onOpenChange(true);
  }

  return <><MessageDrawer triggerRef={bell} open={open} onOpenChange={onOpenChange} icon={Bell} title="Оповещения"
    triggerLabel={unread.length ? 'Оповещения, есть непрочитанные' : 'Оповещения'}
    hasUnread={Boolean(unread.length)} triggerClassName="notification-fab" initialFocus={heading} onAfterClose={() => {
      if (!nextEditor.current) return;
      setEditor(nextEditor.current);
      nextEditor.current = null;
    }}>
    <section className="messenger-directory">
      <MessageDrawerHeading heading={heading} title="Оповещения" closeLabel="Закрыть оповещения" />
      <DrawerBody key={section} className="grid gap-4">
        {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
        {!inbox && !error && <p role="status">Загружаем оповещения…</p>}
        {inbox && <>
          {section === 'inbox' ? <div className="min-w-0">
            {!notifications.length ? <EmptyState compact icon={Bell} title="Пока тихо"
              text="Новые события появятся здесь, а непрочитанные будут отмечены на колокольчике." /> :
              <ItemGroup>
                {notifications.map(notice => <NotificationRow key={notice.id} notice={notice} busy={busy}
                    canAccessHealth={canAccessHealth} canRecordMood={user.accountType !== 'business'}
                    onMood={() => { nextEditor.current = { mood: true }; onOpenChange(false); }}
                    onRead={() => markRead([notice.id])}
                    reminder={reminders.find(item => item.id === notice.reminderId)} onReminder={editReminder}
                  onBookingResponse={respondToBooking} onSelect={() => onOpenChange(false)} />)}
              </ItemGroup>}
          </div> : <div className="grid min-w-0 flex-none gap-6">
            <section className="grid min-w-0 gap-4" aria-labelledby="notification-reminders-heading">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 id="notification-reminders-heading" className="text-lg font-semibold">Напоминания</h3>
                <span role="status" className="text-caption text-muted-foreground">
                  Включено {enabledCount} из {reminders.length + automaticReminders.length}
                </span>
              </div>
              <ItemGroup aria-labelledby="notification-reminders-heading">
                {reminders.map(reminder => <div key={reminder.id} role="listitem" className="flex min-w-0 items-center gap-2">
                  <Item size="sm" variant="outline" className="h-auto min-h-12 min-w-0 flex-1 flex-nowrap justify-start text-start whitespace-normal"
                    render={<Button type="button" variant="ghost" data-content-control="" disabled={busy} />} onClick={() => editReminder(reminder)}
                    aria-label={`Редактировать напоминание ${reminder.title}`} aria-describedby={`reminder-${reminder.id}-schedule`}>
                    <ReminderContent controlId={`reminder-${reminder.id}`} icon={AlarmClock} title={reminder.title} schedule={formatReminderSchedule(reminder)} />
                  </Item>
                  <ControlBar className="shrink-0">
                    <EditorDeleteAction label="Удалить напоминание" title="Удалить напоминание?"
                      triggerLabel={`Удалить напоминание «${reminder.title}»`}
                      description={<span className="wrap-anywhere">«{reminder.title}» больше не будет срабатывать.</span>}
                      disabled={busy} onBusyChange={setBusy}
                      onDelete={() => api.delete(`${path}/reminders/${reminder.id}`)}
                      onDeleted={() => setInbox(current => ({
                        ...current, reminders: current.reminders.filter(item => item.id !== reminder.id),
                      }))} />
                  </ControlBar>
                </div>)}
                {automaticReminders.map(({ key, ...content }) => <div key={key} role="listitem" className="flex min-w-0 items-center gap-2">
                  <AutomaticReminder {...content} checked={preferences[key]} disabled={busy}
                    onCheckedChange={value => void savePreference(key, value)} />
                  <ControlBar className="shrink-0">
                    <EditorDeleteAction label="Удалить напоминание" title="Удалить напоминание?"
                      triggerLabel={`Удалить напоминание «${content.title}»`}
                      description={`«${content.title}» больше не будет срабатывать. Напоминание можно вернуть в настройках.`}
                      disabled={busy} onBusyChange={setBusy}
                      onDelete={() => updatePreference(key, false)}
                      onDeleted={() => setRemovedKeys([...new Set([...removed, key])])} />
                  </ControlBar>
                </div>)}
              </ItemGroup>
              {reminders.length + automaticReminders.length > 0
                ? <p className="text-caption text-muted-foreground">Каждый повтор сохраняется во «Входящих» отдельно.</p>
                : <p className="text-caption text-muted-foreground">Нет напоминаний</p>}
              {deletedSchedules.length > 0 && <div className="grid gap-2">
                <Button type="button" variant="ghost" aria-expanded={showRemoved} onClick={() => setShowRemoved(value => !value)}>
                  Вернуть напоминания ({deletedSchedules.length})
                </Button>
                <div className="grid gap-2">
                  {showRemoved && deletedSchedules.map(({ key, title }) => <Button key={key} type="button" variant="outline" disabled={busy}
                    className="h-auto whitespace-normal" onClick={() => setRemovedKeys(removed.filter(item => item !== key))}>
                    Вернуть «{title}»
                  </Button>)}
                </div>
              </div>}
              {previewSubscriptions && typeof subscriptionBackground === 'boolean' && <NotificationSwitch label="Подписки при закрытой вкладке"
                description="Напоминания приходят во «Входящие», пока работает локальный предпросмотр."
                checked={subscriptionBackground} disabled={busy} onCheckedChange={value => void saveSubscriptionBackground(value)} />}
            </section>
            <section className="grid gap-4 border-t pt-5" aria-labelledby="notification-delivery-heading">
              <h3 id="notification-delivery-heading" className="text-lg font-semibold">Записи на услуги</h3>
              <FieldGroup>
                <NotificationSwitch label="Email" description="Письма о новых запросах и изменениях записи."
                  checked={Boolean(delivery.emailEnabled && preferences.bookingEmail)} disabled={busy || !delivery.emailEnabled}
                  onCheckedChange={value => void savePreference('bookingEmail', value)} />
                <NotificationSwitch label="Push" description="Системное оповещение на этом устройстве."
                  checked={pushAvailable && devicePushEnabled && preferences.bookingPush}
                  disabled={busy || !pushAvailable || !pushRegistration} onCheckedChange={value => void savePushPreference(value)} />
              </FieldGroup>
            </section>
            <p className="text-caption text-muted-foreground">Часовой пояс: {preferences.timeZone}</p>
          </div>}
        </>}
      </DrawerBody>
      {error && !inbox ? <DrawerFooter>
        <Button type="button" variant="outline" onClick={() => setReload(value => value + 1)}>Повторить</Button>
      </DrawerFooter> : inbox && section === 'settings' ? <DrawerFooter>
        <Button type="button" data-control-icon variant="outline" size="icon" aria-label="Назад к оповещениям"
          onClick={() => { setSection('inbox'); heading.current?.focus(); }}><ArrowLeft aria-hidden="true" /></Button>
        <Button type="button" disabled={busy} onClick={() => editReminder(null)}>Добавить напоминание</Button>
      </DrawerFooter> : inbox ? <DrawerFooter>
        {Boolean(unread.length) && <Button type="button" className="flex-1" disabled={busy} onClick={() => void markRead()}>Прочитать всё</Button>}
        <Button type="button" variant="outline" size={unread.length ? 'icon' : 'default'}
          data-control-icon={unread.length ? '' : undefined} aria-label="Настройки" title="Настройки"
          onClick={() => { setSection('settings'); heading.current?.focus(); }}>
          {unread.length ? <Settings aria-hidden="true" /> : 'Настройки'}
        </Button>
      </DrawerFooter> : null}
    </section>
  </MessageDrawer>
  {editor?.mood ? <MoodReminder onAfterClose={returnToInbox} />
    : editor && <ReminderEditor {...editor} onAfterClose={returnToInbox} />}
  </>;
}

function MoodReminder({ onAfterClose }) {
  const { user, setSession } = useSession();
  const [open, setOpen] = useState(true);
  const [busy, setBusy] = useState(false);
  return <Drawer open={open} onOpenChange={value => { if (!busy) setOpen(value); }} onAfterClose={onAfterClose}>
    <DrawerContent className="app-drawer--form rollapp-body">
      <DrawerSectionHeader title="Настроение" endAction={
        <DrawerClose render={<Button type="button" size="icon" variant="outline" data-control-icon disabled={busy} />} aria-label="Закрыть настроение"><X /></DrawerClose>
      } />
      <ProfileMoodSettings onBusyChange={setBusy} onSaved={({ level, publicMood }) => {
        setSession(current => current.user?.id === user.id
          ? { ...current, user: { ...current.user, moodLevel: level, publicMood } } : current);
      }} />
    </DrawerContent>
  </Drawer>;
}

function formatReminderSchedule(reminder) {
  return reminder.repeatsDaily
    ? `Каждый день с ${formatDay(reminder.startOn)} в ${reminder.remindAt}`
    : `${formatDay(reminder.startOn)} в ${reminder.remindAt}`;
}

function ReminderContent({ icon: Icon, title, schedule, controlId }) {
  return <>
    <ItemMedia variant="icon" className="pt-0.5 text-muted-foreground"><Icon className="size-5" aria-hidden="true" /></ItemMedia>
    <ItemContent className="min-w-0">
      <ItemTitle id={`${controlId}-title`} className="block line-clamp-none wrap-anywhere text-rollapp-body! leading-7!">{title}</ItemTitle>
      <ItemDescription id={`${controlId}-schedule`} className="line-clamp-none">{schedule}</ItemDescription>
    </ItemContent>
  </>;
}

function AutomaticReminder({ icon, title, schedule, ...props }) {
  const id = useId();
  return <Field orientation="horizontal" className="min-w-0 flex-1 gap-2">
    <Item size="sm" variant="outline" render={<FieldLabel htmlFor={id} />}
      className="min-w-0 flex-1 cursor-pointer flex-nowrap hover:bg-muted">
      <ReminderContent icon={icon} title={title} schedule={schedule} controlId={id} />
    </Item>
    <div className="flex size-(--layout-control-size) shrink-0 items-center justify-center">
      <Switch id={id} aria-labelledby={`${id}-title`} aria-describedby={`${id}-schedule`}
        className="after:inset-1/2 after:size-(--layout-control-size) after:-translate-1/2" {...props} />
    </div>
  </Field>;
}

function NotificationSwitch({ label, description, disabled, ...props }) {
  const id = useId();
  return <Field orientation="horizontal" data-disabled={disabled || undefined} className="min-h-12 items-center">
    <FieldContent className="min-w-0">
      <FieldLabel htmlFor={id} className="text-rollapp-body">{label}</FieldLabel>
      <FieldDescription id={`${id}-description`}>{description}</FieldDescription>
    </FieldContent>
    <Switch id={id} aria-describedby={`${id}-description`} disabled={disabled} {...props} />
  </Field>;
}

function NotificationRow({ notice, busy, onBookingResponse, onSelect, canAccessHealth, canRecordMood, onMood, onRead, reminder, onReminder }) {
  const [expanded, setExpanded] = useState(false);
  const medication = notice.kind === 'medication';
  const custom = notice.kind === 'custom';
  const booking = notice.kind.startsWith('booking_');
  const bookingRequest = notice.kind === 'booking_request';
  const nearbyFriend = custom && notice.nearbyFriend === true;
  const subscriptionCharge = custom && notice.subscriptionCharge === true;
  const Icon = booking ? CalendarCheck : nearbyFriend ? MapPin : subscriptionCharge ? CreditCard : custom ? Bell : medication ? Pill : CalendarDays;
  const title = booking ? notice.title : custom ? notice.title : medication ? 'Напоминание о приёме препаратов' : 'Утренний обзор';
  const category = booking ? 'Запись' : nearbyFriend ? 'Друзья' : subscriptionCharge ? 'Подписки' : custom ? 'Напоминание' : medication ? 'Здоровье' : 'Обзор дня';
  const destination = nearbyFriend ? '/app/friends/map' : medication ? '/app/spheres/health?tab=medications' : `/app/planning?tab=todo&date=${notice.localDay}`;
  const responseLabel = bookingRequest && notice.bookingStatus !== 'pending'
    ? notice.bookingStatus === 'confirmed' ? 'Запрос подтверждён' : notice.bookingStatus === 'declined' ? 'Запрос отклонён' : 'Запрос закрыт'
    : '';
  const personal = custom && !nearbyFriend && !subscriptionCharge;
  const subject = personal ? notice.title?.trim().toLowerCase() : '';
  const mood = canRecordMood && /^(указать|отметить|записать) настроение[.!]?$/.test(subject);
  const sleep = canAccessHealth && /^(указать|отметить|записать) сон[.!]?$/.test(subject);
  const actionDestination = sleep ? `/app/spheres/health?tab=sleep&date=${notice.localDay}`
    : notice.actionPath || destination;
  const linked = sleep || (!personal && (!bookingRequest || (responseLabel && notice.actionPath)));
  const trigger = linked ? <Link to={actionDestination} onClick={onSelect} />
    : mood ? <Button type="button" data-content-control="" variant="ghost" onClick={onMood} />
    : personal ? <Button type="button" data-content-control="" variant="ghost" aria-expanded={expanded} onClick={() => setExpanded(value => !value)} />
    : undefined;
  return <div role="listitem" className="min-w-0">
    <Item size="sm" variant={notice.read ? 'default' : 'muted'} className="h-auto min-h-12 w-full items-start text-start whitespace-normal"
      render={trigger}>
      <ItemMedia variant="icon" className="pt-1 text-muted-foreground"><Icon aria-hidden="true" /></ItemMedia>
      <ItemContent className="min-w-0">
        <ItemTitle className="block line-clamp-none wrap-anywhere text-rollapp-body! leading-7!">{title}</ItemTitle>
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="secondary">{category}</Badge>
          <time className="text-caption text-muted-foreground" dateTime={notice.scheduledAt}>
            {formatDay(notice.localDay)}, {notice.localTime}
          </time>
        </div>
        {notice.preview && <ItemDescription className="line-clamp-none wrap-anywhere">{notice.preview}</ItemDescription>}
        {responseLabel && <ItemDescription>{responseLabel}</ItemDescription>}
      </ItemContent>
      {!notice.read && <span className="mt-2 size-2 shrink-0 rounded-full bg-primary"><span className="sr-only">Непрочитанное</span></span>}
      {bookingRequest && notice.bookingStatus === 'pending' && <ControlBar as={ItemFooter} className="flex-wrap">
        {notice.bookingPriceRub > 0
          ? <Button nativeButton={false} role="link" render={<Link to={notice.actionPath} />} onClick={onSelect}>Проверить перевод</Button>
          : <>
            <Button type="button" disabled={busy} onClick={() => void onBookingResponse(notice, 'confirm')}>Подтвердить</Button>
            <Button type="button" variant="outline" disabled={busy} onClick={() => void onBookingResponse(notice, 'decline')}>Отклонить</Button>
          </>}
      </ControlBar>}
    </Item>
    {expanded && personal && <div className="flex flex-wrap gap-2 px-2 pb-2">
      {!notice.read && <Button type="button" disabled={busy} onClick={onRead}>Прочитано</Button>}
      <Button type="button" variant="outline" disabled={busy} onClick={() => onReminder(reminder, notice.title)}>
        {reminder ? 'Изменить напоминание' : 'Напомнить ещё раз'}
      </Button>
    </div>}
  </div>;
}
