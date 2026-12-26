import { parseCsv } from "../../csv";
import { environmentVars, type Environment } from "../../environments";
import { sendRequest } from "../../http";
import { captureRunEnvironment, captureRunValues, type RunEnvironment } from "../../runEnvironment";
import { setSectionStatus } from "../../sectionStatus";
import { plannedCases } from "../../testing/plan";
import { planIterations, runSuite } from "../../testing/runner";
import { buildTestRun, savedResult, type TestRunInput } from "../../testing/testRun";
import { suiteListings } from "../../testing/testRunStore";
import type { CaseResult, SuiteRunEnd, TestSuite } from "../../testing/types";
import { itemKey, suiteRecord, type RunCounts } from "../record";
import { runSaved, type RunJob } from "../registry";
import { RunWriter } from "../runStore";

export interface SuiteView extends RunEnvironment {
  suiteId: string;
  running: boolean;
  planned: number;
  iterations: number;
  results: CaseResult[];
  startedAt: number;
  finishedAt?: number;
  end?: SuiteRunEnd;
  /** Set once the run is saved. */
  runId?: string;
  saveError?: string;
}

export const suiteItem = (suiteId: string) => `suite:${suiteId}`;

/** A run of `suite` as it is now, on `env`. */
export function suiteJob(source: TestSuite, env: Environment | null): RunJob<"suite"> {
  const suite = structuredClone(source);
  const csv = suite.data ? parseCsv(suite.data.text) : null;
  const rows = csv?.rows ?? null;
  const iterations = planIterations(rows, suite.options.repeat).length;
  const planned = plannedCases(suite.cases, iterations);
  const environment = captureRunEnvironment(env);
  const envVars = environmentVars(env);
  const view: SuiteView = { ...environment, suiteId: suite.id, running: true, planned, iterations, results: [], startedAt: Date.now() };
  return {
    kind: "suite",
    item: suiteItem(suite.id),
    name: suite.name,
    view,
    run: async ({ id, startedAt, signal, scripts, show, end }) => {
      const results: CaseResult[] = [];
      let live = { ...view, startedAt: startedAt.getTime() };
      const input = (how: SuiteRunEnd): TestRunInput => ({
        id,
        suite,
        csvName: suite.data?.name,
        columns: csv?.headers ?? [],
        iterations,
        ...environment,
        startedAt: startedAt.toISOString(),
        finishedAt: new Date().toISOString(),
        end: how,
        results,
      });
      const counts: RunCounts = { unit: "case runs", passed: 0, failed: 0, planned };
      const writer = new RunWriter(suiteRecord(buildTestRun(input("cancelled"))).head, counts, { listings: suiteListings, environment: captureRunValues(env) });
      const how = await runSuite(suite, {
        rows,
        envVars,
        send: sendRequest,
        scripts,
        signal,
        onResult: (r) => {
          results.push(r);
          if (r.passed) counts.passed++;
          else counts.failed++;
          writer.add({ key: itemKey.caseRun(r), item: savedResult(r) }, { ...counts });
          show(() => ({ ...live, results: [...results] }));
        },
      });
      live = { ...live, running: false, end: how, finishedAt: Date.now(), results };
      end(live);
      setSectionStatus("testing", { failed: counts.failed, unseen: true });
      try {
        await writer.finish(suiteRecord(buildTestRun(input(how))).head);
        show(() => ({ ...live, runId: id }));
        runSaved("suite");
      } catch (e) {
        show(() => ({ ...live, saveError: e instanceof Error ? e.message : String(e) }));
      }
    },
  };
}
