import { changeTools, forgetAnswers, patchTool, removeLookupsWithUndo, savedTool, saveDraft, saveTool, setDraft, startTools, toolFromPick, toolViews } from "../../lib/tools/toolView";
import { exportTools } from "../../lib/library/exports";
import { useItemState } from "../useItemState";
import { ToolPane } from "./ToolPane";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { setBusy } from "../../lib/busyWork";
import { setActiveEnvironmentId, useActiveEnvironmentId } from "../../lib/activeEnvironment";
import { loadEnvironments } from "../../lib/environments";
import { lostLockNote, resolveToolEnvironment } from "../../lib/tools/environment";
import { requireStoredWrites, storePendingWrites, UNSAVED_FIRST } from "../../lib/pendingWrites";
import { useEnvironments, type EnvironmentsChange } from "../useEnvironments";
import { libraryStore, maskAnswers, useLibrary, type LibraryState } from "../../lib/library/libraryStore";
import { isString, load, save } from "../../lib/storage";
import { setLeaveGuard } from "../../lib/unsavedWork";
import { listPickableRequests, requestLookup, type PickableRequest } from "../../lib/testing/requestSources";
import { isDirty, saveBlockers } from "../../lib/tools/builder";
import { getLookup } from "../../lib/tools/lookupStore";
import { sampleCollection, sampleTool, SAMPLE_COLLECTION_NAME } from "../../lib/tools/sample";
import { RELEASE_HIDDEN_AFTER_MS, toolSessions, buildSessions } from "../../lib/tools/session";
import { newTool } from "../../lib/tools/tools";
import { describeToolsImport, importToolsFile, readToolsShare, type ToolsImport } from "../../lib/tools/toolsFile";
import { openImportDialogWith } from "../../lib/importDialog";
import type { Tool, ToolEnvironment } from "../../lib/tools/types";
import { environmentNames } from "../../lib/tools/view";
import type { ShellCommand, ShellProps } from "../../Root";
import { SectionVariablesPanel } from "../variables/SectionVariablesPanel";
import { useToast } from "../shell/Toast";
import { TopBar } from "../shell/TopBar";
import { TitleSwitcher } from "../shell/TitleSwitcher";
import { preventRepeatedButtonActivation } from "../shell/ConfirmProductionDialog";
import { useCollapsed } from "../shell/useCollapsed";
import { navHandleProps, useNavWidth } from "../useNavWidth";
import { useViewportWidth } from "../useViewportWidth";
import { environmentLabel } from "./EnvironmentBar";
import { StartFromRequest } from "./StartFromRequest";
import { UnsavedDialog } from "./UnsavedDialog";
import { ToolsSidebar } from "./ToolsSidebar";
import { useToolSession } from "./useToolSession";
import "./tools.css";
import "../panelsSidebarMotion.css";

const OPEN_TOOL_KEY = "rest-runner.tool-open";
const MODE_KEY = "rest-runner.tools-mode";

export type ToolsMode = "use" | "build";

interface Props {
  /** True when Tools is on screen. */
  active: boolean;
  shell: ShellProps;
  command: ShellCommand | null;
}

/**
 * Tools mode: small lookup pages. Use mode (the default) runs a tool and shows its blocks; Build mode edits it.
 * Each tool follows the app's environment or is locked to one (see resolveToolEnvironment), and keeps its own lookup session, so a lookup keeps
 * running while another tool or section is on screen.
 */
export function ToolsApp({ active, shell, command }: Props) {
  const compactTools = useViewportWidth() < 1100;
  const [navCollapsed, toggleNav, navAnimating] = useCollapsed("rest-runner.tools-nav-collapsed");
  const layoutRef = useRef<HTMLDivElement>(null);
  const nav = useNavWidth("rest-runner.tools-nav-width", layoutRef, 240);
  const tools = useLibrary("tools");
  const [openToolId, setOpenToolId] = useState<string | null>(() => load<string | null>(OPEN_TOOL_KEY, null, isString));
  const [mode, setMode] = useState<ToolsMode>(() => (load<string>(MODE_KEY, "use") === "build" ? "build" : "use"));
  const { environments, readEnvironments, storeEnvironments } = useEnvironments();
  const collections = useLibrary("collections", active);
  const findRequest = useMemo(() => requestLookup(collections), [collections]);
  const [notice, setNotice] = useState<string | null>(null);
  const [leaving, setLeaving] = useState<{ go: () => void } | null>(null);
  const toast = useToast();
  useEffect(() => startTools(toast.show), []);

  useEffect(() => {
    if (!libraryStore.store("tools")) setNotice("Could not save tools: local storage is full.");
  }, [tools]);
  useEffect(() => {
    save(OPEN_TOOL_KEY, openToolId);
  }, [openToolId]);
  useEffect(() => {
    save(MODE_KEY, mode);
  }, [mode]);
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 6000);
    return () => clearTimeout(t);
  }, [notice]);

  // Environments are edited in the other sections; pick up changes whenever Tools is shown.
  useEffect(() => {
    if (active) readEnvironments();
  }, [active]);
  const tool = tools.find((t) => t.id === openToolId) ?? null;
  const session = toolSessions.get(tool?.id ?? "");
  const state = useToolSession(session);
  useEffect(() => {
    const id = window.setInterval(() => void toolSessions.releaseHidden(getLookup), RELEASE_HIDDEN_AFTER_MS);
    return () => window.clearInterval(id);
  }, []);
  const { draft, recents } = useItemState(toolViews, tool?.id ?? "");
  const dirty = isDirty(tool ?? undefined, draft ?? undefined);
  const dirtyRef = useRef(false);
  dirtyRef.current = dirty;
  const appEnvironmentId = useActiveEnvironmentId();
  // Read the environment again at send time in case it changed since render.
  const on = tool ? resolveToolEnvironment(tool, environments, appEnvironmentId) : null;
  const environment = on?.usable ? on.environment : null;
  // Re-render when any session changes (the sidebar shows which tools are running).
  useSyncExternalStore(toolSessions.subscribe, toolSessions.getVersion);
  useSyncExternalStore(buildSessions.subscribe, buildSessions.getVersion);
  const runningIds = toolSessions.runningIds();
  const sampleRunning = buildSessions.runningIds().length > 0;
  useEffect(() => setBusy("tools-sample", sampleRunning), [sampleRunning]);

  /** Runs `go` now, or after asking what to do with unsaved Build edits. */
  const guarded = (go: () => void) => {
    if (dirtyRef.current) setLeaving({ go });
    else go();
  };

  const openTool = (id: string) => {
    if (id !== openToolId) guarded(() => setOpenToolId(id));
  };
  const switchMode = (m: ToolsMode) => {
    if (m === mode) return;
    if (tool) toolViews.set(tool.id, { buildSelect: null });
    if (m === "use") guarded(() => setMode(m));
    else setMode(m);
  };

  const createTool = () =>
    guarded(() => {
      const t = newTool();
      changeTools((now) => ({ ...now, tools: [...now.tools, t] }));
      setOpenToolId(t.id);
      // A new tool has nothing to show yet; Build is where it starts.
      setMode("build");
    });

  const makeFromRequest = (pick: PickableRequest) =>
    guarded(() => {
      const { id, runsAtOnce } = toolFromPick(pick);
      readEnvironments();
      toolViews.set(id, { sampleWaits: runsAtOnce });
      setOpenToolId(id);
      setMode("build");
    });

  const changeLock = (environment: ToolEnvironment) => tool && patchTool(tool.id, (t) => ({ ...t, settings: { ...t.settings, environment } }));

  /** Edits made in the Variables panel go straight to storage, where Requests and the other sections read them. */
  const editEnvironments = useCallback(
    (change: EnvironmentsChange) => {
      storeEnvironments(change);
      // The resolved values are in each key already; this also lets go of answers fetched with the old ones.
      forgetAnswers();
    },
    [storeEnvironments],
  );

  const exportAll = () => void exportTools(tools).then((text) => text && setNotice(text));

  /** Import replaces a tool with the same id and the saved requests it uses. A replaced tool's unsaved Build edits are dropped: they were made against the old one. */
  const importTools = async (file: File) => {
    try {
      const text = await file.text();
      const share = readToolsShare(text);
      if (share.needs.length > 0 || share.samples.length > 0) {
        openImportDialogWith([file]);
        return;
      }
      requireStoredWrites();
      const before = libraryStore.get().tools;
      let result!: ToolsImport;
      const importInto = (now: LibraryState): LibraryState => {
        result = importToolsFile(text, { ...now, environments: loadEnvironments() });
        return { ...now, tools: result.tools, collections: maskAnswers(result.collections) };
      };
      if (!changeTools(importInto, { onlyIfStored: true })) throw new Error("local storage is full");
      result.replacedIds.forEach((id) => setDraft(id, null));
      const replacedNames = result.replacedIds.map((id) => before.find((t) => t.id === id)?.name || "(unnamed)");
      // Stays on screen for a minute unless dismissed: it says what changed.
      toast.show({ message: [describeToolsImport(file.name, result.counts, replacedNames), ...result.unlocked.map(lostLockNote)].join(" "), ms: 60000 });
    } catch (e) {
      setNotice(`Could not import ${file.name}: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  /** Dev builds only: puts the example requests in a collection and adds the example tool. */
  const loadExample = () => guarded(addExample);
  const addExample = () => {
    if (!storePendingWrites()) {
      setNotice(`Could not add the example: ${UNSAVED_FIRST}.`);
      return;
    }
    const example = sampleTool();
    const withExample = (now: LibraryState): LibraryState => ({
      ...now,
      collections: now.collections.some((c) => c.name === SAMPLE_COLLECTION_NAME) ? now.collections : [...now.collections, sampleCollection()],
      tools: now.tools.some((t) => t.id === example.id) ? now.tools : [...now.tools, example],
    });
    if (!changeTools(withExample, { onlyIfStored: true })) {
      setNotice("Could not add the example: local storage is full.");
      return;
    }
    setOpenToolId(example.id);
    setMode("use");
  };

  // Leaving the section (or closing the window) with unsaved Build edits asks first.
  useEffect(() => {
    setLeaveGuard("tools", (proceed) => {
      if (!dirtyRef.current) return true;
      setLeaving({ go: proceed });
      return false;
    });
    return () => setLeaveGuard("tools", null);
  }, []);
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const createToolRef = useRef(createTool);
  createToolRef.current = createTool;
  const makeFromRequestRef = useRef(makeFromRequest);
  makeFromRequestRef.current = makeFromRequest;
  const guardedRef = useRef(guarded);
  guardedRef.current = guarded;
  const lastCommand = useRef<number | null>(null);
  useEffect(() => {
    if (!command || lastCommand.current === command.nonce) return;
    lastCommand.current = command.nonce;
    if (command.type === "new-tool") {
      createToolRef.current();
      return;
    }
    if (command.type === "tool-from-request") {
      const pick = listPickableRequests().find((r) => r.id === command.requestId);
      if (pick) makeFromRequestRef.current(pick);
      else setNotice("That request is not saved any more.");
      return;
    }
    if (command.type === "open" && command.item.kind === "tool") {
      const id = command.item.id;
      if (savedTool(id))
        guardedRef.current(() => {
          setOpenToolId(id);
          setMode("use");
        });
      return;
    }
    if (command.type === "environments-changed") readEnvironments();
  }, [command]);

  const environmentOf = (t: Tool) => resolveToolEnvironment(t, environments, appEnvironmentId);
  const modeSwitch = tool ? (
    <div className="segmented tools-mode" role="radiogroup" aria-label="Tool mode">
      {(["use", "build"] as const).map((m) => (
        <button key={m} role="radio" aria-checked={mode === m} className={mode === m ? "on" : ""} onClick={() => switchMode(m)}>
          {m === "use" ? "Use" : "Build"}
        </button>
      ))}
    </div>
  ) : null;

  const sidebar = (
    <ToolsSidebar
      compact={compactTools}
      collapsed={navCollapsed}
      onToggleCollapsed={() => toggleNav()}
      tools={tools}
      activeToolId={tool?.id ?? null}
      environmentOf={environmentOf}
      onOpenTool={openTool}
      onNewTool={createTool}
      runningToolIds={runningIds}
      recents={recents}
      activeRecordId={state.recordId}
      onOpenRecord={(r) =>
        guarded(() => {
          setMode("use");
          session.show(r, environments, on?.usable ? environment?.id ?? null : undefined);
        })
      }
      onClearHistory={() => {
        if (tool) removeLookupsWithUndo(tool.id, false, toast.show);
      }}
      onExport={exportAll}
      onImport={(f) => void importTools(f)}
      keepsHistory={tool?.settings.keepHistory ?? true}
      onKeepHistory={(keep) => tool && saveTool({ ...tool, settings: { ...tool.settings, keepHistory: keep } }, toast.show)}
    />
  );

  return (
    <div className="mode tools-mode-root" onKeyDown={preventRepeatedButtonActivation}>
      <TopBar
        mode="tools"
        onQuickOpen={shell.onQuickOpen}
        searchPlaceholder="Jump to a request, example, run or history…"
        switcher={
          tools.length > 0 || compactTools ? (
            <>
              {tools.length > 0 && (
                <TitleSwitcher
                  noun="Tools"
                  title={tool?.name ?? "Pick a tool"}
                  items={tools.map((t) => {
                    const env = environmentOf(t);
                    return {
                      id: t.id,
                      name: t.name,
                      detail: env.locked ? `locked: ${env.usable ? environmentLabel(env.environment) : "Deleted environment"}` : undefined,
                    };
                  })}
                  activeId={tool?.id ?? null}
                  onOpen={openTool}
                  onNew={createTool}
                />
              )}
              {modeSwitch}
              {compactTools && sidebar}
            </>
          ) : undefined
        }
        environments={environments}
        activeEnvId={appEnvironmentId}
        onEnvChange={setActiveEnvironmentId}
        envUnused={on?.locked}
        envTitle="The app's environment. A locked tool does not use it."
      />
      <div ref={layoutRef} data-sidebar-animate={navAnimating ? "true" : undefined} className={`tools-layout ${navCollapsed ? "nav-collapsed" : ""}`} style={{ "--nav-w": navCollapsed ? undefined : `${nav.width}px` } as React.CSSProperties}>
        {!navCollapsed && <div className="nav-resize" {...navHandleProps(nav)} />}
        {!compactTools && sidebar}
        {tool ? (
          <ToolPane
            key={tool.id}
            tool={tool}
            active={active}
            building={mode === "build"}
            onBuilding={(b) => setMode(b ? "build" : "use")}
            environments={environments}
            onOpenRequest={(id) => guarded(() => shell.onOpenRequest(id))}
            onOpenTool={setOpenToolId}
            onDeleted={() => setOpenToolId(null)}
          />
        ) : (
          <main className="suite-doc testing-empty">
            <div>
              <h2>Tools</h2>
              <p className="muted">A tool is a small lookup page. Type an ID, press Look up, and see the answers from several saved requests side by side, each filling in as it arrives.</p>
              {notice && <p className="small notice">{notice}</p>}
              <button className="secondary" onClick={createTool}>
                Create a tool
              </button>{" "}
              <StartFromRequest onPick={(r) => makeFromRequest(r)} />
              {import.meta.env.DEV && (
                <p className="small muted tools-dev">
                  <button className="link-btn" onClick={loadExample} title="Development builds only: adds the Subscriber 360 example requests (to a collection) and tool">
                    Load the Subscriber 360 example (dev build only)
                  </button>
                </p>
              )}
            </div>
          </main>
        )}
      </div>
      {leaving && tool && (
        <UnsavedDialog
          toolName={draft?.name ?? tool.name}
          blocked={draft ? saveBlockers(draft, findRequest)[0]?.message : undefined}
          onCancel={() => setLeaving(null)}
          onDiscard={() => {
            setDraft(tool.id, null);
            const go = leaving.go;
            setLeaving(null);
            go();
          }}
          onSave={() => {
            if (!saveDraft(tool.id, toast.show)) return;
            const go = leaving.go;
            setLeaving(null);
            go();
          }}
        />
      )}
      {shell.section === "tools" && tool && (
        <SectionVariablesPanel
          environments={environments}
          activeEnvId={environment?.id ?? null}
          setEnvironments={editEnvironments}
          setActiveEnvId={(id) => (on?.locked ? changeLock({ kind: "locked", environmentId: id }) : setActiveEnvironmentId(id))}
          used={environmentNames(tool, findRequest)}
          inputs={tool.inputs.map((i) => i.name)}
          scope="This tool"
          onEditEnvironments={shell.onEditEnvironments}
        />
      )}
    </div>
  );
}
