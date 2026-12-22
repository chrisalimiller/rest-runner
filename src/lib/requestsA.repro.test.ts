import { describe, expect, it } from "vitest";
import { newRequest } from "./defaults";
import {
  closeKept,
  closeOthersKeepingUnsaved,
  closeTab,
  initialTabs,
  isTabDirty,
  loadTabs,
  newTab,
  openInTab,
  planSnapshotOpen,
  restoreTabs,
  serializeTabs,
  updateActiveDef,
} from "./requestTabs";

describe("Package A interrogate repros", () => {
  it("Finding 1: undoing a bulk close of 10 unsaved tabs wipes previously closed unsaved drafts", () => {
    const isDirty = (t: Parameters<typeof isTabDirty>[0]) => isTabDirty(t, []);

    // Create an anchor tab plus 3 unsaved drafts that the user closes individually.
    let s = initialTabs({ ...newRequest(), id: "anchor", name: "Anchor", url: "https://api.example.com/anchor" });
    for (let i = 1; i <= 3; i++) {
      s = newTab(s);
      s = updateActiveDef(s, { id: `prior-${i}`, name: `Prior Draft ${i}`, url: `https://api.example.com/prior/${i}` });
      s = closeTab(s, s.activeId, undefined, isDirty);
    }
    expect(s.closed.map((t) => t.def.id)).toEqual(["prior-3", "prior-2", "prior-1"]);

    // Open 10 unsaved tabs beside the anchor.
    for (let i = 1; i <= 10; i++) {
      s = newTab(s);
      s = updateActiveDef(s, { id: `open-${i}`, name: `Open Draft ${i}`, url: `https://api.example.com/open/${i}` });
    }
    const anchorTabId = s.tabs.find((t) => t.def.id === "anchor")!.id;

    // Close others -> keeps the 10 unsaved tabs -> Close anyway -> immediately Undo.
    const { state: afterStep1, kept } = closeOthersKeepingUnsaved(s, anchorTabId, isDirty);
    const beforeCloseAnyway = afterStep1;
    const afterCloseAnyway = closeKept(afterStep1, kept, isDirty);
    const gone = beforeCloseAnyway.tabs.filter((t) => !afterCloseAnyway.tabs.some((x) => x.id === t.id)).map((t) => t.id);
    const afterUndo = restoreTabs(afterCloseAnyway, beforeCloseAnyway, gone);

    // Restart round-trip.
    const afterRestart = loadTabs(JSON.stringify(serializeTabs(afterUndo)), null);

    // Intent: every bulk close can be undone in full, and the last 10 closed unsaved drafts survive a restart.
    expect(afterUndo.tabs.length).toBe(11);
    expect(afterUndo.closed.map((t) => t.def.id)).toEqual(["prior-3", "prior-2", "prior-1"]);
    expect(afterRestart.closed.map((t) => t.def.id)).toEqual(["prior-3", "prior-2", "prior-1"]);
  });

  it("Finding 2: opening an earlier send for R2 overwrites an unsaved preview tab R1", () => {
    const r1 = { ...newRequest(), id: "req-1", name: "Unsaved Preview", url: "https://api.example.com/r1" };
    const r2 = { ...newRequest(), id: "req-2", name: "History Entry", url: "https://api.example.com/r2" };

    // Open R1 as a preview tab, then delete R1 from collections (App.tsx deleteNow leaves it open as unsaved).
    const anchor = { ...newRequest(), id: "anchor", name: "Anchor", url: "https://api.example.com/anchor" };
    let s = initialTabs(anchor);
    s = openInTab(s, r1, { preview: true });
    const collectionsAfterDelete: [] = [];
    const r1Tab = s.tabs.find((t) => t.def.id === "req-1")!;
    expect(r1Tab.preview).toBe(true);
    expect(isTabDirty(r1Tab, collectionsAfterDelete)).toBe(true);

    // Single-click a history entry for R2 (openHistory(h2, false)).
    const isDirty = (t: Parameters<typeof isTabDirty>[0]) => isTabDirty(t, collectionsAfterDelete);
    const isBusy = () => false;
    const mode = planSnapshotOpen(s, { kind: "history", id: "hist-2" }, r2, isDirty, isBusy);
    expect(mode).toBe("load");
    const next = openInTab(s, r2, { preview: true, load: true });

    // Intent: opening an earlier send never overwrites a tab with unsaved edits.
    expect(next.tabs.some((t) => t.def.id === "req-1")).toBe(true);
  });
});
