import type { RunEnvironment } from "../runEnvironment";
import type { RunCut } from "../runs/record";
import type { CaptureCell, CaptureColumn, CaptureRule } from "../capture";
import type { Vars } from "../template";
import type { Schedule } from "./schedule";
import type { TestRun } from "../testing/testRun";
import { NO_RETRY, type Assertion, type AssertionOp, type AssertionSource, type Attempt, type CaseResult, type Check, type RetrySettings } from "../testing/types";

/** The name of a node's output, which is also the handle a wire leaves from. */
export type FlowOutput = "next" | "passed" | "failed" | "true" | "false" | "branches" | "row" | "done";

/** Outputs that can have any number of wires (each wire is a branch). Every other output has at most one. */
export const MULTI_WIRE_OUTPUTS: FlowOutput[] = ["branches"];

export interface FlowPosition {
  x: number;
  y: number;
}

export { NO_RETRY };
export type { RetrySettings };

/**
 * What an If node checks.
 * Response sources (status, time, size, header, body, json) read the response of the last Run step.
 * "variable" reads a flow variable (property is its name). "last-result" is "passed" or "failed" for the last Run step.
 */
export type ConditionSource = AssertionSource | "variable" | "last-result";

export interface FlowCondition {
  source: ConditionSource;
  /** Header name, JSON path or variable name. Unused for the other sources. */
  property: string;
  op: AssertionOp;
  /** May contain {{placeholders}}. */
  expected: string;
}

interface NodeBase {
  id: string;
  position: FlowPosition;
  /** A name shown on the canvas and in reports. Empty means a name made from what the node runs. */
  label?: string;
}

export interface StartNode extends NodeBase {
  type: "start";
}

/** Starts the flow at set times while the app is open. */
export interface ScheduleNode extends NodeBase {
  type: "schedule";
  schedule: Schedule;
  /** Off: the schedule is kept but never starts a run. */
  enabled: boolean;
  /** The environment this schedule runs in; `null` is "No environment". Missing: follow the app's selected environment. */
  environmentId?: string | null;
}

export interface RunCaseNode extends NodeBase {
  type: "run-case";
  suiteId: string;
  caseId: string;
  retry: RetrySettings;
}

export interface RunSuiteNode extends NodeBase {
  type: "run-suite";
  suiteId: string;
  retry: RetrySettings;
}

/** A value read from a Run request step's JSON answer and saved as a flow variable. */
export interface Keep {
  id: string;
  name: string;
  path: string;
}

/** A variable value set for one Run request step only (may contain {{placeholders}}). */
export interface Take {
  name: string;
  value: string;
}

export interface RunRequestNode extends NodeBase {
  type: "run-request";
  /** A saved request or saved example, by id. */
  requestId: string;
  retry: RetrySettings;
  /** A 4xx/5xx response fails the step. Missing (flows saved before this) means true. */
  httpErrorsFail?: boolean;
  /** No-code checks on the response, as in a test case. Missing (flows saved before this) means none. */
  assertions?: Assertion[];
  /** Values read from the answer and kept as flow variables. Missing means none. */
  keeps?: Keep[];
  /** Variable values set for this step only. Missing means none. */
  takes?: Take[];
}

export interface IfNode extends NodeBase {
  type: "if";
  condition: FlowCondition;
}

export interface WaitNode extends NodeBase {
  type: "wait";
  ms: number;
}

export interface SetVarNode extends NodeBase {
  type: "set-var";
  name: string;
  /** May contain {{placeholders}}. */
  value: string;
}

/** Starts every branch wired to it at the same time. */
export interface ParallelNode extends NodeBase {
  type: "parallel";
}

/** Waits for every branch of a Parallel, merges their variables, then continues. */
export interface JoinNode extends NodeBase {
  type: "join";
}

/** CSV text saved on a Loop node. */
export interface LoopData {
  name: string;
  text: string;
  /** Inclusive [first, last] runs of 0-based CSV rows to go through. Missing = every row. */
  rows?: [number, number][];
  /** Pause before each row after the first, in ms. Missing = none. */
  delayMs?: number;
  /** Stop after the first row that fails, leaving the rest unrun. Missing = off. */
  stopOnFail?: boolean;
}

/** Runs the steps wired to "row" once per CSV row, then continues from "done". */
export interface LoopNode extends NodeBase {
  type: "loop";
  data: LoopData | null;
  /** Values to read from a Run request step inside the loop, once per row. Each rule names its step in `sourceNodeId`. */
  captures?: CaptureRule[];
}

/** Ends the current Loop row with a chosen result and a reason. Outside a Loop it ends the flow the same way. */
export interface EndRowNode extends NodeBase {
  type: "end-row";
  result: RowResult;
  /** May contain {{placeholders}}. */
  reason: string;
}

/** Free text on the canvas to explain a flow. Never run, and has no wires. */
export interface NoteNode extends NodeBase {
  type: "note";
  text: string;
  width: number;
  height: number;
}

export type RunNode = RunCaseNode | RunSuiteNode | RunRequestNode;
export type FlowNode =
  | StartNode
  | ScheduleNode
  | RunCaseNode
  | RunSuiteNode
  | RunRequestNode
  | IfNode
  | ParallelNode
  | JoinNode
  | LoopNode
  | WaitNode
  | SetVarNode
  | EndRowNode
  | NoteNode;
export type FlowNodeType = FlowNode["type"];

export const FLOW_NODE_TYPES: FlowNodeType[] = ["start", "schedule", "run-case", "run-suite", "run-request", "if", "parallel", "join", "loop", "wait", "set-var", "end-row", "note"];

/** The outputs each node type has, in the order they are drawn. */
export const NODE_OUTPUTS: Record<FlowNodeType, FlowOutput[]> = {
  start: ["next"],
  schedule: ["next"],
  "run-case": ["passed", "failed"],
  "run-suite": ["passed", "failed"],
  "run-request": ["passed", "failed"],
  if: ["true", "false"],
  parallel: ["branches"],
  join: ["passed", "failed"],
  loop: ["row", "done"],
  wait: ["next"],
  "set-var": ["next"],
  "end-row": [],
  note: [],
};

/** A wire from one node's output to another node. */
export interface FlowEdge {
  id: string;
  source: string;
  sourceHandle: FlowOutput;
  target: string;
}

export interface Flow {
  id: string;
  /** The project it lives in. The library store sees to it that every saved item has one that exists. */
  projectId?: string;
  name: string;
  description: string;
  nodes: FlowNode[];
  edges: FlowEdge[];
}

export type { Attempt };

/**
 * passed / failed: Run steps, Join, and Loop over CSV.
 * done: steps that cannot fail (Start, Schedule, Wait, Set variable, If, Parallel).
 * cancelled: Stop was pressed while the step ran.
 */
export type FlowStepStatus = "passed" | "failed" | "done" | "cancelled";

/** How one CSV row of a Loop over CSV ended. Skipped is never a failure. */
export type RowResult = "passed" | "failed" | "skipped";

export interface RowOutcome {
  /** 0-based CSV row. */
  row: number;
  result: RowResult;
  /** Why the row failed or was skipped. */
  reason?: string;
  durationMs: number;
  /** [first, end) positions in the run of the steps this row ran. Missing in runs saved before the Rows view. */
  stepRange?: [number, number];
  /** Captured values for this row, one per column of the loop step's `capture`. Missing when the loop captured nothing. */
  captures?: CaptureCell[];
}

export interface FlowStep {
  /** 0-based position in the run, in the order steps started. */
  index: number;
  /** Which parallel branch ran the step: "" outside Parallel, "2" for the second branch, "2.1" for a branch inside it. */
  branch?: string;
  /** The 0-based CSV row of the innermost Loop over CSV the step ran in. */
  row?: number;
  nodeId: string;
  nodeType: FlowNodeType;
  label: string;
  status: FlowStepStatus;
  /** The output the flow left by. Missing when the step was cancelled. */
  output?: FlowOutput;
  /** The node the flow went to next; null when the output had no wire. */
  nextNodeId?: string | null;
  startedAt: string;
  durationMs: number;
  varsBefore: Vars;
  varsAfter: Vars;
  notes: string[];
  /** Run steps: every try, in order. */
  attempts?: Attempt[];
  /** Run steps: the full suite or case report of the last try. */
  child?: TestRun;
  /** If steps: the condition as checked. */
  check?: Check;
  /** Loop over CSV steps: how each row that ran ended, in order. */
  rowOutcomes?: RowOutcome[];
  /** Loop over CSV steps with captures: the columns as they were when the loop ran. */
  capture?: { columns: CaptureColumn[] };
  /** Steps inside a loop row: how that row ended (the innermost loop's row). */
  rowResult?: RowResult;
  rowReason?: string;
}

/**
 * How a flow run is saved while it goes on. A step is saved when it starts, marked `unfinished`, and again when it ends.
 * The cases of a Run suite step and the rows of a Loop come one by one between the two; flowRunStore.ts puts them together.
 */
export type SavedStep = FlowStep & {
  unfinished?: true;
  /** The try whose cases belong to the step. When set, they are saved beside it and not in its `child`. */
  casesOfTry?: number;
};
/** One finished case of a Run suite step. `n` is its place in the try. */
export interface SavedCase {
  part: "case";
  step: number;
  attempt: number;
  n: number;
  result: CaseResult;
}
/** One finished row of a Loop step, and the steps that carry its result. */
export interface SavedRow {
  part: "row";
  step: number;
  outcome: RowOutcome;
  tagged: number[];
}
export type FlowPart = SavedStep | SavedCase | SavedRow;

/**
 * passed: the flow reached a step with nothing wired after it, and no Run step failed on the way.
 * passed-handled: it got there, but only because a failed Run step had a wire for its failed output.
 * failed: a step failed with nothing wired to its failed output, or the flow could not go on.
 * cancelled: Stop was pressed.
 */
export type FlowRunEnd = "passed" | "passed-handled" | "failed" | "cancelled";

export interface FlowRunSummary extends RunEnvironment, RunCut {
  id: string;
  kind: "flow";
  flowId: string;
  flowName: string;
  /** "manual" for the Run button, or the id of the Schedule step that started the run. */
  trigger: string;
  /** For scheduled runs: the schedule as text, such as "Daily at 09:00". */
  triggerLabel?: string;
  startedAt: string;
  finishedAt: string;
  end: FlowRunEnd;
  /** Why the flow failed or stopped, when it did. */
  endReason?: string;
  steps: number;
  /** Run steps that passed and failed (a failure followed by its failed wire still counts). */
  passedSteps: number;
  failedSteps: number;
}

export interface FlowRun extends FlowRunSummary {
  /** The flow as it was when the run started. */
  flow: Flow;
  stepList: FlowStep[];
  /** Flow variables when the run ended. */
  vars: Vars;
  log: { at: string; message: string }[];
}
