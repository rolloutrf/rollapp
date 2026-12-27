import { useLocation, useNavigate } from "react-router-dom";
import { createContext, useContext, useEffect, useMemo, useState } from "react";
import { api } from "@/modules/runtime/api.js";
import { isSphereSection } from "../../../shared/modules/access/sphere-sharing.js";

const SphereSharingContext = createContext({
  active: false,
  loading: false,
  error: null,
  owner: null,
  people: [],
  isOwner: true,
  readOnly: false,
  sphere: "",
  section: "",
  reload: async () => {},
});

export function sphereScopeFromLocation(pathname, search, tabsBySphere = {}) {
  const sphere = pathname.match(/^\/app\/spheres\/([^/]+)/)?.[1] || "";
  if (!sphere) return null;
  if (sphere === "contacts") return { sphere: "career", section: "contacts" };
  const tabs = tabsBySphere[sphere] || [];
  const params = new URLSearchParams(search);
  const requested = params.get("tab");
  const identityCatalog = /^\/app\/spheres\/identity\/business\/catalog\/?$/.test(pathname);
  // The combined reports tab has no separate sharing scope.
  const reports = sphere === "identity" && ["identity-reports", "gallup", "hogan"].includes(requested);
  const report = params.get("report") || requested;
  const section = reports
    ? (report === "hogan" ? "hogan" : "gallup")
    : tabs.some((tab) => tab.id === requested) ? requested : tabs[0]?.id;
  if (!section || !isSphereSection(sphere, section)) return null;
  const catalog = identityCatalog && params.get("view") !== "offers" && !params.has("owner");
  return { sphere, section, catalog };
}

export function SphereSharingProvider({ children, currentUser, scope, search }) {
  const location = useLocation();
  const navigate = useNavigate();
  const requestedOwner = scope?.sphere === "wishlist" ? "" : new URLSearchParams(search).get("owner")?.trim().toLowerCase() || "";
  // The owner's catalogue only needs one access check as the selected tab changes.
  const accessSection = scope?.catalog ? "four-questions" : scope?.section;
  const scopeKey = scope ? JSON.stringify([currentUser?.id, scope.sphere, accessSection, requestedOwner]) : "";
  const [{ version, background }, setRevision] = useState({ version: 0, background: false });
  const [result, setResult] = useState(null);
  const state = result?.key === scopeKey ? result : null;

  useEffect(() => {
    if (!scopeKey) {
      setResult(null);
      return undefined;
    }
    let current = true;
    const query = new URLSearchParams({ sphere: scope.sphere, section: accessSection });
    if (requestedOwner) query.set("owner", requestedOwner);
    api.get(`/sphere-shares/context?${query.toString()}`).then((context) => {
      if (current) setResult({ key: scopeKey, version, error: null, context });
    }).catch((error) => {
      if (current) setResult({ key: scopeKey, version, error, context: null });
    });
    return () => { current = false; };
  }, [requestedOwner, accessSection, scope?.sphere, scopeKey, version]);

  const ownerAddress = state?.context?.owner?.profileSlug;
  useEffect(() => {
    if (!requestedOwner || !ownerAddress || requestedOwner === ownerAddress) return;
    const params = new URLSearchParams(location.search);
    params.set("owner", ownerAddress);
    navigate({ pathname: location.pathname, search: `?${params}`, hash: location.hash }, { replace: true, state: location.state });
  }, [requestedOwner, ownerAddress, location, navigate]);

  const value = useMemo(() => {
    const context = state?.context;
    const owner = context?.owner || (!requestedOwner ? currentUser : null);
    const isOwner = context?.isOwner ?? !requestedOwner;
    return {
      active: Boolean(scope),
      loading: Boolean(scope && (!state || (!background && state.version !== version))),
      error: state?.error || null,
      owner,
      people: context?.people || [],
      isOwner,
      readOnly: Boolean(scope && context && !isOwner),
      sphere: scope?.sphere || "",
      section: scope?.section || "",
      reload: async ({ background = false } = {}) => setRevision((value) => ({ version: value.version + 1, background })),
    };
  }, [background, currentUser, requestedOwner, scope, state, version]);

  return <SphereSharingContext.Provider value={value}>{children}</SphereSharingContext.Provider>;
}

export function useSphereSharing() {
  return useContext(SphereSharingContext);
}
