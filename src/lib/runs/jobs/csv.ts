import { runBatch, type BatchEnd, type BatchItemResult, type BatchOptions } from "../../batch";
import { settleBatch } from "../../batchRun";
import { compileCaptureRules, type CaptureRule } from "../../capture";
import type { CsvData } from "../../csv";
import { environmentVars, type Environment } from "../../environments";
import { sendRequest } from "../../http";
import { usableSecrets } from "../../redactStorage";
import { buildRun, savedEntry, type RunInput } from "../../run";
import { captureRunEnvironment, captureRunValues, type RunEnvironment } from "../../runEnvironment";
import { csvListings } from "../../runStore";
import { storedSecrets } from "../../secrets";
import type { Vars } from "../../template";
import type { RequestDef } from "../../types";
import { csvRecord, itemKey, type RunCounts } from "../record";
import { runSaved, type RunJob } from "../registry";
import { addRunColumn, deleteRuns, RunWriter } from "../runStore";

export interface CsvFile {
  name: string;
  data: CsvData;
  id: string;
}

export interface CsvView {
  running: boolean;
  /** The request, options and columns of this run, not the ones in the editor. */
  def: RequestDef;
  options: BatchOptions;
  rules: CaptureRule[];
  file: CsvFile;
  environment: RunEnvironment;
  results: BatchItemResult[];
  total: number;
  startedAt: number;
  finishedAt?: number;
  end?: BatchEnd;
  runError?: string;
  savedRunId?: string;
  saveError?: string;
  /** Secrets as they were during the run. Its answers can still hold one that was changed or removed since. */
  secrets: string[];
  /** Adds a column to the run on screen, and to the saved one once it is there. */
  addColumn: (rule: CaptureRule) => void;
}

export interface CsvPlan {
  def: RequestDef;
  options: BatchOptions;
  rules: CaptureRule[];
  file: CsvFile;
  rows: Vars[];
  indices?: number[];
  rerunOf?: string;
  missing: string[];
}

export const csvItem = (requestId: string) => `csv:${requestId}`;
const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function csvJob(plan: CsvPlan, env: Environment | null, scriptVars: Vars): RunJob<"csv"> {
  const def = structuredClone(plan.def);
  const options = { ...plan.options };
  const vars = { ...scriptVars };
  const envVars = environmentVars(env);
  const environment = captureRunEnvironment(env);
  const view: CsvView = {
    running: true,
    def,
    options,
    rules: plan.rules,
    file: plan.file,
    environment,
    results: [],
    total: plan.rows.length,
    startedAt: Date.now(),
    secrets: usableSecrets(storedSecrets()),
    addColumn: () => {},
  };
  return {
    kind: "csv",
    item: csvItem(def.id),
    name: def.name,
    view,
    run: async ({ id, startedAt, signal, abort, scripts, show, end }) => {
      const results: BatchItemResult[] = [];
      const compiled = compileCaptureRules(plan.rules);
      const secretsNow = () => (live.secrets = usableSecrets([...live.secrets, ...storedSecrets()]));
      /** Columns picked while the run went on. The saved rows get them once the run is saved. */
      let waiting: CaptureRule[] | null = [];
      let saving: Promise<unknown> = Promise.resolve();
      const saveColumn = (rule: CaptureRule) => {
        saving = saving.then(async () => {
          try {
            await addRunColumn(id, rule, new Map(results.map((r) => [r.index, r.outcome])));
          } catch (e) {
            live.saveError = `The column shows here but could not be added to the saved run: ${messageOf(e)}`;
            show(now);
          }
        });
      };
      const live: CsvView = {
        ...view,
        startedAt: startedAt.getTime(),
        addColumn: (rule) => {
          live.rules = [...live.rules, rule];
          if (waiting) waiting.push(rule);
          else saveColumn(rule);
          show(now, true);
        },
      };
      const now = () => ({ ...live, results: [...results] });
      const input = (how: BatchEnd, error?: string): RunInput => ({
        id,
        request: def,
        csvName: plan.file.name,
        csvId: plan.file.id,
        columns: plan.file.data.headers,
        totalRows: plan.rows.length,
        options,
        startedAt: startedAt.toISOString(),
        finishedAt: new Date().toISOString(),
        end: how,
        error,
        results,
        missingPlaceholders: plan.missing,
        environmentName: environment.environmentName,
        rerunOf: plan.rerunOf,
        captureRules: plan.rules,
        captureSecrets: live.secrets,
      });
      show(now, true);
      const counts: RunCounts = { unit: "rows", passed: 0, failed: 0, planned: plan.rows.length };
      const writer = new RunWriter(csvRecord(buildRun(input("cancelled"))).head, counts, { listings: csvListings, environment: captureRunValues(env) });
      const { end: how, error } = await settleBatch(
        (s, onResult) => runBatch(def, plan.rows, options, sendRequest, onResult, s, envVars, { runner: scripts, vars }, plan.indices),
        { signal, abort },
        (r) => {
          results.push(r);
          if (r.failed) counts.failed++;
          else counts.passed++;
          writer.add({ key: itemKey.row(r.index), item: savedEntry(r, options, def, compiled, secretsNow()) }, { ...counts });
          show(now);
        },
      );
      secretsNow();
      Object.assign(live, { running: false, end: how, runError: error, finishedAt: Date.now() } satisfies Partial<CsvView>);
      // The run is over whether or not saving it works.
      end(now());
      try {
        await writer.finish(csvRecord(buildRun(input(how, error))).head);
        if (results.length === 0) return await deleteRuns([id]);
        for (const rule of waiting) saveColumn(rule);
        waiting = null;
        await saving;
        live.savedRunId = id;
        show(now);
        runSaved("csv");
      } catch (e) {
        live.saveError = `The run finished but could not be saved: ${messageOf(e)}`;
        show(now);
      }
    },
  };
}
