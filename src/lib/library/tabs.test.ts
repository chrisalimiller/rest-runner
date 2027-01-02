import { describe, expect, it } from "vitest";
import { insertAt, newCollection, newFolder, requestNode, addExample, type Collection } from "../collections";
import { newRequest } from "../defaults";
import {
  activate,
  applyCurl,
  closeKept,
  closeOthers,
  closeOthersKeepingUnsaved,
  closeSaved,
  closeTab,
  curlPlan,
  discardTab,
  displayOrder,
  duplicateTab,
  goToTab,
  groupTabs,
  initialTabs,
  isTabDirty,
  loadTabs,
  mergeCurl,
  newTab,
  openInTab,
  openSnapshot,
  planSnapshotOpen,
  pin,
  pinMonograms,
  promote,
  releaseSavedSnapshots,
  reopenClosed,
  restoreTabs,
  serializeTabs,
  TABS_VERSION,
  stepTab,
  tabMonogram,
  tabShortcut,
  unpin,
  updateActiveDef,
  type TabsState,
} from "./tabs";
import type { RequestDef } from "../types";

const req = (name: string, over: Partial<RequestDef> = {}): RequestDef => ({ ...newRequest(), name, ...over });
const names = (s: TabsState) => s.tabs.map((t) => t.def!.name);
const active = (s: TabsState) => s.tabs.find((t) => t.id === s.activeId)!;

/** Starts with one tab "A" and opens B, C, D permanently after it. */
function withTabs(...defs: RequestDef[]): TabsState {
  let s = initialTabs(defs[0]);
  for (const d of defs.slice(1)) s = openInTab(s, d, { preview: false });
  return s;
}

describe("openInTab", () => {
  it("activates a tab that already holds the request and keeps its edits", () => {
    const a = req("A");
    let s = withTabs(a, req("B"));
    s = updateActiveDef(s, { name: "B edited" });
    s = openInTab(s, a, { preview: false });
    expect(active(s).def!.name).toBe("A");
    expect(s.tabs).toHaveLength(2);
    const b = s.tabs[1].def!;
    s = openInTab(s, b, { preview: true });
    expect(active(s).def!.name).toBe("B edited");
  });

  it("promotes a preview tab when opened permanently, keeps it when opened as preview", () => {
    let s = openInTab(initialTabs(req("A")), req("B"), { preview: true });
    const b = active(s).def!;
    expect(active(s).preview).toBe(true);
    s = openInTab(s, b, { preview: true });
    expect(active(s).preview).toBe(true);
    s = openInTab(s, b, { preview: false });
    expect(active(s).preview).toBe(false);
  });

  it("replaces the preview tab in place with a fresh tab id", () => {
    let s = withTabs(req("A"));
    s = openInTab(s, req("B"), { preview: true });
    s = openInTab(s, req("C"), { preview: false });
    const before = s.tabs.find((t) => t.preview)!;
    s = openInTab(s, req("D"), { preview: true });
    expect(names(s)).toEqual(["A", "D", "C"]);
    expect(s.tabs.filter((t) => t.preview)).toHaveLength(1);
    expect(s.tabs.some((t) => t.id === before.id)).toBe(false);
    expect(active(s).def!.name).toBe("D");
  });

  it("inserts after the active tab", () => {
    let s = withTabs(req("A"), req("B"), req("C"));
    s = activate(s, s.tabs[0].id);
    s = openInTab(s, req("X"), { preview: false });
    expect(names(s)).toEqual(["A", "X", "B", "C"]);
  });

  it("appends when the active tab is pinned", () => {
    let s = withTabs(req("A"), req("B"));
    s = pin(s, s.tabs[0].id);
    s = activate(s, s.tabs[0].id);
    s = openInTab(s, req("X"), { preview: false });
    expect(names(s)).toEqual(["A", "B", "X"]);
  });

  it("load replaces the working copy of an open tab", () => {
    const a = req("A");
    let s = updateActiveDef(initialTabs(a), { url: "edited" });
    s = openInTab(s, { ...a, url: "from history" }, { preview: false, load: true });
    expect(active(s).def!.url).toBe("from history");
    expect(s.tabs).toHaveLength(1);
  });
});

describe("editing", () => {
  it("promotes a preview tab", () => {
    let s = openInTab(initialTabs(req("A")), req("B"), { preview: true });
    expect(active(s).preview).toBe(true);
    s = updateActiveDef(s, { url: "x" });
    expect(active(s).preview).toBe(false);
    expect(active(s).def!.url).toBe("x");
  });
  it("promote leaves permanent tabs alone", () => {
    const s = initialTabs(req("A"));
    expect(promote(s, s.activeId)).toEqual(s);
  });
});

describe("newTab", () => {
  it("adds a permanent Untitled request and activates it", () => {
    const s = newTab(initialTabs(req("A")));
    expect(names(s)).toEqual(["A", "Untitled request"]);
    expect(active(s).preview).toBe(false);
  });
});

describe("closeTab", () => {
  it("moves to the tab on the right, else the left", () => {
    let s = withTabs(req("A"), req("B"), req("C"));
    s = activate(s, s.tabs[1].id);
    s = closeTab(s, s.activeId);
    expect(active(s).def!.name).toBe("C");
    s = closeTab(s, s.activeId);
    expect(active(s).def!.name).toBe("A");
  });
  it("uses the display order when given", () => {
    let s = withTabs(req("A"), req("B"), req("C"));
    const [a, b, c] = s.tabs.map((t) => t.id);
    s = activate(s, b);
    s = closeTab(s, b, [c, b, a]);
    expect(s.activeId).toBe(a);
  });
  it("keeps the active tab when closing another", () => {
    let s = withTabs(req("A"), req("B"));
    const a = s.tabs[0].id;
    s = closeTab(s, a);
    expect(active(s).def!.name).toBe("B");
  });
  it("pushes onto closed, most recent first, at most 10", () => {
    let s = withTabs(...Array.from({ length: 14 }, (_, i) => req(`T${i}`)));
    for (let i = 0; i < 12; i++) s = closeTab(s, s.tabs[0].id);
    expect(s.closed).toHaveLength(10);
    expect(s.closed[0].def!.name).toBe("T11");
  });
  it("closing the last tab leaves one new Untitled tab", () => {
    let s = initialTabs(req("A"));
    s = closeTab(s, s.activeId);
    expect(s.tabs).toHaveLength(1);
    expect(active(s).def!.name).toBe("Untitled request");
    expect(s.closed[0].def!.name).toBe("A");
  });
});

describe("reopenClosed", () => {
  it("reopens the last closed tab at the end", () => {
    let s = withTabs(req("A"), req("B"), req("C"));
    s = closeTab(s, s.tabs[0].id);
    s = reopenClosed(s);
    expect(names(s)).toEqual(["B", "C", "A"]);
    expect(active(s).def!.name).toBe("A");
    expect(s.closed).toHaveLength(0);
  });
  it("does nothing with nothing closed", () => {
    const s = initialTabs();
    expect(reopenClosed(s)).toBe(s);
  });
  it("keeps edits made before closing", () => {
    let s = withTabs(req("A"), req("B"));
    s = updateActiveDef(s, { url: "https://x" });
    s = closeTab(s, s.activeId);
    s = reopenClosed(s);
    expect(active(s).def!.url).toBe("https://x");
  });
});

describe("pin and unpin", () => {
  it("pinned tabs keep their relative order at the front", () => {
    let s = withTabs(req("A"), req("B"), req("C"), req("D"));
    s = pin(s, s.tabs[2].id);
    s = pin(s, s.tabs[3].id);
    expect(names(s)).toEqual(["C", "D", "A", "B"]);
    expect(s.tabs.map((t) => t.pinned)).toEqual([true, true, false, false]);
  });
  it("unpin moves the tab to the front of the unpinned ones", () => {
    let s = withTabs(req("A"), req("B"), req("C"));
    s = pin(s, s.tabs[0].id);
    s = pin(s, s.tabs[2].id);
    s = unpin(s, s.tabs[0].id);
    expect(names(s)).toEqual(["C", "A", "B"]);
    expect(s.tabs.map((t) => t.pinned)).toEqual([true, false, false]);
  });
  it("pinning makes a preview permanent", () => {
    let s = openInTab(initialTabs(req("A")), req("B"), { preview: true });
    s = pin(s, s.activeId);
    expect(active(s).preview).toBe(false);
  });
});

describe("duplicateTab", () => {
  it("copies with a new id and name, after the original", () => {
    let s = withTabs(req("A"), req("B"));
    const orig = s.tabs[0];
    s = duplicateTab(s, orig.id);
    expect(names(s)).toEqual(["A", "A copy", "B"]);
    expect(s.tabs[1].def!.id).not.toBe(orig.def!.id);
    expect(active(s).def!.name).toBe("A copy");
    expect(s.tabs[1].pinned).toBe(false);
  });
});

describe("closeOthers and closeSaved", () => {
  it("closeOthers keeps pinned tabs and the chosen tab", () => {
    let s = withTabs(req("A"), req("B"), req("C"), req("D"));
    s = pin(s, s.tabs[0].id);
    const keep = s.tabs[2].id;
    s = closeOthers(s, keep);
    expect(names(s)).toEqual(["A", "C"]);
    expect(s.activeId).toBe(keep);
    expect(s.closed).toHaveLength(2);
  });
  it("closeOthers can protect tabs", () => {
    const s = withTabs(req("A"), req("B"), req("C"));
    const next = closeOthers(s, s.tabs[0].id, (t) => t.def!.name === "B");
    expect(names(next)).toEqual(["A", "B"]);
  });
  it("closeSaved never closes pinned or dirty tabs", () => {
    let s = withTabs(req("A"), req("B"), req("C"), req("D"));
    s = pin(s, s.tabs[0].id);
    const dirtyId = s.tabs[2].id;
    s = closeSaved(s, (t) => t.id === dirtyId);
    expect(names(s)).toEqual(["A", "C"]);
  });
  it("closeSaved with everything closable leaves a new tab", () => {
    const s = closeSaved(withTabs(req("A"), req("B")), () => false);
    expect(names(s)).toEqual(["Untitled request"]);
  });
});

describe("stepTab and goToTab", () => {
  it("steps with wrap-around and jumps by number", () => {
    const s = withTabs(req("A"), req("B"), req("C"));
    const order = s.tabs.map((t) => t.id);
    expect(stepTab(s, order, 1).activeId).toBe(order[0]);
    expect(stepTab(activate(s, order[0]), order, -1).activeId).toBe(order[2]);
    expect(goToTab(s, order, 2).activeId).toBe(order[1]);
    expect(goToTab(s, order, 9).activeId).toBe(order[2]);
    expect(goToTab(s, order, 5)).toBe(s);
  });
});

function sample(): { cols: Collection[]; ids: Record<string, string> } {
  const tt = newCollection("Trouble Ticket");
  const naap = newCollection("NaaP E-Bonding");
  const f1 = newFolder("Trouble Ticket");
  const f2 = newFolder("Health");
  const create = req("Create ticket");
  const get = req("Get ticket");
  const health = req("Health");
  const other = req("Other health");
  const root = req("At root");
  let cols = [tt, naap];
  cols = insertAt(cols, { collectionId: naap.id, folderId: null }, [f1]);
  cols = insertAt(cols, { collectionId: tt.id, folderId: null }, [f2, requestNode(root)]);
  cols = insertAt(cols, { collectionId: naap.id, folderId: f1.id }, [requestNode(create), requestNode(get)]);
  cols = insertAt(cols, { collectionId: tt.id, folderId: f2.id }, [requestNode(health)]);
  const f3 = newFolder("Trouble Ticket");
  cols = insertAt(cols, { collectionId: tt.id, folderId: null }, [f3]);
  cols = insertAt(cols, { collectionId: tt.id, folderId: f3.id }, [requestNode(other)]);
  return { cols, ids: { create: create.id, get: get.id, health: health.id, other: other.id, root: root.id, tt: tt.id, f1: f1.id, f2: f2.id, f3: f3.id } };
}

describe("groupTabs", () => {
  it("groups by direct folder, in first-appearance order, with Unsaved last", () => {
    const { cols } = sample();
    const find = (name: string): RequestDef => {
      const all: RequestDef[] = [];
      const walk = (items: any[]) => items.forEach((i) => (i.kind === "folder" ? walk(i.items) : all.push(i.request)));
      cols.forEach((c) => walk(c.items));
      return all.find((r) => r.name === name)!;
    };
    let s = initialTabs(req("Scratch"));
    s = openInTab(s, find("Health"), { preview: false });
    s = openInTab(s, find("Create ticket"), { preview: false });
    s = openInTab(s, req("Other scratch"), { preview: false });
    s = openInTab(s, find("Get ticket"), { preview: false });
    s = openInTab(s, find("At root"), { preview: false });
    const { pinned, groups } = groupTabs(s.tabs, cols);
    expect(pinned).toHaveLength(0);
    // The NaaP folder shares its name with the Trouble Ticket collection, so it gets the collection added.
    expect(groups.map((g) => g.label)).toEqual(["Health", "Trouble Ticket · NaaP E-Bonding", "Trouble Ticket", "Unsaved"]);
    expect(groups[1].tabs.map((t) => t.def!.name)).toEqual(["Create ticket", "Get ticket"]);
    expect(groups[3].tabs.map((t) => t.def!.name)).toEqual(["Scratch", "Other scratch"]);
  });

  it("adds the collection to groups that share a folder name", () => {
    const { cols, ids } = sample();
    const pick = (id: string) => {
      const out: RequestDef[] = [];
      const walk = (items: any[]) => items.forEach((i) => (i.kind === "folder" ? walk(i.items) : out.push(i.request)));
      cols.forEach((c) => walk(c.items));
      return out.find((r) => r.id === id)!;
    };
    let s = initialTabs(pick(ids.create));
    s = openInTab(s, pick(ids.other), { preview: false });
    const labels = groupTabs(s.tabs, cols).groups.map((g) => g.label);
    expect(labels).toEqual(["Trouble Ticket · NaaP E-Bonding", "Trouble Ticket · Trouble Ticket"]);
    const parts = groupTabs(s.tabs, cols).groups.map((g) => [g.name, g.suffix]);
    expect(parts).toEqual([["Trouble Ticket", "NaaP E-Bonding"], ["Trouble Ticket", "Trouble Ticket"]]);
  });

  it("uses the collection for a request at its root", () => {
    const { cols, ids } = sample();
    const root = (cols[0].items.find((i) => i.kind === "request") as any).request as RequestDef;
    const g = groupTabs(initialTabs(root).tabs, cols).groups[0];
    expect(g.key).toBe(ids.tt);
    expect(g.label).toBe("Trouble Ticket");
  });

  it("puts an example in its request's group", () => {
    const { cols, ids } = sample();
    const r = addExample(cols, ids.root, "Ex", req("Ex"));
    const g = groupTabs(initialTabs(r.example.request).tabs, r.collections).groups[0];
    expect(g.key).toBe(ids.tt);
  });

  it("splits pinned tabs out and keeps open order inside a group", () => {
    const { cols } = sample();
    const all: RequestDef[] = [];
    const walk = (items: any[]) => items.forEach((i) => (i.kind === "folder" ? walk(i.items) : all.push(i.request)));
    cols.forEach((c) => walk(c.items));
    const g = (n: string) => all.find((r) => r.name === n)!;
    let s = withTabs(g("Get ticket"), g("Create ticket"));
    s = pin(s, s.tabs[0].id);
    const { pinned, groups } = groupTabs(s.tabs, cols);
    expect(pinned.map((t) => t.def!.name)).toEqual(["Get ticket"]);
    expect(groups[0].tabs.map((t) => t.def!.name)).toEqual(["Create ticket"]);
    expect(displayOrder(s.tabs, cols)).toHaveLength(2);
  });

  it("gives stable tones: neutral for Unsaved, never red", () => {
    const { cols, ids } = sample();
    const root = (cols[0].items.find((i) => i.kind === "request") as any).request as RequestDef;
    const a = groupTabs(initialTabs(root).tabs, cols).groups[0].tone;
    const b = groupTabs(initialTabs(root).tabs, cols).groups[0].tone;
    expect(a).toBe(b);
    expect(["purple", "blue", "green", "amber", "pink"]).toContain(a);
    expect(groupTabs(initialTabs(req("x")).tabs, cols).groups[0].tone).toBe("neutral");
    void ids;
  });

  it("recomputes after saving an unsaved tab into a collection", () => {
    const { cols, ids } = sample();
    const draft = req("Draft");
    const s = initialTabs(draft);
    expect(groupTabs(s.tabs, cols).groups[0].key).toBe("unsaved");
    const saved = insertAt(cols, { collectionId: ids.tt, folderId: null }, [requestNode(draft)]);
    expect(groupTabs(s.tabs, saved).groups[0].key).toBe(ids.tt);
  });
});

describe("tabMonogram", () => {
  it("takes initials of up to three words", () => {
    expect(tabMonogram("Get token", "GET")).toBe("GT");
    expect(tabMonogram("Get  token", "GET")).toBe("GT");
    expect(tabMonogram("a b c d", "GET")).toBe("ABC");
  });
  it("takes three letters of a single word", () => {
    expect(tabMonogram("Health", "GET")).toBe("HEA");
    expect(tabMonogram("Go", "GET")).toBe("GO");
  });
  it("falls back to the method without letters", () => {
    expect(tabMonogram("", "POST")).toBe("POST");
    expect(tabMonogram("123", "GET")).toBe("GET");
    expect(tabMonogram("  - ", "put")).toBe("PUT");
  });
  it("handles accented letters and ignores digits", () => {
    expect(tabMonogram("éclair", "GET")).toBe("ÉCL");
    expect(tabMonogram("Über Ärger", "GET")).toBe("ÜÄ");
    expect(tabMonogram("v2 users", "GET")).toBe("VU");
  });
});

describe("isTabDirty", () => {
  it("compares with the saved version; blank unsaved tabs are clean", () => {
    const { cols } = sample();
    const saved = (cols[0].items.find((i) => i.kind === "request") as any).request as RequestDef;
    expect(isTabDirty(initialTabs(saved).tabs[0], cols)).toBe(false);
    expect(isTabDirty(initialTabs({ ...saved, url: "x" }).tabs[0], cols)).toBe(true);
    expect(isTabDirty(initialTabs(newRequest()).tabs[0], cols)).toBe(false);
    expect(isTabDirty(initialTabs({ ...newRequest(), url: "x" }).tabs[0], cols)).toBe(true);
  });
});

describe("storage", () => {
  it("round-trips tabs, active, pinned and preview, but not closed", () => {
    let s = withTabs(req("A"), req("B"));
    s = openInTab(s, req("C"), { preview: true });
    s = pin(s, s.tabs[0].id);
    s = closeTab(s, s.tabs[1].id);
    const back = loadTabs(JSON.stringify(serializeTabs(s)), null);
    expect(back.tabs).toEqual(s.tabs);
    expect(back.activeId).toBe(s.activeId);
    expect(back.closed).toEqual([]);
    expect(serializeTabs(s).v).toBe(TABS_VERSION);
  });

  it("migrates the old draft once when there are no tabs", () => {
    const draft = req("Old draft", { url: "https://old" });
    const s = loadTabs(null, draft);
    expect(s.tabs).toHaveLength(1);
    expect(s.tabs[0].def).toEqual(draft);
    expect(s.tabs[0].pinned).toBe(false);
  });

  it("prefers the tabs key over the draft", () => {
    const s = initialTabs(req("Mine"));
    expect(loadTabs(JSON.stringify(serializeTabs(s)), req("Old")).tabs[0].def!.name).toBe("Mine");
  });

  it("falls back to a single new tab on invalid data, without throwing", () => {
    const bad = [
      "not json",
      "null",
      "{}",
      JSON.stringify({ v: 2, activeId: "x", tabs: [] }),
      JSON.stringify({ v: 1, activeId: "x", tabs: [] }),
      JSON.stringify({ v: 1, activeId: "x", tabs: [{ id: "x" }] }),
      JSON.stringify({ v: 1, activeId: "x", tabs: [{ id: "x", def: { id: 1 } }] }),
    ];
    for (const raw of bad) {
      const s = loadTabs(raw, req("ignored draft"));
      expect(s.tabs).toHaveLength(1);
      expect(s.tabs[0].def!.name).toBe("Untitled request");
    }
    expect(loadTabs(null, "garbage").tabs[0].def!.name).toBe("Untitled request");
  });

  it("repairs an unknown active id and misplaced pins", () => {
    const a = req("A");
    const b = req("B");
    const raw = JSON.stringify({
      v: 1,
      activeId: "gone",
      tabs: [
        { id: "1", def: a, pinned: false, preview: false },
        { id: "2", def: b, pinned: true, preview: false },
      ],
    });
    const s = loadTabs(raw, null);
    expect(s.tabs.map((t) => t.id)).toEqual(["2", "1"]);
    expect(s.activeId).toBe("2");
  });
});

describe("tabShortcut", () => {
  const key = (code: string, o: Partial<{ ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; altKey: boolean }> = {}) => ({
    code,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    altKey: false,
    ...o,
  });
  it("matches new, close and reopen with Ctrl or Cmd", () => {
    expect(tabShortcut(key("KeyT", { ctrlKey: true }))).toEqual({ type: "new" });
    expect(tabShortcut(key("KeyT", { metaKey: true }))).toEqual({ type: "new" });
    expect(tabShortcut(key("KeyT", { metaKey: true, shiftKey: true }))).toEqual({ type: "reopen" });
    expect(tabShortcut(key("KeyW", { ctrlKey: true }))).toEqual({ type: "close" });
    expect(tabShortcut(key("KeyW", { ctrlKey: true, shiftKey: true }))).toBeNull();
    expect(tabShortcut(key("KeyT"))).toBeNull();
  });
  it("matches Ctrl+Tab and Ctrl+Shift+Tab only with Ctrl", () => {
    expect(tabShortcut(key("Tab", { ctrlKey: true }))).toEqual({ type: "next" });
    expect(tabShortcut(key("Tab", { ctrlKey: true, shiftKey: true }))).toEqual({ type: "prev" });
    expect(tabShortcut(key("Tab"))).toBeNull();
    expect(tabShortcut(key("Tab", { metaKey: true }))).toBeNull();
  });
  it("matches Mod+Alt+digit, and leaves Mod+digit to sections", () => {
    expect(tabShortcut(key("Digit2", { ctrlKey: true, altKey: true }))).toEqual({ type: "goto", n: 2 });
    expect(tabShortcut(key("Digit9", { metaKey: true, altKey: true }))).toEqual({ type: "goto", n: 9 });
    expect(tabShortcut(key("Digit0", { metaKey: true, altKey: true }))).toBeNull();
    expect(tabShortcut(key("Digit2", { ctrlKey: true }))).toBeNull();
  });
  it("uses the physical key, not the character", () => {
    expect(tabShortcut({ ...key("KeyT", { ctrlKey: true }), key: "é" } as never)).toEqual({ type: "new" });
  });
});

describe("loadTabs with partly broken requests", () => {
  it("fills in missing parts of a stored request instead of crashing later", () => {
    const def = { id: "r", name: "Old", method: "GET", url: "u", params: [], headers: [] };
    const raw = JSON.stringify({ v: 1, activeId: "t", tabs: [{ id: "t", def }] });
    const s = loadTabs(raw, null);
    expect(s.tabs[0].def!.auth).toEqual({ type: "none" });
    expect(s.tabs[0].def!.formBody).toHaveLength(1);
    expect(s.tabs[0].def!.bodyMode).toBe("none");
  });
});

describe("pasted cURL", () => {
  const parsed = req("POST orders", { method: "POST", url: "https://a.test/orders", bodyMode: "json", body: "{}" });
  const never = () => false;

  it("fills a blank, unsaved active tab in place", () => {
    const s = initialTabs();
    const blankId = active(s).def!.id;
    const plan = curlPlan(s, "auto", never);
    expect(plan.mode).toBe("fill");
    const r = applyCurl(s, plan, mergeCurl(plan, active(s).def, parsed));
    expect(r.state.tabs).toHaveLength(1);
    expect(active(r.state).def).toMatchObject({ id: blankId, name: "POST orders", url: "https://a.test/orders" });
    expect(r.before).toBe(s.tabs[0].def);
  });

  it("opens a new tab after the active one when the active tab has work in it", () => {
    const s = withTabs(req("A", { url: "https://x.test" }), req("B"));
    const plan = curlPlan(s, "auto", never);
    expect(plan.mode).toBe("new");
    const r = applyCurl(s, plan, mergeCurl(plan, undefined, parsed));
    expect(names(r.state)).toEqual(["A", "B", "POST orders"]);
    expect(r.state.activeId).toBe(r.tabId);
    expect(r.before).toBeNull();
    expect(active(r.state).preview).toBe(false);
    // The old tabs are untouched.
    expect(r.state.tabs[0]).toBe(s.tabs[0]);
  });

  it("does not fill a blank tab that is saved", () => {
    const s = initialTabs();
    expect(curlPlan(s, "auto", () => true).mode).toBe("new");
  });

  it("'new' always opens a tab, 'active' always replaces", () => {
    const s = initialTabs();
    expect(curlPlan(s, "new", never).mode).toBe("new");
    const used = withTabs(req("A", { name: "Keep me", url: "https://x.test", preScript: "rr.log(1)", noCertificate: true }));
    const plan = curlPlan(used, "active", never);
    expect(plan.mode).toBe("replace");
    const merged = mergeCurl(plan, active(used).def, parsed);
    expect(merged).toMatchObject({ id: active(used).def!.id, name: "Keep me", preScript: "rr.log(1)", noCertificate: true, method: "POST", url: "https://a.test/orders", body: "{}" });
    const r = applyCurl(used, plan, merged);
    expect(r.state.tabs).toHaveLength(1);
    expect(r.before).toBe(used.tabs[0].def);
  });

  it("discardTab removes a tab without offering it for reopen", () => {
    const s = withTabs(req("A"), req("B"));
    const r = discardTab(s, active(s).id);
    expect(names(r)).toEqual(["A"]);
    expect(r.closed).toEqual([]);
    const only = initialTabs();
    expect(names(discardTab(only, only.activeId))).toEqual(["Untitled request"]);
  });
});

describe("openInTab replacing a blank tab", () => {
  it("replaces a lone untouched Untitled tab when allowed", () => {
    const s = openInTab(initialTabs(), req("A"), { preview: false, mayReplaceBlank: () => true });
    expect(names(s)).toEqual(["A"]);
    expect(s.activeId).toBe(s.tabs[0].id);
  });

  it("keeps it when it was sent, edited, or is not the only tab", () => {
    expect(names(openInTab(initialTabs(), req("A"), { preview: false, mayReplaceBlank: () => false }))).toEqual(["Untitled request", "A"]);
    expect(names(openInTab(initialTabs(req("Untitled request", { url: "x" })), req("A"), { preview: false, mayReplaceBlank: () => true }))).toHaveLength(2);
    const two = withTabs(req("Untitled request"), req("B"));
    expect(names(openInTab(two, req("C"), { preview: false, mayReplaceBlank: () => true }))).toHaveLength(3);
  });
});

describe("pinMonograms", () => {
  const pins = (...n: string[]) => [...pinMonograms(n.map((name, i) => ({ id: String(i), name, method: "GET" }))).values()];

  it("gives pins with the same initials different letters", () => {
    expect(pins("Status 404", "Status 500")).toEqual(["STA", "S50"]);
    expect(pins("Get ticket", "Get token")).toEqual(["GT", "GET"]);
  });

  it("numbers identical names", () => {
    const m = pins("Same name", "Same name", "Same name");
    expect(new Set(m).size).toBe(3);
  });
});

/** A tab has unsaved edits when its URL was typed into. */
const edited = (t: { def?: RequestDef }) => t.def!.url !== "";

describe("closed records", () => {
  it("say whether the tab was unsaved when it closed", () => {
    let s = withTabs(req("A", { url: "x" }), req("B"), req("C"));
    s = closeTab(s, s.tabs[0].id, undefined, edited);
    s = closeTab(s, s.tabs[0].id, undefined, edited);
    expect(s.closed.map((t) => [t.def!.name, t.unsaved])).toEqual([["B", false], ["A", true]]);
  });

  it("keep the last 10 unsaved and the last 10 clean, so clean closes never evict drafts", () => {
    const drafts = Array.from({ length: 11 }, (_, i) => req(`D${i}`, { url: "x" }));
    const clean = Array.from({ length: 12 }, (_, i) => req(`C${i}`));
    let s = withTabs(...drafts, ...clean, req("Last"));
    for (let i = 0; i < 23; i++) s = closeTab(s, s.tabs[0].id, undefined, edited);
    const kept = (unsaved: boolean) => s.closed.filter((t) => t.unsaved === unsaved).map((t) => t.def!.name);
    expect(kept(true)).toEqual(["D10", "D9", "D8", "D7", "D6", "D5", "D4", "D3", "D2", "D1"]);
    expect(kept(false)).toEqual(["C11", "C10", "C9", "C8", "C7", "C6", "C5", "C4", "C3", "C2"]);
  });
});

describe("close others keeping unsaved tabs", () => {
  const protectedName = (t: { def?: RequestDef }) => t.def!.name === "Running";
  const setup = () => {
    let s = withTabs(req("Pinned"), req("Keep"), req("Draft", { url: "x" }), req("Clean"), req("Running"));
    s = pin(s, s.tabs[0].id);
    return { s, keep: s.tabs[1].id };
  };

  it("keeps unsaved, pinned and protected tabs, and reports the unsaved ones", () => {
    const { s, keep } = setup();
    const r = closeOthersKeepingUnsaved(activate(s, s.tabs[3].id), keep, edited, protectedName);
    expect(names(r.state)).toEqual(["Pinned", "Keep", "Draft", "Running"]);
    expect(r.kept).toEqual({ anchorId: keep, ids: [s.tabs[2].id] });
    expect(r.state.activeId).toBe(keep);
  });

  it("close anyway closes the kept tabs as unsaved drafts", () => {
    const { s, keep } = setup();
    const r = closeOthersKeepingUnsaved(activate(s, s.tabs[2].id), keep, edited, protectedName);
    const next = closeKept(r.state, r.kept, edited, protectedName);
    expect(names(next)).toEqual(["Pinned", "Keep", "Running"]);
    expect(next.activeId).toBe(keep);
    expect(next.closed[0]).toMatchObject({ unsaved: true, def: { name: "Draft" } });
  });

  it("close anyway leaves a tab that was pinned or protected since", () => {
    const { s, keep } = setup();
    const r = closeOthersKeepingUnsaved(s, keep, edited, protectedName);
    expect(names(closeKept(pin(r.state, r.kept.ids[0]), r.kept, edited))).toContain("Draft");
    expect(names(closeKept(r.state, r.kept, edited, () => true))).toContain("Draft");
  });
});

describe("restoreTabs (undo of a bulk close)", () => {
  const shape = (s: TabsState) => s.tabs.map((t) => [t.id, t.pinned, t.def]);
  const gone = (before: TabsState, after: TabsState) => before.tabs.filter((t) => !after.tabs.some((x) => x.id === t.id)).map((t) => t.id);

  it("brings back every removed tab, more than 10, where it was", () => {
    let before = withTabs(...Array.from({ length: 30 }, (_, i) => req(`T${i}`, i % 2 ? { url: "x" } : {})));
    before = pin(before, before.tabs[0].id);
    before = activate(before, before.tabs[7].id);
    const after = closeSaved(before, () => false);
    const undone = restoreTabs(after, before, gone(before, after));
    expect(shape(undone)).toEqual(shape(before));
    expect(undone.activeId).toBe(before.activeId);
    expect(undone.closed).toEqual([]);
  });

  it("restores a Close others followed by Close anyway", () => {
    const before = withTabs(req("A"), req("Draft", { url: "x" }), req("B"), req("Anchor"));
    const r = closeOthersKeepingUnsaved(before, before.tabs[3].id, edited);
    const after = closeKept(r.state, r.kept, edited);
    expect(shape(restoreTabs(after, before, gone(before, after)))).toEqual(shape(before));
  });

  it("keeps tabs opened since, and leaves tabs that were not asked for closed", () => {
    const before = withTabs(req("A"), req("B"), req("C"));
    let after = closeTab(before, before.tabs[0].id);
    after = closeTab(after, before.tabs[1].id);
    after = openInTab(after, req("New"), { preview: false });
    const undone = restoreTabs(after, before, [before.tabs[1].id]);
    expect(names(undone)).toEqual(["B", "C", "New"]);
    expect(undone.closed.map((t) => t.def!.name)).toEqual(["A"]);
  });
});

describe("reopening a draft whose request is already open", () => {
  const saved = req("A", { url: "saved" });
  const closedDraft = () => {
    let s = withTabs(req("Other"), saved);
    s = updateActiveDef(s, { url: "draft" });
    const draftId = s.activeId;
    s = closeTab(s, draftId, undefined, () => true);
    return { s: openInTab(s, saved, { preview: false }), draftId };
  };

  it("opens a different draft as its own tab and keeps both", () => {
    const { s, draftId } = closedDraft();
    const r = reopenClosed(s);
    expect(r.tabs.map((t) => t.def!.url)).toEqual(["", "saved", "draft"]);
    expect(r.activeId).toBe(draftId);
    expect(r.closed).toEqual([]);
  });

  it("gives the draft a request of its own, so the two do not write the same one", () => {
    const { s } = closedDraft();
    const ids = reopenClosed(s).tabs.map((t) => t.def!.id);
    expect(ids[1]).toBe(saved.id);
    expect(new Set(ids).size).toBe(3);
  });

  it("goes to the open tab when the closed one had no edits", () => {
    let s = withTabs(req("Other"), saved);
    s = openInTab(closeTab(s, s.activeId, undefined, () => false), saved, { preview: false });
    s = updateActiveDef(s, { url: "typed" });
    const r = reopenClosed(activate(s, s.tabs[0].id));
    expect(r.tabs.map((t) => t.def!.url)).toEqual(["", "typed"]);
    expect(r.activeId).toBe(s.activeId);
  });

  it("holds for Undo of a bulk close too", () => {
    const before = withTabs(req("Other"), saved, req("Draft", { url: "x" }));
    const closed = closeOthers(before, before.tabs[0].id, undefined, (t) => t.def!.name === "Draft");
    const since = [saved, before.tabs[2].def!].reduce((s, d) => updateActiveDef(openInTab(s, d, { preview: false }), { url: "typed" }), closed);
    const undone = restoreTabs(since, before, [before.tabs[1].id, before.tabs[2].id]);
    expect(undone.tabs.map((t) => t.def!.url).sort()).toEqual(["", "typed", "typed", "x"]);
    expect(new Set(undone.tabs.map((t) => t.def!.id)).size).toBe(4);
  });

  it("only activates the open tab when the copy is identical", () => {
    const { s } = closedDraft();
    const same = updateActiveDef(s, { url: "draft" });
    const r = reopenClosed(activate(same, same.tabs[0].id));
    expect(r.tabs).toHaveLength(2);
    expect(r.activeId).toBe(same.activeId);
    expect(r.closed).toEqual([]);
  });
});

describe("closed drafts across a restart", () => {
  const closedOne = () => {
    let s = withTabs(req("Open"), req("Draft", { url: "x" }), req("Clean"));
    s = closeTab(s, s.tabs[1].id, undefined, edited);
    s = closeTab(s, s.tabs[1].id, undefined, edited);
    return s;
  };
  const reload = (stored: unknown) => loadTabs(JSON.stringify(stored), null);

  it("persists the unsaved closed records, not the clean ones, and can reopen them", () => {
    const s = closedOne();
    const stored = serializeTabs(s);
    expect(stored.v).toBe(TABS_VERSION);
    const back = reload(stored);
    expect(back.closed).toEqual([s.closed.find((t) => t.def!.name === "Draft")]);
    expect(names(reopenClosed(back))).toEqual(["Open", "Draft"]);
  });

  it("writes no closed field when there are no drafts", () => {
    let s = withTabs(req("A"), req("B"));
    s = closeTab(s, s.tabs[0].id);
    expect(serializeTabs(s)).not.toHaveProperty("closed");
  });

  it("drops a bad record alone", () => {
    const stored = serializeTabs(closedOne());
    const good = stored.closed![0];
    const bad = [null, 7, "x", {}, { id: "n" }, { id: "n", def: { id: 1 } }, { id: 5, def: good.def }, good, { ...good, id: stored.tabs[0].id }];
    const back = reload({ ...stored, closed: [...bad.slice(0, 7), ...bad.slice(7)] });
    expect(back.closed.map((t) => t.id)).toEqual([good.id]);
    expect(names(back)).toEqual(["Open"]);
    for (const closed of ["garbage", { a: 1 }, null]) {
      const r = reload({ ...stored, closed });
      expect(r.closed).toEqual([]);
      expect(names(r)).toEqual(["Open"]);
    }
  });

  it("keeps the drafts when the open tabs cannot be read", () => {
    const stored = serializeTabs(closedOne());
    for (const tabs of [[], [{ id: "bad" }]]) {
      const back = reload({ ...stored, tabs });
      expect(names(back)).toEqual(["Untitled request"]);
      expect(back.closed.map((t) => t.def!.name)).toEqual(["Draft"]);
    }
  });
});

describe("snapshot tabs", () => {
  const source = req("A", { url: "current" });
  const sent = { ...source, url: "as sent" };
  const key = { kind: "history", id: "h1" } as const;
  const no = () => false;
  const opts = { preview: false, hasWork: no };
  const saved = () => {
    const c = newCollection("C");
    return insertAt([c], { collectionId: c.id, folderId: null }, [requestNode(source)]);
  };

  it("loads in place only when the matching tab is clean and idle", () => {
    const s = initialTabs(source);
    expect(planSnapshotOpen(s, key, sent, no)).toBe("load");
    expect(planSnapshotOpen(s, key, sent, () => true)).toBe("snapshot");
    expect(planSnapshotOpen(initialTabs(req("B")), key, sent, () => true)).toBe("load");
  });

  it("opens a separate tab with a fresh request id and leaves the original alone", () => {
    const s = initialTabs(source);
    const r = openSnapshot(s, key, sent, opts);
    expect(r.isNew).toBe(true);
    expect(r.state.tabs[0]).toBe(s.tabs[0]);
    expect(r.state.activeId).toBe(r.tabId);
    expect(active(r.state).def!).toEqual({ ...sent, id: active(r.state).def!.id });
    expect(active(r.state).def!.id).not.toBe(source.id);
  });

  it("reuses an untouched snapshot and opens beside an edited one", () => {
    let s = openSnapshot(initialTabs(source), key, sent, opts).state;
    const tabId = s.activeId;
    expect(openSnapshot(s, key, sent, opts)).toMatchObject({ tabId, isNew: false });
    s = activate(updateActiveDef(s, { url: "my edit" }), s.tabs[0].id);
    expect(planSnapshotOpen(s, key, sent, no)).toBe("snapshot");
    const again = openSnapshot(s, key, sent, opts);
    expect(again.isNew).toBe(true);
    expect(again.state.tabs).toHaveLength(3);
    expect(active(again.state).def!.url).toBe("as sent");
    expect(again.state.tabs.find((t) => t.id === tabId)?.def!.url).toBe("my edit");
    const otherKind = openSnapshot(again.state, { kind: "run", id: "h1" }, sent, opts);
    expect(otherKind.isNew).toBe(true);
  });

  it("a single click reuses the preview tab, unless that tab is busy or has edits", () => {
    const first = openSnapshot(initialTabs(source), key, sent, { ...opts, preview: true });
    const next = (over: Partial<typeof opts>) => openSnapshot(first.state, { kind: "history", id: "h2" }, sent, { ...opts, preview: true, ...over }).state;
    expect(next({}).tabs).toHaveLength(2);
    expect(next({ hasWork: () => true }).tabs).toHaveLength(3);
  });

  it("counts as unsaved only after an edit, and against the saved version once saved", () => {
    let s = openSnapshot(initialTabs(source), key, sent, opts).state;
    expect(isTabDirty(active(s), saved())).toBe(false);
    s = updateActiveDef(s, { url: "edit" });
    expect(isTabDirty(active(s), saved())).toBe(true);
    s = updateActiveDef(s, { url: "as sent" });
    expect(isTabDirty(active(s), saved())).toBe(false);
  });

  it("is not persisted while unedited; the source tab is selected on reload", () => {
    const s = openSnapshot(withTabs(req("First"), source), key, sent, opts).state;
    const back = loadTabs(JSON.stringify(serializeTabs(s)), null);
    expect(names(back)).toEqual(["First", "A"]);
    expect(active(back).def!.id).toBe(source.id);
  });

  it("persists as a normal unsaved tab once edited", () => {
    const s = updateActiveDef(openSnapshot(initialTabs(source), key, sent, opts).state, { url: "edit" });
    const back = loadTabs(JSON.stringify(serializeTabs(s)), null);
    expect(back.tabs.map((t) => t.def!.url)).toEqual(["current", "edit"]);
    expect(isTabDirty(back.tabs[1], saved())).toBe(true);
  });

  it("is kept, as an ordinary tab, once saved without an edit", () => {
    const s = openSnapshot(initialTabs(source), key, sent, opts).state;
    const cols = saved();
    const withCopy = [{ ...cols[0], items: [...cols[0].items, requestNode(active(s).def!)] }];
    const released = releaseSavedSnapshots(s, withCopy);
    expect(serializeTabs(released).tabs).toHaveLength(2);
    expect(releaseSavedSnapshots(s, saved())).toBe(s);
  });
});
