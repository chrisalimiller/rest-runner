import type { BatchItemResult } from "../batch";
import type { EnvColor } from "../environments";
import type { FlowPart, FlowRun, SavedStep } from "../flows/types";
import type { Run, RunEntry } from "../run";
import type { CaseResult } from "../testing/types";
import type { TestRun } from "../testing/testRun";
import type { CallResult, EachResult, LookupRecord, Tool } from "../tools/types";
import type { HistoryEntry, HttpMethod, SendOutcome } from "../types";


export type RunSubject =
  | { kind: "send"; requestId: string | null; name: string; method: HttpMethod; url: string }
  | { kind: "csv"; requestId: string; name: string; method: HttpMethod; rowsName: string; csvId: string }
  | { kind: "suite"; suiteId: string; name: string; cases: number; rows: number }
  | { kind: "flow"; flowId: string; name: string; steps: number; trigger: "manual" | { scheduleNodeId: string; label: string } }
  | { kind: "lookup"; toolId: string; name: string; asked: string };
export type RunKind = RunSubject["kind"];

export type RunState =
  | { at: "running" }
  | { at: "ended"; finishedAt: string; how: "completed" | "stopped" | "stopped-on-failure" }
  | { at: "broken"; finishedAt: string; error: string };

/** In the row of a run that is not over, and in one that the app cut off. Missing in every other. */
export interface RunCut {
  running?: true;
  broken?: string;
}

export interface RunCounts {
  unit: "calls" | "rows" | "case runs" | "steps";
  passed: number;
  failed: number;
  planned: number;
}

export interface RunValues {
  /** Null: no environment. Missing: the run did not record which one. */
  environmentId?: string | null;
  environmentName: string;
  color?: EnvColor;
  /** Missing: the run did not record its values. */
  values?: Record<string, string>;
  /** Names of variables whose value was not kept. */
  withheld?: string[];
}

export interface RunSummary {
  id: string;
  subject: RunSubject;
  startedAt: string;
  state: RunState;
  counts: RunCounts;
  environment: RunValues;
  /** The first failure in one line: "Row 3 returned 404". */
  cause?: string;
  rerunOf?: string;
  /** A secret was masked inside the saved request, suite or flow, so that copy cannot be sent again. */
  definitionMasked?: true;
}

/** An item with a secret in it leaves the value out and names it here, so nothing can send a mask in its place. */
interface Withheld {
  withheld?: string[];
}

export type RunHead =
  | { kind: "send"; entry: HistoryEntry }
  | { kind: "csv"; run: Omit<Run, "entries"> }
  | { kind: "suite"; run: Omit<TestRun, "results"> }
  | { kind: "flow"; run: Omit<FlowRun, "stepList"> }
  | { kind: "lookup"; run: Omit<LookupRecord, "results"> & Withheld; tool?: Tool };
export interface RunItems {
  send: never;
  csv: RunEntry;
  suite: CaseResult;
  flow: FlowPart;
  lookup: CallResult;
}
export type RunItem = RunItems[RunKind];

/** A later item with the same key replaces the earlier one, in the earlier one's place. */
export interface KeyedItem {
  key: string;
  item: RunItem;
}

/** What a list row says of a run that is not over, or was cut off: the head knows only how the run began. */
export function cutRow({ state }: RunSummary): RunCut & { finishedAt?: string } {
  return state.at === "running" ? { running: true } : state.at === "broken" ? { broken: state.error, finishedAt: state.finishedAt } : {};
}

export const itemKey = {
  row: (index: number) => `row:${index}`,
  /** With its place in the suite: a file made by hand can give two cases one id. */
  caseRun: (r: Pick<CaseResult, "caseId" | "caseIndex" | "iteration" | "phase">) => `case:${r.phase ?? "each"}:${r.iteration}:${r.caseIndex}:${r.caseId}`,
  step: (index: number) => `step:${index}`,
  /** One finished case of a flow's Run suite step. */
  stepCase: (step: number, r: Pick<CaseResult, "caseId" | "caseIndex" | "iteration" | "phase">) => `${itemKey.step(step)}/${itemKey.caseRun(r)}`,
  /** How one row of a flow's Loop step ended. */
  loopRow: (step: number, row: number) => `${itemKey.step(step)}/row:${row}`,
  call: (callId: string) => `call:${callId}`,
};

const omit = <T extends object, K extends keyof T>(value: T, key: K): Omit<T, K> => {
  const { [key]: _left, ...rest } = value;
  return rest;
};

export const csvRecord = (run: Run) => ({ head: { kind: "csv", run: omit(run, "entries") } satisfies RunHead, items: run.entries.map((item) => ({ key: itemKey.row(item.index), item })) });
export const suiteRecord = (run: TestRun) => ({ head: { kind: "suite", run: omit(run, "results") } satisfies RunHead, items: run.results.map((item) => ({ key: itemKey.caseRun(item), item })) });
export const flowRecord = (run: FlowRun) => ({ head: { kind: "flow", run: omit(run, "stepList") } satisfies RunHead, items: run.stepList.map((item) => ({ key: itemKey.step(item.index), item })) });
export const lookupRecord = (run: LookupRecord) => ({ head: { kind: "lookup", run: omit(run, "results") } satisfies RunHead, items: run.results.map((item) => ({ key: itemKey.call(item.callId), item })) });

export function runIdOf(head: RunHead): string {
  return head.kind === "send" ? head.entry.id : head.run.id;
}

const HOW = { completed: "completed", cancelled: "stopped", "stopped-on-failure": "stopped-on-failure", passed: "completed", "passed-handled": "completed", failed: "stopped-on-failure" } as const;

/** A lookup call fails on no answer, a status of 400 or more, or GraphQL errors. One that was not sent is neither. */
export function callFailed(call: Pick<CallResult, "status" | "graphqlErrors"> & { state: EachResult["state"] }): boolean {
  return call.state === "network-error" || (call.state === "done" && ((call.status ?? 0) >= 400 || !!call.graphqlErrors?.length));
}
/** Every answer of a call: its own, or one per item for a call that runs once per item. */
const answersOf = (call: CallResult): (CallResult | EachResult)[] => call.each ?? [call];

function outcomeCause(outcome: SendOutcome): string {
  return outcome.ok ? `returned ${outcome.response.status}` : `got no response: ${outcome.error}`;
}

function rowCause(entry: Pick<BatchItemResult, "index" | "outcome" | "sent">): string {
  return entry.sent === false ? `Row ${entry.index + 1} was not sent` : `Row ${entry.index + 1} ${outcomeCause(entry.outcome)}`;
}

export function caseCause(result: CaseResult): string {
  const check = result.checks.find((c) => !c.passed);
  if (check) return `${result.caseName}: ${check.name}${check.message ? ` (${check.message})` : ""}`;
  return `${result.caseName} ${result.outcome ? outcomeCause(result.outcome) : "was not sent"}`;
}

/** Why a flow step failed, in one line. */
export function stepCause(step: Pick<SavedStep, "label" | "notes" | "child">): string {
  const result = step.child?.results.find((r) => !r.passed);
  // A suite step saved case by case has its first failure in its last note, after one about the tries.
  const note = step.child ? step.notes.at(-1) : step.notes[0];
  return result ? `${step.label}: ${caseCause(result)}` : `${step.label} failed${note ? `: ${note}` : ""}`;
}

export function callCause(name: string, answer: Pick<CallResult, "status" | "error" | "graphqlErrors">): string {
  return answer.error ? `${name} got no response: ${answer.error}` : answer.graphqlErrors?.length ? `${name}: ${answer.graphqlErrors[0]}` : `${name} returned ${answer.status}`;
}

function firstCause(kind: RunKind, items: readonly RunItem[]): string | undefined {
  switch (kind) {
    case "send":
      return undefined;
    case "csv": {
      const entry = (items as RunEntry[]).find((e) => e.failed);
      return entry && rowCause(entry);
    }
    case "suite": {
      const result = (items as CaseResult[]).find((r) => !r.passed);
      return result && caseCause(result);
    }
    case "flow": {
      const step = (items as FlowPart[]).find((s): s is SavedStep => !("part" in s) && s.status === "failed");
      return step && stepCause(step);
    }
    case "lookup":
      for (const call of items as CallResult[]) {
        const answer = answersOf(call).find(callFailed);
        if (answer) return callCause(call.name, answer);
      }
      return undefined;
  }
}

function environmentOf(run: { environmentName?: string; environmentDetails?: { id: string | null; color?: EnvColor } }): RunValues {
  const details = run.environmentDetails;
  const id = details ? details.id : run.environmentName === "" ? null : undefined;
  return { ...(id !== undefined ? { environmentId: id } : {}), environmentName: run.environmentName ?? "", ...(details?.color ? { color: details.color } : {}) };
}

const ended = (finishedAt: string, end: keyof typeof HOW): RunState => ({ at: "ended", finishedAt, how: HOW[end] });

/** The summary of a run. Give it the masked head and items: every text in it comes from them. */
export function summarize(head: RunHead, items: readonly RunItem[]): RunSummary {
  const cause = firstCause(head.kind, items);
  const failure = cause ? { cause } : {};
  switch (head.kind) {
    case "send": {
      const { entry } = head;
      const failed = entry.status === null || entry.status >= 400;
      return {
        id: entry.id,
        subject: { kind: "send", requestId: entry.def.id || null, name: entry.def.name, method: entry.method, url: entry.url },
        startedAt: entry.sentAt,
        state: ended(new Date(Date.parse(entry.sentAt) + (entry.durationMs ?? 0)).toISOString(), "completed"),
        counts: { unit: "calls", passed: failed ? 0 : 1, failed: failed ? 1 : 0, planned: 1 },
        environment: environmentOf(entry),
        ...(failed ? { cause: entry.error ?? `Returned ${entry.status}` } : {}),
      };
    }
    case "csv": {
      const { run } = head;
      return {
        id: run.id,
        subject: { kind: "csv", requestId: run.requestId ?? run.request.id, name: run.requestName, method: run.request.method, rowsName: run.csvName, csvId: run.csvId ?? "" },
        startedAt: run.startedAt,
        state: run.error ? { at: "broken", finishedAt: run.finishedAt, error: run.error } : ended(run.finishedAt, run.end),
        counts: { unit: "rows", passed: run.passed, failed: run.failed, planned: run.totalRows },
        environment: environmentOf(run),
        ...failure,
        ...(run.rerunOf ? { rerunOf: run.rerunOf } : {}),
      };
    }
    case "suite": {
      const { run } = head;
      return {
        id: run.id,
        subject: { kind: "suite", suiteId: run.suiteId, name: run.suiteName, cases: run.suite.cases.length, rows: run.iterations },
        startedAt: run.startedAt,
        state: ended(run.finishedAt, run.end),
        counts: { unit: "case runs", passed: run.passed, failed: run.failed, planned: run.plannedCases },
        environment: environmentOf(run),
        ...failure,
      };
    }
    case "flow": {
      const { run } = head;
      return {
        id: run.id,
        subject: { kind: "flow", flowId: run.flowId, name: run.flowName, steps: run.flow.nodes.filter((n) => n.type !== "note").length, trigger: run.trigger === "manual" ? "manual" : { scheduleNodeId: run.trigger, label: run.triggerLabel ?? "" } },
        startedAt: run.startedAt,
        state: ended(run.finishedAt, run.end),
        counts: { unit: "steps", passed: run.passedSteps, failed: run.failedSteps, planned: run.passedSteps + run.failedSteps },
        environment: environmentOf(run),
        ...(cause ? failure : run.end === "failed" && run.endReason ? { cause: run.endReason } : {}),
      };
    }
    case "lookup": {
      const { run } = head;
      const answers = (items as CallResult[]).flatMap(answersOf);
      const failed = answers.filter(callFailed).length;
      const done = answers.filter((a) => a.state === "done" || a.state === "network-error").length;
      const finished = answers.reduce((last, a) => Math.max(last, a.sentAt ? Date.parse(a.sentAt) + (a.durationMs ?? 0) : 0), Date.parse(run.startedAt));
      return {
        id: run.id,
        subject: { kind: "lookup", toolId: run.toolId, name: run.toolName, asked: Object.entries(run.inputs).map(([name, value]) => `${name} ${value}`).join(", ") },
        startedAt: run.startedAt,
        state: ended(new Date(finished).toISOString(), run.stopped ? "cancelled" : "completed"),
        counts: { unit: "calls", passed: done - failed, failed, planned: answers.length },
        environment: { ...(run.environmentId !== undefined ? { environmentId: run.environmentId } : {}), environmentName: run.environmentName ?? "" },
        ...failure,
      };
    }
  }
}

export type Verdict = "running" | "passed" | "failed" | "stopped";

/** Worked out, never stored. A flow that went on through a failed wire and got to its end passed. */
export function verdictOf({ state, counts, subject }: Pick<RunSummary, "state" | "counts" | "subject">): Verdict {
  if (state.at === "running") return "running";
  if (state.at === "broken" || state.how === "stopped-on-failure") return "failed";
  if (state.how === "stopped") return "stopped";
  return counts.failed > 0 && subject.kind !== "flow" ? "failed" : "passed";
}

/** The `LISTINGS` list name for the item a run ran, or null for an unsaved request send. */
export function itemListOf(subject: RunSubject): string | null {
  switch (subject.kind) {
    case "send":
      return subject.requestId ? `request:${subject.requestId}` : null;
    case "csv":
      return subject.requestId ? `request:${subject.requestId}` : null;
    case "suite":
      return `suite:${subject.suiteId}`;
    case "flow":
      return `flow:${subject.flowId}`;
    case "lookup":
      return `tool:${subject.toolId}`;
  }
}

export interface StoredRun {
  id: string;
  summary: RunSummary;
  startedAt: string;
  /** The bytes of its pieces. */
  bytes: number;
  /** The bytes of its head (piece 0), which is written again when the run ends. */
  headBytes: number;
  nextSeq: number;
  savedAt: string;
  /** When its 30 days begin: its start, or the import of a sample. It stays while the run is pinned. */
  keptFrom: string;
  /** `keptFrom`, once the run has ended, unless it is pinned: the trim index holds only runs that may go. */
  trimAt?: string;
  pinnedAt?: string;
  /** The oldest secret list any of its pieces was masked with. */
  maskedAt: number;
}

/** Piece 0 is the head. Every other piece holds a list of keyed items. */
export interface StoredPiece {
  runId: string;
  seq: number;
  json: Uint8Array;
  maskedAt: number;
}

/** `[list, startedAt, runId, step]`: list is "suite" for every suite run, or "suite:<id>" for one suite's. */
type ListKey = [list: string, startedAt: string, runId: string, step: number];

/**
 * One place where something ran: the run itself (step -1), or a suite inside a flow run (the flow's step). The suite's
 * results stay in the flow run, so the newest listing of a suite is its last run wherever it ran.
 */
export interface StoredListing {
  runId: string;
  step: number;
  lists: ListKey[];
  /** What the lists of Requests, Testing and Flows show. */
  row?: unknown;
}

export const OWN_STEP = -1;

export function listing(runId: string, step: number, kind: RunKind, itemId: string, startedAt: string, row?: unknown): StoredListing {
  const prefix = { send: "request", csv: "request", suite: "suite", flow: "flow", lookup: "tool" }[kind];
  return { runId, step, lists: [[kind, startedAt, runId, step], [`${prefix}:${itemId}`, startedAt, runId, step]], ...(row !== undefined ? { row } : {}) };
}
