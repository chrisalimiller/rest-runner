import type { RunEnvironment } from "../runEnvironment";
import { durationOf, MAX_SAVED_BODY, type RunLogLine } from "../run";
import type { RunCut } from "../runs/record";
import type { SendOutcome } from "../types";
import { describeMode } from "./describe";
import { caseRunsLabel, plannedCases, splitCases } from "./plan";
import { textOnly } from "../responseBody";
import type { CaseResult, SuiteRunEnd, SuiteRunOptions, TestSuite } from "./types";

/** Where a saved test run came from, when it was not started from the Testing section. */
export interface TestRunSource {
  kind: "flow";
  flowId: string;
  flowName: string;
  flowRunId: string;
  /** "manual" for the Run button, or the id of the Schedule step that started the flow run. */
  trigger: string;
  /** For scheduled runs: the schedule as text, such as "Weekdays at 07:30". */
  triggerLabel?: string;
}

/** "⏱ via flow Nightly regression" for a scheduled flow run, "via flow Nightly regression" for a manual one. Null for runs started in Testing. */
export function sourceLabel(source: TestRunSource | undefined): string | null {
  if (!source) return null;
  const name = source.flowName || "(unnamed)";
  return `${source.trigger === "manual" ? "" : "⏱ "}via flow ${name}`;
}

export interface TestRunSummary extends RunEnvironment, RunCut {
  id: string;
  kind: "test";
  suiteId: string;
  suiteName: string;
  csvName?: string;
  startedAt: string;
  finishedAt: string;
  end: SuiteRunEnd;
  options: SuiteRunOptions;
  iterations: number;
  /** Cases the plan called for: enabled cases × iterations. */
  plannedCases: number;
  completed: number;
  passed: number;
  failed: number;
  checksPassed: number;
  checksFailed: number;
  /** Set when a flow's Run suite step started the run. Missing for runs started in Testing. */
  source?: TestRunSource;
}

export interface TestRun extends TestRunSummary {
  /** The suite as it was when the run started. */
  suite: TestSuite;
  columns: string[];
  log: RunLogLine[];
  results: CaseResult[];
}

export interface CaseStats {
  caseId: string;
  caseName: string;
  caseIndex: number;
  runs: number;
  passed: number;
  failed: number;
  avgMs: number;
  maxMs: number;
}

function trimOutcome(outcome: SendOutcome | undefined): SendOutcome | undefined {
  if (!outcome || !outcome.ok) return outcome;
  const response = textOnly(outcome.response, MAX_SAVED_BODY);
  return response === outcome.response ? outcome : { ...outcome, response };
}

/** A result as it is saved: a very long answer is cut. */
export const savedResult = (r: CaseResult): CaseResult => ({ ...r, outcome: trimOutcome(r.outcome) });

/** "3", or "1 of 3" when the run stopped before every planned iteration had a result. */
export function iterationsLabel(run: Pick<TestRun, "iterations" | "results">): string {
  const ran = new Set(run.results.filter((r) => !r.phase).map((r) => r.iteration)).size;
  return ran < run.iterations ? `${ran} of ${run.iterations}` : String(run.iterations);
}

/** Puts results in plan order: by iteration, then by the case's position in the suite. */
export function sortResults(results: CaseResult[]): CaseResult[] {
  return [...results].sort((a, b) => a.iteration - b.iteration || a.caseIndex - b.caseIndex);
}

export function requestMs(r: CaseResult): number {
  return r.outcome ? durationOf(r.outcome) : 0;
}

export function caseStats(run: TestRun): CaseStats[] {
  const map = new Map<string, CaseStats & { totalMs: number }>();
  for (const r of run.results) {
    let s = map.get(r.caseId);
    if (!s) {
      s = { caseId: r.caseId, caseName: r.caseName, caseIndex: r.caseIndex, runs: 0, passed: 0, failed: 0, avgMs: 0, maxMs: 0, totalMs: 0 };
      map.set(r.caseId, s);
    }
    const ms = requestMs(r);
    s.runs += 1;
    if (r.passed) s.passed += 1;
    else s.failed += 1;
    s.totalMs += ms;
    s.maxMs = Math.max(s.maxMs, ms);
  }
  return [...map.values()]
    .sort((a, b) => a.caseIndex - b.caseIndex)
    .map(({ totalMs, ...s }) => ({ ...s, avgMs: s.runs ? Math.round(totalMs / s.runs) : 0 }));
}

export interface TestRunInput extends RunEnvironment {
  id: string;
  suite: TestSuite;
  csvName?: string;
  columns: string[];
  iterations: number;
  startedAt: string;
  finishedAt: string;
  end: SuiteRunEnd;
  /** Set when the app closed during the run. */
  broken?: string;
  results: CaseResult[];
}

/** Turns raw case results into a saved test run with a summary and a run log. */
export function buildTestRun(input: TestRunInput): TestRun {
  const results = sortResults(input.results).map(savedResult);
  const { before, each, after } = splitCases(input.suite.cases, true);
  const enabled = each.length;
  const planned = plannedCases(input.suite.cases, input.iterations);
  const setupFailed = results.some((r) => r.phase === "before" && !r.passed);
  const passed = results.filter((r) => r.passed).length;
  const checks = results.flatMap((r) => r.checks);
  const checksPassed = checks.filter((c) => c.passed).length;
  const o = input.suite.options;

  const log: RunLogLine[] = [
    {
      at: input.startedAt,
      message: `Started suite "${input.suite.name}": ${enabled} case${enabled === 1 ? "" : "s"} × ${input.iterations} iteration${input.iterations === 1 ? "" : "s"}${input.csvName ? ` from ${input.csvName}` : ""}${before.length ? `, after ${before.length} setup case${before.length === 1 ? "" : "s"}` : ""}${after.length ? `, then ${after.length} teardown case${after.length === 1 ? "" : "s"}` : ""}.`,
    },
    { at: input.startedAt, message: `Run order: ${describeMode(o)}.` },
    { at: input.startedAt, message: input.environmentName ? `Environment: ${input.environmentName}.` : "No environment selected." },
  ];
  const firstFail = results.filter((r) => !r.passed).sort((a, b) => a.startedAt.localeCompare(b.startedAt))[0];
  if (firstFail) {
    const why = firstFail.checks.find((c) => !c.passed);
    log.push({
      at: firstFail.startedAt,
      message: `First failure: "${firstFail.caseName}" ${firstFail.phase ? (firstFail.phase === "before" ? "in setup" : "in teardown") : `in iteration ${firstFail.iteration + 1}`}${why ? ` (${why.name}${why.message ? `: ${why.message}` : ""})` : ""}.`,
    });
  }
  log.push({
    at: input.finishedAt,
    message: input.broken ??
      (input.end === "cancelled"
        ? "Stopped by you before every case ran."
        : input.end === "stopped-on-failure" && setupFailed
          ? "Setup failed, so the rows and teardown cases were not run."
          : input.end === "stopped-on-failure"
          ? 'Stopped after a failed case ("Stop on first failure" was on).'
          : "Every case ran."),
  });
  log.push({
    at: input.finishedAt,
    message: `Finished: ${results.length} of ${caseRunsLabel(planned)} done, ${passed} passed, ${results.length - passed} failed; ${checksPassed} of ${checks.length} checks passed.`,
  });

  return {
    id: input.id,
    kind: "test",
    suiteId: input.suite.id,
    suiteName: input.suite.name,
    csvName: input.csvName,
    environmentName: input.environmentName,
    environmentDetails: input.environmentDetails,
    startedAt: input.startedAt,
    finishedAt: input.finishedAt,
    end: input.end,
    ...(input.broken ? { broken: input.broken } : {}),
    options: o,
    iterations: input.iterations,
    plannedCases: planned,
    completed: results.length,
    passed,
    failed: results.length - passed,
    checksPassed,
    checksFailed: checks.length - checksPassed,
    suite: input.suite,
    columns: input.columns,
    log,
    results,
  };
}

export function testRunSummary(run: TestRun): TestRunSummary {
  const { suite: _s, columns: _c, log: _l, results: _r, ...summary } = run;
  return summary;
}

/** How a run ended, in a few words. */
export function endText(run: { end: SuiteRunEnd } & RunCut): string {
  if (run.broken) return "The app closed";
  return run.end === "cancelled" ? "Stopped by you" : run.end === "stopped-on-failure" ? "Stopped after a failure" : "Completed";
}

export interface TestRunTimes {
  wallMs: number;
  avgMs: number;
  p95Ms: number;
  maxMs: number;
}

export function testRunTimes(run: TestRun): TestRunTimes {
  const sorted = run.results.filter((r) => r.outcome).map(requestMs).sort((a, b) => a - b);
  const p95 = sorted.length ? sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(0.95 * sorted.length) - 1))] : 0;
  return {
    wallMs: Math.max(0, Date.parse(run.finishedAt) - Date.parse(run.startedAt)),
    avgMs: sorted.length ? Math.round(sorted.reduce((s, d) => s + d, 0) / sorted.length) : 0,
    p95Ms: p95,
    maxMs: sorted[sorted.length - 1] ?? 0,
  };
}
