import type { RunEnvironment } from "../runEnvironment";
import type { SendFn } from "../batch";
import { captureColumns, compileCaptureRules, evaluateCaptures, type CaptureCell, type CompiledCapture } from "../capture";
import { parseCsv } from "../csv";
import { newId } from "../ids";
import { applyTemplate, type Vars } from "../template";
import { replaceVars, retryNote, runWithRetry, sleep } from "../testing/retry";
import { planIterations, runCase, runSuite } from "../testing/runner";
import type { ScriptRunner } from "../testing/scriptRunner";
import { buildTestRun, type TestRun } from "../testing/testRun";
import { DEFAULT_SUITE_OPTIONS, type Assertion, type CaseResult, type SuiteRunEnd, type TestCase, type TestSuite, type VarChange } from "../testing/types";
import type { RequestDef, ResponseResult } from "../types";
import { evaluateCondition } from "./conditions";
import { formatMs, nodeLabel, type RequestLookup } from "./flows";
import { loopRowIndices } from "./loopRows";
import { describeSchedule } from "./schedule";
import { hasErrors, validateFlow } from "./validate";
import { describeKept, describeTaken, evaluateKeeps, type KeptValue } from "./values";
import type { Attempt, Flow, RowOutcome, FlowNode, FlowOutput, FlowRun, FlowRunEnd, FlowStep, RunNode } from "./types";

/** A flow that keeps going round a loop stops after this many steps. */
export const MAX_FLOW_STEPS = 1000;

export interface FlowRunContext extends RunEnvironment {
  /** The id of the run. A new one when missing. */
  id?: string;
  /** The suites as they are now. Run nodes point at them by id. */
  suites: TestSuite[];
  findRequest: RequestLookup;
  envVars: Vars;
  send: SendFn;
  scripts: ScriptRunner;
  signal: AbortSignal;
  /** The node to start from. Missing means the Start node. */
  entryNodeId?: string;
  /** "manual", or the id of the Schedule step that started the run. */
  trigger?: string;
  maxSteps?: number;
  /** Re-run failed rows: this Loop goes only through these 0-based CSV rows (of those it would run). Other Loops are unaffected. */
  onlyRows?: { loopNodeId: string; rows: number[] };
  /** Secret values to mask in captured values (see usableSecrets). */
  captureSecrets?: readonly string[];
  /** Called once the flow is known to run, with its report as if it had been stopped at once. */
  onStart?: (run: FlowRun) => void;
  /** Called when a step starts, before it has a result. */
  onStepStart?: (nodeId: string, index: number, step: FlowStep) => void;
  /** Called when a Run suite step starts a try, counted from 0, with its report before any case ran. */
  onSuiteStart?: (index: number, attempt: number, child: TestRun) => void;
  /** Called with each finished case of that try. */
  onSuiteCase?: (index: number, attempt: number, result: CaseResult) => void;
  /** Called when a row of a Loop step ended, with the indexes of the steps that now carry its result. */
  onLoopRow?: (index: number, outcome: RowOutcome, tagged: number[]) => void;
  /** Called with each finished step. */
  onStep?: (step: FlowStep) => void;
}

export class FlowNotRunnableError extends Error {}


function firstFailure(results: CaseResult[], end: SuiteRunEnd): string | undefined {
  const failed = results.find((r) => !r.passed);
  if (failed) {
    const check = failed.checks.find((c) => !c.passed);
    const why = check ? `${check.name}${check.message ? `: ${check.message}` : ""}` : (failed.notes[0] ?? "failed");
    return `"${failed.caseName}" failed (${why})`;
  }
  if (end === "cancelled") return "Stopped";
  if (results.length === 0) return "No case ran";
  return undefined;
}

/** What one try of a Run step produced. */
interface TryResult {
  passed: boolean;
  cancelled: boolean;
  child: TestRun;
  lastResponse: ResponseResult | null;
  reason?: string;
  taken?: { name: string; value: string }[];
  kept?: KeptValue[];
  /** The request passed and a value to keep was not in its answer. */
  notKept?: boolean;
}

/** The captured values of one loop row. Every branch of the row shares this one object, so a later write wins. */
interface CaptureFrame {
  compiled: CompiledCapture[];
  cells: (CaptureCell | undefined)[];
}

/**
 * One line of execution. The flow starts with one; each Parallel branch gets its own
 * copy, and a Loop over CSV fills `data` from the current row.
 */
interface Lane {
  vars: Vars;
  writes: Set<string>;
  /** Values of the current CSV row (and of outer loops' rows), for {{column}} placeholders. */
  data: Vars;
  lastResult: "passed" | "failed" | null;
  lastResponse: ResponseResult | null;
  branch: string;
  row?: number;
  innermostLoopCapture?: CaptureFrame;
}

interface Engine {
  flow: Flow;
  ctx: FlowRunContext;
  suites: TestSuite[];
  byId: Map<string, FlowNode>;
  steps: FlowStep[];
  log: FlowRun["log"];
  maxSteps: number;
}

/** How a walk along the wires ended. */
type WalkEnd =
  /** Reached an output with no wire. `failed` when it was a failed output. */
  | { kind: "end"; failed: boolean; reason?: string; skipped?: boolean }
  /** Reached a Join while inside a Parallel branch. */
  | { kind: "join"; joinId: string }
  /** Wired back into the Loop over CSV it runs inside. */
  | { kind: "loop-back" }
  | { kind: "cancelled" }
  | { kind: "error"; reason: string };

interface WalkContext {
  inParallel: boolean;
  loopId?: string;
}

function lastResponseOf(results: CaseResult[]): ResponseResult | null {
  const sorted = [...results].sort((a, b) => a.startedAt.localeCompare(b.startedAt));
  for (let i = sorted.length - 1; i >= 0; i--) {
    const o = sorted[i].outcome;
    if (o?.ok) return o.response;
  }
  return null;
}

/** Runs one case (a suite's case, or a saved request wrapped as one) against the lane's variables. */
async function tryCase(
  e: Engine,
  lane: Lane,
  suite: TestSuite,
  tc: TestCase,
  options?: { runVars?: Vars; onVarChanges?: (changes: VarChange[]) => void },
): Promise<TryResult> {
  const startedAt = new Date().toISOString();
  const result = await runCase(
    {
      testCase: tc,
      caseIndex: 0,
      iter: { iteration: lane.row ?? 0, rowIndex: lane.row ?? null, repeatIndex: 0, data: lane.data },
      runVars: options?.runVars ?? lane.vars,
      onVarChanges: options?.onVarChanges ?? ((changes) => { for (const change of changes) lane.writes.add(change.name); }),
    },
    suite.options,
    { envVars: e.ctx.envVars, send: e.ctx.send, scripts: e.ctx.scripts, signal: e.ctx.signal },
  );
  const results = result ? [result] : [];
  const end: SuiteRunEnd = result ? "completed" : "cancelled";
  const child = buildTestRun({
    id: newId(),
    suite: { ...suite, cases: [tc] },
    columns: Object.keys(lane.data),
    iterations: 1,
    environmentName: e.ctx.environmentName,
    environmentDetails: e.ctx.environmentDetails,
    startedAt,
    finishedAt: new Date().toISOString(),
    end,
    results,
  });
  return {
    passed: !!result?.passed,
    cancelled: !result,
    child,
    lastResponse: lastResponseOf(results),
    reason: result?.passed ? undefined : firstFailure(results, end),
  };
}

async function trySuite(e: Engine, lane: Lane, suite: TestSuite, step: number, attempt: number): Promise<TryResult> {
  const startedAt = new Date().toISOString();
  const csv = suite.data ? parseCsv(suite.data.text) : null;
  const rows = csv ? csv.rows : null;
  const results: CaseResult[] = [];
  let finalVars: Vars | null = null;
  let finalChanges: VarChange[] = [];
  const id = newId();
  const report = (end: SuiteRunEnd) =>
    buildTestRun({
      id,
      suite,
      csvName: suite.data?.name,
      columns: csv?.headers ?? [],
      iterations: planIterations(rows, suite.options.repeat).length,
      environmentName: e.ctx.environmentName,
      environmentDetails: e.ctx.environmentDetails,
      startedAt,
      finishedAt: new Date().toISOString(),
      end,
      results,
    });
  e.ctx.onSuiteStart?.(step, attempt, report("cancelled"));
  const end = await runSuite(suite, {
    rows,
    // A loop row's values sit under the suite's own CSV row.
    envVars: { ...e.ctx.envVars, ...lane.data },
    send: e.ctx.send,
    scripts: e.ctx.scripts,
    signal: e.ctx.signal,
    startVars: { ...lane.vars },
    onResult: (r) => {
      results.push(r);
      e.ctx.onSuiteCase?.(step, attempt, r);
    },
    // With several iterations, the one that finished last decides what later steps see.
    onIterationDone: (_iter, runVars, changes) => {
      finalVars = { ...runVars };
      finalChanges = changes;
    },
  });
  if (finalVars) {
    replaceVars(lane.vars, finalVars);
    for (const change of finalChanges) lane.writes.add(change.name);
  }
  const child = report(end);
  const passed = end === "completed" && results.length > 0 && results.every((r) => r.passed);
  return { passed, cancelled: end === "cancelled", child, lastResponse: lastResponseOf(results), reason: passed ? undefined : firstFailure(results, end) };
}

/** A saved request as a case with the step's checks and no scripts of its own; the request's own scripts still run. */
function requestCase(def: RequestDef, assertions: Assertion[]): TestCase {
  return { id: def.id, name: def.name, enabled: true, request: structuredClone(def), preScript: "", postScript: "", assertions: structuredClone(assertions) };
}

function requestSuite(def: RequestDef, tc: TestCase, httpErrorsFail: boolean): TestSuite {
  return { id: `request:${def.id}`, name: def.name, description: "Saved request run by a flow", cases: [tc], options: { ...DEFAULT_SUITE_OPTIONS, httpErrorsFail } };
}

async function tryRunNode(e: Engine, lane: Lane, node: RunNode, step: number, attempt: number): Promise<TryResult> {
  if (node.type === "run-suite") {
    const suite = e.suites.find((s) => s.id === node.suiteId)!;
    return trySuite(e, lane, suite, step, attempt);
  }
  if (node.type === "run-case") {
    const suite = e.suites.find((s) => s.id === node.suiteId)!;
    const tc = suite.cases.find((c) => c.id === node.caseId)!;
    return tryCase(e, lane, suite, tc);
  }
  const def = e.ctx.findRequest(node.requestId)!;
  const tc = requestCase(def, node.assertions ?? []);
  const suite = requestSuite(def, tc, node.httpErrorsFail !== false);
  const hasTakes = (node.takes?.length ?? 0) > 0;
  const hasKeeps = (node.keeps?.length ?? 0) > 0;
  // Without keeps and takes, take today's code path exactly.
  if (!hasTakes && !hasKeeps) {
    return tryCase(e, lane, suite, tc);
  }

  let taken: { name: string; value: string }[] | undefined;
  let res: TryResult;
  if (hasTakes) {
    const baseVars = templateVars(e, lane);
    const resolvedTakes: Vars = {};
    taken = [];
    for (const t of node.takes!) {
      const name = t.name.trim();
      if (!name) continue;
      const value = applyTemplate(t.value, baseVars);
      resolvedTakes[name] = value;
      taken.push({ name, value });
    }
    const own: Vars = { ...lane.vars, ...resolvedTakes };
    const changes: VarChange[] = [];
    res = await tryCase(e, lane, suite, tc, { runVars: own, onVarChanges: (c) => changes.push(...c) });
    // Also after Stop: a step without takes keeps what its scripts did by then.
    for (const ch of changes) {
      lane.writes.add(ch.name);
      if (ch.op === "set") lane.vars[ch.name] = ch.value;
      else delete lane.vars[ch.name];
    }
  } else {
    res = await tryCase(e, lane, suite, tc);
  }
  const withTaken = taken?.length ? { taken } : {};
  if (res.cancelled || !res.passed) return { ...res, ...withTaken };
  if (hasKeeps) {
    const evaluated = evaluateKeeps(node.keeps!, res.lastResponse);
    // As after a failed check: no value is kept, and what the scripts did stays.
    if (!evaluated.ok) {
      return { ...res, passed: false, notKept: true, reason: evaluated.reason, ...withTaken };
    }
    for (const k of evaluated.kept) {
      lane.vars[k.name] = k.value;
      lane.writes.add(k.name);
    }
    return { ...res, kept: evaluated.kept, ...withTaken };
  }
  return { ...res, ...withTaken };
}

interface StepOutcome {
  status: FlowStep["status"];
  output?: FlowOutput;
  notes: string[];
  attempts?: Attempt[];
  child?: TestRun;
  check?: FlowStep["check"];
  /** The walk ends here whatever is wired. */
  stops?: boolean;
}

/** Variables for {{placeholders}} outside requests: environment, then the loop row, then flow variables. */
function templateVars(e: Engine, lane: Lane): Vars {
  return { ...e.ctx.envVars, ...lane.data, ...lane.vars };
}

/** Runs a node that does its work in one go (everything except Parallel, Join and Loop over CSV). */
async function runSimpleNode(e: Engine, lane: Lane, node: FlowNode, step: number): Promise<StepOutcome> {
  switch (node.type) {
    case "start":
      return { status: "done", output: "next", notes: [] };
    case "schedule":
      return { status: "done", output: "next", notes: [e.ctx.trigger === node.id ? `Started by its schedule: ${describeSchedule(node.schedule, (time) => time)}.` : "Started from here."] };
    case "note":
    case "parallel":
    case "join":
    case "loop":
    case "end-row":
      return { status: "done", notes: [] };
    case "wait": {
      await sleep(node.ms, e.ctx.signal);
      if (e.ctx.signal.aborted) return { status: "cancelled", notes: ["Stopped while waiting."] };
      return { status: "done", output: "next", notes: [`Waited ${formatMs(node.ms)}.`] };
    }
    case "set-var": {
      const name = node.name.trim();
      const value = applyTemplate(node.value, templateVars(e, lane));
      lane.vars[name] = value;
      lane.writes.add(name);
      return { status: "done", output: "next", notes: [`Set ${name} to ${JSON.stringify(value)}.`] };
    }
    case "if": {
      const check = await evaluateCondition(node.condition, { vars: templateVars(e, lane), lastResult: lane.lastResult, lastResponse: lane.lastResponse }, e.ctx.signal);
      if (e.ctx.signal.aborted) return { status: "cancelled", notes: ["Stopped while checking condition."] };
      return {
        status: "done",
        output: check.passed ? "true" : "false",
        notes: [`${check.name}: ${check.passed}${check.message ? ` (${check.message})` : ""}.`],
        check,
      };
    }
    case "run-case":
    case "run-suite":
    case "run-request": {
      const notes: string[] = [];
      let attempt = 0;
      const previousWrites = lane.writes;
      const { last, attempts } = await runWithRetry(node.retry, lane.vars, e.ctx.signal, () => {
        lane.writes = new Set();
        return tryRunNode(e, lane, node, step, attempt++);
      });
      for (const name of lane.writes) previousWrites.add(name);
      lane.writes = previousWrites;
      if (e.ctx.signal.aborted || !last || last.cancelled) {
        return { status: "cancelled", notes: ["Stopped before this step finished."], attempts, child: last?.child };
      }
      for (const t of last.taken ?? []) notes.push(describeTaken(t.name, t.value));
      const note = retryNote(attempts, last.passed, node.retry.times);
      if (note) notes.push(note);
      if (last.passed) {
        for (const k of last.kept ?? []) notes.push(describeKept(k.path, k.name, k.value));
      }
      // Its call shows as passed, so say why the step did not. The reason stays last: a run list reads it from there.
      if (last.notKept) notes.push("The request passed, but the step failed because a value could not be kept.");
      if (!last.passed && last.reason) notes.push(/[.!?]$/.test(last.reason) ? last.reason : last.reason + ".");
      lane.lastResult = last.passed ? "passed" : "failed";
      lane.lastResponse = last.lastResponse;
      const frame = node.type === "run-request" ? lane.innermostLoopCapture : undefined;
      if (frame) {
        const wanted = frame.compiled.flatMap((c, i) => (c.rule.sourceNodeId === node.id ? [i] : []));
        const cells = evaluateCaptures(wanted.map((i) => frame.compiled[i]), last.lastResponse, e.ctx.captureSecrets);
        wanted.forEach((i, n) => (frame.cells[i] = cells[n]));
      }
      return { status: last.passed ? "passed" : "failed", output: last.passed ? "passed" : "failed", notes, attempts, child: last.child };
    }
  }
}

/** Starts a step: reserves its place in the run so steps stay in the order they started. */
function beginStep(e: Engine, lane: Lane, node: FlowNode): FlowStep {
  const step: FlowStep = {
    index: e.steps.length,
    ...(lane.branch ? { branch: lane.branch } : {}),
    ...(lane.row !== undefined ? { row: lane.row } : {}),
    nodeId: node.id,
    nodeType: node.type,
    label: nodeLabel(node, e.suites, e.ctx.findRequest, (time) => time),
    status: "done",
    startedAt: new Date().toISOString(),
    durationMs: 0,
    varsBefore: { ...lane.vars },
    varsAfter: {},
    notes: [],
  };
  e.steps.push(step);
  e.ctx.onStepStart?.(node.id, step.index, step);
  return step;
}

/** Finishes a step with its outcome and works out which wire it leaves by. */
function endStep(e: Engine, lane: Lane, step: FlowStep, outcome: StepOutcome): string | undefined {
  const wire = outcome.output ? e.flow.edges.find((w) => w.source === step.nodeId && w.sourceHandle === outcome.output) : undefined;
  Object.assign(step, {
    status: outcome.status,
    output: outcome.output,
    nextNodeId: outcome.stops ? null : outcome.output ? (wire?.target ?? null) : undefined,
    durationMs: Date.now() - Date.parse(step.startedAt),
    varsAfter: { ...lane.vars },
    notes: outcome.notes,
    attempts: outcome.attempts,
    child: outcome.child,
    check: outcome.check,
  } satisfies Partial<FlowStep>);
  for (const k of ["attempts", "child", "check"] as const) if (step[k] === undefined) delete step[k];
  e.ctx.onStep?.(step);
  return wire?.target;
}

function where(lane: Lane): string {
  const parts = [];
  if (lane.branch) parts.push(`branch ${lane.branch}`);
  if (lane.row !== undefined) parts.push(`row ${lane.row + 1}`);
  return parts.length ? ` (${parts.join(", ")})` : "";
}

/** Apply each branch's explicit writes in finish order. */
function mergeBranches(lane: Lane, finished: Lane[]): void {
  for (const branch of finished) {
    for (const name of branch.writes) {
      if (Object.hasOwn(branch.vars, name)) lane.vars[name] = branch.vars[name];
      else delete lane.vars[name];
      lane.writes.add(name);
    }
  }
  const last = finished[finished.length - 1];
  if (last) lane.lastResponse = last.lastResponse ?? lane.lastResponse;
}

/** Runs every branch of a Parallel at once, then the Join they meet at. Returns where to go next, or how the walk ended. */
async function runParallel(e: Engine, lane: Lane, node: FlowNode, wc: WalkContext): Promise<{ next?: string; end?: WalkEnd }> {
  const step = beginStep(e, lane, node);
  const targets = e.flow.edges.filter((w) => w.source === node.id && w.sourceHandle === "branches").map((w) => w.target);
  endStep(e, lane, step, { status: "done", output: "branches", notes: [targets.length ? `Started ${targets.length} branch${targets.length === 1 ? "" : "es"} at once.` : "No branches are wired."] });
  if (targets.length === 0) return { end: { kind: "end", failed: false } };

  const finishOrder: number[] = [];
  const lanes: Lane[] = targets.map((_, i) => ({ ...lane, vars: { ...lane.vars }, writes: new Set<string>(), branch: lane.branch ? `${lane.branch}.${i + 1}` : String(i + 1) }));
  const ends = await Promise.all(
    targets.map((t, i) =>
      walk(e, t, lanes[i], { inParallel: true, loopId: wc.loopId }).then((end) => {
        finishOrder.push(i);
        return end;
      }),
    ),
  );

  if (ends.some((x) => x.kind === "cancelled")) return { end: { kind: "cancelled" } };
  const error = ends.find((x): x is Extract<WalkEnd, { kind: "error" }> => x.kind === "error");
  if (error) return { end: error };

  const label = step.label;
  const joins = [...new Set(ends.flatMap((x) => (x.kind === "join" ? [x.joinId] : [])))];
  if (joins.length > 1) return { end: { kind: "error", reason: `The branches of "${label}" meet at different Join steps. Wire every branch to the same Join.` } };

  const failedBranches = ends.flatMap((x, i) => (x.kind === "end" && x.failed ? [{ i, reason: x.reason }] : []));
  mergeBranches(
    lane,
    finishOrder.map((i) => lanes[i]),
  );

  if (joins.length === 0) {
    // No Join: the flow ends once every branch has finished.
    if (failedBranches.length) return { end: { kind: "end", failed: true, reason: failedBranches[0].reason } };
    return { end: { kind: "end", failed: false } };
  }

  const join = e.byId.get(joins[0])!;
  const joinStep = beginStep(e, lane, join);
  const failed = failedBranches.length > 0;
  lane.lastResult = failed ? "failed" : "passed";
  const notes = [`All ${targets.length} branches finished${failed ? `; ${failedBranches.length} failed` : ""}.`];
  for (const f of failedBranches) notes.push(`Branch ${lanes[f.i].branch}: ${f.reason ?? "failed"}`);
  const next = endStep(e, lane, joinStep, { status: failed ? "failed" : "passed", output: failed ? "failed" : "passed", notes });
  if (failed && !next) {
    return { end: { kind: "end", failed: true, reason: `"${joinStep.label}" failed because a branch failed, and nothing is wired to its failed output.` } };
  }
  if (failed) e.log.push({ at: joinStep.startedAt, message: `"${joinStep.label}" failed; following its failed wire.` });
  return next ? { next } : { end: { kind: "end", failed: false } };
}

/** Runs the steps wired to "each row" once per CSV row, then leaves by "done". */
async function runLoop(e: Engine, lane: Lane, node: Extract<FlowNode, { type: "loop" }>): Promise<{ next?: string; end?: WalkEnd }> {
  const step = beginStep(e, lane, node);
  const rows = node.data ? parseCsv(node.data.text).rows : [];
  const only = e.ctx.onlyRows?.loopNodeId === node.id ? new Set(e.ctx.onlyRows.rows) : null;
  const indices = (node.data ? loopRowIndices(node.data, rows.length) : []).filter((i) => !only || only.has(i));
  const delayMs = node.data?.delayMs ?? 0;
  const stopOnFail = node.data?.stopOnFail === true;
  const body = e.flow.edges.find((w) => w.source === node.id && w.sourceHandle === "row")?.target;
  const outer = { data: lane.data, row: lane.row, frame: lane.innermostLoopCapture };
  const compiled = compileCaptureRules(node.captures ?? [], (id) => {
    const source = e.byId.get(id);
    return source ? nodeLabel(source, e.suites, e.ctx.findRequest) : undefined;
  });
  const failedRows: { row: number; reason?: string }[] = [];
  const outcomes: RowOutcome[] = [];
  let ran = 0;
  let stoppedAt: number | null = null;
  let end: WalkEnd | null = null;

  if (body) {
    for (const [n, i] of indices.entries()) {
      if (e.ctx.signal.aborted) {
        end = { kind: "cancelled" };
        break;
      }
      if (n > 0 && delayMs > 0) {
        await sleep(delayMs, e.ctx.signal);
        if (e.ctx.signal.aborted) {
          end = { kind: "cancelled" };
          break;
        }
      }
      lane.data = { ...outer.data, ...rows[i] };
      lane.row = i;
      const frame: CaptureFrame = { compiled, cells: compiled.map(() => undefined) };
      lane.innermostLoopCapture = frame;
      const firstStep = e.steps.length;
      const rowStart = Date.now();
      const r = await walk(e, body, lane, { inParallel: false, loopId: node.id });
      if (r.kind === "cancelled" || r.kind === "error") {
        end = r;
        break;
      }
      ran += 1;
      const failedRow = r.kind === "end" && r.failed;
      const skippedRow = r.kind === "end" && r.skipped === true && !failedRow;
      const outcome: RowOutcome = {
        row: i,
        result: failedRow ? "failed" : skippedRow ? "skipped" : "passed",
        ...(r.kind === "end" && (failedRow || skippedRow || r.reason) ? { reason: r.reason ?? (failedRow ? "failed" : undefined) } : {}),
        durationMs: Date.now() - rowStart,
        stepRange: [firstStep, e.steps.length],
        ...(compiled.length ? { captures: frame.cells.map((c): CaptureCell => c ?? { status: "skipped" }) } : {}),
      };
      if (outcome.reason === undefined) delete outcome.reason;
      outcomes.push(outcome);
      // Tag this row's steps (inner loops tag theirs first, so they keep their own row's result).
      const tagged: number[] = [];
      for (const s of e.steps.slice(firstStep)) {
        if (s.row === i && s.rowResult === undefined && (s.branch ?? "").startsWith(lane.branch)) {
          s.rowResult = outcome.result;
          if (outcome.reason !== undefined) s.rowReason = outcome.reason;
          tagged.push(s.index);
        }
      }
      e.ctx.onLoopRow?.(step.index, outcome, tagged);
      if (failedRow) {
        failedRows.push({ row: i, reason: r.reason });
        if (stopOnFail) {
          stoppedAt = i;
          break;
        }
      }
    }
  }
  lane.data = outer.data;
  lane.row = outer.row;
  lane.innermostLoopCapture = outer.frame;

  const plural = (n: number) => `${n} row${n === 1 ? "" : "s"}`;
  const skipped = outcomes.filter((o) => o.result === "skipped").length;
  const passed = ran - failedRows.length - skipped;
  const notRun = indices.length - ran;
  const notes = [
    ...(only ? [`Re-run: only the ${plural(indices.length)} that failed before.`] : []),
    !node.data ? "No CSV loaded." : indices.length === rows.length ? `${plural(rows.length)} in ${node.data.name}.` : `${indices.length} of ${plural(rows.length)} in ${node.data.name} selected.`,
    body ? `${plural(passed)} passed, ${failedRows.length} failed${skipped ? `, ${skipped} skipped` : ""}.` : 'Nothing is wired to "each row".',
    ...(stoppedAt !== null ? [`Stopped after row ${stoppedAt + 1}, the first failed row. ${plural(notRun)} not run.`] : []),
    ...(delayMs > 0 ? [`Waited ${formatMs(delayMs)} between rows.`] : []),
    ...failedRows.map((f) => `Row ${f.row + 1}: ${f.reason ?? "failed"}`),
    ...outcomes.filter((o) => o.result === "skipped").map((o) => `Row ${o.row + 1} skipped: ${o.reason ?? "nothing wired after the If"}`),
  ];
  step.rowOutcomes = outcomes;
  if (compiled.length) step.capture = { columns: captureColumns(compiled) };
  if (end) {
    endStep(e, lane, step, { status: "cancelled", notes });
    return { end };
  }
  const failed = failedRows.length > 0;
  const next = endStep(e, lane, step, { status: failed ? "failed" : "passed", output: "done", notes, stops: failed });
  if (failed) {
    // Every row has run; a failed row now stops the flow (or this branch).
    const reason = stoppedAt !== null ? `"${step.label}" stopped at row ${stoppedAt + 1}, its first failed row.` : `${failedRows.length} of ${indices.length} rows of "${step.label}" failed.`;
    return { end: { kind: "end", failed: true, reason } };
  }
  return next ? { next } : { end: { kind: "end", failed: false } };
}

/** Follows the wires from a node until the walk ends. */
async function walk(e: Engine, startId: string, lane: Lane, wc: WalkContext): Promise<WalkEnd> {
  let current: string | undefined = startId;
  while (current) {
    if (e.ctx.signal.aborted) return { kind: "cancelled" };
    if (e.steps.length >= e.maxSteps) return { kind: "error", reason: `Stopped after ${e.maxSteps} steps. Check for a loop that never ends.` };
    const node = e.byId.get(current);
    if (!node) return { kind: "error", reason: "A wire points at a step that no longer exists." };
    if (wc.loopId && node.id === wc.loopId) return { kind: "loop-back" };
    if (node.type === "join" && wc.inParallel) return { kind: "join", joinId: node.id };

    if (node.type === "parallel" || node.type === "loop") {
      const r = node.type === "parallel" ? await runParallel(e, lane, node, wc) : await runLoop(e, lane, node);
      if (r.end) return r.end;
      current = r.next;
      continue;
    }

    const step = beginStep(e, lane, node);
    if (node.type === "end-row") {
      const reason = applyTemplate(node.reason, templateVars(e, lane)).trim() || undefined;
      const failed = node.result === "failed";
      endStep(e, lane, step, { status: failed ? "failed" : "done", notes: [`Ended the row as ${node.result}${reason ? `: ${reason}` : ""}.`], stops: true });
      if (failed) e.log.push({ at: step.startedAt, message: `"${step.label}"${where(lane)} ended as failed.` });
      return { kind: "end", failed, ...(node.result === "skipped" ? { skipped: true } : {}), reason: reason ?? (failed ? `"${step.label}" ended the row as failed` : undefined) };
    }
    const outcome =
      node.type === "join"
        ? // A Join reached outside a Parallel has one path coming in, so it just passes through.
          ({ status: "passed", output: "passed", notes: ["Only one path reached this Join, so it passed straight through."] } satisfies StepOutcome)
        : await runSimpleNode(e, lane, node, step.index);
    const next = endStep(e, lane, step, outcome);
    if (outcome.status === "cancelled") return { kind: "cancelled" };
    if (outcome.status === "failed" && !next) {
      return { kind: "end", failed: true, reason: `"${step.label}"${where(lane)} failed and nothing is wired to its failed output.` };
    }
    if (outcome.status === "failed") e.log.push({ at: step.startedAt, message: `"${step.label}"${where(lane)} failed; following its failed wire.` });
    // Inside a loop, an If output with nothing wired ends the row as skipped.
    if (!next && node.type === "if" && wc.loopId && outcome.check) {
      const c = outcome.check;
      return { kind: "end", failed: false, skipped: true, reason: `${c.name}: ${c.passed}${c.message ? ` (${c.message})` : ""}` };
    }
    current = next;
  }
  return { kind: "end", failed: false };
}

/**
 * Runs a flow from its Start node (or ctx.entryNodeId), following the wire for each
 * step's output. The run ends when an output has no wire. A failed step with no wire on
 * its failed output stops the flow (or its parallel branch) and marks it failed.
 *
 * Throws FlowNotRunnableError when the flow has errors (see validateFlow).
 */
export async function runFlow(flow: Flow, ctx: FlowRunContext): Promise<FlowRun> {
  const problems = validateFlow(flow, ctx.suites, ctx.findRequest, { entryNodeId: ctx.entryNodeId });
  if (hasErrors(problems)) {
    throw new FlowNotRunnableError(
      problems
        .filter((p) => p.level === "error")
        .map((p) => p.message)
        .join(" "),
    );
  }

  const snapshot = structuredClone(flow);
  const startedAt = new Date().toISOString();
  const e: Engine = {
    flow: snapshot,
    ctx,
    suites: structuredClone(ctx.suites),
    byId: new Map(snapshot.nodes.map((n) => [n.id, n])),
    steps: [],
    log: [
      { at: startedAt, message: `Started flow "${snapshot.name}".` },
      { at: startedAt, message: ctx.environmentName ? `Environment: ${ctx.environmentName}.` : "No environment selected." },
    ],
    maxSteps: ctx.maxSteps ?? MAX_FLOW_STEPS,
  };
  const lane: Lane = { vars: {}, writes: new Set(), data: {}, lastResult: null, lastResponse: null, branch: "" };
  const trigger = ctx.trigger ? e.byId.get(ctx.trigger) : undefined;
  const id = ctx.id ?? newId();
  const report = (end: FlowRunEnd, endReason?: string): FlowRun => {
    const runSteps = e.steps.filter((s) => s.attempts);
    return {
      id,
      kind: "flow",
      flowId: snapshot.id,
      flowName: snapshot.name,
      environmentName: ctx.environmentName,
      environmentDetails: ctx.environmentDetails,
      trigger: ctx.trigger ?? "manual",
      ...(trigger?.type === "schedule" ? { triggerLabel: describeSchedule(trigger.schedule, (time) => time) } : {}),
      startedAt,
      finishedAt: new Date().toISOString(),
      end,
      endReason,
      steps: e.steps.length,
      passedSteps: runSteps.filter((s) => s.status === "passed").length,
      failedSteps: runSteps.filter((s) => s.status === "failed").length,
      flow: snapshot,
      stepList: e.steps,
      vars: { ...lane.vars },
      log: e.log,
    };
  };
  ctx.onStart?.({ ...report("cancelled"), stepList: [], log: [...e.log] });
  const entry = ctx.entryNodeId ?? (snapshot.nodes.find((n) => n.type === "start") ?? snapshot.nodes.find((n) => n.type === "schedule"))!.id;
  const result = await walk(e, entry, lane, { inParallel: false });

  let end: FlowRunEnd = "passed";
  let endReason: string | undefined;
  if (result.kind === "cancelled" || ctx.signal.aborted) {
    end = "cancelled";
    endReason = "Stopped by you.";
  } else if (result.kind === "error") {
    end = "failed";
    endReason = result.reason;
  } else if (result.kind === "end" && result.failed) {
    end = "failed";
    endReason = result.reason;
  }

  // The flow got to its end, but only because failed Run steps had a failed wire to follow.
  if (end === "passed" && e.steps.some((s) => s.attempts && s.status === "failed")) end = "passed-handled";
  const run = report(end, endReason);
  e.log.push({ at: run.finishedAt, message: endReason ?? "Reached the end of the flow." });
  e.log.push({ at: run.finishedAt, message: finishedLine(end, run) });
  return run;
}

export function finishedLine(end: string, { steps, passedSteps, failedSteps }: Pick<FlowRun, "steps" | "passedSteps" | "failedSteps">): string {
  return `Finished ${end}: ${steps} step${steps === 1 ? "" : "s"}, ${passedSteps} run step${passedSteps === 1 ? "" : "s"} passed, ${failedSteps} failed.`;
}
