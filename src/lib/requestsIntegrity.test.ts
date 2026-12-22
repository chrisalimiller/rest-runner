import { describe, expect, it } from "vitest";
import { newRequest } from "./defaults";
import * as T from "./requestTabs";
import * as saves from "./saveStatus";
import type { RequestDef } from "./types";
import { collectionWith } from "./reviewProof.helper";

const def = (id: string, url: string): RequestDef => ({ ...newRequest(), id, name: id, url });
const tab = (id: string, d: RequestDef, over = {}) => ({ id, def: d, pinned: false, preview: false, ...over });
const state = (tabs: T.RequestTab[], activeId = tabs[0].id): T.TabsState => ({ tabs, activeId, closed: [] });

describe("undo of a bulk close after the closed tab was reopened, edited and closed again", () => {
  it("keeps the newer draft somewhere", () => {
    const saved = [def("a", "/a"), def("b", "/b")];
    const cols = collectionWith(saved);
    const dirty = (t: T.RequestTab) => T.isTabDirty(t, cols);
    const before = state([tab("ta", saved[0]), tab("tb", saved[1])]);
    let s = T.closeOthersKeepingUnsaved(before, "ta", dirty).state;
    s = T.reopenClosed(s); // Mod+Shift+T
    s = T.updateTabDef(s, "tb", { body: "new work" });
    s = T.closeTab(s, "tb", undefined, dirty); // Mod+W
    expect(s.closed.map((t) => [t.def.body, t.unsaved])).toEqual([["new work", true]]);
    s = T.restoreTabs(s, before, ["tb"]); // Undo on the first toast
    const everywhere = [...s.tabs, ...s.closed].map((t) => t.def.body);
    expect(everywhere).toContain("new work");
  });
});

describe("a pinned snapshot", () => {
  it("survives a restart", () => {
    const o = def("a", "/a");
    const opened = T.openSnapshot(state([tab("ta", { ...o, url: "/draft" })]), { kind: "history", id: "h" }, o, { preview: false, isDirty: () => true, isBusy: () => false });
    const s = T.pin(opened.state, opened.tabId);
    const back = T.loadTabs(JSON.stringify(T.serializeTabs(s)), null);
    expect(back.tabs.some((t) => t.pinned)).toBe(true);
  });
});

describe("browsing earlier sends of a clean saved request", () => {
  it("loads the second one in place as well", () => {
    const saved = def("a", "/v3");
    const cols = collectionWith([saved]);
    const dirty = (t: T.RequestTab) => T.isTabDirty(t, cols);
    let s = state([tab("ta", saved)]);
    expect(T.planSnapshotOpen(s, { kind: "history", id: "h1" }, def("a", "/v1"), dirty, () => false)).toBe("load");
    s = T.openInTab(s, def("a", "/v1"), { preview: true, load: true });
    expect(T.planSnapshotOpen(s, { kind: "history", id: "h2" }, def("a", "/v2"), dirty, () => false)).toBe("load");
  });
});

describe("compatibility", () => {
  it("round-trips drafts and drops only broken ones", () => {
    const s: T.TabsState = { ...state([tab("ta", def("a", "/a"))]), closed: [{ ...tab("tb", def("b", "/b")), unsaved: true }, { ...tab("tc", def("c", "/c")), unsaved: false }] };
    const stored = JSON.parse(JSON.stringify(T.serializeTabs(s)));
    stored.closed.push({ id: "bad" }, null, { ...stored.tabs[0] });
    const back = T.loadTabs(JSON.stringify(stored), null);
    expect(back.closed.map((t) => t.id)).toEqual(["tb"]);
  });
});


it("prioritizes open tabs and the newest closed drafts under quota", () => {
  const open = tab("open", def("a", "/edited"));
  const closed = ["recent", "older", "oldest"].map((id) => ({ ...tab(id, def(id, "/" + id)), unsaved: true }));
  const stored: T.StoredTabs[] = [];
  expect(T.fitTabs({ ...state([open]), closed }, (value) => {
    stored.push(value);
    return (value.closed?.length ?? 0) <= 1;
  })).toBe(true);
  expect(stored.at(-1)).toMatchObject({ tabs: [open], closed: [closed[0]] });
});

it("retries each refused save until it succeeds or is cancelled", () => {
  const pending = new saves.PendingSaves();
  let writable = false;
  const applied: string[] = [];
  const write = (name: string) => () => {
    if (!writable) return false;
    applied.push(name);
    return true;
  };
  pending.attempt("tab:1", write("original"));
  pending.attempt("tab:2", write("second"));
  pending.attempt("tab:1", write("replacement"));
  pending.attempt("dialog:save", write("cancelled"));
  pending.cancel("dialog:save");
  pending.retry();
  expect(pending.hasPending).toBe(true);
  writable = true;
  pending.retry();
  expect(applied).toEqual(["replacement", "second"]);
  expect(pending.hasPending).toBe(false);
});

it("retries an environment write before reloading and keeps the edit even if refused again", () => {
  const calls: string[] = [];
  saves.reloadAfterSaveFailure(true, () => { calls.push("retry"); return false; }, () => calls.push("reload"));
  expect(calls).toEqual(["retry"]);
});

it("Close saved also leaves a sending tab open", () => {
  const before = state([tab("sending", def("a", "/a")), tab("idle", def("b", "/b"))]);
  const after = T.closeSaved(before, () => false, undefined, (t) => t.id === "sending");
  expect(after.tabs.map((t) => t.id)).toEqual(["sending"]);
});

