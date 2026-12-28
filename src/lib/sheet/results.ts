import { captureColumns, cleanCaptureRules, compileCaptureRules, type CaptureCell, type CaptureRule } from "../capture";
import { durationOf, statusLabel, type RunEntry } from "../run";
import { itemKey } from "../runs/record";
import { addRunColumn, readRunItem, type SavedRun } from "../runs/runStore";
import type { Vars } from "../template";
import type { SendOutcome } from "../types";
import { cellOf, type RowId, type Sheet, type SheetRow } from "./sheet";

/** The last result of each row, by row id. A result has no answer: that is held until it is stored, and read from the run after that. */

export interface RowResult {
  rowId: RowId;
  runId: string;
  /** Its place in the sheet when the run started. */
  index: number;
  failed: boolean;
  /** Such as "200", "Error" or "Not sent". */
  status: string;
  ms: number;
  sentAt: string;
  /** Why the row failed. */
  why?: string;
  /** The values it was sent with, without those in `withheld`: they were not stored. */
  vars: Vars;
  withheld?: readonly string[];
  /** Picked values, by the id of their rule. */
  cells: Readonly<Record<string, CaptureCell>>;
}

type Results = ReadonlyMap<RowId, RowResult>;

const NONE: Results = new Map();
/** Results that come in one after another show together, this often. */
const SHOW_MS = 150;

const shown = new Map<string, Results>();
const coming = new Map<string, Map<RowId, RowResult>>();
/** Answers that no run has stored yet, by run and item. */
const answers = new Map<string, Map<string, RunEntry>>();
/** Answers that are too long to be stored in full. The last ones stay here whole, so that their values can still be picked. */
const whole = new Map<string, { runId: string; index: number; outcome: SendOutcome; size: number }>();
const WHOLE_CHARS = 32 * 1024 * 1024;
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setTimeout> | undefined;

/** The same map until something changes, and the same object for each row that did not. */
export const resultsOf = (requestId: string): Results => shown.get(requestId) ?? NONE;

export function subscribeResults(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

function show(): void {
  clearTimeout(timer);
  timer = undefined;
  if (coming.size === 0) return;
  for (const [id, rows] of coming) shown.set(id, new Map([...resultsOf(id), ...rows]));
  coming.clear();
  for (const listener of [...listeners]) listener();
}

function whyFailed({ outcome, sent, notes }: RunEntry): string {
  if (!outcome.ok) return `${sent === false ? "Not sent: " : ""}${outcome.error}`;
  const { status } = outcome.response;
  if (notes.includes(`HTTP ${status} counted as a failure.`)) return "Expected a status below 400";
  return notes.find((n) => n.startsWith("GraphQL errors counted")) ?? notes.at(-1) ?? "Failed";
}

/** What the last column says. */
export const verdictOf = (result: RowResult): string => (result.failed ? (result.why ?? "Failed") : "Passed");

function keepWhole(runId: string, entry: RunEntry, outcome: SendOutcome): void {
  if (!outcome.ok || !entry.outcome.ok || outcome.response.body.length <= entry.outcome.response.body.length) return;
  whole.set(`${runId} ${entry.index}`, { runId, index: entry.index, outcome, size: outcome.response.body.length });
  let size = [...whole.values()].reduce((sum, kept) => sum + kept.size, 0);
  for (const [key, kept] of whole) {
    if (size <= WHOLE_CHARS) break;
    whole.delete(key);
    size -= kept.size;
  }
}

/** The answers of a run that were too long to store, by row. */
export const wholeAnswers = (runId: string): Map<number, SendOutcome> => new Map([...whole.values()].filter((kept) => kept.runId === runId).map((kept) => [kept.index, kept.outcome]));

/** The row has other values now than the ones that were sent. */
export function isEdited({ vars, withheld }: RowResult, sheet: Sheet, row: SheetRow): boolean {
  const withheldOnly = withheld?.filter((name) => !Object.hasOwn(vars, name)).length ?? 0;
  if (Object.keys(vars).length + withheldOnly !== sheet.columns.length) return true;
  return sheet.columns.some(({ name }, i) => !withheld?.includes(name) && (!Object.hasOwn(vars, name) || vars[name] !== cellOf(row, i)));
}

export function rowResult(runId: string, entry: RunEntry, cells: RowResult["cells"]): RowResult {
  const { outcome } = entry;
  return {
    rowId: entry.rowId as RowId,
    runId,
    index: entry.index,
    failed: entry.failed,
    status: statusLabel(outcome, entry.sent),
    ms: durationOf(outcome),
    sentAt: outcome.sentAt,
    ...(entry.failed ? { why: whyFailed(entry) } : {}),
    vars: entry.vars,
    ...(entry.withheld ? { withheld: entry.withheld } : {}),
    cells,
  };
}

/** What a run of rows reports to. */
export interface RowSink {
  /** `outcome` as it came: the one in `entry` is what the run stores. */
  add(runId: string, entry: RunEntry, cells: RowResult["cells"], outcome?: SendOutcome): void;
  /** The run stored these items, so their answers can go. */
  stored(runId: string, keys: readonly string[]): void;
  /** Values of a column that was added to the stored run. */
  column(runId: string, ruleId: string, cells: ReadonlyMap<number, CaptureCell>): void;
  /** Nothing more comes. */
  over(): void;
}

export function sinkFor(requestId: string, matches?: () => boolean): RowSink {
  const allowed = () => matches?.() ?? true;
  const put = (result: RowResult) => {
    if (!allowed()) return;
    if (!coming.has(requestId)) coming.set(requestId, new Map());
    coming.get(requestId)!.set(result.rowId, result);
    timer ??= setTimeout(show, SHOW_MS);
  };
  return {
    add(runId, entry, cells, outcome = entry.outcome) {
      if (!allowed()) return;
      keepWhole(runId, entry, outcome);
      if (!answers.has(runId)) answers.set(runId, new Map());
      answers.get(runId)!.set(itemKey.row(entry.index), entry);
      put(rowResult(runId, entry, cells));
    },
    stored(runId, keys) {
      const held = answers.get(runId);
      for (const key of keys) held?.delete(key);
      if (held?.size === 0) answers.delete(runId);
    },
    column(runId, ruleId, cells) {
      if (!allowed()) return;
      show();
      for (const result of resultsOf(requestId).values()) {
        const cell = result.runId === runId ? cells.get(result.index) : undefined;
        if (cell) put({ ...result, cells: { ...result.cells, [ruleId]: cell } });
      }
      show();
    },
    over: () => {
      if (allowed()) show();
    },
  };
}

/** The whole result of a row with its answer, or undefined when its run is gone. */
export async function rowAnswer(result: Pick<RowResult, "runId" | "index">): Promise<RunEntry | undefined> {
  const key = itemKey.row(result.index);
  const entry = answers.get(result.runId)?.get(key) ?? ((await readRunItem(result.runId, key)) as RunEntry | undefined);
  const kept = whole.get(`${result.runId} ${result.index}`)?.outcome;
  return entry?.outcome.ok && kept?.ok ? { ...entry, outcome: { ...entry.outcome, response: kept.response } } : entry;
}

/**
 * Reads a new column from the answers of ended runs, for the rows on screen and in the saved runs. A run that goes on has
 * `addColumn` in its view for that. Add the rule to the sheet's captures as well, for the runs that come.
 */
export async function pickFromResults(requestId: string, rule: CaptureRule, except?: string): Promise<void> {
  const [clean] = cleanCaptureRules([rule]);
  if (!clean) return;
  const runs = new Set([...resultsOf(requestId).values()].map((r) => r.runId));
  for (const runId of runs) if (runId !== except) sinkFor(requestId).column(runId, clean.id, await addRunColumn(runId, clean, wholeAnswers(runId)));
}

/** Shows the rows of a saved run, for a request that has no results yet in this session. */
export function showSavedRun(requestId: string, { run, head, items }: SavedRun, expected?: { sheetId?: string }): boolean {
  if (head.kind !== "csv") return false;
  if (expected && head.run.sheetId !== expected.sheetId) return false;
  const columns = head.run.capture?.columns ?? [];
  const rows = (items as RunEntry[]).filter((e) => e.rowId !== undefined);
  const results = rows.map((e) => rowResult(run.id, e, Object.fromEntries(columns.flatMap((c, i) => (e.captures?.[i] ? [[c.ruleId, e.captures[i]]] : [])))));
  coming.set(requestId, new Map([...results.map((r) => [r.rowId, r] as const), ...resultsOf(requestId), ...(coming.get(requestId) ?? [])]));
  show();
  return true;
}

export const cellsById = (rules: readonly CaptureRule[], cells: readonly CaptureCell[] = []): RowResult["cells"] =>
  Object.fromEntries(captureColumns(compileCaptureRules(rules)).flatMap((c, i) => (cells[i] ? [[c.ruleId, cells[i]]] : [])));

/** Drops the live results of a request whose sheet was removed, so a later sheet with the same id cannot inherit them. */
export function clearResults(requestId: string): void {
  const had = [shown.delete(requestId), coming.delete(requestId)].includes(true);
  if (had) for (const listener of [...listeners]) listener();
}

export function resetResultsForTests(): void {
  clearTimeout(timer);
  timer = undefined;
  shown.clear();
  coming.clear();
  answers.clear();
  whole.clear();
}
