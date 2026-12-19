import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, useLocation } from "react-router-dom";
import { MoreHorizontal, Plus, X } from "lucide-react";
import { GlobalAppChrome, PlanningFab, SessionContext, ToastContext, CollectionNavigationContext, WishGroupDialog } from "@/App.jsx?controls-smoke";
import { AddFab } from "@/components/add-fab";
import { ControlBar } from "@/components/control-bar";
import { PlanningCalendar } from "@/modules/calendar/planning-calendar.jsx";
import { PlanningDailyTodo } from "@/modules/daily-todo/planning-daily-todo.jsx";
import { PlanningKanban } from "@/modules/kanban/planning-kanban.jsx";
import { PlanningSpacesProvider } from "@/modules/planning/planning-space-switcher.jsx";
import { TaskEditor } from "@/modules/planning/planning-space.jsx?controls-smoke";
import { MobileFormPages } from "@/components/mobile-form-pages";
import { Button } from "@/components/ui/button";
import { PageActionButton } from "@/components/page-action-button";
import { useVisualViewport } from "@/hooks/use-visual-viewport";
import "../../src/styles.css";
import "../../src/index.css";
import "../../src/modules/planning/planning-space.css";

function Fixture() {
  useVisualViewport();
  const location = useLocation();
  const search = new URLSearchParams(location.search);
  const planning = location.pathname === "/app/planning";
  const tab = search.get("tab") || "kanban";
  const [editor, setEditor] = useState(null);
  const [groupOpen, setGroupOpen] = useState(search.has('group-dialog'));
  const columns = [{ id: "todo", title: "Запланировано", complete: false }];
  const tasks = search.has("empty") ? [] : Array.from({ length: 24 }, (_, index) => ({
    id: `task-${index}`, title: `Задача ${index + 1}`, description: "", columnId: "todo", status: "todo", completed: false, archived: false,
    dueOn: "2026-10-15", startTime: "09:00", durationMinutes: 60,
    relatedItems: index === 0 ? [{ kind: "wishlist", id: "wish-1", title: "Книга" }] : [],
  }));
  const create = (value = {}) => setEditor({ title: "", dueOn: typeof value === "string" ? value : "2026-10-15", columnId: "todo" });
  // Presentation props only: the fixture never authenticates or writes records.
  const user = search.has("guest") ? null : {
    canDiscoverSpheres: true,
    accountType: "personal",
    enabledSpheres: search.has("wishlist-only") ? ["wishlist"] : search.has("two-spheres") ? ["wishlist", "health"] : undefined,
    enabledPlanningSections: search.has("no-planning") ? [] : ["canvas", "notes", "kanban", "calendar", "todo"],
  };
  return <SessionContext.Provider value={{ user }}><ToastContext.Provider value={() => {}}><CollectionNavigationContext.Provider value={{ collection: null }}><PlanningSpacesProvider enabled={Boolean(user)}><MobileFormPages>
    <GlobalAppChrome /><PlanningFab />
    <div className={`app-layout app-layout--dark ${planning ? "app-layout--planning" : ""}`}><main className="app-main">
      {!planning && <div className="app-shell-chrome-spacer" />}
      <section className={`app-page ${planning ? `planning-space planning-space--${tab}` : "rollapp-body"}`}>
        {planning ? <div className="planning-tools">
          {tab === "calendar" ? <PlanningCalendar tasks={tasks} columns={columns} onEdit={setEditor} onCreate={create} onSave={async () => {}} />
            : tab === "todo" ? <PlanningDailyTodo tasks={tasks} columns={columns} onEdit={setEditor} onCreate={create} onSave={async () => {}} />
              : <PlanningKanban tasks={tasks} columns={columns} onEdit={setEditor} onCreate={create} onSave={async () => {}} />}
        </div> : <>
          <h1>Контролы приложения</h1>
          {user && location.pathname === "/app/wishes" && !search.has("no-add") && <AddFab actions={location.search === "?tab=products" ? ["Добавить желание", "Новая потребность", "Новая подписка", "Новый список"].map(label => ({ label, onSelect: create })) : [{ label: "Создать запись", onSelect: create }]} />}
          <div className="page-toolbar"><PageActionButton onClick={create}>Добавить</PageActionButton><PageActionButton variant="outline">Редактировать</PageActionButton></div>
          <ControlBar className="flex gap-2" aria-label="Единый стиль кнопок">
            <Button data-control-icon variant="secondary" size="icon" aria-label="Единый стиль: меню"><MoreHorizontal /></Button>
            <Button data-control-icon variant="outline" size="icon" aria-label="Единый стиль: закрыть"><X /></Button>
          </ControlBar>
          <ControlBar className="flex gap-2" aria-label="Защита от локального размера">
            <Button data-control-icon className="!size-20 rounded-full" aria-label="Локальный большой размер"><Plus className="size-8" /></Button>
            <Button className="!h-16" disabled>Недоступное действие</Button>
          </ControlBar>
          {Array.from({ length: 20 }, (_, index) => <p className="py-4" key={index}>Проверка прокрутки {index + 1}</p>)}
        </>}
      </section>
    </main></div>
    {editor && <TaskEditor task={editor} columns={columns} onClose={() => setEditor(null)} onSave={async () => {}} />}
    {groupOpen && <WishGroupDialog group={{ id: 'group', title: 'Проверка меню' }} count={0} moveTargets={[]} busy={search.has('busy-group')} onClose={() => setGroupOpen(false)} onRename={() => { throw new Error('Group must not save'); }} onMove={() => { throw new Error('Group must not move'); }} onDisband={() => { throw new Error('Group must not dissolve'); }}><p>Содержимое группы</p></WishGroupDialog>}
  </MobileFormPages></PlanningSpacesProvider></CollectionNavigationContext.Provider></ToastContext.Provider></SessionContext.Provider>;
}
createRoot(document.getElementById("root")).render(<BrowserRouter><Fixture /></BrowserRouter>);
