import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CollectionTree } from "./components/CollectionTree";
import { EnvironmentEditor } from "./components/EnvironmentEditor";
import { RequestTabBar, showTabBar } from "./components/request/RequestTabBar";
import { RequestsSidebar, type SidebarTab } from "./components/request/RequestsSidebar";
import { useCollapsed } from "./components/shell/useCollapsed";
import { navHandleProps, useNavWidth } from "./components/useNavWidth";
import { useViewportWidth } from "./components/useViewportWidth";
import { publishRequestsSidebar } from "./lib/requestsSidebar";
import { allNodeIds, filterCollections } from "./lib/collectionFilter";
import { TopBar } from "./components/shell/TopBar";
import { VariablesProvider } from "./components/variables/VariablesContext";
import { showAllVariables, showOwnVariables, VariablesPanel } from "./components/variables/VariablesPanel";
import type { ShellCommand, ShellProps } from "./Root";
import {
locate, type Collection
} from "./lib/collections";
import { openSidePanel } from "./lib/sidePanels";
import { newRequest } from "./lib/defaults";
import { SecretStatusBanner } from "./components/shell/SecretStatusBanner";
import { hasSecretVars } from "./lib/secretsUi";
import { setActiveEnvironmentId } from "./lib/activeEnvironment";
import { requestPlaceholders } from "./lib/request";
import { type QuickItem } from "./lib/quickOpen";
import { openImportDialog } from "./lib/importDialog";
import { libraryStore, useLibrary } from "./lib/library/libraryStore";
import { toolsUsingRequests } from "./lib/tools/usage";
import {
duplicateTab, pin, unpin
} from "./lib/requestTabs";
import { SaveFailureNotice } from "./components/request/SaveFailureNotice";
import { matchesShortcut } from "./lib/shortcuts";
import { ExitDiv } from "./components/ExitDiv";
import "./components/panelsSidebarMotion.css";
import { preventRepeatedButtonActivation } from "./components/shell/ConfirmProductionDialog";
import type { HistoryEntry } from "./lib/types";

import { expand, setRenaming, toggle, useTreeView } from "./lib/library/treeView";
import { INITIAL_RUNTIME, useRequests } from "./components/request/useRequests";
import { requestActions, RequestPane } from "./components/request/RequestPane";
import { RequestDialogs } from "./components/request/RequestDialogs";
import { useWorkspaceExport } from "./components/useWorkspaceExport";

/** Below this window width the sidebar floats over the panes instead of pushing them. */
const SIDEBAR_OVERLAY_BELOW = 1100;

interface Props {
  /** False while Testing (or quick open) is on screen, so keyboard shortcuts stay out of its way. */
  active?: boolean;
  shell: ShellProps;
  command: ShellCommand | null;
}

/** The Requests section: the sidebar with the collections and the history, the tabs and the open request. */
export default function App({ active = true, shell, command }: Props) {
  const [showEnvEditor, setShowEnvEditor] = useState(false);
  const [focusVarId, setFocusVarId] = useState<string | undefined>(undefined);
  const keys = active && !showEnvEditor;
  const requests = useRequests({ active: keys, onEnvironmentsStored: () => shell.onDataChanged(["environments"]) });
  const { tabs, applyTabs, runtime, history, environments, setEnvironments, activeEnvId, scriptVars, changeScriptVar, reloadEnvironments, openDef, openExample, openSend, openCurlDialog, activeDest, onTreeAction, addCollection, notify } = requests;
  const collections = useLibrary("collections");
  const { expanded, renamingId, reveal: wanted } = useTreeView();
  const { startExport, exportDialog } = useWorkspaceExport(environments, notify);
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
  const activeTab = tabs.tabs.find((t) => t.id === tabs.activeId) ?? tabs.tabs[0];
  const activeId = activeTab.id;
  const def = activeTab.def;
  const rt = runtime[activeId] ?? INITIAL_RUNTIME;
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
  useEffect(() => {
    if (!wanted) return;
    openSidebar();
    setSideTab("collections");
    setSideQuery("");
    scrollActiveIntoView(wanted.id, sideOpen ? 60 : 340);
  }, [wanted]);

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
        requests.openRun(tabs.activeId, item.id);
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
    if (command.type === "clear-history") void requests.clearHistory();
    else if (command.type === "show-csv-run") requests.showCsvRun(command.request);
    else if (command.type === "edit-environments") {
      reloadEnvironments();
      setFocusVarId(command.varId);
      setShowEnvEditor(true);
    } else if (command.type === "environments-changed") reloadEnvironments();
    else if (command.type === "action") {
      const a = command.action;
      if (a.type === "send") {
        requestActions.current?.send();
      } else if (a.type === "open-batch") requestActions.current?.openBatch();
      else if (a.type === "new-request") requests.openNewTab();
      else if (a.type === "new-collection") {
        openSidebar();
        addCollection();
      } else if (a.type === "export-workspace") startExport();
      else if (a.type === "clear-history") void requests.clearHistory();
      else if (a.type === "import-curl") openCurlDialog();
    } else if (command.type === "open") openItem(command.item, command.permanent);
  }, [command]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!keys || requests.dialog !== null || rt.openRun !== null || !matchesShortcut("toggle-sidebar", e)) return;
      e.preventDefault();
      toggleSidebarRef.current(true);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [keys, requests.dialog, rt.openRun]);

  const usedNames = useMemo(() => requestPlaceholders(def), [def]);
  const batchColumns = rt.pane === "batch" ? rt.batchColumns : undefined;
  /** The collections tree, used by the switcher popover and by the sidebar. `afterOpen` runs after a request is opened for keeps. */
  const renderTree = (cols: Collection[], expandedIds: ReadonlySet<string>, afterOpen: () => void) => (
    <CollectionTree
      collections={cols}
      activeId={rt.openRun === null ? def.id : null}
      expanded={expandedIds}
      onToggle={toggle}
      renamingId={renamingId}
      onRenamingChange={setRenaming}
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
      currentHistoryId={rt.shownHistoryId}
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
            dirtyIds={requests.dirtyIds}
            busyIds={requests.busyIds}
            canReopen={tabs.closed.length > 0}
            onActivate={requests.activateTab}
            onClose={requests.closeTabById}
            onNew={requests.openNewTab}
            onNewFromCurl={() => openCurlDialog()}
            onPin={(id) => applyTabs((s) => pin(s, id))}
            onUnpin={(id) => applyTabs((s) => unpin(s, id))}
            onDuplicate={(id) => applyTabs((s) => duplicateTab(s, id))}
            onReveal={requests.revealTab}
            onCloseOthers={requests.closeOtherTabs}
            onCloseSaved={requests.closeSavedTabs}
            onReopen={requests.reopenLast}
          />
        )}
        <RequestPane key={activeId} requests={requests} tab={activeTab} active={keys && requests.dialog === null} onScreen={shell.section === "requests"} onOpenVariables={openVariables} />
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

      <RequestDialogs requests={requests} />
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
      {exportDialog}
      <SaveFailureNotice message={requests.failureMessage} onRetry={requests.onRetry} />
    </div>
    </VariablesProvider>
  );
}
