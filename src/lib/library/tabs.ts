import { isRequestDef, locate, type Collection } from "../collections";
import { completeRequest, newRequest } from "../defaults";
import { newId } from "../ids";
import type { RequestDef } from "../types";

/**
 * The open tabs of the Library, in one strip for all kinds. A request's tab holds a working copy, which Save writes. A suite and a flow
 * are saved as they are edited, and a tool keeps its edits in tools/toolView.ts, so their tabs only point at the item.
 * Everything here is pure: the app holds a TabsState and swaps in the result.
 *
 * Pinned tabs always sit at the front of `tabs`. A tab opened by a single click is a
 * "preview": the next single-click open replaces it, and editing it makes it permanent.
 */

/** The past request a snapshot tab shows: a history entry or a saved run of its rows. */
export interface SnapshotKey {
  kind: "history" | "run";
  id: string;
}

export interface RequestTab {
  /** Tab id (newId()). */
  id: string;
  /** The working copy. def.id is the saved request or example id, or a fresh id for an unsaved one. */
  def: RequestDef;
  pinned: boolean;
  /** Opened by a single click; replaced by the next single-click open. */
  preview: boolean;
  /** Set on a snapshot tab: what it was opened from, and the definition as it was then. Not persisted. */
  snapshot?: { key: SnapshotKey; original: RequestDef };
  /** The working copy last loaded from history or a saved run. Not persisted. */
  loaded?: RequestDef;
}

export type ItemKind = "suite" | "flow" | "tool";

/** The tab of a suite, a flow or a tool. An item has at most one: its id is made of the item. */
export interface ItemTab {
  id: string;
  kind: ItemKind;
  itemId: string;
  pinned: boolean;
  preview: boolean;
  /** The open case of a suite. Null when all are closed; missing when none was chosen. */
  caseId?: string | null;
  /** The selected step of a flow. */
  nodeId?: string | null;
  /** The tool is being built, not used. */
  editing?: boolean;
  /** It holds no working copy. */
  def?: undefined;
}

export type OpenTab = RequestTab | ItemTab;

export const isRequestTab = (t: OpenTab): t is RequestTab => t.def !== undefined;
export const itemTabId = (kind: ItemKind, itemId: string) => `${kind}:${itemId}`;

/** A closed tab, and whether it had unsaved edits when it closed. */
export type ClosedTab = OpenTab & { unsaved: boolean };

/** Says something about a tab that this module cannot know itself (unsaved edits, a running send or batch). */
export type TabTest = (t: OpenTab) => boolean;

export interface TabsState {
  tabs: OpenTab[];
  activeId: string;
  /** Recently closed tabs, most recent first. */
  closed: ClosedTab[];
}

/** How many closed tabs are kept of each kind: the unsaved ones and the clean ones are counted apart. */
export const MAX_CLOSED = 10;
/** Version 1 had requests only. */
export const TABS_VERSION = 2;

export type GroupTone = "purple" | "blue" | "green" | "amber" | "pink" | "neutral";
const TONES: Exclude<GroupTone, "neutral">[] = ["purple", "blue", "green", "amber", "pink"];

export const UNSAVED_KEY = "unsaved";

function makeTab(def: RequestDef, over: Partial<RequestTab> = {}): RequestTab {
  return { id: newId(), def, pinned: false, preview: false, ...over };
}

export function initialTabs(def: RequestDef = newRequest()): TabsState {
  const tab = makeTab(def);
  return { tabs: [tab], activeId: tab.id, closed: [] };
}

const activeIndex = (s: TabsState) => s.tabs.findIndex((t) => t.id === s.activeId);

/** Inserts a tab after the active one, or at the end when the active tab is pinned. */
function insertTab(s: TabsState, tab: OpenTab): TabsState {
  const i = activeIndex(s);
  const at = i < 0 || s.tabs[i].pinned ? s.tabs.length : i + 1;
  return { ...s, tabs: [...s.tabs.slice(0, at), tab, ...s.tabs.slice(at)], activeId: tab.id };
}

export interface OpenOptions {
  /** A single-click open: reuses the preview tab. */
  preview: boolean;
  /** When a tab already holds this request, replace its working copy instead of keeping its edits (history, "load this request"). */
  load?: boolean;
  hasWork?: TabTest;
  /** Says whether a blank, unsaved tab may be replaced (it has never been sent). When it is the only tab, opening a request takes its place. */
  mayReplaceBlank?: TabTest;
}

export function openInTab(s: TabsState, def: RequestDef, { preview, load, mayReplaceBlank, hasWork = never }: OpenOptions): TabsState {
  const existing = s.tabs.find((t) => t.def?.id === def.id);
  if (existing) {
    const loaded = load && !hasWork(existing) ? structuredClone(def) : undefined;
    return {
      ...s,
      activeId: existing.id,
      tabs: s.tabs.map((t) => (t.id === existing.id ? { ...t, ...(loaded ? { def: loaded, loaded } : {}), preview: t.preview && preview } : t)),
    };
  }
  const copy = structuredClone(def);
  const next = makeTab(copy, { preview, ...(load ? { loaded: copy } : {}) });
  return replaceBlank(s, next, hasWork, mayReplaceBlank) ?? openFreshTab(s, next, hasWork);
}

/** A tab nobody has typed into, when it is the only one, gives its place to what is opened. */
function replaceBlank(s: TabsState, next: OpenTab, hasWork: TabTest, mayReplaceBlank?: TabTest): TabsState | null {
  const only = s.tabs.length === 1 ? s.tabs[0] : undefined;
  if (!only || !isRequestTab(only) || only.pinned || !isBlankRequest(only.def) || hasWork(only) || !mayReplaceBlank?.(only)) return null;
  return { ...s, tabs: [next], activeId: next.id };
}

/** What a tab shows inside its item. */
export type ItemPlace = Pick<ItemTab, "caseId" | "nodeId" | "editing">;

/** Shows an item in its tab, or opens one. */
export function openItemTab(s: TabsState, kind: ItemKind, itemId: string, { preview, hasWork = never, mayReplaceBlank, ...place }: Omit<OpenOptions, "load"> & ItemPlace): TabsState {
  const id = itemTabId(kind, itemId);
  if (s.tabs.some((t) => t.id === id)) return { ...s, activeId: id, tabs: s.tabs.map((t) => (t.id === id ? { ...t, ...place, preview: t.preview && preview } : t)) };
  const tab: ItemTab = { id, kind, itemId, pinned: false, preview, ...place };
  // Opened again, it is no longer among the closed ones.
  const now = { ...s, closed: s.closed.filter((t) => t.id !== id) };
  return replaceBlank(now, tab, hasWork, mayReplaceBlank) ?? openFreshTab(now, tab, hasWork);
}

/** Undo of a delete: the item's tab as it was, pinned too. `onScreen` says whether it was the one on screen. */
export function bringBackItem(s: TabsState, was: ItemTab, onScreen: boolean, mayReplaceBlank?: TabTest): TabsState {
  const { id, kind, itemId, pinned, preview: _, def: __, ...place } = was;
  const opened = openItemTab(s, kind, itemId, { ...place, preview: false, mayReplaceBlank });
  const back = pinned ? pin(opened, id) : opened;
  return onScreen ? back : activate(back, s.activeId);
}

/** Remembers the place in an item. */
export function setPlace(s: TabsState, id: string, place: ItemPlace): TabsState {
  const tab = s.tabs.find((t) => t.id === id);
  if (!tab || isRequestTab(tab) || (Object.keys(place) as (keyof ItemPlace)[]).every((k) => tab[k] === place[k])) return s;
  return { ...s, tabs: s.tabs.map((t) => (t.id === id ? { ...t, ...place } : t)) };
}

/** Takes away the tabs of items that are gone, also the closed ones. `exists` says whether an item is in the library. */
export function dropGoneItems(s: TabsState, exists: (kind: ItemKind, itemId: string) => boolean, order?: string[]): TabsState {
  const gone = (t: OpenTab) => !isRequestTab(t) && !exists(t.kind, t.itemId);
  const closed = s.closed.some(gone) ? s.closed.filter((t) => !gone(t)) : s.closed;
  const ids = s.tabs.filter(gone).map((t) => t.id);
  if (ids.length === 0) return closed === s.closed ? s : { ...s, closed };
  return { ...removeTabs(s, new Set(ids), never, order), closed };
}

function openFreshTab(s: TabsState, tab: OpenTab, hasWork: TabTest): TabsState {
  if (!tab.preview) return insertTab(s, tab);
  const preview = s.tabs.find((t) => t.preview && !t.pinned);
  if (!preview) return insertTab(s, tab);
  if (!hasWork(preview)) {
    return { ...s, tabs: s.tabs.map((t) => t.id === preview.id ? tab : t), activeId: tab.id };
  }
  return insertTab(promote(s, preview.id), tab);
}

export function newTab(s: TabsState): TabsState {
  return insertTab(s, makeTab(newRequest()));
}

// ---- Snapshots ----

export const requestTabs = (s: Pick<TabsState, "tabs">): RequestTab[] => s.tabs.filter(isRequestTab);
const isSnapshotOf = (key: SnapshotKey) => (t: RequestTab) => t.snapshot?.key.kind === key.kind && t.snapshot.key.id === key.id;

/**
 * How to open a past request: "load" it in place (openInTab with `load`) when the matching tab is clean and idle,
 * else show it in a "snapshot" tab (openSnapshot). An entry with a snapshot stays in its own tab.
 */
export function planSnapshotOpen(s: TabsState, key: SnapshotKey, def: RequestDef, hasWork: TabTest): "load" | "snapshot" {
  if (requestTabs(s).some(isSnapshotOf(key))) return "snapshot";
  return requestTabs(s).some((t) => t.def.id === def.id && hasWork(t)) ? "snapshot" : "load";
}

/**
 * Activates the tab holding this snapshot, or opens one. Its request gets a fresh id, so the original's results
 * never reach it and saving it cannot overwrite the original. `isNew` says whether the tab starts empty.
 */
export function openSnapshot(
  s: TabsState,
  key: SnapshotKey,
  def: RequestDef,
  { preview, hasWork }: { preview: boolean; hasWork: TabTest },
): { state: TabsState; tabId: string; isNew: boolean } {
  const existing = requestTabs(s).find((t) => isSnapshotOf(key)(t) && isUneditedSnapshot(t));
  if (existing) return { state: activate(preview ? s : promote(s, existing.id), existing.id), tabId: existing.id, isNew: false };
  const tab = makeTab({ ...structuredClone(def), id: newId() }, { preview, snapshot: { key, original: structuredClone(def) } });
  return { state: openFreshTab(s, tab, hasWork), tabId: tab.id, isNew: true };
}

/** A snapshot tab whose request was saved is an ordinary tab from then on. Run when collections change. */
export function releaseSavedSnapshots(s: TabsState, collections: Collection[]): TabsState {
  const saved = (t: OpenTab) => isRequestTab(t) && !!t.snapshot && !!savedVersionOf(t.def, collections);
  if (!s.tabs.some(saved) && !s.closed.some(saved)) return s;
  const release = <T extends OpenTab>(t: T): T => (saved(t) ? { ...t, snapshot: undefined } : t);
  return { ...s, tabs: s.tabs.map(release), closed: s.closed.map(release) };
}

// ---- Pasted cURL ----

/** Where a pasted command goes: "auto" fills a blank tab or opens a new one; "new" and "active" are the dialog's choices. */
export type CurlTarget = "auto" | "new" | "active";

export interface CurlPlan {
  /** "fill": a blank tab takes the whole request; "replace": keep the tab's name and scripts; "new": a new tab. */
  mode: "fill" | "replace" | "new";
  /** The tab that changes; empty for a new tab. */
  tabId: string;
}

/** Decides where a pasted command goes. A command never overwrites work in "auto": only a blank, unsaved tab is filled. */
export function curlPlan(s: TabsState, target: CurlTarget, isSaved: (t: RequestTab) => boolean): CurlPlan {
  const active = requestTabs(s).find((t) => t.id === s.activeId);
  if (target === "active" && active) return { mode: "replace", tabId: active.id };
  if (target === "auto" && active && isBlankRequest(active.def) && !isSaved(active)) return { mode: "fill", tabId: active.id };
  return { mode: "new", tabId: "" };
}

/** The request a plan produces from a parsed command; `base` is the tab's request for "fill" and "replace". */
export function mergeCurl(plan: CurlPlan, base: RequestDef | undefined, parsed: RequestDef): RequestDef {
  if (!base || plan.mode === "new") return parsed;
  if (plan.mode === "fill") return { ...parsed, id: base.id };
  const { method, url, params, headers, bodyMode, body, formBody, auth } = parsed;
  return { ...base, method, url, params, headers, bodyMode, body, formBody, auth };
}

/** Puts `def` (made with mergeCurl) where the plan says. `before` is the old request, or null when a tab was created. */
export function applyCurl(s: TabsState, plan: CurlPlan, def: RequestDef): { state: TabsState; tabId: string; before: RequestDef | null } {
  const old = plan.mode === "new" ? undefined : requestTabs(s).find((t) => t.id === plan.tabId);
  if (!old) {
    const tab = makeTab(def);
    return { state: insertTab(s, tab), tabId: tab.id, before: null };
  }
  return { state: updateTabDef(s, old.id, () => def), tabId: old.id, before: old.def };
}

/** Removes a tab without keeping it for "reopen closed tab" (undoing an import). */
export function discardTab(s: TabsState, id: string, order?: string[]): TabsState {
  return { ...removeTabs(s, new Set([id]), never, order), closed: s.closed };
}

/** Makes a preview tab permanent. */
export function promote(s: TabsState, id: string): TabsState {
  const t = s.tabs.find((x) => x.id === id);
  if (!t?.preview) return s;
  return { ...s, tabs: s.tabs.map((x) => (x.id === id ? { ...x, preview: false } : x)) };
}

/** Changes a tab's working copy. Editing makes a preview tab permanent. */
export function updateTabDef(s: TabsState, id: string, patch: Partial<RequestDef> | ((d: RequestDef) => RequestDef)): TabsState {
  return {
    ...s,
    tabs: s.tabs.map((t) => (t.id === id && isRequestTab(t) ? { ...t, preview: false, def: typeof patch === "function" ? patch(t.def) : { ...t.def, ...patch } } : t)),
  };
}

export function updateActiveDef(s: TabsState, patch: Partial<RequestDef> | ((d: RequestDef) => RequestDef)): TabsState {
  return updateTabDef(s, s.activeId, patch);
}

export function activate(s: TabsState, id: string): TabsState {
  return s.tabs.some((t) => t.id === id) ? { ...s, activeId: id } : s;
}

/**
 * Removes tabs. The next active tab is the nearest remaining one to the right in
 * `order` (display order, default: the order of `tabs`), or failing that to the left.
 * Removing every tab leaves one new Untitled tab.
 */
function removeTabs(s: TabsState, ids: Set<string>, isDirty: TabTest, order?: string[]): TabsState {
  const removed = s.tabs.filter((t) => ids.has(t.id));
  if (removed.length === 0) return s;
  const tabs = s.tabs.filter((t) => !ids.has(t.id));
  const closed = capClosed([...removed.reverse().map((t) => ({ ...t, unsaved: isDirty(t) })), ...s.closed]);
  if (tabs.length === 0) {
    const fresh = makeTab(newRequest());
    return { tabs: [fresh], activeId: fresh.id, closed };
  }
  let activeId = s.activeId;
  if (ids.has(activeId)) {
    const seq = (order ?? s.tabs.map((t) => t.id)).filter((id) => id === s.activeId || !ids.has(id));
    const at = seq.indexOf(s.activeId);
    activeId = seq[at + 1] ?? seq[at - 1] ?? tabs[0].id;
  }
  return { tabs, activeId, closed };
}

const never: TabTest = () => false;

function capClosed(closed: ClosedTab[]): ClosedTab[] {
  let unsaved = 0;
  let clean = 0;
  return closed.filter((t) => (t.unsaved ? ++unsaved : ++clean) <= MAX_CLOSED);
}

export function closeTab(s: TabsState, id: string, order?: string[], isDirty: TabTest = never): TabsState {
  return removeTabs(s, new Set([id]), isDirty, order);
}

/** Closes every unpinned tab except `id` and any `protect` says to keep. */
export function closeOthers(s: TabsState, id: string, protect: TabTest = never, isDirty: TabTest = never): TabsState {
  const ids = new Set(s.tabs.filter((t) => t.id !== id && !t.pinned && !protect(t)).map((t) => t.id));
  return keepAnchor(s, removeTabs(s, ids, isDirty), ids, id);
}

/** When the active tab was among the removed ones, the tab the user acted on becomes active. */
function keepAnchor(before: TabsState, after: TabsState, removed: Set<string>, anchorId: string): TabsState {
  return removed.has(before.activeId) && after.tabs.some((t) => t.id === anchorId) ? { ...after, activeId: anchorId } : after;
}

/** The unsaved tabs "Close others" left open, for "Close anyway". */
export interface KeptTabs {
  anchorId: string;
  ids: string[];
}

/** "Close others" that leaves unsaved tabs open (as well as pinned and protected ones) and says which. */
export function closeOthersKeepingUnsaved(s: TabsState, id: string, isDirty: TabTest, isProtected: TabTest = never): { state: TabsState; kept: KeptTabs } {
  const ids = s.tabs.filter((t) => t.id !== id && !t.pinned && !isProtected(t) && isDirty(t)).map((t) => t.id);
  return { state: closeOthers(s, id, (t) => isProtected(t) || isDirty(t)), kept: { anchorId: id, ids } };
}

/** Closes the tabs "Close others" kept, except any pinned or protected since. */
export function closeKept(s: TabsState, kept: KeptTabs, isDirty: TabTest, isProtected: TabTest = never): TabsState {
  const ids = new Set(s.tabs.filter((t) => kept.ids.includes(t.id) && !t.pinned && !isProtected(t)).map((t) => t.id));
  return keepAnchor(s, removeTabs(s, ids, isDirty), ids, kept.anchorId);
}

/** Closes unpinned tabs `isDirty` says have nothing unsaved. */
export function closeSaved(s: TabsState, isDirty: TabTest, order?: string[], isProtected: TabTest = never): TabsState {
  return removeTabs(s, new Set(s.tabs.filter((t) => !t.pinned && !isDirty(t) && !isProtected(t)).map((t) => t.id)), never, order);
}

/** The open tab of the same request or example as `tab`, if any. */
const openTwin = (tabs: OpenTab[], tab: OpenTab) => tabs.find((t) => (isRequestTab(tab) ? t.def?.id === tab.def.id : t.id === tab.id));
const sameDef = (a: OpenTab, b: OpenTab) => JSON.stringify(a.def) === JSON.stringify(b.def);
/** Its edits as an unsaved request of its own, so no two tabs write the same saved one. */
const asOwnRequest = <T extends OpenTab>(tab: T): T => (tab.def ? { ...tab, def: { ...tab.def, id: newId() } } : tab);

/**
 * Reopens the most recently closed tab (or the closed tab with this tab id) at the end. When its request is open in another
 * tab by now, that one is activated instead. Unsaved edits that differ from it come back as an unsaved request, so both are kept.
 */
export function reopenClosed(s: TabsState, tabId?: string, def?: RequestDef): TabsState {
  const at = tabId === undefined ? 0 : s.closed.findIndex((t) => def ? t.def === def : t.id === tabId);
  const tab = s.closed[at];
  if (!tab) return s;
  const rest = s.closed.filter((_, i) => i !== at);
  const twin = openTwin(s.tabs, tab);
  if (twin && (!tab.unsaved || sameDef(twin, tab))) return { ...s, closed: rest, activeId: twin.id };
  const { unsaved: _, ...open } = twin ? asOwnRequest(tab) : tab;
  const reopened = { ...open, preview: false, ...(s.tabs.some((t) => t.id === open.id) ? { id: newId() } : {}) };
  const tabs = reopened.pinned ? insertPinned(s.tabs, reopened) : [...s.tabs, reopened];
  return { tabs, activeId: reopened.id, closed: rest };
}

/**
 * Undoes a bulk close: puts back the tabs of `before` named in `ids`, however many, with their ids, places, pins
 * and definitions. It does not use the capped closed list. Tabs opened or changed since stay as they are. A request that was opened
 * again since keeps that tab, as in `reopenClosed`.
 */
export function restoreTabs(s: TabsState, before: TabsState, ids: string[]): TabsState {
  const wanted = new Set(ids);
  const had = new Set(before.tabs.map((t) => t.id));
  // Closing everything leaves a new blank tab behind; the restore takes it away again.
  const placeholder = s.tabs.length === 1 && !had.has(s.tabs[0].id) && isRequestTab(s.tabs[0]) && isBlankRequest(s.tabs[0].def);
  const tabs = placeholder ? [] : [...s.tabs];
  let at = 0;
  let activeTwin: string | null = null;
  for (const t of before.tabs) {
    const open = tabs.findIndex((x) => x.id === t.id);
    if (open >= 0) at = open + 1;
    else if (wanted.has(t.id)) {
      const twin = openTwin(tabs, t);
      // What is no longer in the capped list may have had edits.
      const edited = s.closed.find((x) => x.id === t.id && sameDef(x, t))?.unsaved ?? true;
      if (twin && (!edited || sameDef(twin, t))) {
        if (t.id === before.activeId) activeTwin = twin.id;
        continue;
      }
      const back = twin ? asOwnRequest(t) : t;
      tabs.splice(at++, 0, back.preview && tabs.some((x) => x.preview) ? { ...back, preview: false } : back);
    }
  }
  if (tabs.length === 0) return s;
  const activeId = activeTwin ?? (wanted.has(before.activeId) || !tabs.some((t) => t.id === s.activeId) ? before.activeId : s.activeId);
  const prior = new Set(before.closed);
  const restored = new Map(before.tabs.filter((t) => wanted.has(t.id)).map((t) => [t.id, t.def]));
  const newer = s.closed.filter((t) => !prior.has(t) && (!restored.has(t.id) || JSON.stringify(t.def) !== JSON.stringify(restored.get(t.id))));
  const openIds = new Set(tabs.map((t) => t.id));
  const closed = [...newer, ...before.closed].flatMap((t) => {
    if (!openIds.has(t.id)) {
      openIds.add(t.id);
      return [t];
    }
    if (tabs.some((open) => open.id === t.id && JSON.stringify(open.def) === JSON.stringify(t.def))) return [];
    return [{ ...t, id: newId() }];
  });
  return {
    tabs: [...tabs.filter((t) => t.pinned), ...tabs.filter((t) => !t.pinned)],
    activeId: tabs.some((t) => t.id === activeId) ? activeId : tabs[0].id,
    closed,
  };
}

function insertPinned(tabs: OpenTab[], tab: OpenTab): OpenTab[] {
  const at = tabs.filter((t) => t.pinned).length;
  return [...tabs.slice(0, at), tab, ...tabs.slice(at)];
}

export function pin(s: TabsState, id: string): TabsState {
  const tab = s.tabs.find((t) => t.id === id);
  if (!tab || tab.pinned) return s;
  const rest = s.tabs.filter((t) => t.id !== id);
  // Pinning also makes it permanent: it is something to keep.
  return { ...s, tabs: insertPinned(rest, { ...tab, pinned: true, preview: false }) };
}

export function unpin(s: TabsState, id: string): TabsState {
  const tab = s.tabs.find((t) => t.id === id);
  if (!tab || !tab.pinned) return s;
  const rest = s.tabs.filter((t) => t.id !== id);
  // Back to the front of the unpinned tabs, right after the remaining pinned ones.
  return { ...s, tabs: insertPinned(rest, { ...tab, pinned: false }) };
}

export function duplicateTab(s: TabsState, id: string): TabsState {
  const i = s.tabs.findIndex((t) => t.id === id);
  const src = s.tabs[i]?.def;
  if (!src) return s;
  const copy = makeTab({ ...structuredClone(src), id: newId(), name: `${src.name} copy` });
  return { ...s, tabs: [...s.tabs.slice(0, i + 1), copy, ...s.tabs.slice(i + 1)], activeId: copy.id };
}

/** Next (+1) or previous (-1) tab in `order`, wrapping around. */
export function stepTab(s: TabsState, order: string[], by: 1 | -1): TabsState {
  if (order.length === 0) return s;
  const at = order.indexOf(s.activeId);
  return activate(s, order[(at + by + order.length) % order.length]);
}

/** Tab n (1 to 9; 9 is the last tab) in `order`. */
export function goToTab(s: TabsState, order: string[], n: number): TabsState {
  const id = n >= 9 ? order[order.length - 1] : order[n - 1];
  return id ? activate(s, id) : s;
}

// ---- Groups ----

export interface TabGroup {
  key: string;
  label: string;
  /** The label split where a long one may be shortened: `name` shrinks first, `suffix` (the collection of a same-named folder) stays whole. */
  name: string;
  suffix: string;
  tone: GroupTone;
  tabs: OpenTab[];
}

/** Where the items are, for the names of the groups. */
export interface GroupHomes {
  collections: Collection[];
  /** Names the project of an item when there are several. */
  projectOf?: (kind: ItemKind, itemId: string) => { id: string; name: string } | undefined;
}

const ITEM_GROUPS: Record<ItemKind, string> = { suite: "Suites", flow: "Flows", tool: "Tools" };

function hashKey(key: string): number {
  let h = 5381;
  for (let i = 0; i < key.length; i++) h = ((h << 5) + h + key.charCodeAt(i)) >>> 0;
  return h;
}

export function groupTone(key: string): GroupTone {
  return key === UNSAVED_KEY ? "neutral" : TONES[hashKey(key) % TONES.length];
}

/** Pinned tabs, then the rest: requests by the folder (or collection) that directly holds them, and the other kinds by kind. */
export function groupTabs(tabs: OpenTab[], homes: Collection[] | GroupHomes): { pinned: OpenTab[]; groups: TabGroup[] } {
  const { collections, projectOf }: GroupHomes = Array.isArray(homes) ? { collections: homes } : homes;
  const pinned = tabs.filter((t) => t.pinned);
  const order: string[] = [];
  /** `within` tells apart two groups of the same name: a folder's collection, or an item's project. */
  const byKey = new Map<string, { label: string; within: string; tabs: OpenTab[] }>();
  const homeOf = (tab: OpenTab): { key: string; label: string; within: string } => {
    if (!isRequestTab(tab)) {
      const project = projectOf?.(tab.kind, tab.itemId);
      return { key: `${tab.kind}s:${project?.id ?? ""}`, label: ITEM_GROUPS[tab.kind], within: project?.name ?? "" };
    }
    const found = locate(collections, tab.def.id);
    if (found?.kind !== "request" && found?.kind !== "example") return { key: UNSAVED_KEY, label: "Unsaved", within: "" };
    const dir = found.path[found.path.length - 1];
    return dir ? { key: dir.id, label: dir.name, within: found.collection.name } : { key: found.collection.id, label: found.collection.name, within: "" };
  };
  for (const tab of tabs) {
    if (tab.pinned) continue;
    const { key, label, within } = homeOf(tab);
    let g = byKey.get(key);
    if (!g) {
      g = { label, within, tabs: [] };
      byKey.set(key, g);
      order.push(key);
    }
    g.tabs.push(tab);
  }
  const labelCount = new Map<string, number>();
  for (const g of byKey.values()) labelCount.set(g.label, (labelCount.get(g.label) ?? 0) + 1);
  const keys = [...order.filter((k) => k !== UNSAVED_KEY), ...order.filter((k) => k === UNSAVED_KEY)];
  const groups = keys.map((key) => {
    const g = byKey.get(key)!;
    const clash = (labelCount.get(g.label) ?? 0) > 1 && g.within !== "";
    return { key, label: clash ? `${g.label} · ${g.within}` : g.label, name: g.label, suffix: clash ? g.within : "", tone: groupTone(key), tabs: g.tabs };
  });
  return { pinned, groups };
}

/** Tab ids in the order the bar shows them: pinned first, then group by group. */
export function displayOrder(tabs: OpenTab[], homes: Collection[] | GroupHomes): string[] {
  const { pinned, groups } = groupTabs(tabs, homes);
  return [...pinned, ...groups.flatMap((g) => g.tabs)].map((t) => t.id);
}

/** Up to three letters for a pinned tab: initials of the first three words, or the first three letters of a single word. */
export function tabMonogram(name: string, method: string): string {
  const words = name.split(/[^\p{L}]+/u).filter(Boolean);
  if (words.length === 0) return method.toUpperCase();
  const letters = words.length === 1 ? [...words[0]].slice(0, 3) : words.slice(0, 3).map((w) => [...w][0]);
  return letters.join("").toUpperCase();
}

/**
 * Monograms for a row of pinned tabs, each different: when two names give the same letters, the later one tries
 * the first letters of its first word, then of its last word, and as a last resort takes a number.
 */
export function pinMonograms(tabs: { id: string; name: string; method: string }[]): Map<string, string> {
  const out = new Map<string, string>();
  const used = new Set<string>();
  for (const t of tabs) {
    const words = t.name.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
    const first = [...(words[0] ?? "")];
    const last = [...(words[words.length - 1] ?? "")];
    const candidates = [
      tabMonogram(t.name, t.method),
      first.slice(0, 3).join(""),
      (first[0] ?? "") + last.slice(0, 2).join(""),
      first.slice(0, 2).join("") + (last[0] ?? ""),
      last.slice(0, 3).join(""),
    ]
      .map((c) => c.toUpperCase())
      .filter((c) => c !== "");
    let pick = candidates.find((c) => !used.has(c));
    if (!pick) {
      const base = (candidates[0] ?? t.method.toUpperCase()).slice(0, 2);
      for (let n = 2; !pick; n++) if (!used.has(base + n)) pick = base + n;
    }
    used.add(pick);
    out.set(t.id, pick);
  }
  return out;
}

// ---- Unsaved changes ----

function blankRows(rows: { key: string; value: string }[] | undefined): boolean {
  return (rows ?? []).every((r) => r.key === "" && r.value === "");
}

/** True for a request nobody has typed into yet. */
export function isBlankRequest(d: RequestDef): boolean {
  return (
    d.name === "Untitled request" &&
    d.method === "GET" &&
    d.url === "" &&
    d.body === "" &&
    d.bodyMode === "none" &&
    !d.graphqlVariables &&
    d.auth.type === "none" &&
    blankRows(d.params) &&
    blankRows(d.headers) &&
    blankRows(d.formBody) &&
    !d.preScript &&
    !d.postScript
  );
}

/** The saved version of a tab's request or example, if it is saved. */
export function savedVersionOf(def: RequestDef, collections: Collection[]): RequestDef | undefined {
  const found = locate(collections, def.id);
  return found?.kind === "request" ? found.node.request : found?.kind === "example" ? found.example.request : undefined;
}

/** A snapshot tab still showing what it was opened with (its own request id aside). */
function isUneditedSnapshot({ def, snapshot }: RequestTab): boolean {
  return !!snapshot && JSON.stringify({ ...snapshot.original, id: def.id }) === JSON.stringify(def);
}

/** Unsaved changes: differs from the saved version, or is not saved and has something in it (for a snapshot: was edited). */
export function isTabDirty(tab: OpenTab, collections: Collection[]): boolean {
  if (!isRequestTab(tab)) return false;
  const saved = savedVersionOf(tab.def, collections);
  if (saved) return JSON.stringify(saved) !== JSON.stringify(tab.def);
  return !isUneditedSnapshot(tab) && !isBlankRequest(tab.def);
}

/** A loaded request can be replaced while idle, even when closing it would keep an unsaved draft. */
export function tabHasWork(tab: OpenTab, collections: Collection[], busy: boolean): boolean {
  return busy || (isRequestTab(tab) && isTabDirty(tab, collections) && (!tab.loaded || JSON.stringify(tab.loaded) !== JSON.stringify(tab.def)));
}

// ---- Storage ----

export type StoredTab = Pick<RequestTab, "id" | "def" | "pinned" | "preview"> | ItemTab;

export interface StoredTabs {
  v: number;
  activeId: string;
  tabs: StoredTab[];
  /** Closed tabs that had unsaved edits, most recent first. Older app versions ignore this. */
  closed?: StoredTab[];
}

const storedTab = (t: OpenTab): StoredTab => {
  if (isRequestTab(t)) return { id: t.id, def: t.def, pinned: t.pinned, preview: t.preview };
  const { unsaved: _, ...tab } = t as ItemTab & { unsaved?: boolean };
  return tab;
};

export function serializeTabs(s: TabsState): StoredTabs {
  // Pinning keeps an untouched snapshot across restarts.
  const isPassing = (t: OpenTab) => isRequestTab(t) && !t.pinned && isUneditedSnapshot(t);
  const tabs = s.tabs.filter((t) => !isPassing(t));
  let activeId = s.activeId;
  const active = s.tabs.find((t) => t.id === activeId);
  if (active && isRequestTab(active) && isPassing(active)) activeId = (tabs.find((t) => t.def?.id === active.snapshot!.original.id) ?? tabs[0])?.id ?? activeId;
  // A closed tool keeps no edits over a restart, so only requests are drafts.
  const drafts = s.closed.filter((t) => t.unsaved && isRequestTab(t)).map(storedTab);
  return { v: TABS_VERSION, activeId, tabs: tabs.map(storedTab), ...(drafts.length > 0 ? { closed: drafts } : {}) };
}

/**
 * Keeps all open work, and of the closed drafts, newest first, each one that fits. `leftOut` has the tab ids of the others: they can be
 * reopened only while the app is open.
 */
export function fitTabs(state: TabsState, save: (tabs: StoredTabs) => boolean): { stored: boolean; leftOut: string[] } {
  const { closed = [], ...open } = serializeTabs(state);
  if (closed.length > 0 && save({ ...open, closed })) return { stored: true, leftOut: [] };
  if (!save(open)) return { stored: false, leftOut: closed.map((t) => t.id) };
  const kept: StoredTab[] = [];
  for (const draft of closed) if (save({ ...open, closed: [...kept, draft] })) kept.push(draft);
  return { stored: true, leftOut: closed.filter((t) => !kept.includes(t)).map((t) => t.id) };
}

/**
 * For a write that matters more than closed drafts: when storage refuses it, gives up stored closed drafts, oldest first, until it
 * fits. They stay reopenable while the app is open. `stored` is the tab record as it is in storage now.
 */
export function saveOverDrafts(write: () => boolean, stored: StoredTabs | null, saveTabs: (tabs: StoredTabs) => boolean): boolean {
  if (write()) return true;
  const { closed = [], ...open } = stored ?? {};
  for (let count = closed.length - 1; count >= 0; count--) {
    saveTabs({ ...(open as StoredTabs), closed: closed.slice(0, count) });
    if (write()) return true;
  }
  // Dropping them did not help, so they go back.
  if (stored && closed.length > 0) saveTabs(stored);
  return false;
}

const textOrNull = (x: unknown) => x === null || typeof x === "string";

function parseItemTab(x: Partial<ItemTab>): ItemTab | null {
  const { kind, itemId } = x;
  if ((kind !== "suite" && kind !== "flow" && kind !== "tool") || typeof itemId !== "string") return null;
  return {
    id: itemTabId(kind, itemId),
    kind,
    itemId,
    pinned: x.pinned === true,
    preview: x.preview === true,
    ...(kind === "suite" && textOrNull(x.caseId) ? { caseId: x.caseId } : {}),
    ...(kind === "flow" && textOrNull(x.nodeId) ? { nodeId: x.nodeId } : {}),
    ...(kind === "tool" ? { editing: x.editing === true } : {}),
  };
}

function parseTab(x: unknown): OpenTab | null {
  if (x && typeof x === "object" && "kind" in x) return parseItemTab(x as Partial<ItemTab>);
  const t = x as Partial<RequestTab> | null;
  // A def that passes the basic check can still miss newer parts (auth, form body): fill them in.
  const def = t && isRequestDef(t.def) ? completeRequest(t.def) : null;
  return t && typeof t.id === "string" && def ? { id: t.id, def, pinned: t.pinned === true, preview: t.preview === true } : null;
}

/** The stored closed drafts. A bad record, or one whose id is taken, is dropped on its own. */
function parseClosed(x: unknown, taken: Set<string>): ClosedTab[] {
  if (!Array.isArray(x)) return [];
  const ids = new Set(taken);
  const out: ClosedTab[] = [];
  for (const record of x) {
    const t = parseTab(record);
    if (!t || !isRequestTab(t) || ids.has(t.id)) continue;
    ids.add(t.id);
    out.push({ ...t, preview: false, unsaved: true });
  }
  return out;
}

/** The open tabs, all of them or none: null when any is bad. */
function parseOpen(x: unknown): OpenTab[] | null {
  if (!Array.isArray(x)) return null;
  const tabs: OpenTab[] = [];
  const seen = new Set<string>();
  for (const record of x) {
    const t = parseTab(record);
    if (!t || seen.has(t.id)) return null;
    seen.add(t.id);
    tabs.push(t);
  }
  return tabs.length > 0 ? tabs : null;
}

/**
 * Reads `rest-runner.tabs` (raw JSON text, or null). When it is missing, the old single
 * draft (`rest-runner.draft`, already parsed) becomes the one tab. Bad open tabs give one
 * new tab; the closed drafts are read on their own.
 */
export function loadTabs(raw: string | null, legacyDraft: unknown): TabsState {
  if (raw === null || raw === undefined) {
    const draft = isRequestDef(legacyDraft) ? completeRequest(legacyDraft) : null;
    return draft ? initialTabs(draft) : initialTabs();
  }
  try {
    const data = JSON.parse(raw) as Partial<StoredTabs> | null;
    if (!data || (data.v !== 1 && data.v !== TABS_VERSION)) return initialTabs();
    const tabs = parseOpen(data.tabs);
    if (!tabs) return { ...initialTabs(), closed: parseClosed(data.closed, new Set()) };
    // Pinned tabs keep to the front, and only one preview survives.
    const sorted = [...tabs.filter((t) => t.pinned), ...tabs.filter((t) => !t.pinned)];
    let previewSeen = false;
    const clean = sorted.map((t) => {
      if (!t.preview) return t;
      if (previewSeen || t.pinned) return { ...t, preview: false };
      previewSeen = true;
      return t;
    });
    const activeId = clean.some((t) => t.id === data.activeId) ? data.activeId! : clean[0].id;
    return { tabs: clean, activeId, closed: parseClosed(data.closed, new Set(clean.map((t) => t.id))) };
  } catch {
    return initialTabs();
  }
}

// ---- Shortcuts ----

export type TabShortcut =
  | { type: "new" }
  | { type: "close" }
  | { type: "reopen" }
  | { type: "next" }
  | { type: "prev" }
  | { type: "goto"; n: number };

interface KeyLike {
  code: string;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
}

/** Which tab command a key press is, by physical key (so it works on any keyboard layout), or null. */
export function tabShortcut(e: KeyLike): TabShortcut | null {
  const mod = e.metaKey || e.ctrlKey;
  if (e.code === "Tab") {
    if (!e.ctrlKey || e.metaKey || e.altKey) return null;
    return { type: e.shiftKey ? "prev" : "next" };
  }
  if (!mod) return null;
  if (e.code === "KeyT" && !e.altKey) return { type: e.shiftKey ? "reopen" : "new" };
  if (e.code === "KeyW" && !e.altKey && !e.shiftKey) return { type: "close" };
  const m = /^Digit([1-9])$/.exec(e.code);
  if (m && e.altKey && !e.shiftKey) return { type: "goto", n: Number(m[1]) };
  return null;
}
