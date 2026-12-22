import { describe, expect, it } from "vitest";
import { newCollection, requestNode, addExample } from "./collections";
import { newRequest } from "./defaults";
import { initialTabs, newTab, updateActiveDef } from "./requestTabs";
import { exampleChoice, followSample, restoredSends, runtimesAfterRestore, staleSample, undoLoad } from "./requestWiring";
import type { HistoryEntry, RequestDef, ResponseResult } from "./types";

const def = (over: Partial<RequestDef> = {}): RequestDef => ({ ...newRequest(), id: "r1", url: "http://h/a", ...over });
const response: ResponseResult = { status: 200, statusText: "OK", headers: [], body: "A", sizeBytes: 1, durationMs: 1 };
const entry = (id: string, d: RequestDef): HistoryEntry => ({ id, method: d.method, url: d.url, status: 200, sentAt: id, def: d });

describe("restoredSends", () => {
  it("gives each tab only a send of its own request", () => {
    const saved = def();
    const draft = def({ url: "http://h/b" });
    const tabs = [
      { id: "t1", def: saved, pinned: false, preview: false },
      { id: "t2", def: draft, pinned: false, preview: false },
    ];
    const history = [entry("2", draft), entry("1", saved)];
    expect(restoredSends(tabs, history)).toEqual({ t1: history[1], t2: history[0] });
  });

  it("restores nothing for a tab edited since its send", () => {
    const tabs = [{ id: "t1", def: def({ url: "http://h/b" }), pinned: false, preview: false }];
    expect(restoredSends(tabs, [entry("1", def())])).toEqual({});
  });

  it("never shows one send in two tabs", () => {
    const tabs = ["t1", "t2"].map((id) => ({ id, def: def(), pinned: false, preview: false }));
    expect(Object.keys(restoredSends(tabs, [entry("1", def())]))).toEqual(["t1"]);
  });
});

describe("runtimesAfterRestore", () => {
  it("brings back a removed tab's runtime without its sending state", () => {
    const before = { a: { sending: true, outcome: "old" }, b: { sending: false, outcome: "b" } };
    expect(runtimesAfterRestore({}, before, ["a", "b"])).toEqual({ a: { sending: false, outcome: "old" }, b: { sending: false, outcome: "b" } });
  });

  it("keeps what is newer than the snapshot", () => {
    const current = { a: { sending: false, outcome: "new" } };
    expect(runtimesAfterRestore(current, { a: { sending: true, outcome: "old" } }, ["a"])).toEqual(current);
  });
});

describe("undoLoad", () => {
  const loaded = def({ url: "http://h/old" });
  const kept = def();
  const state = () => updateActiveDef(initialTabs(kept), () => loaded);

  it("puts the earlier request back into an idle, untouched tab", () => {
    const s = state();
    const r = undoLoad(s, { tabId: s.activeId, def: kept, loaded }, false);
    expect(r.tabId).toBe(s.activeId);
    expect(r.state.tabs.map((t) => t.def.url)).toEqual(["http://h/a"]);
  });

  it.each([
    ["sending", loaded, true],
    ["edited since the load", def({ url: "http://h/edited" }), false],
  ])("opens the earlier request beside a tab that is %s", (_name, now, busy) => {
    const s = updateActiveDef(state(), () => now);
    const r = undoLoad(s, { tabId: s.activeId, def: kept, loaded }, busy);
    expect(r.tabId).not.toBe(s.activeId);
    expect(r.state.tabs.map((t) => t.def.url)).toEqual([now.url, "http://h/a"]);
  });

  it("opens a new tab when the loaded one was closed", () => {
    const s = newTab(state());
    const r = undoLoad(s, { tabId: "gone", def: kept, loaded }, false);
    expect(r.state.tabs).toHaveLength(3);
  });
});

describe("exampleChoice", () => {
  const sent = { def: def(), response };

  it("has nothing to choose without a send", () => {
    expect(exampleChoice(def(), null)).toEqual({ kind: "none" });
  });

  it("keeps the editor's request when it would send the same thing", () => {
    const editor = def({ name: "Renamed" });
    expect(exampleChoice(editor, sent)).toEqual({ kind: "same", sample: { def: editor, response } });
  });

  it("offers the request as sent once the editor differs", () => {
    expect(exampleChoice(def({ url: "http://h/b" }), sent)).toEqual({ kind: "differs", sample: sent });
  });
});

describe("followSample", () => {
  const old = def({ id: "e1" });
  const sent = def({ id: "e1", url: "http://h/b" });
  const next = { ...sent, name: "Example" };

  it.each([
    ["shows what was sent", { ...sent }],
    ["has no edits", { ...old }],
  ])("moves a tab that %s to the new example request", (_name, tab) => {
    expect(followSample(tab, old, sent, next)).toBe(next);
  });

  it("keeps edits made after the send, disabled rows included", () => {
    const tab = { ...sent, headers: [{ id: "h", key: "X", value: "1", enabled: false }] };
    expect(followSample(tab, old, sent, next)).toBe(tab);
  });
});

describe("staleSample", () => {
  const collections = () => {
    const c = { ...newCollection("c"), items: [requestNode(def())] };
    return addExample([c], "r1", "ex", def(), { status: 200, statusText: "OK", headers: [], body: "A" });
  };

  it("is true when the saved edits would send something else", () => {
    const { collections: cols, example } = collections();
    expect(staleSample(cols, { ...example.request, url: "http://h/b" })).toEqual(example.response);
  });

  it("is empty for a rename, a plain request, and an example without a sample", () => {
    const { collections: cols, example } = collections();
    expect(staleSample(cols, { ...example.request, name: "other" })).toBeUndefined();
    expect(staleSample(cols, def({ url: "http://h/b" }))).toBeUndefined();
  });
});
