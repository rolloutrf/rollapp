import React from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { MemberNumberPage } from "@/modules/profile/member-number-page.jsx";
import { InvitesManager } from "@/modules/auth/invites-manager.jsx";
import { MobileFormPages } from "@/components/mobile-form-pages";
import { RegistrationForm, ProfileSettingsModal, SessionContext, ToastContext } from "@/App.jsx?member-invites-smoke";
import "../../src/styles.css";
import "../../src/index.css";

const search = new URLSearchParams(location.search);
const user = { id: "fixture-user", memberNumber: search.has("assigned") ? "30000" : null };
createRoot(document.getElementById("root")).render(<BrowserRouter>
  <SessionContext.Provider value={{ user: null, refresh: async () => {} }}><ToastContext.Provider value={() => {}}><MobileFormPages>
    {search.has("profile") ? <ProfileSettingsModal user={{ id: "fixture-user", name: "Владелец", username: "koloskof", bio: "", birthday: null, avatarUrl: "", canInvite: true, memberNumber: search.has("assigned") ? "01234" : null }} onClose={() => {}} onSaved={() => {}} />
      : search.has("auth") ? <RegistrationForm emailRegistration invite={"a".repeat(43)} email="invited@example.com" /> : <div className="app-layout app-layout--dark"><main className="app-main">
      {search.has("invites") ? <section className="app-page rollapp-body"><InvitesManager /></section> : <MemberNumberPage user={user} />}
    </main></div>}
  </MobileFormPages></ToastContext.Provider></SessionContext.Provider>
</BrowserRouter>);
