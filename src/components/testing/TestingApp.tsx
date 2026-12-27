import { requireStoredWrites, UNSAVED_ENVIRONMENTS } from "../../lib/pendingWrites";
import { setBusy } from "../../lib/busyWork";
import { setSectionStatus } from "../../lib/sectionStatus";
import { reinsert, removeById } from "../../lib/listUndo";
import { useToast } from "../shell/Toast";
import { useDeferredDelete } from "../shell/useDeferredDelete";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { parseCsv } from "../../lib/csv";
import { environmentVars, guardFor, type Environment } from "../../lib/environments";
import { preventRepeatedButtonActivation, useProductionConfirm } from "../shell/ConfirmProductionDialog";
import { getActiveEnvironmentId, setActiveEnvironmentId, useActiveEnvironmentId } from "../../lib/activeEnvironment";
import { useEnvironments } from "../useEnvironments";
import { SectionVariablesPanel } from "../variables/SectionVariablesPanel";
import { suitePlaceholders } from "../../lib/usedVariables";

import { sendRequest } from "../../lib/http";
import { newId } from "../../lib/ids";
import { saveTextFile } from "../../lib/saveFile";
import { isString, load, save } from "../../lib/storage";
import { libraryStore, maskAnswers, updateList, useLibrary } from "../../lib/library/libraryStore";
import { settleLinks, undoOfDelete } from "../../lib/library/links";
import { editSuite, requestFinder, resolveSuite } from "../../lib/testing/caseRequest";
import { plannedCases } from "../../lib/testing/plan";
import { planIterations, runCase, runUpTo, runSuite } from "../../lib/testing/runner";
import { useScriptRunner } from "../../lib/testing/useScriptRunner";
import { newSuite, takeRestoredCases } from "../../lib/testing/suites";
import { buildTestRun, type TestRunSummary } from "../../lib/testing/testRun";
import { flowsUsingSuiteOrItsCases, usedByLabel } from "../../lib/flows/usedBy";
import { resolveOpenTarget } from "../../lib/testing/openTarget";
import { ensureScheduleFlow, scheduleEnvironmentId } from "../../lib/flows/suiteSchedule";
import { deleteTestRun, listTestRuns, saveTestRun } from "../../lib/testing/testRunStore";
import { describeSuitesImport, importSuitesFile, toSuitesFile } from "../../lib/testing/suiteFile";
import type { CaseResult, SavedSuite, TestCase, TestSuite } from "../../lib/testing/types";
import type { QuickItem } from "../../lib/quickOpen";
import { getTestRun } from "../../lib/testing/testRunStore";
import type { TestRun } from "../../lib/testing/testRun";
import type { ShellCommand, ShellProps } from "../../Root";
import { TopBar } from "../shell/TopBar";
import { captureRunEnvironment, type RunEnvironment } from "../../lib/runEnvironment";
import type { TryResult } from "../../lib/testing/caseStatus";
import { LastRunPanel } from "./LastRunPanel";
import type { LiveRunState } from "./LiveRun";
import { SuiteEditor } from "./SuiteEditor";
import { SuiteSettings } from "./SuiteSettings";
import { TestingSidebar } from "./TestingSidebar";
import { Modal } from "../shell/Modal";
import { TitleSwitcher } from "../shell/TitleSwitcher";
import { useCollapsed } from "../shell/useCollapsed";
import { navHandleProps, useNavWidth } from "../useNavWidth";
import { lastRunColumnWidth } from "../../lib/columnWidth";
import { TestRunExplorer } from "./TestRunExplorer";
import "../panelsSidebarMotion.css";
import { CloseIcon } from "../shell/Icons";

const OPEN_SUITE_KEY = "rest-runner.test-open-suite";
const FLUSH_MS = 150;

const setSuites = (change: (suites: SavedSuite[]) => SavedSuite[]) => updateList("suites", change);

interface Props {
  /** True when the Testing section is on screen. */
  active: boolean;
  shell: ShellProps;
  command: ShellCommand | null;
}

/** A saved test run to show full width, optionally filtered to one case. */
interface OpenReport {
  id: string;
  caseId?: string;
  index?: number;
  check?: string;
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
  /** The open case of each suite; null means all collapsed. Missing means the first case. */
  const [openCases, setOpenCases] = useState<Record<string, string | null>>({});
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [latestRun, setLatestRun] = useState<TestRun | null>(null);
  const { environments, readEnvironments, storeEnvironments, prepareRunEnvironments } = useEnvironments();
  const envId = useActiveEnvironmentId();
  const [runs, setRuns] = useState<TestRunSummary[]>([]);
  const [report, setReport] = useState<OpenReport | null>(null);
  const openRunId = report?.id ?? null;
  const setOpenRunId = (id: string | null) => setReport(id ? { id } : null);
  const [live, setLive] = useState<LiveRunState | null>(null);
  const [tryingCaseId, setTryingCaseId] = useState<string | null>(null);
  const tryingCase = useRef(false);
  const [tryingEnvironment, setTryingEnvironment] = useState<RunEnvironment>();
  const [tryResults, setTryResults] = useState<Record<string, TryResult>>({});
  const [notice, setNotice] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const bufferRef = useRef<CaseResult[]>([]);
  useEffect(() => setBusy("testing", !!live?.running), [live?.running]);
  useEffect(() => setSectionStatus("testing", { running: !!live?.running }), [live?.running]);
  const scripts = useScriptRunner();
  const confirmRun = useProductionConfirm(active);

  useEffect(() => {
    if (!libraryStore.store("suites")) setNotice("Could not save suites: local storage is full. Try removing large CSV files from suites.");
  }, [suites]);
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
  useEffect(refreshRuns, [refreshRuns]);
  const runDelete = useDeferredDelete(deleteTestRun, refreshRuns);
  const toast = useToast();
  useEffect(() => {
    const names = takeRestoredCases();
    if (names.length > 0) toast.show({ message: restoredCasesNotice(names), ms: 30_000 });
  }, []);

  const runByHand = (what: string, targetName: string, start: (env: Environment | null) => void) => {
    const fresh = prepareRunEnvironments();
    if (!fresh) {
      setNotice(UNSAVED_ENVIRONMENTS);
      return;
    }
    setNotice((n) => (n === UNSAVED_ENVIRONMENTS ? null : n));
    const envId = getActiveEnvironmentId();
    const runEnv = fresh.find((e) => e.id === envId) ?? null;
    confirmRun.startOrAsk(runEnv, what, targetName, () => start(runEnv));
  };

  const env = environments.find((e) => e.id === envId) ?? null;
  const envVars = useMemo(() => environmentVars(env), [env]);
  const flows = useLibrary("flows", active);
  const savedSuite = suites.find((s) => s.id === openSuiteId) ?? null;
  const suite = useMemo(() => savedSuite && resolveSuite(savedSuite, findRequest), [savedSuite, findRequest]);
  const nav = useNavWidth("rest-runner.testing-nav-width", layoutRef, 240, suite !== null && openRunId === null ? lastRunColumnWidth : 0);
  const usedNames = useMemo(() => (suite ? suitePlaceholders(suite) : []), [suite]);
  const openCaseId = suite ? (suite.id in openCases ? openCases[suite.id] : (suite.cases[0]?.id ?? null)) : null;
  const latestRunId = suite ? (runs.find((r) => r.suiteId === suite.id)?.id ?? null) : null;

  // Load the latest saved run of the open suite, for the Last run panel and Last result values.
  useEffect(() => {
    let live = true;
    if (!latestRunId) {
      setLatestRun(null);
      return;
    }
    getTestRun(latestRunId)
      .then((r) => live && setLatestRun(r ?? null))
      .catch(() => live && setLatestRun(null));
    return () => {
      live = false;
    };
  }, [latestRunId]);

  const updateSuite = (next: TestSuite) => setSuites((list) => list.map((s) => (s.id === next.id ? editSuite(s, next, findRequest) : s)));

  // While running, move buffered results into state a few times a second.
  useEffect(() => {
    if (!live?.running) return;
    const t = setInterval(() => {
      if (!bufferRef.current.length) return;
      const batch = bufferRef.current;
      bufferRef.current = [];
      setLive((l) => (l ? { ...l, results: l.results.concat(batch) } : l));
    }, FLUSH_MS);
    return () => clearInterval(t);
  }, [live?.running]);

  const rowsFor = (s: TestSuite) => {
    if (!s.data) return { rows: null, columns: [] as string[] };
    const csv = parseCsv(s.data.text);
    return { rows: csv.rows, columns: csv.headers };
  };

  /** `env` is resolved by the caller, so it is the one the confirmation named. */
  const run = async (s: TestSuite, env: Environment | null) => {
    if (abortRef.current) return;
    const snapshot = structuredClone(s);
    const { rows, columns } = rowsFor(snapshot);
    const iterations = planIterations(rows, snapshot.options.repeat).length;
    const planned = plannedCases(snapshot.cases, iterations);
    const controller = new AbortController();
    abortRef.current = controller;
    bufferRef.current = [];
    const startedAt = new Date();
    const all: CaseResult[] = [];
    const runEnvironment = captureRunEnvironment(env);
    setLive({ ...runEnvironment, suiteId: s.id, running: true, planned, iterations, results: [], startedAt: startedAt.getTime() });
    // Fresh run results replace earlier Try case results for this suite's cases.
    setTryResults((t) => Object.fromEntries(Object.entries(t).filter(([id]) => !s.cases.some((c) => c.id === id))));

    const end = await runSuite(snapshot, {
      rows,
      envVars: environmentVars(env),
      send: sendRequest,
      scripts: scripts.run,
      signal: controller.signal,
      onResult: (r) => {
        all.push(r);
        bufferRef.current.push(r);
      },
    });
    abortRef.current = null;
    setSectionStatus("testing", { failed: all.filter((r) => !r.passed).length, unseen: true });
    const finishedAt = new Date();
    const buffered = bufferRef.current;
    bufferRef.current = [];
    setLive((l) => (l ? { ...l, running: false, end, finishedAt: finishedAt.getTime(), results: l.results.concat(buffered) } : l));

    const testRun = buildTestRun({
      id: newId(),
      suite: snapshot,
      csvName: snapshot.data?.name,
      columns,
      iterations,
      ...runEnvironment,
      startedAt: startedAt.toISOString(),
      finishedAt: finishedAt.toISOString(),
      end,
      results: all,
    });
    try {
      await saveTestRun(testRun);
      setLive((l) => (l && l.suiteId === s.id ? { ...l, runId: testRun.id } : l));
      refreshRuns();
    } catch (e) {
      setLive((l) => (l ? { ...l, saveError: e instanceof Error ? e.message : String(e) } : l));
    }
  };

  const tryByHand = (what: string, tc: TestCase, start: (env: Environment | null) => Promise<void>) => {
    const caseIsRunning = () => {
      if (!tryingCase.current) return false;
      setNotice("Another case is already running.");
      return true;
    };
    if (caseIsRunning()) return;
    runByHand(what, tc.name, async (env) => {
      if (caseIsRunning()) return;
      tryingCase.current = true;
      setTryingCaseId(tc.id);
      setTryingEnvironment(captureRunEnvironment(env));
      try {
        await start(env);
      } finally {
        tryingCase.current = false;
        setTryingCaseId(null);
        setTryingEnvironment(undefined);
      }
    });
  };

  const tryCase = async (s: TestSuite, tc: TestCase, env: Environment | null) => {
    const { rows } = rowsFor(s);
    const iter = planIterations(rows, 1)[0];
    const controller = new AbortController();
    const result = await runCase(
      { testCase: tc, caseIndex: s.cases.indexOf(tc), iter, runVars: {} },
      s.options,
      { envVars: environmentVars(env), send: sendRequest, scripts: scripts.run, signal: controller.signal },
    );
    if (result) setTryResults((t) => ({ ...t, [tc.id]: { ...result, ...captureRunEnvironment(env) } }));
  };

  const tryUpTo = async (s: TestSuite, tc: TestCase, env: Environment | null) => {
    const { rows } = rowsFor(s);
    const runEnvironment = captureRunEnvironment(env);
    const results = await runUpTo(s, s.cases.indexOf(tc), {
      rows,
      envVars: environmentVars(env),
      send: sendRequest,
      scripts: scripts.run,
      signal: new AbortController().signal,
      onResult: (r) => setTryResults((t) => ({ ...t, [r.caseId]: { ...r, ...runEnvironment } })),
    });
    const failed = results.find((r) => !r.passed);
    setNotice(failed ? `Try up to here stopped at "${failed.caseName}", which failed.` : `Tried ${results.length} case${results.length === 1 ? "" : "s"} up to "${tc.name}".`);
  };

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
      if (item.kind === "case") setOpenCases((o) => ({ ...o, [suiteId]: item.id }));
    } else if (item.kind === "test-run") {
      setOpenRunId(item.id);
    }
  };

  const lastCommand = useRef<number | null>(null);
  useEffect(() => {
    if (!command || lastCommand.current === command.nonce) return;
    lastCommand.current = command.nonce;
    if (command.type === "open") openItem(command.item);
    if (command.type === "runs-changed") refreshRuns();
    if (command.type === "environments-changed") readEnvironments();
    if (command.type === "open-suite") {
      const target = resolveOpenTarget(suites, command.suiteId, command.caseId);
      if (!target.ok) {
        setNotice(target.notice);
      } else {
        setOpenSuiteId(target.suiteId);
        setOpenRunId(null);
        if (target.caseId) setOpenCases((o) => ({ ...o, [target.suiteId]: target.caseId }));
        if (target.notice) setNotice(target.notice);
      }
    }
  }, [command]);

  /** Suite ⋯ › Schedule…: open the suite's schedule flow in Flows, making a switched-off one first when there is none. */
  const scheduleSuite = (s: TestSuite) => {
    const made = ensureScheduleFlow(libraryStore.get().flows, s, scheduleEnvironmentId());
    if (made.created) {
      if (!libraryStore.update((now) => ({ ...now, flows: [...now.flows, made.flow] }), { onlyIfStored: true }).stored) {
        setNotice("Could not save the schedule: local storage is full.");
        return;
      }
      toast.show({ message: `Made the flow "${made.flow.name}". It is switched off until you turn it on.` });
    }
    shell.onOpenFlow(made.flow.id, made.scheduleNodeId);
  };

  const suiteLive = live && suite && live.suiteId === suite.id ? live : null;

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
          runningSuiteId={live?.running ? live.suiteId : null}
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
          <>
            <SuiteEditor
              suite={suite}
              onChange={updateSuite}
              onSchedule={() => scheduleSuite(suite)}
              onDelete={() => {
                const taken = removeById(suites, suite.id);
                if (!taken) return;
                const requests = collections;
                setSuites((list) => list.filter((s) => s.id !== suite.id));
                setOpenSuiteId(null);
                const uses = flowsUsingSuiteOrItsCases(flows, suite.id);
                const links = undoOfDelete();
                toast.show({
                  message: `Deleted the suite "${suite.name}"${uses.length ? `. ${usedByLabel(uses)}` : ""}`,
                  onUndo: () => {
                    // A request it links to can be deleted by now. The case then keeps it as its own.
                    libraryStore.update((now) => {
                      const { suites: [back], settled } = settleLinks(requests, now.collections, [taken.item]);
                      const next = { ...now, suites: reinsert(now.suites, back, taken.index) };
                      return { ...next, suites: links.relink(now, next, settled) };
                    });
                    setOpenSuiteId(taken.item.id);
                  },
                  onExpire: links.end,
                });
              }}
              onDuplicate={() => {
                const copy = { ...structuredClone(savedSuite!), id: newId(), name: `${suite.name} copy` };
                setSuites((list) => [...list, copy]);
                setOpenSuiteId(copy.id);
              }}
              openCaseId={openCaseId}
              onOpenCase={(id) => setOpenCases((o) => ({ ...o, [suite.id]: id }))}
              onOpenSettings={() => setSettingsOpen(true)}
              running={!!suiteLive?.running}
              live={suiteLive?.running ? { results: suiteLive.results, iterations: suiteLive.iterations, planned: suiteLive.planned } : null}
              anyRunning={!!live?.running}
              onRun={() => runByHand("Run suite", suite.name, (env) => void run(suite, env))}
              onStop={() => abortRef.current?.abort()}
              onTryCase={(tc) => tryByHand("Try case", tc, (env) => tryCase(suite, tc, env))}
              onTryUpTo={(tc) => tryByHand("Try up to here", tc, (env) => tryUpTo(suite, tc, env))}
              tryingCaseId={tryingCaseId}
              tryingEnvironment={tryingEnvironment}
              tryResults={tryResults}
              latestRun={latestRun && latestRun.suiteId === suite.id ? latestRun : null}
              envVars={envVars}
              envName={env?.name}
              currentEnvironment={env}
              guard={guardFor(env)}
              notice={notice}
              flows={flows}
              onOpenFlow={shell.onOpenFlow}
            />
            <LastRunPanel
              live={suiteLive}
              currentEnvironment={env}
              run={latestRun && latestRun.suiteId === suite.id ? latestRun : null}
              onOpenReport={(id, caseId, index, check) => setReport({ id, caseId, index, check })}
            />
            {settingsOpen && (
              <Modal sheet label="Run settings and data" onClose={() => setSettingsOpen(false)}>
                <div className="modal-head">
                  <h3>Run settings &amp; data</h3>
                  <button className="icon-btn" onClick={() => setSettingsOpen(false)} aria-label="Close">
                    <CloseIcon />
                  </button>
                </div>
                <div className="sheet-body">
                  <SuiteSettings suite={suite} onChange={updateSuite} envVarNames={Object.keys(envVars)} />
                </div>
              </Modal>
            )}
          </>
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
      {confirmRun.dialog}
    </div>
  );
}
