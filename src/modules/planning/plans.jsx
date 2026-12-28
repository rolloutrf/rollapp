import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { PageActionButton } from "@/components/page-action-button";
import { AddFab } from "@/components/add-fab";
import {
  Drawer,
  DrawerBody,
  DrawerClose,
  DrawerContent,
  DrawerFooter,
  DrawerSectionHeader,
} from "@/components/form-surface";
import { Button } from "@/components/ui/button";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useSession } from "../auth/session.jsx";
import { DropdownMenuItem } from "../card/wish-action-menu.jsx";
import { api } from "../runtime/api.js";
import { PlanningDatePicker } from "./planning-date-picker.jsx";
import { LinkMenu, useEntityLinks } from "./entity-links.jsx";

const path = "/planning/plans";
import {factors, strategicScore} from "../../../shared/modules/planning/strategy.js";
const scale = {"":"Без оценки",1:"1 · Минимум",2:"2",3:"3",4:"4",5:"5 · Максимум"};
const priority = { high: "Высокий", normal: "Обычный", low: "Низкий" };
const status = { planned: "В планах", active: "В работе", paused: "На паузе", done: "Завершён" };
const defaults = {
  goal: { impact:"",alignment:"",effort:"",urgency:"",allocation:null,purpose: "", criterion: "", deadline: "", priority: "normal", progress: 0 },
  project: { status: "planned", budget: null, stages: [] },
};

function draft({ kind, key, title = "", revision = 0, archived = false, details }) {
  return { kind, key, title, revision, archived, ...defaults[kind], ...details };
}

const groupNames = {
  value:"Ценности", goal:"Цели", project:"Проекты", task:"Задачи", result:"Результаты",
  contact:"Участники", friend:"Участники", wallet:"Финансы", fundraiser:"Финансы",
  event:"Время", calendar:"Время", course:"Знания", conference:"Знания", coaching:"Знания",
  "education-list":"Знания", "education-group":"Знания", "course-group":"Знания", note:"Знания",
  wishlist:"Материальные ресурсы", list:"Материальные ресурсы", group:"Материальные ресурсы"
};

function PlanCard({ item, edit, archive, busy }) {
  const plan = draft(item);
  const stages = plan.stages || [];
  const progress = item.progress ?? plan.progress ?? (plan.status === "done" ? 100 :
    stages.length ? Math.floor(100*stages.filter(s=>s.done).length/stages.length) : 0);
  const groups = new Map();
  for (const link of item.links) {
    const group = groupNames[link.kind] || "Связи";
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group).push(link.title + (link.progress == null ? "" : " · "+link.progress+"%"));
  }
  return (
    <Card className="min-w-0 wrap-anywhere">
      {plan.cover && <img className="aspect-video w-full object-cover" src={plan.cover} alt="" />}
      <CardHeader className="flex items-center justify-between gap-2">
        <CardTitle className="min-w-0">
          <Button variant="link" className="h-auto max-w-full px-0 text-left whitespace-normal" onClick={edit}>
            {item.title}
          </Button>
        </CardTitle>
        <LinkMenu entity={item.key} label={"Действия с «" + item.title + "»"} disabled={busy}>
          <DropdownMenuItem aria-haspopup="dialog" onClick={edit}>
            Изменить
          </DropdownMenuItem>
          <DropdownMenuItem onClick={archive}>{item.archived ? "Восстановить" : "В архив"}</DropdownMenuItem>
        </LinkMenu>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <Progress value={progress} aria-label="Прогресс">
          {progress}%{item.progressCount ? (plan.kind==="goal" ? " · по проектам" : " · по задачам") : ""}
        </Progress>
        {plan.kind === "goal" ? (
          <>
            {plan.allocation != null && <p>Выделено · {plan.allocation.toLocaleString("ru-RU")} ₽</p>}
            {plan.purpose && <p>{plan.purpose}</p>}
            {plan.criterion && <p>Критерий успеха — {plan.criterion}</p>}
            <p className="text-muted-foreground">
              {strategicScore(plan) == null ? priority[plan.priority]+" приоритет" : "Стратегический приоритет · "+strategicScore(plan)+"/100"}
              {plan.deadline && " · до " + plan.deadline.split("-").reverse().join(".")}
            </p>
          </>
        ) : (
          <>
            <p>
              {status[plan.status]}
              {plan.budget != null && " · " + plan.budget.toLocaleString("ru-RU") + " ₽"}
            </p>
            {plan.stages.length > 0 && (
              <ul>
                {plan.stages.map((stage, i) => (
                  <li key={i}>{stage.done ? <s>{stage.title}</s> : stage.title}</li>
                ))}
              </ul>
            )}
          </>
        )}
        {[...groups].map(([label, names]) => (
          <p key={label}>
            <strong>{label}</strong> · {names.join(", ")}
          </p>
        ))}
      </CardContent>
    </Card>
  );
}

export function Plans({ kind }) {
  const accountId = useSession().user.id;
  const links = useEntityLinks();
  const [items, setItems] = useState(null);
  const [archived, setArchived] = useState(false);
  const [editor, setEditor] = useState(null);
  const [reload, refresh] = useState(0);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const goal = kind === "goal";
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setError("");
    api
      .get(path + "?kind=" + kind, { accountId, signal })
      .then((data) => {
        if (!signal.aborted) setItems(data.items);
      })
      .catch((err) => {
        if (!signal.aborted) setError(err.message);
      });
    return () => controller.abort();
  }, [accountId, kind, links?.revision, reload]);
  async function save(data) {
    const { item } = await api.post(path, data, { accountId });
    setItems((prev) => [
      { ...item, links: prev?.find((p) => p.key === item.key)?.links || [] },
      ...(prev || []).filter((p) => p.key !== item.key),
    ]);
    refresh((n) => n + 1);
  }
  async function archive(item) {
    setBusy(true);
    try {
      await save({ ...draft(item), archived: !item.archived });
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }
  const visible = items?.filter((p) => p.archived === archived);
  return (
    <section className="app-page page-stack rollapp-body" aria-label={goal ? "Цели" : "Проекты"}>
      <div className="flex items-center justify-between gap-2">
        <h1 className="text-2xl font-semibold">{goal ? "Цели" : "Проекты"}</h1>
        <PageActionButton variant="outline" aria-pressed={archived} onClick={() => setArchived(!archived)}>
          {archived ? "К активным" : "Архив"}
        </PageActionButton>
      </div>
      {error ? (
        <div role="alert">
          {error}{" "}
          <PageActionButton variant="outline" onClick={() => refresh((n) => n + 1)}>
            Обновить
          </PageActionButton>
        </div>
      ) : !items ? (
        <p role="status">Загрузка…</p>
      ) : !visible.length ? (
        <p>{archived ? "Архив пуст" : goal ? "Добавьте первую цель" : "Добавьте первый проект"}</p>
      ) : (
        <p className="text-muted-foreground">
          {goal
            ? "Выберите «… → Связать с…», чтобы добавить ценность, проекты и ресурсы. Прогресс цели считается по проектам."
            : "Добавьте задачи и ресурсы через «… → Связать с…». К задаче можно привязать результат. Участники не получают доступ к проекту."}
        </p>
      )}
      <div className="grid min-w-0 items-start gap-4 md:grid-cols-2 xl:grid-cols-3">
        {visible?.map((item) => (
          <PlanCard
            key={item.key}
            item={item}
            busy={busy}
            edit={() => setEditor(draft(item))}
            archive={() => archive(item)}
          />
        ))}
      </div>
      {!archived && (
        <AddFab
          actions={[
            { label: goal ? "Добавить цель" : "Добавить проект", onSelect: () => setEditor(draft({ kind })) },
          ]}
        />
      )}
      {editor && <PlanEditor initial={editor} save={save} close={() => setEditor(null)} />}
    </section>
  );
}

async function resize(file) {
  if (file.size > 8 * 1024 * 1024 || !["image/jpeg", "image/png", "image/webp"].includes(file.type))
    throw new Error("Выберите JPG, PNG или WEBP до 8 МБ");
  const image = await createImageBitmap(file);
  try {
    const canvas = document.createElement("canvas");
    for (const size of [900, 640, 420, 280]) {
      const ratio = Math.min(1, size / Math.max(image.width, image.height));
      canvas.width = Math.max(1, Math.round(image.width * ratio));
      canvas.height = Math.max(1, Math.round(image.height * ratio));
      canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
      const src = canvas.toDataURL("image/jpeg", 0.82);
      if (src.length <= 185000) return src;
    }
    throw new Error("Не удалось уменьшить изображение");
  } finally {
    image.close();
  }
}

function PlanEditor({ initial, save, close }) {
  const [data, setData] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const goal = data.kind === "goal";
  const update = (key, value) => setData((prev) => ({ ...prev, [key]: value }));
  const field = (key, label, control) => (
    <Field>
      <FieldLabel htmlFor={"plan-" + key}>{label}</FieldLabel>
      {control}
    </Field>
  );
  const text = (key, label, Control = Textarea) =>
    field(
      key,
      label,
      <Control
        id={"plan-" + key}
        value={data[key]}
        maxLength={key === "title" ? 100 : 3000}
        onChange={(e) => update(key, e.target.value)}
      />,
    );
  const select = (key, label, options) =>
    field(
      key,
      label,
      <Select items={options} value={data[key]} onValueChange={(v) => update(key, v)}>
        <SelectTrigger id={"plan-" + key} className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent alignItemWithTrigger={false}>
          {Object.entries(options).map(([v, name]) => (
            <SelectItem key={v} value={v}>
              {name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>,
    );
  const changeStage = (index, patch) =>
    update(
      "stages",
      data.stages.map((s, i) => (index === i ? { ...s, ...patch } : s)),
    );
  async function run(action) {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }
  const valid =
    data.title.trim() &&
    (goal
      ? data.allocation>=0 && data.allocation<=1e12 && data.progress !== "" && Number.isInteger(+data.progress) && data.progress >= 0 && data.progress <= 100
      : data.stages.every((s) => s.title.trim()) && data.budget >= 0 && data.budget <= 1e12);
  return (
    <Drawer
      open
      onOpenChange={(open) => {
        if (!open && !busy) close();
      }}
    >
      <DrawerContent className="app-drawer--form rollapp-body">
        <DrawerSectionHeader
          title={initial.title || (goal ? "Новая цель" : "Новый проект")}
          endAction={
            <DrawerClose render={<Button variant="outline" size="icon" disabled={busy} />} aria-label="Закрыть">
              <X />
            </DrawerClose>
          }
        />
        <DrawerBody className="flex flex-col gap-4">
          {text("title", "Название", Input)}
          {goal ? (
            <>
              {text("purpose", "Зачем мне это")}
              {text("criterion", "Критерий успеха")}
              {field(
                "deadline",
                "Срок",
                <PlanningDatePicker
                  id="plan-deadline"
                  label="Срок"
                  value={data.deadline}
                  onChange={(v) => update("deadline", v || "")}
                  clearable
                  className="w-full"
                />,
              )}
              {select("priority", "Ручной приоритет", priority)}
              {field("allocation","Выделено на цель, ₽",<Input id="plan-allocation" type="number" min={0} max={1e12} step="0.01" placeholder="Не указано" value={data.allocation??""} onChange={e=>update("allocation",e.target.value)}/>)}
              <h2 className="font-semibold">Стратегический приоритет · {strategicScore(data) == null ? "Нет оценки" : strategicScore(data)+"/100"}</h2>
              <p className="text-muted-foreground">Оцените все четыре фактора от 1 до 5. Веса равны. Чем больше требуется ресурсов, тем ниже балл. Пока оценка неполная, действует ручной приоритет.</p>
              {Object.entries(factors).map(([key,label])=><div key={key}>{select(key,label,scale)}</div>)}
              {field(
                "progress",
                "Прогресс без связанных проектов, %",
                <Input
                  id="plan-progress"
                  type="number"
                  min={0}
                  max={100}
                  value={data.progress}
                  onChange={(e) => update("progress", e.target.value)}
                />,
              )}
            </>
          ) : (
            <>
              {select("status", "Статус", status)}
              {field(
                "budget",
                "Бюджет, ₽",
                <Input
                  id="plan-budget"
                  type="number"
                  min={0}
                  max={1e12}
                  step="0.01"
                  value={data.budget ?? ""}
                  onChange={(e) => update("budget", e.target.value)}
                />,
              )}
              <h2 className="font-medium">Этапы</h2>
              {data.stages.map((stage, i) => (
                <div key={i} className="flex min-w-0 items-center gap-2">
                  <Checkbox
                    aria-label={"Этап " + (i + 1) + " завершён"}
                    checked={stage.done}
                    onCheckedChange={(done) => changeStage(i, { done })}
                  />
                  <Input
                    aria-label={"Этап " + (i + 1)}
                    maxLength={150}
                    value={stage.title}
                    onChange={(e) => changeStage(i, { title: e.target.value })}
                  />
                  <Button
                    size="icon"
                    variant="outline"
                    aria-label={"Убрать этап " + (i + 1)}
                    onClick={() =>
                      update(
                        "stages",
                        data.stages.filter((_, j) => j !== i),
                      )
                    }
                  >
                    <X />
                  </Button>
                </div>
              ))}
              <Button
                variant="outline"
                disabled={data.stages.length >= 100}
                onClick={() => update("stages", [...data.stages, { title: "", done: false }])}
              >
                Добавить этап
              </Button>
            </>
          )}
          {field(
            "cover",
            "Обложка",
            <Input
              id="plan-cover"
              type="file"
              disabled={busy}
              accept="image/jpeg,image/png,image/webp"
              onChange={(e) => {
                const file = e.target.files[0];
                e.target.value = "";
                if (file) run(async () => update("cover", await resize(file)));
              }}
            />,
          )}
          {data.cover && (
            <>
              <img alt="Обложка" src={data.cover} className="max-h-48 object-contain" />
              <Button disabled={busy} variant="outline" onClick={() => update("cover", undefined)}>
                Убрать обложку
              </Button>
            </>
          )}
          {error && (
            <p role="alert" className="text-destructive">
              {error}
            </p>
          )}
        </DrawerBody>
        <DrawerFooter>
          <Button
            disabled={busy || !valid}
            onClick={() =>
              run(async () => {
                await save(
                  goal
                    ? { ...data, allocation:data.allocation===""||data.allocation==null?null:+data.allocation, progress: +data.progress }
                    : { ...data, budget: data.budget === "" || data.budget == null ? null : +data.budget },
                );
                close();
              })
            }
          >
            Сохранить
          </Button>
        </DrawerFooter>
      </DrawerContent>
    </Drawer>
  );
}
