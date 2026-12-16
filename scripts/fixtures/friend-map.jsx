import React from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Route, Routes } from "react-router-dom";
import { SessionContext } from "@/modules/auth/session.jsx";
import { FriendsPage } from "@/modules/social/friends-page.jsx";
import { AppShell } from "@/modules/shell/app-shell.jsx";
import { ToastContext } from "@/modules/shell/toast.jsx";
import { useVisualViewport } from "@/hooks/use-visual-viewport";
import "../../src/styles.css";
import "../../src/index.css";

const user = { id: "owner", name: "Михаил", username: "owner", friendMapLocationEnabled: true };

function Fixture() {
  useVisualViewport();
  return <AppShell collectionChrome friendsContext>
    <div className="app-shell-chrome-spacer" aria-hidden="true" />
    <Routes><Route path="/friend-map-smoke/:section" element={<FriendsPage accountId={user.id} />} /></Routes>
  </AppShell>;
}

createRoot(document.getElementById("root")).render(
  <BrowserRouter>
    <SessionContext.Provider value={{ user }}>
      <ToastContext.Provider value={() => {}}>
        <Fixture />
      </ToastContext.Provider>
    </SessionContext.Provider>
  </BrowserRouter>,
);
