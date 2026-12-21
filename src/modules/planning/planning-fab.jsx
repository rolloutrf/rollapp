import { useSession } from "../auth/session.jsx";
import { NOTE_TASKS_REQUEST_EVENT } from "@/modules/assistant/planning-assistant.js";
import { AssistantNoteTasks, createNoteTaskRows } from "@/modules/assistant/assistant-note-tasks.jsx";
import { AssistantDrawer, useAssistantChats } from "@/modules/assistant/assistant-drawer.jsx";
import { MessengerDrawer } from "@/components/messenger";
import { NotificationDrawer } from "@/modules/notifications/notification-drawer.jsx";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { ArrowLeft, Columns3, Network, Orbit, X } from "lucide-react";
import { platformLink } from "@/applications/location.js";
import { ControlBar } from "@/components/control-bar";
import { PlanningSpaceSwitcher } from "@/modules/planning/planning-space-switcher.jsx";
import { PLANNING_TABS } from "@/modules/planning/planning-space.jsx";
import { cn } from "@/lib/utils";
import { Button as ShadcnButton, buttonVariants } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@/components/ui/popover";
import { useIsMobile } from "@/hooks/use-mobile";
import { canAccessSphere } from "../shell/service-navigation.js";
import { enabledSphereIds } from "../../../shared/modules/profile/profile-spheres.js";
import { isPublicWishDetailPath, APP_REALITY_PATH, APP_WISH_CATALOG_PATH } from "../shell/app-routing.js";
import { publicWishPath } from "../../../shared/modules/profile/profile-links.js";
import { APP_HOME } from "../shell/home-path.jsx";
import { useProfileEditor } from "../profile/profile-editor.jsx";
import { PLANNING_SERVICE, isAssistantPath } from "../shell/service-menu.jsx";
import { wishlistSpace } from "../wishlist/wishlist-business.jsx";
import { WishModal } from "../wishlist/wish-editor.jsx";
import { hasEnabledPlanningSections, isPlanningSectionEnabled, resolvePlanningSectionId } from "../../../shared/modules/profile/profile-planning.js";

export function PlanningFab({ origin }) {
  const localOrigin = useRef(null);
  const { user } = useSession();
  return user ? <PlanningControls key={user.id} user={user} origin={origin ?? localOrigin} /> : null;
}

function PlanningControls({ user, origin }) {
  const location = useLocation();
  const isMobile = useIsMobile();
  const returnPath = origin.current && origin.current.owner === user.id ? origin.current.path : APP_HOME;
  useEffect(() => {
    if (new URLSearchParams(location.search).has("formScreen")) return;
    if (location.pathname !== PLANNING_SERVICE.path && !isAssistantPath(location.pathname)) {
      origin.current = { owner: user.id, path: `${location.pathname}${location.search}${location.hash}` };
    }
  }, [location.pathname, location.search, location.hash, origin, user.id]);
  const [open, setOpen] = useState(false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [assistantOpen, setAssistantOpen] = useState(false);
  const assistant = useAssistantChats(assistantOpen, user.id);
  const { showList: showAssistantList } = assistant;
  const profileEditor = useProfileEditor();
  const { noteReviews, updateNoteReview } = assistant;
  const [noteRequest, setNoteRequest] = useState(null);
  const [noteTaskReview, setNoteTaskReview] = useState(null);
  const pendingNoteReview = useRef(null);
  const noteReviewLocation = useRef(null);
  const noteReviewReturning = useRef(false);
  const pageParams = new URLSearchParams(location.search);
  pageParams.delete("formScreen");
  const pageLocation = `${location.pathname}?${pageParams}`;
  const previousPage = useRef(null);
  const openNoteId = location.pathname === PLANNING_SERVICE.path && pageParams.get("tab") === "notes"
    && isPlanningSectionEnabled(user, "notes") ? pageParams.get("note") : null;
  const [messagesOpen, setMessagesOpen] = useState(false);
  const [initialConversationId, setInitialConversationId] = useState(null);
  const [assistantWish, setAssistantWish] = useState(null);
  const assistantWishSource = useRef(null);
  const pendingAssistantWish = useRef(null);
  const assistantWishActive = useRef(false);
  const assistantWishResult = useRef(null);
  const navigate = useNavigate();
  const finishAssistantWish = () => {
    if (!assistantWishActive.current) return;
    assistantWishActive.current = false;
    const saved = assistantWishResult.current;
    assistantWishResult.current = null;
    const source = assistantWishSource.current;
    assistantWishSource.current = null;
    if (saved?.id) navigate(publicWishPath(user, saved.id));
    else if (source === location.pathname) setAssistantOpen(true);
  };
  const closeAssistantWish = (saved) => {
    if (!assistantWishActive.current) return;
    assistantWishResult.current = saved || null;
    setAssistantWish(null);
    if (!isMobile) finishAssistantWish();
  };
  useLayoutEffect(() => {
    const previous = previousPage.current;
    const screen = new URLSearchParams(location.search).get("formScreen");
    previousPage.current = { pageLocation, screen };
    // Entering or returning from a native page keeps its originating controls mounted.
    if (previous?.pageLocation === pageLocation && previous.screen !== screen) return;
    if (noteTaskReview && noteReviewLocation.current === pageLocation) return;
    if (noteTaskReview) {
      noteReviewLocation.current = null;
      noteReviewReturning.current = false;
      setNoteTaskReview(null);
    }
    if (assistantWishActive.current && assistantWishSource.current === location.pathname) return;
    if (assistantWishActive.current) {
      assistantWishActive.current = false;
      assistantWishResult.current = null;
      assistantWishSource.current = null;
      setAssistantWish(null);
    }
    pendingAssistantWish.current = null;
    pendingNoteReview.current = null;
    setNoteRequest(null);
    const showMessages = Boolean(location.state?.messengerOpen);
    const showAssistant = !showMessages && Boolean(location.state?.assistantOpen);
    setOpen(false);
    setNotificationsOpen(false);
    if (showAssistant) showAssistantList();
    setAssistantOpen(showAssistant);
    setMessagesOpen(showMessages);
    setInitialConversationId(location.state?.messengerConversationId || null);
  }, [location, pageLocation, showAssistantList]);
  const setMessengerDrawerOpen = (value) => {
    setMessagesOpen(value);
    if (value) {
      setOpen(false);
      setAssistantOpen(false);
      setNotificationsOpen(false);
    }
    else setInitialConversationId(null);
  };
  const setAssistantDrawerOpen = (value) => {
    setAssistantOpen(value);
    if (value) {
      showAssistantList();
      setOpen(false);
      setNotificationsOpen(false);
      setMessengerDrawerOpen(false);
    }
  };
  const setNotificationDrawerOpen = value => {
    setNotificationsOpen(value);
    if (value) {
      setOpen(false);
      setAssistantOpen(false);
      setMessengerDrawerOpen(false);
    }
  };
  useEffect(() => {
    if (!openNoteId) return;
    const openTasks = event => {
      if (event.detail?.noteId !== openNoteId) return;
      setNoteRequest(event.detail);
      setOpen(false);
      setNotificationsOpen(false);
      setMessagesOpen(false);
      setInitialConversationId(null);
      setAssistantOpen(true);
    };
    window.addEventListener(NOTE_TASKS_REQUEST_EVENT, openTasks);
    return () => window.removeEventListener(NOTE_TASKS_REQUEST_EVENT, openTasks);
  }, [openNoteId]);
  if (isAssistantPath(location.pathname) || location.pathname.startsWith("/app/messenger") || location.pathname.startsWith(`${APP_WISH_CATALOG_PATH}/item/`) || (isMobile && isPublicWishDetailPath(location.pathname))) return null;
  const planningEnabled = hasEnabledPlanningSections(user);
  const inPlanning = planningEnabled && location.pathname === PLANNING_SERVICE.path;
  const search = new URLSearchParams(location.search);
  const requestedTab = search.get("tab");
  const planningTabs = PLANNING_TABS.filter(({ id }) => isPlanningSectionEnabled(user, id));
  const currentTab = resolvePlanningSectionId(user, requestedTab);
  const noteGroupId = search.get("noteGroup");
  const backToNotes = inPlanning && currentTab === "notes" && Boolean(search.get("note") || noteGroupId);
  const backToCanvases = inPlanning && currentTab === "canvas" && Boolean(search.get("canvas"));
  const backNotesSearch = new URLSearchParams({ tab: "notes" });
  if (search.get("note") && noteGroupId) backNotesSearch.set("noteGroup", noteGroupId);
  const backTarget = backToNotes ? `${PLANNING_SERVICE.path}?${backNotesSearch}`
    : backToCanvases ? `${PLANNING_SERVICE.path}?tab=canvas` : returnPath;
  const backLabel = backToNotes ? "Назад к заметкам" : backToCanvases ? "Назад к холстам" : "Назад в приложение";
  return (
    <ControlBar className="planning-fab-controls" data-has-back={inPlanning || undefined} data-daily-todo={inPlanning && currentTab === "todo" || undefined}>
      <div className="planning-fab-extras">
        <Link
          data-control-icon
          to={platformLink(APP_REALITY_PATH, window.location)}
          state={{ realityFromApp: true }}
          className={buttonVariants({ variant: "outline", size: "icon", className: "reality-fab" })}
          aria-label="Природа реальности"
          title="Природа реальности"
        ><Orbit aria-hidden="true" /></Link>
        {location.pathname.replace(/\/+$/, "") === APP_HOME && user.accountType !== "business" && !search.has("owner") && !search.has("publication") &&
          <ShadcnButton type="button" variant="outline" size="icon" className="wish-graph-fab" data-control-icon="" aria-label="Открыть граф желаний"
            title="Граф желаний" aria-haspopup="dialog" onClick={() => navigate(location.pathname + location.search, {
              state: { ...location.state, wishGraph: { space: wishlistSpace(location.search) } },
            })}>
            <Network aria-hidden="true" />
          </ShadcnButton>}
        {user.notificationsEnabled && <NotificationDrawer key={user.id} userId={user.id} open={notificationsOpen} onOpenChange={setNotificationDrawerOpen}
          canAccessHealth={canAccessSphere(user, "health")} previewSubscriptions={user.previewSubscriptionNotifications} />}
        <AssistantDrawer workspace={assistant} enabledSpheres={enabledSphereIds(user)} noteId={openNoteId} noteRequest={noteRequest}
          onReviewNoteTasks={draft => {
            if (pendingNoteReview.current || pendingAssistantWish.current || noteTaskReview) return;
            pendingNoteReview.current = draft;
            setAssistantDrawerOpen(false);
          }} open={assistantOpen} onOpenChange={setAssistantDrawerOpen} onWishlistChanged={profileEditor?.refreshWishlist} onReviewWish={(draft) => {
          if (pendingAssistantWish.current || assistantWishActive.current) return;
          pendingAssistantWish.current = draft;
          setAssistantDrawerOpen(false);
        }} onAfterClose={() => {
          if (pendingNoteReview.current) {
            const draft = pendingNoteReview.current;
            pendingNoteReview.current = null;
            noteReviewLocation.current = pageLocation;
            noteReviewReturning.current = true;
            updateNoteReview(draft.batchId, current => current ?? { rows: createNoteTaskRows(draft.tasks) });
            setNoteTaskReview(draft);
            return;
          }
          if (!pendingAssistantWish.current) return;
          assistantWishActive.current = true;
          assistantWishSource.current = location.pathname;
          setAssistantWish(pendingAssistantWish.current);
          pendingAssistantWish.current = null;
        }} />
        <MessengerDrawer user={user} open={messagesOpen} onOpenChange={setMessengerDrawerOpen} initialConversationId={initialConversationId} />
      </div>
      {noteTaskReview && <AssistantNoteTasks key={noteTaskReview.batchId} value={noteTaskReview} review={noteReviews[noteTaskReview.batchId]}
        onUpdate={change => updateNoteReview(noteTaskReview.batchId, change)} onAfterClose={() => {
          if (!noteReviewReturning.current) return;
          noteReviewReturning.current = false;
          noteReviewLocation.current = null;
          setNoteTaskReview(null);
          setAssistantOpen(true);
        }} />}
      {assistantWish && <WishModal initialDraft={assistantWish} onClose={() => closeAssistantWish()}
        onSaved={closeAssistantWish} onAfterClose={finishAssistantWish} />}
      {inPlanning && <Link
        data-control-icon
        to={backTarget}
        className={cn(buttonVariants({ variant: "outline", size: "icon" }), "planning-fab planning-fab--back rounded-full")}
        aria-label={backLabel}
        title={backLabel}
      ><ArrowLeft aria-hidden="true" /></Link>}
      {inPlanning && isMobile && <div className="planning-fab-space"><PlanningSpaceSwitcher /></div>}
      {planningEnabled && <Popover open={open} onOpenChange={value => {
        setOpen(value);
        if (value) {
          setAssistantOpen(false);
          setNotificationsOpen(false);
          setMessengerDrawerOpen(false);
        }
      }}>
        <PopoverTrigger
          render={<ShadcnButton data-control-icon className="planning-fab planning-fab--launcher" variant="outline" size="icon" type="button" />}
          aria-label="Открыть планирование"
          title="Планирование"
        >
          {open ? <X aria-hidden="true" /> : <Columns3 aria-hidden="true" />}
        </PopoverTrigger>
        <PopoverContent className="planning-fab__panel app-navigation-popup rollapp-body w-80 max-w-(--available-width) !rounded-2xl !p-2" side="top" align="end" sideOffset={isMobile ? 8 : 12}>
          <PopoverTitle className="sr-only">Планирование</PopoverTitle>
          <nav className="flex flex-col gap-1" aria-label="Инструменты планирования">
            {planningTabs.map(({ id, label }) => (
              <Link key={id} to={`${PLANNING_SERVICE.path}?tab=${id}`}
                className={buttonVariants({ variant: inPlanning && currentTab === id ? "secondary" : "ghost", className: "!h-auto !min-h-12 !justify-start !gap-3 !rounded-xl !px-3 !py-2 md:!py-3" })}
                aria-current={inPlanning && currentTab === id ? "page" : undefined}
                onClick={() => setOpen(false)}
              ><span>{label}</span></Link>
            ))}
          </nav>
        </PopoverContent>
      </Popover>}
    </ControlBar>
  );
}
