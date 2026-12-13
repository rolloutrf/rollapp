// Explicit UI transport: no requests reach the API or a database.
import React from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Routes, Route } from 'react-router-dom';
import { ContactsSpherePage, ToastProvider, SessionContext, ProfileEditorProvider, PersistentProfileHero, PublicProfile, CollectionNavigationProvider } from '../../src/App.jsx?contacts-feed-test-export';
import { MobileFormPages } from '../../src/components/mobile-form-pages.jsx';
import { useVisualViewport } from '../../src/hooks/use-visual-viewport.js';
import { api } from '../../src/modules/runtime/api.js';
import '../../src/styles.css';
import '../../src/index.css';
const contacts = Array.from({ length: 145 }, (_, i) => ({ id: String(i), name: `Контакт ${String(i).padStart(3, '0')}`, company: 'Компания', role: 'Дизайнер', favorite: false, links: [] }));
contacts[0].hasNotes = true;
contacts[0].links = [{ label: 'Facebook', url: 'https://www.facebook.com/example' }, { label: 'Telegram', url: 'https://t.me/example' }];
contacts[134].company = 'Северная звезда';
contacts[135].company = 'северная  звезда';
contacts[136].company = 'Группа Север';
contacts[137].company = 'Не отсортированные';
contacts[138].company = 'Зелёный город';
window.feedTest = { requests: [], graphRequests: 0, failNext: false, delay: 0 };
let locationSharing = true;
const graphContacts = new Map([["example", "0"]]);
api.get = async (path) => {
  if (path === '/contacts/fb-graph') {
    window.feedTest.graphRequests += 1;
    if (window.feedTest.failGraph) throw new Error('Не удалось прочитать сеть');
    if (window.feedTest.largeGraph) {
      const photoUrl = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGO4E+z2aosgg1LFvYQ93gArnwYE5LsQDwAAAABJRU5ErkJggg==';
      const friends = Array.from({ length: 72 }, (_, index) => ({
        id: `friend-${index + 1}`,
        name: index === 71 ? `Яна ${'Ж'.repeat(130)}` : `Связь ${index + 1}`,
        degree: 1,
        photoUrl: index === 71 ? photoUrl : index === 0 ? 'data:image/png;base64,AA==' : undefined,
      }));
      return {
        nodes: [
          { id: 'hub', name: 'Участник с длинным списком', degree: friends.length, photoUrl },
          { id: 'isolated', name: 'Участник без связей', degree: 0 },
          ...friends,
        ],
        links: [
          ...friends.map(({ id }) => ({ source: id, target: 'hub' })),
          { source: 'hub', target: 'friend-1' },
        ],
      };
    }
    return {
      nodes: [
        { id: 'example', name: 'Друг из примера', url: 'https://www.facebook.com/example', degree: 2, mutual: 24, community: 0 },
        { id: 'second', name: 'Другой участник', degree: 1, community: 1 },
        { id: 'third', name: 'Третий участник', degree: 1, community: 2 },
      ],
      links: [{ source: 'example', target: 'second' }, { source: 'example', target: 'third' }],
      meta: {},
    };
  }
  const graphContact = /^\/contacts\/fb-graph\/([^/]+)\/contact$/.exec(path);
  if (graphContact) {
    const id = graphContact[1];
    const contact = contacts.find(item => item.id === graphContacts.get(id));
    return { contact: contact ? { ...contact } : null, draft: { name: id === 'second' ? 'Другой участник' : 'Участник графа', links: [] } };
  }
  if (path === '/auth/yandex/config') return { enabled: false };
  if (path.startsWith('/profile/')) return { profile, lists: [], wishes: [], groups: [], isOwner: false, isFollowing: false, followersCount: 0, followingCount: 0 };
  if (/^\/contacts\/\d+$/.test(path)) return { contact: contacts.find(contact => contact.id === path.split('/').at(-1)) };
  const query = new URL(path, location.origin).searchParams;
  window.feedTest.requests.push(path);
  const delay = window.feedTest.delay;
  await new Promise((resolve) => setTimeout(resolve, delay || 40));
  if (window.feedTest.failNext) { window.feedTest.failNext = false; throw new Error('Ошибка загрузки'); }
  const matches = contacts.filter((item) => (!query.get('search') || item.name.includes(query.get('search'))) && (!query.get('favorite') || item.favorite));
  const page = Number(query.get('page')), pageSize = Number(query.get('pageSize'));
  return { contacts: matches.slice((page - 1) * pageSize, page * pageSize).map((item) => ({ ...item })), total: matches.length, favoriteTotal: contacts.filter((item) => item.favorite).length, page, pageSize, hasMore: page * pageSize < matches.length, facets: { companies: [...new Set(contacts.map((item) => item.company))].map(company => ({ company, count: 1 })) } };
};
api.resolveContactAvatar = async () => { throw new Error('В браузерном стенде нет фото из соцсети'); };
api.post = async (path, body) => {
  const graphContact = /^\/contacts\/fb-graph\/([^/]+)\/contact$/.exec(path);
  if (graphContact) {
    if (window.feedTest.failGraphSave) throw new Error('Не удалось сохранить контакт из графа');
    const id = graphContact[1];
    const { contactId, ...fields } = body;
    let contact = contacts.find(item => item.id === graphContacts.get(id));
    if ((contact?.id ?? null) !== contactId) throw new Error('Связь изменилась');
    if (contact) Object.assign(contact, fields);
    else {
      contact = { ...fields, id: String(contacts.length), favorite: false };
      contacts.push(contact);
      graphContacts.set(id, contact.id);
    }
    return { contact: { ...contact } };
  }
  if (path === '/friend-map/contact-proximities') return {
    preferences: { shareLocation: locationSharing, nearbyNotifications: false },
    selfLocationAvailable: locationSharing,
    contactProximities: body.contactIds.includes('0') ? {
      0: { band: 'near', label: 'Рядом', approximateDistance: 'около 600 м', observedAt: '2026-11-28T10:00:00Z' },
    } : {},
    locationTtlMinutes: 10,
  };
  throw new Error(`Unexpected POST ${path}`);
};
api.patch = async (path, body) => {
  await new Promise((resolve) => setTimeout(resolve, 80));
  if (window.feedTest.failPatch) throw new Error('Не удалось сохранить');
  if (path === '/friend-map/preferences') {
    locationSharing = body.shareLocation;
    return { preferences: { shareLocation: locationSharing, nearbyNotifications: false } };
  }
  contacts.find((item) => path === `/contacts/${item.id}/favorite`).favorite = body.favorite;
  return { ok: true };
};
const profile = { name: 'Тестовый Пользователь', username: 'synthetic-user', email: 'private@example.org', bio: 'PRIVATE-BIO', id: 'PRIVATE-ID', notes: 'PRIVATE-NOTES' };
function Fixture() {
  useVisualViewport();
  const [canViewFacebookContactGraph, setGraphAccess] = React.useState(false);
  window.feedTest.setGraphAccess = setGraphAccess;
  const publicView = location.pathname.includes('/public/');
  const user = canViewFacebookContactGraph ? { ...profile, canViewFacebookContactGraph } : profile;
  return <BrowserRouter><SessionContext.Provider value={{ user: publicView ? null : user, loading: false }}><ToastProvider><MobileFormPages><ProfileEditorProvider><CollectionNavigationProvider>
    <Routes><Route path="/__contacts-feed/public/:username" element={<PublicProfile />} /><Route path="*" element={<><PersistentProfileHero user={profile} /><ContactsSpherePage /></>} /></Routes>
  </CollectionNavigationProvider></ProfileEditorProvider></MobileFormPages></ToastProvider></SessionContext.Provider></BrowserRouter>;
}
createRoot(document.getElementById('root')).render(<Fixture />);
