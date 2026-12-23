import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import type { Trace } from "./api";

interface LiveState {
  connected: boolean;
  mode: string | null;
  recent: Trace[];
  received: number;
}

const LiveCtx = createContext<LiveState>({ connected: false, mode: null, recent: [], received: 0 });

/** One EventSource for the whole app. The API feeds it from a MongoDB change stream. */
export function LiveProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<LiveState>({ connected: false, mode: null, recent: [], received: 0 });
  useEffect(() => {
    const es = new EventSource("/api/live");
    es.addEventListener("hello", (e) => setState((s) => ({ ...s, connected: true, mode: JSON.parse((e as MessageEvent).data).mode })));
    es.addEventListener("trace", (e) => {
      const t = JSON.parse((e as MessageEvent).data) as Trace;
      setState((s) => ({ ...s, recent: [t, ...s.recent].slice(0, 60), received: s.received + 1 }));
    });
    es.onerror = () => setState((s) => ({ ...s, connected: false }));
    es.onopen = () => setState((s) => ({ ...s, connected: true }));
    return () => es.close();
  }, []);
  return <LiveCtx.Provider value={state}>{children}</LiveCtx.Provider>;
}

// eslint-disable-next-line react-refresh/only-export-components
export const useLive = () => useContext(LiveCtx);
