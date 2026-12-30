// Explicit UI transport: no requests reach the API or a database.
import React from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Routes, Route } from 'react-router-dom';
import { ContactsSpherePage, ToastProvider, SessionContext, ProfileEditorProvider, PersistentProfileHero, PublicProfile, CollectionNavigationProvider } from '../../src/App.jsx?contacts-feed-test-export';
import { MobileFormPages } from '../../src/components/mobile-form-pages.jsx';
import { useVisualViewport } from '../../src/hooks/use-visual-viewport.js';
import { SphereSharingProvider } from '../../src/modules/access/sphere-sharing.jsx';
import { ContactGraphNavigationProvider } from '../../src/modules/contacts/contact-graph-navigation.jsx';
import { PrivateSphereNavigation } from '../../src/modules/shell/private-sphere-navigation.jsx';
import { api } from '../../src/modules/runtime/api.js';
import '../../src/styles.css';
import '../../src/index.css';
const photoUrl = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGO4E+z2aosgg1LFvYQ93gArnwYE5LsQDwAAAABJRU5ErkJggg==';
const contacts = Array.from({ length: 145 }, (_, i) => ({ id: String(i), name: `Контакт ${String(i).padStart(3, '0')}`, company: 'Компания', role: 'Дизайнер', favorite: false, marking: null, links: [] }));
contacts[0].hasNotes = true;
contacts[0].fromOriginalContacts = true;
contacts[0].marking = "gold";
contacts[0].status = "В работе";
contacts[0].links = [{ label: 'Facebook', url: 'https://www.facebook.com/example' }, { label: 'Telegram', url: 'https://t.me/example' }];
contacts[134].company = 'Северная звезда';
contacts[135].company = 'северная  звезда';
contacts[136].company = 'Группа Север';
contacts[137].company = 'Не отсортированные';
contacts[138].company = 'Зелёный город';
window.feedTest = { requests: [], friendMapRequests: [], graphRequests: 0, failNext: false, delay: 0 };
const graphContacts = new Map([["example", "0"]]);
const hiddenGraphNodes = new Set();
const fixtureManualLinksKey = 'contacts-feed-manual-links';
api.get = async (path) => {
  if (path === '/contacts/export') {
    window.feedTest.exportRequests = (window.feedTest.exportRequests || 0) + 1;
    if (window.feedTest.failExport) throw new Error('Не удалось выгрузить контакты');
    return {
      format: 'rollapp-contacts-export', version: 1, exportedAt: '2026-12-14T14:00:00Z',
      contacts: contacts.map(({ hasNotes, ...contact }) => ({ ...contact, notes: hasNotes ? 'Приватная заметка' : '' })),
      graph: {
        nodes: contacts.map(({ id, name }) => ({ id, name, contactId: id })),
        links: [{ source: '0', target: '1' }],
      },
    };
  }
  if (path === '/contacts/fb-graph') {
    window.feedTest.graphRequests += 1;
    if (window.feedTest.failGraph) throw new Error('Не удалось прочитать сеть');
    if (window.feedTest.ownerGraph) {
      const links = [
        { source: 'contact-card:0', target: 'contact-card:1' },
        ...JSON.parse(sessionStorage.getItem(fixtureManualLinksKey) ?? '[]'),
      ];
      return {
        ownerId: 'contact-card:0',
        nodes: contacts.slice(0, 90).map(({ id, name }) => ({
          id: `contact-card:${id}`, contactId: id, name,
          degree: links.filter(link => link.source === `contact-card:${id}` || link.target === `contact-card:${id}`).length,
        })),
        links,
      };
    }
    if (window.feedTest.largeGraph) {
      const friends = Array.from({ length: 72 }, (_, index) => ({
        id: `friend-${index + 1}`,
        name: index === 71 ? `Яна ${'Ж'.repeat(130)}` : `Связь ${index + 1}`,
        degree: 1,
        photoUrl: index === 71 ? photoUrl : index === 0 ? 'data:image/png;base64,AA==' : undefined,
        avatarPath: index === 69 ? `${photoUrl}#focus-avatar` : undefined,
      }));
      return {
        nodes: [
          { id: 'hub', name: 'Участник с длинным списком', degree: friends.length, photoUrl },
          { id: 'isolated', name: contacts[134].name, contactId: contacts[134].id, degree: 0,
            contactFilters: { company: contacts[134].company } },
          ...friends,
        ],
        links: [
          ...friends.map(({ id }) => ({ source: id, target: 'hub' })),
          { source: 'hub', target: 'friend-1' },
        ],
      };
    }
    const nodes = [
      { id: 'example', name: 'Друг из примера', url: 'https://www.facebook.com/example', mutual: 24, community: 0,
        contactFilters: { company: 'Граф Студия', category: 'Design', favorite: contacts[0].favorite } },
      { id: 'second', name: 'Другой участник', community: 1, contactFilters: { company: 'Граф Студия', category: 'Product', favorite: true } },
      { id: 'third', name: 'Третий участник', community: 2, contactFilters: { company: 'Другая студия', category: 'Design', favorite: true } },
    ].filter(({ id }) => !hiddenGraphNodes.has(id));
    const links = [{ source: 'example', target: 'second' }, { source: 'example', target: 'third' }]
      .filter(({ source, target }) => !hiddenGraphNodes.has(source) && !hiddenGraphNodes.has(target));
    return {
      nodes: nodes.map(node => ({ ...node, degree: links.filter(({ source, target }) => source === node.id || target === node.id).length })),
      links,
      meta: {},
    };
  }
  const graphContact = /^\/contacts\/fb-graph\/([^/]+)\/contact$/.exec(path);
  if (graphContact) {
    const id = graphContact[1];
    const contact = contacts.find(item => item.id === graphContacts.get(id));
    return { contact: contact ? { ...contact } : null, draft: { name: id === 'second' ? 'Другой участник' : 'Участник графа', links: [] } };
  }
  if (path.startsWith('/sphere-shares/context?')) return { owner: profile, isOwner: true };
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
api.delete = async (path) => {
  const index = contacts.findIndex(c => path === '/contacts/' + encodeURIComponent(c.id) + '/permanent');
  if (index >= 0) {
    const [removed] = contacts.splice(index, 1);
    return { permanentlyDeleted: removed.id };
  }
  const member = /^\/contacts\/fb-graph\/([^/]+)$/.exec(path);
  if (!member) throw new Error(`Unexpected DELETE ${path}`);
  window.feedTest.graphRemovals = (window.feedTest.graphRemovals || 0) + 1;
  if (window.feedTest.failGraphRemoval) throw new Error('Не удалось удалить участника');
  hiddenGraphNodes.add(decodeURIComponent(member[1]));
  return { deleted: true };
};
api.post = async (path, body) => {
  if (path.startsWith('/friend-map/')) window.feedTest.friendMapRequests.push(path);
  if (path === '/contacts/fb-graph/links' && window.feedTest.ownerGraph) {
    if (window.feedTest.failManualLink) throw new Error('Не удалось сохранить связь');
    const link = { source: body.source, target: body.target, kind: 'manual' };
    const links = JSON.parse(sessionStorage.getItem(fixtureManualLinksKey) ?? '[]');
    const match = links.find(row => (row.source === link.source && row.target === link.target)
      || (row.source === link.target && row.target === link.source));
    if (match) return { link: match };
    sessionStorage.setItem(fixtureManualLinksKey, JSON.stringify([...links, link]));
    return { link };
  }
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
  throw new Error(`Unexpected POST ${path}`);
};
api.patch = async (path, body) => {
  if (path.startsWith('/friend-map/')) window.feedTest.friendMapRequests.push(path);
  await new Promise((resolve) => setTimeout(resolve, 80));
  if (window.feedTest.failPatch) throw new Error('Не удалось сохранить');
  const edit = contacts.find((item) => path === `/contacts/${item.id}`);
  if (edit) {
    Object.assign(edit, body);
    return { contact: { ...edit } };
  }
  contacts.find((item) => path === `/contacts/${item.id}/favorite`).favorite = body.favorite;
  return { ok: true };
};
// Isolated transport for the canvas browser test. No production API calls.
if (location.search === "?canvases") {
  contacts[3].avatarUrl = photoUrl;
  const get = api.get;
  const root = "/contacts/canvases";
  const docs = [];
  const response = canvas => structuredClone({ canvas, contacts: contacts.filter(c => canvas.document.nodes.some(node => node.id === c.id)) });
  const find = path => docs.find(c => path === root + "/" + encodeURIComponent(c.id));
  window.feedTest.canvases = docs;
  api.get = async path => path === root ? { canvases: structuredClone(docs) } : find(path) ? response(find(path)) : get(path);
  api.post = async (path, { title }) => {
    if (path !== root) throw new Error(path);
    const canvas = { id: "contacts:" + docs.length, title, revision: 1, document: { nodes: [], links: [] } };
    docs.push(canvas);
    return response(canvas);
  };
  api.patch = async (path, patch) => {
    const canvas = find(path);
    if (!canvas || patch.revision !== canvas.revision) throw new Error("Конфликт версии");
    if (window.feedTest.failPatch) throw new Error("Не удалось сохранить");
    Object.assign(canvas, structuredClone(patch));
    return { revision: ++canvas.revision };
  };
  api.delete = async (path, { revision }) => {
    const canvas = find(path);
    if (!canvas || revision !== canvas.revision) throw new Error("Конфликт версии");
    docs.splice(docs.indexOf(canvas), 1);
  };
}
const profile = { accountType: 'personal', enabledSpheres: ['wishlist', 'career'], name: 'Тестовый Пользователь', username: 'synthetic-user', email: 'private@example.org', bio: 'PRIVATE-BIO', id: 'PRIVATE-ID', notes: 'PRIVATE-NOTES' };
const scope = { sphere: 'career', section: 'contacts' };
function Fixture() {
  useVisualViewport();
  const [canViewFacebookContactGraph, setGraphAccess] = React.useState(false);
  const [moodLevel, setMoodLevel] = React.useState(null);
  window.feedTest.setGraphAccess = setGraphAccess;
  window.feedTest.setMoodLevel = setMoodLevel;
  const publicView = location.pathname.includes('/public/');
  const user = { ...profile, canViewFacebookContactGraph, moodLevel };
  return <BrowserRouter><SessionContext.Provider value={{ user: publicView ? null : user, loading: false }}><ToastProvider><MobileFormPages><ProfileEditorProvider><CollectionNavigationProvider>
    <Routes>
      <Route path="/__contacts-feed/public/:username" element={<PublicProfile />} />
      <Route path="*" element={
        <SphereSharingProvider currentUser={user} scope={scope} search="">
          <ContactGraphNavigationProvider enabled>
            <PersistentProfileHero user={profile} sectionNavigation={<PrivateSphereNavigation user={user} />} />
            <ContactsSpherePage />
          </ContactGraphNavigationProvider>
        </SphereSharingProvider>
      } />
    </Routes>
  </CollectionNavigationProvider></ProfileEditorProvider></MobileFormPages></ToastProvider></SessionContext.Provider></BrowserRouter>;
}
createRoot(document.getElementById('root')).render(<Fixture />);
