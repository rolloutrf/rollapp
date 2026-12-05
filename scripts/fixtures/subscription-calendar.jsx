import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { PlanningCalendar } from "@/modules/calendar/planning-calendar.jsx";
import { TaskEditor } from "@/modules/planning/planning-space.jsx?subscription-calendar-export";
import { MobileFormPages } from "@/components/mobile-form-pages";
import { ControlBar } from "@/components/control-bar";
import { Toaster } from "@/components/ui/sonner";
import { useVisualViewport } from "@/hooks/use-visual-viewport";
import { SessionContext } from "@/modules/auth/session.jsx";
import { NotificationDrawer } from "@/modules/notifications/notification-drawer.jsx";
import "../../src/styles.css";
import "../../src/index.css";

const columns = [{ id: "active", title: "Активна", complete: false, collapsed: false }];
const preview = new URLSearchParams(location.search).has("preview-notifications");
const initial = [{
  id: "subscription-1",
  title: "Музыка",
  description: "Семейный тариф",
  location: "https://music.example.com/account",
  dueOn: "2026-12-03",
  startTime: "",
  durationMinutes: 30,
  recurrence: { frequency: "monthly", until: "" },
  recurrenceCompletedDates: [],
  columnId: "active",
  completed: false,
  relatedItems: [],
  subscriptionPrice: { amountMinor: 49900, currency: "RUB" },
  ...(preview ? { subscriptionReminder: { daysBefore: 3, timeZone: "Europe/Moscow" } } : {}),
}];

function Fixture() {
  useVisualViewport();
  const [tasks, setTasks] = useState(initial);
  const [editor, setEditor] = useState(null);
  const [writes, setWrites] = useState([]);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const save = async (id, patch) => {
    setWrites((current) => [...current, { id, patch }]);
    setTasks((current) => id
      ? current.map((task) => task.id === id ? { ...task, ...patch } : task)
      : [...current, { ...patch, id: `subscription-${current.length + 1}`, recurrenceCompletedDates: [] }]);
  };
  const remove = async (id) => {
    setWrites((current) => [...current, { delete: id }]);
    setTasks((current) => current.filter((task) => task.id !== id));
  };
  const create = (schedule) => setEditor({
    title: "",
    description: "",
    location: "",
    dueOn: schedule.dueOn,
    startTime: "",
    durationMinutes: 30,
    recurrence: { frequency: "monthly", until: "" },
    columnId: "active",
    completed: false,
  });
  return <MobileFormPages>
    <div className="app-layout app-layout--dark app-layout--planning"><main className="app-main"><section className="app-page planning-space planning-space--calendar"><div className="planning-tools">
      <PlanningCalendar subscriptions spaceId="subscriptions" tasks={tasks} columns={columns} onEdit={setEditor} onCreate={create} onSave={save} />
    </div></section></main></div>
    {editor && <TaskEditor variant="subscription" task={editor} columns={columns} onClose={() => setEditor(null)} onSave={save} onDelete={remove} />}
    {preview && <ControlBar className="planning-fab-controls" data-has-back>
      <div className="planning-fab-extras">
        <NotificationDrawer open={notificationsOpen} onOpenChange={setNotificationsOpen} previewSubscriptions />
      </div>
    </ControlBar>}
    <output hidden data-subscription-state>{JSON.stringify({ tasks, writes })}</output>
    <Toaster />
  </MobileFormPages>;
}

const accountId = new URLSearchParams(location.search).get("owner") || "subscription-test-owner";
createRoot(document.getElementById("root")).render(
  <SessionContext.Provider value={{ user: { id: accountId, previewSubscriptionNotifications: preview } }}>
    <BrowserRouter><Fixture /></BrowserRouter>
  </SessionContext.Provider>,
);
