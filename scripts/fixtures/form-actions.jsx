import React, { StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { ContactEditForm, ListModal, ToastContext, WishModal } from "@/App.jsx?form-actions";
import { TaskEditor } from "@/modules/planning/planning-space.jsx?drawer-smoke-export=TaskEditor";
import { MarkdownEditorDrawer } from "@/modules/career/career-content.jsx?drawer-smoke-export=MarkdownEditorDrawer";
import { MedicationGroupDrawer } from "@/modules/health/medications.jsx?drawer-smoke-export=MedicationGroupDrawer";
import { ConferenceDrawer } from "@/modules/education/conferences.jsx?drawer-smoke-export=ConferenceDrawer";
import { CoachingSessionDrawer } from "@/modules/education/coaching-sessions.jsx?drawer-smoke-export=CoachingSessionDrawer";
import { ThesisEditor } from "@/modules/identity/theses.jsx?drawer-smoke-export=ThesisEditor";
import { IdentityTestForm } from "@/modules/identity/identity-reports-page.jsx";
import { SessionContext } from "@/modules/auth/session.jsx";
import { MobileFormPages } from "@/components/mobile-form-pages";
import { Drawer, DrawerContent, DrawerTitle, DrawerClose } from "@/components/form-surface";
import { Button } from "@/components/ui/button";
import { X } from "lucide-react";
import { useVisualViewport } from "@/hooks/use-visual-viewport";
import "../../src/styles.css";
import "../../src/index.css";

const columns = [{ id: "todo", title: "Запланировано" }];
function Fixture() {
  useVisualViewport();
  const [open, setOpen] = useState(true);
  const [favorite, setFavorite] = useState(false);
  if (!open) return null;
  const close = () => setOpen(false);
  const name = new URLSearchParams(location.search).get("form");
  if (name === "identity-test") return <IdentityTestForm test={{ id: "custom-unsaved-fixture", title: "Личностный тест" }} open onOpenChange={setOpen} save={async () => { throw new Error("Сохранение запрещено в проверке"); }} remove={async () => { throw new Error("Удаление запрещено в проверке"); }} />;
  if (name === "principle") return <ThesisEditor section="principles" mode="edit" initialValue="Текст принципа" open onOpenChange={setOpen} onDelete={async () => { throw new Error("Удаление запрещено в проверке"); }} />;
  if (name === "task-new") return <TaskEditor task={{ title: "", dueOn: "2026-10-17" }} columns={columns} onClose={close} />;
  if (name === "coaching-edit") return <CoachingSessionDrawer session={{ id: "unsaved-session", title: "Коучинг-сессия", status: "completed", format: "online", durationMinutes: 60 }} open onOpenChange={setOpen} />;
  if (name === "medication-group") return <MedicationGroupDrawer group={{ id: "unsaved-group", title: "Витамины" }} open onOpenChange={setOpen} />;
  if (name === "conference") return <ConferenceDrawer open onOpenChange={setOpen} />;
  if (name === "wish-list-new") return <ListModal onClose={close} />;
  if (name === "wish-list-edit") return <ListModal list={{ id: "unsaved-list", title: "Несохранённый список" }} listsCount={2} onClose={close} />;
  if (name === "wish-property") return <WishModal space="property" onClose={close} />;
  if (name === "wish-property-edit") return <WishModal wish={{ id: "property-test", space: "property", title: "Дом", mapPoint: "59.9, 30.3", listIds: [] }} onClose={close} />;
  if (name === "wish-no-funds") return <SessionContext.Provider value={{ user: { commercePreferences: { fundraisers: false } } }}>
    <WishModal onClose={close} />
  </SessionContext.Provider>;
  if (name === "wish") return <WishModal onClose={close} />;
  if (name === "wish-edit") return <WishModal wish={{ id: "unsaved-wish", title: "Несохранённое желание", url: "https://example.com", listIds: [], participants: [{ id: "participant", name: "Участник совместного желания с длинным именем", username: "participant-with-a-long-username" }] }} onClose={close} />;
  // The real editor owns its ScrollArea and separate footer.
  if (name === "contact-photo") return <Drawer open swipeDirection="right" onOpenChange={setOpen}><DrawerContent className="contact-detail-drawer rollapp-body app-drawer--form"><DrawerTitle className="sr-only">Контакт</DrawerTitle><ContactEditForm /></DrawerContent></Drawer>;
  if (name === "contact") return <Drawer open swipeDirection="right" onOpenChange={setOpen}><DrawerContent className="contact-detail-drawer rollapp-body app-drawer--form"><DrawerTitle className="sr-only">Контакт</DrawerTitle><div className="contact-detail__toolbar flex shrink-0 justify-end px-4 pt-4 pb-2"><DrawerClose render={<Button type="button" variant="ghost" size="icon" className="contact-detail__close size-12 rounded-full" />} aria-label="Закрыть карточку контакта"><X /></DrawerClose></div><ContactEditForm contact={{ id: "unsaved-contact", favorite, marking: "gold", name: "Контакт с длинным именем", avatarUrl: "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='84' height='84'%3E%3Crect width='84' height='84' fill='%23777985'/%3E%3C/svg%3E", links: [{ label: "Ссылка", url: "https://example.com" }] }} onFavoriteToggle={() => setFavorite(value => !value)} onSaved={close} /></DrawerContent></Drawer>;
  if (name === "markdown") return <MarkdownEditorDrawer content="" label="Документ" deleteLabel="Удалить документ" deleteTitle="Удалить документ?" deleteDescription="Документ будет удалён." open onOpenChange={setOpen} onDelete={async () => {}} />;
  return <TaskEditor task={{ id: "unsaved-task", title: "Задача", dueOn: "2026-10-17", startTime: "09:00", durationMinutes: 60, recurrence: { frequency: "weekly", until: "2026-12-31" } }} columns={columns} onClose={close} />;
}
createRoot(document.getElementById("root")).render(<StrictMode><BrowserRouter><ToastContext.Provider value={() => {}}><MobileFormPages><Fixture /></MobileFormPages></ToastContext.Provider></BrowserRouter></StrictMode>);
