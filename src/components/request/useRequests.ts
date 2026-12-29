import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { type CurlImportChoice } from "./CurlImportDialog";
import { useToast } from "../shell/Toast";
import { useCertificates } from "../CertificatesDialog";
import { useDeferredDelete } from "../shell/useDeferredDelete";
import {
countRequests, destinations,
duplicate, insertAt,
locate, newCollection,
newFolder,
removeImported,
remove,
removeWithRestore,
rename,
requestDiffers,
requestNode,
setExampleResponse,
type Collection,
type Destination,
type RequestExample,
type SampleResponse,
type SentSample
} from "../../lib/collections";
import { newRequest } from "../../lib/defaults";
import { sentWhen } from "../../lib/earlierSends";
import { cleanHistory, historyLabel, historyOutcome, responseNotKept } from "../../lib/history";
import { looksLikeCurl, parseCurl, type CurlCommand, type CurlNote } from "../../lib/curlImport";
import { matchVariables, type VarSwap } from "../../lib/curlVariables";
import { captureRunEnvironment, type RunEnvironment } from "../../lib/runEnvironment";
import { environmentVars, type Environment } from "../../lib/environments";
import { useActiveEnvironmentId } from "../../lib/activeEnvironment";
import { useEnvironments } from "../useEnvironments";
import { setPendingWrites } from "../../lib/pendingWrites";
import { sendItem, sendJob, type SendAnswer } from "../../lib/runs/jobs/send";
import { onRunSaved, running, runSaved, subscribe as subscribeRuns, watch } from "../../lib/runs/registry";
import { onRunsRemoved } from "../../lib/runs/runStore";
import { startRun } from "../../lib/runs/startRun";
import { clearSends, getSend, listSends, MAX_HISTORY, moveHistory, publishRecentSends, saveSend } from "../../lib/sendStore";
import { prepareRequest } from "../../lib/request";
import { HISTORY_KEY, redactForStorage } from "../../lib/redactStorage";
import type { Vars } from "../../lib/template";
import type { ScriptOutput } from "../../lib/testing/types";
import type { RunSummary } from "../../lib/run";
import { listRuns } from "../../lib/runStore";
import { deletedNotice, notDeletedNotice, savedAgainNotice } from "../../lib/library/deleted";
import { settleLinks, undoOfDelete } from "../../lib/library/links";
import { libraryStore, openProjectOf, updateList, useLibrary } from "../../lib/library/libraryStore";
import { rowsAmong } from "../../lib/sheet/sheetStore";
import { formatUsedBySummary, idsRemovedBy, usedBy, usedByAny, type RequestUses } from "../../lib/library/usedBy";
import {
activate,
applyCurl,
closeKept,
closeOthersKeepingUnsaved,
closeSaved,
closeTab,
curlPlan,
discardTab,
displayOrder,
dropGoneItems,
isRequestTab,
openItemTab,
bringBackItem,
requestTabs,
setPlace,
type ItemKind,
type ItemPlace,
type ItemTab,
type OpenTab,
loadTabs,
mergeCurl,
newTab,
openSnapshot, planSnapshotOpen,
releaseSavedSnapshots,
reopenClosed,
restoreTabs, openInTab,
promote,
goToTab,
savedVersionOf,
fitTabs,
tabHasWork,
stepTab,
tabShortcut,
type CurlTarget,
type SnapshotKey, updateTabDef, type TabsState
} from "../../lib/library/tabs";
import { exampleChoice, followSample, restoredSends, runtimesAfterRestore, staleSample, undoLoad, type ExampleChoice } from "../../lib/requestWiring";
import { PendingSaves, recordSave, saveFailureMessage, type SaveAttempt, type SaveFailures, type SaveStore, type SaveTarget } from "../../lib/saveStatus";
import { planInsert, planRemoveSample, planSave, planSetSample, planUndoSave, removeSampleKey, sampleKey, saveKey, storedVersion, holds, tabAfterUndoSave } from "../../lib/requestSaves";
import { SCRIPT_VARS_KEY, scriptValues } from "../../lib/scriptValues";
import { load, save } from "../../lib/storage";
import type { ProductionAsk } from "../../lib/productionGuard";
import type { RequestTarget } from "../../lib/requestSummary";
import "../panelsSidebarMotion.css";
import type { HistoryEntry, RequestDef, SendOutcome } from "../../lib/types";

import { adoptSections, findItem, forgetSections, hasItem, isBatchRunning, isTabBusy as isBusy, isTabUnsaved, onPlace, placeOf, restorePlaces, tabHomes, tabName } from "../../lib/library/openTabs";
import { dirtyTools, isToolDirty, toolViews } from "../../lib/tools/toolView";
import { rowKey, rowsAbove, rowsOf } from "../../lib/library/libraryTree";
import { expand, reveal, setRenaming, startTree, storeTree, useTreeView } from "../../lib/library/treeView";
/** What a cURL import did to a tab, kept in memory (not saved) so the banner can offer Undo. */
export interface CurlBannerState {
  /** The tab's request before, or null when the import created the tab. */
  before: RequestDef | null;
  /** The request with literal values, and with {{variables}} (null when nothing matched). The banner shows while the tab still holds one of these exact objects. */
  literal: RequestDef;
  withVars: RequestDef | null;
  swaps: VarSwap[];
  envName: string;
  notes: CurlNote[];
  summary: string;
  /** Set when the import also saved the request: Undo removes it again (and the collection, if the import made one and nothing was added to it). */
  saved?: { requestId: string; collectionId?: string };
}

export interface CurlDialogState {
  text: string;
  openIn: "new" | "active";
  dest: Destination | null;
  saveTicked: boolean;
}

const TABS_KEY = "rest-runner.tabs";
/** Single working copy kept before tabs existed; read once to migrate into the first tab, never written. */
const LEGACY_DRAFT_KEY = "rest-runner.draft";
/** Variables set by request scripts (rr.vars.set), kept between sends. */

/** "auto": the rows when the request has some, and otherwise its response. */
type LowerPane = "auto" | "response" | "rows";
type CompactPane = "request" | "response";

/** What belongs to one open request but is not saved: its response and what is on screen. */
export interface TabRuntime {
  productionAsk?: ProductionAsk & { target: RequestTarget; environment: Environment | null; def: RequestDef };
  /** The saved run on screen in place of the request. */
  openRun: string | null;
  outcome: SendOutcome | null;
  scriptRun: { pre?: ScriptOutput; post?: ScriptOutput } | null;
  /** Script variables right after the send shown, for the Scripts tab. Missing for samples and history. */
  scriptVarsAfter?: Vars;
  outcomeIsSample: boolean;
  sampleLabel?: string;
  /** The request as typed that got the live `outcome`, so an example can pair the two. */
  sentDef?: RequestDef;
  shownHistoryId: string | null;
  /** The earlier send on screen has only its status. */
  responseNotKept?: boolean;
  runEnvironment?: RunEnvironment;
  pane: LowerPane;
  /** Which pane this tab shows where only one fits. */
  compactPane: CompactPane;
}

export const INITIAL_RUNTIME: TabRuntime = {
  openRun: null,
  outcome: null,
  scriptRun: null,
  outcomeIsSample: false,
  sampleLabel: undefined,
  shownHistoryId: null,
  pane: "auto",
  compactPane: "request",
};

function readTabs(): TabsState {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(TABS_KEY);
  } catch {
    /* storage unavailable: start fresh */
  }
  const tabs = loadTabs(raw, load<unknown>(LEGACY_DRAFT_KEY, null));
  const now = dropGoneItems(raw === null || /"v":1\b/.test(raw) ? adoptSections(tabs) : tabs, hasItem);
  restorePlaces(now.tabs);
  return now;
}

/** Always the latest collections, for handlers that run after the render that made them. */
export const latestCollections = () => libraryStore.get().collections;
export const setCollections = (change: (collections: Collection[]) => Collection[]) => updateList("collections", change);

/** The response half of a tab's runtime. */
function shownResponse({ outcome, scriptRun, scriptVarsAfter, outcomeIsSample, sampleLabel, sentDef, shownHistoryId, runEnvironment }: TabRuntime) {
  return { outcome, scriptRun, scriptVarsAfter, outcomeIsSample, sampleLabel, sentDef, shownHistoryId, runEnvironment };
}

/** A history entry on screen, as a read-only sample. */
function shownSend(h: HistoryEntry): Partial<TabRuntime> {
  return {
    shownHistoryId: h.id,
    runEnvironment: { environmentName: h.environmentName, environmentDetails: h.environmentDetails },
    outcome: historyOutcome(h),
    scriptRun: h.preScript || h.postScript ? { pre: h.preScript, post: h.postScript } : null,
    scriptVarsAfter: undefined,
    outcomeIsSample: true,
    sampleLabel: historyLabel(h),
    responseNotKept: responseNotKept(h),
  };
}

/** The live response with the request that got it, or null when the tab shows a sample, an error or nothing. */
export function sentSample({ outcome, outcomeIsSample, sentDef }: TabRuntime): SentSample | null {
  return outcome?.ok && !outcomeIsSample && sentDef ? { def: sentDef, response: outcome.response } : null;
}

const tabCount = (n: number) => `${n} ${n === 1 ? "tab" : "tabs"}`;
const removedIds = (before: TabsState, after: TabsState) => before.tabs.filter((t) => !after.tabs.some((x) => x.id === t.id)).map((t) => t.id);

/** What the tree asks to be done to a collection or something in it. */
export type TreeAction =
  | { type: "new-request"; dest: Destination }
  | { type: "new-folder"; dest: Destination }
  | { type: "add-example"; requestId: string }
  | { type: "rename"; id: string; name: string }
  | { type: "duplicate"; id: string }
  | { type: "move"; id: string }
  | { type: "delete"; id: string; label: string };

export type RequestDialog =
  | { type: "save"; tabId: string; def: RequestDef; dest: Destination | null }
  | { type: "move"; id: string; name: string }
  /** Deleting something flows or tools use: asks first, in the same words as the save bar. */
  | { type: "delete-used"; action: Extract<TreeAction, { type: "delete" }>; uses: RequestUses; rows: number }
  | { type: "delete-many"; action: Extract<TreeAction, { type: "delete" }>; kind: "folder" | "collection"; count: number }
  | { type: "example"; requestId: string; requestName: string; exampleName: string; base: RequestDef; choice: ExampleChoice };

export function sampleOutcome(example: RequestExample, response: SampleResponse, envVars: Record<string, string>): SendOutcome {
  return {
    ok: true,
    request: prepareRequest(example.request, envVars),
    response: { ...response, sizeBytes: new TextEncoder().encode(response.body).length, durationMs: 0 },
    sentAt: "",
  };
}

/**
 * The open tabs, and for the requests among them their edits, sends, history and saves. It takes tab ids and draws nothing, so everything
 * goes on while another tab or page is open.
 */
export function useRequests({ active }: { /** False while keys belong to something else. */ active: boolean }) {
  const [tabs, setTabs] = useState<TabsState>(readTabs);
  /** Always the latest tabs, so handlers can read the result of the change they just made. */
  const tabsRef = useRef(tabs);
  /** The newest sends. Those of this session are whole, the others as the store lists them. */
  const [history, setHistory] = useState<HistoryEntry[]>(() => cleanHistory(load<unknown>(HISTORY_KEY, [])));
  // Quick open lists them.
  useEffect(() => publishRecentSends(history), [history]);
  // After a restart each open tab shows its last send again, from the history, instead of an empty response.
  const [runtime, setRuntime] = useState<Record<string, TabRuntime>>(() =>
    Object.fromEntries(
      Object.entries(restoredSends(requestTabs(tabs), history)).map(([tabId, h]) => [tabId, { ...INITIAL_RUNTIME, ...shownSend(h), sampleLabel: historyLabel(h).replace(/^Sent /, "Last sent ") }]),
    ),
  );
  /** Always the latest runtime, for toast actions that run long after the render that made them. */
  const runtimeRef = useRef(runtime);
  runtimeRef.current = runtime;
  /** Sends that are not in the store yet, by id, and whether saving one failed. */
  const unsavedSends = useRef(new Map<string, { entry: HistoryEntry; context?: SendAnswer["context"]; failed?: true }>());
  const scriptVars = useSyncExternalStore(scriptValues.subscribe, scriptValues.get);
  const changeScriptVar = scriptValues.change;
  const [runs, setRuns] = useState<RunSummary[]>([]);
  const collections = useLibrary("collections");
  const [saveFailures, setSaveFailures] = useState<SaveFailures>([]);
  const tabsNotStored = saveFailures.includes("tabs");
  useEffect(() => {
    if (!tabsNotStored) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [tabsNotStored]);
  const [pendingSaves] = useState(() => new PendingSaves());
  const [hasPendingSaves, setHasPendingSaves] = useState(false);
  const attemptSave = (key: string, save: (latest: Collection[], seen?: string) => SaveAttempt, target?: SaveTarget) => {
    pendingSaves.attempt(key, (seen) => save(latestCollections(), seen), target);
    setHasPendingSaves(pendingSaves.hasPending);
  };
  const cancelSave = (key: string) => {
    pendingSaves.cancel(key);
    setHasPendingSaves(pendingSaves.hasPending);
  };
  useState(() => startTree(collections));
  const [dialog, showDialog] = useState<RequestDialog | null>(null);
  const setDialog = (next: RequestDialog | null) => {
    cancelSave("dialog");
    showDialog(next);
  };
  const { environments, setEnvironments, storeEnvironments } = useEnvironments();
  const activeEnvId = useActiveEnvironmentId();
  const toast = useToast();
  const notify = useCallback((message: string) => toast.show({ message }), [toast]);
  const notSaved = (name: string, why: string) => notify(`"${name}" was not saved: ${why}.`);
  /** The request a save of `name` writes over, so that a Retry never puts it over a newer copy. */
  const saveTarget = (id: string, name: string): SaveTarget => ({
    id,
    version: () => storedVersion(latestCollections(), id),
    lost: () => notSaved(name, "it was changed or deleted since"),
  });
  const certificateList = useCertificates();
  const [curlBanners, setCurlBanners] = useState<Record<string, CurlBannerState>>({});
  const [curlDialog, showCurlDialog] = useState<CurlDialogState | null>(null);
  const setCurlDialog = (next: CurlDialogState | null) => {
    cancelSave("curl");
    showCurlDialog(next);
  };
  const [leavingTool, setLeavingTool] = useState<{ toolId: string; go: () => void } | null>(null);
  const applyTabs = useCallback((change: (s: TabsState) => TabsState): TabsState => {
    const next = change(tabsRef.current);
    if (next !== tabsRef.current) {
      tabsRef.current = next;
      setTabs(next);
    }
    return next;
  }, []);
  /**
   * A patch that names the lower pane puts something in it (a send, a saved response, rows), so a window with room for one pane
   * turns to it. A response arriving later names no pane, so it leaves the user where they are.
   */
  const patchRuntime = useCallback(
    (id: string, p: Partial<TabRuntime>) =>
      setRuntime((r) => ({ ...r, [id]: { ...(r[id] ?? INITIAL_RUNTIME), ...(p.pane ? { compactPane: "response" as const } : {}), ...p } })),
    [],
  );
  /** The tab's request is what the user asked for. `edit`: its fields, also when it shows rows. */
  const showRequest = useCallback(
    (id: string, edit = false) => patchRuntime(id, { ...(edit ? { pane: "response" as const } : {}), compactPane: "request" }),
    [patchRuntime],
  );

  /** Leaves the saved run a tab shows for its request. */
  const leaveRun = (tabId = tabsRef.current.activeId) => {
    if (runtimeRef.current[tabId]?.openRun) patchRuntime(tabId, { openRun: null });
  };
  const requestTab = (id: string) => requestTabs(tabsRef.current).find((t) => t.id === id);
  /** The request on screen, if it is one. */
  const activeDef = () => requestTab(tabsRef.current.activeId)?.def;
  const orderOf = (s: TabsState) => displayOrder(s.tabs, tabHomes());
  const activeEnv = environments.find((e) => e.id === activeEnvId) ?? null;
  const envVars = useMemo(() => environmentVars(activeEnv), [activeEnv]);
  /** What placeholders resolve against: environment, then variables scripts have set. */
  const sendVars = useMemo(() => ({ ...envVars, ...scriptVars }), [envVars, scriptVars]);
  const recordStore = useCallback((store: SaveStore, ok: boolean) => {
    setSaveFailures((f) => recordSave(f, store, ok));
  }, []);
  const sendSaved = (entry: HistoryEntry, ok: boolean) => {
    // Cleared while it was being saved.
    if (!unsavedSends.current.has(entry.id)) return;
    if (ok) unsavedSends.current.delete(entry.id);
    else unsavedSends.current.set(entry.id, { entry, context: unsavedSends.current.get(entry.id)?.context, failed: true });
    recordStore("history", ![...unsavedSends.current.values()].some((w) => w.failed));
  };
  const keepSend = (entry: HistoryEntry, context?: SendAnswer["context"]) => {
    unsavedSends.current.set(entry.id, { entry, context });
    void saveSend(entry, context).then(() => true, () => false).then((ok) => {
      sendSaved(entry, ok);
      if (ok) runSaved("send");
    });
  };
  /** The open tabs go first. A closed draft that has no room stays reopenable while the app is open, and the notice says so. */
  const storeTabs = () => {
    const { stored, leftOut } = fitTabs(tabsRef.current, (value) => save(TABS_KEY, value));
    if (stored) forgetSections();
    const closedStored = !stored || leftOut.length === 0;
    recordStore("tabs", stored);
    recordStore("closedTabs", closedStored);
    return { stored, closedStored };
  };
  /** How each store is written from the current state; the effects below and Retry both use these. */
  const writers: Record<SaveStore, () => boolean> = {
    collections: () => libraryStore.store("collections"),
    tabs: () => storeTabs().stored,
    closedTabs: () => storeTabs().closedStored,
    // Saving takes a moment. When it worked, the notice goes away then.
    history: () => {
      for (const { entry, context } of unsavedSends.current.values()) keepSend(entry, context);
      return unsavedSends.current.size === 0;
    },
    scriptVars: () => save(SCRIPT_VARS_KEY, scriptVars),
    environments: () => storeEnvironments(),
  };
  const write = (store: SaveStore) => {
    const ok = writers[store]();
    recordStore(store, ok);
    return ok;
  };
  /** For explicit saves: the collections change on screen only once storage has taken them. `next` is planned from the latest ones, in one go. */
  const commitCollections = (next: Collection[]): boolean => libraryStore.update((now) => ({ ...now, collections: next }), { onlyIfStored: true }).stored;

  useEffect(() => {
    write("collections");
    // Collections may have taken the room of closed drafts.
    if (tabsRef.current.closed.some((t) => t.unsaved && isRequestTab(t))) write("tabs");
    applyTabs((s) => releaseSavedSnapshots(s, collections));
  }, [collections]);
  const { expanded } = useTreeView();
  useEffect(() => {
    storeTree(collections);
  }, [expanded, collections]);
  useEffect(() => {
    write("environments");
  }, [environments]);
  useEffect(() => {
    write("scriptVars");
  }, [scriptVars]);

  const dirtyToolIds = useSyncExternalStore(toolViews.subscribe, () => dirtyTools().join("\n"));
  const dirtyIds = useMemo(() => new Set(tabs.tabs.filter((t) => isTabUnsaved(t, collections)).map((t) => t.id)), [tabs.tabs, collections, dirtyToolIds]);
  const busyItems = useSyncExternalStore(subscribeRuns, () => running().map((r) => r.item).join("\n"));
  const busyIds = useMemo(() => new Set(tabs.tabs.filter((t) => isBusy(t)).map((t) => t.id)), [tabs.tabs, busyItems]);

  const activateTab = (id: string) => {
    applyTabs((s) => activate(s, id));
    leaveRun();
  };
  const openNewTab = () => {
    applyTabs(newTab);
    leaveRun();
    // Ready to type: the new tab's URL box takes focus once it has rendered.
    window.setTimeout(() => document.querySelector<HTMLElement>(".library-main .url-input")?.focus(), 0);
  };
  const hasWork = (t: OpenTab) => (isRequestTab(t) ? tabHasWork(t, latestCollections(), isBusy(t)) : isBusy(t) || isTabUnsaved(t, []));
  const isUnsaved = (t: OpenTab) => isTabUnsaved(t, latestCollections());
  const mayReplaceBlank = (t: OpenTab) => isRequestTab(t) && !savedVersionOf(t.def, latestCollections()) && !runtimeRef.current[t.id]?.outcome;
  /** Runs `go` now, or after the person said what becomes of the edits of a tool. */
  const guardTool = (t: { kind: ItemKind; itemId: string }, go: () => void) => {
    if (t.kind === "tool" && isToolDirty(t.itemId)) setLeavingTool({ toolId: t.itemId, go });
    else go();
  };
  /** Shows a suite, flow or tool in its tab: a preview (single click) unless `permanent`. */
  const openItem = (kind: ItemKind, itemId: string, { permanent = true, ...place }: ItemPlace & { permanent?: boolean } = {}) =>
    void applyTabs((s) => openItemTab(s, kind, itemId, { preview: !permanent, hasWork, mayReplaceBlank, ...place }));
  /** Undo of a delete opens the item's tab again, where and how it was. */
  const bringBack = (was: ItemTab, onScreen: boolean) => void applyTabs((s) => bringBackItem(s, was, onScreen, mayReplaceBlank));
  const patchPlace = (tabId: string, place: ItemPlace) => applyTabs((s) => setPlace(s, tabId, place));
  /** Closes a tab. Unsaved changes of a request are not asked about: the toast offers Undo instead. A tool asks. */
  const closeTabById = (id: string) => {
    const t = tabsRef.current.tabs.find((x) => x.id === id);
    if (!t) return;
    if (t.pinned) {
      notify(`Unpin ${tabName(t)} to close it.`);
      return;
    }
    if (!isRequestTab(t)) {
      guardTool(t, () => {
        applyTabs((s) => closeTab(s, id, orderOf(s), isUnsaved));
        if (isBusy(t)) toast.show({ message: `${tabName(t)} goes on running`, action: { label: "Show", onAction: () => openItem(t.kind, t.itemId) } });
      });
      return;
    }
    const goesOn = isBatchRunning(t);
    const dirty = isUnsaved(t);
    applyTabs((s) => closeTab(s, id, orderOf(s), isUnsaved));
    if (dirty) toast.show({
      message: `Closed ${tabName(t)} with unsaved changes${goesOn ? ". Its rows are still being sent." : ""}`,
      onUndo: () => applyTabs((s) => reopenClosed(s, id, t.def)),
    });
    else if (goesOn) toast.show({ message: `Rows of ${tabName(t)} are still being sent`, action: { label: "Show", onAction: () => applyTabs((s) => reopenClosed(s, id)) } });
  };
  /** Applies a bulk close and returns the ids it removed with the way to put them back. */
  const bulkClose = (change: (s: TabsState) => TabsState) => {
    const before = tabsRef.current;
    const beforeRuntime = runtimeRef.current;
    const gone = removedIds(before, applyTabs(change));
    const unsaved = before.tabs.filter((t) => gone.includes(t.id) && isUnsaved(t)).length;
    const restore = () => {
      applyTabs((s) => restoreTabs(s, before, gone));
      setRuntime((r) => runtimesAfterRestore(r, beforeRuntime, gone));
    };
    return { gone, unsaved, restore };
  };
  const closeOtherTabs = (id: string) => {
    const { state, kept } = closeOthersKeepingUnsaved(tabsRef.current, id, isUnsaved, isBusy);
    const first = bulkClose(() => state);
    const onUndo = first.gone.length > 0 ? first.restore : undefined;
    if (kept.ids.length === 0) {
      if (onUndo) toast.show({ message: `Closed ${tabCount(first.gone.length)}`, onUndo });
      return;
    }
    toast.show({
      message: `Kept ${tabCount(kept.ids.length)} with unsaved changes`,
      onUndo,
      action: {
        label: "Close anyway",
        onAction: () => {
          const second = bulkClose((s) => closeKept(s, kept, isUnsaved, isBusy));
          if (second.gone.length === 0) {
            if (onUndo) toast.show({ message: `Closed ${tabCount(first.gone.length)}`, onUndo });
            return;
          }
          toast.show({
            message: second.unsaved > 0 ? `Closed ${tabCount(second.unsaved)} with unsaved changes` : `Closed ${tabCount(second.gone.length)}`,
            // Both steps, the later one first: it holds any edits made between them.
            onUndo: () => {
              second.restore();
              first.restore();
            },
          });
        },
      },
    });
  };
  const closeSavedTabs = () => {
    const { gone, restore } = bulkClose((s) => closeSaved(s, isUnsaved, orderOf(s), isBusy));
    if (gone.length > 0) toast.show({ message: `Closed ${tabCount(gone.length)}`, onUndo: restore });
  };
  const reopenLast = () => applyTabs((s) => reopenClosed(s));

  /** A command's request, with the active environment's variables swapped in when asked and when anything matched. */
  const curlVersions = (command: CurlCommand, useVars: boolean) => {
    const swapped = activeEnv && useVars ? matchVariables(command.def, activeEnv.vars) : { def: command.def, swaps: [] as VarSwap[] };
    return { literal: command.def, withVars: swapped.swaps.length > 0 ? swapped.def : null, swaps: swapped.swaps };
  };

  /** Works out where a command goes and what the tabs would hold, without changing anything yet. */
  const planCurl = (command: CurlCommand, target: CurlTarget, useVars = true) => {
    const versions = curlVersions(command, useVars);
    const current = tabsRef.current;
    const active = requestTab(current.activeId);
    const plan = curlPlan(current, active && isBusy(active) ? "new" : target, (t) => hasWork(t) || (isRequestTab(t) && !!savedVersionOf(t.def, latestCollections())));
    const base = requestTab(plan.tabId)?.def;
    const literal = mergeCurl(plan, base, versions.literal);
    const withVars = versions.withVars ? mergeCurl(plan, base, versions.withVars) : null;
    const placed = applyCurl(tabsRef.current, plan, withVars ?? literal);
    return { placed, literal, withVars, swaps: versions.swaps };
  };
  /** Puts a command in a tab where `target` says. */
  const placeCurl = (command: CurlCommand, target: CurlTarget, useVars = true) => {
    const planned = planCurl(command, target, useVars);
    applyTabs(() => planned.placed.state);
    showRequest(planned.placed.tabId);
    leaveRun();
    return planned;
  };

  /** Opens the Import from cURL dialog. */
  const openCurlDialog = (over: Partial<CurlDialogState> = {}) => setCurlDialog({ text: "", openIn: "new", dest: null, saveTicked: false, ...over });
  /** The folder or collection the open request is saved in, to pre-fill Save to. */
  const activeDest = (): Destination | null => {
    const located = locate(latestCollections(), activeDef()?.id ?? "");
    return located?.kind === "request" || located?.kind === "example" ? { collectionId: located.collection.id, folderId: located.path[located.path.length - 1]?.id ?? null } : null;
  };

  /**
   * Turns pasted curl text into a request: it fills the active tab when that is blank, else opens a new one.
   * Several commands open the dialog. Returns false when nothing was imported (the caller then lets the text through as it was).
   */
  const importCurl = (text: string, target: CurlTarget = "auto"): boolean => {
    const parsed = parseCurl(text, { certificates: certificateList });
    if (!parsed.ok) {
      notify(parsed.error);
      return false;
    }
    const good = parsed.commands.filter((c): c is CurlCommand => c.ok);
    if (good.length === 0) {
      const bad = parsed.commands[0];
      notify(bad.ok ? "Nothing to import." : bad.error);
      return false;
    }
    if (parsed.commands.length > 1) {
      openCurlDialog({ text });
      return true;
    }
    const command = good[0];
    const { placed, literal, withVars, swaps } = placeCurl(command, target);
    setCurlBanners((b) => ({
      ...b,
      [placed.tabId]: { before: placed.before, literal, withVars, swaps, envName: activeEnv?.name ?? "", notes: command.notes, summary: command.summary },
    }));
    return true;
  };

  /** Create in the dialog: one request becomes a tab (with the banner) and maybe a saved request; several become tabs or a folder. */
  const createFromCurl = (choice: CurlImportChoice) => {
    const { commands, useVars } = choice;
    if (commands.length === 1) {
      const command = commands[0];
      const { placed, literal, withVars, swaps } = planCurl(command, choice.save ? "new" : choice.openIn, useVars);
      const requested = placed.state.tabs.find((t) => t.id === placed.tabId)!.def!;
      const saveChoice = choice.save;
      const complete = (latest: Collection[]): SaveAttempt => {
        let saved: CurlBannerState["saved"];
        if (saveChoice) {
          const plan = planInsert(latest, saveChoice, [requestNode(structuredClone(requested))]);
          if ("gone" in plan) {
            notSaved(requested.name, plan.gone);
            return "gone";
          }
          if (!commitCollections(plan.next)) return "refused";
          const { dest } = plan;
          expand(...rowsOf(dest));
          saved = { requestId: requested.id, collectionId: "newCollection" in saveChoice ? dest.collectionId : undefined };
          notify(`Saved "${requested.name}".`);
        }
        const imported = saveChoice ? applyCurl(tabsRef.current, { mode: "new", tabId: "" }, requested) : placed;
        setCurlDialog(null);
        applyTabs(() => imported.state);
        showRequest(imported.tabId);
        leaveRun();
        setCurlBanners((b) => ({
          ...b,
          [imported.tabId]: {
            before: imported.before, literal, withVars, swaps, envName: activeEnv?.name ?? "",
            notes: command.notes, summary: command.summary, saved,
          },
        }));
        return "saved";
      };
      if (saveChoice) attemptSave("curl", complete);
      else complete(latestCollections());
      return;
    }
    if (choice.place === "tabs") {
      setCurlDialog(null);
      const ids = commands.map((c) => placeCurl(c, "new", useVars).placed.tabId);
      toast.show({
        message: `Opened ${ids.length} requests from cURL`,
        onUndo: () => ids.forEach((id) => applyTabs((s) => discardTab(s, id, orderOf(s)))),
      });
      return;
    }
    const defs = commands.map((c) => {
      const v = curlVersions(c, useVars);
      return v.withVars ?? v.literal;
    });
    const folder = choice.folderName !== "" ? newFolder(choice.folderName) : null;
    const nodes = defs.map((d) => requestNode(d));
    attemptSave("curl", (latest) => {
      const plan = planInsert(latest, choice.destination, folder ? [{ ...folder, items: nodes }] : nodes);
      if ("gone" in plan) {
        notify(`${defs.length} requests from cURL, starting with "${defs[0].name}", were not saved: ${plan.gone}.`);
        return "gone";
      }
      const { next, dest } = plan;
      if (!commitCollections(next)) return "refused";
      setCurlDialog(null);
      expand(...rowsOf(dest), ...(folder ? [rowKey("folder", folder.id)] : []));
      showRequest(applyTabs((s) => openInTab(s, defs[0], { preview: false })).activeId);
      leaveRun();
      const place = [destinations(next).find((d) => d.dest.collectionId === dest.collectionId && d.dest.folderId === dest.folderId)?.label.replace(/ \/ /g, " › ") ?? "", folder?.name]
        .filter(Boolean)
        .join(" › ");
      const ids = defs.map((d) => d.id);
      toast.show({
        message: `Saved ${defs.length} requests to ${place}`,
        onUndo: () => {
          const made = [...(folder ? [folder.id] : []), ...("newCollection" in choice.destination ? [dest.collectionId] : [])];
          setCollections((c) => removeImported(c, ids, made));
          applyTabs((s) => requestTabs(s).filter((t) => ids.includes(t.def.id)).reduce((acc, t) => discardTab(acc, t.id, orderOf(acc)), s));
        },
      });
      return "saved";
    });
  };
  const dropCurlBanner = (tabId: string) =>
    setCurlBanners((b) => {
      const { [tabId]: _gone, ...rest } = b;
      return rest;
    });
  const undoCurl = (tabId: string) => {
    const b = curlBanners[tabId];
    if (!b) return;
    if (b.before) applyTabs((s) => updateTabDef(s, tabId, () => b.before!));
    else applyTabs((s) => discardTab(s, tabId, orderOf(s)));
    if (b.saved) {
      const { requestId, collectionId } = b.saved;
      setCollections((c) => removeImported(c, [requestId], collectionId ? [collectionId] : []));
    }
    dropCurlBanner(tabId);
  };

  /** Pasting a curl command with focus outside any text field opens it as a request. */
  const handlePaste = useRef((_e: ClipboardEvent): void => {});
  handlePaste.current = (e) => {
    // A field's own handler may have taken the paste already (and re-rendered, moving focus off the field).
    if (e.defaultPrevented || (e.target instanceof HTMLElement && (e.target.isContentEditable || e.target.matches("input, textarea, select")))) return;
    if (!active || dialog !== null || document.querySelector('[role="dialog"]')) return;
    const el = document.activeElement;
    if (el instanceof HTMLElement && (el.isContentEditable || el.matches("input, textarea, select"))) return;
    const text = e.clipboardData?.getData("text") ?? "";
    if (looksLikeCurl(text) && importCurl(text)) e.preventDefault();
  };
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => handlePaste.current(e);
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, []);
  const revealTab = (id: string) => {
    const t = tabsRef.current.tabs.find((x) => x.id === id);
    if (!t) return;
    activateTab(id);
    if (!isRequestTab(t)) {
      const projectId = findItem(t.kind, t.itemId)?.projectId;
      if (projectId) expand(rowKey("project", projectId));
      reveal(rowKey(t.kind, t.itemId));
      return;
    }
    const found = locate(collections, t.def.id);
    if (found?.kind === "request" || found?.kind === "example") {
      expand(...rowsAbove(found));
      reveal(rowKey(found.kind, t.def.id));
    } else notify(`${tabName(t)} is not saved in a collection yet.`);
  };

  /** Kept in a ref so the one keydown listener always sees the current tabs. Returns true when the key was a tab command. */
  const handleTabKey = useRef((_e: KeyboardEvent): boolean => false);
  handleTabKey.current = (e) => {
    const key = tabShortcut(e);
    if (!key) return false;
    e.preventDefault();
    const order = orderOf(tabsRef.current);
    if (key.type === "new") openNewTab();
    else if (key.type === "close") closeTabById(tabsRef.current.activeId);
    else if (key.type === "reopen") reopenLast();
    else {
      applyTabs((s) => (key.type === "goto" ? goToTab(s, order, key.n) : stepTab(s, order, key.type === "next" ? 1 : -1)));
      leaveRun();
    }
    return true;
  };

  /** Reads the list of sends again. One that is not in the store stays. */
  const refreshSends = useCallback(async () => {
    const stored = await listSends();
    const have = new Set(stored.map((h) => h.id));
    setHistory((h) => [...h.filter((e) => unsavedSends.current.has(e.id) && !have.has(e.id)), ...stored].sort((a, b) => b.sentAt.localeCompare(a.sentAt)).slice(0, MAX_HISTORY));
    return stored;
  }, []);
  useEffect(() => {
    void (async () => {
      // Those of an earlier version are on screen already, and stay there if they can not be moved.
      await moveHistory().catch(() => {
        history.forEach((entry) => unsavedSends.current.set(entry.id, { entry }));
        notify("Could not move history to saved runs. The app will try again next time it opens.");
      });
      const stored = await refreshSends();
      for (const [tabId, row] of Object.entries(restoredSends(requestTabs(tabsRef.current), stored))) {
        const h = await getSend(row.id);
        // A tab that shows or does something by now keeps that.
        if (h && !runtimeRef.current[tabId]?.outcome && !watch(sendItem(tabId))) patchRuntime(tabId, { ...shownSend(h), sampleLabel: historyLabel(h).replace(/^Sent /, "Last sent ") });
      }
    })().catch(() => {});
    const again = () => void refreshSends().catch(() => {});
    const offs = [onRunSaved((kind) => kind === "send" && again()), onRunsRemoved(again)];
    return () => offs.forEach((off) => off());
  }, [refreshSends]);
  const refreshRuns = useCallback(() => {
    listRuns()
      .then(setRuns)
      .catch(() => setRuns([]));
  }, []);
  useEffect(() => {
    refreshRuns();
    return onRunSaved((kind) => kind === "csv" && refreshRuns());
  }, [refreshRuns]);
  const runDelete = useDeferredDelete(refreshRuns);
  /** The same list between renders, so Where this request is used does not index it at each key press. */
  const shownRuns = useMemo(() => runs.filter((r) => !runDelete.hidden.has(r.id)), [runs, runDelete.hidden]);

  useEffect(() => {
    write("tabs");
  }, [tabs]);
  // Only which tabs exist matters below, not their edits: keyed on the ids so typing in a request doesn't run it.
  const tabIdsKey = `${tabs.tabs.map((t) => t.id).join(",")}|${tabs.closed.map((t) => t.id).join(",")}`;
  useEffect(() => {
    // A tab that is gone (closed, or a preview replaced) stops its send and drops its response. Closed tabs keep theirs for Undo.
    const current = tabsRef.current;
    const open = new Set(current.tabs.map((t) => t.id));
    const keep = new Set([...open, ...current.closed.map((t) => t.id)]);
    setRuntime((r) => {
      const stale = Object.keys(r).filter((id) => !keep.has(id));
      const closedAsks = Object.keys(r).filter((id) => keep.has(id) && !open.has(id) && r[id].productionAsk);
      if (stale.length === 0 && closedAsks.length === 0) return r;
      const next = { ...r };
      for (const id of stale) delete next[id];
      for (const id of closedAsks) next[id] = { ...r[id], productionAsk: undefined };
      return next;
    });
  }, [tabIdsKey]);

  // An item that is gone takes its tab along; Undo opens it again. One that is edited or run is no longer a preview.
  useEffect(() => {
    let before = libraryStore.get();
    const settle = () => {
      const now = libraryStore.get();
      const was = before;
      before = now;
      if (now.suites === was.suites && now.flows === was.flows && now.tools === was.tools) return;
      applyTabs((s) => {
        const edited = s.tabs.find((t) => !isRequestTab(t) && t.preview && findItem(t.kind, t.itemId, now) !== findItem(t.kind, t.itemId, was));
        return dropGoneItems(edited ? promote(s, edited.id) : s, hasItem, orderOf(s));
      });
    };
    const keep = () => applyTabs((s) => {
      const preview = s.tabs.find((t) => t.preview && !isRequestTab(t) && hasWork(t));
      return preview ? promote(s, preview.id) : s;
    });
    const place = () => applyTabs((s) => s.tabs.reduce((acc, t) => (isRequestTab(t) ? acc : setPlace(acc, t.id, placeOf(t))), s));
    const offs = [libraryStore.subscribe(settle), subscribeRuns(keep), toolViews.subscribe(keep), onPlace(place)];
    return () => offs.forEach((off) => off());
  }, []);

  /** Send, after asking first when the active environment is flagged production (and the setting is on). */
  const send = (tabId: string, ask: (question: ProductionAsk | null) => void, own?: { row: Vars; unsaved: string[] }) => {
    const def = requestTab(tabId)?.def;
    if (!def || def.url.trim() === "") return;
    // Everything below belongs to the tab the send started in, even if the user switches tabs meanwhile.
    if (watch(sendItem(tabId))?.running) return;
    const environment = captureRunEnvironment(activeEnv);
    const scriptsOf = scriptValues.forSend();
    const job = sendJob(tabId, def, activeEnv, {
      vars: scriptsOf.vars,
      ...own,
      onAnswer: ({ outcome, entry, context, vars, changes }: SendAnswer) => {
        scriptsOf.keep(changes);
        const scripts = entry.preScript || entry.postScript ? { pre: entry.preScript, post: entry.postScript } : null;
        const { tabs, closed } = tabsRef.current;
        if ([...tabs, ...closed].some((t) => t.id === tabId))
          patchRuntime(tabId, { runEnvironment: environment, scriptRun: scripts, scriptVarsAfter: scripts ? vars : undefined, outcome, outcomeIsSample: false, sampleLabel: undefined, sentDef: entry.def, shownHistoryId: entry.id });
        unsavedSends.current.set(entry.id, { entry, context });
        setHistory((h) => [entry, ...h].slice(0, MAX_HISTORY));
      },
      onSaved: sendSaved,
    });
    startRun(job, {
      ask: {
        env: activeEnv,
        what: "Send",
        show: (question) => {
          if (question) applyTabs((s) => promote(s, tabId));
          ask(question);
        },
      },
      onStarted: () => {
        applyTabs((s) => promote(s, tabId));
        // Your own row of a sheet shows its answer in the sheet.
        if (!own) patchRuntime(tabId, { pane: "response" });
      },
    });
  };

  /** Takes back the sample response a save left behind, unless it has been replaced since. */
  const removeSample = (exampleId: string, sample: SampleResponse) => attemptSave(removeSampleKey(exampleId), (latest) => {
    const plan = planRemoveSample(latest, exampleId, sample);
    if ("gone" in plan) return "gone";
    if (!commitCollections(plan.next)) return "refused";
    for (const t of requestTabs(tabsRef.current)) {
      const shown = runtimeRef.current[t.id];
      if (t.def.id === exampleId && shown?.outcomeIsSample && !shown.shownHistoryId) patchRuntime(t.id, { outcome: null, outcomeIsSample: false });
    }
    toast.show({ message: "Removed the sample response.", onUndo: () => setCollections((c) => setExampleResponse(c, exampleId, sample)) });
    return "saved";
  });

  /** Saves a tab's request or example where it already lives, with Undo that restores it for everything that uses it. */
  const saveTab = (tabId: string) => {
    const tab = requestTab(tabId);
    if (!tab) return;
    const copy = structuredClone(tab.def);
    const submitted = latestCollections();
    attemptSave(saveKey(copy.id), (latest) => {
      const plan = planSave(latest, submitted, copy);
      if ("gone" in plan) {
        if (plan.gone) notSaved(copy.name, plan.gone);
        return "gone";
      }
      const beforeFound = locate(latest, copy.id);
      const before = beforeFound?.kind === "request" ? structuredClone(beforeFound.node.request) : beforeFound?.kind === "example" ? structuredClone(beforeFound.example.request) : null;
      const afterFound = locate(plan.next, copy.id);
      const after = afterFound?.kind === "request" ? structuredClone(afterFound.node.request) : afterFound?.kind === "example" ? structuredClone(afterFound.example.request) : copy;
      const usedSummary = formatUsedBySummary(usedBy(libraryStore.get(), copy.id).counts);
      const stale = staleSample(latest, copy);
      if (!commitCollections(plan.next)) return "refused";
      const baseMessage = beforeFound?.kind === "request" ? `Saved "${copy.name}".` : `Saved example "${copy.name}".`;
      const message = usedSummary ? `${baseMessage} ${usedSummary}.` : baseMessage;
      const onUndo = before
        ? () => {
            const undoPlan = planUndoSave(latestCollections(), before, after);
            if ("gone" in undoPlan) {
              notify(`Undo did nothing: "${before.name || "Untitled request"}" ${undoPlan.gone}.`);
              return;
            }
            if (!commitCollections(undoPlan.next)) {
              notify(`Could not undo saving "${before.name || "Untitled request"}": local storage is full.`);
              return false;
            }
            applyTabs((s) => {
              const open = requestTabs(s).reduce(
                (acc, t) => (t.def.id === before.id && !t.loaded ? updateTabDef(acc, t.id, (cur) => tabAfterUndoSave(cur, after, undoPlan.restored)) : acc),
                s,
              );
              const closed = s.closed.map((t) => {
                if (!isRequestTab(t) || t.unsaved || t.loaded || t.def.id !== before.id) return t;
                const def = tabAfterUndoSave(t.def, after, undoPlan.restored);
                return def === t.def ? t : { ...t, def };
              });
              return closed.some((tab, i) => tab !== s.closed[i]) ? { ...open, closed } : open;
            });
          }
        : undefined;
      if (stale) {
        toast.show({
          message: `${message} Its sample response is from an earlier version of the request.`,
          action: { label: "Remove sample", onAction: () => removeSample(copy.id, stale) },
          onUndo,
        });
      } else toast.show({ message, onUndo });
      return "saved";
    }, { ...saveTarget(copy.id, copy.name), covered: () => holds(latestCollections(), copy) });
  };

  /** Saves a tab's request where it lives, or asks where to. */
  const saveOrAsk = (tabId: string) => {
    const def = requestTab(tabId)?.def;
    if (!def) return;
    const located = locate(latestCollections(), def.id);
    if (located?.kind === "request" || located?.kind === "example") saveTab(tabId);
    else {
      cancelSave(saveKey(def.id));
      setDialog({ type: "save", tabId, def, dest: null });
    }
  };

  /** Keeps the live response as the open example's sample, with the request that got it when that differs. */
  const setSample = (def: RequestDef, sample: SentSample) => {
    const { id, name } = def;
    const found = locate(latestCollections(), id);
    const notStored = (why: string) => notify(`The sample response of "${name}" was not saved: ${why}.`);
    // Its own key and no staleness: saving the request while this waits leaves it waiting.
    const target: SaveTarget = {
      ...saveTarget(id, name),
      lost: () => notStored("its changes were discarded"),
      outlives: true,
      withRequest: found?.kind === "example" && requestDiffers(found.example.request, sample.def),
    };
    // Masked now: a secret that is replaced later is no longer known. The open answer stays as it is.
    const kept = { ...sample, response: redactForStorage(sample.response) };
    attemptSave(sampleKey(id), (latest, seen) => {
      const before = locate(latest, id);
      const plan = planSetSample(latest, id, kept, seen);
      if ("gone" in plan) {
        notStored(plan.gone);
        return "gone";
      }
      if (!commitCollections(plan.next)) return "refused";
      const replaced = locate(plan.next, id);
      if (plan.withRequest && before?.kind === "example" && replaced?.kind === "example") {
        applyTabs((s) => requestTabs(s).reduce((acc, t) => t.def.id === id ? updateTabDef(acc, t.id, (d) => followSample(d, before.example.request, sample.def, replaced.example.request)) : acc, s));
      }
      notify(plan.withRequest ? "Saved the request as sent with its response as the sample." : "Saved the response as the sample.");
      return "saved";
    }, target);
  };

  /** Tries everything storage refused again. */
  const retrySaves = () => {
    const stored = saveFailures.map((store) => [store, write(store)] as const);
    pendingSaves.retry();
    setHasPendingSaves(pendingSaves.hasPending);
    // A closed draft without room is no reason to refuse other work.
    return stored.every(([store, ok]) => ok || store === "closedTabs") && !pendingSaves.hasPending;
  };
  const onRetry = () => void retrySaves();
  const retrySavesRef = useRef(retrySaves);
  retrySavesRef.current = retrySaves;
  useEffect(() => {
    setPendingWrites(() => retrySavesRef.current());
    return () => setPendingWrites(null);
  }, []);
  /**
   * Opens a request in a tab: a preview tab (single click) unless `permanent`. `load` replaces the working copy
   * of a tab that is already open (history, a saved run). Returns the tab and whether it starts with a clean slate.
   */
  const openTab = (d: RequestDef, o: { permanent?: boolean; load?: boolean } = {}) => {
    const before = tabsRef.current;
    const next = applyTabs((s) => openInTab(s, d, { preview: !o.permanent, load: o.load, hasWork, mayReplaceBlank }));
    const isNew = !before.tabs.some((t) => t.id === next.activeId);
    if (isNew) setRuntime((r) => ({ ...r, [next.activeId]: INITIAL_RUNTIME }));
    else if (o.load)
      patchRuntime(next.activeId, { outcome: null, scriptRun: null, scriptVarsAfter: undefined, outcomeIsSample: false, sampleLabel: undefined, shownHistoryId: null });
    // Clicking a request that is already open must not take away what its tab is showing, rows being sent above all.
    const shown = runtimeRef.current[next.activeId];
    const nowOpen = next.tabs.find((t) => t.id === next.activeId);
    const showsResults = !!shown && ((!!nowOpen && isBusy(nowOpen)) || !!shown.outcome || shown.pane === "rows");
    if (isNew || o.load || !showsResults) showRequest(next.activeId);
    leaveRun();
    return { id: next.activeId, isNew };
  };

  /** Empties the history; the toast offers Undo, since there is no confirm step. */
  const clearHistory = async () => {
    const waiting = [...unsavedSends.current];
    unsavedSends.current.clear();
    recordStore("history", true);
    setHistory([]);
    try {
      const cleared = await clearSends();
      // Only the store knows which of these it has by now: Clear may have saved one that failed before, or its save may have failed since.
      const unsaved = waiting.filter(([id]) => !cleared.ids.has(id)).map(([, w]) => w);
      const total = cleared.count + unsaved.length;
      if (total === 0) return notify("History is already empty.");
      const undoClear = () =>
        void cleared.undo().then(
          () => {
            for (const w of unsaved) keepSend(w.entry, w.context);
            setHistory((now) => [...unsaved.map((w) => w.entry), ...now]);
            runSaved("send");
          },
          () =>
            toast.show({
              message: "Could not undo clearing history. The sends are still hidden.",
              action: { label: "Retry", onAction: undoClear },
            }),
        );
      toast.show({
        message: `Cleared ${total} ${total === 1 ? "send" : "sends"} from history`,
        onUndo: undoClear,
        onExpire: () => void cleared.commit().catch(() => notify("Could not clear all sends from history. The rest remain pending until restart.")),
      });
    } catch {
      for (const [id, send] of waiting) unsavedSends.current.set(id, send);
      recordStore("history", !waiting.some(([, w]) => w.failed));
      setHistory((now) => [...now, ...history.filter((h) => !now.some((other) => other.id === h.id))].slice(0, MAX_HISTORY));
      notify("Could not clear the history.");
      void refreshSends().catch(() => {});
    }
  };

  const openDef = (d: RequestDef, permanent = false) => openTab(d, { permanent });

  /** Shows the rows of a request that are being sent, in its tab, or in a new one when that was closed. */
  const showCsvRun = (request: RequestDef) => {
    const open = requestTabs(tabsRef.current).find((t) => t.def.id === request.id);
    const gone = requestTabs({ tabs: tabsRef.current.closed }).find((t) => t.def.id === request.id);
    if (open) activateTab(open.id);
    else if (gone) applyTabs((s) => reopenClosed(s, gone.id));
    else {
      const found = locate(latestCollections(), request.id);
      openDef(found?.kind === "request" || found?.kind === "example" ? found.node.request : request, true);
    }
    leaveRun();
    patchRuntime(tabsRef.current.activeId, { pane: "rows" });
  };

  const openExample = (ex: RequestExample, permanent = false) => {
    const { id, isNew } = openTab(ex.request, { permanent });
    if (isNew && ex.response) patchRuntime(id, { outcome: sampleOutcome(ex, ex.response, envVars), outcomeIsSample: true, runEnvironment: undefined, pane: "response" });
    // An open example goes back to its response, unless its tab is on its rows.
    else if (ex.response && runtimeRef.current[id]?.outcome && runtimeRef.current[id]?.pane === "response") patchRuntime(id, { pane: "response" });
  };

  /**
   * A tab with unsaved edits or work in flight is never loaded over: the past request then gets a tab of its own.
   * Returns null when it should load in place instead.
   */
  const openAside = (key: SnapshotKey, request: RequestDef, preview: boolean) => {
    if (planSnapshotOpen(tabsRef.current, key, request, hasWork) === "load") return null;
    const opened = openSnapshot(tabsRef.current, key, request, { preview, hasWork });
    applyTabs(() => opened.state);
    showRequest(opened.tabId);
    leaveRun();
    return opened;
  };

  /** Opens a send of a list, whose answer is still in the store. */
  const openSend = async (row: HistoryEntry, permanent = false) => {
    const h = row.listed ? await getSend(row.id).catch(() => undefined) : row;
    if (h) openHistory(h, permanent);
    else notify("That send is no longer saved.");
  };

  const openHistory = (h: HistoryEntry, permanent = false) => {
    const openedRequest = h.notSent ? "the unsent request" : `the request as sent ${sentWhen(h.sentAt)}`;
    const aside = openAside({ kind: "history", id: h.id }, h.def, !permanent);
    if (aside) {
      patchRuntime(aside.tabId, aside.isNew ? { ...shownSend(h), pane: "response" } : { pane: "response" });
      notify(`Showing ${openedRequest} in its own tab.`);
      return;
    }
    // Loading replaces the request of a tab that is already open. If it differs from the send being loaded, keep it so Undo can put it back.
    const open = requestTabs(tabsRef.current).find((t) => t.def.id === h.def.id);
    const kept =
      open && JSON.stringify(open.def) !== JSON.stringify(h.def)
        ? { tabId: open.id, def: open.def, previousLoad: open.loaded, loaded: h.def, response: shownResponse(runtime[open.id] ?? INITIAL_RUNTIME) }
        : null;
    const { id } = openTab(h.def, { permanent, load: true });
    patchRuntime(id, { ...shownSend(h), pane: "response" });
    const message = `Loaded ${openedRequest}.`;
    if (!kept) return notify(message);
    toast.show({
      message,
      onUndo: () => {
        const tab = requestTab(kept.tabId);
        const undone = undoLoad(tabsRef.current, kept, !!tab && isBusy(tab));
        applyTabs(() => undone.state);
        patchRuntime(undone.tabId, kept.response);
        showRequest(undone.tabId);
      },
    });
  };

  /** Loads the request a saved run was made from. */
  const openRunRequest = (run: { id: string; request: RequestDef; csvName: string }) => {
    const shown: Partial<TabRuntime> = { pane: "auto", compactPane: "request" };
    const aside = openAside({ kind: "run", id: run.id }, run.request, false);
    if (aside) {
      patchRuntime(aside.tabId, shown);
      notify(`Showing the request from the run of ${run.csvName} in its own tab.`);
      return;
    }
    const { id } = openTab(run.request, { permanent: true, load: true });
    applyTabs((s) => promote(s, id));
    patchRuntime(id, shown);
    notify(`Loaded the request from the run of ${run.csvName}.`);
  };

  const startExample = (requestId: string) => {
    const found = locate(collections, requestId);
    if (found?.kind !== "request") return;
    const def = activeDef();
    const located = locate(collections, def?.id ?? "");
    const sent = sentSample(runtimeRef.current[tabsRef.current.activeId] ?? INITIAL_RUNTIME);
    const fromEditor = !!def && (def.id === requestId || (located?.kind === "example" && located.node.id === requestId));
    const base = fromEditor && def ? def : found.node.request;
    setDialog({
      type: "example",
      requestId,
      requestName: found.node.request.name,
      exampleName: `Example ${found.node.examples.length + 1}`,
      base,
      choice: exampleChoice(base, fromEditor ? sent : null),
    });
  };

  const onTreeAction = (a: TreeAction) => {
    switch (a.type) {
      case "new-request": {
        const r = newRequest();
        setCollections((c) => insertAt(c, a.dest, [requestNode(r)]));
        expand(...rowsOf(a.dest));
        openDef(r, true);
        setRenaming(rowKey("request", r.id));
        break;
      }
      case "new-folder": {
        const f = newFolder("New folder");
        setCollections((c) => insertAt(c, a.dest, [f]));
        expand(...rowsOf(a.dest));
        setRenaming(rowKey("folder", f.id));
        break;
      }
      case "add-example":
        startExample(a.requestId);
        break;
      case "rename":
        setCollections((c) => rename(c, a.id, a.name));
        applyTabs((s) => ({ ...s, tabs: s.tabs.map((t) => (isRequestTab(t) && t.def.id === a.id ? { ...t, def: { ...t.def, name: a.name } } : t)) }));
        break;
      case "duplicate": {
        setCollections((c) => duplicate(c, a.id).collections);
        break;
      }
      case "move": {
        const found = locate(collections, a.id);
        const name = found?.kind === "folder" ? found.folder.name : found?.kind === "request" ? found.node.request.name : "";
        setDialog({ type: "move", id: a.id, name });
        break;
      }
      case "delete":
        requestDelete(a);
        break;
    }
  };

  /**
   * Deleting a folder or collection that holds more than one request asks first; then a request a tool uses warns;
   * then it goes (with Undo either way).
   */
  /** The rows that go with these requests. One that is open keeps its tab, and its rows with it. */
  const rowsLost = (ids: readonly string[]) => {
    const open = new Set(tabsRef.current.tabs.filter(isRequestTab).map((t) => t.def.id));
    return rowsAmong(ids.filter((id) => !open.has(id)));
  };

  const requestDelete = (a: Extract<TreeAction, { type: "delete" }>, countConfirmed = false) => {
    if (!countConfirmed) {
      const found = locate(collections, a.id);
      const items = found?.kind === "folder" ? found.folder.items : found?.kind === "collection" ? found.collection.items : null;
      const count = items ? countRequests(items) : 0;
      if (found && (found.kind === "folder" || found.kind === "collection") && count > 1) {
        setDialog({ type: "delete-many", action: a, kind: found.kind, count });
        return;
      }
    }
    const ids = idsRemovedBy(collections, a.id);
    const uses = usedByAny(libraryStore.get(), ids);
    if (uses.counts.flows > 0 || uses.counts.tools > 0) {
      setDialog({ type: "delete-used", action: a, uses, rows: rowsLost(ids) });
      return;
    }
    deleteNow(a);
  };

  const deleteNow = (a: Extract<TreeAction, { type: "delete" }>) => {
    const before = libraryStore.get();
    const taken = removeWithRestore(before.collections, a.id);
    if (!taken) return;
    const { settled } = settleLinks(before.collections, taken.collections, before.suites);
    setCollections((c) => remove(c, a.id));
    if (locate(latestCollections(), a.id)) {
      notify(notDeletedNotice(a.label, settled.length));
      return;
    }
    // Tabs showing what was deleted stay open, now unsaved (and Undo makes them saved again).
    const isOrphaned = (t: OpenTab) => isRequestTab(t) && locate(collections, t.def.id) && !locate(taken.collections, t.def.id);
    const orphaned = tabsRef.current.tabs.filter(isOrphaned).length;
    if (orphaned) applyTabs((s) => ({ ...s, tabs: s.tabs.map((t) => isOrphaned(t) ? { ...t, loaded: undefined } : t) }));
    const links = undoOfDelete(settled);
    const deletedIds = idsRemovedBy(before.collections, a.id);
    const usedSummary = formatUsedBySummary(usedByAny(before, deletedIds).counts);
    const undo = () => {
      const again = deletedIds.filter((id) => locate(latestCollections(), id));
      libraryStore.update((now) => {
        const next = { ...now, collections: taken.restore(now.collections) };
        return { ...next, suites: links.relink(now, next) };
      });
      // Without room for both, the request comes back alone and the cases keep their copies.
      if (!locate(latestCollections(), a.id)) setCollections((c) => taken.restore(c));
      if (again.length > 0) notify(savedAgainNotice(a.label, again.includes(a.id), again.length));
    };
    toast.show({ message: deletedNotice(a.label, settled.length, orphaned, usedSummary, rowsLost(deletedIds)), onUndo: undo, onExpire: links.end });
  };

  /** Without a name it is asked for in the tree. Without a project it goes into the open one. */
  const addCollection = (projectId?: string, name?: string): Collection => {
    const c: Collection = { ...newCollection(name ?? "New collection"), ...(projectId ? { projectId } : {}) };
    setCollections((list) => [...list, c]);
    expand(rowKey("project", projectId ?? openProjectOf(libraryStore.get()).id), rowKey("collection", c.id));
    if (name === undefined) setRenaming(rowKey("collection", c.id));
    return c;
  };
  /** Closes the tab of something that is gone, without keeping it for Reopen. */
  const dropTab = (id: string) => void applyTabs((s) => discardTab(s, id, orderOf(s)));

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Tab commands work from anywhere in the Library, including a text field and the rows, but never over an open modal dialog.
      if (active && dialog === null && !document.querySelector('[aria-modal="true"]')) handleTabKey.current(e);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active, dialog]);

  /** Discards the unsaved changes of a saved request, with Undo. */
  const discardChanges = (tabId: string) => {
    const def = requestTab(tabId)?.def;
    const savedVersion = def && savedVersionOf(def, latestCollections());
    if (!savedVersion) return;
    pendingSaves.discard(def.id);
    setHasPendingSaves(pendingSaves.hasPending);
    const discarded = structuredClone(def);
    applyTabs((s) => updateTabDef(s, tabId, () => structuredClone(savedVersion)));
    const restored = requestTab(tabId)?.def;
    toast.show({
      message: "Discarded request changes",
      onUndo: () => {
        const current = requestTab(tabId)?.def;
        if (current === restored) applyTabs((s) => updateTabDef(s, tabId, () => discarded));
        else notify(`Undo did nothing: "${discarded.name || "Untitled request"}" ${current ? "was changed after the discard, and the newer version is kept" : "is no longer open"}.`);
      },
    });
  };
  /** Renames a tab's request. A saved request is renamed where it is saved too, like renaming it in the tree. */
  const renameTab = (tabId: string, name: string) => {
    const def = requestTab(tabId)?.def;
    if (!def) return;
    if (locate(latestCollections(), def.id)) {
      setCollections((c) => rename(c, def.id, name));
      applyTabs((st) => ({ ...st, tabs: st.tabs.map((t) => (isRequestTab(t) && t.def.id === def.id ? { ...t, def: { ...t.def, name } } : t)) }));
    } else applyTabs((s) => updateTabDef(s, tabId, { name }));
  };
  /** Rows are work, so the tab must not be replaced as a preview. */
  const keepTab = (tabId: string) => void applyTabs((s) => promote(s, tabId));
  const openRows = (tabId: string) => {
    keepTab(tabId);
    patchRuntime(tabId, { pane: "rows" });
  };
  const openRun = (tabId: string, runId: string) => patchRuntime(tabId, { openRun: runId });
  const deleteRunWithUndo = (id: string) => {
    const name = runs.find((r) => r.id === id)?.csvName;
    runDelete.request(id, `Deleted the run${name ? ` of ${name}` : ""}`);
  };

  return {
    tabs, applyTabs, runtime, patchRuntime, showRequest, leaveRun, openRun, deleteRunWithUndo,
    history, runs: shownRuns, clearHistory, openSend,
    environments, setEnvironments, activeEnvId, activeEnv, envVars, sendVars, scriptVars, changeScriptVar,
    openItem, bringBack, patchPlace, guardTool, leavingTool, setLeavingTool,
    dirtyIds, busyIds, dropTab, activeTabId: () => tabsRef.current.activeId, activateTab, openNewTab, closeTabById, closeOtherTabs, closeSavedTabs, reopenLast, revealTab,
    send, saveOrAsk, setSample, startExample, discardChanges, renameTab, keepTab, openRows,
    openTab, openDef, openExample, openRunRequest, showCsvRun,
    dialog, setDialog, attemptSave, cancelSave, notSaved, commitCollections, requestDelete, deleteNow, onTreeAction, addCollection,
    curlDialog, setCurlDialog, openCurlDialog, activeDest, importCurl, createFromCurl, curlBanners, dropCurlBanner, undoCurl, certificateList,
    failureMessage: saveFailureMessage(hasPendingSaves ? recordSave(saveFailures, "collections", false) : saveFailures), onRetry,
    notify, toast,
  };
}

export type Requests = ReturnType<typeof useRequests>;
