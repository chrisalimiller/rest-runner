import type { Collection } from "../collections";
import { flowViews } from "../flows/flowView";
import { csvItem } from "../runs/jobs/csv";
import { sendItem } from "../runs/jobs/send";
import { watch } from "../runs/registry";
import { isString, load, readText } from "../storage";
import { suiteViews } from "../testing/suiteView";
import { isToolDirty } from "../tools/toolView";
import { libraryStore, type LibraryState } from "./libraryStore";
import type { Project } from "./projects";
import { isBlankRequest, isRequestTab, isTabDirty, itemTabId, type GroupHomes, type ItemKind, type ItemTab, type OpenTab, type RequestTab, type TabsState } from "./tabs";

/** What the open tabs need to know of the library, the runs and the edits that are not in a tab. */

const LISTS = { suite: "suites", flow: "flows", tool: "tools" } as const;

export const findItem = (kind: ItemKind, id: string, now: LibraryState = libraryStore.get()): { id: string; name: string; projectId?: string } | undefined =>
  (now[LISTS[kind]] as { id: string; name: string; projectId?: string }[]).find((x) => x.id === id);
/** An old run can be on screen after its flow was deleted. */
const showsRun = (id: string) => !!(flowViews.get(id).viewed || flowViews.get(id).reportId);
export const hasItem = (kind: ItemKind, id: string) => !!findItem(kind, id) || (kind === "flow" && showsRun(id));

export function tabHomes(now: LibraryState = libraryStore.get()): GroupHomes {
  const { collections, projects } = now;
  // One project needs no name.
  return { collections, projectOf: (kind, id) => (projects.length > 1 ? projects.find((p) => p.id === findItem(kind, id, now)?.projectId) : undefined) };
}

export const tabName = (t: OpenTab): string => (isRequestTab(t) ? t.def.name || "Untitled request" : (findItem(t.kind, t.itemId)?.name ?? (t.kind === "flow" ? flowViews.get(t.itemId).viewed?.flowName ?? "Flow run" : "")) || "(unnamed)");

export const isBatchRunning = (t: OpenTab) => isRequestTab(t) && !!watch(csvItem(t.def.id))?.running;
/** The tab's item is running, or its request is being sent. */
export const isTabBusy = (t: OpenTab) => (isRequestTab(t) ? !!watch(sendItem(t.id))?.running || isBatchRunning(t) : !!watch(t.id)?.running);
export const isTabUnsaved = (t: OpenTab, collections: Collection[]) => (isRequestTab(t) ? isTabDirty(t, collections) : t.kind === "tool" && isToolDirty(t.itemId));

/** The project of what a tab shows. Null for a request that is not saved. */
export function projectOfTab(t: OpenTab, now: LibraryState, collectionOf: (requestId: string) => Collection | undefined): Project | null {
  const id = isRequestTab(t) ? collectionOf(t.def.id)?.projectId : findItem(t.kind, t.itemId, now)?.projectId;
  return now.projects.find((p) => p.id === id) ?? null;
}

// ---- The place inside an item -----------------------------------------------

/** After a start, each editor opens where it was. */
export function restorePlaces(tabs: readonly OpenTab[]): void {
  for (const t of tabs) {
    if (isRequestTab(t)) continue;
    if (t.kind === "suite" && t.caseId !== undefined) suiteViews.set(t.itemId, { openCaseId: t.caseId });
    if (t.kind === "flow" && t.nodeId) flowViews.set(t.itemId, { selectedId: t.nodeId });
  }
}
export const placeOf = (t: ItemTab): Pick<ItemTab, "caseId" | "nodeId"> => {
  if (t.kind === "suite") return { caseId: suiteViews.get(t.itemId).openCaseId };
  if (t.kind === "flow") return { nodeId: flowViews.get(t.itemId).viewed ? null : flowViews.get(t.itemId).selectedId };
  return {};
};
export const onPlace = (listener: () => void) => {
  const offs = [suiteViews.subscribe(listener), flowViews.subscribe(listener)];
  return () => offs.forEach((off) => off());
};

// ---- From the version with four sections -------------------------------------

const PAGE_KEY = "rest-runner.page";
const TABS_KEY = "rest-runner.tabs";
const OLD = { section: "rest-runner.section", suite: "rest-runner.test-open-suite", flow: "rest-runner.flow-open", tool: "rest-runner.tool-open", mode: "rest-runner.tools-mode" } as const;
const SECTION_KIND: Record<string, ItemKind> = { testing: "suite", flows: "flow", tools: "tool" };
/** Written by the sections and read by nothing once tabs v2 are stored. */
const OLD_TAB_KEYS = [
  OLD.suite,
  OLD.flow,
  OLD.tool,
  OLD.mode,
  ...["requests-sidebar-collapsed", "requests-sidebar-width", "testing-nav-collapsed", "testing-nav-width", "flows-nav-collapsed", "flows-nav-width", "tools-nav-collapsed", "tools-nav-width"].map((k) => `rest-runner.${k}`),
];

/** The page the sections were left on: Runs was one of them. */
export const oldPage = (): "library" | "runs" => (load<string>(OLD.section, "requests") === "runs" ? "runs" : "library");

/** Testing, Flows and Tools each had one item open. Each becomes a tab, and the one that was on screen is on screen. */
export function adoptSections(s: TabsState): TabsState {
  const items = (["suite", "flow", "tool"] as const).flatMap((kind): ItemTab[] => {
    const id = load<string | null>(OLD[kind], null, isString);
    if (!id || !hasItem(kind, id)) return [];
    return [{ id: itemTabId(kind, id), kind, itemId: id, pinned: false, preview: false, ...(kind === "tool" ? { editing: load<string>(OLD.mode, "use") === "build" } : {}) }];
  });
  if (items.length === 0) return s;
  const kind = SECTION_KIND[load<string>(OLD.section, "requests")];
  const shown = items.find((t) => t.kind === kind);
  const [only] = s.tabs as (RequestTab | undefined)[];
  // A request nobody has typed into is not work to bring along.
  const blank = shown && s.tabs.length === 1 && only && !only.pinned && isBlankRequest(only.def) && !isTabBusy(only);
  return { ...s, tabs: [...(blank ? [] : s.tabs), ...items], activeId: shown?.id ?? s.activeId };
}

/** `rest-runner.section` feeds both `rest-runner.page` and `adoptSections`, so it goes only once both new forms are stored. */
function maybeForgetSection(): void {
  if (readText(PAGE_KEY) === null) return;
  const tabsRaw = readText(TABS_KEY);
  const tabsMigrated = tabsRaw !== null && !/"v":1\b/.test(tabsRaw);
  if (!tabsMigrated) return;
  try {
    localStorage.removeItem(OLD.section);
  } catch {
    /* storage unavailable */
  }
}

/** Call once the tabs are stored, so that nothing is lost when storage is full. */
export function forgetSections(): void {
  try {
    for (const key of OLD_TAB_KEYS) localStorage.removeItem(key);
  } catch {
    /* storage unavailable: nothing was read either */
  }
  maybeForgetSection();
}

/** Call once `rest-runner.page` is stored. Drops `rest-runner.section` once tabs are migrated too. */
export function forgetSectionPage(): void {
  maybeForgetSection();
}
