import type { BatchEnd, BatchItemResult, BatchOptions } from "./batch";
import { alignCells, captureColumns, compileCaptureRules, evaluateCaptures, MAX_CAPTURE_RULES, problemCells, type CaptureCell, type CaptureColumn, type CaptureRule } from "./capture";
import { graphqlErrorsOf, summarizeGraphqlErrors } from "./graphqlErrors";
import type { RunCut } from "./runs/record";
import { scriptNotes } from "./requestScripts";
import { findPlaceholders, type Vars } from "./template";
import type { ScriptOutput } from "./testing/types";
import { textOnly } from "./responseBody";
import type { RequestDef, SendOutcome } from "./types";

/** Response bodies above this size are cut short when a run is saved. */
export const MAX_SAVED_BODY = 1024 * 1024;

export interface RunEntry {
  /** 0-based CSV data row. */
  index: number;
  /** The row of a sheet. Runs of a CSV file, and older ones, have only `index`. */
  rowId?: number;
  vars: Vars;
  /** Columns whose value was not saved because it held a secret. In `vars` they show the mask, which must never be sent. */
  withheld?: string[];
  outcome: SendOutcome;
  failed: boolean;
  /** Plain-language notes about this call, for the explorer and reports. */
  notes: string[];
  /** False on preparation failure. Older entries omit this and count as sent. */
  sent?: boolean;
  /** What the request's scripts did for this row. Runs saved before scripts existed don't have these. */
  preScript?: ScriptOutput;
  postScript?: ScriptOutput;
  scriptVars?: Vars;
  /** Values captured from this call's response, one per column of `Run.capture`. Missing when the run captured nothing. */
  captures?: CaptureCell[];
}

export interface RunLogLine {
  at: string;
  message: string;
}

export interface RunSummary extends RunCut {
  id: string;
  /** Id of the request the run was made from. Runs saved before this field existed don't have it. */
  requestId?: string;
  /** Id of the earlier run whose failed rows this run sent again. Row numbers match the original CSV. Missing on ordinary runs and old runs. */
  rerunOf?: string;
  /** The rows were those of the request's sheet. Missing on runs of a CSV file, which older versions made. */
  ofSheet?: boolean;
  /** Identifies the sheet instance whose row ids this run recorded. Missing on older runs and CSV file runs. */
  sheetId?: string;
  requestName: string;
  method: string;
  urlTemplate: string;
  csvName: string;
  /** Whole-CSV identity, including for partial reruns. Legacy runs omit it. */
  csvId?: string;
  /** Name of the environment used, if any. */
  environmentName?: string;
  totalRows: number;
  startedAt: string;
  finishedAt: string;
  end: BatchEnd;
  /** Set when something unexpected ended the run early; `end` is then "cancelled". */
  error?: string;
  options: BatchOptions;
  completed: number;
  passed: number;
  failed: number;
}

export interface Run extends RunSummary {
  request: RequestDef;
  columns: string[];
  log: RunLogLine[];
  entries: RunEntry[];
  /** The capture columns the run was made with, as they were then. Missing on runs without captures. */
  capture?: { columns: CaptureColumn[] };
}

export interface RunStats {
  completed: number;
  sent: number;
  notSent: number;
  passed: number;
  failed: number;
  connectionErrors: number;
  notRun: number;
  statusCounts: [string, number][];
  minMs: number;
  avgMs: number;
  p50Ms: number;
  p95Ms: number;
  maxMs: number;
  wallMs: number;
}

export function durationOf(outcome: SendOutcome): number {
  return outcome.ok ? outcome.response.durationMs : outcome.durationMs;
}

export function statusLabel(outcome: SendOutcome, sent?: boolean): string {
  if (sent === false) return "Not sent";
  return outcome.ok ? String(outcome.response.status) : "Error";
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const i = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[i];
}

function countSent(entries: RunEntry[]): number {
  return entries.filter((e) => e.sent !== false).length;
}

export function runStats(run: Run): RunStats {
  const durations = run.entries.map((e) => durationOf(e.outcome)).sort((a, b) => a - b);
  const counts = new Map<string, number>();
  for (const e of run.entries) {
    const label = statusLabel(e.outcome, e.sent);
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  const passed = run.entries.filter((e) => !e.failed).length;
  const sent = countSent(run.entries);
  const total = durations.reduce((s, d) => s + d, 0);
  return {
    completed: run.entries.length,
    sent,
    notSent: run.entries.length - sent,
    passed,
    failed: run.entries.length - passed,
    connectionErrors: run.entries.filter((e) => e.sent !== false && !e.outcome.ok).length,
    notRun: run.totalRows - run.entries.length,
    statusCounts: [...counts.entries()].sort((a, b) => a[0].localeCompare(b[0])),
    minMs: durations[0] ?? 0,
    avgMs: durations.length ? Math.round(total / durations.length) : 0,
    p50Ms: percentile(durations, 50),
    p95Ms: percentile(durations, 95),
    maxMs: durations[durations.length - 1] ?? 0,
    wallMs: Math.max(0, Date.parse(run.finishedAt) - Date.parse(run.startedAt)),
  };
}

/** Use the original responses by row because saved bodies may be truncated. A run of a sheet has only the saved ones. */
export function withCaptureColumn(run: Run, rule: CaptureRule, responses: ReadonlyMap<number, SendOutcome>, secretsOf: (outcome: SendOutcome) => readonly string[] = () => []): Run {
  const before = run.capture?.columns ?? [];
  const [compiled] = compileCaptureRules([rule]);
  if (!compiled || before.length >= MAX_CAPTURE_RULES || before.some((c) => c.ruleId === rule.id)) return run;
  return {
    ...run,
    capture: { columns: [...before, compiled.column] },
    entries: run.entries.map((entry) => {
      const live = responses.get(entry.index);
      const outcome = live ?? entry.outcome;
      const response = outcome.ok ? outcome.response : null;
      const cut = !live && response !== null && response.sizeBytes > MAX_SAVED_BODY && response.body.length >= MAX_SAVED_BODY;
      const cells = cut ? problemCells(1, "too-large") : evaluateCaptures([compiled], response, secretsOf(outcome));
      return { ...entry, captures: [...alignCells(before, entry.captures), ...cells] };
    }),
  };
}

function looksJson(contentType: string | undefined): boolean {
  return !!contentType && /[/+]json\b/i.test(contentType);
}

/** Writes the per-call notes that explain what happened with one request. */
export function entryNotes(result: BatchItemResult, options: BatchOptions, def?: RequestDef): string[] {
  const notes: string[] = [];
  const { outcome } = result;
  const fromScripts = scriptNotes(result, (def?.postScript ?? "").trim() !== "", outcome.ok);
  if (result.sent === false) {
    if (!outcome.ok && !result.preScript?.error) return [`Not sent: ${outcome.error}`, ...fromScripts];
    return fromScripts;
  }
  const req = outcome.request;

  const unfilled = new Set([
    ...(outcome.ok ? outcome.unfilledPlaceholders ?? [] : []),
    ...findPlaceholders(req.url),
    ...req.headers.flatMap(([k, v]) => [...findPlaceholders(k), ...findPlaceholders(v)]),
    ...findPlaceholders(req.body ?? ""),
  ]);
  if (unfilled.size) {
    notes.push(`Placeholders with no value were sent as written: ${[...unfilled].map((n) => `{{${n}}}`).join(", ")}.`);
  }

  if (!outcome.ok) {
    notes.push(`No response: ${/[.!?]$/.test(outcome.error) ? outcome.error : `${outcome.error}.`} Counted as a failure.`);
    return [...notes, ...fromScripts];
  }

  const res = outcome.response;
  if (res.status >= 400) {
    notes.push(
      options.httpErrorsFail
        ? `HTTP ${res.status} counted as a failure.`
        : `HTTP ${res.status} not counted as a failure ("Count 4xx/5xx as failures" was off).`,
    );
  } else if (res.status >= 300) {
    notes.push(`HTTP ${res.status} redirect was returned and not followed.`);
  }

  const gqlErrors = graphqlErrorsOf(req, res);
  if (gqlErrors) {
    const partial = gqlErrors.partialData ? " Partial data was returned too." : "";
    notes.push(
      req.graphql?.errorsFail
        ? `GraphQL errors counted as a failure: ${summarizeGraphqlErrors(gqlErrors)}.${partial}`
        : `GraphQL errors not counted as a failure (the request accepts them): ${summarizeGraphqlErrors(gqlErrors)}.${partial}`,
    );
  }

  const contentType = res.headers.find(([k]) => k.toLowerCase() === "content-type")?.[1];
  if (looksJson(contentType) && res.body.trim() !== "") {
    try {
      JSON.parse(res.body);
    } catch {
      notes.push(`Response says it is JSON (${contentType}) but the body does not parse as JSON.`);
    }
  }
  if (res.sizeBytes > MAX_SAVED_BODY) {
    notes.push(`Response body is ${res.sizeBytes.toLocaleString()} bytes; only the first ${MAX_SAVED_BODY.toLocaleString()} characters were saved.`);
  }
  return [...notes, ...fromScripts];
}

function trimBody(outcome: SendOutcome): SendOutcome {
  if (!outcome.ok) return outcome;
  const response = textOnly(outcome.response, MAX_SAVED_BODY);
  return response === outcome.response ? outcome : { ...outcome, response };
}

export interface RunInput {
  id: string;
  request: RequestDef;
  csvName: string;
  csvId?: string;
  columns: string[];
  totalRows: number;
  options: BatchOptions;
  startedAt: string;
  finishedAt: string;
  end: BatchEnd;
  error?: string;
  results: BatchItemResult[];
  /** Placeholders the request uses that neither the CSV nor the environment fills. */
  missingPlaceholders: string[];
  environmentName?: string;
  /** Id of the run whose failed rows were sent again, if this is a re-run. */
  rerunOf?: string;
  /** The rows are those of a sheet, not of a CSV file. */
  ofSheet?: boolean;
  /** Identifies the sheet instance whose row ids this run recorded. */
  sheetId?: string;
  /** Values to read from each live response, before its body is cut for saving. */
  captureRules?: readonly CaptureRule[];
  /** Secret values to mask in captured values. */
  captureSecrets?: readonly string[];
}

function describeOptions(o: BatchOptions): string {
  return [
    `${o.concurrency} concurrent`,
    o.delayMs ? `${o.delayMs} ms delay` : "no delay",
    o.httpErrorsFail ? "4xx/5xx count as failures" : "4xx/5xx do not count as failures",
    o.stopOnFailure ? "stop on first failure" : "keep going after failures",
  ].join(", ");
}

export function savedEntry(r: BatchItemResult, options: BatchOptions, request: RequestDef, compiled: ReturnType<typeof compileCaptureRules>, secrets?: readonly string[]): RunEntry {
  return {
    ...r,
    // Read before trimBody: the saved body is cut, the live one is not.
    ...(compiled.length ? { captures: evaluateCaptures(compiled, r.outcome.ok ? r.outcome.response : null, secrets) } : {}),
    outcome: trimBody(r.outcome),
    notes: entryNotes(r, options, request),
  };
}

/** A run that the app cut off, whose head is from its start: what it says about the rows is made again from them. */
export function cutRun(run: Run, finishedAt: string, broken: string): Run {
  const passed = run.entries.filter((e) => !e.failed).length;
  const failed = run.entries.length - passed;
  return {
    ...run,
    finishedAt,
    broken,
    completed: run.entries.length,
    passed,
    failed,
    // The last two lines of the head say how a run without rows ended.
    log: [...run.log.slice(0, -2), { at: finishedAt, message: broken }, { at: finishedAt, message: `Finished: ${countSent(run.entries)} of ${run.totalRows} sent, ${passed} passed, ${failed} failed.` }],
  };
}

export function endText(run: Pick<RunSummary, "end" | "error" | "broken">): string {
  if (run.broken) return "The app closed";
  return run.error ? "Stopped by an error" : run.end === "cancelled" ? "Stopped by you" : run.end === "stopped-on-failure" ? "Stopped after a failure" : "Completed";
}

/** Turns the raw results of a batch into a saved run with notes and a run log. */
export function buildRun(input: RunInput): Run {
  const compiled = compileCaptureRules(input.captureRules ?? []);
  const entries: RunEntry[] = [...input.results]
    .sort((a, b) => a.index - b.index)
    .map((r) => savedEntry(r, input.options, input.request, compiled, input.captureSecrets));
  const passed = entries.filter((e) => !e.failed).length;
  const failed = entries.length - passed;
  const sent = countSent(entries);
  const allSent = sent === input.totalRows;

  const log: RunLogLine[] = [
    {
      at: input.startedAt,
      message: input.rerunOf
        ? `Re-run of the ${input.totalRows} failed ${input.totalRows === 1 ? "row" : "rows"} of an earlier run: ${input.request.method} ${input.request.url}, rows from ${input.csvName}. Row numbers match the CSV.`
        : `Started ${input.request.method} ${input.request.url} with ${input.totalRows} rows from ${input.csvName}.`,
    },
    { at: input.startedAt, message: `Settings: ${describeOptions(input.options)}.` },
    {
      at: input.startedAt,
      message: input.environmentName ? `Environment: ${input.environmentName}.` : "No environment selected.",
    },
  ];
  const pre = (input.request.preScript ?? "").trim() !== "";
  const post = (input.request.postScript ?? "").trim() !== "";
  if (pre || post) {
    const which = pre && post ? "Pre-request and post-response scripts" : pre ? "Pre-request script" : "Post-response script";
    log.push({ at: input.startedAt, message: `${which} ran for each row; each row starts with its own copy of the script variables.` });
  }
  if (input.missingPlaceholders.length) {
    log.push({
      at: input.startedAt,
      message: `No CSV column or environment variable for ${input.missingPlaceholders.map((p) => `{{${p}}}`).join(", ")}.`,
    });
  }
  const firstFailure = entries.filter((e) => e.failed).sort((a, b) => a.outcome.sentAt.localeCompare(b.outcome.sentAt))[0];
  if (firstFailure) {
    log.push({ at: firstFailure.outcome.sentAt, message: `First failure on row ${firstFailure.index + 1} (${statusLabel(firstFailure.outcome, firstFailure.sent)}).` });
  }
  const scriptFailures = entries.filter((e) => [e.preScript, e.postScript].some((s) => s?.error && !s.stopped) || [...(e.preScript?.tests ?? []), ...(e.postScript?.tests ?? [])].some((t) => !t.passed)).length;
  if (scriptFailures) log.push({ at: input.finishedAt, message: `Scripts failed or had failing tests on ${scriptFailures} ${scriptFailures === 1 ? "row" : "rows"}.` });
  const endMessage = input.error
    ? `The run ended early because of an unexpected error: ${input.error}. Results up to then were kept.`
    : input.end === "cancelled"
      ? (allSent ? "Stopped by you after all rows were sent." : "Stopped by you.")
      : input.end === "stopped-on-failure"
        ? "Stopped after a failure (\"Stop on first failure\" was on)."
        : allSent ? "All rows were sent." : "Some rows could not be sent.";
  log.push({ at: input.finishedAt, message: endMessage });
  log.push({
    at: input.finishedAt,
    message: `Finished: ${sent} of ${input.totalRows} sent, ${passed} passed, ${failed} failed.`,
  });

  return {
    id: input.id,
    requestId: input.request.id,
    ...(input.rerunOf ? { rerunOf: input.rerunOf } : {}),
    ...(input.ofSheet ? { ofSheet: true } : {}),
    ...(input.sheetId ? { sheetId: input.sheetId } : {}),
    requestName: input.request.name,
    method: input.request.method,
    urlTemplate: input.request.url,
    csvName: input.csvName,
    csvId: input.csvId,
    environmentName: input.environmentName,
    totalRows: input.totalRows,
    startedAt: input.startedAt,
    finishedAt: input.finishedAt,
    end: input.end,
    ...(input.error ? { error: input.error } : {}),
    options: input.options,
    completed: entries.length,
    passed,
    failed,
    request: input.request,
    columns: input.columns,
    log,
    entries,
    ...(compiled.length ? { capture: { columns: captureColumns(compiled) } } : {}),
  };
}

export function summaryOf(run: Run): RunSummary {
  const { request: _r, columns: _c, log: _l, entries: _e, capture: _cap, ...summary } = run;
  return summary;
}
