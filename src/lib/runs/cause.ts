import { joinSteps } from "../flows/flowRunStore";
import type { FlowPart, FlowStep } from "../flows/types";
import { durationOf, statusLabel, type RunEntry } from "../run";
import { SECRET_MASK } from "../secrets";
import type { CaseResult } from "../testing/types";
import type { CallResult, EachResult } from "../tools/types";
import type { SendOutcome } from "../types";
import { verdictOf, type RunSummary } from "./record";
import type { LiveRun } from "./registry";
import type { SavedRun } from "./runStore";

export interface ValuePair {
  key: string;
  value: string;
  withheld?: boolean;
}

export interface FailureDetail {
  headline: string;
  durationMs?: number;
  sent?: string;
  check?: string;
  valuesLabel?: string;
  values: ValuePair[];
  answerLabel: "Answer" | "Error" | "Details";
  answer?: string;
}

export interface RunCallPreview {
  headline: string;
  durationMs?: number;
  sent?: string;
  answer?: string;
}

const MAX_EXCERPT = 500;
const trimExcerpt = (text: string) => (text.length > MAX_EXCERPT ? `${text.slice(0, MAX_EXCERPT)}…` : text);

function shortUrl(url: string): string {
  try {
    const parsed = new URL(url);
    return `${parsed.pathname}${parsed.search}` || url;
  } catch {
    return url;
  }
}

function unitWord(unit: RunSummary["counts"]["unit"], count: number): string {
  if (count === 1) {
    if (unit === "case runs") return "case run";
    return unit.slice(0, -1);
  }
  return unit;
}

export interface LiveProgress {
  sub: string;
  pct: number | null;
  envName: string;
}

export function liveProgress(run: LiveRun): LiveProgress {
  const { view } = run;
  if ("results" in view && "total" in view) {
    const done = view.results.length;
    const total = view.total;
    return {
      sub: `${done} of ${total} rows`,
      pct: total > 0 ? Math.min(100, Math.round((done / total) * 100)) : null,
      envName: view.environment.environmentName ?? "",
    };
  }
  if ("planned" in view && "results" in view) {
    const done = view.results.length;
    return {
      sub: `${done} of ${view.planned} case runs`,
      pct: view.planned > 0 ? Math.min(100, Math.round((done / view.planned) * 100)) : null,
      envName: view.environmentName ?? "",
    };
  }
  if ("steps" in view) {
    const n = view.steps.length;
    return {
      sub: n > 0 ? `${n} ${n === 1 ? "step" : "steps"} done` : "Running steps…",
      pct: null,
      envName: view.environmentName ?? "",
    };
  }
  if ("toolId" in view) {
    return { sub: "Looking up…", pct: null, envName: "" };
  }
  return {
    sub: "Sending…",
    pct: null,
    envName: "environment" in view ? (view.environment.environmentName ?? "") : "",
  };
}

export function runResultSentence(summary: RunSummary): string {
  const { subject, state, counts } = summary;
  const done = counts.passed + counts.failed;
  const total = Math.max(counts.planned, done);

  if (state.at === "running") {
    if (subject.kind === "send") return "Sending request…";
    if (total > 0) return `${done} of ${total} ${counts.unit} so far`;
    return done > 0 ? `${done} ${unitWord(counts.unit, done)} so far` : "Running…";
  }

  if (state.at === "broken") {
    if (subject.kind === "send") return "Cut off before finishing";
    if (total > 0) return `Cut off after ${done} of ${total} ${counts.unit}`;
    return `Cut off after ${done} ${unitWord(counts.unit, done)}`;
  }

  if (subject.kind === "send") {
    if (counts.failed > 0) return summary.cause || "Request failed";
    return "Request passed";
  }

  if (state.how === "stopped") {
    if (total > 0) return `Stopped after ${done} of ${total} ${counts.unit}`;
    return `Stopped after ${done} ${unitWord(counts.unit, done)}`;
  }

  const verdict = verdictOf(summary);
  if (subject.kind === "flow") {
    if (verdict === "passed" && counts.failed > 0) {
      return `Completed ${done} ${unitWord(counts.unit, done)} (handled ${counts.failed} ${counts.failed === 1 ? "failure" : "failures"})`;
    }
    if (verdict === "passed") {
      return done === 0 ? "Flow passed" : `All ${done} ${unitWord(counts.unit, done)} passed`;
    }
    return `${counts.passed} of ${total} ${counts.unit} passed`;
  }

  if (verdict === "passed") {
    return total === 0 ? `No ${counts.unit} ran` : `All ${total} ${unitWord(counts.unit, total)} passed`;
  }
  return `${counts.passed} of ${total} ${counts.unit} passed`;
}

export function runDurationMs(summary: RunSummary): number | null {
  if (summary.state.at === "running") return null;
  const start = Date.parse(summary.startedAt);
  const end = Date.parse(summary.state.finishedAt);
  if (Number.isNaN(start) || Number.isNaN(end)) return null;
  return Math.max(0, end - start);
}

export function runSubjectSubtitle(summary: RunSummary): string {
  const { subject } = summary;
  switch (subject.kind) {
    case "send":
      return "1 request";
    case "csv": {
      const n = summary.counts.planned;
      const rows = `${n} ${n === 1 ? "row" : "rows"}`;
      return subject.rowsName ? `${subject.rowsName}, ${rows}` : rows;
    }
    case "suite": {
      const cases = `${subject.cases} ${subject.cases === 1 ? "case" : "cases"}`;
      return subject.rows > 1 ? `${cases}, ${subject.rows} rows` : cases;
    }
    case "flow": {
      const steps = `${subject.steps} ${subject.steps === 1 ? "step" : "steps"}`;
      return subject.trigger === "manual" ? steps : `${steps}, by schedule`;
    }
    case "lookup":
      return subject.asked || "Lookup";
  }
}

function pairsFromVars(vars: Record<string, string>, withheld: readonly string[] | undefined, mask: (s: string) => string): ValuePair[] {
  const hidden = new Set(withheld ?? []);
  const out: ValuePair[] = [];
  for (const [key, value] of Object.entries(vars)) {
    if (hidden.has(key) || value === SECRET_MASK) {
      out.push({ key, value: "not kept", withheld: true });
    } else {
      out.push({ key, value: mask(value) });
    }
  }
  for (const key of hidden) {
    if (!(key in vars)) out.push({ key, value: "not kept", withheld: true });
  }
  return out;
}

function outcomeDetail(outcome: SendOutcome, mask: (s: string) => string): { sent: string; answerLabel: "Answer" | "Error"; answer?: string; durationMs: number } {
  const sent = `${outcome.request.method} ${mask(shortUrl(outcome.request.url))}`;
  const durationMs = durationOf(outcome);
  if (outcome.ok) {
    const body = outcome.response.body.trim();
    return { sent, durationMs, answerLabel: "Answer", answer: body ? trimExcerpt(mask(body)) : `HTTP ${outcome.response.status} (empty body)` };
  }
  return { sent, durationMs, answerLabel: "Error", answer: trimExcerpt(mask(outcome.error)) };
}

export function callFailed(call: Pick<CallResult, "status" | "graphqlErrors"> & { state: EachResult["state"] }): boolean {
  return call.state === "network-error" || (call.state === "done" && ((call.status ?? 0) >= 400 || !!call.graphqlErrors?.length));
}

export function callStatusText(call: Pick<CallResult, "status" | "graphqlErrors"> & { state: EachResult["state"] }): string {
  if (call.state === "network-error") return "Error";
  if (call.state === "skipped") return "Skipped";
  if (call.state === "stopped") return "Stopped";
  if (call.graphqlErrors?.length) return "GraphQL error";
  return call.status !== undefined ? String(call.status) : "Done";
}

export function caseStatusText(r: CaseResult): string {
  if (!r.outcome) return "Not sent";
  if (!r.outcome.ok) return "Error";
  if (!r.passed && r.checks.some((c) => !c.passed)) return `${r.outcome.response.status} (check failed)`;
  return String(r.outcome.response.status);
}

function failureFromCase(r: CaseResult, mask: (s: string) => string, prefix = ""): FailureDetail {
  const failedCheck = r.checks.find((c) => !c.passed);
  const title = prefix ? `${prefix}: ${r.caseName}` : r.caseName;
  let headline: string;
  if (failedCheck) {
    headline = `${title}: ${failedCheck.name}`;
  } else if (r.outcome?.ok) {
    headline = `${title} returned ${r.outcome.response.status}`;
  } else if (r.outcome) {
    headline = `${title} got no response`;
  } else {
    headline = `${title} was not sent`;
  }
  const check = failedCheck ? `${failedCheck.name}${failedCheck.message ? ` (${mask(failedCheck.message)})` : ""}` : undefined;
  const values = pairsFromVars(r.vars, undefined, mask);
  if (r.outcome) {
    const od = outcomeDetail(r.outcome, mask);
    return {
      headline: mask(headline),
      durationMs: od.durationMs,
      sent: od.sent,
      check,
      valuesLabel: values.length ? "Row values" : undefined,
      values,
      answerLabel: od.answerLabel,
      answer: od.answer,
    };
  }
  return {
    headline: mask(headline),
    durationMs: r.durationMs,
    check,
    valuesLabel: values.length ? "Row values" : undefined,
    values,
    answerLabel: "Details",
    answer: r.notes.length ? trimExcerpt(mask(r.notes.join("\n"))) : "The request was not sent.",
  };
}

export function extractFailure(saved: SavedRun, mask: (text: string) => string = (s) => s): FailureDetail | null {
  const { run, head, items } = saved;
  const { summary } = run;
  const verdict = verdictOf(summary);

  switch (head.kind) {
    case "send": {
      if (verdict !== "failed") return null;
      const { entry } = head;
      const headline = entry.notSent
        ? "Request was not sent"
        : entry.error
          ? `Got no response: ${entry.error}`
          : `Returned ${entry.status}`;
      const body = entry.response?.body?.trim();
      return {
        headline: mask(headline),
        durationMs: entry.durationMs,
        sent: `${entry.method} ${mask(shortUrl(entry.url))}`,
        values: [],
        answerLabel: entry.error || entry.notSent ? "Error" : "Answer",
        answer: body ? trimExcerpt(mask(body)) : entry.error ? trimExcerpt(mask(entry.error)) : entry.status !== null ? `HTTP ${entry.status} (empty body)` : undefined,
      };
    }
    case "csv": {
      const entries = [...(items as RunEntry[])].sort((a, b) => a.index - b.index);
      const first = entries.find((e) => e.failed);
      if (first) {
        const status = statusLabel(first.outcome, first.sent);
        const headline =
          first.sent === false
            ? `Row ${first.index + 1} was not sent`
            : first.outcome.ok
              ? `Row ${first.index + 1} returned ${status}`
              : `Row ${first.index + 1} got no response`;
        const od = outcomeDetail(first.outcome, mask);
        const values = pairsFromVars(first.vars, first.withheld, mask);
        return {
          headline: mask(headline),
          durationMs: od.durationMs,
          sent: first.sent === false ? undefined : od.sent,
          valuesLabel: values.length ? "Row values" : undefined,
          values,
          answerLabel: first.sent === false ? "Details" : od.answerLabel,
          answer: first.sent === false && first.notes.length ? trimExcerpt(mask(first.notes.join("\n"))) : od.answer,
        };
      }
      if (summary.state.at === "broken") {
        return { headline: "Run was cut off", values: [], answerLabel: "Error", answer: summary.state.error };
      }
      return null;
    }
    case "suite": {
      const results = items as CaseResult[];
      const first = results.find((r) => !r.passed);
      if (first) return failureFromCase(first, mask);
      if (summary.state.at === "broken") {
        return { headline: "Run was cut off", values: [], answerLabel: "Error", answer: summary.state.error };
      }
      return null;
    }
    case "flow": {
      const cut = summary.state.at === "broken" ? summary.state : undefined;
      const steps: FlowStep[] = joinSteps(items as FlowPart[], cut);
      const failedStep = steps.find((s) => s.status === "failed");
      if (failedStep) {
        const failedCase = failedStep.child?.results.find((r) => !r.passed);
        if (failedCase) {
          return failureFromCase(failedCase, mask, failedStep.label);
        }
        const values = pairsFromVars(failedStep.varsBefore, undefined, mask).slice(0, 6);
        return {
          headline: mask(`${failedStep.label} failed`),
          durationMs: failedStep.durationMs,
          valuesLabel: values.length ? "Variables" : undefined,
          values,
          answerLabel: "Details",
          answer: failedStep.notes.length ? trimExcerpt(mask(failedStep.notes.join("\n"))) : head.run.endReason ? mask(head.run.endReason) : undefined,
        };
      }
      if (verdict === "failed") {
        const reason = summary.state.at === "broken" ? summary.state.error : head.run.endReason || summary.cause || "Flow failed";
        return { headline: summary.state.at === "broken" ? "Run was cut off" : "Flow failed", values: [], answerLabel: "Error", answer: mask(reason) };
      }
      return null;
    }
    case "lookup": {
      const calls = items as CallResult[];
      const inputPairs = pairsFromVars(head.run.inputs, head.run.withheld, mask);
      for (const call of calls) {
        const answers: (CallResult | EachResult)[] = call.each ?? [call];
        const bad = answers.find(callFailed);
        if (!bad) continue;
        const headline = bad.error
          ? `${call.name} got no response`
          : bad.graphqlErrors?.length
            ? `${call.name}: ${bad.graphqlErrors[0]}`
            : `${call.name} returned ${bad.status}`;
        const req = "request" in bad ? bad.request : undefined;
        const sent = req ? `${req.method} ${mask(shortUrl(req.url))}` : undefined;
        const body = bad.response?.body?.trim();
        const answer = bad.error
          ? trimExcerpt(mask(bad.error))
          : bad.graphqlErrors?.length
            ? trimExcerpt(mask(bad.graphqlErrors.join("\n")))
            : body
              ? trimExcerpt(mask(body))
              : bad.status !== undefined
                ? `HTTP ${bad.status} (empty body)`
                : undefined;
        return {
          headline: mask(headline),
          durationMs: bad.durationMs,
          sent,
          valuesLabel: inputPairs.length ? "Inputs" : undefined,
          values: inputPairs,
          answerLabel: bad.error ? "Error" : "Answer",
          answer,
        };
      }
      if (summary.state.at === "broken") {
        return { headline: "Lookup was cut off", valuesLabel: inputPairs.length ? "Inputs" : undefined, values: inputPairs, answerLabel: "Error", answer: summary.state.error };
      }
      return null;
    }
  }
}

export function extractPassedPreview(saved: SavedRun, mask: (text: string) => string = (s) => s): RunCallPreview | null {
  const { head } = saved;
  if (head.kind === "send") {
    const { entry } = head;
    const body = entry.response?.body?.trim();
    return {
      headline: entry.status !== null ? `Returned ${entry.status}` : "Completed",
      durationMs: entry.durationMs,
      sent: `${entry.method} ${mask(shortUrl(entry.url))}`,
      answer: body ? trimExcerpt(mask(body)) : undefined,
    };
  }
  return null;
}
