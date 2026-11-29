import React from "react";
import { createRoot } from "react-dom/client";
import { Toaster } from "sonner";
import { SessionContext } from "@/modules/auth/session.jsx";
import { PlanningCanvas } from "@/modules/planning/planning-canvas.jsx";
import "../../src/styles.css";
import "../../src/index.css";
import "../../src/spacing.css";
import "../../src/modules/planning/planning-space.css";

const user = { id: "canvas-smoke-user", username: "canvas", name: "Холст" };

function Fixture() {
  return <SessionContext.Provider value={{ user, loading: false, error: null }}>
    <div className="app-layout app-layout--dark app-layout--planning">
      <main className="app-main"><PlanningCanvas /></main>
    </div>
    <Toaster />
  </SessionContext.Provider>;
}

createRoot(document.getElementById("root")).render(<Fixture />);
