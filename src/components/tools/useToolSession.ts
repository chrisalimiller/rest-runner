import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { refreshPlan, RefreshTimer, type RefreshClock } from "../../lib/tools/refresh";
import type { SessionState, ToolSession } from "../../lib/tools/session";
import type { ToolRefresh } from "../../lib/tools/types";

/** The current state of a tool's session; re-renders as answers come in. */
export function useToolSession(session: ToolSession): SessionState {
  return useSyncExternalStore(session.subscribe, session.getState);
}

const windowClock: RefreshClock = { setTimeout: (fn, ms) => window.setTimeout(fn, ms), clearTimeout: (h) => window.clearTimeout(h as number) };

/** Whether the page is visible (not minimised, not in a background tab). */
export function useDocumentVisible(): boolean {
  const [visible, setVisible] = useState(() => document.visibilityState === "visible");
  useEffect(() => {
    const update = () => setVisible(document.visibilityState === "visible");
    document.addEventListener("visibilitychange", update);
    return () => document.removeEventListener("visibilitychange", update);
  }, []);
  return visible;
}

interface AutoRefresh {
  refresh: ToolRefresh | undefined;
  pausedReason: string | null;
  /** When the last run ended (ms), or null. */
  ranAt: number | null;
  inFlight: boolean;
  visible: boolean;
  /** Starts a refresh. Read when the timer fires, so it may change every render. */
  run: () => void;
}

/**
 * Keeps one timer for the open tool's next refresh (see refreshPlan). It is set again whenever something the plan reads
 * changes, so a run that ends, a tool that is shown again or a new setting all move it; it holds nothing between times.
 */
export function useAutoRefresh({ refresh, pausedReason, ranAt, inFlight, visible, run }: AutoRefresh) {
  const runRef = useRef(run);
  runRef.current = run;
  const timer = useMemo(() => new RefreshTimer(windowClock, () => runRef.current()), []);
  const everySeconds = refresh?.everySeconds;
  useEffect(() => {
    timer.follow(refreshPlan({ refresh: everySeconds === undefined ? undefined : { everySeconds }, pausedReason, lastEnd: ranAt, now: Date.now(), inFlight, visible }));
    return () => timer.cancel();
  }, [timer, everySeconds, pausedReason, ranAt, inFlight, visible]);
}
