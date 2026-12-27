import { joinSteps } from "./flows/flowRunStore";
import type { FlowPart } from "./flows/types";
import { durationOf, runStats, statusLabel, type Run, type RunEntry, type RunSummary } from "./run";
import type { SavedRun } from "./runs/runStore";
import type { CaseResult } from "./testing/types";
import type { CallResult, EachResult } from "./tools/types";

/** A call counts as slower when it takes at least this much longer than before AND at least SLOWER_MIN_MS more. */
export const SLOWER_RATIO = 1.5;
export const SLOWER_MIN_MS = 100;

export type ChangeKind = "regression" | "fix" | "slower" | "faster" | "status" | "new" | "missing";
export type CompareFilter = "all" | "regressions" | "fixes" | "slower";

export interface RowChange {
  /** 0-based CSV row. */
  index: number;
  base: RunEntry | null;
  current: RunEntry | null;
  baseStatus: string;
  currentStatus: string;
  baseMs: number | null;
  currentMs: number | null;
  /** Pass to fail, or a worse status class when pass/fail is unchanged. */
  regression: boolean;
  /** Fail to pass, or a better status class when pass/fail is unchanged. */
  fix: boolean;
  slower: boolean;
  faster: boolean;
  /** The status class (2xx, 4xx, Error...) is different. */
  statusChanged: boolean;
  /** Present on one side only. */
  onlyIn: "base" | "current" | null;
  kind: ChangeKind;
}

export interface Delta {
  base: number;
  current: number;
  delta: number;
}

export interface CompareSummary {
  baseCompleted: number;
  currentCompleted: number;
  passed: Delta;
  failed: Delta;
  avgMs: Delta;
  p50Ms: Delta;
  p95Ms: Delta;
}

export interface Comparison {
  summary: CompareSummary;
  /** Rows that differ, in row order. */
  changes: RowChange[];
  /** Rows present in both runs. */
  compared: number;
  /** Rows present in both runs with no meaningful difference. */
  unchanged: number;
  counts: { regressions: number; fixes: number; slower: number; onlyBase: number; onlyCurrent: number };
  /** Plain-language reasons the match may be imperfect. Empty when the runs line up. */
  warnings: string[];
}

export function statusClassLabel(label: string): string {
  const n = Number(label);
  return Number.isFinite(n) && n > 0 ? `${Math.floor(n / 100)}xx` : label;
}

/** Higher is worse. */
function severity(label: string): number {
  const n = Number(label);
  if (!Number.isFinite(n)) return 5;
  if (n < 300) return 0;
  if (n < 400) return 1;
  if (n < 500) return 2;
  return 3;
}

export function isSlower(baseMs: number, currentMs: number): boolean {
  return currentMs >= baseMs * SLOWER_RATIO && currentMs - baseMs >= SLOWER_MIN_MS;
}

export function isFaster(baseMs: number, currentMs: number): boolean {
  return isSlower(currentMs, baseMs);
}

/** Nearest-rank percentile of an unsorted list. */
export function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const i = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[i];
}

function delta(base: number, current: number): Delta {
  return { base, current, delta: current - base };
}

/** Classifies one row. Returns null when both sides exist and nothing meaningful changed. */
export function classifyRow(index: number, base: RunEntry | null, current: RunEntry | null): RowChange | null {
  if (!base && !current) return null;
  const baseStatus = base ? statusLabel(base.outcome, base.sent) : "";
  const currentStatus = current ? statusLabel(current.outcome, current.sent) : "";
  const baseMs = base ? durationOf(base.outcome) : null;
  const currentMs = current ? durationOf(current.outcome) : null;
  const out: RowChange = {
    index,
    base,
    current,
    baseStatus,
    currentStatus,
    baseMs,
    currentMs,
    regression: false,
    fix: false,
    slower: false,
    faster: false,
    statusChanged: false,
    onlyIn: !base ? "current" : !current ? "base" : null,
    kind: "status",
  };
  if (!base || !current) {
    out.kind = base ? "missing" : "new";
    return out;
  }
  out.statusChanged = statusClassLabel(baseStatus) !== statusClassLabel(currentStatus);
  if (!base.failed && current.failed) out.regression = true;
  else if (base.failed && !current.failed) out.fix = true;
  else if (out.statusChanged) {
    const diff = severity(currentStatus) - severity(baseStatus);
    if (diff > 0) out.regression = true;
    else if (diff < 0) out.fix = true;
  }
  out.slower = isSlower(baseMs!, currentMs!);
  out.faster = isFaster(baseMs!, currentMs!);
  if (!out.regression && !out.fix && !out.statusChanged && !out.slower && !out.faster) return null;
  out.kind = out.regression ? "regression" : out.fix ? "fix" : out.statusChanged ? "status" : out.slower ? "slower" : "faster";
  return out;
}

/** True when the saved response body was cut short when the run was saved. */
export function isTruncated(entry: RunEntry): boolean {
  const o = entry.outcome;
  return o.ok && o.response.body.length > 0 && o.response.sizeBytes > o.response.body.length && entry.notes.some((n) => n.includes("were saved"));
}

/** Compares two saved runs row by row (matching on CSV row index). `base` is the reference run. */
export function compareRuns(base: Run, current: Run): Comparison {
  const baseByIndex = new Map(base.entries.map((e) => [e.index, e]));
  const currentByIndex = new Map(current.entries.map((e) => [e.index, e]));
  const indexes = [...new Set([...baseByIndex.keys(), ...currentByIndex.keys()])].sort((a, b) => a - b);

  const changes: RowChange[] = [];
  let compared = 0;
  for (const i of indexes) {
    const b = baseByIndex.get(i) ?? null;
    const c = currentByIndex.get(i) ?? null;
    if (b && c) compared++;
    const change = classifyRow(i, b, c);
    if (change) changes.push(change);
  }

  const bs = runStats(base);
  const cs = runStats(current);
  const baseMs = base.entries.map((e) => durationOf(e.outcome));
  const currentMs = current.entries.map((e) => durationOf(e.outcome));
  const summary: CompareSummary = {
    baseCompleted: bs.completed,
    currentCompleted: cs.completed,
    passed: delta(bs.passed, cs.passed),
    failed: delta(bs.failed, cs.failed),
    avgMs: delta(bs.avgMs, cs.avgMs),
    p50Ms: delta(percentile(baseMs, 50), percentile(currentMs, 50)),
    p95Ms: delta(percentile(baseMs, 95), percentile(currentMs, 95)),
  };

  // Rows are paired by position, so what the CSV held comes first.
  const warnings: string[] = [];
  const names = base.csvName === current.csvName ? "" : ` (${base.csvName} and ${current.csvName})`;
  const byRow = "Rows are matched by row number, so they may not be the same inputs.";
  if (!base.csvId || !current.csvId) {
    warnings.push(`It is not known whether the runs used the same CSV data${names}, because a run was saved before this was recorded. ${byRow}`);
  } else if (base.csvId !== current.csvId) {
    warnings.push(`The runs used different CSV data${names}. ${byRow}`);
  }
  const differentRowCounts = base.totalRows !== current.totalRows || bs.completed !== cs.completed;
  if (differentRowCounts || bs.sent !== cs.sent) {
    warnings.push(
      `The runs have different ${differentRowCounts ? "row counts" : "send counts"} (${bs.sent} of ${base.totalRows} sent, against ${cs.sent} of ${current.totalRows} sent). Rows are matched by row number; rows present in only one run are listed separately.`,
    );
  }
  if (base.method !== current.method || base.urlTemplate !== current.urlTemplate) {
    warnings.push("The runs were made with different request URLs or methods, so differences may come from the request itself.");
  }
  if (base.end !== "completed" || current.end !== "completed") {
    warnings.push("At least one run did not finish, so some rows are missing.");
  }
  const trunc = [...base.entries, ...current.entries].filter(isTruncated).length;
  if (trunc) warnings.push(`${trunc} saved ${trunc === 1 ? "response was" : "responses were"} cut short, so body differences for those rows may be incomplete.`);

  return {
    summary,
    changes,
    compared,
    unchanged: compared - changes.filter((c) => !c.onlyIn).length,
    counts: {
      regressions: changes.filter((c) => c.regression).length,
      fixes: changes.filter((c) => c.fix).length,
      slower: changes.filter((c) => c.slower).length,
      onlyBase: changes.filter((c) => c.onlyIn === "base").length,
      onlyCurrent: changes.filter((c) => c.onlyIn === "current").length,
    },
    warnings,
  };
}

export function filterChanges(changes: RowChange[], filter: CompareFilter): RowChange[] {
  switch (filter) {
    case "regressions":
      return changes.filter((c) => c.regression);
    case "fixes":
      return changes.filter((c) => c.fix);
    case "slower":
      return changes.filter((c) => c.slower);
    default:
      return changes;
  }
}

export interface CompareChoice {
  run: RunSummary;
  /** Same request (by id, or by method, URL and name for runs saved before ids existed). */
  sameRequest: boolean;
  /** Same CSV file name or data. */
  sameCsv: boolean;
  /** Verified to have used the same CSV data, so rows line up. */
  sameData: boolean;
}

/** Other saved runs worth comparing with `base`: the same request first, then the same CSV. Within each, the same data first, then newest. */
export function compareChoices(base: RunSummary, all: RunSummary[]): CompareChoice[] {
  const out: CompareChoice[] = [];
  for (const r of all) {
    if (r.id === base.id) continue;
    const sameRequest =
      base.requestId && r.requestId
        ? base.requestId === r.requestId
        : r.method === base.method && r.urlTemplate === base.urlTemplate && r.requestName === base.requestName;
    const sameData = !!base.csvId && r.csvId === base.csvId;
    const sameCsv = sameData || r.csvName === base.csvName;
    if (sameRequest || sameCsv) out.push({ run: r, sameRequest, sameCsv, sameData });
  }
  return out.sort((a, b) => Number(b.sameRequest) - Number(a.sameRequest) || Number(b.sameData) - Number(a.sameData) || b.run.startedAt.localeCompare(a.run.startedAt));
}

/** The run to compare with first: same request, preferring the same data, then the newest that started before this one. */
export function defaultBaseline(choices: CompareChoice[], startedAt: string): string | undefined {
  const same = choices.filter((c) => c.sameRequest);
  const data = same.filter((c) => c.sameData);
  const pool = data.length ? data : same;
  return (pool.find((c) => c.run.startedAt < startedAt) ?? pool[0] ?? choices[0])?.run.id;
}

export interface JsonChange {
  path: string;
  kind: "changed" | "added" | "removed";
  before?: string;
  after?: string;
}

function show(v: unknown): string {
  const s = JSON.stringify(v);
  return s === undefined ? "undefined" : s.length > 120 ? `${s.slice(0, 117)}...` : s;
}

function walk(a: unknown, b: unknown, path: string, out: JsonChange[], cap: number): void {
  if (out.length >= cap) return;
  const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;
  if (isObj(a) && isObj(b) && Array.isArray(a) === Array.isArray(b)) {
    const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])];
    for (const k of keys) {
      const p = Array.isArray(a) ? `${path}[${k}]` : path ? `${path}.${k}` : k;
      if (!(k in a)) out.push({ path: p, kind: "added", after: show(b[k]) });
      else if (!(k in b)) out.push({ path: p, kind: "removed", before: show(a[k]) });
      else walk(a[k], b[k], p, out, cap);
      if (out.length >= cap) return;
    }
    return;
  }
  if (JSON.stringify(a) !== JSON.stringify(b)) out.push({ path: path || "(root)", kind: "changed", before: show(a), after: show(b) });
}

export type JsonDiff = { ok: true; changes: JsonChange[]; capped: boolean } | { ok: false; reason: string };

/** Field-level difference of two JSON bodies. Returns a reason instead when either side is not JSON. */
export function diffJson(before: string, after: string, cap = 100): JsonDiff {
  let a: unknown;
  let b: unknown;
  try {
    a = JSON.parse(before);
    b = JSON.parse(after);
  } catch {
    return { ok: false, reason: "One or both bodies are not valid JSON." };
  }
  const changes: JsonChange[] = [];
  walk(a, b, "", changes, cap + 1);
  const capped = changes.length > cap;
  return { ok: true, changes: capped ? changes.slice(0, cap) : changes, capped };
}

// ---- Generalized comparison for all five run kinds (plan-traces section 7) ----

export interface CompareItem {
  /** Stable match key: "send", row index (CSV), case+iteration (Suite), node+row+count (Flow), call+item (Lookup). */
  key: string;
  label: string;
  failed: boolean;
  status: string;
  ms: number;
  body: string | null;
  truncated?: boolean;
}

export interface ItemChange {
  key: string;
  label: string;
  base: CompareItem | null;
  current: CompareItem | null;
  baseStatus: string;
  currentStatus: string;
  baseMs: number | null;
  currentMs: number | null;
  regression: boolean;
  fix: boolean;
  slower: boolean;
  faster: boolean;
  statusChanged: boolean;
  onlyIn: "base" | "current" | null;
  kind: ChangeKind;
}

export interface GenericComparison {
  summary: CompareSummary;
  changes: ItemChange[];
  compared: number;
  unchanged: number;
  counts: Comparison["counts"];
  warnings: string[];
}

function callFailed(call: Pick<CallResult, "status" | "graphqlErrors"> & { state: EachResult["state"] }): boolean {
  return call.state === "network-error" || (call.state === "done" && ((call.status ?? 0) >= 400 || !!call.graphqlErrors?.length));
}

function callStatusText(call: Pick<CallResult, "status" | "graphqlErrors"> & { state: EachResult["state"] }): string {
  if (call.state === "network-error") return "Error";
  if (call.state === "skipped") return "Skipped";
  if (call.state === "stopped") return "Stopped";
  if (call.graphqlErrors?.length) return "GraphQL error";
  return call.status !== undefined ? String(call.status) : "Done";
}

function caseStatusText(r: CaseResult): string {
  if (!r.outcome) return "Not sent";
  if (!r.outcome.ok) return "Error";
  if (!r.passed && r.checks.some((c) => !c.passed)) return `${r.outcome.response.status} (check failed)`;
  return String(r.outcome.response.status);
}

/** Extracts `CompareItem`s for any run kind, using the matching keys from plan-traces section 7 (CSV by rowIndex). */
export function extractCompareItems(saved: SavedRun): CompareItem[] {
  const { head, items, run } = saved;
  switch (head.kind) {
    case "send": {
      const { entry } = head;
      const failed = entry.status === null || entry.status >= 400 || !!entry.notSent;
      const status = entry.notSent ? "Not sent" : entry.status === null ? "Error" : String(entry.status);
      return [
        {
          key: "send",
          label: `${entry.method} ${entry.def.name || entry.url}`,
          failed,
          status,
          ms: entry.durationMs ?? 0,
          body: entry.response?.body ?? null,
        },
      ];
    }
    case "csv": {
      const entries = [...(items as RunEntry[])].sort((a, b) => a.index - b.index);
      return entries.map((e) => ({
        key: String(e.index),
        label: `Row ${e.index + 1}`,
        failed: e.failed,
        status: statusLabel(e.outcome, e.sent),
        ms: durationOf(e.outcome),
        body: e.outcome.ok ? e.outcome.response.body : null,
        truncated: isTruncated(e),
      }));
    }
    case "suite": {
      const results = items as CaseResult[];
      return results.map((r) => {
        const phase = r.phase ?? "each";
        const iter = head.run.iterations > 1 ? ` · #${r.iteration + 1}` : "";
        return {
          key: `${phase}:${r.iteration}:${r.caseIndex}:${r.caseId}`,
          label: `${r.caseName}${iter}`,
          failed: !r.passed,
          status: caseStatusText(r),
          ms: r.durationMs,
          body: r.outcome?.ok ? r.outcome.response.body : null,
        };
      });
    }
    case "flow": {
      const cut = run.summary.state.at === "broken" ? run.summary.state : undefined;
      const steps = joinSteps(items as FlowPart[], cut);
      const seen = new Map<string, number>();
      return steps.map((step) => {
        const baseKey = `${step.nodeId}:${step.row ?? ""}`;
        const occ = seen.get(baseKey) ?? 0;
        seen.set(baseKey, occ + 1);
        const call = step.child?.results.length === 1 ? step.child.results[0] : undefined;
        const body = call?.outcome?.ok ? call.outcome.response.body : null;
        const status =
          step.status === "failed"
            ? call?.outcome?.ok
              ? String(call.outcome.response.status)
              : "Failed"
            : step.status === "cancelled"
              ? "Stopped"
              : call?.outcome?.ok
                ? String(call.outcome.response.status)
                : "Passed";
        const suffix = step.row !== undefined ? ` (row ${step.row + 1})` : occ > 0 ? ` (#${occ + 1})` : "";
        return {
          key: `${baseKey}:${occ}`,
          label: `${step.label}${suffix}`,
          failed: step.status === "failed",
          status,
          ms: step.durationMs,
          body,
        };
      });
    }
    case "lookup": {
      const calls = items as CallResult[];
      const out: CompareItem[] = [];
      for (const call of calls) {
        if (call.each && call.each.length > 0) {
          call.each.forEach((each, idx) => {
            out.push({
              key: `${call.callId}:${idx}`,
              label: `${call.name} · ${each.key || `item ${idx + 1}`}`,
              failed: callFailed(each),
              status: callStatusText(each),
              ms: each.durationMs ?? 0,
              body: each.response?.body ?? null,
            });
          });
        } else {
          out.push({
            key: call.callId,
            label: call.name,
            failed: callFailed(call),
            status: callStatusText(call),
            ms: call.durationMs ?? 0,
            body: call.response?.body ?? null,
          });
        }
      }
      return out;
    }
  }
}

export function classifyCompareItem(
  base: CompareItem | null,
  current: CompareItem | null,
  compareBodyWhenSingle = false,
): ItemChange | null {
  if (!base && !current) return null;
  const key = (current ?? base)!.key;
  const label = (current ?? base)!.label;
  const baseStatus = base ? base.status : "";
  const currentStatus = current ? current.status : "";
  const baseMs = base ? base.ms : null;
  const currentMs = current ? current.ms : null;
  const out: ItemChange = {
    key,
    label,
    base,
    current,
    baseStatus,
    currentStatus,
    baseMs,
    currentMs,
    regression: false,
    fix: false,
    slower: false,
    faster: false,
    statusChanged: false,
    onlyIn: !base ? "current" : !current ? "base" : null,
    kind: "status",
  };
  if (!base || !current) {
    out.kind = base ? "missing" : "new";
    return out;
  }
  out.statusChanged = statusClassLabel(baseStatus) !== statusClassLabel(currentStatus);
  if (!base.failed && current.failed) out.regression = true;
  else if (base.failed && !current.failed) out.fix = true;
  else if (out.statusChanged) {
    const diff = severity(currentStatus) - severity(baseStatus);
    if (diff > 0) out.regression = true;
    else if (diff < 0) out.fix = true;
  }
  out.slower = isSlower(base.ms, current.ms);
  out.faster = isFaster(base.ms, current.ms);
  const bodyChanged = compareBodyWhenSingle && base.body !== null && current.body !== null && base.body !== current.body;
  if (!out.regression && !out.fix && !out.statusChanged && !out.slower && !out.faster && !bodyChanged) return null;
  out.kind = out.regression ? "regression" : out.fix ? "fix" : out.statusChanged ? "status" : out.slower ? "slower" : out.faster ? "faster" : "status";
  return out;
}

/** Compares any two saved runs of the same kind. `base` is the reference run. */
export function compareAnyRuns(base: SavedRun, current: SavedRun): GenericComparison {
  const baseItems = extractCompareItems(base);
  const currentItems = extractCompareItems(current);
  const baseMap = new Map(baseItems.map((i) => [i.key, i]));
  const currentMap = new Map(currentItems.map((i) => [i.key, i]));
  const orderedKeys = [...new Set([...currentItems.map((i) => i.key), ...baseItems.map((i) => i.key)])];

  const isSingleSend = base.head.kind === "send" && current.head.kind === "send";
  const changes: ItemChange[] = [];
  let compared = 0;
  for (const k of orderedKeys) {
    const b = baseMap.get(k) ?? null;
    const c = currentMap.get(k) ?? null;
    if (b && c) compared++;
    const ch = classifyCompareItem(b, c, isSingleSend);
    if (ch) changes.push(ch);
  }

  const basePassed = baseItems.filter((i) => !i.failed).length;
  const baseFailed = baseItems.length - basePassed;
  const currentPassed = currentItems.filter((i) => !i.failed).length;
  const currentFailed = currentItems.length - currentPassed;
  const baseMs = baseItems.map((i) => i.ms);
  const currentMs = currentItems.map((i) => i.ms);
  const avg = (arr: number[]) => (arr.length ? Math.round(arr.reduce((s, n) => s + n, 0) / arr.length) : 0);

  const summary: CompareSummary = {
    baseCompleted: baseItems.length,
    currentCompleted: currentItems.length,
    passed: delta(basePassed, currentPassed),
    failed: delta(baseFailed, currentFailed),
    avgMs: delta(avg(baseMs), avg(currentMs)),
    p50Ms: delta(percentile(baseMs, 50), percentile(currentMs, 50)),
    p95Ms: delta(percentile(baseMs, 95), percentile(currentMs, 95)),
  };

  const warnings: string[] = [];
  if (base.head.kind === "csv" && current.head.kind === "csv") {
    const bRun = base.head.run;
    const cRun = current.head.run;
    const names = bRun.csvName === cRun.csvName ? "" : ` (${bRun.csvName} and ${cRun.csvName})`;
    const byRow = "Rows are matched by row number, so they may not be the same inputs.";
    if (!bRun.csvId || !cRun.csvId) {
      warnings.push(`It is not known whether the runs used the same CSV data${names}, because a run was saved before this was recorded. ${byRow}`);
    } else if (bRun.csvId !== cRun.csvId) {
      warnings.push(`The runs used different CSV data${names}. ${byRow}`);
    }
    if (bRun.method !== cRun.method || bRun.urlTemplate !== cRun.urlTemplate) {
      warnings.push("The runs were made with different request URLs or methods, so differences may come from the request itself.");
    }
  } else if (base.head.kind === "lookup" && current.head.kind === "lookup") {
    if (JSON.stringify(base.head.run.inputs) !== JSON.stringify(current.head.run.inputs)) {
      warnings.push("The lookups used different inputs, so differences may reflect different records.");
    }
  }
  if (base.run.summary.state.at === "broken" || current.run.summary.state.at === "broken" || (base.run.summary.state.at === "ended" && base.run.summary.state.how !== "completed") || (current.run.summary.state.at === "ended" && current.run.summary.state.how !== "completed")) {
    warnings.push("At least one run did not finish, so some items are missing.");
  }
  const trunc = [...baseItems, ...currentItems].filter((i) => i.truncated).length;
  if (trunc) warnings.push(`${trunc} saved ${trunc === 1 ? "response was" : "responses were"} cut short, so body differences for those items may be incomplete.`);

  return {
    summary,
    changes,
    compared,
    unchanged: compared - changes.filter((c) => !c.onlyIn).length,
    counts: {
      regressions: changes.filter((c) => c.regression).length,
      fixes: changes.filter((c) => c.fix).length,
      slower: changes.filter((c) => c.slower).length,
      onlyBase: changes.filter((c) => c.onlyIn === "base").length,
      onlyCurrent: changes.filter((c) => c.onlyIn === "current").length,
    },
    warnings,
  };
}

export function filterItemChanges(changes: ItemChange[], filter: CompareFilter): ItemChange[] {
  switch (filter) {
    case "regressions":
      return changes.filter((c) => c.regression);
    case "fixes":
      return changes.filter((c) => c.fix);
    case "slower":
      return changes.filter((c) => c.slower);
    default:
      return changes;
  }
}
