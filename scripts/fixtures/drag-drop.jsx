import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { Toaster } from 'sonner';
import { WishesPage, ProfileEditorProvider, SessionContext, ToastContext, PublicWishGrid } from '../../src/App.jsx?drag-drop-test-export';
import { api } from '../../src/modules/runtime/api.js';
import { CardDragHandle } from '../../src/components/card-drag-handle';
import { WorkoutCard } from '../../src/modules/health/workouts.jsx?collection-badges-export';
import { useCardReorder } from '../../src/hooks/use-card-reorder';
import { PlanningCalendar } from '../../src/modules/calendar/planning-calendar.jsx';
import { CollectionNavigationProvider } from '../../src/modules/categories/collection-navigation.jsx';
import { PublicProfile } from '../../src/modules/wishlist/public-wishlist.jsx';
import '../../src/styles.css';
import '../../src/index.css';
import '../../src/modules/planning/planning-space.css';

let params = new URLSearchParams(location.search);
let mode = params.get('mode') || 'wishes';
window.dragTest = { calls: [], errors: [] };
const wishes = Array.from({ length: 12 }, (_, i) => ({ id: `w${i}`, title: `Медиа ${i + 1} с длинным названием для проверки переноса текста`, space: 'media', listIds: ['general'], status: 'active', privacy: 'public', imageUrl: '', url: 'https://www.youtube.com/watch?v=dQw4w9WgXc' }));
const fixtureSpace = () => params.has('products') ? 'products' : 'media';
const fixtureWishes = () => (params.has('pair') ? (params.has('sourcefirst') ? [wishes[1], wishes[0]] : wishes.slice(0, 2)) : wishes).map(wish => params.has('products') ? { ...wish, space: 'products', url: '' } : wish);
const fixtureGroups = () => params.has('pair')
  ? [{ id: 'g0', title: 'Группа', listId: 'general', space: fixtureSpace(), wishIds: ['w0'] }]
  : params.has('mixed')
  ? [['w0', 'w3', 'w11'], ['w1', 'w2'], ['w5', 'w9'], ['w6', 'w10'], ['w7', 'w8']].map((wishIds, index) => ({ id: `g${index}`, title: `Группа ${index + 1}`, listId: 'general', space: fixtureSpace(), wishIds }))
  : params.has('groups') ? [{ id: 'g0', title: 'Группа', listId: 'general', space: fixtureSpace(), wishIds: params.has('interleaved') ? ['w2', 'w8'] : ['w2', 'w3'] }] : [];
const generalList = { id: 'general', title: 'Мои желания', description: 'Всё, чему я буду рад' };
const owner = { id: 'owner', username: 'owner', name: 'Владелец', moodLevel: 4 };
const listsForMode = () => mode === 'list-tiles' ? [
  generalList,
  ...Array.from({ length: 16 }, (_, i) => ({ id: `list${i}`, title: `Список ${i + 1}`, space: fixtureSpace(), privacy: 'public' })),
] : [generalList];
const dashboard = { wishes: fixtureWishes(), lists: listsForMode(), groups: fixtureGroups() };
// Presentation boundary only. The runner rejects every network API request.
api.get = async path => {
  if (path === '/dashboard') return structuredClone(dashboard);
  if (path === '/profile/owner') return { ...structuredClone(dashboard), profile: owner, isOwner: params.get('profile') === 'owner' };
  if (path === '/gift-suggestions') return { items: [] };
  if (/^\/wish-groups\/[^/]+\/fundraiser$/.test(path)) return { fundraiser: null, isOwner: true, signedIn: true, balance: 0 };
  throw new Error(`Unexpected read: ${path}`);
};
api.post = async (path, payload) => {
  if (path === '/wishes/backfill-previews') return { updated: 0 };
  window.dragTest.calls.push({ path, payload });
  if (path === '/lists/general/groups') {
    const group = { id: 'new', listId: 'general', space: payload.space, wishIds: payload.wishIds, title: 'Новая группа' };
    dashboard.groups.push(group);
    return { group: structuredClone(group) };
  }
  const groupId = path.match(/^\/lists\/general\/groups\/([^/]+)\/wishes$/)?.[1];
  if (groupId) {
    const group = dashboard.groups.find(item => item.id === groupId);
    group.wishIds = [...new Set([...group.wishIds, payload.wishId])];
    return { group: structuredClone(group) };
  }
  return { group: { id: 'new', listId: 'general', space: 'media', wishIds: payload.wishIds || [], title: 'Новая группа' } };
};
api.patch = async (path, payload) => {
  window.dragTest.calls.push({ path, payload });
  if (params.has('hold')) await new Promise((resolve, reject) => { window.dragTest.rejectPendingOrder = () => reject(new Error('Ошибка сохранения')); });
  if (params.has('fail')) throw new Error('Ошибка сохранения');
  if (path === '/wishes/reorder') dashboard.wishes = payload.wishIds.map(id => dashboard.wishes.find(wish => wish.id === id));
  return {};
};
function Collection() {
  const [items, setItems] = useState(wishes);
  const [disabled, setDisabled] = useState(false);
  const [scope, setScope] = useState('initial');
  window.dragTest.switchScope = () => { setScope('other'); setItems(wishes.slice(6)); };
  window.dragTest.disable = () => setDisabled(true);
  const drag = useCardReorder({ scopeKey: scope, items, onItemsChange: setItems, disabled, persistOrder: ids => api.patch('/collection/reorder', { ids }), getItemLabel: item => item.title, collectionLabel: 'карточек', groupingEnabled: true, onCreateGroup: (id, target) => api.post('/collection/groups', { id, target }) });
  return <div className="app-page"><div className="wish-grid snippet-grid" ref={drag.listRef}>{items.map(item => <article key={item.id} data-sortable-card-id={item.id} onPointerDown={event => drag.beginPointerDrag(event, item.id)} className={`education-card ${drag.draggedId === item.id ? 'is-dragging' : ''}`}><CardDragHandle title={item.title} disabled={disabled} /><button data-card-drag-trigger className="w-full touch-pan-y bg-muted p-8">{item.title}</button></article>)}</div><output hidden data-order-busy>{String(drag.orderBusy)}</output></div>;
}
function CollectionBadges() {
  return <div className="app-page"><ul className="grid list-none grid-cols-2 gap-x-3 gap-y-7 lg:grid-cols-4">
    {[false, true].flatMap(readOnly => ['planned', 'completed', 'skipped'].map(status => {
      const workout = { id: `${readOnly}-${status}`, title: 'Тренировка в бассейне', workoutType: 'swimming', status, workoutOn: '2026-10-24', durationMinutes: 30 };
      return <li key={workout.id} className="min-w-0" data-snippet-badge-case={status}>
        <WorkoutCard workout={workout} onEdit={readOnly ? undefined : () => {}} onDelete={readOnly ? undefined : () => {}} />
      </li>;
    }))}
  </ul></div>;
}
function PublicCollection() {
  const [enabled, setEnabled] = useState(true);
  window.dragTest.disable = () => setEnabled(false);
  return <div className="app-page wishes-page"><PublicWishGrid wishes={wishes} allWishes={wishes} ownerCollection={enabled} onReorder={ids => api.patch('/public/reorder', { wishIds: ids })} onOpen={() => window.dragTest.calls.push({ path: 'open' })} profile={{ username: 'owner' }} lists={dashboard.lists} /></div>;
}
function Calendar() {
  const [tasks, setTasks] = useState([{ id: 't0', title: 'Событие', dueOn: '2026-10-19', startTime: '10:00', durationMinutes: 60, columnId: 'c0', completed: false }]);
  return <PlanningCalendar tasks={tasks} columns={[{ id: 'c0', title: 'Задачи' }]} onEdit={() => {}} onCreate={patch => window.dragTest.calls.push({ path: 'create', payload: patch })} onSave={async (id, patch) => { window.dragTest.calls.push({ path: 'schedule', payload: patch }); setTasks(items => items.map(item => item.id === id ? { ...item, ...patch } : item)); }} />;
}
const root = createRoot(document.getElementById('root'));
let generation = 0;
function render() {
  const profile = params.get('profile');
  const user = profile === 'guest' ? null : owner;
  const path = profile ? `/owner/${fixtureSpace()}`
    : mode === 'calendar' ? '/?date=2026-10-19&view=day' : `/app/wishes?tab=${fixtureSpace()}`;
  root.render(<MemoryRouter key={generation} initialEntries={[path]}>
    <SessionContext.Provider value={{ user }}>
      <ToastContext.Provider value={message => window.dragTest.errors.push(message)}>
        {profile ? <ProfileEditorProvider><CollectionNavigationProvider>
          <Routes><Route path="/:username/:space" element={<PublicProfile />} /></Routes>
        </CollectionNavigationProvider></ProfileEditorProvider>
          : <div className="app-layout app-layout--dark"><main className="app-main app-main--wishes">
            {mode === 'badges' ? <CollectionBadges /> : mode === 'public' ? <PublicCollection />
              : mode === 'collection' ? <Collection /> : mode === 'calendar' ? <Calendar />
                : <ProfileEditorProvider><WishesPage version={0} onAdd={() => {}} /></ProfileEditorProvider>}
          </main></div>}
        <Toaster />
      </ToastContext.Provider>
    </SessionContext.Provider>
  </MemoryRouter>);
}
window.dragTest.remount = () => { generation++; flushSync(render); };
window.dragTest.reset = (query = location.search) => {
  history.replaceState(null, '', `/__drag-drop${query}`);
  params = new URLSearchParams(query); mode = params.get('mode') || 'wishes';
  dashboard.lists = listsForMode();
  dashboard.groups = fixtureGroups();
  window.dragTest.calls = []; window.dragTest.errors = [];
  dashboard.wishes = fixtureWishes();
  generation++; flushSync(render); window.scrollTo({ top: 0, behavior: 'instant' });
};
render();
