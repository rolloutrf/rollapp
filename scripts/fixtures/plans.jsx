import { BrowserRouter } from "react-router-dom";
import { createRoot } from "react-dom/client";
import { MobileFormPages } from "@/components/mobile-form-pages";
import { SessionContext } from "@/modules/auth/session.jsx";
import { EntityLinksProvider } from "@/modules/planning/entity-links.jsx";
import { PlanningSpace } from "@/modules/planning/planning-space.jsx";
import "../../src/styles.css";
import "../../src/index.css";

const user = { id: "viewer", enabledPlanningSections: ["goals", "projects"] };
createRoot(document.getElementById("root")).render(
  <BrowserRouter>
    <SessionContext.Provider value={{ user }}>
      <MobileFormPages>
        <EntityLinksProvider>
          <PlanningSpace />
        </EntityLinksProvider>
      </MobileFormPages>
    </SessionContext.Provider>
  </BrowserRouter>,
);
