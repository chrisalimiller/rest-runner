import { requireStoredWrites } from "../../lib/pendingWrites";
import { onRunSaved } from "../../lib/runs/registry";
import { useRuns } from "../useRuns";
import { useToast } from "../shell/Toast";
import { useDeferredDelete } from "../shell/useDeferredDelete";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { preventRepeatedButtonActivation } from "../shell/ConfirmProductionDialog";
import { setActiveEnvironmentId, useActiveEnvironmentId } from "../../lib/activeEnvironment";
import { useEnvironments } from "../useEnvironments";
import { SectionVariablesPanel } from "../variables/SectionVariablesPanel";
import { suitePlaceholders } from "../../lib/usedVariables";

import { saveTextFile } from "../../lib/saveFile";
import { isString, load, save } from "../../lib/storage";
import { libraryStore, maskAnswers, updateList, useLibrary } from "../../lib/library/libraryStore";
import { requestFinder, resolveSuite } from "../../lib/testing/caseRequest";
import { newSuite, takeRestoredCases } from "../../lib/testing/suites";
import type { TestRunSummary } from "../../lib/testing/testRun";
import { resolveOpenTarget } from "../../lib/testing/openTarget";
import { deleteTestRun, listTestRuns } from "../../lib/testing/testRunStore";
import { describeSuitesImport, importSuitesFile, toSuitesFile } from "../../lib/testing/suiteFile";
import type { SavedSuite } from "../../lib/testing/types";
import type { QuickItem } from "../../lib/quickOpen";
import type { ShellCommand, ShellProps } from "../../Root";
import { TopBar } from "../shell/TopBar";
import { suiteViews, type OpenReport } from "../../lib/testing/suiteView";
import { SuitePane } from "./SuitePane";
import { TestingSidebar } from "./TestingSidebar";
import { TitleSwitcher } from "../shell/TitleSwitcher";
import { useCollapsed } from "../shell/useCollapsed";
import { navHandleProps, useNavWidth } from "../useNavWidth";
import { lastRunColumnWidth } from "../../lib/columnWidth";
import { TestRunExplorer } from "./TestRunExplorer";
import "../panelsSidebarMotion.css";

const OPEN_SUITE_KEY = "rest-runner.test-open-suite";

const setSuites = (change: (suites: SavedSuite[]) => SavedSuite[]) => updateList("suites", change);

interface Props {
  /** True when the Testing section is on screen. */
  active: boolean;
  shell: ShellProps;
  command: ShellCommand | null;
}

function restoredCasesNotice(names: string[]): string {
  if (names.length === 1) return `The test case "${names[0]}" could not be read. It is back as it was before the last update, without later changes. Check it before you run it.`;
  const more = names.length > 3 ? ` and ${names.length - 3} more` : "";
  return `${names.length} test cases could not be read: ${names.slice(0, 3).map((n) => `"${n}"`).join(", ")}${more}. They are back as they were before the last update, without later changes. Check them before you run them.`;
}

/** The Testing section: suites of test cases, running them, and their reports. */
export function TestingApp({ active, shell, command }: Props) {
  const [navCollapsed, toggleNav, navAnimating] = useCollapsed("rest-runner.testing-nav-collapsed");
  const layoutRef = useRef<HTMLDivElement>(null);
  const suites = useLibrary("suites");
  const collections = useLibrary("collections");
  const findRequest = useMemo(() => requestFinder(collections), [collections]);
  const [openSuiteId, setOpenSuiteId] = useState<string | null>(() => load<string | null>(OPEN_SUITE_KEY, null, isString));
  const { environments, readEnvironments, storeEnvironments, prepareRunEnvironments } = useEnvironments();
  const envId = useActiveEnvironmentId();
  const [runs, setRuns] = useState<TestRunSummary[]>([]);
  const [report, setReport] = useState<OpenReport | null>(null);
  const openRunId = report?.id ?? null;
  const setOpenRunId = (id: string | null) => setReport(id ? { id } : null);
  const suiteRuns = useRuns("suite");
  const going = suiteRuns.find((r) => r.running);
  const [notice, setNotice] = useState<string | null>(null);
  useEffect(() => {
    save(OPEN_SUITE_KEY, openSuiteId);
  }, [openSuiteId]);
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 6000);
    return () => clearTimeout(t);
  }, [notice]);

  // Environments are edited in the Requests section; pick up changes whenever Testing is shown.
  useEffect(() => {
    if (active) readEnvironments();
  }, [active]);

  const refreshRuns = useCallback(() => {
    listTestRuns()
      .then(setRuns)
      .catch(() => setRuns([]));
  }, []);
  useEffect(() => {
    refreshRuns();
    return onRunSaved(refreshRuns);
  }, [refreshRuns]);
  const runDelete = useDeferredDelete(deleteTestRun, refreshRuns);
  const toast = useToast();
  useEffect(() => {
    const names = takeRestoredCases();
    if (names.length > 0) toast.show({ message: restoredCasesNotice(names), ms: 30_000 });
  }, []);

  const env = environments.find((e) => e.id === envId) ?? null;
  const savedSuite = suites.find((s) => s.id === openSuiteId) ?? null;
  const suite = useMemo(() => savedSuite && resolveSuite(savedSuite, findRequest), [savedSuite, findRequest]);
  const nav = useNavWidth("rest-runner.testing-nav-width", layoutRef, 240, suite !== null && openRunId === null ? lastRunColumnWidth : 0);
  const usedNames = useMemo(() => (suite ? suitePlaceholders(suite) : []), [suite]);
  const exportSuites = async () => {
    try {
      const result = await saveTextFile("rest-runner-test-suites.json", toSuitesFile(suites, collections), "REST Runner test suites", "json");
      if (result.saved) setNotice(result.path ? `Exported to ${result.path}` : "Export downloaded.");
    } catch (e) {
      setNotice(`Could not export: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const importSuites = async (file: File) => {
    try {
      const text = await file.text();
      requireStoredWrites();
      let result!: ReturnType<typeof importSuitesFile>;
      const { stored } = libraryStore.update((now) => {
        result = importSuitesFile(text, now);
        return { ...now, suites: result.suites, collections: result.requests[0] > 0 ? maskAnswers(result.collections) : now.collections };
      }, { onlyIfStored: true });
      if (!stored) throw new Error("local storage is full");
      setNotice(null);
      // Up to three sentences, which the one line for notices would cut off.
      toast.show({ message: describeSuitesImport(file.name, result) });
    } catch (e) {
      setNotice(`Could not import ${file.name}: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const createSuite = () => {
    const s = newSuite();
    setSuites((list) => [...list, s]);
    setOpenSuiteId(s.id);
    setOpenRunId(null);
  };

  const openItem = (item: QuickItem) => {
    if (item.kind === "suite" || item.kind === "case") {
      const suiteId = item.kind === "suite" ? item.id : item.parentId;
      if (!suiteId || !suites.some((x) => x.id === suiteId)) {
        setNotice("That suite no longer exists.");
        return;
      }
      setOpenSuiteId(suiteId);
      setOpenRunId(null);
      if (item.kind === "case") suiteViews.set(suiteId, { openCaseId: item.id });
    } else if (item.kind === "test-run") {
      setOpenRunId(item.id);
    }
  };

  const lastCommand = useRef<number | null>(null);
  useEffect(() => {
    if (!command || lastCommand.current === command.nonce) return;
    lastCommand.current = command.nonce;
    if (command.type === "open") openItem(command.item);
    if (command.type === "environments-changed") readEnvironments();
    if (command.type === "open-suite") {
      const target = resolveOpenTarget(suites, command.suiteId, command.caseId);
      if (!target.ok) {
        setNotice(target.notice);
      } else {
        setOpenSuiteId(target.suiteId);
        setOpenRunId(null);
        if (target.caseId) suiteViews.set(target.suiteId, { openCaseId: target.caseId });
        if (target.notice) suiteViews.set(target.suiteId, { notice: target.notice });
      }
    }
  }, [command]);

  return (
    <div className="mode testing-mode" onKeyDownCapture={preventRepeatedButtonActivation}>
      <TopBar
        mode="testing"
        onQuickOpen={shell.onQuickOpen}
        searchPlaceholder="Jump to a suite, case or test run…"
        switcher={
          suite && openRunId === null ? (
            <TitleSwitcher
              noun="Suites"
              title={suite.name}
              items={suites.map((s) => ({ id: s.id, name: s.name, detail: String(s.cases.length) }))}
              activeId={suite.id}
              onOpen={(id) => {
                setOpenSuiteId(id);
                setOpenRunId(null);
              }}
              onNew={createSuite}
              onImport={(f) => void importSuites(f)}
              onExport={() => void exportSuites()}
            />
          ) : undefined
        }
        environments={environments}
        activeEnvId={envId}
        onEnvChange={setActiveEnvironmentId}
        envTitle="The whole app uses this environment. Environments are edited in Requests mode."
      />
      <div ref={layoutRef} data-sidebar-animate={navAnimating ? "true" : undefined} className={`runbook ${openRunId !== null || !suite ? "no-last-run" : ""} ${navCollapsed ? "nav-collapsed" : ""}`} style={{ "--nav-w": navCollapsed ? undefined : `${nav.width}px` } as React.CSSProperties}>
        {!navCollapsed && <div className="nav-resize" {...navHandleProps(nav)} />}
        <TestingSidebar
          collapsed={navCollapsed}
          onToggleCollapsed={() => toggleNav()}
          suites={suites}
          activeSuiteId={openSuiteId}
          onOpenSuite={(id) => {
            setOpenSuiteId(id);
            setOpenRunId(null);
          }}
          onNewSuite={createSuite}
          onExport={() => void exportSuites()}
          onImport={(f) => void importSuites(f)}
          runs={runs.filter((r) => !runDelete.hidden.has(r.id))}
          activeRunId={openRunId}
          onOpenRun={setOpenRunId}
          runningSuiteId={going?.view.suiteId ?? null}
        />
        {report !== null ? (
          <main className="workspace full-view">
            <TestRunExplorer
              runId={report.id}
              currentEnvironment={env}
              initialCaseId={report.caseId}
              initialIndex={report.index}
              initialCheck={report.check}
              onBack={() => setOpenRunId(null)}
              onOpenFlowRun={shell.onOpenFlowRun}
              onDelete={(id) => {
                runDelete.request(id, "Deleted the test run");
                setOpenRunId(null);
              }}
            />
          </main>
        ) : suite ? (
          <SuitePane
            key={suite.id}
            suiteId={suite.id}
            active={active}
            environments={environments}
            prepareRunEnvironments={prepareRunEnvironments}
            onOpenReport={setReport}
            onOpenRequest={shell.onOpenRequest}
            onOpenFlow={shell.onOpenFlow}
            onOpenSuite={setOpenSuiteId}
            onDeleted={() => setOpenSuiteId(null)}
          />
        ) : (
          <main className="suite-doc testing-empty">
            <div>
              {suites.length > 0 ? (
                <h2>Select a suite</h2>
              ) : (
                <p className="muted">Build suites of test cases from your saved requests and check each response.</p>
              )}
              {notice && <p className="small notice">{notice}</p>}
              <button className="secondary" onClick={createSuite}>
                {suites.length > 0 ? "New suite" : "Create a test suite"}
              </button>
            </div>
          </main>
        )}
      </div>
      {shell.section === "testing" && (
        <SectionVariablesPanel
          environments={environments}
          activeEnvId={envId}
          setEnvironments={storeEnvironments}
          setActiveEnvId={setActiveEnvironmentId}
          used={usedNames}
          scope="This suite"
          onEditEnvironments={shell.onEditEnvironments}
        />
      )}
    </div>
  );
}
