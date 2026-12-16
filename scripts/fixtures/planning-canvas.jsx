import React from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, useLocation } from "react-router-dom";
import { SessionContext } from "@/modules/auth/session.jsx";
import { CollectionNavigationProvider } from "@/modules/categories/collection-navigation.jsx";
import { PlanningCanvas } from "@/modules/planning/planning-canvas.jsx";
import { PlanningSpacesProvider } from "@/modules/planning/planning-space-switcher.jsx";
import { GlobalAppChrome } from "@/modules/shell/app-chrome.jsx";
import { ToastProvider } from "@/modules/shell/toast.jsx";
import "../../src/styles.css";
import "../../src/index.css";
import "../../src/spacing.css";
import "../../src/modules/planning/planning-space.css";

document.documentElement.classList.toggle("dark", matchMedia("(prefers-color-scheme: dark)").matches);

const user = { id: "canvas-smoke-user", username: "canvas", name: "Холст", enabledPlanningSections: ["canvas"] };

function Layout() {
  const location = useLocation();
  const editor = new URLSearchParams(location.search).has("canvas");
  return <div className={`app-layout app-layout--dark ${editor ? "app-layout--planning" : "app-layout--planning-notes"}`}>
    <main className="app-main"><PlanningCanvas /></main>
  </div>;
}

function Fixture() {
  return <SessionContext.Provider value={{ user, loading: false, error: null }}>
    <BrowserRouter>
      <ToastProvider>
        <CollectionNavigationProvider>
          <PlanningSpacesProvider>
            <GlobalAppChrome />
            <Layout />
          </PlanningSpacesProvider>
        </CollectionNavigationProvider>
      </ToastProvider>
    </BrowserRouter>
  </SessionContext.Provider>;
}

createRoot(document.getElementById("root")).render(<Fixture />);
