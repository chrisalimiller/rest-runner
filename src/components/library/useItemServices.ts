import { useEffect, useSyncExternalStore } from "react";
import { setBusy } from "../../lib/busyWork";
import { takeRestoredCases } from "../../lib/testing/suites";
import { getLookup } from "../../lib/tools/lookupStore";
import { buildSessions, RELEASE_HIDDEN_AFTER_MS, toolSessions } from "../../lib/tools/session";
import { dirtyTools, startTools, toolViews } from "../../lib/tools/toolView";
import { useToast } from "../shell/Toast";

function restoredCasesNotice(names: string[]): string {
  if (names.length === 1) return `The test case "${names[0]}" could not be read. It is back as it was before the last update, without later changes. Check it before you run it.`;
  const more = names.length > 3 ? ` and ${names.length - 3} more` : "";
  return `${names.length} test cases could not be read: ${names.slice(0, 3).map((n) => `"${n}"`).join(", ")}${more}. They are back as they were before the last update, without later changes. Check them before you run them.`;
}

/** What suites and tools need for as long as the app is open, whatever is on screen. */
export function useItemServices(): void {
  const toast = useToast();
  useEffect(() => startTools(toast.show), []);
  useEffect(() => {
    const names = takeRestoredCases();
    if (names.length > 0) toast.show({ message: restoredCasesNotice(names), ms: 30_000 });
  }, []);
  useEffect(() => {
    const id = window.setInterval(() => void toolSessions.releaseHidden(getLookup), RELEASE_HIDDEN_AFTER_MS);
    return () => window.clearInterval(id);
  }, []);
  const sampleRunning = useSyncExternalStore(buildSessions.subscribe, () => buildSessions.runningIds().length > 0);
  useEffect(() => setBusy("tools-sample", sampleRunning), [sampleRunning]);
  // Closing the window with unsaved edits of a tool asks first. The edits of a request are kept in its tab.
  const dirty = useSyncExternalStore(toolViews.subscribe, () => dirtyTools().length > 0);
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
}
