import { parseCsv } from "../csv";
import { environmentVars, type Environment } from "../environments";
import { sendRequest } from "../http";
import { createItemState } from "../itemState";
import { captureRunEnvironment, type RunEnvironment } from "../runEnvironment";
import type { TryResult } from "./caseStatus";
import { planIterations, runCase, runUpTo } from "./runner";
import { createWorkerScriptRunner, type ScriptRunner } from "./scriptRunner";
import type { TestCase, TestSuite } from "./types";

/** A saved test run to show full width, optionally filtered to one case. */
export interface OpenReport {
  id: string;
  caseId?: string;
  index?: number;
  check?: string;
}

export interface SuiteView {
  /** Null means all cases are collapsed, and undefined that the first one is open. */
  openCaseId?: string | null;
  tryResults: Record<string, TryResult>;
  trying: { caseId: string; environment: RunEnvironment } | null;
  settingsOpen: boolean;
  /** The saved run whose report is shown instead of the suite. */
  report: OpenReport | null;
  notice: string | null;
}

/** What the editor of each suite remembers while the app is open. */
export const suiteViews = createItemState<SuiteView>({ tryResults: {}, trying: null, settingsOpen: false, report: null, notice: null });

/** Shows the suite itself, on one case when given. */
export const showSuite = (id: string, caseId?: string) => suiteViews.set(id, { report: null, ...(caseId ? { openCaseId: caseId } : {}) });

let trying = false;
/** One case is tried at a time, in whatever suite. */
export const isTrying = () => trying;

/** Results of the cases that a new run of the suite is about to replace. */
export const forgetTries = (suite: TestSuite) =>
  suiteViews.set(suite.id, ({ tryResults }) => ({ tryResults: Object.fromEntries(Object.entries(tryResults).filter(([id]) => !suite.cases.some((c) => c.id === id))) }));

/** The try belongs to its suite: it goes on, and its result is there, when another tab is opened meanwhile. */
async function tryIn(suite: TestSuite, tc: TestCase, env: Environment | null, work: (scripts: ScriptRunner, keep: (caseId: string, r: Omit<TryResult, keyof RunEnvironment>) => void) => Promise<string | null>): Promise<void> {
  if (trying) return;
  trying = true;
  const environment = captureRunEnvironment(env);
  const scripts = createWorkerScriptRunner();
  suiteViews.set(suite.id, { trying: { caseId: tc.id, environment } });
  try {
    const notice = await work(scripts.run, (caseId, r) => suiteViews.set(suite.id, (now) => ({ tryResults: { ...now.tryResults, [caseId]: { ...r, ...environment } as TryResult } })));
    if (notice) suiteViews.set(suite.id, { notice });
  } finally {
    trying = false;
    scripts.dispose();
    suiteViews.set(suite.id, { trying: null });
  }
}

const rowsOf = (s: TestSuite) => (s.data ? parseCsv(s.data.text).rows : null);

export const tryCase = (suite: TestSuite, tc: TestCase, env: Environment | null) =>
  tryIn(suite, tc, env, async (scripts, keep) => {
    const iter = planIterations(rowsOf(suite), 1)[0];
    const result = await runCase(
      { testCase: tc, caseIndex: suite.cases.indexOf(tc), iter, runVars: {} },
      suite.options,
      { envVars: environmentVars(env), send: sendRequest, scripts, signal: new AbortController().signal },
    );
    if (result) keep(tc.id, result);
    return null;
  });

export const tryUpTo = (suite: TestSuite, tc: TestCase, env: Environment | null) =>
  tryIn(suite, tc, env, async (scripts, keep) => {
    const results = await runUpTo(suite, suite.cases.indexOf(tc), {
      rows: rowsOf(suite),
      envVars: environmentVars(env),
      send: sendRequest,
      scripts,
      signal: new AbortController().signal,
      onResult: (r) => keep(r.caseId, r),
    });
    const failed = results.find((r) => !r.passed);
    return failed ? `Try up to here stopped at "${failed.caseName}", which failed.` : `Tried ${results.length} case${results.length === 1 ? "" : "s"} up to "${tc.name}".`;
  });
