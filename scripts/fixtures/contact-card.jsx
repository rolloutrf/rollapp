import { BrowserRouter } from 'react-router-dom';
import { MobileFormPages } from '../../src/components/mobile-form-pages.jsx';
import React from 'react';
import { createRoot } from 'react-dom/client';
import { ContactCardButton } from '../../src/modules/contacts/contact-card-dialog.jsx';
import { useVisualViewport } from '../../src/hooks/use-visual-viewport.js';
import '../../src/styles.css';
import '../../src/index.css';
function Fixture() {
  useVisualViewport();
  const profile = { name: 'Тестовый 😀', username: 'synthetic-user', profileSlug: 'тестовый-профиль' };
  return <main className="app-page rollapp-body"><ContactCardButton profile={profile} /></main>;
}
createRoot(document.getElementById('root')).render(<BrowserRouter><MobileFormPages><Fixture /></MobileFormPages></BrowserRouter>);
