import { createContext, useContext, useEffect, useMemo, useSyncExternalStore, type ReactNode } from "react";
import type { CoreServices } from "./services";
import type { SessionState } from "./session";

interface SessionContextValue { readonly services: CoreServices; readonly state: SessionState }
const SessionContext = createContext<SessionContextValue | null>(null);

export function SessionProvider({ services, children }: { services: CoreServices; children: ReactNode }) {
  const state = useSyncExternalStore(services.session.subscribe, services.session.getSnapshot, services.session.getSnapshot);
  useEffect(() => { void services.session.refresh(); }, [services]);
  const value = useMemo(() => ({ services, state }), [services, state]);
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionContextValue {
  const value = useContext(SessionContext);
  if (!value) throw new Error("useSession must be used inside SessionProvider");
  return value;
}
