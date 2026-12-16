import { createContext, useContext, useEffect, useRef, useState } from "react";
import { useSphereSharing } from "../access/sphere-sharing.jsx";
import { useSession } from "../auth/session.jsx";

const ContactGraphNavigation = createContext(null);

export function useContactGraphNavigation() {
  return useContext(ContactGraphNavigation);
}

export function ContactGraphNavigationProvider({ enabled, children }) {
  const { user } = useSession();
  const access = useSphereSharing();
  const trigger = useRef(null);
  const [requested, setRequested] = useState(null);
  const canOpen = Boolean(enabled && user?.id && access.isOwner && !access.readOnly && !access.loading && !access.error);
  const graph = user?.canViewFacebookContactGraph === true ? "network" : "import";
  const active = canOpen && requested?.ownerId === user.id && requested?.graph === graph ? graph : null;

  useEffect(() => {
    if (requested && !active) setRequested(null);
  }, [active, requested]);

  return (
    <ContactGraphNavigation.Provider value={{
      canOpen, graph, active, trigger,
      open: () => setRequested({ ownerId: user.id, graph }),
      close: () => setRequested(null),
    }}>
      {children}
    </ContactGraphNavigation.Provider>
  );
}
