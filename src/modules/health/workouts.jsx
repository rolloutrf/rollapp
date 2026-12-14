import { EmptyState } from "@/modules/shell/page-feedback.jsx";
import { PlanningDatePicker } from "@/modules/planning/planning-date-picker.jsx";
import { CardDragHandle } from "@/components/card-drag-handle";
import { useEffect, useId, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  Activity,
  AlertTriangle,
  Bike,
  CalendarDays,
  CheckCircle2,
  CircleMinus,
  Clock3,
  Dumbbell,
  Flame,
  Footprints,
  Gauge,
  Route,
  Timer,
  Trophy,
  Waves,
  X,
} from "lucide-react";
import { api } from "@/modules/runtime/api.js";
import { CollectionSnippet } from "@/modules/card/collection-snippet.jsx";
import { CollectionSnippetBadge } from "@/modules/card/collection-snippet-media.jsx";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { ControlBar } from "@/components/control-bar";
import { Drawer, DrawerBody, DrawerClose, DrawerContent, DrawerFooter, DrawerSectionHeader } from "@/components/form-surface";
import { Field, FieldDescription, FieldLabel, FieldSet } from "@/components/ui/field";
import { HealthDayNavigation } from "@/components/health-day-navigation";
import { Input } from "@/components/ui/input";
import { PageActionButton } from "@/components/page-action-button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { canAutofocusForm } from "@/hooks/use-mobile";
import { useCardReorder } from "@/hooks/use-card-reorder";
import { useSphereSharing } from "@/modules/access/sphere-sharing.jsx";
import {
  EducationItemListMenu, EducationListDrawer, EducationListNavigation, EducationSectionHeader,
} from "@/modules/education/education-lists.jsx";
import {
  educationApiListId, educationItemsInList, educationListSelection,
  mergeEducationListOrder, UNLISTED_EDUCATION_LIST_ID,
} from "@/modules/education/education-lists.js";
import { localDateInputValue, sortWorkouts } from "@/modules/health/workouts.js";
import { HealthDayEmpty, useHealthDay } from "./health-day.jsx";

const WORKOUT_TYPES = {
  strength: { label: "Силовая", defaultTitle: "Силовая тренировка", icon: Dumbbell },
  running: { label: "Бег", defaultTitle: "Пробежка", icon: Activity },
  walking: { label: "Ходьба", defaultTitle: "Ходьба", icon: Footprints },
  cycling: { label: "Велосипед", defaultTitle: "Велотренировка", icon: Bike },
  swimming: { label: "Плавание", defaultTitle: "Тренировка в бассейне", icon: Waves },
  mobility: { label: "Мобильность", defaultTitle: "Мобильность и растяжка", icon: Activity },
  team_sport: { label: "Игровой спорт", defaultTitle: "Игровая тренировка", icon: Trophy },
  other: { label: "Другое", defaultTitle: "Тренировка", icon: Activity },
};

const WORKOUT_STATUS = {
  planned: { label: "Запланирована", variant: "default", icon: Clock3 },
  completed: { label: "Завершена", variant: "secondary", icon: CheckCircle2 },
  skipped: { label: "Пропущена", variant: "outline", icon: CircleMinus },
};

const WORKOUT_INTENSITY = {
  light: "Лёгкая",
  moderate: "Средняя",
  high: "Высокая",
};

function emptyWorkout(initialListId = "") {
  return {
    title: "",
    workoutType: "strength",
    status: "completed",
    workoutOn: localDateInputValue(),
    startTime: "",
    durationMinutes: "",
    intensity: "moderate",
    distanceKm: "",
    calories: "",
    notes: "",
    listId: initialListId,
  };
}

function workoutForm(workout, initialListId, day) {
  if (!workout) {
    const form = emptyWorkout(initialListId);
    return day ? { ...form, workoutOn: day } : form;
  }
  return {
    title: workout.title || "",
    workoutType: workout.workoutType || "strength",
    status: workout.status || "completed",
    workoutOn: workout.workoutOn || localDateInputValue(),
    startTime: workout.startTime || "",
    durationMinutes: workout.durationMinutes == null ? "" : String(workout.durationMinutes),
    intensity: workout.intensity || "moderate",
    distanceKm: workout.distanceKm == null ? "" : String(workout.distanceKm),
    calories: workout.calories == null ? "" : String(workout.calories),
    notes: workout.notes || "",
    listId: workout.listId || "",
  };
}

function formatDate(value) {
  const [year, month, day] = String(value || "").split("-").map(Number);
  if (!year || !month || !day) return "Дата не указана";
  return new Intl.DateTimeFormat("ru-RU", { weekday: "short", day: "numeric", month: "long" })
    .format(new Date(year, month - 1, day, 12))
    .replace(/^./, (letter) => letter.toUpperCase());
}

function formatDistance(value) {
  return new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 }).format(Number(value) || 0);
}

function WorkoutCard({
  workout, dragDescriptionId, lists, moveDisabled, moving, onCreateList, onDelete, onEdit, onMove, onMoveToList,
  draggable = true,
}) {
  const status = WORKOUT_STATUS[workout.status] || WORKOUT_STATUS.completed;
  const type = WORKOUT_TYPES[workout.workoutType] || WORKOUT_TYPES.other;
  const StatusIcon = status.icon;
  const TypeIcon = type.icon;
  return (
    <CollectionSnippet
      title={workout.title}
      media={{ icon: TypeIcon }}
      status={<CollectionSnippetBadge variant={status.variant} icon={StatusIcon}>{status.label}</CollectionSnippetBadge>}
      openButton={onEdit && {
        "data-card-drag-trigger": draggable ? "" : undefined,
        "aria-describedby": dragDescriptionId,
        className: draggable ? "cursor-grab active:cursor-grabbing" : undefined,
        "aria-haspopup": "dialog",
        "aria-label": draggable ? `Открыть и переместить тренировку «${workout.title}»` : `Открыть тренировку «${workout.title}»`,
        title: draggable ? "Нажмите, чтобы редактировать. Перетащите, чтобы изменить порядок" : undefined,
        onClick: () => onEdit(workout),
        onKeyDown: (event) => {
          if (!draggable) return;
          if (["ArrowLeft", "ArrowUp"].includes(event.key)) {
            event.preventDefault();
            onMove(workout.id, -1);
          }
          if (["ArrowRight", "ArrowDown"].includes(event.key)) {
            event.preventDefault();
            onMove(workout.id, 1);
          }
        },
      }}
      menu={
        <EducationItemListMenu
          currentListId={workout.listId}
          disabled={moveDisabled}
          itemLabel="тренировку"
          itemTitle={workout.title}
          lists={lists}
          moving={moving}
          onCreateList={onCreateList}
          onDelete={() => onDelete(workout)}
          onMove={(listId) => onMoveToList(workout, listId)}
        />
      }
    >
      <div className="flex items-center gap-2">
        <TypeIcon className="size-4" aria-hidden="true" />
        <span>{type.label}</span>
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-2">
        <span className="flex items-center gap-2">
          <CalendarDays className="size-4" aria-hidden="true" />
          {formatDate(workout.workoutOn)}{workout.startTime ? ` · ${workout.startTime}` : ""}
        </span>
        {workout.durationMinutes && (
          <span className="flex items-center gap-2">
            <Timer className="size-4" aria-hidden="true" />
            {workout.durationMinutes} мин
          </span>
        )}
        {workout.distanceKm && (
          <span className="flex items-center gap-2">
            <Route className="size-4" aria-hidden="true" />
            {formatDistance(workout.distanceKm)} км
          </span>
        )}
        {workout.calories && (
          <span className="flex items-center gap-2">
            <Flame className="size-4" aria-hidden="true" />
            {workout.calories} ккал
          </span>
        )}
        <span className="flex items-center gap-2">
          <Gauge className="size-4" aria-hidden="true" />
          {WORKOUT_INTENSITY[workout.intensity] || WORKOUT_INTENSITY.moderate}
        </span>
      </div>
      {workout.notes && <p className="line-clamp-3 text-pretty">{workout.notes}</p>}
    </CollectionSnippet>
  );
}

function WorkoutDrawer({ day, initialListId = "", lists = [], open, workout, onOpenChange, onSaved }) {
  const formId = useId();
  const [form, setForm] = useState(() => emptyWorkout());
  const [saving, setSaving] = useState(false);
  const saveLock = useRef(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    setForm(workoutForm(workout, initialListId, day));
    setSaving(false);
    setError("");
  }, [day, initialListId, open, workout]);

  const update = (field, value) => setForm((current) => ({ ...current, [field]: value }));

  async function submit(event) {
    event.preventDefault();
    if (saveLock.current) return;
    saveLock.current = true;
    setSaving(true);
    setError("");
    const type = WORKOUT_TYPES[form.workoutType] || WORKOUT_TYPES.other;
    const payload = { ...form, title: form.title.trim() || type.defaultTitle };
    try {
      const path = workout ? `/health/workouts/${encodeURIComponent(workout.id)}` : "/health/workouts";
      const { workout: savedWorkout } = workout
        ? await api.patch(path, payload)
        : await api.post(path, payload);
      onSaved(savedWorkout);
      onOpenChange(false);
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      saveLock.current = false;
      setSaving(false);
    }
  }

  return (
    <Drawer
      open={open}
      onOpenChange={(nextOpen) => !saveLock.current && onOpenChange(nextOpen)}
    >
      <DrawerContent
        className="rollapp-body app-drawer--form"
      >
        <form className="flex min-h-0 min-w-0 flex-1 flex-col" onSubmit={submit}>
          <DrawerSectionHeader
            title={workout ? "Редактировать тренировку" : day ? "Записать тренировку" : "Добавить тренировку"}
            description={day ? formatDate(day) : "Зафиксируйте тренировку или запланируйте следующую."}
            endAction={<DrawerClose render={<Button variant="ghost" size="icon" type="button" disabled={saving} />} aria-label="Закрыть форму тренировки"><X aria-hidden="true" /></DrawerClose>}
          />

          <DrawerBody className="flex flex-col gap-4">
            {error && (
              <Alert variant="destructive">
                <AlertTriangle aria-hidden="true" />
                <AlertTitle>Не удалось сохранить тренировку</AlertTitle>
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            )}

          <FieldSet disabled={saving} className="min-w-0">
            <div className="flex flex-col gap-4">
              <Field>
                <FieldLabel htmlFor={`${formId}-type`}>Тип тренировки</FieldLabel>
                <Select value={form.workoutType} onValueChange={(value) => update("workoutType", value)}>
                  <SelectTrigger className="min-h-12 w-full text-base" id={`${formId}-type`}>
                    <SelectValue>{(value) => WORKOUT_TYPES[value]?.label || "Выберите тип"}</SelectValue>
                  </SelectTrigger>
                  <SelectContent className="education-form-select-content rollapp-body" align="start" alignItemWithTrigger={false}>
                    {Object.entries(WORKOUT_TYPES).map(([value, type]) => <SelectItem key={value} value={value}>{type.label}</SelectItem>)}
                  </SelectContent>
                </Select>
              </Field>
              <Field>
                <FieldLabel htmlFor={`${formId}-status`}>Статус</FieldLabel>
                <Select value={form.status} onValueChange={(value) => update("status", value)}>
                  <SelectTrigger className="min-h-12 w-full text-base" id={`${formId}-status`}>
                    <SelectValue>{(value) => WORKOUT_STATUS[value]?.label || "Выберите статус"}</SelectValue>
                  </SelectTrigger>
                  <SelectContent className="education-form-select-content rollapp-body" align="start" alignItemWithTrigger={false}>
                    {Object.entries(WORKOUT_STATUS).map(([value, status]) => <SelectItem key={value} value={value}>{status.label}</SelectItem>)}
                  </SelectContent>
                </Select>
              </Field>
              <Field>
                <FieldLabel htmlFor={`${formId}-list`}>Список</FieldLabel>
                <Select
                  value={form.listId || UNLISTED_EDUCATION_LIST_ID}
                  onValueChange={(value) => update("listId", educationApiListId(value))}
                >
                  <SelectTrigger className="min-h-12 w-full text-base" id={`${formId}-list`}>
                    <SelectValue>{(value) => value === UNLISTED_EDUCATION_LIST_ID
                      ? "Не отсортированные"
                      : lists.find((list) => list.id === value)?.title || "Выберите список"}</SelectValue>
                  </SelectTrigger>
                  <SelectContent className="education-form-select-content rollapp-body" align="start" alignItemWithTrigger={false}>
                    <SelectItem value={UNLISTED_EDUCATION_LIST_ID}>Не отсортированные</SelectItem>
                    {lists.map((list) => <SelectItem value={list.id} key={list.id}>{list.title}</SelectItem>)}
                  </SelectContent>
                </Select>
              </Field>
            </div>

            <Field>
              <FieldLabel htmlFor={`${formId}-title`}>Название</FieldLabel>
              <Input
                className="min-h-12 text-base"
                id={`${formId}-title`}
                maxLength={160}
                autoFocus={canAutofocusForm()}
                placeholder={WORKOUT_TYPES[form.workoutType]?.defaultTitle || "Тренировка"}
                value={form.title}
                onChange={(event) => update("title", event.target.value)}
              />
              <FieldDescription>Если оставить пустым, название подставится по типу тренировки.</FieldDescription>
            </Field>

            <div className="flex flex-col gap-4">
              {!day && <Field>
                <FieldLabel htmlFor={`${formId}-date`}>Дата</FieldLabel>
                <PlanningDatePicker
                  className="w-full justify-between"
                  id={`${formId}-date`}
                  label="Дата"
                  value={form.workoutOn}
                  onChange={(date) => update("workoutOn", date)}
                />
              </Field>}
              <Field>
                <FieldLabel htmlFor={`${formId}-time`}>Время</FieldLabel>
                <Input
                  className="min-h-12 text-base"
                  id={`${formId}-time`}
                  type="time"
                  value={form.startTime}
                  onChange={(event) => update("startTime", event.target.value)}
                />
              </Field>
            </div>

            <div className="flex flex-col gap-4">
              <Field>
                <FieldLabel htmlFor={`${formId}-duration`}>Длительность, мин</FieldLabel>
                <Input
                  className="min-h-12 text-base"
                  id={`${formId}-duration`}
                  type="number"
                  min={5}
                  max={720}
                  inputMode="numeric"
                  placeholder="60"
                  value={form.durationMinutes}
                  onChange={(event) => update("durationMinutes", event.target.value)}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor={`${formId}-intensity`}>Интенсивность</FieldLabel>
                <Select value={form.intensity} onValueChange={(value) => update("intensity", value)}>
                  <SelectTrigger className="min-h-12 w-full text-base" id={`${formId}-intensity`}>
                    <SelectValue>{(value) => WORKOUT_INTENSITY[value] || "Выберите интенсивность"}</SelectValue>
                  </SelectTrigger>
                  <SelectContent className="education-form-select-content rollapp-body" align="start" alignItemWithTrigger={false}>
                    {Object.entries(WORKOUT_INTENSITY).map(([value, label]) => <SelectItem key={value} value={value}>{label}</SelectItem>)}
                  </SelectContent>
                </Select>
              </Field>
            </div>

            <div className="flex flex-col gap-4">
              <Field>
                <FieldLabel htmlFor={`${formId}-distance`}>Дистанция, км</FieldLabel>
                <Input
                  className="min-h-12 text-base"
                  id={`${formId}-distance`}
                  type="number"
                  min={0.01}
                  max={1000}
                  step={0.01}
                  inputMode="decimal"
                  placeholder="5,2"
                  value={form.distanceKm}
                  onChange={(event) => update("distanceKm", event.target.value)}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor={`${formId}-calories`}>Энергия, ккал</FieldLabel>
                <Input
                  className="min-h-12 text-base"
                  id={`${formId}-calories`}
                  type="number"
                  min={1}
                  max={20000}
                  step={1}
                  inputMode="numeric"
                  placeholder="450"
                  value={form.calories}
                  onChange={(event) => update("calories", event.target.value)}
                />
              </Field>
            </div>

            <Field>
              <FieldLabel htmlFor={`${formId}-notes`}>Заметки</FieldLabel>
              <Textarea
                className="min-h-24 text-base"
                id={`${formId}-notes`}
                rows={4}
                maxLength={4000}
                placeholder="Упражнения, подходы, самочувствие и результат"
                value={form.notes}
                onChange={(event) => update("notes", event.target.value)}
              />
            </Field>
          </FieldSet>
          </DrawerBody>

          <DrawerFooter>
            <Button className="min-h-12 px-4 text-base" type="submit" disabled={saving || !form.workoutOn} aria-busy={Boolean(saving) || undefined}>
              {saving ? "Сохраняем" : day ? "Сохранить" : workout ? "Сохранить изменения" : "Добавить тренировку"}
            </Button>
            <DrawerClose render={<Button className="min-h-12 px-4 text-base" variant="outline" type="button" disabled={saving} />}>
              Отмена
            </DrawerClose>
          </DrawerFooter>
        </form>
      </DrawerContent>
    </Drawer>
  );
}

function WorkoutSection({
  cardOrder, deleteBusy, hideTitle = false, id, lists, moveState, onCreateList, onDelete, onEdit, onMoveToList, title, workouts,
}) {
  if (!workouts.length) return null;
  const draggable = Boolean(cardOrder && onEdit);
  return (
    <section className="flex min-w-0 flex-col gap-4" aria-labelledby={id}>
      <h3 className={hideTitle ? "sr-only" : "m-0 font-heading text-lg leading-7 font-semibold"} id={id}>{title}</h3>
      <ul className="snippet-grid list-none p-0">
        {workouts.map((workout) => (
          <li
            className={draggable ? `education-card is-draggable min-w-0 rounded-xl ${cardOrder.draggedId === workout.id ? "is-dragging" : ""}` : "min-w-0"}
            data-sortable-card-id={draggable ? workout.id : undefined}
            key={workout.id}
            onPointerDown={draggable ? (event) => cardOrder.beginPointerDrag(event, workout.id) : undefined}
          >
            {draggable && <CardDragHandle title={workout.title} disabled={cardOrder.orderBusy} />}
            <WorkoutCard
              workout={workout}
              dragDescriptionId={draggable ? cardOrder.descriptionId : undefined}
              lists={lists}
              moveDisabled={Boolean(moveState.itemId) || cardOrder?.orderBusy || deleteBusy}
              moving={moveState.itemId === workout.id}
              onCreateList={() => onCreateList(workout)}
              onDelete={onDelete}
              onEdit={onEdit}
              onMove={cardOrder?.moveByOffset}
              onMoveToList={onMoveToList}
              draggable={draggable}
            />
          </li>
        ))}
      </ul>
    </section>
  );
}

export function Workouts() {
  const { readOnly } = useSphereSharing();
  const { date, today, setDate } = useHealthDay();
  const [search, setSearch] = useSearchParams();
  const view = search.get("sportView") === "lists" ? "lists" : "day";
  const showLists = view === "lists";
  const changeView = (value) => setSearch((current) => {
    const next = new URLSearchParams(current);
    if (value === "lists") next.set("sportView", value); else next.delete("sportView");
    return next;
  }, { replace: true });
  const [drawerState, setDrawerState] = useState(null);
  const [selectedListId, setSelectedListId] = useState(UNLISTED_EDUCATION_LIST_ID);
  const [listDrawer, setListDrawer] = useState({ open: false, list: null, moveItem: null });
  const [moveState, setMoveState] = useState({ itemId: "", error: "", announcement: "" });
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleteState, setDeleteState] = useState({ busy: false, error: "" });
  const [requestVersion, setRequestVersion] = useState(0);
  const [requestState, setRequestState] = useState({ loading: true, workouts: [], lists: [], error: null });
  const resolvedListId = educationListSelection(selectedListId, requestState.lists, requestState.workouts);
  const visibleWorkouts = educationItemsInList(requestState.workouts, resolvedListId);
  const cardOrder = useCardReorder({
    scopeKey: resolvedListId,
    disabled: readOnly || !showLists,
    items: visibleWorkouts,
    onItemsChange: (workouts) => setRequestState((state) => ({
      ...state,
      workouts: mergeEducationListOrder(state.workouts, workouts, resolvedListId),
    })),
    persistOrder: (workoutIds) => api.patch("/health/workouts/reorder", {
      workoutIds,
      listId: educationApiListId(resolvedListId),
    }),
    getItemLabel: (workout) => `Тренировка «${workout.title}»`,
    collectionLabel: "тренировок",
    movedVerb: "перемещена",
  });

  useEffect(() => {
    let current = true;
    setRequestState((state) => ({ ...state, loading: true, error: null }));
    api.get("/health/workouts").then(({ workouts, lists }) => {
      if (current) setRequestState({ loading: false, workouts: sortWorkouts(workouts || []), lists: lists || [], error: null });
    }).catch((error) => {
      if (current) setRequestState((state) => ({ ...state, loading: false, error }));
    });
    return () => { current = false; };
  }, [requestVersion]);

  useEffect(() => {
    if (selectedListId !== resolvedListId) setSelectedListId(resolvedListId);
  }, [resolvedListId, selectedListId]);

  const openNewWorkout = () => setDrawerState({
    workout: null,
    day: showLists ? undefined : date,
    initialListId: showLists ? educationApiListId(resolvedListId) : "",
  });

  const openWorkout = (workout) => {
    if (readOnly) return;
    if (showLists && cardOrder.shouldSuppressClick()) return;
    setDrawerState({ workout, day: showLists ? undefined : date });
  };

  const saveWorkout = (workout) => {
    setRequestState((state) => {
      const existing = state.workouts.some((item) => item.id === workout.id);
      const workouts = existing
        ? state.workouts.map((item) => item.id === workout.id ? workout : item)
        : [workout, ...state.workouts];
      return { ...state, workouts: sortWorkouts(workouts) };
    });
  };

  const requestDeleteWorkout = (workout) => {
    setDeleteState({ busy: false, error: "" });
    setDeleteTarget(workout);
  };

  const deleteWorkout = async () => {
    if (!deleteTarget || deleteState.busy) return;
    setDeleteState({ busy: true, error: "" });
    try {
      await api.delete(`/health/workouts/${encodeURIComponent(deleteTarget.id)}`);
      setRequestState((state) => ({
        ...state,
        workouts: state.workouts.filter((workout) => workout.id !== deleteTarget.id),
      }));
      setDeleteTarget(null);
      setDeleteState({ busy: false, error: "" });
    } catch (error) {
      setDeleteState({ busy: false, error: error.message });
    }
  };

  const saveList = (list) => {
    setRequestState((state) => ({
      ...state,
      lists: state.lists.some((current) => current.id === list.id)
        ? state.lists.map((current) => current.id === list.id ? list : current)
        : [...state.lists, list],
    }));
    if (!listDrawer.list) setSelectedListId(list.id);
    if (listDrawer.moveItem) void moveWorkoutToList(listDrawer.moveItem, list.id, list.title);
  };

  const deleteList = () => {
    const deletedListId = listDrawer.list?.id;
    setRequestState((state) => ({
      ...state,
      lists: state.lists.filter((list) => list.id !== deletedListId),
      workouts: state.workouts.map((workout) => workout.listId === deletedListId ? { ...workout, listId: null } : workout),
    }));
    if (deletedListId === resolvedListId) setSelectedListId(UNLISTED_EDUCATION_LIST_ID);
  };

  const moveWorkoutToList = async (workout, targetListId, targetTitleOverride = "") => {
    const listId = educationApiListId(targetListId);
    if ((workout.listId || "") === listId || moveState.itemId) return;
    setMoveState({ itemId: workout.id, error: "", announcement: "" });
    try {
      const result = await api.patch(`/health/workouts/${encodeURIComponent(workout.id)}/list`, { listId });
      saveWorkout(result.workout);
      const targetTitle = targetListId === UNLISTED_EDUCATION_LIST_ID
        ? "Не отсортированные"
        : targetTitleOverride || requestState.lists.find((list) => list.id === targetListId)?.title || "выбранный список";
      setMoveState({ itemId: "", error: "", announcement: `Тренировка «${workout.title}» перемещена в список «${targetTitle}».` });
    } catch (error) {
      setMoveState({ itemId: "", error: error.message, announcement: "" });
    }
  };

  const dayWorkouts = requestState.workouts.filter((workout) => workout.workoutOn === date)
    .sort((left, right) => (left.startTime || "24:00").localeCompare(right.startTime || "24:00"));
  const recordedDays = new Set(requestState.workouts.map((workout) => workout.workoutOn));
  const ready = !requestState.loading && !requestState.error;
  const sectionProps = {
    deleteBusy: deleteState.busy,
    lists: requestState.lists,
    moveState,
    onCreateList: (workout) => setListDrawer({ open: true, list: null, moveItem: workout }),
    onDelete: requestDeleteWorkout,
    onEdit: readOnly ? undefined : openWorkout,
    onMoveToList: moveWorkoutToList,
  };
  return (
    <article className="not-typeset rollapp-body page-stack mx-auto w-full max-w-(--layout-collection-width)" aria-labelledby="workouts-title">
      {showLists ? <EducationSectionHeader title="Спорт" titleId="workouts-title" addLabel="Добавить тренировку" onAdd={openNewWorkout}
        onCreateList={ready ? () => setListDrawer({ open: true, list: null, moveItem: null }) : undefined} />
        : <h2 className="sr-only" id="workouts-title">Спорт</h2>}

      {requestState.error && (
        <Alert variant="destructive">
          <AlertTriangle aria-hidden="true" />
          <AlertTitle>Не удалось загрузить тренировки</AlertTitle>
          <AlertDescription>{requestState.error.message}</AlertDescription>
          <div className="col-start-2 flex flex-wrap gap-2 pt-2">
            <Button variant="outline" size="sm" type="button" onClick={() => setRequestVersion((version) => version + 1)}>
              Повторить
            </Button>
          </div>
        </Alert>
      )}

      {cardOrder.orderError && (
        <Alert variant="destructive">
          <AlertTriangle aria-hidden="true" />
          <AlertTitle>Не удалось изменить порядок тренировок</AlertTitle>
          <AlertDescription>{cardOrder.orderError}</AlertDescription>
        </Alert>
      )}

      {moveState.error && (
        <Alert variant="destructive">
          <AlertTriangle aria-hidden="true" />
          <AlertTitle>Не удалось переместить тренировку</AlertTitle>
          <AlertDescription>{moveState.error}</AlertDescription>
        </Alert>
      )}

      {requestState.loading && (
        <Card>
          <CardContent className="flex min-h-48 flex-col items-center justify-center gap-3 text-center" aria-live="polite">
            <Spinner className="size-5" aria-label="Загружаем тренировки" />
            <span className="text-sm text-muted-foreground">Загружаем тренировки</span>
          </CardContent>
        </Card>
      )}

      {ready && <Tabs value={view} onValueChange={changeView} className="page-stack">
        <ControlBar className="self-center">
          <TabsList variant="line" aria-label="Представление тренировок">
            <TabsTrigger value="day">По дням</TabsTrigger>
            <TabsTrigger value="lists">Списки</TabsTrigger>
          </TabsList>
        </ControlBar>
        <TabsContent value="day" className="page-stack">
          <HealthDayNavigation selected={date} today={today} onDateChange={setDate} label="День тренировки"
            addLabel="Записать тренировку" onAdd={readOnly ? undefined : openNewWorkout}
            dayStatus={(day) => recordedDays.has(day) ? "Есть тренировки" : undefined} />
          {dayWorkouts.length ? <>
            <WorkoutSection {...sectionProps} hideTitle id="workout-day-title" title="Тренировки за выбранный день" workouts={dayWorkouts} />
            {!readOnly && <PageActionButton className="hidden self-center md:inline-flex" onClick={openNewWorkout}>Записать тренировку</PageActionButton>}
          </> : <HealthDayEmpty icon={Dumbbell} title={readOnly ? "Нет тренировок" : "Была тренировка?"}
            text={readOnly ? "На этот день тренировки не добавлены." : "Нажмите, чтобы записать тренировку."}
            actionLabel={`Записать тренировку: ${date}`} onAction={readOnly ? undefined : openNewWorkout} />}
        </TabsContent>
        <TabsContent value="lists" className="page-stack">
          {!readOnly && <p className="sr-only" id={cardOrder.descriptionId}>
            Нажмите, чтобы редактировать. Перетащите карточку мышью, используйте ручку перетаскивания на сенсорном экране или клавиши со стрелками.
          </p>}
          <EducationListNavigation
            items={requestState.workouts}
            lists={requestState.lists}
            selectedListId={resolvedListId}
            ariaLabel="Списки тренировок"
            section="workouts"
            onEditList={(list, opener) => setListDrawer({ open: true, list, opener, moveItem: null })}
            onSelectList={setSelectedListId}
          />
          {visibleWorkouts.length ? (
            <div ref={cardOrder.listRef} className="flex min-w-0 flex-col gap-6" role="group" aria-label="Порядок тренировок" aria-busy={cardOrder.orderBusy}>
              <WorkoutSection {...sectionProps} cardOrder={cardOrder} id="planned-workouts-title" title="Предстоящие" workouts={visibleWorkouts.filter((workout) => workout.status === "planned")} />
              <WorkoutSection {...sectionProps} cardOrder={cardOrder} hideTitle id="workout-history-title" title="История" workouts={visibleWorkouts.filter((workout) => workout.status !== "planned")} />
            </div>
          ) : <EmptyState icon={Dumbbell} title={requestState.workouts.length ? "В этом списке пока пусто" : "Тренировок пока нет"}
            text={readOnly ? "Владелец пока не добавил сюда записи." : "Добавьте тренировку, чтобы запланировать занятие или сохранить результат."} />}
        </TabsContent>
      </Tabs>}

      <p className="sr-only" aria-live="polite">{cardOrder.announcement}</p>
      <p className="sr-only" aria-live="polite">{moveState.announcement}</p>

      {!readOnly && <WorkoutDrawer
        day={drawerState?.day}
        initialListId={drawerState?.initialListId}
        lists={requestState.lists}
        open={Boolean(drawerState)}
        workout={drawerState?.workout || null}
        onOpenChange={(open) => { if (!open) setDrawerState(null); }}
        onSaved={saveWorkout}
      />}
      {!readOnly && <EducationListDrawer
        list={listDrawer.list}
        open={listDrawer.open}
        opener={listDrawer.opener}
        section="workouts"
        itemPlural="тренировки"
        onOpenChange={(open) => setListDrawer((current) => open
          ? { ...current, open: true }
          : { ...current, open: false })}
        onSaved={saveList}
        onDeleted={deleteList}
      />}
      {deleteTarget && (
        <AlertDialog
          open
          onOpenChange={(open) => {
            if (!open && !deleteState.busy) {
              setDeleteTarget(null);
              setDeleteState({ busy: false, error: "" });
            }
          }}
        >
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Удалить «{deleteTarget.title}»?</AlertDialogTitle>
              <AlertDialogDescription>Тренировка будет удалена без возможности восстановления.</AlertDialogDescription>
            </AlertDialogHeader>
            {deleteState.error && (
              <Alert variant="destructive">
                <AlertTitle>Не удалось удалить тренировку</AlertTitle>
                <AlertDescription>{deleteState.error}</AlertDescription>
              </Alert>
            )}
            <AlertDialogFooter>
              <AlertDialogCancel disabled={deleteState.busy}>Отмена</AlertDialogCancel>
              <AlertDialogAction variant="destructive" disabled={deleteState.busy} aria-busy={deleteState.busy || undefined} onClick={deleteWorkout}>
                Удалить
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
    </article>
  );
}
