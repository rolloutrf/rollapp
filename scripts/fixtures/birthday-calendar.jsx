import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { PlanningCalendar } from "@/modules/calendar/planning-calendar.jsx";
import { TaskEditor } from "@/modules/planning/planning-space.jsx?birthday-calendar-export";
import { MobileFormPages } from "@/components/mobile-form-pages";
import { Toaster } from "@/components/ui/sonner";
import { useVisualViewport } from "@/hooks/use-visual-viewport";
import { BIRTHDAY_RECURRENCE } from "../../shared/modules/calendar/birthday-calendar.js";
import "../../src/styles.css";
import "../../src/index.css";

const columns = [{ id: "birthdays", title: "Дни рождения", complete: false, collapsed: false }];
const initial = [{
  id: "birthday-1",
  title: "Анна",
  dueOn: "1990-12-03",
  startTime: "",
  durationMinutes: 30,
  recurrence: BIRTHDAY_RECURRENCE,
  recurrenceCompletedDates: [],
  columnId: "birthdays",
  completed: false,
  contactIds: ["anna"],
  contacts: [{ id: "anna", name: "Анна", company: "Rollapp" }],
  relatedItems: [],
}];

const contacts = [
  { id: "maria", name: "Мария", company: "Пример" },
  { id: "marina", name: "Марина", company: "Студия" },
];

function Fixture() {
  useVisualViewport();
  const [tasks, setTasks] = useState(initial);
  const [editor, setEditor] = useState(null);
  const [writes, setWrites] = useState([]);
  const save = async (id, patch) => {
    setWrites((current) => [...current, { id, patch }]);
    const stored = { ...patch, startTime: "", durationMinutes: 30, recurrence: BIRTHDAY_RECURRENCE,
      columnId: "birthdays", completed: false, recurrenceCompletedDates: [], relatedItems: [],
      contacts: contacts.filter(({ id: contactId }) => patch.contactIds?.includes(contactId)) };
    setTasks((current) => id
      ? current.map((task) => task.id === id ? { ...task, ...stored } : task)
      : [...current, { ...stored, id: `birthday-${current.length + 1}` }]);
  };
  const remove = async (id) => {
    setWrites((current) => [...current, { delete: id }]);
    setTasks((current) => current.filter((task) => task.id !== id));
  };
  const create = ({ dueOn }) => setEditor({
    title: "", dueOn, startTime: "", durationMinutes: 30, recurrence: BIRTHDAY_RECURRENCE,
    columnId: "birthdays", completed: false, contactIds: [], contacts: [], relatedItems: [],
  });
  const searchContacts = async (search) => ({
    contacts: contacts.filter(({ name, company }) => `${name} ${company}`.toLocaleLowerCase("ru").includes(search.toLocaleLowerCase("ru"))),
  });
  return <MobileFormPages>
    <div className="app-layout app-layout--dark app-layout--planning"><main className="app-main"><section className="app-page planning-space planning-space--calendar"><div className="planning-tools">
      <PlanningCalendar birthdays spaceId="birthdays" tasks={tasks} columns={columns} onEdit={setEditor} onCreate={create} onSave={save} />
    </div></section></main></div>
    {editor && <TaskEditor variant="birthday" task={editor} columns={columns} searchContacts={searchContacts}
      onClose={() => setEditor(null)} onSave={save} onDelete={remove} />}
    <output hidden data-birthday-state>{JSON.stringify({ tasks, writes })}</output>
    <Toaster />
  </MobileFormPages>;
}

createRoot(document.getElementById("root")).render(<BrowserRouter><Fixture /></BrowserRouter>);
