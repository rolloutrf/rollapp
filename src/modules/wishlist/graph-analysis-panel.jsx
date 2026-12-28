import { useMemo, useState } from "react";
import { X } from "lucide-react";
import {
  Drawer,
  DrawerBody,
  DrawerClose,
  DrawerContent,
  DrawerSectionHeader,
  DrawerFooter,
} from "@/components/form-surface";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { linkLabels, relationLabels, directedRelation } from "../../../shared/modules/planning/entity-links.js";
import { graphEntityKind } from "./wish-graph.js";
import { influence, leverage, modes, routes } from "./graph-analysis.js";

function Picker({ index, label, id, exclude, choose }) {
  const [query, search] = useState("");
  const [limit, show] = useState(30);
  const current = index.nodes.get(id);
  const matches = [...index.nodes.values()].filter(
    (n) => n.id !== exclude && n.name.toLowerCase().includes(query.trim().toLowerCase()),
  );
  return (
    <div className="grid min-w-0 gap-2">
      <strong>{label}</strong>
      {current ? (
        <Button variant="outline" className="min-w-0 justify-between" onClick={() => choose(null)}>
          <span className="truncate">{current.name}</span>Изменить
        </Button>
      ) : (
        <>
          <Input
            type="search"
            aria-label={label}
            placeholder="Поиск по названию"
            value={query}
            onChange={(e) => {
              search(e.target.value);
              show(30);
            }}
          />
          <div className="max-h-48 overflow-y-auto">
            {matches.slice(0, limit).map((n) => (
              <Button key={n.id} variant="ghost" className="w-full justify-start" onClick={() => choose(n.id)}>
                <span className="truncate">{n.name}</span>
                <span className="text-caption text-muted-foreground">{linkLabels[graphEntityKind(n)]}</span>
              </Button>
            ))}
            {!matches.length && <p>Нет подходящих объектов</p>}
            {matches.length > limit && (
              <Button variant="outline" onClick={() => show(limit + 30)}>
                Показать ещё
              </Button>
            )}
          </div>
        </>
      )}
    </div>
  );
}

function Route({ path, index }) {
  return (
    <ol>
      {path.map((id, i) => {
        const prev = path[i - 1];
        const e =
          i &&
          index.edges.find(
            (edge) => (edge.source === prev && edge.target === id) || (edge.target === prev && edge.source === id),
          );
        const arrow = e && directedRelation(e.relation) ? (e.source === prev ? "→" : "←") : "↔";
        return (
          <li key={id}>
            {i > 0 && (
              <div className="text-muted-foreground text-caption">
                {arrow} {relationLabels[e.relation] || "В составе списка"}
              </div>
            )}
            {index.nodes.get(id).name}
          </li>
        );
      })}
    </ol>
  );
}

function Impact({ index, id }) {
  const { effects, needs, blocked, conflicts } = influence(index, id);
  const groups = [
    ["Влияет на", effects],
    ["Без этого объекта под угрозой", blocked],
    ["Что помогает объекту", needs],
    ["Противоречит", conflicts],
  ];
  return (
    <>
      <p className="text-muted-foreground">
        Под угрозой — объекты, которые зависят от выбранного или требуют его как ресурс. Число перед названием
        показывает длину цепочки.
      </p>
      {groups.map(([label, set]) => (
        <section key={label}>
          <strong>
            {label} · {set.size}
          </strong>
          <ul>
            {[...set.keys()].map((key) => {
              const n = index.nodes.get(key);
              return (
                <li key={key}>
                  {set.get?.(key)} {linkLabels[graphEntityKind(n)]} · {n.name}
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </>
  );
}

const descriptions = {
  all: "Все объекты с учётом текущих фильтров.",
  tree: "От ценностей и целей к проектам, задачам и результатам. Общие задачи сохраняют связи с несколькими проектами.",
  resources: "Планы и связанные с ними люди, финансы, время, знания и желания.",
  heat: "Дата последнего изменения цели, проекта, задачи или события. Зелёный — до недели, жёлтый — до 30 дней, красный — более 30 дней.",
  future: "Незавершённые объекты со сроком от сегодняшнего дня, начиная с ближайшего.",
};

export function GraphAnalysisPanel({ index, initial, close, apply }) {
  const [choice, set] = useState(initial);
  const { mode, source, target, route = 0 } = choice;
  const update = (patch) => set({ ...choice, route: 0, ...patch });
  const paths = useMemo(
    () => (mode === "path" ? routes(index, source, target) : []),
    [index, mode, source, target],
  );
  const ranking = useMemo(() => (mode === "strategy" ? leverage(index) : []), [index, mode]);
  const ready = mode === "impact" ? index.nodes.has(source) : mode !== "path" || !!paths[route];
  return (
    <Drawer
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DrawerContent className="app-drawer--form rollapp-body">
        <DrawerSectionHeader
          title="Режим графа"
          description="Анализ учитывает видимые объекты и текущие фильтры."
          endAction={
            <DrawerClose render={<Button variant="outline" size="icon" />} aria-label="Закрыть">
              <X />
            </DrawerClose>
          }
        />
        <DrawerBody className="flex flex-col gap-4 wrap-anywhere">
          <Select
            items={modes}
            value={mode}
            onValueChange={(value) => {
              if (value) update({ mode: value });
            }}
          >
            <SelectTrigger aria-label="Вид графа" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent alignItemWithTrigger={false}>
              {Object.entries(modes).map(([value, name]) => (
                <SelectItem key={value} value={value}>
                  {name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {descriptions[mode] && <p>{descriptions[mode]}</p>}
          {(mode === "path" || mode === "impact") && (
            <Picker
              index={index}
              label={mode === "path" ? "Откуда" : "Объект влияния"}
              id={source}
              choose={(id) => update({ source: id, target: id === target ? null : target })}
            />
          )}
          {mode === "path" && index.nodes.has(source) && (
            <>
              <Picker
                index={index}
                label="Куда"
                id={target}
                exclude={source}
                choose={(id) => update({ target: id })}
              />
              {target && !paths.length && <p role="status">Между объектами нет пути в видимом графе.</p>}
              {paths.map((path, i) => (
                <section key={i} className="grid gap-2">
                  <Button
                    variant={route === i ? "default" : "outline"}
                    aria-pressed={route === i}
                    onClick={() => update({ route: i })}
                  >
                    {i === 0 ? "Кратчайший путь" : "Вариант " + (i + 1)} · {path.length - 1}
                  </Button>
                  <Route path={path} index={index} />
                </section>
              ))}
            </>
          )}
          {mode === "impact" && ready && <Impact index={index} id={source} />}
          {mode === "strategy" && (
            <>
              <h2 className="font-semibold">Точки максимального эффекта</h2>
              <p>
                Незавершённые действия по числу активных целей. При равенстве выше сумма приоритетов. Выберите
                действие для анализа влияния.
              </p>
              {!ranking.length && <p>Пока нет действий, ведущих к активным целям.</p>}
              {ranking.map(({ action, goals }) => (
                <Button
                  key={action.id}
                  className="h-auto justify-start text-left whitespace-normal"
                  variant="outline"
                  onClick={() => update({ mode: "impact", source: action.id, target: null })}
                >
                  <span>
                    {action.name} · {goals.length}
                    <span className="block text-muted-foreground text-caption">
                      {goals.map((g) => g.name).join(", ")}
                    </span>
                  </span>
                </Button>
              ))}
            </>
          )}
        </DrawerBody>
        <DrawerFooter className="relative z-10">
          <Button disabled={!ready} onClick={() => apply(choice)}>
            Показать на графе
          </Button>
        </DrawerFooter>
      </DrawerContent>
    </Drawer>
  );
}
