/** The rules that connect Requests' tabs, sends, examples and history, kept out of the React code. */
import { locate, requestDiffers, type Collection, type SampleResponse, type SentSample } from "./collections";
import { applyCurl, type RequestTab, type TabsState } from "./requestTabs";
import type { HistoryEntry, RequestDef } from "./types";

const same = (a: RequestDef, b: RequestDef) => JSON.stringify(a) === JSON.stringify(b);

/** The send each tab shows again after a restart: the newest one of that very request, each send in one tab only. */
export function restoredSends(tabs: readonly RequestTab[], history: readonly HistoryEntry[]): Record<string, HistoryEntry> {
  const out: Record<string, HistoryEntry> = {};
  const used = new Set<string>();
  for (const t of tabs) {
    const h = history.find((e) => e.def.id === t.def.id && !used.has(e.id) && !requestDiffers(e.def, t.def));
    if (!h) continue;
    used.add(h.id);
    out[t.id] = h;
  }
  return out;
}

/**
 * Per-tab runtime after a bulk close is undone. A tab whose runtime was dropped gets the one it had, minus the
 * sending state: closing it stopped that send. Anything still held is newer than the snapshot and stays.
 */
export function runtimesAfterRestore<T extends { sending: boolean }>(current: Record<string, T>, before: Record<string, T>, ids: readonly string[]): Record<string, T> {
  const out = { ...current };
  for (const id of ids) if (!out[id] && before[id]) out[id] = { ...before[id], sending: false };
  return out;
}

/** What loading a past request into a tab replaced, and what it put there. */
export interface ReplacedRequest {
  tabId: string;
  def: RequestDef;
  loaded: RequestDef;
  previousLoad?: RequestDef;
}

/**
 * Undo of a load. The tab takes its earlier request back when it is idle and still holds what was loaded;
 * otherwise the earlier request opens beside it, so neither edits nor a send in flight are disturbed.
 */
export function undoLoad(s: TabsState, replaced: ReplacedRequest, busy: boolean): { state: TabsState; tabId: string } {
  const tab = s.tabs.find((t) => t.id === replaced.tabId);
  if (tab && !busy && same(tab.def, replaced.loaded)) {
    const tabs = s.tabs.map((t) => t.id === tab.id ? { ...t, preview: false, def: replaced.def, loaded: replaced.previousLoad } : t);
    return { state: { ...s, tabs }, tabId: tab.id };
  }
  return applyCurl(s, { mode: "new", tabId: "" }, replaced.def);
}

/**
 * What "Save as example" can keep. "same": the editor would send what was sent, so its request goes with the
 * response and there is nothing to ask. "differs": the user picks the sent pair or the editor's request alone.
 */
export type ExampleChoice = { kind: "none" } | { kind: "same" | "differs"; sample: SentSample };

export function exampleChoice(editor: RequestDef, sent: SentSample | null): ExampleChoice {
  if (!sent) return { kind: "none" };
  return requestDiffers(editor, sent.def) ? { kind: "differs", sample: sent } : { kind: "same", sample: { def: editor, response: sent.response } };
}

/** The tab of an example whose request and sample were replaced: it follows unless it holds edits made since. */
export function followSample(tab: RequestDef, oldSaved: RequestDef, sent: RequestDef, next: RequestDef): RequestDef {
  return same(tab, oldSaved) || same(tab, sent) ? next : tab;
}

/** The sample response that saving `def` over its example would leave describing an earlier request. */
export function staleSample(collections: Collection[], def: RequestDef): SampleResponse | undefined {
  const found = locate(collections, def.id);
  return found?.kind === "example" && found.example.response && requestDiffers(found.example.request, def) ? found.example.response : undefined;
}
