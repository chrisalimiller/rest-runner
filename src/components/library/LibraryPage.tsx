import { useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, useSyncExternalStore, type Ref } from "react";
import { setActiveEnvironmentId, useActiveEnvironmentId } from "../../lib/activeEnvironment";
import { locate } from "../../lib/collections";
import { storePendingWrites, UNSAVED_FIRST } from "../../lib/pendingWrites";
import { getFlowRun } from "../../lib/flows/flowRunStore";
import { flowViews, showFlow } from "../../lib/flows/flowView";
import { exportFlows, exportSuites, exportTools } from "../../lib/library/exports";
import { createItem, deleteItem, duplicateItem, renameItem, whyNotDeletable } from "../../lib/library/itemActions";
import { libraryStore, openProjectOf, setOpenProject } from "../../lib/library/libraryStore";
import { rowKey, rowsAbove, type LibraryRow } from "../../lib/library/libraryTree";
import { setNavigator, type Target } from "../../lib/library/navigate";
import { findItem, projectOfTab, tabHomes } from "../../lib/library/openTabs";
import { changeProjectName, createProject, deleteProject, moveToProject, splitIntoProject, whyNotDeleted, type Said } from "../../lib/library/projectActions";
import { rowMenu } from "../../lib/library/rowMenu";
import type { HomedList } from "../../lib/library/projects";
import { duplicateTab, isRequestTab, itemTabId, pin, unpin, type ItemKind, type ItemTab } from "../../lib/library/tabs";
import { expand, setQuery, setRenaming, toggle, toggleProject, useTreeView } from "../../lib/library/treeView";
import { publishLibrarySidebar } from "../../lib/librarySidebar";
import { csvItem } from "../../lib/runs/jobs/csv";
import { watch } from "../../lib/runs/registry";
import { hasSecretVars } from "../../lib/secretsUi";
import { matchesShortcut } from "../../lib/shortcuts";
import { copySheet } from "../../lib/sheet/sheetStore";
import { openSidePanel } from "../../lib/sidePanels";
import { resolveOpenTarget } from "../../lib/testing/openTarget";
import { listPickableRequests, type PickableRequest } from "../../lib/testing/requestSources";
import { showSuite, suiteViews } from "../../lib/testing/suiteView";
import { sampleCollection, SAMPLE_COLLECTION_NAME, sampleTool } from "../../lib/tools/sample";
import { changeTools, savedTool, toolFromPick, toolViews } from "../../lib/tools/toolView";
import { resolveToolEnvironment } from "../../lib/tools/environment";
import { distinctUsedItems, formatUsedBySummary, idsRemovedBy, usedByAny } from "../../lib/library/usedBy";
import type { HistoryEntry } from "../../lib/types";
import { ExitDiv } from "../ExitDiv";
import { forgetCanvas } from "../flows/FlowCanvas";
import { FlowPane } from "../flows/FlowPane";
import { requestActions, RequestPane } from "../request/RequestPane";
import { RequestDialogs } from "../request/RequestDialogs";
import { SaveFailureNotice } from "../request/SaveFailureNotice";
import { useRequests } from "../request/useRequests";
import { preventRepeatedButtonActivation } from "../shell/ConfirmProductionDialog";
import { keepFocus, useKeepFocus } from "../shell/focusHome";
import { SecretStatusBanner } from "../shell/SecretStatusBanner";
import { useCollapsed } from "../shell/useCollapsed";
import { ToolPane } from "../tools/ToolPane";
import { RequestPicker } from "../testing/RequestPicker";
import { useEnvironments } from "../useEnvironments";
import { useItemState } from "../useItemState";
import { forgetScroll } from "../useKeptScroll";
import { navHandleProps, useNavWidth } from "../useNavWidth";
import { useViewportWidth } from "../useViewportWidth";
import { useWorkspaceExport } from "../useWorkspaceExport";
import { VariablesProvider } from "../variables/VariablesContext";
import { showAllVariables, showOwnVariables } from "../variables/VariablesPanel";
import type { TreeHandlers } from "./LibraryTree";
import { catchSecondClick } from "./secondClick";
import { LibrarySidebar, type ExportThing, type NewThing } from "./LibrarySidebar";
import { MoveToProjectDialog } from "./MoveToProjectDialog";
import { SuiteTab } from "./SuiteTab";
import { showTabStrip, TabStrip } from "./TabStrip";
import { TabVariables } from "./TabVariables";
import { ToolLeaving } from "./ToolLeaving";
import { useItemServices } from "./useItemServices";
import "../panelsSidebarMotion.css";
import "./library.css";

/** Below this window width the sidebar floats over the editors instead of pushing them. */
const SIDEBAR_OVERLAY_BELOW = 1100;
const SIDEBAR_WIDTH = 264;

/** What the commands of quick open ask of the Library. */
export interface LibraryHandle {
  send: () => void;
  openRows: () => void;
  make: (what: NewThing) => void;
  importCurl: (text?: string) => void;
  exportWorkspace: () => void;
  clearHistory: () => void;
}

interface Props {
  ref: Ref<LibraryHandle>;
  /** False while Runs is open. */
  onScreen: boolean;
  /** False while keys belong to something else, such as quick open. */
  keys: boolean;
  /** Something in the Library is to be shown. */
  onShow: () => void;
  /** A run is to be shown, in Runs. */
  onOpenRun: (id: string) => void;
  /** What the top bar and the status bar say about the open tab. */
  onOpenTab: (tab: { isRequest: boolean; envUnused: boolean }) => void;
}

const SUITE_EXPORTS = { suite: () => exportSuites(libraryStore.get().suites), flow: () => exportFlows(libraryStore.get().flows), tool: () => exportTools(libraryStore.get().tools) };

/** The Library: everything saved at the left, and what is open in one strip of tabs with the editor of the one on screen. */
export function LibraryPage({ ref, onScreen, keys, onShow, onOpenRun, onOpenTab }: Props) {
  const requests = useRequests({ active: keys });
  const { tabs, applyTabs, runtime, history, activeEnvId, scriptVars, changeScriptVar, openDef, openExample, openSend, openCurlDialog, activeDest, onTreeAction, addCollection, openItem, patchPlace, guardTool, leavingTool, setLeavingTool, notify, toast } = requests;
  const { environments, setEnvironments, prepareRunEnvironments } = useEnvironments();
  const library = useSyncExternalStore(libraryStore.subscribe, libraryStore.get);
  const { reveal: wanted } = useTreeView();
  const { startExport, exportDialog } = useWorkspaceExport(environments, notify);
  useItemServices();

  // The sidebar: docked at the left when the window is wide, floating over the editors (with a scrim) when it is not.
  const [sideCollapsed, toggleSideCollapsed, sideAnimating] = useCollapsed("rest-runner.library-sidebar-collapsed");
  const sideOverlay = useViewportWidth() < SIDEBAR_OVERLAY_BELOW;
  const [overlayOpen, setOverlayOpen] = useState(false);
  const bodyRef = useRef<HTMLDivElement>(null);
  const sideNav = useNavWidth("rest-runner.library-sidebar-width", bodyRef, SIDEBAR_WIDTH);
  const sideOpen = sideOverlay ? overlayOpen : !sideCollapsed;
  const toggleSidebar = (instant = false) => {
    if (instant) {
      document.body.classList.add("sidebar-instant");
      requestAnimationFrame(() => document.body.classList.remove("sidebar-instant"));
    }
    if (sideOverlay) setOverlayOpen((o) => !o);
    else toggleSideCollapsed(instant);
    keepFocus();
  };
  const toggleSidebarRef = useRef(toggleSidebar);
  toggleSidebarRef.current = toggleSidebar;
  /** The sidebar lies over the editor: a double click that closes it must not go on in the editor. */
  const closeOverlay = useCallback(() => {
    setOverlayOpen(false);
    catchSecondClick();
  }, []);
  const covered = sideOverlay && overlayOpen;
  // The keyboard goes where the sidebar opens. It hands the focus back when it closes (useEscape).
  useEffect(() => {
    if (!covered) return;
    // Not the copy that is still fading out from the last time.
    const side = document.querySelector<HTMLElement>('[data-state="open"] > .library-sidebar.overlay');
    if (side && !side.contains(document.activeElement)) (side.querySelector<HTMLElement>('[role="treeitem"][tabindex="0"]') ?? side.querySelector<HTMLElement>("input"))?.focus({ preventScroll: true });
  }, [covered]);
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
    publishLibrarySidebar({ open: sideOpen, docked: !sideOverlay, toggle: () => toggleSidebarRef.current() });
  }, [sideOpen, sideOverlay]);
  useEffect(() => () => publishLibrarySidebar(null), []);
  // An item keeps its place on screen for as long as its tab is open.
  const openItems = useRef<readonly string[]>([]);
  useEffect(() => {
    const now = tabs.tabs.flatMap((t) => (isRequestTab(t) ? [] : [t.itemId]));
    for (const id of openItems.current) {
      if (now.includes(id)) continue;
      forgetCanvas(id);
      forgetScroll(id);
    }
    openItems.current = now;
  }, [tabs.tabs]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!keys || document.querySelector('[aria-modal="true"]') || !matchesShortcut("toggle-sidebar", e)) return;
      e.preventDefault();
      toggleSidebarRef.current(true);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [keys]);

  const tab = tabs.tabs.find((t) => t.id === tabs.activeId) ?? tabs.tabs[0];
  const shownId = isRequestTab(tab) ? (runtime[tab.id]?.openRun ? null : tab.def.id) : tab.itemId;
  const shownRow = useMemo(() => {
    if (shownId === null) return null;
    if (!isRequestTab(tab)) return rowKey(tab.kind, shownId);
    return rowKey(locate(library.collections, shownId)?.kind === "example" ? "example" : "request", shownId);
  }, [shownId, tab.id, library.collections]);
  const homes = useMemo(() => tabHomes(library), [library.collections, library.suites, library.flows, library.tools, library.projects]);

  /** After the sidebar has rendered with the path open, bring the row into view, and say where it landed. */
  useEffect(() => {
    if (!wanted) return;
    const delay = sideOpen ? 60 : 340;
    openSidebar();
    const t = window.setTimeout(() => {
      const row = document.querySelector<HTMLElement>(`.library-sidebar [data-tree-id="${CSS.escape(wanted.key)}"] > .tree-row`);
      if (!row) return;
      row.scrollIntoView({ block: "nearest" });
      row.classList.remove("reveal-hit");
      void row.offsetWidth;
      row.classList.add("reveal-hit");
    }, delay);
    return () => window.clearTimeout(t);
  }, [wanted]);

  // New items go to the project of what is on screen.
  const projectId = projectOfTab(tab, library, (id) => {
    const found = locate(library.collections, id);
    return found?.kind === "request" || found?.kind === "example" ? found.collection : undefined;
  })?.id;
  useEffect(() => {
    if (projectId) setOpenProject(projectId);
  }, [projectId]);

  // An editor that goes takes the focus along. The strip has it then.
  useKeepFocus(`${tab.id}:${tabs.tabs.length}`);

  const say = (said: Said | null) => said && toast.show(said);
  const show = () => {
    onShow();
    if (overlayOpen) closeOverlay();
  };

  /** Shows the row of an item, its project and folders open. */
  const openPath = (id: string) => {
    const found = locate(libraryStore.get().collections, id);
    if (found) expand(...rowsAbove(found));
  };

  const go = async (target: Target, permanent: boolean): Promise<void> => {
    if ("run" in target) return onOpenRun(target.run);
    show();
    switch (target.kind) {
      case "request":
      case "example": {
        const found = locate(libraryStore.get().collections, target.id);
        openPath(target.id);
        if (found?.kind === "request") openDef(found.node.request, permanent);
        else if (found?.kind === "example") openExample(found.example, permanent);
        else notify("That item no longer exists.");
        return;
      }
      case "send":
        return openSend(history.find((h) => h.id === target.id) ?? ({ id: target.id, listed: true } as HistoryEntry), permanent);
      case "suite": {
        const at = resolveOpenTarget(libraryStore.get().suites, target.id, target.caseId);
        if (!at.ok) return notify(at.notice);
        showSuite(at.suiteId, at.caseId ?? undefined);
        if (at.notice) suiteViews.set(at.suiteId, { notice: at.notice });
        openItem("suite", at.suiteId, { permanent });
        return;
      }
      case "flow": {
        const flow = libraryStore.get().flows.find((f) => f.id === target.id);
        if (!flow) return notify("That flow no longer exists.");
        const { viewed, reportId } = flowViews.get(flow.id);
        const node = flow.nodes.find((n) => n.id === target.nodeId)?.id;
        if (node || viewed || reportId) showFlow(flow.id, node);
        openItem("flow", flow.id, { permanent });
        return;
      }
      case "flow-run": {
        const run = await getFlowRun(target.id).catch(() => undefined);
        if (!run) return notify("That run is no longer saved.");
        flowViews.set(run.flowId, { viewed: null, selectedId: null, reportId: run.id });
        openItem("flow", run.flowId, { permanent });
        return;
      }
      case "tool":
        if (!savedTool(target.id)) return notify("That tool no longer exists.");
        openItem("tool", target.id, { permanent, ...(target.editing === undefined ? {} : { editing: target.editing }) });
        return;
      case "csv": {
        const run = watch(csvItem(target.requestId));
        if (run && "def" in run.view) requests.showCsvRun(run.view.def);
        return;
      }
    }
  };
  const goRef = useRef(go);
  goRef.current = go;
  useEffect(() => setNavigator((target, permanent) => void goRef.current(target, permanent)), []);

  // ---- New things ------------------------------------------------------------

  /** The dialogs of the Library itself. Those of a request are in `RequestDialogs`. */
  const [dialog, setDialog] = useState<{ type: "to-project"; list: HomedList; id: string; name: string } | { type: "pick-request" } | null>(null);

  const newItem = (kind: ItemKind, inProject?: string) => {
    const id = createItem(kind, inProject);
    expand(rowKey("project", inProject ?? openProjectOf(libraryStore.get()).id));
    show();
    // A new tool has nothing to show yet; Build is where it starts.
    openItem(kind, id, kind === "tool" ? { editing: true } : {});
  };
  const newProject = () => {
    const { project, said } = createProject();
    say(said);
    if (!project) return;
    setOpenProject(project.id);
    openSidebar();
    expand(rowKey("project", project.id));
    setRenaming(rowKey("project", project.id));
  };
  const toolFromRequest = (pick: PickableRequest | undefined) => {
    if (!pick) return notify("That request is not saved any more.");
    const { id, runsAtOnce } = toolFromPick(pick);
    toolViews.set(id, { sampleWaits: runsAtOnce });
    show();
    openItem("tool", id, { editing: true });
  };
  /** Dev builds only: puts the example requests in a collection and adds the example tool. */
  const addExample = () => {
    if (!storePendingWrites()) return notify(`Could not add the example: ${UNSAVED_FIRST}.`);
    const example = sampleTool();
    const stored = changeTools(
      (now) => ({
        ...now,
        collections: now.collections.some((c) => c.name === SAMPLE_COLLECTION_NAME) ? now.collections : [...now.collections, sampleCollection()],
        tools: now.tools.some((t) => t.id === example.id) ? now.tools : [...now.tools, example],
      }),
      { onlyIfStored: true },
    );
    if (!stored) return notify("Could not add the example: local storage is full.");
    show();
    openItem("tool", example.id, { editing: false });
  };
  const make = (what: NewThing) => {
    if (what === "suite" || what === "flow" || what === "tool") return newItem(what);
    if (what === "tool-from-request") return setDialog({ type: "pick-request" });
    show();
    if (what === "request") requests.openNewTab();
    else if (what === "curl") {
      const dest = activeDest();
      openCurlDialog({ dest, saveTicked: dest !== null });
    } else if (what === "project") newProject();
    else if (what === "example") addExample();
    else {
      openSidebar();
      addCollection();
    }
  };
  const exportAll = (what: ExportThing) => {
    if (what === "workspace") startExport();
    else void SUITE_EXPORTS[what]().then((text) => text && notify(text));
  };
  useImperativeHandle(ref, () => ({
    send: () => requestActions.current?.send(),
    openRows: () => requestActions.current?.openRows(),
    make,
    importCurl: (text = "") => {
      show();
      openCurlDialog({ text, openIn: "new" });
    },
    exportWorkspace: startExport,
    clearHistory: () => void requests.clearHistory(),
  }));

  // ---- Items and rows ----------------------------------------------------------

  /** Deletes an item from wherever it is asked, with Undo, which opens its tab again. */
  const removeItem = (kind: ItemKind, id: string) => {
    const why = whyNotDeletable(kind, id);
    if (why) return notify(`${why}.`);
    const was = tabs.tabs.find((t) => t.id === itemTabId(kind, id)) as ItemTab | undefined;
    const wasOnScreen = was?.id === tabs.activeId;
    const gone = deleteItem(kind, id);
    if (!gone) return;
    toast.show({
      ...gone,
      onUndo: () => {
        gone.onUndo?.();
        if (was && findItem(kind, id)) requests.bringBack(was, wasOnScreen);
      },
    });
  };
  const copyItem = (kind: "suite" | "flow", id: string) => {
    const copy = duplicateItem(kind, id);
    if (copy) openItem(kind, copy);
  };
  const removeProject = (id: string) => say(deleteProject(id));

  const openRow = ({ kind, id }: LibraryRow, permanent: boolean) => {
    if (kind === "project" || kind === "collection" || kind === "folder") return;
    void go({ kind, id }, permanent);
    // The second click of a double click on the row still makes the tab stay.
    if (sideOverlay && !permanent) catchSecondClick(() => void goRef.current({ kind, id }, true));
  };
  const latest = useRef<TreeHandlers>(null!);
  latest.current = {
    toggle: ({ kind, id, key }) => (kind === "project" ? toggleProject(id) : toggle(key)),
    open: openRow,
    rename: ({ kind, id, name: old }, name) => {
      setRenaming(null);
      const next = name?.trim();
      if (!next || next === old) return;
      if (kind === "project") say(changeProjectName(id, next));
      else if (kind === "suite" || kind === "flow" || kind === "tool") renameItem(kind, id, next);
      else onTreeAction({ type: "rename", id, name: next });
    },
    addRequest: ({ kind, id, only }) => (kind === "project" && !only ? newInProject("request", id) : onTreeAction({ type: "new-request", dest: { collectionId: only?.id ?? id, folderId: null } })),
    menu: (row) => {
      const { kind, id } = row;
      const isItem = kind === "suite" || kind === "flow" || kind === "tool";
      const now = libraryStore.get();
      const ids = kind === "request" ? idsRemovedBy(now.collections, id) : [];
      const rowUses = ids.length > 0 ? usedByAny(now, ids) : null;
      return rowMenu(
        row,
        {
          open: () => openRow(row, true),
          rename: (target) => {
            // The collection whose own row is left out.
            if (target !== row.key) {
              expand(row.key);
              setQuery("");
            }
            setRenaming(target);
          },
          newRequest: (dest) => onTreeAction({ type: "new-request", dest }),
          newFolder: (dest) => onTreeAction({ type: "new-folder", dest }),
          newInProject: (what) => newInProject(what, id),
          newItem: (what, project) => (what === "collection" ? addCollection(project) : newItem(what, project)),
          makeTool: () => toolFromRequest(listPickableRequests().find((r) => r.id === id)),
          addExample: () => onTreeAction({ type: "add-example", requestId: id }),
          duplicate: () => (kind === "suite" || kind === "flow" ? copyItem(kind, id) : onTreeAction({ type: "duplicate", id })),
          move: () => onTreeAction({ type: "move", id }),
          moveToProject: (list, itemId, itemName) => setDialog({ type: "to-project", list, id: itemId, name: itemName }),
          split: (collectionId) => {
            const { project, said } = splitIntoProject(collectionId);
            if (project) expand(rowKey("project", project.id));
            say(said);
          },
          exportItem: (withSamples) => {
            const { suites, flows, tools } = libraryStore.get();
            const written = kind === "suite" ? exportSuites(suites.filter((s) => s.id === id)) : kind === "flow" ? exportFlows(flows.filter((f) => f.id === id)) : exportTools(tools.filter((t) => t.id === id), withSamples);
            void written.then((text) => text && notify(text));
          },
          remove: (target, label) => {
            if (isItem) removeItem(kind, id);
            else if (target !== row.key) requests.requestDelete({ type: "delete", id: row.only!.id, label });
            else if (kind === "project") removeProject(id);
            else requests.requestDelete({ type: "delete", id, label });
          },
        },
        {
          usedByLabel: rowUses ? formatUsedBySummary(rowUses.counts) : "",
          usedBy: rowUses ? distinctUsedItems(rowUses).map((u) => u.name) : [],
          projectCount: now.projects.length,
          whyKept: kind === "project" ? whyNotDeleted(id) : isItem ? whyNotDeletable(kind, id) : null,
        },
      );
    },
  };
  /** A project that holds no collection gets one of its own name with the first request. */
  const newInProject = (what: "request" | "folder", inProject: string) => {
    const collection = addCollection(inProject, libraryStore.get().projects.find((p) => p.id === inProject)?.name);
    onTreeAction({ type: what === "request" ? "new-request" : "new-folder", dest: { collectionId: collection.id, folderId: null } });
  };
  // The same functions at every render: the tree is long, and what is typed in a request is no news to it.
  const [handlers] = useState<TreeHandlers>(() => ({
    toggle: (row) => latest.current.toggle(row),
    open: (row, permanent) => latest.current.open(row, permanent),
    rename: (row, name) => latest.current.rename(row, name),
    menu: (row) => latest.current.menu(row),
    addRequest: (row) => latest.current.addRequest(row),
  }));
  const makeRef = useRef(make);
  makeRef.current = make;
  const exportRef = useRef(exportAll);
  exportRef.current = exportAll;
  const onNew = useCallback((what: NewThing) => makeRef.current(what), []);
  const onExport = useCallback((what: ExportThing) => exportRef.current(what), []);

  // ---- The open tab ------------------------------------------------------------

  const openVariables = useCallback((what?: string) => {
    if (what === "all") showAllVariables();
    else showOwnVariables();
    openSidePanel("variables");
  }, []);
  const appEnvironmentId = useActiveEnvironmentId();
  const item = isRequestTab(tab) ? null : tab;
  const tool = item?.kind === "tool" ? library.tools.find((t) => t.id === item.itemId) : undefined;
  const envUnused = !!tool && resolveToolEnvironment(tool, environments, appEnvironmentId).locked;
  const isRequest = item === null;
  /** The copy of a request gets a copy of its rows. */
  const duplicate = (id: string) => {
    const from = tabs.tabs.find((t) => t.id === id);
    const next = applyTabs((s) => duplicateTab(s, id));
    const made = next.tabs.find((t) => t.id === next.activeId);
    if (from && made && isRequestTab(from) && isRequestTab(made) && made !== from) copySheet(from.def.id, made.def.id);
  };
  useEffect(() => onOpenTab({ isRequest, envUnused }), [isRequest, envUnused]);
  const openRequest = (id: string) => void go({ kind: "request", id }, true);
  const goneFlow = useItemState(flowViews, item?.kind === "flow" ? item.itemId : "");
  const itemName = item === null ? "" : (findItem(item.kind, item.itemId)?.name ?? goneFlow.viewed?.flowName ?? "Flow run");

  const panel = () => {
    if (isRequestTab(tab)) {
      return (
        <VariablesProvider
          environments={environments}
          activeEnvId={activeEnvId}
          scriptVars={scriptVars}
          setEnvironments={setEnvironments}
          setActiveEnvId={setActiveEnvironmentId}
          changeScriptVar={changeScriptVar}
          onShowInSidebar={openVariables}
          rowsOf={tab.def.id}
        >
          <div className="requests-main">
            <RequestPane key={tab.id} requests={requests} tab={tab} active={keys && requests.dialog === null} onScreen={onScreen} onOpenVariables={openVariables} />
          </div>
        </VariablesProvider>
      );
    }
    const { kind, itemId } = tab;
    const shared = { active: onScreen, environments, onOpenRequest: openRequest, onDelete: () => removeItem(kind, itemId) };
    return (
      // Focusable, so the focus has a place when there is no strip and no sidebar.
      <div key={tab.id} className="item-panel" id="item-panel" role="tabpanel" aria-label={itemName || "(unnamed)"} tabIndex={-1}>
        {kind === "suite" ? (
          <SuiteTab
            {...shared}
            suiteId={itemId}
            prepareRunEnvironments={prepareRunEnvironments}
            onOpenFlow={(id, nodeId) => void go({ kind: "flow", id, nodeId }, true)}
            onOpenFlowRun={(id) => void go({ kind: "flow-run", id }, true)}
            onDuplicate={() => copyItem("suite", itemId)}
          />
        ) : kind === "flow" ? (
          <div className="flows-layout">
            <FlowPane
              {...shared}
              flowId={itemId}
              prepareRunEnvironments={prepareRunEnvironments}
              onOpenSuite={(id, caseId) => void go({ kind: "suite", id, caseId }, true)}
              onDuplicate={() => copyItem("flow", itemId)}
              onGone={() => requests.dropTab(tab.id)}
            />
          </div>
        ) : tool ? (
          <div className="tools-layout">
            <ToolPane
              {...shared}
              tool={tool}
              building={!!tab.editing}
              onBuilding={(editing, then) => {
                const change = () => {
                  patchPlace(tab.id, { editing });
                  then?.();
                };
                if (editing) change();
                else guardTool(tab, change);
              }}
            />
          </div>
        ) : null}
      </div>
    );
  };

  const sidebarEl = (sideOverlay ? sideOpen : sideMounted) ? <LibrarySidebar active={shownRow} handlers={handlers} onNew={onNew} onExport={onExport} overlay={sideOverlay} onClose={closeOverlay} /> : null;
  // Docked, the sidebar sits in a slot whose width animates; it stays mounted until the close has finished.
  const sidebar = sideOverlay ? (
    sidebarEl && <ExitDiv className="side-overlay-wrap">{sidebarEl}</ExitDiv>
  ) : (
    <div className={`side-slot ${sideOpen ? "open" : ""}`} inert={!sideOpen}>
      {sidebarEl}
    </div>
  );
  const moving = dialog?.type === "to-project" ? dialog : null;

  return (
    <div className="mode library-mode" onKeyDownCapture={preventRepeatedButtonActivation}>
      <SecretStatusBanner variant="shell" hasSecrets={hasSecretVars(environments)} />
      <div className="library-body" ref={bodyRef} data-sidebar-animate={sideAnimating ? "true" : undefined} style={{ "--side-w": `${sideNav.width}px` } as React.CSSProperties}>
        {sidebar}
        {!sideOverlay && sideOpen && <div className="nav-resize library-resize" {...navHandleProps(sideNav)} />}
        {covered && <ExitDiv className="side-scrim" onClick={closeOverlay} aria-hidden />}
        <div className="library-main" inert={covered}>
          {showTabStrip(tabs.tabs) && (
            <TabStrip
              tabs={tabs.tabs}
              activeId={tab.id}
              homes={homes}
              dirtyIds={requests.dirtyIds}
              busyIds={requests.busyIds}
              canReopen={tabs.closed.length > 0}
              onActivate={requests.activateTab}
              onClose={requests.closeTabById}
              onNew={requests.openNewTab}
              onNewFromCurl={() => openCurlDialog()}
              onNewItem={(kind) => newItem(kind)}
              onPin={(id) => applyTabs((s) => pin(s, id))}
              onUnpin={(id) => applyTabs((s) => unpin(s, id))}
              onDuplicate={duplicate}
              onReveal={requests.revealTab}
              onCloseOthers={requests.closeOtherTabs}
              onCloseSaved={requests.closeSavedTabs}
              onReopen={requests.reopenLast}
            />
          )}
          {panel()}
        </div>
        {onScreen && <TabVariables requests={requests} tab={tab} />}
      </div>

      <RequestDialogs requests={requests} />
      {leavingTool && (
        <ToolLeaving
          toolId={leavingTool.toolId}
          onDone={(left) => {
            setLeavingTool(null);
            if (left) leavingTool.go();
          }}
        />
      )}
      {moving && (
        <MoveToProjectDialog
          projects={library.projects}
          from={findHome(moving.list, moving.id)}
          itemName={moving.name || "(unnamed)"}
          onClose={() => setDialog(null)}
          onMove={(to) => {
            setDialog(null);
            const made = "newProject" in to ? createProject(to.newProject) : null;
            if (made?.said) return say(made.said);
            const projectId = "id" in to ? to.id : made?.project?.id;
            if (!projectId) return;
            expand(rowKey("project", projectId));
            say(moveToProject(moving.list, moving.id, projectId));
          }}
        />
      )}
      {dialog?.type === "pick-request" && (
        <RequestPicker
          single
          words={{ title: "Make a tool from a request", note: "The tool gets an input for each value the environment lacks.", button: "Make the tool" }}
          onClose={() => setDialog(null)}
          onPick={([pick]) => {
            setDialog(null);
            toolFromRequest(pick);
          }}
        />
      )}
      {exportDialog}
      <SaveFailureNotice message={requests.failureMessage} onRetry={requests.onRetry} />
    </div>
  );
}

const findHome = (list: HomedList, id: string) => (libraryStore.get()[list] as { id: string; projectId?: string }[]).find((x) => x.id === id)?.projectId;
