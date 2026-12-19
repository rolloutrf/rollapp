export const contactsFixture = {
  name: 'contacts-feed-fixture', enforce: 'pre',
  transform(source, id) { if (id.includes('/src/App.jsx?contacts-feed-test-export')) return `${source}\nexport { ContactsSpherePage } from \"./modules/contacts/contacts-page.jsx\";\nexport { ToastProvider } from \"./modules/shell/toast.jsx\";\nexport { SessionContext } from \"./modules/auth/session.jsx\";\nexport { ProfileEditorProvider } from \"./modules/profile/profile-editor.jsx\";\nexport { PersistentProfileHero } from \"./modules/profile/profile-hero.jsx\";\nexport { PublicProfile } from \"./modules/wishlist/public-wishlist.jsx\";\nexport { CollectionNavigationProvider } from \"./modules/categories/collection-navigation.jsx\";`; },
  configureServer(vite) { vite.middlewares.use(async (req, res, next) => {
    if (!req.url.startsWith('/__contacts-feed')) return next();
    res.setHeader('Content-Type', 'text/html');
    res.end(await vite.transformIndexHtml(req.url, '<!doctype html><html class="dark"><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/scripts/fixtures/contacts-feed.jsx"></script></body></html>'));
  }); },
};
