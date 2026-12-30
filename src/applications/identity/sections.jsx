import { IdentityLists } from "@/modules/identity/identity-lists.jsx";
import { GallupProfile } from "@/modules/identity/gallup-profile.jsx";
import { IdentityGeneratedDocuments, IdentityReportEmpty, IdentityReportStatus } from "@/modules/identity/identity-report-manager.jsx";
import { IdentityReportsPage } from "@/modules/identity/identity-reports-page.jsx";

function HoganReport({ reportState: { state, error, load } }) {
  if (state.mode === "loading" || state.mode === "error") {
    return <IdentityReportStatus mode={state.mode} error={error} onRetry={load} />;
  }
  return state.mode === "generated"
    ? <IdentityGeneratedDocuments report={state.report} />
    : <IdentityReportEmpty label="Hogan" />;
}

function Reports() {
  return <IdentityReportsPage
    renderGallup={reportState => <GallupProfile reportState={reportState} />}
    renderHogan={reportState => <HoganReport reportState={reportState} />}
  />;
}

const sections = {
  "four-questions": IdentityLists,
  theses: IdentityLists,
  principles: IdentityLists,
  "identity-reports": Reports,
  values: IdentityLists,
  character: IdentityLists,
  mission: IdentityLists,
  "ideal-state": IdentityLists,
  "personal-development-plan": IdentityLists,
  "life-strategy": IdentityLists,
};

export default function IdentitySection({ tab }) {
  const Section = sections[tab.id];
  return <Section tab={tab} />;
}
