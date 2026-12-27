import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { BatchPane } from "./components/BatchPane";
import { ExampleDialog, ExportWorkspaceDialog, MoveDialog, SaveRequestDialog } from "./components/CollectionDialogs";
import { CollectionTree, type TreeAction } from "./components/CollectionTree";
import { EnvironmentEditor } from "./components/EnvironmentEditor";
import { CurlBanner } from "./components/request/CurlBanner";
import { CurlImportDialog, type CurlImportChoice } from "./components/request/CurlImportDialog";
import { RequestEditor } from "./components/request/RequestEditor";
import { SendButton } from "./components/request/SendButton";
import { RequestCrumb } from "./components/request/RequestCrumb";
import { UnsavedBar } from "./components/request/UnsavedBar";
import { RequestTabBar, showTabBar } from "./components/request/RequestTabBar";
import { ResponsePane } from "./components/ResponsePane";
import { EarlierSendsSelect } from "./components/request/EarlierSendsSelect";
import { RequestsSidebar, type SidebarTab } from "./components/request/RequestsSidebar";
import { useCollapsed } from "./components/shell/useCollapsed";
import { navHandleProps, useNavWidth } from "./components/useNavWidth";
import { useViewportWidth } from "./components/useViewportWidth";
import { publishRequestsSidebar } from "./lib/requestsSidebar";
import { allNodeIds, filterCollections } from "./lib/collectionFilter";
import { RunExplorer } from "./components/RunExplorer";
import { MOD_KEY, TopBar } from "./components/shell/TopBar";
import { useToast } from "./components/shell/Toast";
import { useCertificates } from "./components/CertificatesDialog";
import { useDeferredDelete } from "./components/shell/useDeferredDelete";
import { VariablesProvider } from "./components/variables/VariablesContext";
import { showAllVariables, showOwnVariables, VariablesPanel } from "./components/variables/VariablesPanel";
import type { ShellCommand, ShellProps } from "./Root";
import {
  canMove,
  countRequests,
  existingExpanded,
  destinations,
  duplicate,
  exampleContent,
  insertAt,
  locate,
  move,
  newCollection,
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
  type SentSample,
} from "./lib/collections";
import { useRuns } from "./components/useRuns";
import { openSidePanel } from "./lib/sidePanels";
import { newRequest } from "./lib/defaults";
import { earlierSends, sentWhen } from "./lib/earlierSends";
import { cleanHistory, historyLabel, historyOutcome, responseNotKept } from "./lib/history";
import { graphqlToJsonRequest } from "./lib/graphql";
import { looksLikeCurl, parseCurl, type CurlCommand, type CurlNote } from "./lib/curlImport";
import { matchVariables, type VarSwap } from "./lib/curlVariables";
import { SecretStatusBanner } from "./components/shell/SecretStatusBanner";
import { hasSecretVars } from "./lib/secretsUi";
import { captureRunEnvironment, type RunEnvironment } from "./lib/runEnvironment";
import { environmentVars, guardFor, guardStyle, type Environment } from "./lib/environments";
import { setActiveEnvironmentId, useActiveEnvironmentId } from "./lib/activeEnvironment";
import { useEnvironments } from "./components/useEnvironments";
import { setPendingWrites } from "./lib/pendingWrites";
import { loadCertificates, matchCertificate } from "./lib/certificates";
import { convertLiteralToVariable, isAuthSecretPath } from "./lib/literalToVariable";
import { setRequestStatus } from "./lib/sectionStatus";
import { csvItem } from "./lib/runs/jobs/csv";
import { sendItem, sendJob, type SendAnswer } from "./lib/runs/jobs/send";
import { onRunSaved, runSaved, stop, watch } from "./lib/runs/registry";
import { onRunsRemoved } from "./lib/runs/runStore";
import { startRun } from "./lib/runs/startRun";
import { clearSends, EARLIER_SENDS_PAGE, getSend, listSends, listSendsOf, MAX_HISTORY, moveHistory, saveSend } from "./lib/sendStore";
import { csvPlaceholderMarkers } from "./lib/batchContext";
import { maskSentUrl, requestTarget, resolvedUrl, type RequestTarget } from "./lib/requestSummary";
import { certificatesForExport } from "./lib/certificatesFile";
import { isTauri } from "./lib/http";
import { prepareRequest, requestPlaceholders, unresolvedPlaceholders } from "./lib/request";
import { HISTORY_KEY, redactForStorage } from "./lib/redactStorage";
import { secretValues, storedSecrets } from "./lib/secrets";
import type { Vars } from "./lib/template";
import type { ScriptOutput } from "./lib/testing/types";
import type { RunSummary } from "./lib/run";
import { readableUrl, type QuickItem } from "./lib/quickOpen";
import { deleteRun, listRuns } from "./lib/runStore";
import { saveTextFile } from "./lib/saveFile";
import { toWorkspaceFile } from "./lib/workspace";
import { openImportDialog } from "./lib/importDialog";
import { settleLinks, undoOfDelete } from "./lib/library/links";
import { libraryStore, updateList, useLibrary } from "./lib/library/libraryStore";
import { deleteWarning, idsRemovedBy, toolsUsingRequests } from "./lib/tools/usage";
import { Modal } from "./components/shell/Modal";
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
  duplicateTab,
  isTabDirty,
  loadTabs,
  mergeCurl,
  newTab,
  openSnapshot,
  pin,
  planSnapshotOpen,
  releaseSavedSnapshots,
  reopenClosed,
  restoreTabs,
  unpin,
  openInTab,
  promote,
  goToTab,
  savedVersionOf,
  fitTabs,
  tabHasWork,
  stepTab,
  tabShortcut,
  type CurlTarget,
  type SnapshotKey,
  updateActiveDef,
  updateTabDef,
  type RequestTab,
  type TabsState,
} from "./lib/requestTabs";
import { exampleChoice, followSample, restoredSends, runtimesAfterRestore, staleSample, undoLoad, type ExampleChoice } from "./lib/requestWiring";
import { PendingSaves, recordSave, saveFailureMessage, type SaveAttempt, type SaveFailures, type SaveStore, type SaveTarget } from "./lib/saveStatus";
import { planExample, planInsert, planRemoveSample, planSave, planSetSample, removeSampleKey, resolveDest, sampleKey, saveKey, storedVersion, holds } from "./lib/requestSaves";
import { applySendChanges, changeByHand, initScriptVars, startSend, undoByHand, type ManualChange, type ScriptVarsState } from "./lib/scriptVars";
import { SaveFailureNotice } from "./components/request/SaveFailureNotice";
import { isStringArray, isStringRecord, load, save } from "./lib/storage";
import type { ProductionAsk } from "./lib/productionGuard";
import { matchesShortcut } from "./lib/shortcuts";
import { ExitDiv } from "./components/ExitDiv";
import "./components/panelsSidebarMotion.css";
import { ConfirmProductionDialog, preventRepeatedButtonActivation } from "./components/shell/ConfirmProductionDialog";
import type { HistoryEntry, RequestDef, SendOutcome } from "./lib/types";
import { nextResponseHidden, tabRowNeededWidth, unfoldedRequestWidth } from "./lib/responseFold";
import { DotIcon } from "./components/shell/Icons";

type LowerPane = "response" | "batch";
type CompactPane = "request" | "response";

/** What a cURL import did to a tab, kept in memory (not saved) so the banner can offer Undo. */
interface CurlBannerState {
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

interface CurlDialogState {
  text: string;
  openIn: "new" | "active";
  dest: Destination | null;
  saveTicked: boolean;
}

const TABS_KEY = "rest-runner.tabs";
/** Below this window width the sidebar floats over the panes instead of pushing them. */
const SIDEBAR_OVERLAY_BELOW = 1100;
/** Single working copy kept before tabs existed; read once to migrate into the first tab, never written. */
const LEGACY_DRAFT_KEY = "rest-runner.draft";
const EXPANDED_KEY = "rest-runner.expanded";
const DETAILS_KEY = "rest-runner.request-details";
const SPLIT_KEY = "rest-runner.split";
/** Variables set by request scripts (rr.vars.set), kept between sends. */
const SCRIPT_VARS_KEY = "rest-runner.script-vars";
const MIN_COLUMN = 380;

/** What belongs to one open request but is not saved: its response, pane and batch state. */
interface TabRuntime {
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
  batchVisited: boolean;
  batchColumns?: readonly string[];
  /** A batch is running or its results are on screen: the request column folds into a summary bar. */
  batchWide: boolean;
}

const INITIAL_RUNTIME: TabRuntime = {
  outcome: null,
  scriptRun: null,
  outcomeIsSample: false,
  sampleLabel: undefined,
  shownHistoryId: null,
  pane: "response",
  compactPane: "request",
  batchVisited: false,
  batchWide: false,
};

function readTabs(): TabsState {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(TABS_KEY);
  } catch {
    /* storage unavailable: start fresh */
  }
  return loadTabs(raw, load<unknown>(LEGACY_DRAFT_KEY, null));
}

const isBatchRunning = (t: RequestTab) => !!watch(csvItem(t.def.id))?.running;
const isBusy = (t: RequestTab) => !!watch(sendItem(t.id))?.running || isBatchRunning(t);

/** Always the latest collections, for handlers that run after the render that made them. */
const latestCollections = () => libraryStore.get().collections;
const setCollections = (change: (collections: Collection[]) => Collection[]) => updateList("collections", change);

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
function sentSample({ outcome, outcomeIsSample, sentDef }: TabRuntime): SentSample | null {
  return outcome?.ok && !outcomeIsSample && sentDef ? { def: sentDef, response: outcome.response } : null;
}

const tabCount = (n: number) => `${n} ${n === 1 ? "tab" : "tabs"}`;
const removedIds = (before: TabsState, after: TabsState) => before.tabs.filter((t) => !after.tabs.some((x) => x.id === t.id)).map((t) => t.id);

type Dialog =
  | { type: "save"; dest: Destination | null }
  | { type: "move"; id: string; name: string }
  /** Deleting something tools use: asks first, naming the tools. */
  | { type: "delete-used"; action: Extract<TreeAction, { type: "delete" }>; tools: string[] }
  | { type: "delete-many"; action: Extract<TreeAction, { type: "delete" }>; kind: "folder" | "collection"; count: number }
  | { type: "example"; requestId: string; requestName: string; exampleName: string; base: RequestDef; choice: ExampleChoice };

function sampleOutcome(example: RequestExample, response: SampleResponse, envVars: Record<string, string>): SendOutcome {
  return {
    ok: true,
    request: prepareRequest(example.request, envVars),
    response: { ...response, sizeBytes: new TextEncoder().encode(response.body).length, durationMs: 0 },
    sentAt: "",
  };
}

interface Props {
  /** False while Testing (or quick open) is on screen, so keyboard shortcuts stay out of its way. */
  active?: boolean;
  shell: ShellProps;
  command: ShellCommand | null;
}

/** One tab's BatchPane. Its callbacks stay the same between renders, which BatchPane's effects rely on. */
function TabBatch({
  tab,
  envVars,
  scriptVars,
  environment,
  patchRuntime,
  onOpenRun,
}: {
  tab: RequestTab;
  envVars: Vars;
  scriptVars: Vars;
  environment: Environment | null;
  patchRuntime: (id: string, p: Partial<TabRuntime>) => void;
  onOpenRun: (id: string) => void;
}) {
  const id = tab.id;
  const onColumnsChange = useCallback((batchColumns: readonly string[]) => patchRuntime(id, { batchColumns }), [id, patchRuntime]);
  const onWideChange = useCallback((batchWide: boolean) => patchRuntime(id, { batchWide }), [id, patchRuntime]);
  return <BatchPane onColumnsChange={onColumnsChange} def={tab.def} envVars={envVars} scriptVars={scriptVars} environment={environment} onWideChange={onWideChange} onOpenRun={onOpenRun} />;
}

export default function App({ active = true, shell, command }: Props) {
  const [tabs, setTabs] = useState<TabsState>(readTabs);
  /** Always the latest tabs, so handlers can read the result of the change they just made. */
  const tabsRef = useRef(tabs);
  /** The newest sends. Those of this session are whole, the others as the store lists them. */
  const [history, setHistory] = useState<HistoryEntry[]>(() => cleanHistory(load<unknown>(HISTORY_KEY, [])));
  // After a restart each open tab shows its last send again, from the history, instead of an empty response.
  const [runtime, setRuntime] = useState<Record<string, TabRuntime>>(() =>
    Object.fromEntries(
      Object.entries(restoredSends(tabs.tabs, history)).map(([tabId, h]) => [tabId, { ...INITIAL_RUNTIME, ...shownSend(h), sampleLabel: historyLabel(h).replace(/^Sent /, "Last sent ") }]),
    ),
  );
  /** Always the latest runtime, for toast actions that run long after the render that made them. */
  const runtimeRef = useRef(runtime);
  runtimeRef.current = runtime;
  /** Sends that are not in the store yet, by id, and whether saving one failed. */
  const unsavedSends = useRef(new Map<string, { entry: HistoryEntry; context?: SendAnswer["context"]; failed?: true }>());
  const [sendsOf, setSendsOf] = useState<{ requestId: string; list: HistoryEntry[]; hasMore: boolean }>({ requestId: "", list: [], hasMore: false });
  const [sendsLimit, setSendsLimit] = useState(EARLIER_SENDS_PAGE);
  const [scriptState, setScriptState] = useState(() => initScriptVars(load<Vars>(SCRIPT_VARS_KEY, {}, isStringRecord)));
  const scriptRef = useRef(scriptState);
  const scriptVars = scriptState.vars;
  /** Every write starts from the latest state, so overlapping sends and hand edits keep each other. */
  const commitScriptVars = useCallback((next: ScriptVarsState) => {
    scriptRef.current = next;
    setScriptState(next);
  }, []);
  /** A change made by hand. Returns its undo. */
  const changeScriptVar = useCallback(
    (change: ManualChange) => {
      const made = changeByHand(scriptRef.current, change);
      commitScriptVars(made.state);
      return () => commitScriptVars(undoByHand(scriptRef.current, made.undo));
    },
    [commitScriptVars],
  );
  const [runs, setRuns] = useState<RunSummary[]>([]);
  const [openRun, setOpenRun] = useState<string | null>(null);
  const collections = useLibrary("collections");
  const [saveFailures, setSaveFailures] = useState<SaveFailures>([]);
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
  const [expanded, setExpanded] = useState<Set<string>>(
    () => new Set(load<string[] | null>(EXPANDED_KEY, null, isStringArray) ?? collections.map((c) => c.id)),
  );
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [dialog, showDialog] = useState<Dialog | null>(null);
  const setDialog = (next: Dialog | null) => {
    cancelSave("dialog");
    showDialog(next);
  };
  const { environments, setEnvironments, storeEnvironments } = useEnvironments();
  const activeEnvId = useActiveEnvironmentId();
  const [showEnvEditor, setShowEnvEditor] = useState(false);
  const [focusVarId, setFocusVarId] = useState<string | undefined>(undefined);
  const [exportDialog, setExportDialog] = useState(false);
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
  // The collections sidebar: docked at the left when the window is wide, floating over the panes (with a scrim) when it is not.
  const [sideCollapsed, toggleSideCollapsed, sideAnimating] = useCollapsed("rest-runner.requests-sidebar-collapsed");
  const viewportWidth = useViewportWidth();
  const sideOverlay = viewportWidth < SIDEBAR_OVERLAY_BELOW;
  const [overlayOpen, setOverlayOpen] = useState(false);
  const bodyRef = useRef<HTMLDivElement>(null);
  const sideNav = useNavWidth("rest-runner.requests-sidebar-width", bodyRef, 260);
  const [sideTab, setSideTab] = useState<SidebarTab>("collections");
  const [sideQuery, setSideQuery] = useState("");
  const sideOpen = sideOverlay ? overlayOpen : !sideCollapsed;
  const toggleSidebar = (instant = false) => {
    if (instant) {
      document.body.classList.add("sidebar-instant");
      requestAnimationFrame(() => document.body.classList.remove("sidebar-instant"));
    }
    if (sideOverlay) setOverlayOpen((o) => !o);
    else toggleSideCollapsed(instant);
  };
  const toggleSidebarRef = useRef(toggleSidebar);
  toggleSidebarRef.current = toggleSidebar;
  const closeOverlay = () => setOverlayOpen(false);
  /** Opens the sidebar if it is closed (the floating one in a narrow window). */
  const openSidebar = () => {
    if (sideOpen) return;
    if (sideOverlay) setOverlayOpen(true);
    else toggleSideCollapsed();
  };
  // Keep the docked sidebar mounted while it slides shut.
  const [sideMounted, setSideMounted] = useState(sideOpen);
  useEffect(() => {
    if (sideOpen) {
      setSideMounted(true);
      return;
    }
    const t = window.setTimeout(() => setSideMounted(false), 320);
    return () => window.clearTimeout(t);
  }, [sideOpen]);
  // The toggle itself lives in the status bar, which reads this.
  useEffect(() => {
    publishRequestsSidebar({ open: sideOpen, docked: !sideOverlay, toggle: () => toggleSidebarRef.current() });
  }, [sideOpen, sideOverlay]);
  useEffect(() => () => publishRequestsSidebar(null), []);
  const [renamingName, setRenamingName] = useState(false);
  const [split, setSplit] = useState<number>(() => {
    const v = load<number>(SPLIT_KEY, 0.55);
    return typeof v === "number" && v > 0.1 && v < 0.9 ? v : 0.55;
  });
  const splitRef = useRef(split);
  splitRef.current = split;
  const inspectorRef = useRef<HTMLDivElement>(null);

  const applyTabs = useCallback((change: (s: TabsState) => TabsState): TabsState => {
    const next = change(tabsRef.current);
    if (next !== tabsRef.current) {
      tabsRef.current = next;
      setTabs(next);
    }
    return next;
  }, []);
  /**
   * A patch that names the lower pane puts something in it (a send, a saved response, a batch), so a window with room for one pane
   * turns to it. A response arriving later names no pane, so it leaves the user where they are.
   */
  const patchRuntime = useCallback(
    (id: string, p: Partial<TabRuntime>) =>
      setRuntime((r) => ({ ...r, [id]: { ...(r[id] ?? INITIAL_RUNTIME), ...(p.pane ? { compactPane: "response" as const } : {}), ...p } })),
    [],
  );
  /** The tab's request is what the user asked for. Batch results that fold the request away step aside. */
  const showRequest = useCallback(
    (id: string) =>
      setRuntime((r) => {
        const tab = r[id] ?? INITIAL_RUNTIME;
        return { ...r, [id]: { ...tab, compactPane: "request", pane: tab.batchWide ? "response" : tab.pane } };
      }),
    [],
  );

  const activeTab = tabs.tabs.find((t) => t.id === tabs.activeId) ?? tabs.tabs[0];
  const activeId = activeTab.id;
  const def = activeTab.def;
  const rt = runtime[activeId] ?? INITIAL_RUNTIME;
  const { outcome, scriptRun, scriptVarsAfter, outcomeIsSample, sampleLabel, shownHistoryId, pane, compactPane, batchWide } = rt;
  const liveSends = useRuns("send").filter((r) => r.running);
  const liveBatches = useRuns("csv").filter((r) => r.running);
  const sending = liveSends.find((r) => r.item === sendItem(activeId));
  const batchRunning = liveBatches.some((r) => r.item === csvItem(def.id));
  const setPane = (p: LowerPane) => patchRuntime(activeId, { pane: p });

  const activeEnv = environments.find((e) => e.id === activeEnvId) ?? null;
  const envVars = useMemo(() => environmentVars(activeEnv), [activeEnv]);
  /** What placeholders resolve against: environment, then variables scripts have set. */
  const sendVars = useMemo(() => ({ ...envVars, ...scriptVars }), [envVars, scriptVars]);
  const located = useMemo(() => locate(collections, def.id), [collections, def.id]);
  const savedVersion = savedVersionOf(def, collections);
  useEffect(() => setSendsLimit(EARLIER_SENDS_PAGE), [def.id]);
  useEffect(() => {
    let live = true;
    listSendsOf(def.id, sendsLimit + 1).then(
      (list) => live && setSendsOf({ requestId: def.id, list: list.slice(0, sendsLimit), hasMore: list.length > sendsLimit }),
      () => {},
    );
    return () => void (live = false);
  }, [def.id, history, sendsLimit]);
  const isDirty = !savedVersion || JSON.stringify(savedVersion) !== JSON.stringify(def);
  const crumbs =
    located?.kind === "request" || located?.kind === "example"
      ? [located.collection.name, ...located.path.map((f) => f.name), ...(located.kind === "example" ? [located.node.request.name] : [])]
      : [];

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
  /** How each store is written from the current state; the effects below and Retry both use these. */
  const writers: Record<SaveStore, () => boolean> = {
    collections: () => libraryStore.store("collections"),
    tabs: () => fitTabs(tabsRef.current, (value) => save(TABS_KEY, value)),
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
    applyTabs((s) => releaseSavedSnapshots(s, collections));
  }, [collections]);
  useEffect(() => {
    save(EXPANDED_KEY, existingExpanded(expanded, collections));
  }, [expanded, collections]);
  useEffect(() => {
    write("environments");
  }, [environments]);
  useEffect(() => {
    save(SPLIT_KEY, split);
  }, [split]);
  useEffect(() => {
    write("scriptVars");
  }, [scriptVars]);

  const dirtyIds = useMemo(() => new Set(tabs.tabs.filter((t) => isTabDirty(t, collections)).map((t) => t.id)), [tabs.tabs, collections]);
  const busyItems = [...liveSends, ...liveBatches].map((r) => r.item).join("\n");
  const busyIds = useMemo(() => new Set(tabs.tabs.filter((t) => isBusy(t)).map((t) => t.id)), [tabs.tabs, busyItems]);
  const tabName = (t: RequestTab) => t.def.name || "Untitled request";

  const activateTab = (id: string) => {
    applyTabs((s) => activate(s, id));
    setOpenRun(null);
  };
  const openNewTab = () => {
    applyTabs(newTab);
    setOpenRun(null);
    // Ready to type: the new tab's URL box takes focus once it has rendered.
    window.setTimeout(() => document.querySelector<HTMLElement>(".requests-main .url-input")?.focus(), 0);
  };
  const hasWork = (t: RequestTab) => tabHasWork(t, latestCollections(), isBusy(t));
  const isUnsaved = (t: RequestTab) => isTabDirty(t, latestCollections());
  /** Closes a tab. Unsaved changes are not asked about: the toast offers Undo instead. */
  const closeTabById = (id: string) => {
    const t = tabsRef.current.tabs.find((x) => x.id === id);
    if (!t) return;
    if (t.pinned) {
      notify(`Unpin ${tabName(t)} to close it.`);
      return;
    }
    const goesOn = isBatchRunning(t);
    const dirty = isUnsaved(t);
    applyTabs((s) => closeTab(s, id, displayOrder(s.tabs, collections), isUnsaved));
    if (dirty) toast.show({
      message: `Closed ${tabName(t)} with unsaved changes${goesOn ? ". The CSV run goes on." : ""}`,
      onUndo: () => applyTabs((s) => reopenClosed(s, id, t.def)),
    });
    else if (goesOn) toast.show({ message: `The CSV run of ${tabName(t)} goes on`, action: { label: "Show", onAction: () => applyTabs((s) => reopenClosed(s, id)) } });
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
    const { gone, restore } = bulkClose((s) => closeSaved(s, isUnsaved, displayOrder(s.tabs, latestCollections()), isBusy));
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
    const active = current.tabs.find((t) => t.id === current.activeId);
    const plan = curlPlan(current, active && isBusy(active) ? "new" : target, (t) => hasWork(t) || !!savedVersionOf(t.def, latestCollections()));
    const base = tabsRef.current.tabs.find((t) => t.id === plan.tabId)?.def;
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
    setOpenRun(null);
    return planned;
  };

  /** Opens the Import from cURL dialog. */
  const openCurlDialog = (over: Partial<CurlDialogState> = {}) => setCurlDialog({ text: "", openIn: "new", dest: null, saveTicked: false, ...over });
  /** The folder or collection the open request is saved in, to pre-fill Save to. */
  const activeDest = (): Destination | null =>
    located?.kind === "request" || located?.kind === "example" ? { collectionId: located.collection.id, folderId: located.path[located.path.length - 1]?.id ?? null } : null;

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
      const requested = placed.state.tabs.find((t) => t.id === placed.tabId)!.def;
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
          expand(dest.collectionId, dest.folderId);
          saved = { requestId: requested.id, collectionId: "newCollection" in saveChoice ? dest.collectionId : undefined };
          notify(`Saved "${requested.name}".`);
        }
        const imported = saveChoice ? applyCurl(tabsRef.current, { mode: "new", tabId: "" }, requested) : placed;
        setCurlDialog(null);
        applyTabs(() => imported.state);
        showRequest(imported.tabId);
        setOpenRun(null);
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
        onUndo: () => ids.forEach((id) => applyTabs((s) => discardTab(s, id, displayOrder(s.tabs, collections)))),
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
      expand(dest.collectionId, dest.folderId, folder?.id);
      showRequest(applyTabs((s) => openInTab(s, defs[0], { preview: false })).activeId);
      setOpenRun(null);
      const place = [destinations(next).find((d) => d.dest.collectionId === dest.collectionId && d.dest.folderId === dest.folderId)?.label.replace(/ \/ /g, " › ") ?? "", folder?.name]
        .filter(Boolean)
        .join(" › ");
      const ids = defs.map((d) => d.id);
      toast.show({
        message: `Saved ${defs.length} requests to ${place}`,
        onUndo: () => {
          const made = [...(folder ? [folder.id] : []), ...("newCollection" in choice.destination ? [dest.collectionId] : [])];
          setCollections((c) => removeImported(c, ids, made));
          applyTabs((s) => s.tabs.filter((t) => ids.includes(t.def.id)).reduce((acc, t) => discardTab(acc, t.id, displayOrder(acc.tabs, collections)), s));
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
    else applyTabs((s) => discardTab(s, tabId, displayOrder(s.tabs, collections)));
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
    if (!active || dialog !== null || showEnvEditor || document.querySelector('[role="dialog"]')) return;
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
  /** After the sidebar has re-rendered with the path open, bring the active row into view. */
  const scrollActiveIntoView = (nodeId?: string, delay = 60) =>
    setTimeout(() => {
      const row = (nodeId && document.querySelector(`.requests-sidebar [data-node-id="${nodeId}"]`)) || document.querySelector(".requests-sidebar .tree-row.active");
      if (!row) return;
      row.scrollIntoView({ block: "nearest" });
      // Say where it landed: the row glows briefly (replayed if it is already glowing).
      row.classList.remove("reveal-hit");
      void (row as HTMLElement).offsetWidth;
      row.classList.add("reveal-hit");
    }, delay);
  const revealTab = (id: string) => {
    const t = tabsRef.current.tabs.find((x) => x.id === id);
    if (!t) return;
    activateTab(id);
    const found = locate(collections, t.def.id);
    if (found?.kind === "request" || found?.kind === "example") {
      expand(found.collection.id, ...found.path.map((f) => f.id), ...(found.kind === "example" ? [found.node.id] : []));
      openSidebar();
      setSideTab("collections");
      setSideQuery("");
      scrollActiveIntoView(undefined, sideOpen ? 60 : 340);
    } else notify(`${tabName(t)} is not saved in a collection yet.`);
  };

  /** Kept in a ref so the one keydown listener always sees the current tabs. Returns true when the key was a tab command. */
  const handleTabKey = useRef((_e: KeyboardEvent): boolean => false);
  handleTabKey.current = (e) => {
    const key = tabShortcut(e);
    if (!key) return false;
    e.preventDefault();
    const order = displayOrder(tabsRef.current.tabs, collections);
    if (key.type === "new") openNewTab();
    else if (key.type === "close") closeTabById(tabsRef.current.activeId);
    else if (key.type === "reopen") reopenLast();
    else {
      applyTabs((s) => (key.type === "goto" ? goToTab(s, order, key.n) : stepTab(s, order, key.type === "next" ? 1 : -1)));
      setOpenRun(null);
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
      for (const [tabId, row] of Object.entries(restoredSends(tabsRef.current.tabs, stored))) {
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
  const runDelete = useDeferredDelete(deleteRun, refreshRuns);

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
      if (stale.length === 0) return r;
      const next = { ...r };
      for (const id of stale) delete next[id];
      return next;
    });
  }, [tabIdsKey]);

  const patch = (p: Partial<RequestDef>) => applyTabs((s) => updateActiveDef(s, p));

  /** Banner button on a plain-text auth credential: save it as a secret variable in the active environment. */
  const convertLiteral = (path: string) => {
    if (!isAuthSecretPath(path)) return;
    const result = convertLiteralToVariable(activeEnv, def.auth, path);
    if (!result.ok) return;
    setEnvironments((cur) => cur.map((e) => (e.id === result.env.id ? result.env : e)));
    patch({ auth: result.auth });
  };

  const [prodConfirm, setProdConfirm] = useState<(ProductionAsk & { envId: string | null; target: RequestTarget }) | null>(null);
  const currentEnvId = activeEnv?.id ?? null;
  useEffect(() => {
    setProdConfirm((ask) => (ask && ask.envId !== currentEnvId ? null : ask));
  }, [currentEnvId]);
  /** Send, after asking first when the active environment is flagged production (and the setting is on). */
  const requestSend = () => {
    if (def.url.trim() === "") return;
    // Everything below belongs to the tab the send started in, even if the user switches tabs meanwhile.
    const tabId = activeId;
    if (watch(sendItem(tabId))?.running) return;
    const environment = captureRunEnvironment(activeEnv);
    let start = startSend(scriptRef.current);
    const job = sendJob(tabId, def, activeEnv, {
      vars: () => {
        start = startSend(scriptRef.current);
        return scriptRef.current.vars;
      },
      onAnswer: ({ outcome, entry, context, vars, changes }: SendAnswer) => {
        if (changes) commitScriptVars(applySendChanges(scriptRef.current, start, changes));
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
      ask: { env: activeEnv, what: "Send", show: (question) => setProdConfirm(question && { ...question, envId: currentEnvId, target: requestTarget(def, sendVars, storedSecrets()) }) },
      onStarted: () => {
        applyTabs((s) => promote(s, tabId));
        patchRuntime(tabId, { pane: "response" });
      },
    });
  };

  /** Cancels the send in the tab on screen; other tabs keep going. */
  const cancel = () => sending && stop(sending.id);

  /** Takes back the sample response a save left behind, unless it has been replaced since. */
  const removeSample = (exampleId: string, sample: SampleResponse) => attemptSave(removeSampleKey(exampleId), (latest) => {
    const plan = planRemoveSample(latest, exampleId, sample);
    if ("gone" in plan) return "gone";
    if (!commitCollections(plan.next)) return "refused";
    for (const t of tabsRef.current.tabs) {
      const shown = runtimeRef.current[t.id];
      if (t.def.id === exampleId && shown?.outcomeIsSample && !shown.shownHistoryId) patchRuntime(t.id, { outcome: null, outcomeIsSample: false });
    }
    toast.show({ message: "Removed the sample response.", onUndo: () => setCollections((c) => setExampleResponse(c, exampleId, sample)) });
    return "saved";
  });

  /** Saves a tab's request or example where it already lives. */
  const saveTab = (tabId: string) => {
    const tab = tabsRef.current.tabs.find((t) => t.id === tabId);
    if (!tab) return;
    const copy = structuredClone(tab.def);
    const submitted = latestCollections();
    attemptSave(saveKey(copy.id), (latest) => {
      const plan = planSave(latest, submitted, copy);
      if ("gone" in plan) {
        if (plan.gone) notSaved(copy.name, plan.gone);
        return "gone";
      }
      const stale = staleSample(latest, copy);
      if (!commitCollections(plan.next)) return "refused";
      const message = locate(latest, copy.id)?.kind === "request" ? `Saved "${copy.name}".` : `Saved example "${copy.name}".`;
      if (stale) {
        toast.show({ message: `${message} Its sample response is from an earlier version of the request.`, action: { label: "Remove sample", onAction: () => removeSample(copy.id, stale) } });
      } else notify(message);
      return "saved";
    }, { ...saveTarget(copy.id, copy.name), covered: () => holds(latestCollections(), copy) });
  };

  const saveCurrent = () => {
    if (located?.kind === "request" || located?.kind === "example") saveTab(activeId);
    else {
      cancelSave(saveKey(def.id));
      setDialog({ type: "save", dest: null });
    }
  };

  /** Keeps the live response as the open example's sample, with the request that got it when that differs. */
  const setSample = (sample: SentSample) => {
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
        applyTabs((s) => s.tabs.reduce((acc, t) => t.def.id === id ? updateTabDef(acc, t.id, (d) => followSample(d, before.example.request, sample.def, replaced.example.request)) : acc, s));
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
    return {
      all: stored.every(([, ok]) => ok) && !pendingSaves.hasPending,
      environments: stored.some(([store, ok]) => store === "environments" && ok),
    };
  };
  const onRetry = () => {
    // The other sections read them again, so what they show next includes what was just stored.
    if (retrySaves().environments) shell.onDataChanged(["environments"]);
  };
  const retrySavesRef = useRef(retrySaves);
  retrySavesRef.current = retrySaves;
  useEffect(() => {
    setPendingWrites(() => retrySavesRef.current().all);
    return () => setPendingWrites(null);
  }, []);
  /** Reads what other sections and imports stored since; anything refused here is applied on top. */
  const reloadEnvironments = () => write("environments");

  const expand = (...ids: (string | null | undefined)[]) =>
    setExpanded((set) => {
      const next = new Set(set);
      for (const id of ids) if (id) next.add(id);
      return next;
    });

  const toggle = (id: string) =>
    setExpanded((set) => {
      const next = new Set(set);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  /**
   * Opens a request in a tab: a preview tab (single click) unless `permanent`. `load` replaces the working copy
   * of a tab that is already open (history, batch run). Returns the tab and whether it starts with a clean slate.
   */
  const openTab = (d: RequestDef, o: { permanent?: boolean; load?: boolean } = {}) => {
    const before = tabsRef.current;
    const next = applyTabs((s) => openInTab(s, d, { preview: !o.permanent, load: o.load, hasWork, mayReplaceBlank: (t) => !savedVersionOf(t.def, collections) && !runtime[t.id]?.outcome }));
    const isNew = !before.tabs.some((t) => t.id === next.activeId);
    // The CSV run of a tab that was closed goes on, so its request opens on it.
    if (isNew) setRuntime((r) => ({ ...r, [next.activeId]: watch(csvItem(d.id))?.running ? { ...INITIAL_RUNTIME, pane: "batch", batchVisited: true } : INITIAL_RUNTIME }));
    else if (o.load)
      patchRuntime(next.activeId, { outcome: null, scriptRun: null, scriptVarsAfter: undefined, outcomeIsSample: false, sampleLabel: undefined, shownHistoryId: null });
    // Clicking a request that is already open must not take away what its tab is showing, a running batch above all.
    const shown = runtimeRef.current[next.activeId];
    const nowOpen = next.tabs.find((t) => t.id === next.activeId);
    const showsResults = !!shown && ((!!nowOpen && isBusy(nowOpen)) || !!shown.outcome || shown.pane === "batch");
    if (isNew || o.load || !showsResults) showRequest(next.activeId);
    setOpenRun(null);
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
      toast.show({
        message: `Cleared ${total} ${total === 1 ? "send" : "sends"} from history`,
        onUndo: () => {
          for (const w of unsaved) keepSend(w.entry, w.context);
          setHistory((now) => [...unsaved.map((w) => w.entry), ...now]);
          cleared.undo();
          runSaved("send");
        },
        onExpire: () => void cleared.commit().catch(() => notify("Could not clear all sends from history. The rest are back in the list.")),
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

  /** Shows the CSV run of a request that is going on, in its tab, or in a new one when that was closed. */
  const showCsvRun = (request: RequestDef) => {
    const { tabs, closed } = tabsRef.current;
    const open = tabs.find((t) => t.def.id === request.id);
    const gone = closed.find((t) => t.def.id === request.id);
    if (open) activateTab(open.id);
    else if (gone) applyTabs((s) => reopenClosed(s, gone.id));
    else {
      const found = locate(latestCollections(), request.id);
      openDef(found?.kind === "request" || found?.kind === "example" ? found.node.request : request, true);
    }
    setOpenRun(null);
    patchRuntime(tabsRef.current.activeId, { pane: "batch", batchVisited: true });
  };

  const openExample = (ex: RequestExample, permanent = false) => {
    const { id, isNew } = openTab(ex.request, { permanent });
    if (isNew && ex.response) patchRuntime(id, { outcome: sampleOutcome(ex, ex.response, envVars), outcomeIsSample: true, runEnvironment: undefined, pane: "response" });
    // An open example goes back to its response, unless its tab is on a batch run.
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
    setOpenRun(null);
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
    const open = tabsRef.current.tabs.find((t) => t.def.id === h.def.id);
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
        const tab = tabsRef.current.tabs.find((t) => t.id === kept.tabId);
        const undone = undoLoad(tabsRef.current, kept, !!tab && isBusy(tab));
        applyTabs(() => undone.state);
        patchRuntime(undone.tabId, kept.response);
        showRequest(undone.tabId);
      },
    });
  };

  /** Loads the request a batch run was made from, and shows the Batch run pane. */
  const openRunRequest = (run: { id: string; request: RequestDef; csvName: string }) => {
    const showBatch: Partial<TabRuntime> = { pane: "batch", batchVisited: true };
    const aside = openAside({ kind: "run", id: run.id }, run.request, false);
    if (aside) {
      patchRuntime(aside.tabId, showBatch);
      notify(`Showing the request from the batch run of ${run.csvName} in its own tab.`);
      return;
    }
    const { id } = openTab(run.request, { permanent: true, load: true });
    applyTabs((s) => promote(s, id));
    patchRuntime(id, showBatch);
    notify(`Loaded the request from the batch run of ${run.csvName}.`);
  };

  const sent = sentSample(rt);

  const startExample = (requestId: string) => {
    const found = locate(collections, requestId);
    if (found?.kind !== "request") return;
    const fromEditor = def.id === requestId || (located?.kind === "example" && located.node.id === requestId);
    const base = fromEditor ? def : found.node.request;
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
        expand(a.dest.collectionId, a.dest.folderId);
        openDef(r, true);
        setRenamingId(r.id);
        break;
      }
      case "new-folder": {
        const f = newFolder("New folder");
        setCollections((c) => insertAt(c, a.dest, [f]));
        expand(a.dest.collectionId, a.dest.folderId);
        setRenamingId(f.id);
        break;
      }
      case "add-example":
        startExample(a.requestId);
        break;
      case "rename":
        setCollections((c) => rename(c, a.id, a.name));
        applyTabs((s) => ({ ...s, tabs: s.tabs.map((t) => (t.def.id === a.id ? { ...t, def: { ...t.def, name: a.name } } : t)) }));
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
    const used = toolsUsingRequests(libraryStore.get().tools, idsRemovedBy(collections, a.id));
    if (used.length > 0) {
      setDialog({ type: "delete-used", action: a, tools: used.map((t) => t.name || "(unnamed)") });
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
      notify(`Could not delete ${a.label}: local storage is full.`);
      return;
    }
    // Tabs showing what was deleted stay open, now unsaved (and Undo makes them saved again).
    const isOrphaned = (t: RequestTab) => locate(collections, t.def.id) && !locate(taken.collections, t.def.id);
    const orphaned = tabsRef.current.tabs.filter(isOrphaned).length;
    if (orphaned) applyTabs((s) => ({ ...s, tabs: s.tabs.map((t) => isOrphaned(t) ? { ...t, loaded: undefined } : t) }));
    const note = orphaned === 0 ? "" : `. ${orphaned === 1 ? "Its open tab stays" : `${orphaned} open tabs stay`} as unsaved ${orphaned === 1 ? "request" : "requests"}`;
    const links = undoOfDelete(settled);
    const undo = () => {
      libraryStore.update((now) => {
        const next = { ...now, collections: taken.restore(now.collections) };
        return { ...next, suites: links.relink(now, next) };
      });
      // Without room for both, the request comes back alone and the cases keep their copies.
      if (!locate(latestCollections(), a.id)) setCollections((c) => taken.restore(c));
    };
    toast.show({ message: `Deleted ${a.label}${note}`, onUndo: undo, onExpire: links.end });
  };

  const addCollection = () => {
    const c = newCollection("New collection");
    setCollections((list) => [...list, c]);
    expand(c.id);
    setRenamingId(c.id);
  };

  /** Entries whose files the desktop app holds, so an export could carry them. */
  const certificateFileCount = () => (isTauri() ? loadCertificates().filter((c) => !c.needsFile).length : 0);

  const exportWorkspace = async (includeSecrets: boolean, includeCertificateFiles = false) => {
    try {
      const certificates = await certificatesForExport(loadCertificates(), includeCertificateFiles && isTauri());
      const { collections, suites, flows, tools } = libraryStore.get();
      const result = await saveTextFile("rest-runner-export.json", toWorkspaceFile(collections, environments, { includeSecrets, suites, flows, tools, certificates }), "REST Runner export", "json");
      if (result.saved) notify(result.path ? `Exported to ${result.path}` : "Export downloaded.");
    } catch (e) {
      notify(`Could not export: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  /** Asks about secret values and certificate files first when there are any to ask about. */
  const startExport = () => {
    if (secretValues(environments).length > 0 || certificateFileCount() > 0) setExportDialog(true);
    else void exportWorkspace(false);
  };

  /** Opens the sidebar on the variables this request uses. */
  const openVariables = useCallback((show?: string) => {
    if (show === "all") showAllVariables();
    else showOwnVariables();
    openSidePanel("variables");
  }, []);

  /** Opens what quick open picked. */
  const openItem = (item: QuickItem, permanent = false) => {
    switch (item.kind) {
      case "command":
        openCurlDialog({ text: item.payload ?? "", openIn: "new" });
        break;
      case "request":
      case "example": {
        const found = locate(collections, item.id);
        if (found?.kind === "request") {
          expand(found.collection.id, ...found.path.map((f) => f.id));
          openDef(found.node.request, permanent);
        } else if (found?.kind === "example") {
          expand(found.collection.id, ...found.path.map((f) => f.id), found.node.id);
          openExample(found.example, permanent);
        } else notify("That item no longer exists.");
        break;
      }
      case "history": {
        void openSend(history.find((x) => x.id === item.id) ?? ({ id: item.id, listed: true } as HistoryEntry), permanent);
        break;
      }
      case "batch-run":
        setOpenRun(item.id);
        break;
    }
  };

  // Testing and Flows can edit environments too (in their Variables panel), so read them again on coming back.
  useEffect(() => {
    if (shell.section === "requests") reloadEnvironments();
  }, [shell.section]);

  const lastCommand = useRef<number | null>(null);
  useEffect(() => {
    if (!command || lastCommand.current === command.nonce) return;
    lastCommand.current = command.nonce;
    if (command.type === "clear-history") void clearHistory();
    else if (command.type === "show-csv-run") showCsvRun(command.request);
    else if (command.type === "edit-environments") {
      reloadEnvironments();
      setFocusVarId(command.varId);
      setShowEnvEditor(true);
    } else if (command.type === "environments-changed") reloadEnvironments();
    else if (command.type === "action") {
      const a = command.action;
      if (a.type === "send") {
        if (def.url.trim() === "") notify("Enter a URL to send.");
        else requestSend();
      } else if (a.type === "open-batch") openBatch();
      else if (a.type === "new-request") openNewTab();
      else if (a.type === "new-collection") {
        openSidebar();
        addCollection();
      } else if (a.type === "export-workspace") startExport();
      else if (a.type === "clear-history") void clearHistory();
      else if (a.type === "import-curl") openCurlDialog();
    } else if (command.type === "open") openItem(command.item, command.permanent);
  }, [command]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!active || showEnvEditor || dialog !== null) return;
      // Tab commands work from anywhere in Requests, including a text field and the batch run view.
      if (handleTabKey.current(e)) return;
      if (openRun !== null) return;
      if (matchesShortcut("send", e)) {
        e.preventDefault();
        void requestSend();
      }
      if (matchesShortcut("save", e)) {
        e.preventDefault();
        saveCurrent();
      }
      if (matchesShortcut("rename", e)) {
        e.preventDefault();
        showRequest(tabsRef.current.activeId);
        setRenamingName(true);
      }
      if (matchesShortcut("toggle-sidebar", e)) {
        e.preventDefault();
        toggleSidebarRef.current(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [requestSend, saveCurrent, openRun, showEnvEditor, dialog, active]);

  const startSplitDrag = (e: React.PointerEvent) => {
    const el = inspectorRef.current;
    if (!el) return;
    e.preventDefault();
    const rect = el.getBoundingClientRect();
    if (rect.width < MIN_COLUMN * 2) return;
    const onMove = (ev: PointerEvent) => {
      const x = Math.min(rect.width - MIN_COLUMN, Math.max(MIN_COLUMN, ev.clientX - rect.left));
      setSplit(x / rect.width);
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      document.body.classList.remove("dragging-split");
    };
    document.body.classList.add("dragging-split");
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const onSplitKey = (e: React.KeyboardEvent) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const width = inspectorRef.current?.getBoundingClientRect().width ?? 1200;
    const min = MIN_COLUMN / width;
    setSplit((s) => Math.min(1 - min, Math.max(min, s + (e.key === "ArrowLeft" ? -0.02 : 0.02))));
  };

  const usedNames = useMemo(() => requestPlaceholders(def), [def]);
  const batchColumns = pane === "batch" ? rt.batchColumns : undefined;
  const placeholderVars = useMemo(() => csvPlaceholderMarkers(sendVars, batchColumns), [sendVars, batchColumns]);
  const unfilled = unresolvedPlaceholders(def, sendVars);

  // The status bar shows this request's unfilled count and certificate state. Debounced like the URL bar's dot.
  const patchRef = useRef(patch);
  patchRef.current = patch;
  const skipCertificate = useCallback((skip: boolean) => patchRef.current({ noCertificate: skip || undefined }), []);
  const unfilledCount = unresolvedPlaceholders(def, placeholderVars).length;
  const skippedCertificate = !!def.noCertificate;
  const finalUrl = resolvedUrl(def, sendVars);
  useEffect(() => {
    const t = window.setTimeout(() => {
      const match = matchCertificate(finalUrl, certificateList);
      setRequestStatus({
        unfilled: unfilledCount,
        certInUse: match.client && !skippedCertificate ? match.client.name || "(unnamed)" : null,
        url: finalUrl,
        skipped: skippedCertificate,
        onSkip: skipCertificate,
      });
    }, 150);
    return () => window.clearTimeout(t);
  }, [unfilledCount, finalUrl, skippedCertificate, certificateList, skipCertificate]);
  const foldRequest = pane === "batch" && batchWide && openRun === null;

  // The request column's tab row must never overlap itself: when the column is too narrow for it, the response column is hidden.
  const [responseHidden, setResponseHidden] = useState(false);
  const measureFold = useCallback(() => {
    const el = inspectorRef.current;
    const row = el?.querySelector<HTMLElement>(".request-col .req-tabs");
    if (!el || !row || row.clientWidth === 0) return;
    const needed = tabRowNeededWidth(row);
    const stacked = getComputedStyle(el).getPropertyValue("--request-panes-stacked") === "1";
    const shown = unfoldedRequestWidth(el.getBoundingClientRect().width, splitRef.current, MIN_COLUMN, stacked);
    setResponseHidden(nextResponseHidden(needed, shown));
  }, []);
  // After every render, since the tab, the body type and the certificate chip all change what the row holds.
  useLayoutEffect(() => {
    measureFold();
  });
  useEffect(() => {
    const el = inspectorRef.current;
    if (!el) return;
    const ro = new ResizeObserver(measureFold);
    ro.observe(el);
    return () => ro.disconnect();
  }, [measureFold]);
  const summaryTarget = foldRequest ? requestTarget(def, sendVars, storedSecrets()) : null;
  const summaryUrl = !summaryTarget ? "" : "url" in summaryTarget ? summaryTarget.url : maskSentUrl(def.url, def, storedSecrets());
  const guard = guardFor(activeEnv);
  const curlBanner = curlBanners[activeId];
  const curlBannerView =
    curlBanner && (def === curlBanner.literal || def === curlBanner.withVars) ? (
      <CurlBanner
        summary={curlBanner.summary}
        swaps={curlBanner.swaps}
        envName={curlBanner.envName}
        usingVars={def === curlBanner.withVars}
        notes={curlBanner.notes}
        onToggleVars={() => {
          const next = def === curlBanner.withVars ? curlBanner.literal : curlBanner.withVars;
          if (next) applyTabs((s) => updateTabDef(s, activeId, () => next));
        }}
        onUndo={() => undoCurl(activeId)}
        onDismiss={() => dropCurlBanner(activeId)}
        onKeepJson={() => {
          const graphqlDef = def;
          applyTabs((s) => updateTabDef(s, activeId, () => graphqlToJsonRequest(graphqlDef)));
          dropCurlBanner(activeId);
          toast.show({ message: "Kept the body as JSON", onUndo: () => applyTabs((s) => updateTabDef(s, activeId, () => graphqlDef)) });
        }}
      />
    ) : undefined;
  // The store's are complete for this request. One of this session may not be in it yet.
  const olderSends = sendsOf.requestId === def.id ? sendsOf.list : [];
  const olderIds = new Set(olderSends.map((o) => o.id));
  const requestSends = [...history.filter((h) => !olderIds.has(h.id)), ...olderSends];
  const moreSends = sendsOf.requestId === def.id && sendsOf.hasMore;
  const sends = earlierSends(requestSends, runs.filter((r) => !runDelete.hidden.has(r.id)), def);
  const openBatch = () => {
    // A batch belongs to its tab, so the tab must not be replaced as a preview.
    applyTabs((s) => promote(s, activeId));
    patchRuntime(activeId, { pane: "batch", batchVisited: true });
  };

  const paneTabs = (showSelection: boolean) => (
    <>
      <button role="tab" aria-selected={showSelection && pane === "response"} className={showSelection && pane === "response" ? "on" : ""} onClick={() => setPane("response")}>
        Response
      </button>
      <button role="tab" aria-selected={showSelection && pane === "batch"} className={showSelection && pane === "batch" ? "on" : ""} onClick={openBatch}>
        {batchRunning && <span className="pulse-dot" aria-label="Running" />}
        Batch run
      </button>
    </>
  );
  const compactShowingRequest = compactPane === "request" && !foldRequest;
  const singlePane = foldRequest || responseHidden;
  const inspectorLayout = singlePane ? (compactShowingRequest ? "response-hidden" : "request-folded") : "";

  /** The collections tree, used by the switcher popover and by the sidebar. `afterOpen` runs after a request is opened for keeps. */
  const renderTree = (cols: Collection[], expandedIds: Set<string>, afterOpen: () => void) => (
    <CollectionTree
      collections={cols}
      activeId={openRun === null ? def.id : null}
      expanded={expandedIds}
      onToggle={toggle}
      renamingId={renamingId}
      onRenamingChange={setRenamingId}
      onOpenRequest={(node, permanent) => {
        openDef(node.request, permanent);
        afterOpen();
      }}
      onOpenExample={(_node, ex, permanent) => {
        openExample(ex, permanent);
        afterOpen();
      }}
      onAction={onTreeAction}
      onMakeTool={shell.onMakeTool}
      toolsUsing={(ids) => toolsUsingRequests(libraryStore.get().tools, ids).map((t) => t.name || "(unnamed)")}
    />
  );

  /**
   * Show the open request in the sidebar, opening the sidebar if it is closed. `crumb` is the index of a breadcrumb
   * segment (collection, then folders): the sidebar scrolls to that one instead of the request.
   */
  const revealActive = (crumb?: number) => {
    const found = locate(collections, def.id);
    if (found?.kind === "request" || found?.kind === "example") {
      expand(found.collection.id, ...found.path.map((f) => f.id), ...(found.kind === "example" ? [found.node.id] : []));
      openSidebar();
      setSideTab("collections");
      setSideQuery("");
      const ids = [found.collection.id, ...found.path.map((f) => f.id)];
      scrollActiveIntoView(crumb !== undefined ? ids[crumb] : undefined, sideOpen ? 60 : 340);
    } else notify("This request is not saved in a collection yet.");
  };

  const sideCollections = filterCollections(collections, sideQuery);
  const sideExpanded = sideQuery.trim() !== "" ? allNodeIds(sideCollections) : expanded;
  const sidebarEl = (sideOverlay ? sideOpen : sideMounted) ? (
    <RequestsSidebar
      tab={sideTab}
      onTab={(t) => {
        setSideTab(t);
        setSideQuery("");
      }}
      query={sideQuery}
      onQuery={setSideQuery}
      tree={sideCollections.length > 0 ? renderTree(sideCollections, sideExpanded, closeOverlay) : null}
      noCollections={collections.length === 0}
      history={history}
      currentHistoryId={shownHistoryId}
      onOpenHistory={(h) => {
        void openSend(h);
        closeOverlay();
      }}
      onNewRequest={() => {
        openDef(newRequest(), true);
        closeOverlay();
      }}
      onFromCurl={() => {
        const dest = activeDest();
        openCurlDialog({ dest, saveTicked: dest !== null });
        closeOverlay();
      }}
      menu={[
        { label: "New collection", onSelect: addCollection },
        { label: "Import…", onSelect: openImportDialog, title: "Import collections and environments from Postman, Insomnia, Bruno, .env or REST Runner files" },
        { label: "Export workspace…", onSelect: startExport, title: "Export collections, environments, test suites, flows and tools to one file" },
      ]}
      overlay={sideOverlay}
      onClose={closeOverlay}
    />
  ) : null;
  // Docked, the sidebar sits in a slot whose width animates; it stays mounted until the close has finished.
  const sidebar = sideOverlay ? (
    sidebarEl && <ExitDiv className="side-overlay-wrap">{sidebarEl}</ExitDiv>
  ) : (
    <div className={`side-slot ${sideOpen ? "open" : ""}`} inert={!sideOpen}>
      {sidebarEl}
    </div>
  );

  return (
    <VariablesProvider
      environments={environments}
      activeEnvId={activeEnvId}
      scriptVars={scriptVars}
      setEnvironments={setEnvironments}
      setActiveEnvId={setActiveEnvironmentId}
      changeScriptVar={changeScriptVar}
      onShowInSidebar={openVariables}
      batchColumns={batchColumns}
    >
    <div className="mode requests-mode" onKeyDownCapture={preventRepeatedButtonActivation}>
      <TopBar
        mode="requests"
        onQuickOpen={shell.onQuickOpen}
        searchPlaceholder="Jump to a request, example, run or history…"
        environments={environments}
        activeEnvId={activeEnvId}
        onEnvChange={setActiveEnvironmentId}
        onEditEnvironments={() => {
          setFocusVarId(undefined);
          setShowEnvEditor(true);
        }}
      />
      <SecretStatusBanner variant="shell" hasSecrets={hasSecretVars(environments)} />
      <div className="requests-body" ref={bodyRef} data-sidebar-animate={sideAnimating ? "true" : undefined} style={{ "--side-w": `${sideNav.width}px` } as React.CSSProperties}>
        {sidebar}
        {!sideOverlay && sideOpen && <div className="nav-resize requests-nav-resize" {...navHandleProps(sideNav)} />}
        {sideOverlay && overlayOpen && <ExitDiv className="side-scrim" onClick={closeOverlay} aria-hidden />}
        <div className="requests-main">
        {showTabBar(tabs.tabs) && (
          <RequestTabBar
            tabs={tabs.tabs}
            activeId={activeId}
            collections={collections}
            dirtyIds={dirtyIds}
            busyIds={busyIds}
            canReopen={tabs.closed.length > 0}
            onActivate={activateTab}
            onClose={closeTabById}
            onNew={openNewTab}
            onNewFromCurl={() => openCurlDialog()}
            onPin={(id) => applyTabs((s) => pin(s, id))}
            onUnpin={(id) => applyTabs((s) => unpin(s, id))}
            onDuplicate={(id) => applyTabs((s) => duplicateTab(s, id))}
            onReveal={revealTab}
            onCloseOthers={closeOtherTabs}
            onCloseSaved={closeSavedTabs}
            onReopen={reopenLast}
          />
        )}
      {openRun !== null && (
        <main className="workspace full-view">
          <RunExplorer
            runId={openRun}
            onBack={() => setOpenRun(null)}
            onOpenRun={setOpenRun}
            onLoadRequest={openRunRequest}
            onDelete={(id) => {
              const name = runs.find((r) => r.id === id)?.csvName;
              runDelete.request(id, `Deleted the batch run${name ? ` of ${name}` : ""}`);
              setOpenRun(null);
            }}
          />
        </main>
      )}

      {foldRequest && (
        <div className="request-summary-bar" aria-label="Request">
          <span className={`method m-${def.method.toLowerCase()}`}>{def.method}</span>
          <strong className="request-summary-name" title={def.name}>
            {def.name || "Untitled request"}
          </strong>
          <span className="request-summary-url mono" title={summaryUrl}>
            {readableUrl(summaryUrl)}
          </span>
          <button className="secondary" onClick={() => showRequest(activeId)} title="Show the request again. The batch results stay where they are.">
            Edit request
          </button>
        </div>
      )}
      {!foldRequest && openRun === null && (
        <div className={`compact-pane-switch ${responseHidden ? "can-reveal" : ""}`}>
          <div className="segmented" role="tablist" aria-label="Request and results">
            <button role="tab" aria-selected={compactShowingRequest} className={compactShowingRequest ? "on" : ""} onClick={() => showRequest(activeId)}>
              Request
            </button>
            {paneTabs(!compactShowingRequest)}
          </div>
        </div>
      )}
      <div
        className={`inspector ${inspectorLayout} ${foldRequest ? "" : `compact-${compactPane}`}`}
        hidden={openRun !== null}
        ref={inspectorRef}
        // Percent-sized factors: with factors below 1, a column held at its minimum width would leave the rest unused.
        style={{ "--split-a": `${split * 100}fr`, "--split-b": `${(1 - split) * 100}fr` } as React.CSSProperties}
      >
        <section className="request-col" id="request-panel" role="tabpanel" aria-label="Request">
          <RequestCrumb
            crumbs={crumbs}
            name={def.name}
            status={dirtyIds.has(activeId) ? null : savedVersion ? "Saved" : "Not saved"}
            onReveal={(i) => revealActive(i)}
            renaming={renamingName}
            onRenamingChange={setRenamingName}
            onRename={(name) => {
              // A saved request is renamed where it is saved too, like renaming it in the tree.
              if (locate(collections, def.id)) {
                setCollections((c) => rename(c, def.id, name));
                applyTabs((st) => ({ ...st, tabs: st.tabs.map((t) => (t.def.id === def.id ? { ...t, def: { ...t.def, name } } : t)) }));
              } else patch({ name });
            }}
          />
          <RequestEditor
            key={activeId}
            def={def}
            onChange={patch}
            envVars={sendVars}
            placeholderVars={placeholderVars}
            envName={activeEnv?.name}
            onConvertLiteral={convertLiteral}
            onEnter={() => void requestSend()}
            detailsKey={DETAILS_KEY}
            scriptVars={scriptVars}
            onOpenVariables={openVariables}
            onPasteCurl={(text) => importCurl(text)}
            onReplaceFromCurl={() => openCurlDialog({ openIn: "active" })}
            banner={curlBannerView}
            sendSlot={
              <SendButton
                sending={!!sending}
                label={guard ? guard.send : "Send"}
                warn={unfilled.length > 0}
                guarded={!!guard}
                style={guardStyle(guard) as React.CSSProperties | undefined}
                disabled={def.url.trim() === ""}
                title={unfilled.length > 0 ? `Single send leaves ${unfilled.map((n) => `{{${n}}}`).join(", ")} as written` : "Send (Ctrl/Cmd + Enter)"}
                onSend={() => void requestSend()}
                onCancel={cancel}
              />
            }
            menuItems={[
              { label: "Save",
                mark: savedVersion && isDirty ? <DotIcon size={7} label="•" /> : undefined, hint: `${MOD_KEY} S`, onSelect: saveCurrent },
              ...(located?.kind === "request" || located?.kind === "example"
                ? [{ label: "Save as example", title: "Keep the current payload as a named example of this request", onSelect: () => startExample(located.node.id) }]
                : []),
              ...(located?.kind === "example" && sent ? [{ label: "Set sample response", title: "Keep the last response as this example's sample response", onSelect: () => setSample(sent) }] : []),
              { label: "Run with CSV…", title: "Send this request once per CSV row", onSelect: openBatch },
            ]}
          />
          {shell.section === "requests" && !foldRequest && openRun === null && (
            <UnsavedBar
              key={`unsaved-${activeId}`}
              kind={dirtyIds.has(activeId) ? (savedVersion ? "changed" : "new") : null}
              shortcut={`${MOD_KEY} S`}
              onSave={saveCurrent}
              onDiscard={() => {
                if (!savedVersion) return;
                pendingSaves.discard(def.id);
                setHasPendingSaves(pendingSaves.hasPending);
                const discarded = structuredClone(def);
                applyTabs((s) => updateTabDef(s, activeId, () => structuredClone(savedVersion)));
                const restored = tabsRef.current.tabs.find((tab) => tab.id === activeId)?.def;
                toast.show({
                  message: "Discarded request changes",
                  onUndo: () => {
                    const current = tabsRef.current.tabs.find((tab) => tab.id === activeId)?.def;
                    if (current === restored) applyTabs((s) => updateTabDef(s, activeId, () => discarded));
                    else notify(`Undo did nothing: "${discarded.name || "Untitled request"}" ${current ? "was changed after the discard, and the newer version is kept" : "is no longer open"}.`);
                  },
                });
              }}
            />
          )}
        </section>

        <div
          className="splitter"
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize request and response columns"
          aria-valuenow={Math.round(split * 100)}
          aria-valuemin={0}
          aria-valuemax={100}
          tabIndex={0}
          onPointerDown={startSplitDrag}
          onKeyDown={onSplitKey}
          onDoubleClick={() => setSplit(0.55)}
        />

        <section className="response-col" id="response-panel" aria-label="Response">
          <div className="pane-switch">
            <div className="segmented" role="tablist" aria-label="Response or batch run">
              {paneTabs(true)}
            </div>
          </div>
          <div className="response-main" hidden={pane !== "response"}>
            <ResponsePane
              key={activeId}
              outcome={outcome}
              sending={!!sending}
              onCancel={cancel}
              runEnvironment={sending ? sending.view.environment : rt.runEnvironment}
              currentEnvironment={activeEnv}
              isSample={outcomeIsSample}
              sampleLabel={sampleLabel}
              scripts={scriptRun}
              scriptVars={scriptVarsAfter}
              bodyNote={
                outcomeIsSample && rt.responseNotKept
                  ? "This send's response body and headers were not kept. Sends made before this version, or dropped when storage was full, keep only their status."
                  : undefined
              }
              errorHint={
                rt.runEnvironment?.environmentName
                  ? "Check that the server is reachable from this computer, or switch environments."
                  : undefined
              }
              earlier={
                sends.length > 0 ? (
                  <EarlierSendsSelect
                    items={sends}
                    currentId={shownHistoryId}
                    envName={activeEnv?.name}
                    history={requestSends}
                    hasMore={moreSends}
                    onShowMore={() => setSendsLimit((n) => n + EARLIER_SENDS_PAGE)}
                    onOpen={(item) => (item.kind === "send" ? void openSend(item.entry) : setOpenRun(item.run.id))}
                  />
                ) : undefined
              }
            />
          </div>
          {tabs.tabs
            .filter((t) => runtime[t.id]?.batchVisited || isBatchRunning(t))
            .map((t) => (
              <div className="batch-main" key={t.id} hidden={t.id !== activeId || pane !== "batch"}>
                <TabBatch
                  tab={t}
                  envVars={envVars}
                  scriptVars={scriptVars}
                  environment={activeEnv}
                  patchRuntime={patchRuntime}
                  onOpenRun={setOpenRun}
                />
              </div>
            ))}
        </section>
      </div>
        </div>
        {shell.section === "requests" && (
          <VariablesPanel
            used={usedNames}
            scope="This request"
            onEditEnvironments={(varId) => {
              setFocusVarId(varId);
              setShowEnvEditor(true);
            }}
            onSwitchEnvironment={setActiveEnvironmentId}
          />
        )}
      </div>

      {curlDialog && (
        <CurlImportDialog
          initialText={curlDialog.text}
          initialOpenIn={curlDialog.openIn}
          initialDest={curlDialog.dest}
          saveTicked={curlDialog.saveTicked}
          collections={collections}
          environment={activeEnv}
          certificates={certificateList}
          onCreate={createFromCurl}
          onEdit={() => cancelSave("curl")}
          onClose={() => setCurlDialog(null)}
        />
      )}
      {dialog?.type === "save" && (
        <SaveRequestDialog
          collections={collections}
          initialName={def.name}
          initialDest={dialog.dest}
          onClose={() => setDialog(null)}
          onEdit={() => cancelSave("dialog")}
          onSave={(name, choice) => attemptSave("dialog", (latest) => {
            const copy = { ...structuredClone(def), name };
            const plan = planInsert(latest, choice, [requestNode(copy)]);
            if ("gone" in plan) {
              notSaved(name, plan.gone);
              return "gone";
            }
            if (!commitCollections(plan.next)) return "refused";
            const { dest } = plan;
            applyTabs((t) => updateTabDef(t, activeId, (current) => current === def ? copy : current));
            expand(dest.collectionId, dest.folderId);
            setDialog(null);
            notify(`Saved "${name}".`);
            return "saved";
          })}
        />
      )}
      {dialog?.type === "delete-many" && (
        <Modal label={`Delete ${dialog.kind}`} onClose={() => setDialog(null)} className="small-modal">
          <div className="modal-head">
            <h3>Delete {dialog.action.label}?</h3>
          </div>
          <div className="dialog-body">
            <p>
              This {dialog.kind} and the {dialog.count} requests in it will be deleted. You can undo it from the message that appears for a few seconds.
            </p>
          </div>
          <div className="modal-foot">
            <button className="secondary" onClick={() => setDialog(null)} autoFocus>
              Cancel
            </button>
            <span className="flex-gap" />
            <button
              className="secondary danger"
              onClick={() => {
                const a = dialog.action;
                setDialog(null);
                requestDelete(a, true);
              }}
            >
              Delete {dialog.count} requests
            </button>
          </div>
        </Modal>
      )}
      {dialog?.type === "delete-used" && (
        <Modal label="Delete request used by tools" onClose={() => setDialog(null)} className="small-modal">
          <div className="modal-head">
            <h3>Delete {dialog.action.label}?</h3>
          </div>
          <div className="dialog-body">
            <p>{deleteWarning("It", dialog.tools.map((name) => ({ name })))}</p>
            <ul>
              {dialog.tools.map((name) => (
                <li key={name}>{name}</li>
              ))}
            </ul>
          </div>
          <div className="modal-foot">
            <button className="secondary" onClick={() => setDialog(null)} autoFocus>
              Cancel
            </button>
            <span className="flex-gap" />
            <button
              className="secondary danger"
              onClick={() => {
                const a = dialog.action;
                setDialog(null);
                deleteNow(a);
              }}
            >
              Delete anyway
            </button>
          </div>
        </Modal>
      )}
      {dialog?.type === "move" && (
        <MoveDialog
          collections={collections}
          itemName={dialog.name}
          allow={(d) => canMove(collections, dialog.id, d)}
          onClose={() => setDialog(null)}
          onMove={(choice) => {
            let dest: Destination | undefined;
            setCollections((now) => {
              const destination = resolveDest(now, choice);
              if (!destination) return now;
              dest = destination.dest;
              return move(destination.cols, dialog.id, dest);
            });
            if (!dest) return;
            expand(dest.collectionId, dest.folderId);
            setDialog(null);
          }}
        />
      )}
      {dialog?.type === "example" && (
        <ExampleDialog
          requestName={dialog.requestName}
          initialName={dialog.exampleName}
          choice={dialog.choice.kind}
          responseLabel={dialog.choice.kind === "none" ? "" : `${dialog.choice.sample.response.status} ${dialog.choice.sample.response.statusText}`.trim()}
          onClose={() => setDialog(null)}
          onEdit={() => cancelSave("dialog")}
          onSave={(name, keepResponse) => {
            const content = exampleContent(dialog.base, keepResponse && dialog.choice.kind !== "none" ? dialog.choice.sample : null);
            // Masked now: a secret that is replaced later is no longer known. The new tab still shows the answer as it came.
            const kept = { ...content, response: redactForStorage(content.response) };
            attemptSave("dialog", (latest) => {
              const r = planExample(latest, dialog.requestId, name, kept);
              if ("gone" in r) {
                notify(`"${name}" was not saved: the request "${dialog.requestName}" was deleted.`);
                return "gone";
              }
              if (!commitCollections(r.next)) return "refused";
              expand(dialog.requestId);
              // The new example opens in its own tab; with a sample kept, that tab shows it.
              const { id } = openTab(r.example.request, { permanent: true });
              if (content.response) patchRuntime(id, { outcome: sampleOutcome(r.example, content.response, envVars), outcomeIsSample: true, runEnvironment: undefined });
              setDialog(null);
              notify(`Saved example "${name}".`);
              return "saved";
            });
          }}
        />
      )}
      {prodConfirm && prodConfirm.envId === currentEnvId && (
        <ConfirmProductionDialog
          envName={prodConfirm.envName}
          what="Send"
          requestTarget={prodConfirm.target}
          onCancel={() => setProdConfirm(null)}
          onConfirm={() => {
            setProdConfirm(null);
            if (prodConfirm.envId === currentEnvId) prodConfirm.confirm();
          }}
        />
      )}
      {showEnvEditor && (
        <EnvironmentEditor
          environments={environments}
          activeId={activeEnvId}
          onChange={(change) => {
            setEnvironments(change);
            // A function only ever puts something back.
            if (typeof change !== "function" && activeEnvId && !change.some((e) => e.id === activeEnvId)) setActiveEnvironmentId(null);
          }}
          onClose={() => setShowEnvEditor(false)}
          focusVarId={focusVarId}
        />
      )}
      {exportDialog && (
        <ExportWorkspaceDialog
          secretCount={secretValues(environments).length}
          onClose={() => setExportDialog(false)}
          certificateFileCount={certificateFileCount()}
          onExport={(include, includeCertificateFiles) => {
            setExportDialog(false);
            void exportWorkspace(include, includeCertificateFiles);
          }}
        />
      )}
      <SaveFailureNotice message={saveFailureMessage(hasPendingSaves ? recordSave(saveFailures, "collections", false) : saveFailures)} onRetry={onRetry} />
    </div>
    </VariablesProvider>
  );
}
