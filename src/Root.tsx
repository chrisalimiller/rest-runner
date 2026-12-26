import { useCallback, useEffect, useRef, useState } from "react";
import { guardLeave } from "./lib/unsavedWork";
import App from "./App";
import "./components/feedbackMotion.css";
import { QuickOpen } from "./components/shell/QuickOpen";
import type { Mode } from "./components/shell/TopBar";
import { FlowsApp } from "./components/flows/FlowsApp";
import { ToolsApp } from "./components/tools/ToolsApp";
import { TestingApp } from "./components/testing/TestingApp";
import { type QuickItem } from "./lib/quickOpen";
import { buildCommands, type CommandActions, type CommandCtx, type RequestsAction } from "./lib/commands";
import { ShortcutsDialog } from "./components/shell/ShortcutsDialog";
import { loadEnvironments } from "./lib/environments";
import { getThemePref, setThemePref } from "./lib/theme";
import { getDensityPref, setDensityPref } from "./lib/density";
import { toggleSidePanel, openSidePanel } from "./lib/sidePanels";
import { isEditableTarget, isMacPlatform, keyEventFor, matchesShortcut } from "./lib/shortcuts";
import { CertificatesDialog } from "./components/CertificatesDialog";
import { ImportDialog } from "./components/ImportDialog";
import { closeImportDialog, openImportDialog, useImportDialog } from "./lib/importDialog";
import { UpdateDialog } from "./components/UpdateDialog";
import {
  closeUpdateDialog,
  openUpdateDialog,
  useUpdateDialog,
} from "./lib/updateDialog";
import {
  closeCertificates,
  useCertificatesDialog,
} from "./lib/certificatesDialog";
import { CertificatesPanel } from "./components/CertificatesPanel";
import { SidePanelSlotContext } from "./components/shell/SidePanelSlot";
import { StatusBar } from "./components/shell/StatusBar";
import { useSidePanelEscape } from "./components/shell/sidePanelEscape";
import { FirstRun } from "./components/shell/FirstRun";
import { modeForShortcut } from "./lib/topBar";
import { markSectionSeen, useSectionStatus } from "./lib/sectionStatus";
import { load, save } from "./lib/storage";
import { getActiveEnvironmentId, setActiveEnvironmentId } from "./lib/activeEnvironment";
import { isFirstRun, upgradeEnvironmentStorage } from "./lib/workspaceStore";

const SECTION_KEY = "rest-runner.section";

/** Something quick open asked a mode to do. The nonce makes the same pick twice count twice. */
export type ShellCommand =
  | { type: "open"; item: QuickItem; nonce: number; permanent?: boolean }
  | { type: "clear-history"; nonce: number }
  /** The palette's "New tool" command. */
  | { type: "new-tool"; nonce: number }
  | { type: "tool-from-request"; nonce: number; requestId: string }
  /** Another mode changed saved data this mode keeps in memory: read it again from storage. */
  | { type: "reload"; nonce: number }
  /** Requests stored environments it had been refused: read them again. */
  | { type: "environments-changed"; nonce: number }
  /** Another mode's Variables panel asked for the environment editor, which only Requests has. */
  | { type: "edit-environments"; nonce: number; varId?: string }
  | { type: "action"; nonce: number; action: RequestsAction }
  /** Flows: read flows from storage, open one, and select a step (its settings open). */
  | { type: "open-flow"; nonce: number; flowId: string; nodeId?: string }
  /** Testing: open a suite, and one of its cases when `caseId` is given. */
  | { type: "open-suite"; nonce: number; suiteId: string; caseId?: string }
  /** Testing: test runs were saved elsewhere (a flow's Run suite step), so read the list again. */
  | { type: "runs-changed"; nonce: number };

function modeFor(item: QuickItem): Mode {
  if (item.kind === "flow" || item.kind === "flow-run") return "flows";
  if (item.kind === "tool") return "tools";
  if (item.kind === "command") return "requests";
  return item.kind === "suite" ||
    item.kind === "case" ||
    item.kind === "test-run"
    ? "testing"
    : "requests";
}

/** The four modes (Requests, Testing, Flows and Tools). All stay mounted so a running batch, suite or flow keeps going. */
export default function Root() {
  const [section, setSectionNow] = useState<Mode>(() => {
    const saved = load<string>(SECTION_KEY, "requests");
    return saved === "testing" || saved === "flows" || saved === "tools" ? saved : "requests";
  });
  // Leaving a section with unsaved edits (a tool being built) asks first.
  const sectionRef = useRef(section);
  sectionRef.current = section;
  // The first paint does not animate; every later switch does.
  const [switched, setSwitched] = useState(false);
  const setSection = useCallback((next: Mode) => {
    const from = sectionRef.current;
    if (next !== from)
      guardLeave(from, () => {
        setSwitched(true);
        setSectionNow(next);
      });
  }, []);
  const [quickOpen, setQuickOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const certificates = useCertificatesDialog();
  const updateOpen = useUpdateDialog();
  const importOpen = useImportDialog();
  // Upgrade before any section reads saved flows.
  const [firstRun, setFirstRun] = useState(() => {
    upgradeEnvironmentStorage();
    return isFirstRun();
  });
  const [commands, setCommands] = useState<Record<Mode, ShellCommand | null>>({
    requests: null,
    testing: null,
    flows: null,
    tools: null,
  });
  useEffect(() => {
    save(SECTION_KEY, section);
  }, [section]);
  // Opening Testing or Flows counts as looking at its latest run, so the status bar's failure badge goes away.
  const [panelSlot, setPanelSlot] = useState<HTMLElement | null>(null);
  const status = useSectionStatus();
  useSidePanelEscape();
  useEffect(() => {
    if (section === "testing" && status.testing.unseen)
      markSectionSeen("testing");
    if (section === "flows" && status.flows.unseen) markSectionSeen("flows");
    if (section === "tools" && status.tools.unseen) markSectionSeen("tools");
  }, [section, status.testing.unseen, status.flows.unseen, status.tools.unseen]);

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
      // Mod + 1/2/3 switch sections, even from a text field (nothing types with Mod held). Not while Quick open is up.
      const next = quickOpenRef.current ? null : modeForShortcut(e);
      if (next) {
        e.preventDefault();
        setSection(next);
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
      void listen("open-update-dialog", () => openUpdateDialog()).then(keep);
      void listen<string>("menu-shortcut", (e) => run(e.payload)).then(keep);
    });
    return () => {
      gone = true;
      unlisten.forEach((un) => un());
    };
  }, []);

  const send = (mode: Mode, cmd: ShellCommand) =>
    setCommands((c) => ({ ...c, [mode]: cmd }));
  const commandActions: CommandActions = {
    setSection,
    requests: (action) => {
      setSection("requests");
      send("requests", { type: "action", nonce: Date.now(), action });
    },
    setEnvironment: setActiveEnvironmentId,
    newTool: () => {
      setSection("tools");
      send("tools", { type: "new-tool", nonce: Date.now() });
    },
    toggleVariables: () => toggleSidePanel("variables"),
    openCertificates: () => openSidePanel("certificates"),
    openAbout: openUpdateDialog,
    openImport: openImportDialog,
    openShortcuts: () => setShortcutsOpen(true),
    setTheme: setThemePref,
    setDensity: setDensityPref,
  };
  const shell: ShellProps = {
    section,
    onQuickOpen: () => setQuickOpen(true),
    onEditEnvironments: (varId) => {
      setSection("requests");
      send("requests", { type: "edit-environments", nonce: Date.now(), varId });
    },
    onOpenRequest: (id) => {
      setSection("requests");
      send("requests", { type: "open", item: { kind: "request", id, title: "", detail: "" }, nonce: Date.now(), permanent: true });
    },
    onMakeTool: (requestId) => {
      setSection("tools");
      send("tools", { type: "tool-from-request", nonce: Date.now(), requestId });
    },
    onOpenFlow: (flowId, nodeId) => {
      setSection("flows");
      send("flows", { type: "open-flow", nonce: Date.now(), flowId, nodeId });
    },
    onOpenSuite: (suiteId, caseId) => {
      setSection("testing");
      send("testing", { type: "open-suite", nonce: Date.now(), suiteId, caseId });
    },
    onOpenFlowRun: (id) => {
      setSection("flows");
      send("flows", { type: "open", item: { kind: "flow-run", id, title: "", detail: "" }, nonce: Date.now(), permanent: true });
    },
    onDataChanged: (what) => {
      const nonce = Date.now();
      if (what.includes("test-runs")) send("testing", { type: "runs-changed", nonce });
      if (what.includes("environments"))
        for (const mode of ["testing", "flows", "tools"] as const) send(mode, { type: "environments-changed", nonce });
      if (what.includes("collections"))
        send("requests", { type: "reload", nonce });
      if (what.includes("suites")) send("testing", { type: "reload", nonce });
      if (what.includes("flows")) send("flows", { type: "reload", nonce });
      if (what.includes("tools")) send("tools", { type: "reload", nonce });
    },
  };

  /** The palette's registry and what it runs against, read fresh each time it opens. */
  const paletteProps = () => {
    const base = {
      environments: loadEnvironments().map((e) => ({ id: e.id, name: e.name })),
      activeEnvId: getActiveEnvironmentId(),
      theme: getThemePref(),
      density: getDensityPref(),
    };
    const ctx: CommandCtx = { section, ...base, actions: commandActions };
    return { commands: buildCommands(base), ctx };
  };

  return (
    <SidePanelSlotContext.Provider value={panelSlot}>
      <div className="app-shell">
        {section === "requests" && (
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
          <div className="root-section" hidden={section !== "requests"}>
            <App
              active={section === "requests" && !quickOpen}
              shell={shell}
              command={commands.requests}
            />
          </div>
          <div className="root-section" hidden={section !== "testing"}>
            <TestingApp
              active={section === "testing"}
              shell={shell}
              command={commands.testing}
            />
          </div>
          <div className="root-section" hidden={section !== "flows"}>
            <FlowsApp
              active={section === "flows"}
              shell={shell}
              command={commands.flows}
            />
          </div>
          <div className="root-section" hidden={section !== "tools"}>
            <ToolsApp
              active={section === "tools"}
              shell={shell}
              command={commands.tools}
            />
          </div>
        </div>
        <div className="side-panel-slot" ref={setPanelSlot} />
        <CertificatesPanel section={section} />
        </div>
        <StatusBar section={section} onMode={setSection} />
        {firstRun && (
          <FirstRun
            onDone={(changed) => {
              setFirstRun(false);
              if (changed)
                shell.onDataChanged(["collections", "suites", "flows", "tools"]);
            }}
          />
        )}
        {certificates.open && (
          <CertificatesDialog
            entryId={certificates.entryId}
            onClose={closeCertificates}
          />
        )}
        {shortcutsOpen && <ShortcutsDialog onClose={() => setShortcutsOpen(false)} />}
        {updateOpen && <UpdateDialog onClose={closeUpdateDialog} />}
        {importOpen && <ImportDialog onClose={closeImportDialog} onChanged={() => shell.onDataChanged(["collections", "suites", "flows", "tools"])} />}
        {quickOpen && (
          <QuickOpen
            mode={section}
            {...paletteProps()}
            onClose={() => setQuickOpen(false)}
            onPick={(item, permanent) => {
              setQuickOpen(false);
              const mode = modeFor(item);
              setSection(mode);
              send(mode, { type: "open", item, nonce: Date.now(), permanent });
            }}
            onClearHistory={() =>
              send("requests", { type: "clear-history", nonce: Date.now() })
            }
          />
        )}
      </div>
    </SidePanelSlotContext.Provider>
  );
}

export interface ShellProps {
  /** The section on screen. */
  section: Mode;
  /** Opens the environment editor in Requests, on the variable `varId` when given. */
  onEditEnvironments: (varId?: string) => void;
  onQuickOpen: () => void;
  /** Switches to Requests with this saved request open (Tools: "Open request"). */
  onOpenRequest: (id: string) => void;
  onMakeTool: (requestId: string) => void;
  /** Switches to Flows, reads flows from storage, opens one and selects a step. */
  onOpenFlow: (flowId: string, nodeId?: string) => void;
  /** Switches to Testing and opens a suite, and one of its cases when given. */
  onOpenSuite: (suiteId: string, caseId?: string) => void;
  /** Switches to Flows and opens a saved flow run's report. */
  onOpenFlowRun: (runId: string) => void;
  /** A mode wrote saved data that another mode holds in memory (Flows importing suites or requests). */
  onDataChanged: (what: ("suites" | "collections" | "environments" | "flows" | "tools" | "test-runs")[]) => void;
}
