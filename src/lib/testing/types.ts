import type { AuthConfig, HttpMethod, KeyValue, RequestDef, SendOutcome } from "../types";
import type { Vars } from "../template";

/** Where an assertion reads its value from. */
export type AssertionSource = "status" | "time" | "size" | "header" | "body" | "json";

export const ASSERTION_OPS = [
  "eq",
  "neq",
  "lt",
  "lte",
  "gt",
  "gte",
  "contains",
  "notContains",
  "exists",
  "notExists",
  "matches",
  "isType",
] as const;
export type AssertionOp = (typeof ASSERTION_OPS)[number];

/** A no-code check on the response. `expected` may contain {{placeholders}}. */
export interface Assertion {
  id: string;
  enabled: boolean;
  source: AssertionSource;
  /** Header name for "header", JSON path for "json" (e.g. $.data.items[0].id). Unused otherwise. */
  property: string;
  op: AssertionOp;
  expected: string;
}

/** Try a case or Run step again when it fails: up to `times` more tries, waiting `delayMs` before each. */
export interface RetrySettings {
  times: number;
  delayMs: number;
}

export const NO_RETRY: RetrySettings = { times: 0, delayMs: 1000 };

/** One try of a case or Run step. */
export interface Attempt {
  passed: boolean;
  startedAt: string;
  durationMs: number;
  /** The first failed check, or why it could not run. */
  reason?: string;
}

/** When a case runs: once per iteration (CSV row / repeat), once before all of them, or once after all of them. */
export type CaseRuns = "each" | "before" | "after";

/** A case with its whole request, as the runner, reports and editors take it. `SavedCase` is what is stored. */
export interface TestCase {
  id: string;
  name: string;
  enabled: boolean;
  request: RequestDef;
  /** The saved request (or example) the case follows, if any. */
  sourceRequestId?: string;
  /** Why the case cannot be sent. It keeps its place in the suite and fails with this reason. */
  blocked?: string;
  /** JavaScript run before the request is sent. */
  preScript: string;
  /** JavaScript run after the response arrives. */
  postScript: string;
  assertions: Assertion[];
  /** Missing (suites saved before this) means "each". */
  runs?: CaseRuns;
  /** Tries again when the case fails. Missing means no retry. */
  retry?: RetrySettings;
}

/** The body fields make sense only together, so they are one part. */
export type RequestBodyPart = Pick<RequestDef, "bodyMode" | "body" | "formBody" | "graphqlVariables" | "graphqlOperationName" | "graphqlErrorsFail">;

/** A missing part follows the saved request. A present part replaces it whole. */
export interface RequestOverrides {
  method?: HttpMethod;
  url?: string;
  params?: KeyValue[];
  headers?: KeyValue[];
  body?: RequestBodyPart;
  auth?: AuthConfig;
  scripts?: { pre: string; post: string };
  noCertificate?: boolean;
}

/** `requestId` can name an example. The case then follows the example, not the request it belongs to. */
export type CaseRequest = { kind: "linked"; requestId: string; overrides: RequestOverrides } | { kind: "own"; request: RequestDef };

export type SavedCase = Omit<TestCase, "request" | "sourceRequestId" | "blocked"> & { request: CaseRequest };

/**
 * sequential: every case of every iteration, one at a time, in order.
 * parallel-iterations: iterations (CSV rows / repeats) run at the same time; cases inside each run in order and share variables.
 * parallel-cases: iterations run one after another; the cases inside each run at the same time.
 */
export type RunMode = "sequential" | "parallel-iterations" | "parallel-cases";

export interface SuiteRunOptions {
  mode: RunMode;
  /** Upper limit on requests in flight for the parallel modes. */
  concurrency: number;
  /** Pause before each case after the first, per worker. */
  delayMs: number;
  /** How many times to go through the data (or through the suite once, with no CSV). */
  repeat: number;
  /** Stop starting new cases after the first failed case. */
  stopOnFailure: boolean;
  /** A 4xx/5xx response fails the case, unless the case has its own status assertion. */
  httpErrorsFail: boolean;
  /** Scripts that run longer than this are stopped and fail the case. */
  scriptTimeoutMs: number;
}

export const DEFAULT_SUITE_OPTIONS: SuiteRunOptions = {
  mode: "sequential",
  concurrency: 5,
  delayMs: 0,
  repeat: 1,
  stopOnFailure: false,
  httpErrorsFail: true,
  scriptTimeoutMs: 5000,
};

export interface TestSuite {
  id: string;
  /** The project it lives in. The library store sees to it that every saved item has one that exists. */
  projectId?: string;
  name: string;
  description: string;
  cases: TestCase[];
  options: SuiteRunOptions;
  /** CSV data saved with the suite. Each row runs the whole suite once. */
  data?: SuiteData;
}

export type SavedSuite = Omit<TestSuite, "cases"> & { cases: SavedCase[] };

export interface SuiteData {
  name: string;
  text: string;
}

/** One pass/fail check: an assertion row or an rr.test() call in a script. */
export interface Check {
  name: string;
  passed: boolean;
  /** Why it failed, or what was seen. */
  message?: string;
  source: "assertion" | "pre-script" | "post-script" | "status";
}

/** One change a script made to the script variables. */
export type VarChange = { op: "set"; name: string; value: string } | { op: "unset"; name: string };

export interface ScriptOutput {
  tests: { name: string; passed: boolean; error?: string }[];
  logs: string[];
  /** Run variables after the script finished. */
  vars: Vars;
  /** Set only when the context asked for it. Never saved: sendWithScripts removes it. */
  changes?: VarChange[];
  /** Set when the script threw, timed out or was stopped. */
  error?: string;
  /** The user pressed Stop before the script finished, so `error` is not the script's fault. */
  stopped?: true;
  durationMs: number;
}

export interface CaseResult {
  /** 0-based iteration number across repeats and CSV rows. */
  iteration: number;
  /** 0-based CSV data row, or null when the suite has no CSV. */
  rowIndex: number | null;
  repeatIndex: number;
  caseId: string;
  caseName: string;
  /** Position of the case in the suite. */
  caseIndex: number;
  /** Set for a setup ("before") or teardown ("after") case, which runs once per run and has no CSV row. */
  phase?: "before" | "after";
  /** One entry per try, when the case has retries and needed more than one try. */
  attempts?: Attempt[];
  /** Variables the request was prepared with (environment, CSV row and run variables combined). */
  vars: Vars;
  /** Missing when the request was not sent (for example the pre-script failed). */
  outcome?: SendOutcome;
  preScript?: ScriptOutput;
  postScript?: ScriptOutput;
  checks: Check[];
  passed: boolean;
  notes: string[];
  startedAt: string;
  durationMs: number;
}

export type SuiteRunEnd = "completed" | "cancelled" | "stopped-on-failure";
