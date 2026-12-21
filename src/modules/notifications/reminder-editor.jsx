import { useId, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { Drawer, DrawerBody, DrawerClose, DrawerContent, DrawerFooter, DrawerSectionHeader } from '@/components/form-surface';
import { EditorDeleteAction } from '@/components/editor-delete-action';
import { Button } from '@/components/ui/button';
import { Field, FieldContent, FieldDescription, FieldError, FieldGroup, FieldLabel, FieldLegend, FieldSet, FieldTitle } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Item, ItemContent, ItemTitle } from '@/components/ui/item';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { PlanningDatePicker } from '@/modules/planning/planning-date-picker.jsx';
import { api } from '@/modules/runtime/api.js';

const dateFormat = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', timeZone: 'UTC' });
const frequencies = [
  { value: 'once', label: 'Один раз', description: 'В выбранные дату и время.' },
  { value: 'daily', label: 'Каждый день', description: 'Начиная с выбранной даты.' },
];

function zonedDateTime(date, timeZone) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(date);
  const values = Object.fromEntries(parts.filter(part => part.type !== 'literal').map(part => [part.type, part.value]));
  return { day: `${values.year}-${values.month}-${values.day}`, time: `${values.hour}:${values.minute}` };
}

function defaultSchedule(timeZone) {
  const fifteenMinutes = 15 * 60 * 1000;
  const future = new Date(Math.ceil((Date.now() + 30 * 60 * 1000) / fifteenMinutes) * fifteenMinutes);
  const value = zonedDateTime(future, timeZone);
  return { startOn: value.day, remindAt: value.time };
}

function scheduleSummary(draft) {
  const day = dateFormat.format(new Date(`${draft.startOn}T00:00:00Z`));
  return draft.repeatsDaily ? `Каждый день с ${day} в ${draft.remindAt}` : `${day} в ${draft.remindAt}`;
}

export function ReminderEditor({ reminder, initialTitle = '', timeZone, onAfterClose }) {
  const id = useId();
  const [requestId] = useState(() => reminder?.id ?? crypto.randomUUID());
  const heading = useRef(null);
  const current = zonedDateTime(new Date(), timeZone);
  const today = current.day;
  const [open, setOpen] = useState(true);
  const [draft, setDraft] = useState(() => reminder ? {
    title: reminder.title, startOn: reminder.startOn, remindAt: reminder.remindAt, repeatsDaily: reminder.repeatsDaily,
  } : { title: initialTitle, ...defaultSchedule(timeZone), repeatsDaily: false });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const path = reminder ? `/notifications/reminders/${reminder.id}` : '/notifications/reminders';
  const change = (name, value) => setDraft(current => ({ ...current, [name]: value }));
  const pastOneTime = !draft.repeatsDaily && `${draft.startOn}T${draft.remindAt}` <= `${current.day}T${current.time}`;

  async function save(event) {
    event.preventDefault();
    if (busy || pastOneTime) return;
    setBusy(true);
    setError('');
    try {
      if (reminder) await api.patch(path, draft);
      else await api.post(path, { ...draft, id: requestId, timeZone });
      setOpen(false);
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }

  return <Drawer open={open} onOpenChange={value => { if (!busy) setOpen(value); }} onAfterClose={onAfterClose}>
      <DrawerContent className="app-drawer--form rollapp-body" aria-labelledby={`${id}-heading`} initialFocus={heading}>
        <DrawerSectionHeader title={reminder ? 'Редактировать напоминание' : 'Новое напоминание'} titleId={`${id}-heading`} titleRef={heading}
          endAction={<DrawerClose render={<Button data-control-icon type="button" variant="outline" size="icon" disabled={busy} />} aria-label="Закрыть редактор напоминания"><X aria-hidden="true" /></DrawerClose>} />
        <form className="flex min-h-0 flex-1 flex-col" onSubmit={save}>
          <DrawerBody>
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor={`${id}-title`}>О чём напомнить</FieldLabel>
                <Input id={`${id}-title`} value={draft.title} onChange={event => change('title', event.target.value)}
                  required maxLength={160} disabled={busy} placeholder="Например, полить цветы" />
              </Field>
              <FieldSet>
                <FieldLegend id={`${id}-frequency`}>Как повторять</FieldLegend>
                <RadioGroup aria-labelledby={`${id}-frequency`} value={draft.repeatsDaily ? 'daily' : 'once'} disabled={busy}
                  onValueChange={value => change('repeatsDaily', value === 'daily')}>
                  {frequencies.map(({ value, label, description }) => {
                    const option = `${id}-${value}`;
                    return <FieldLabel key={value} htmlFor={option} className="has-not-data-disabled:cursor-pointer">
                      <Field orientation="horizontal" data-disabled={busy || undefined}>
                        <RadioGroupItem id={option} value={value}
                          aria-labelledby={`${option}-label`} aria-describedby={`${option}-description`} />
                        <FieldContent>
                          <FieldTitle id={`${option}-label`}>{label}</FieldTitle>
                          <FieldDescription id={`${option}-description`}>{description}</FieldDescription>
                        </FieldContent>
                      </Field>
                    </FieldLabel>;
                  })}
                </RadioGroup>
              </FieldSet>
              <div className="grid min-w-0 items-start gap-4 md:grid-cols-2">
                <Field className="min-w-0">
                  <FieldLabel htmlFor={`${id}-day`}>{draft.repeatsDaily ? 'Начать с даты' : 'Дата'}</FieldLabel>
                  <PlanningDatePicker id={`${id}-day`} value={draft.startOn} label="Дата напоминания" disabled={busy}
                    min={reminder && reminder.startOn < today ? reminder.startOn : today} onChange={value => change('startOn', value)} className="w-full" />
                </Field>
                <Field className="min-w-0">
                  <FieldLabel htmlFor={`${id}-time`}>Время</FieldLabel>
                  <Input id={`${id}-time`} type="time" value={draft.remindAt} onChange={event => change('remindAt', event.target.value)}
                    aria-describedby={`${id}-zone`} required disabled={busy} />
                  <FieldDescription id={`${id}-zone`}>Часовой пояс: {timeZone}</FieldDescription>
                </Field>
              </div>
              <Item variant="muted" render={<section />} aria-label="Расписание напоминания" aria-live="polite">
                <ItemContent>
                  <ItemTitle>Когда напомнить</ItemTitle>
                  <p className="text-rollapp-body">{scheduleSummary(draft)}</p>
                </ItemContent>
              </Item>
              {pastOneTime && <FieldError>Для разового напоминания выберите время в будущем.</FieldError>}
              {error && <FieldError>{error}</FieldError>}
            </FieldGroup>
          </DrawerBody>
          <DrawerFooter>
            <Button type="submit" disabled={busy || !draft.title.trim() || !draft.remindAt || pastOneTime}>Сохранить</Button>
            {reminder && <EditorDeleteAction label="Удалить напоминание" title="Удалить напоминание?"
              description={<span className="wrap-anywhere">{reminder.title}</span>} disabled={busy} onBusyChange={setBusy}
              onDelete={() => api.delete(path)} onDeleted={() => setOpen(false)} />}
          </DrawerFooter>
        </form>
      </DrawerContent>
    </Drawer>;
}
