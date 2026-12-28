import { diffSummary } from "../earlierSends";
import type { Flow } from "../flows/types";
import { formatDateTime, formatTime } from "../format";
import type { LibraryState } from "../library/libraryStore";
import { requestFinder, resolveSuite } from "../testing/caseRequest";
import type { TestSuite } from "../testing/types";
import type { Tool } from "../tools/types";
import { verdictOf, type RunValues } from "./record";
import type { SavedRun } from "./runStore";
import { RUN_LIMITS } from "./trim";

export interface ChangeRow {
  label: string;
  lines: string[];
  changed: boolean;
}

export interface ChangesReport {
  hasPassedBefore: boolean;
  headline: string;
  rows: ChangeRow[];
}

function passedWhen(iso: string, now: Date): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  if (d.toDateString() === now.toDateString()) return `Today at ${formatTime(d)}`;
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (d.toDateString() === yesterday.toDateString()) return `Yesterday at ${formatTime(d)}`;
  return formatDateTime(d);
}

/** Compares kept environment values between two runs, honoring the withheld variables rule. */
export function diffRunEnvironments(
  before: RunValues,
  after: RunValues,
  mask: (text: string) => string = (s) => s,
): ChangeRow {
  const lines: string[] = [];
  let changed = false;

  const beforeName = before.environmentName || "No environment";
  const afterName = after.environmentName || "No environment";
  if (beforeName !== afterName) {
    lines.push(`Environment changed: ${mask(beforeName)} → ${mask(afterName)}`);
    changed = true;
  }

  const beforeVals = before.values ?? {};
  const afterVals = after.values ?? {};
  const beforeWithheld = new Set(before.withheld ?? []);
  const afterWithheld = new Set(after.withheld ?? []);

  const allKeys = [...new Set([...Object.keys(beforeVals), ...Object.keys(afterVals), ...beforeWithheld, ...afterWithheld])].sort();
  for (const key of allKeys) {
    if (beforeWithheld.has(key) || afterWithheld.has(key)) {
      lines.push(`${mask(key)}: not kept, so not compared`);
      continue;
    }
    const inBefore = key in beforeVals;
    const inAfter = key in afterVals;
    if (inBefore && inAfter) {
      if (beforeVals[key] !== afterVals[key]) {
        lines.push(`${mask(key)} changed: ${mask(beforeVals[key])} → ${mask(afterVals[key])}`);
        changed = true;
      }
    } else if (!inBefore && inAfter) {
      lines.push(`${mask(key)} added: ${mask(afterVals[key])}`);
      changed = true;
    } else if (inBefore && !inAfter) {
      lines.push(`${mask(key)} removed (was ${mask(beforeVals[key])})`);
      changed = true;
    }
  }

  if (lines.length === 0) return { label: "Variables", lines: ["No change"], changed: false };
  return { label: "Variables", lines, changed };
}

/** Compares two resolved test suites (case count, case definitions, assertions, options, CSV). */
export function diffSuites(before: TestSuite, after: TestSuite): string | null {
  const parts: string[] = [];
  const beforeById = new Map(before.cases.map((c) => [c.id, c]));
  const afterById = new Map(after.cases.map((c) => [c.id, c]));

  let added = 0;
  let removed = 0;
  let edited = 0;
  for (const c of after.cases) {
    const prev = beforeById.get(c.id);
    if (!prev) added++;
    else if (
      prev.name !== c.name ||
      (prev.runs ?? "each") !== (c.runs ?? "each") ||
      prev.enabled !== c.enabled ||
      diffSummary(prev.request, c.request) !== null ||
      (prev.preScript ?? "") !== (c.preScript ?? "") ||
      (prev.postScript ?? "") !== (c.postScript ?? "") ||
      (prev.request.preScript ?? "") !== (c.request.preScript ?? "") ||
      (prev.request.postScript ?? "") !== (c.request.postScript ?? "") ||
      Boolean(prev.request.noCertificate) !== Boolean(c.request.noCertificate) ||
      JSON.stringify(prev.assertions) !== JSON.stringify(c.assertions) ||
      JSON.stringify(prev.retry ?? null) !== JSON.stringify(c.retry ?? null)
    ) {
      edited++;
    }
  }
  for (const c of before.cases) {
    if (!afterById.has(c.id)) removed++;
  }
  if (added) parts.push(`${added} ${added === 1 ? "case" : "cases"} added`);
  if (removed) parts.push(`${removed} ${removed === 1 ? "case" : "cases"} removed`);
  if (edited) parts.push(`${edited} ${edited === 1 ? "case" : "cases"} changed`);
  if (parts.length === 0 && before.cases.map((c) => c.id).join(",") !== after.cases.map((c) => c.id).join(",")) {
    parts.push("case order changed");
  }
  if (JSON.stringify(before.options) !== JSON.stringify(after.options)) parts.push("run options changed");
  if ((before.data?.text ?? "") !== (after.data?.text ?? "")) parts.push("CSV data changed");
  return parts.length ? parts.join(", ") : null;
}

/** Compares two flow definitions (ignoring canvas positions and sticky notes). */
export function diffFlows(before: Flow, after: Flow): string | null {
  const stripNodes = (f: Flow) =>
    f.nodes
      .filter((n) => n.type !== "note")
      .map(({ position: _p, ...rest }) => rest)
      .sort((a, b) => a.id.localeCompare(b.id));
  const stripEdges = (f: Flow) =>
    f.edges
      .map(({ id: _id, ...rest }) => rest)
      .sort((a, b) => `${a.source}:${a.sourceHandle}:${a.target}`.localeCompare(`${b.source}:${b.sourceHandle}:${b.target}`));

  const parts: string[] = [];
  if (JSON.stringify(stripNodes(before)) !== JSON.stringify(stripNodes(after))) parts.push("steps changed");
  if (JSON.stringify(stripEdges(before)) !== JSON.stringify(stripEdges(after))) parts.push("connections changed");
  return parts.length ? parts.join(", ") : null;
}

function diffTools(before: Tool | undefined, after: Tool | undefined): string | null {
  if (!before || !after) return null;
  const parts: string[] = [];
  if (JSON.stringify(before.calls) !== JSON.stringify(after.calls)) parts.push("calls changed");
  if (JSON.stringify(before.inputs) !== JSON.stringify(after.inputs)) parts.push("inputs definition changed");
  if (JSON.stringify(before.blocks) !== JSON.stringify(after.blocks)) parts.push("layout changed");
  return parts.length ? parts.join(", ") : null;
}

function diffLookupInputs(
  before: Record<string, string>,
  beforeWithheld: readonly string[] | undefined,
  after: Record<string, string>,
  afterWithheld: readonly string[] | undefined,
  mask: (s: string) => string,
): ChangeRow {
  const bh = new Set(beforeWithheld ?? []);
  const ah = new Set(afterWithheld ?? []);
  const keys = [...new Set([...Object.keys(before), ...Object.keys(after), ...bh, ...ah])].sort();
  const lines: string[] = [];
  let changed = false;
  for (const k of keys) {
    if (bh.has(k) || ah.has(k)) {
      lines.push(`${mask(k)}: not kept, so not compared`);
      continue;
    }
    if ((before[k] ?? "") !== (after[k] ?? "")) {
      lines.push(`${mask(k)} changed: ${mask(before[k] ?? "(empty)")} → ${mask(after[k] ?? "(empty)")}`);
      changed = true;
    }
  }
  return lines.length ? { label: "Inputs", lines, changed } : { label: "Inputs", lines: ["No change"], changed: false };
}

function capitalize(s: string): string {
  return s ? s[0].toUpperCase() + s.slice(1) : s;
}

/** Computes the "Since it last passed" section for any saved run. */
export function changesSinceLastPassed(
  current: SavedRun,
  lastPassed: SavedRun | null | undefined,
  now: Date = new Date(),
  mask: (text: string) => string = (s) => s,
): ChangesReport {
  if (lastPassed === undefined) {
    return { hasPassedBefore: false, headline: "The previous pass could not be read.", rows: [] };
  }
  if (Date.parse(current.run.summary.startedAt) < now.getTime() - RUN_LIMITS.ageMs) {
    return { hasPassedBefore: false, headline: "This run is older than the 30-day comparison window.", rows: [] };
  }
  if (!lastPassed || lastPassed.head.kind !== current.head.kind) {
    return {
      hasPassedBefore: false,
      headline: verdictOf(current.run.summary) === "passed"
        ? "This is its first pass in the last 30 days."
        : "It has not passed in the last 30 days.",
      rows: [],
    };
  }

  const when = passedWhen(lastPassed.run.summary.startedAt, now);
  const rows: ChangeRow[] = [];
  let headline = `${when} it passed.`;

  if (current.head.kind === "send" && lastPassed.head.kind === "send") {
    const reqDiff = diffSummary(lastPassed.head.entry.def, current.head.entry.def);
    rows.push({ label: "Request", lines: [reqDiff ? capitalize(reqDiff) : "No change"], changed: !!reqDiff });
  } else if (current.head.kind === "csv" && lastPassed.head.kind === "csv") {
    const curRun = current.head.run;
    const prevRun = lastPassed.head.run;
    const sameCsv = Boolean(curRun.csvId && prevRun.csvId && curRun.csvId === prevRun.csvId);
    headline = sameCsv
      ? `${when} the same ${prevRun.totalRows} ${prevRun.totalRows === 1 ? "row" : "rows"} passed.`
      : `${when} ${prevRun.passed} of ${prevRun.totalRows} ${prevRun.totalRows === 1 ? "row" : "rows"} passed.`;
    const reqDiff = diffSummary(prevRun.request, curRun.request);
    rows.push({ label: "Request", lines: [reqDiff ? capitalize(reqDiff) : "No change"], changed: !!reqDiff });
    if (sameCsv) {
      rows.push({ label: "CSV", lines: ["No change"], changed: false });
    } else if (!curRun.csvId || !prevRun.csvId) {
      const desc = curRun.csvName !== prevRun.csvName ? `${prevRun.csvName} → ${curRun.csvName}` : "Could not verify whether CSV data changed";
      rows.push({ label: "CSV", lines: [desc], changed: curRun.csvName !== prevRun.csvName });
    } else {
      const names = prevRun.csvName === curRun.csvName ? "CSV data changed" : `CSV changed: ${prevRun.csvName} → ${curRun.csvName}`;
      rows.push({ label: "CSV", lines: [names], changed: true });
    }
  } else if (current.head.kind === "suite" && lastPassed.head.kind === "suite") {
    const suiteDiff = diffSuites(lastPassed.head.run.suite, current.head.run.suite);
    rows.push({ label: "Suite", lines: [suiteDiff ? capitalize(suiteDiff) : "No change"], changed: !!suiteDiff });
  } else if (current.head.kind === "flow" && lastPassed.head.kind === "flow") {
    const flowDiff = diffFlows(lastPassed.head.run.flow, current.head.run.flow);
    rows.push({ label: "Flow", lines: [flowDiff ? capitalize(flowDiff) : "No change"], changed: !!flowDiff });
  } else if (current.head.kind === "lookup" && lastPassed.head.kind === "lookup") {
    rows.push(
      diffLookupInputs(
        lastPassed.head.run.inputs,
        lastPassed.head.run.withheld,
        current.head.run.inputs,
        current.head.run.withheld,
        mask,
      ),
    );
    const toolDiff = diffTools(lastPassed.head.tool, current.head.tool);
    if (toolDiff) rows.push({ label: "Tool", lines: [capitalize(toolDiff)], changed: true });
  }

  rows.push(diffRunEnvironments(lastPassed.run.summary.environment, current.run.summary.environment, mask));
  return { hasPassedBefore: true, headline, rows };
}

/**
 * Compares the saved run's item definition against the live item in `libraryStore`.
 * For suites, resolves the live suite through `resolveSuite` so linked cases compare cleanly.
 */
export function liveItemNote(saved: SavedRun, library: LibraryState): string | undefined {
  const findRequest = requestFinder(library.collections);
  const { head } = saved;
  switch (head.kind) {
    case "send": {
      const id = saved.run.summary.subject.kind === "send" ? saved.run.summary.subject.requestId : null;
      if (!id) return undefined;
      const live = findRequest(id);
      if (!live) return "This request was deleted.";
      const diff = diffSummary(head.entry.def, live);
      return diff ? `The saved request changed since this run (${diff}). Re-run uses the current version.` : undefined;
    }
    case "csv": {
      const id = head.run.requestId ?? head.run.request.id;
      const live = findRequest(id);
      if (!live) return "This request was deleted.";
      const diff = diffSummary(head.run.request, live);
      return diff ? `The saved request changed since this run (${diff}). Re-run uses the current version.` : undefined;
    }
    case "suite": {
      const liveSaved = library.suites.find((s) => s.id === head.run.suiteId);
      if (!liveSaved) return "This suite was deleted.";
      const liveResolved = resolveSuite(liveSaved, findRequest);
      const diff = diffSuites(head.run.suite, liveResolved);
      return diff ? `The suite changed since this run (${diff}). Re-run uses the current version.` : undefined;
    }
    case "flow": {
      const live = library.flows.find((f) => f.id === head.run.flowId);
      if (!live) return "This flow was deleted.";
      const diff = diffFlows(head.run.flow, live);
      return diff ? `The flow changed since this run (${diff}). Re-run uses the current version.` : undefined;
    }
    case "lookup": {
      const live = library.tools.find((t) => t.id === head.run.toolId);
      if (!live) return "This tool was deleted.";
      const diff = diffTools(head.tool, live);
      return diff ? `The tool changed since this run (${diff}). Re-run uses the current version.` : undefined;
    }
  }
}
