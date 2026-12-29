import { runBatch, type BatchEnd, type BatchItemResult, type BatchOptions } from "../../batch";
import { settleBatch } from "../../batchRun";
import { compileCaptureRules, evaluateCaptures, type CaptureRule } from "../../capture";
import type { CsvData } from "../../csv";
import { environmentVars, type Environment } from "../../environments";
import { sendRequest } from "../../http";
import { usableSecrets, withEncodedForms, withhold } from "../../redactStorage";
import { textOnly } from "../../responseBody";
import { buildRun, savedEntry, type RunInput } from "../../run";
import { captureRunEnvironment, captureRunValues, type RunEnvironment } from "../../runEnvironment";
import { csvListings } from "../../runStore";
import { storedSecrets } from "../../secrets";
import { cellsById, wholeAnswers, type RowSink } from "../../sheet/results";
import type { Vars } from "../../template";
import type { RequestDef } from "../../types";
import { unsavedHider } from "../../unsavedValues";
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
  sheetId?: string;
  rowIds?: readonly number[];
  /** The request, options and columns of this run, not the ones in the editor. */
  def: RequestDef;
  options: BatchOptions;
  rules: CaptureRule[];
  file: CsvFile;
  environment: RunEnvironment;
  /** Those of a sheet have no answer: see `CsvPlan.sink`. */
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
  /** The id of each row, when they are rows of a sheet. */
  rowIds?: readonly number[];
  /** Identifies the sheet instance whose row ids are recorded. */
  sheetId?: string;
  /** Sheet columns marked unsaved: never written to saved runs either. */
  unsavedColumns?: readonly string[];
  /** Gets each result as it comes. The run then keeps no answers itself: they leave memory once they are stored. */
  sink?: RowSink;
  rerunOf?: string;
  missing: string[];
}

/** What the log and the counts of a run need. */
function withoutAnswer(r: BatchItemResult): BatchItemResult {
  const { outcome } = r;
  const request = { ...outcome.request, headers: [], body: undefined };
  const script = (s: BatchItemResult["preScript"]) => s && { ...s, logs: [] };
  return {
    ...r,
    preScript: script(r.preScript),
    postScript: script(r.postScript),
    scriptVars: undefined,
    outcome: outcome.ok ? { ...outcome, request, response: { ...textOnly(outcome.response, 0), headers: [] } } : { ...outcome, request },
  };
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
    sheetId: plan.sheetId,
    rowIds: plan.rowIds,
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
            const cells = await addRunColumn(id, rule, plan.sink ? wholeAnswers(id) : new Map(results.map((r) => [r.index, r.outcome])));
            plan.sink?.column(id, rule.id, cells);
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
        ofSheet: plan.rowIds !== undefined,
        ...(plan.sheetId ? { sheetId: plan.sheetId } : {}),
        captureRules: plan.rules,
        captureSecrets: live.secrets,
      });
      show(now, true);
      const counts: RunCounts = { unit: "rows", passed: 0, failed: 0, planned: plan.rows.length };
      const writer = new RunWriter(csvRecord(buildRun(input("cancelled"))).head, counts, { listings: csvListings, environment: captureRunValues(env) }, (keys) => plan.sink?.stored(id, keys));
      const idOf = new Map(plan.rowIds?.map((rowId, i) => [plan.indices?.[i] ?? i, rowId]));
      const unsaved = new Set(plan.unsavedColumns ?? []);
      const { end: how, error } = await settleBatch(
        (s, onResult) => runBatch(def, plan.rows, options, sendRequest, onResult, s, envVars, { runner: scripts, vars }, plan.indices),
        { signal, abort },
        (sent) => {
          const rowId = idOf.get(sent.index);
          const r = rowId === undefined ? sent : { ...sent, rowId };
          results.push(plan.sink ? withoutAnswer(r) : r);
          if (r.failed) counts.failed++;
          else counts.passed++;
          const rowUnsaved = unsaved.size ? [...unsaved].map((name) => r.vars[name]).filter((v): v is string => typeof v === "string" && v !== "") : [];
          const rowNeedles = rowUnsaved.length ? withEncodedForms(usableSecrets(rowUnsaved)) : [];
          const rowSecrets = rowNeedles.length ? usableSecrets([...secretsNow(), ...rowNeedles]) : secretsNow();
          const hide = unsavedHider(rowUnsaved);
          const outcome = hide ? hide(r.outcome) : r.outcome;
          let entry = savedEntry({ ...r, outcome }, options, def, compiled, rowSecrets);
          if (unsaved.size) {
            const { values, withheld } = withhold(entry.vars, [], entry.withheld, (name) => unsaved.has(name) && entry.vars[name] !== "");
            if (withheld.length) entry = { ...entry, vars: values, withheld };
            if (hide) {
              const { preScript, postScript, scriptVars, notes, captures } = entry;
              entry = { ...entry, ...hide({ notes, ...(preScript && { preScript }), ...(postScript && { postScript }), ...(scriptVars && { scriptVars }), ...(captures && { captures }) }) };
            }
          }
          if (plan.sink) {
            const picked = waiting ?? [];
            const late = evaluateCaptures(compileCaptureRules(picked), outcome.ok ? outcome.response : null, rowSecrets);
            plan.sink.add(id, entry, { ...cellsById(plan.rules, entry.captures), ...cellsById(picked, late) }, outcome);
          }
          writer.add({ key: itemKey.row(r.index), item: entry }, { ...counts });
          show(now);
        },
      );
      secretsNow();
      plan.sink?.over();
      Object.assign(live, { running: false, end: how, runError: error, finishedAt: Date.now() } satisfies Partial<CsvView>);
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
