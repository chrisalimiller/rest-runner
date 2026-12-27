import { useCallback, useEffect, useRef, useState } from "react";
import "./components/feedbackMotion.css";
import { CertificatesDialog } from "./components/CertificatesDialog";
import { CertificatesPanel } from "./components/CertificatesPanel";
import { EnvironmentEditor } from "./components/EnvironmentEditor";
import { ImportDialog } from "./components/ImportDialog";
import { LibraryPage, type LibraryHandle } from "./components/library/LibraryPage";
import { PageActiveContext } from "./components/pageActive";
import { RunsPage } from "./components/runs/RunsPage";
import { FirstRun } from "./components/shell/FirstRun";
import { rememberFocus, useKeepFocus } from "./components/shell/focusHome";
import { QuickOpen } from "./components/shell/QuickOpen";
import { ShortcutsDialog } from "./components/shell/ShortcutsDialog";
import { useSidePanelEscape } from "./components/shell/sidePanelEscape";
import { SidePanelSlotContext } from "./components/shell/SidePanelSlot";
import { StatusBar } from "./components/shell/StatusBar";
import { TopBar } from "./components/shell/TopBar";
import { StoredLibrary } from "./components/StoredLibrary";
import { UpdateDialog } from "./components/UpdateDialog";
import { useEnvironments } from "./components/useEnvironments";
import { getActiveEnvironmentId, setActiveEnvironmentId, useActiveEnvironmentId } from "./lib/activeEnvironment";
import { closeCertificates, useCertificatesDialog } from "./lib/certificatesDialog";
import { buildCommands, type CommandActions, type CommandCtx, type LibraryAction } from "./lib/commands";
import { getDensityPref, setDensityPref } from "./lib/density";
import { loadEnvironments } from "./lib/environments";
import { closeEnvironments, openEnvironments, useEnvironmentsDialog } from "./lib/environmentsDialog";
import { readEnvironments } from "./lib/environmentStore";
import { startScheduler } from "./lib/flows/scheduler";
import { closeImportDialog, openImportDialog, useImportDialog } from "./lib/importDialog";
import { watchLastResults } from "./lib/library/lastResults";
import { navigate, type Target } from "./lib/library/navigate";
import { forgetSectionPage, oldPage } from "./lib/library/openTabs";
import { pageForShortcut, type Page } from "./lib/pages";
import type { QuickItem } from "./lib/quickOpen";
import { showRuns, watchFailedRuns } from "./lib/runs/failedRuns";
import { isEditableTarget, isMacPlatform, keyEventFor, matchesShortcut } from "./lib/shortcuts";
import { openSidePanel, toggleSidePanel } from "./lib/sidePanels";
import { load, save } from "./lib/storage";
import { getThemePref, setThemePref } from "./lib/theme";
import { closeUpdateDialog, openUpdateDialog, useUpdateDialog } from "./lib/updateDialog";
import { isFirstRun, upgradeEnvironmentStorage } from "./lib/workspaceStore";

const PAGE_KEY = "rest-runner.page";

/** The place a row of quick open stands for. Commands are run by quick open itself. */
function targetOf(item: QuickItem): Target | null {
  switch (item.kind) {
    case "command":
      return null;
    case "run":
      return { run: item.id };
    case "history":
      return { kind: "send", id: item.id };
    case "case":
      return { kind: "suite", id: item.parentId!, caseId: item.id };
    default:
      return { kind: item.kind, id: item.id };
  }
}

/** The environment editor, which any page can open. */
function Environments() {
  const { open, focusVarId } = useEnvironmentsDialog();
  const { environments, setEnvironments } = useEnvironments();
  const activeId = useActiveEnvironmentId();
  if (!open) return null;
  return (
    <EnvironmentEditor
      environments={environments}
      activeId={activeId}
      onChange={(change) => {
        setEnvironments(change);
        // A function only ever puts something back.
        if (typeof change !== "function" && activeId && !change.some((e) => e.id === activeId)) setActiveEnvironmentId(null);
      }}
      onClose={closeEnvironments}
      focusVarId={focusVarId}
    />
  );
}

/** The window: the top bar, the Library or Runs, the side panels and the status bar. Runs go on whichever page is open. */
export default function Root() {
  const [page, setPageNow] = useState<Page>(() => {
    const saved = load<unknown>(PAGE_KEY, null);
    return saved === "library" || saved === "runs" ? saved : oldPage();
  });
  const pageRef = useRef(page);
  // The first paint does not animate; every later switch does.
  const [switched, setSwitched] = useState(false);
  const [runsMounted, setRunsMounted] = useState(page === "runs");
  const setPage = useCallback((next: Page) => {
    if (next === pageRef.current) return;
    rememberFocus();
    pageRef.current = next;
    setSwitched(true);
    if (next === "runs") setRunsMounted(true);
    setPageNow(next);
  }, []);
  const [quickOpen, setQuickOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const certificates = useCertificatesDialog();
  const updateOpen = useUpdateDialog();
  const importOpen = useImportDialog();
  const environmentsOpen = useEnvironmentsDialog().open;
  // Upgrade before any page reads what is saved.
  const [firstRun, setFirstRun] = useState(() => {
    upgradeEnvironmentStorage();
    return isFirstRun();
  });
  const library = useRef<LibraryHandle>(null);
  const [openTab, setOpenTab] = useState({ isRequest: false, envUnused: false });
  const [openRun, setOpenRun] = useState<{ id: string; nonce: number } | null>(null);
  const [panelSlot, setPanelSlot] = useState<HTMLElement | null>(null);
  useEffect(() => {
    if (save(PAGE_KEY, page)) forgetSectionPage();
    showRuns(page === "runs");
  }, [page]);
  useKeepFocus(page);
  useEffect(startScheduler, []);
  useEffect(watchLastResults, []);
  useEffect(watchFailedRuns, []);
  useSidePanelEscape();

  const quickOpenRef = useRef(false);
  quickOpenRef.current = quickOpen;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (matchesShortcut("quick-open", e)) {
        e.preventDefault();
        setQuickOpen((o) => !o);
        return;
      }
      // "?" opens the shortcut list, unless a field has focus (it would type one) or another dialog is up.
      if (matchesShortcut("keyboard-shortcuts", e) && !quickOpenRef.current && !isEditableTarget(e.target) && !document.querySelector('[role="dialog"]')) {
        e.preventDefault();
        setShortcutsOpen(true);
        return;
      }
      // Mod + , opens Settings, from anywhere but another dialog.
      if (matchesShortcut("settings", e) && !document.querySelector('[aria-modal="true"]')) {
        e.preventDefault();
        openUpdateDialog();
        return;
      }
      // Mod + 1/2 switch pages, even from a text field (nothing types with Mod held). Not while Quick open is up.
      const next = quickOpenRef.current ? null : pageForShortcut(e);
      if (next) {
        e.preventDefault();
        setPage(next);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // The macOS menu bar. An app command arrives as its shortcut's id and is replayed as that key press, so it does
  // what the key does wherever the focus is, with the same guards.
  useEffect(() => {
    if (!("__TAURI_INTERNALS__" in window)) return;
    const unlisten: (() => void)[] = [];
    let gone = false;
    const keep = (un: () => void) => {
      if (gone) un();
      else unlisten.push(un);
    };
    const run = (id: string) => {
      // "?" is not replayed: typed in a field it is just a character.
      if (id === "keyboard-shortcuts") return setShortcutsOpen(true);
      const init = keyEventFor(id, isMacPlatform());
      if (init) (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { ...init, bubbles: true, cancelable: true }));
    };
    void import("@tauri-apps/api/event").then(({ listen }) => {
      void listen<string>("menu-shortcut", (e) => run(e.payload)).then(keep);
    });
    return () => {
      gone = true;
      unlisten.forEach((un) => un());
    };
  }, []);

  const inLibrary = (action: LibraryAction) => {
    const page = library.current;
    if (!page) return;
    if (action.type === "send") page.send();
    else if (action.type === "open-batch") page.openBatch();
    else if (action.type === "new") page.make(action.what);
    else if (action.type === "export-workspace") page.exportWorkspace();
    else if (action.type === "clear-history") page.clearHistory();
    else page.importCurl();
  };
  const commandActions: CommandActions = {
    setPage,
    library: inLibrary,
    setEnvironment: setActiveEnvironmentId,
    editEnvironments: () => openEnvironments(),
    toggleVariables: () => toggleSidePanel("variables"),
    openCertificates: () => openSidePanel("certificates"),
    openAbout: openUpdateDialog,
    openImport: openImportDialog,
    openShortcuts: () => setShortcutsOpen(true),
    setTheme: setThemePref,
    setDensity: setDensityPref,
  };
  const showsRequest = page === "library" && openTab.isRequest;

  /** The palette's registry and what it runs against, read fresh each time it opens. */
  const paletteProps = () => {
    const base = {
      environments: loadEnvironments().map((e) => ({ id: e.id, name: e.name })),
      activeEnvId: getActiveEnvironmentId(),
      theme: getThemePref(),
      density: getDensityPref(),
    };
    const ctx: CommandCtx = { page, showsRequest, ...base, actions: commandActions };
    return { commands: buildCommands(base), ctx };
  };

  const showLibrary = useCallback(() => setPage("library"), []);
  const showRunPage = useCallback(() => setPage("runs"), []);
  const showRun = useCallback((id: string) => {
    setOpenRun({ id, nonce: Date.now() });
    setPage("runs");
  }, []);

  return (
    <SidePanelSlotContext.Provider value={panelSlot}>
      <StoredLibrary />
      <div className="app-shell">
        {showsRequest && (
          <a
            href="#request-url"
            className="skip-link"
            onClick={(e) => {
              e.preventDefault();
              document.querySelector<HTMLElement>(".root-section:not([hidden]) .url-input")?.focus();
            }}
          >
            Skip to the URL box
          </a>
        )}
        <div className="app-body">
          <div className={`root-sections ${switched ? "switched" : ""}`}>
            <TopBar page={page} onPage={setPage} onQuickOpen={() => setQuickOpen(true)} envUnused={page === "library" && openTab.envUnused} />
            <div className="root-section" hidden={page !== "library"}>
              <PageActiveContext.Provider value={page === "library"}>
                <LibraryPage ref={library} onScreen={page === "library"} keys={page === "library" && !quickOpen && !environmentsOpen} onShow={showLibrary} onOpenRun={showRun} onOpenTab={setOpenTab} />
              </PageActiveContext.Provider>
            </div>
            {runsMounted && (
              <div className="root-section" hidden={page !== "runs"}>
                <PageActiveContext.Provider value={page === "runs"}>
                  <RunsPage active={page === "runs"} openRun={openRun} onEditEnvironments={openEnvironments} onOpenItem={navigate} />
                </PageActiveContext.Provider>
              </div>
            )}
          </div>
          <div className="side-panel-slot" ref={setPanelSlot} />
          <CertificatesPanel showsRequest={showsRequest} />
        </div>
        <StatusBar onLibrary={page === "library"} showsRequest={showsRequest} onShowRuns={showRunPage} />
        {firstRun && (
          <FirstRun
            onDone={(changed) => {
              setFirstRun(false);
              if (changed) readEnvironments();
            }}
          />
        )}
        <Environments />
        {certificates.open && <CertificatesDialog entryId={certificates.entryId} onClose={closeCertificates} />}
        {shortcutsOpen && <ShortcutsDialog onClose={() => setShortcutsOpen(false)} />}
        {updateOpen && <UpdateDialog onClose={closeUpdateDialog} />}
        {importOpen && <ImportDialog onClose={closeImportDialog} onChanged={readEnvironments} />}
        {quickOpen && (
          <QuickOpen
            {...paletteProps()}
            onClose={() => setQuickOpen(false)}
            onPick={(item, permanent = false) => {
              setQuickOpen(false);
              const target = targetOf(item);
              if (target) navigate(target, permanent);
              else library.current?.importCurl(item.payload);
            }}
            onClearHistory={() => inLibrary({ type: "clear-history" })}
          />
        )}
      </div>
    </SidePanelSlotContext.Provider>
  );
}
