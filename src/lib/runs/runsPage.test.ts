import { describe, expect, it } from "vitest";
import { DEFAULT_BATCH_OPTIONS } from "../batch";
import { newRequest } from "../defaults";
import type { Environment } from "../environments";
import type { Flow, FlowRun, FlowStep } from "../flows/types";
import type { LibraryState } from "../library/libraryStore";
import { buildRun } from "../run";
import type { RunEntry } from "../run";
import { compareAnyRuns, extractCompareItems } from "../runCompare";
import { scriptValues } from "../scriptValues";
import { SECRET_MASK } from "../secrets";
import { toolSessions } from "../tools/session";
import { newSuite } from "../testing/suites";
import { buildTestRun } from "../testing/testRun";
import type { CaseResult, SavedSuite, TestCase } from "../testing/types";
import type { CallResult, LookupRecord, Tool } from "../tools/types";
import type { HistoryEntry, RequestDef, SendOutcome } from "../types";
import { extractFailure, runResultSentence, runSubjectSubtitle } from "./cause";
import { changesSinceLastPassed, liveItemNote } from "./changes";
import { buildRunExports } from "./export";
import { summarize, type RunHead, type RunItem, type RunSummary, type StoredRun } from "./record";
import { planRerun } from "./rerun";
import type { SavedRun } from "./runStore";

const T0 = "2026-12-25T12:00:00.000Z";
const T1 = "2026-12-26T12:00:00.000Z";

function storedOf(head: RunHead, items: RunItem[], extraSummary: Partial<RunSummary> = {}): SavedRun {
  const summary: RunSummary = { ...summarize(head, items), ...extraSummary };
  const run: StoredRun = {
    id: summary.id,
    summary,
    startedAt: summary.startedAt,
    bytes: 100,
    headBytes: 50,
    nextSeq: 2,
    savedAt: summary.startedAt,
    keptFrom: summary.startedAt,
    maskedAt: 1,
  };
  return { run, head, items };
}

const okOutcome = (url: string, status = 200, body = '{"ok":true}', ms = 25): SendOutcome => ({
  ok: true,
  request: { method: "GET", url, headers: [], body: "" },
  sentAt: T1,
  response: { status, statusText: status === 200 ? "OK" : "Not Found", headers: [["content-type", "application/json"]], body, sizeBytes: body.length, durationMs: ms },
});

const reqDef = (id = "r1", url = "https://api.test/people/{{id}}"): RequestDef => ({
  ...newRequest(),
  id,
  name: "Get person",
  method: "GET",
  url,
});

const makeSend = (id: string, status: number | null, at: string, env: RunSummary["environment"], extra: Partial<HistoryEntry> = {}): SavedRun => {
  const def = reqDef("r1", "https://api.test/people");
  const entry: HistoryEntry = {
    id,
    method: "GET",
    url: "https://api.test/people",
    status,
    durationMs: 35,
    sentAt: at,
    def,
    response: status === null ? undefined : { status, statusText: status === 200 ? "OK" : "Not Found", headers: [["content-type", "application/json"]], body: status === 200 ? '{"ok":true}' : '{"error":"missing"}', sizeBytes: 19, durationMs: 35 },
    ...(status === null ? { error: "Connection refused" } : {}),
    ...extra,
  };
  return storedOf({ kind: "send", entry }, [], { environment: env });
};

const makeCsv = (id: string, failedRow: boolean, at: string, env: RunSummary["environment"], withheld?: string[]): SavedRun => {
  const def = reqDef("r1");
  const r = buildRun({
    id,
    request: def,
    csvName: "people.csv",
    csvId: "csv-1",
    columns: ["id", "apiKey"],
    totalRows: 2,
    options: DEFAULT_BATCH_OPTIONS,
    startedAt: at,
    finishedAt: new Date(Date.parse(at) + 400).toISOString(),
    end: "completed",
    results: [
      { index: 0, vars: { id: "1", apiKey: "k1" }, outcome: okOutcome("https://api.test/people/1", 200), failed: false },
      { index: 1, vars: { id: "2", apiKey: "k2" }, outcome: okOutcome("https://api.test/people/2", failedRow ? 404 : 200, failedRow ? '{"error":"not found"}' : '{"ok":true}', 93), failed: failedRow },
    ],
    missingPlaceholders: [],
    environmentName: env.environmentName,
  });
  const items = r.entries.map((e, i) => (i === 1 && withheld ? { ...e, withheld } : e));
  const { entries: _e, ...headRun } = r;
  return storedOf({ kind: "csv", run: headRun }, items, { environment: env });
};

const makeSuiteRun = (id: string, failed: boolean, at: string, env: RunSummary["environment"]): SavedRun => {
  const tc: TestCase = {
    id: "c1",
    name: "List people",
    enabled: true,
    request: reqDef("r1", "https://api.test/people"),
    sourceRequestId: "r1",
    preScript: "",
    postScript: "",
    assertions: [{ id: "a1", enabled: true, source: "status", property: "", op: "eq", expected: "200" }],
  };
  const suite = { ...newSuite("Smoke"), id: "s1", cases: [tc] };
  const result: CaseResult = {
    iteration: 0,
    rowIndex: null,
    repeatIndex: 0,
    caseId: "c1",
    caseName: "List people",
    caseIndex: 0,
    vars: { name: "Ada" },
    outcome: okOutcome("https://api.test/people", failed ? 500 : 200, failed ? '{"err":"down"}' : "[]", 42),
    checks: [{ source: "assertion", name: "status is 200", passed: !failed, message: failed ? "got 500" : undefined }],
    passed: !failed,
    notes: [],
    startedAt: at,
    durationMs: 42,
  };
  const run = buildTestRun({ id, suite, columns: [], iterations: 1, startedAt: at, finishedAt: at, end: "completed", results: [result], environmentName: env.environmentName });
  const { results: _r, ...headRun } = run;
  return storedOf({ kind: "suite", run: headRun }, [result], { environment: env });
};

const makeFlowRun = (id: string, failed: boolean, at: string, env: RunSummary["environment"]): SavedRun => {
  const flow: Flow = {
    id: "f1",
    name: "Nightly",
    description: "",
    nodes: [
      { id: "start", type: "start", position: { x: 0, y: 0 } },
      { id: "step1", type: "run-request", position: { x: 200, y: 0 }, requestId: "r1", retry: { times: 0, delayMs: 0 } },
    ],
    edges: [{ id: "e1", source: "start", sourceHandle: "next", target: "step1" }],
  };
  const step0: FlowStep = { index: 0, nodeId: "start", nodeType: "start", label: "Start", status: "done", startedAt: at, durationMs: 1, varsBefore: {}, varsAfter: {}, notes: [] };
  const step1: FlowStep = {
    index: 1,
    nodeId: "step1",
    nodeType: "run-request",
    label: "Get person",
    status: failed ? "failed" : "passed",
    startedAt: at,
    durationMs: 55,
    varsBefore: { id: "7" },
    varsAfter: { id: "7" },
    notes: failed ? ["HTTP 503"] : [],
    attempts: [{ startedAt: at, passed: !failed, durationMs: 55, reason: failed ? "HTTP 503" : undefined }],
  };
  const run: FlowRun = {
    id,
    kind: "flow",
    flowId: "f1",
    flowName: "Nightly",
    trigger: "manual",
    startedAt: at,
    finishedAt: at,
    end: failed ? "failed" : "passed",
    endReason: failed ? "Get person failed" : undefined,
    steps: 2,
    passedSteps: failed ? 0 : 1,
    failedSteps: failed ? 1 : 0,
    flow,
    vars: {},
    log: [],
    stepList: [step0, step1],
    environmentName: env.environmentName,
  };
  const { stepList: _s, ...headRun } = run;
  return storedOf({ kind: "flow", run: headRun }, [step0, step1], { environment: env });
};

const makeLookupRun = (id: string, failed: boolean, at: string, env: RunSummary["environment"], withheld?: string[]): SavedRun => {
  const tool: Tool = {
    id: "t1",
    name: "Subscriber 360",
    description: "",
    inputs: [{ kind: "text", name: "subscriber", label: "Subscriber" }],
    calls: [{ id: "call1", name: "Profile", requestId: "r1", mappings: {}, write: false }],
    blocks: [{ id: "b1", type: "fields", title: "Profile", callId: "call1", fields: [{ path: "$.name", label: "Name", format: "text" }], row: 0, span: 6 }],
    settings: { environment: { kind: "follow" }, runOnOpen: false, keepHistory: true },
  };
  const call: CallResult = {
    callId: "call1",
    name: "Profile",
    state: "done",
    status: failed ? 500 : 200,
    durationMs: 41,
    sentAt: at,
    request: { method: "GET", url: "https://api.test/people/42" },
    response: { status: failed ? 500 : 200, statusText: failed ? "Error" : "OK", headers: [["content-type", "application/json"]], body: failed ? '{"error":"boom"}' : '{"name":"Ada"}', sizeBytes: 15, durationMs: 41 },
  };
  const record: LookupRecord = {
    id,
    toolId: "t1",
    toolName: "Subscriber 360",
    environmentId: env.environmentId ?? null,
    environmentName: env.environmentName,
    startedAt: at,
    inputs: { subscriber: "42" },
    results: [call],
    stopped: false,
  };
  const { results: _res, ...headRec } = record;
  return storedOf({ kind: "lookup", run: { ...headRec, ...(withheld ? { withheld } : {}) }, tool }, [call], { environment: env });
};

const sampleEnv: Environment = {
  id: "env-sample",
  name: "Sample",
  vars: [
    { id: "v1", key: "baseUrl", value: "https://api.test", enabled: true },
    { id: "v2", key: "apiKey", value: "top-secret-token", enabled: true, secret: true },
  ],
};
const prodEnv: Environment = {
  id: "env-prod",
  name: "Production",
  isProduction: true,
  vars: [{ id: "v1", key: "baseUrl", value: "https://prod.test", enabled: true }],
};

const emptyLib = (): LibraryState => ({
  projects: [{ id: "p", name: "My project" }],
  collections: [{ id: "col1", name: "People", items: [{ kind: "request", id: "r1", request: reqDef("r1"), examples: [] }] }],
  suites: [
    {
      ...newSuite("Smoke"),
      id: "s1",
      cases: [
        {
          id: "c1",
          name: "List people",
          enabled: true,
          preScript: "",
          postScript: "",
          request: { kind: "linked", requestId: "r1", overrides: { url: "https://api.test/people" } },
          assertions: [{ id: "a1", enabled: true, source: "status", property: "", op: "eq", expected: "200" }],
        },
      ],
    } as SavedSuite,
  ],
  flows: [
    {
      id: "f1",
      name: "Nightly",
      description: "",
      nodes: [
        { id: "start", type: "start", position: { x: 0, y: 0 } },
        { id: "step1", type: "run-request", position: { x: 200, y: 0 }, requestId: "r1", retry: { times: 0, delayMs: 0 } },
      ],
      edges: [{ id: "e1", source: "start", sourceHandle: "next", target: "step1" }],
    },
  ],
  tools: [
    {
      id: "t1",
      name: "Subscriber 360",
      description: "",
      inputs: [{ kind: "text", name: "subscriber", label: "Subscriber" }],
      calls: [{ id: "call1", name: "Profile", requestId: "r1", mappings: {}, write: false }],
      blocks: [],
      settings: { environment: { kind: "follow" }, runOnOpen: false, keepHistory: true },
    },
  ],
});

describe("cause.ts", () => {
  const env = { environmentId: "env-sample", environmentName: "Sample", values: { baseUrl: "https://api.test" }, withheld: ["apiKey"] };

  it("does not call the values of a suite case row values", () => {
    const saved = makeSuiteRun("su-values", true, T1, env);
    const [item] = saved.items as CaseResult[];
    const withVars = { ...saved, items: [{ ...item, vars: { baseUrl: "https://api.test" } }] };
    expect(extractFailure(withVars)).toMatchObject({ valuesLabel: "Values" });
  });

  it("extracts the first failure with sent, values and answer for all five kinds", () => {
    expect(extractFailure(makeSend("s1", 404, T1, env))).toMatchObject({ headline: "Returned 404", sent: "GET /people", answer: '{"error":"missing"}' });
    expect(extractFailure(makeCsv("c1", true, T1, env, ["apiKey"]))).toMatchObject({
      headline: "Row 2 returned 404",
      sent: "GET /people/2",
      valuesLabel: "Row values",
      values: expect.arrayContaining([{ key: "id", value: "2" }, { key: "apiKey", value: "not kept", withheld: true }]),
      answer: '{"error":"not found"}',
    });
    expect(extractFailure(makeSuiteRun("t1", true, T1, env))).toMatchObject({
      headline: "List people: status is 200",
      sent: "GET /people",
      check: "status is 200 (got 500)",
      answer: '{"err":"down"}',
    });
    expect(extractFailure(makeFlowRun("f1", true, T1, env))).toMatchObject({
      headline: "Get person failed",
      answer: "HTTP 503",
    });
    expect(extractFailure(makeLookupRun("l1", true, T1, env))).toMatchObject({
      headline: "Profile returned 500",
      sent: "GET /people/42",
      valuesLabel: "Inputs",
      values: [{ key: "subscriber", value: "42" }],
      answer: '{"error":"boom"}',
    });
  });

  it("formats result sentences and subtitles", () => {
    const csvFail = makeCsv("c1", true, T1, env);
    expect(runResultSentence(csvFail.run.summary)).toBe("1 of 2 rows passed");
    expect(runSubjectSubtitle(csvFail.run.summary)).toBe("people.csv, 2 rows");
    expect(runResultSentence(makeCsv("c2", false, T1, env).run.summary)).toBe("All 2 rows passed");
  });
});

describe("changes.ts", () => {
  const prevEnv = { environmentId: "env-sample", environmentName: "Sample", values: { baseUrl: "https://old.test" }, withheld: ["apiKey"] };
  const nextEnv = { environmentId: "env-sample", environmentName: "Sample", values: { baseUrl: "https://new.test" }, withheld: ["apiKey"] };

  it("says 'It has not passed in the last 30 days.' when there is no earlier passed run", () => {
    const report = changesSinceLastPassed(makeCsv("c1", true, T1, nextEnv), null, new Date(T1));
    expect(report.hasPassedBefore).toBe(false);
    expect(report.headline).toBe("It has not passed in the last 30 days.");
  });

  it("describes a passed run without an earlier pass as its first pass", () => {
    const report = changesSinceLastPassed(makeCsv("c1", false, T1, nextEnv), null, new Date(T1));
    expect(report.headline).toBe("This is its first pass in the last 30 days.");
  });

  it("reports variable value diffs as old → new and withheld variables as not kept, so not compared", () => {
    const prev = makeCsv("c0", false, T0, prevEnv);
    const cur = makeCsv("c1", true, T1, nextEnv);
    const report = changesSinceLastPassed(cur, prev, new Date(T1));
    expect(report.hasPassedBefore).toBe(true);
    const vars = report.rows.find((r) => r.label === "Variables")!;
    expect(vars.lines).toContain("baseUrl changed: https://old.test → https://new.test");
    expect(vars.lines).toContain("apiKey: not kept, so not compared");
  });

  it("compares a saved suite run with the live linked suite through resolveSuite", () => {
    const lib = emptyLib();
    const run = makeSuiteRun("sr1", true, T1, nextEnv);
    // Live suite matches initially.
    expect(liveItemNote(run, lib)).toBeUndefined();
    // Change the linked saved request's headers -> resolveSuite picks it up!
    const colItem = lib.collections[0].items[0];
    if (colItem.kind === "request") {
      colItem.request = { ...colItem.request, headers: [{ id: "h1", key: "X-Test", value: "1", enabled: true }] };
    }
    expect(liveItemNote(run, lib)).toContain("suite changed since this run");
  });
});

describe("rerun.ts", () => {
  const env = { environmentId: "env-sample", environmentName: "Sample", values: { baseUrl: "https://api.test" }, withheld: [] };

  it("never sends a withheld CSV column when missing from the live environment, naming row and column", () => {
    const csv = makeCsv("c1", true, T1, env, ["secretCol"]);
    const plan = planRerun(csv, emptyLib(), [sampleEnv], sampleEnv.id);
    expect(plan.canRun).toBe(false);
    expect(plan.disabledReason).toContain("Row 2");
    expect(plan.disabledReason).toContain("secretCol");
  });

  it.each([
    ["withheld", { vars: { id: "2" }, withheld: ["apiKey"] }],
    ["masked, from an older version", { vars: { id: "2", apiKey: SECRET_MASK } }],
    ["part of it masked", { vars: { id: "2", apiKey: `x-${SECRET_MASK}` } }],
    ["left out without a word", { vars: { id: "2" } }],
  ])("never takes the value of a CSV row from the environment: %s", (_, row) => {
    const csv = makeCsv("c1", true, T1, env);
    const [first, second] = csv.items as RunEntry[];
    const plan = planRerun({ ...csv, items: [first, { ...second, ...row }] }, emptyLib(), [sampleEnv], sampleEnv.id);
    expect(plan.canRun).toBe(false);
    expect(plan.buildJob).toBeUndefined();
    expect(plan.disabledReason).toBe("Row 2 is not sent: the value of apiKey was not kept (a secret, or a column that is not saved). Send it from the sheet, where the value still is or can be typed.");
  });

  it("does not name a sheet when the request of the run is gone", () => {
    const plan = planRerun(makeCsv("c1", true, T1, env, ["apiKey"]), { ...emptyLib(), collections: [] }, [sampleEnv], sampleEnv.id);
    expect(plan.disabledReason).toMatch(/^Row 2 is not sent: the value of apiKey was not kept/);
    expect(plan.disabledReason).not.toContain("sheet");
  });

  it("refuses a deleted flow or suite when something it reaches is missing, and uses saved copy when intact", () => {
    const lib = emptyLib();
    lib.flows = [];
    const flowRun = makeFlowRun("f1", true, T1, env);
    // Request r1 still exists -> saved copy is runnable with a note.
    const okPlan = planRerun(flowRun, lib, [sampleEnv], sampleEnv.id);
    expect(okPlan.canRun).toBe(true);
    expect(okPlan.note).toContain("saved copy");
    // Delete request r1 -> now unreachable -> disabled with reason!
    lib.collections[0].items = [];
    const badPlan = planRerun(flowRun, lib, [sampleEnv], sampleEnv.id);
    expect(badPlan.canRun).toBe(false);
    expect(badPlan.disabledReason).toContain("was deleted");
  });

  it("refuses a deleted run whose saved definition had a secret masked out", () => {
    const lib = emptyLib();
    lib.collections[0].items = [];
    const send = makeSend("s1", 500, T1, env);
    send.run.summary.definitionMasked = true;
    const plan = planRerun(send, lib, [sampleEnv], sampleEnv.id);
    expect(plan.canRun).toBe(false);
    expect(plan.disabledReason).toContain("secret was masked");
  });

  it("is off for a CSV run whose request has a variable that neither a column nor the environment fills", () => {
    const lib = emptyLib();
    lib.collections[0].items = [{ kind: "request", id: "r1", request: reqDef("r1", "https://api.test/people/{{id}}?t={{tok}}"), examples: [] }];
    const plan = planRerun(makeCsv("c1", true, T1, env), lib, [sampleEnv], sampleEnv.id);
    expect(plan.canRun).toBe(false);
    expect(plan.disabledReason).toContain("{{tok}} has no value");
  });

  it("fills a name from what scripts have set, over the environment, but never with a mask", () => {
    const lib = emptyLib();
    lib.collections[0].items = [{ kind: "request", id: "r1", request: reqDef("r1", "https://api.test/people?t={{tok}}"), examples: [] }];
    const plan = (vars: Environment["vars"] = []) => planRerun(makeSend("s1", 200, T1, env), lib, [{ ...sampleEnv, vars: [...sampleEnv.vars, ...vars] }], sampleEnv.id);
    const tok = (value: string) => [{ id: "t", key: "tok", value, enabled: true }];
    expect(plan().canRun).toBe(false);
    expect(plan(tok(SECRET_MASK)).canRun).toBe(false);
    const undo = scriptValues.change({ op: "set", name: "tok", value: "scripted" });
    expect(plan().canRun).toBe(true);
    expect(plan(tok(SECRET_MASK)).canRun).toBe(true);
    scriptValues.change({ op: "set", name: "tok", value: SECRET_MASK });
    expect(plan(tok("environment")).canRun).toBe(false);
    undo();
    expect(plan(tok("environment")).canRun).toBe(true);
  });

  it("sends your own row again with what was typed in it, never with the environment's value", () => {
    const lib = emptyLib();
    lib.collections[0].items = [{ kind: "request", id: "r1", request: reqDef("r1", "https://api.test/people?t={{tok}}"), examples: [] }];
    const withTok = { ...sampleEnv, vars: [...sampleEnv.vars, { id: "t", key: "tok", value: "default", enabled: true }] };
    const plan = (extra: Partial<HistoryEntry> = {}, environment: Environment = withTok) => planRerun(makeSend("s1", 200, T1, env, extra), lib, [environment], sampleEnv.id);
    expect(plan({ inputs: { tok: "typed" } })).toMatchObject({ canRun: true, target: { url: "https://api.test/people?t=typed" } });
    expect(plan({ inputs: { tok: "" } })).toMatchObject({ canRun: true, target: { url: "https://api.test/people?t=" } });
    expect(plan({ inputs: { tok: "typed" } }, sampleEnv).canRun).toBe(true);
    // Older sends say nothing about it, and read as before.
    expect(plan()).toMatchObject({ canRun: true, target: { url: "https://api.test/people?t=default" } });
    expect(plan({}, sampleEnv).disabledReason).toContain("{{tok}} has no value");
    const lost = plan({ inputs: {}, withheld: ["tok"] });
    expect(lost).toMatchObject({ canRun: false, disabledReason: expect.stringContaining("The value of tok in your own row was not kept") });
    expect(plan({ inputs: { tok: SECRET_MASK, note: SECRET_MASK } }).disabledReason).toContain("The values of tok, note in your own row were not kept");
  });

  it("keeps the production environment on the plan so startRun asks first", () => {
    const prodSummaryEnv = { environmentId: "env-prod", environmentName: "Production", values: {} };
    // With no item in the collection the saved copy is sent, which has no variable without a value.
    const lib = emptyLib();
    lib.collections[0].items = [];
    const plan = planRerun(makeSend("s1", 200, T1, prodSummaryEnv), lib, [sampleEnv, prodEnv], sampleEnv.id);
    expect(plan.canRun).toBe(true);
    expect(plan.env?.isProduction).toBe(true);
  });

  it("names the withheld lookup input and tells the user to type it in the tool", () => {
    const lookup = makeLookupRun("l1", true, T1, env, ["token"]);
    const plan = planRerun(lookup, emptyLib(), [sampleEnv], sampleEnv.id);
    expect(plan.canRun).toBe(false);
    expect(plan.disabledReason).toBe("The value of token in this lookup was not kept (it was a secret). Type it again in the tool and look up there.");
  });

  it("never fills withheld or masked lookup inputs from the environment", () => {
    const lookup = makeLookupRun("l1", true, T1, env, ["token"]);
    if (lookup.head.kind !== "lookup") throw new Error("Expected a lookup");
    lookup.head.run.inputs.subscriber = SECRET_MASK;
    const withInputs = {
      ...sampleEnv,
      vars: [
        ...sampleEnv.vars,
        { id: "token", key: "token", value: "default-token", enabled: true },
        { id: "subscriber", key: "subscriber", value: "default-subscriber", enabled: true },
      ],
    };
    const plan = planRerun(lookup, emptyLib(), [withInputs], sampleEnv.id);
    expect(plan.canRun).toBe(false);
    expect(plan.buildJob).toBeUndefined();
    expect(plan.disabledReason).toBe("The values of token, subscriber in this lookup were not kept (they were secrets). Type them again in the tool and look up there.");
  });

  it("Point 4: Look up again does not overwrite what the user typed in Tools when building the job", () => {
    const lookup = makeLookupRun("l-typed", true, T1, env);
    const session = toolSessions.get("t1");
    session.setInput("subscriber", "typed-in-tools");
    const plan = planRerun(lookup, emptyLib(), [sampleEnv], sampleEnv.id);
    expect(plan.canRun).toBe(true);
    plan.buildJob!();
    expect(session.getState().inputs.subscriber).toBe("typed-in-tools");
  });

  it("Point 5: CSV re-run label and askWhat report only the rows that will be sent", () => {
    const base = makeCsv("c-partial", true, T1, env);
    // 3 rows: row 0 passed, row 1 failed and its value was not kept, though the environment has one, row 2 failed
    const e0 = (base.items as RunEntry[])[0];
    const e1: RunEntry = { ...(base.items as RunEntry[])[1], index: 1, failed: true, vars: { id: "2" }, withheld: ["apiKey"] };
    const e2: RunEntry = { ...(base.items as RunEntry[])[1], index: 2, failed: true, vars: { id: "3", apiKey: "k3" } };
    const saved: SavedRun = { ...base, items: [e0, e1, e2] };
    const plan = planRerun(saved, emptyLib(), [sampleEnv], sampleEnv.id);
    expect(plan.canRun).toBe(true);
    expect(plan.label).toBe("Run 1 failed row");
    expect(plan.askWhat).toBe("Run 1 failed row");
    expect(plan.secondary?.label).toBe("Run 2 of 3 rows");
    expect(plan.secondary?.askWhat).toBe("Run 2 requests");
    expect(plan.note).toMatch(/^Row 2 is not sent: the value of apiKey was not kept/);

    const five = [1, 2, 3, 4, 5].map((index) => ({ ...e1, index }));
    expect(planRerun({ ...base, items: [e0, ...five, { ...e2, index: 6 }] }, emptyLib(), [sampleEnv], sampleEnv.id).note).toContain("5 rows are not sent, because values were not kept (secrets, or columns that are not saved): row 2 (apiKey), row 3 (apiKey), row 4 (apiKey) and 2 more.");
  });
});

describe("export.ts", () => {
  const env = { environmentId: "env-sample", environmentName: "Sample", values: {} };
  const secret = "export-mask-secret-9481";

  const withFlowCapture = (saved: SavedRun): SavedRun => {
    const loopStep: FlowStep = {
      index: 2,
      nodeId: "loop1",
      nodeType: "loop",
      label: "Loop people",
      status: "done",
      startedAt: T1,
      durationMs: 30,
      varsBefore: {},
      varsAfter: {},
      notes: [],
      capture: { columns: [{ ruleId: "cap1", label: "Token", path: "$.token" }] },
      rowOutcomes: [{ row: 0, result: "passed", durationMs: 30, captures: [{ status: "ok", value: secret }] }],
    };
    return { ...saved, items: [...saved.items, loopStep] };
  };

  it("builds exports for every kind and masks secrets present in each fixture", async () => {
    const lib = emptyLib();
    const sendBase = makeSend("s1", 200, T1, env);
    if (sendBase.head.kind !== "send") throw new Error("expected send");
    const send: SavedRun = {
      ...sendBase,
      head: {
        kind: "send",
        entry: {
          ...sendBase.head.entry,
          def: { ...sendBase.head.entry.def, headers: [{ id: "h1", key: "X-Custom-Token", value: secret, enabled: true }] },
          response: { ...sendBase.head.entry.response!, body: `{"echo":"${secret}"}` },
        },
      },
    };

    const csvBase = makeCsv("c1", false, T1, env);
    const csvItems = (csvBase.items as RunEntry[]).map((e, i) =>
      i === 0 ? { ...e, vars: { ...e.vars, apiKey: secret }, outcome: okOutcome("https://api.test/people/1", 200, `{"echo":"${secret}"}`) } : e,
    );
    const csv: SavedRun = { ...csvBase, items: csvItems };

    const suiteBase = makeSuiteRun("t1", false, T1, env);
    const suiteItems = (suiteBase.items as CaseResult[]).map((r) => ({ ...r, outcome: okOutcome("https://api.test/people", 200, `{"echo":"${secret}"}`, 42) }));
    const suite: SavedRun = { ...suiteBase, items: suiteItems };

    const flowBase = makeFlowRun("f1", false, T1, env);
    const flowItems = (flowBase.items as FlowStep[]).map((s) => (s.index === 1 ? { ...s, notes: [`echo ${secret}`], varsAfter: { id: "7", tok: secret } } : s));
    const flow = withFlowCapture({ ...flowBase, items: flowItems });

    const lookupBase = makeLookupRun("l1", false, T1, env);
    const lookupItems = (lookupBase.items as CallResult[]).map((c) => ({ ...c, response: { ...c.response!, body: `{"name":"${secret}"}` } }));
    const lookup: SavedRun = { ...lookupBase, items: lookupItems };
    const lookupTool = lookupBase.head.kind === "lookup" ? lookupBase.head.tool : undefined;
    const lookupLib: LibraryState = lookupTool ? { ...lib, tools: [lookupTool] } : lib;

    const expectedOptions: Record<string, string[]> = {
      send: ["send-curl-bash", "send-curl-cmd", "send-body", "send-copy-curl"],
      csv: ["csv-html", "csv-csv"],
      suite: ["suite-html", "suite-csv"],
      flow: ["flow-html", "flow-csv", "flow-captures"],
      lookup: ["lookup-html"],
    };

    for (const saved of [send, csv, suite, flow, lookup]) {
      const targetLib = saved.head.kind === "lookup" ? lookupLib : lib;
      const maskedOpts = buildRunExports(saved, targetLib, [secret]);
      const unmaskedOpts = buildRunExports(saved, targetLib, []);
      expect(maskedOpts.map((o) => o.id)).toEqual(expectedOptions[saved.head.kind]);
      for (let i = 0; i < maskedOpts.length; i++) {
        const option = maskedOpts[i];
        expect(option.disabled).toBeFalsy();
        const unmasked = await unmaskedOpts[i].run();
        expect(unmasked.content, `${option.id} fixture must contain the secret before masking`).toContain(secret);
        const masked = await option.run();
        expect(masked.content.length).toBeGreaterThan(0);
        expect(masked.content, `${option.id} must not leak the secret`).not.toContain(secret);
        expect(masked.content, `${option.id} must show SECRET_MASK`).toContain(SECRET_MASK);
      }
    }
  });
});

describe("runCompare.ts generalized compareAnyRuns", () => {
  const env = { environmentId: "env-sample", environmentName: "Sample", values: {} };

  it("uses the plan-traces section 7 keys and detects regressions across all five kinds", () => {
    const sendDiff = compareAnyRuns(makeSend("a", 200, T0, env), makeSend("b", 500, T1, env));
    expect(sendDiff.changes[0]).toMatchObject({ key: "send", regression: true });

    const csvDiff = compareAnyRuns(makeCsv("a", false, T0, env), makeCsv("b", true, T1, env));
    expect(csvDiff.changes[0]).toMatchObject({ key: "1", regression: true });

    const suiteDiff = compareAnyRuns(makeSuiteRun("a", false, T0, env), makeSuiteRun("b", true, T1, env));
    expect(suiteDiff.changes[0]).toMatchObject({ key: "each:c1:0", regression: true });

    const flowDiff = compareAnyRuns(makeFlowRun("a", false, T0, env), makeFlowRun("b", true, T1, env));
    expect(flowDiff.changes[0]).toMatchObject({ key: "step1::0", regression: true });

    const lookupDiff = compareAnyRuns(makeLookupRun("a", false, T0, env), makeLookupRun("b", true, T1, env));
    expect(lookupDiff.changes[0]).toMatchObject({ key: "call1", regression: true });
  });

  it("keys per-item lookup calls by callId and item index", () => {
    const base = makeLookupRun("l1", false, T0, env);
    (base.items[0] as CallResult).each = [
      { index: 0, key: "Item A", state: "done", status: 200, durationMs: 10 },
      { index: 1, key: "Item B", state: "done", status: 500, durationMs: 12 },
    ];
    expect(extractCompareItems(base).map((i) => i.key)).toEqual(["call1:0", "call1:1"]);
  });

  it("compares masked runs without treating matching SECRET_MASK values as changes and still detects regressions", () => {
    const rawSecret = "made-up-compare-secret-42";
    const base = makeCsv("a", false, T0, env);
    const curSame = makeCsv("b", false, T1, env);
    const maskItems = (items: RunItem[]) =>
      (items as RunEntry[]).map((e) => ({
        ...e,
        vars: { ...e.vars, apiKey: SECRET_MASK },
        outcome: e.outcome.ok ? { ...e.outcome, response: { ...e.outcome.response, body: `{"token":"${SECRET_MASK}"}` } } : e.outcome,
      }));
    const sameDiff = compareAnyRuns({ ...base, items: maskItems(base.items) }, { ...curSame, items: maskItems(curSame.items) });
    expect(sameDiff.compared).toBe(2);
    expect(sameDiff.unchanged).toBe(2);
    expect(sameDiff.changes).toEqual([]);
    expect(sameDiff.counts).toEqual({ regressions: 0, fixes: 0, slower: 0, onlyBase: 0, onlyCurrent: 0 });
    expect(sameDiff.warnings).toEqual([]);

    const curFail = makeCsv("c", true, T1, env);
    const failDiff = compareAnyRuns({ ...base, items: maskItems(base.items) }, { ...curFail, items: maskItems(curFail.items) });
    expect(failDiff.changes).toHaveLength(1);
    expect(failDiff.changes[0]).toMatchObject({ key: "1", baseStatus: "200", currentStatus: "404", regression: true, kind: "regression" });
    expect(failDiff.counts).toEqual({ regressions: 1, fixes: 0, slower: 0, onlyBase: 0, onlyCurrent: 0 });
    expect(JSON.stringify(failDiff)).not.toContain(rawSecret);
  });

  it("Point 6: Suite compare keys by caseId and iteration (not caseIndex), keeping setup and teardown separate by phase", () => {
    const base = makeSuiteRun("s-base", false, T0, env);
    const cur = makeSuiteRun("s-cur", false, T1, env);
    const bItem = (base.items as CaseResult[])[0];
    const cItem = (cur.items as CaseResult[])[0];
    base.items = [
      { ...bItem, caseId: "setup-1", caseName: "Setup", caseIndex: 0, phase: "before", iteration: 0 },
      { ...bItem, caseId: "c1", caseName: "Check 1", caseIndex: 0, phase: undefined, iteration: 0 },
      { ...bItem, caseId: "setup-1", caseName: "Teardown", caseIndex: 0, phase: "after", iteration: 0 },
    ];
    cur.items = [
      { ...cItem, caseId: "setup-1", caseName: "Setup", caseIndex: 0, phase: "before", iteration: 0 },
      { ...cItem, caseId: "c-new", caseName: "Inserted", caseIndex: 0, phase: undefined, iteration: 0 },
      { ...cItem, caseId: "c1", caseName: "Check 1", caseIndex: 1, phase: undefined, iteration: 0 },
      { ...cItem, caseId: "setup-1", caseName: "Teardown", caseIndex: 0, phase: "after", iteration: 0 },
    ];
    const diff = compareAnyRuns(base, cur);
    expect(diff.changes.map((c) => ({ key: c.key, kind: c.kind }))).toEqual([{ key: "each:c-new:0", kind: "new" }]);
    expect(diff.compared).toBe(3);
  });
});

describe("re-running a saved CSV run", () => {
  const def: RequestDef = { ...newRequest(), id: "r1", name: "Get person", url: "https://api.test/{{id}}" };
  const saved = (totalRows: number, capture?: boolean) => {
    const sent = { ok: true as const, request: { method: "GET" as const, url: "https://api.test/1", headers: [] as [string, string][], body: "" }, sentAt: T1, response: { status: 200, statusText: "OK", headers: [] as [string, string][], body: "{}", durationMs: 1, sizeBytes: 2 } };
    const run = buildRun({ id: "c", request: def, csvName: "p.csv", columns: ["id"], totalRows, options: DEFAULT_BATCH_OPTIONS, startedAt: T1, finishedAt: T1, end: totalRows > 1 ? "cancelled" : "completed", results: [{ index: 0, vars: { id: "1" }, outcome: sent, failed: false, sent: true }], missingPlaceholders: [], captureRules: capture ? [{ id: "k", label: "Name", path: "$.name" }] : [] });
    const { entries, ...head } = run;
    return storedOf({ kind: "csv", run: head }, entries);
  };
  const lib: LibraryState = { collections: [{ id: "c", name: "C", items: [{ kind: "request", id: "r1", request: def, examples: [] }] }], suites: [], flows: [], tools: [] } as unknown as LibraryState;

  it("says how many rows go when a stopped run saved only some", () => {
    const plan = planRerun(saved(10), lib, [], null);
    expect(plan.label).toBe("Run 1 of 10 rows");
    expect(plan.askWhat).toBe("Run 1 request");
  });

  it("captures the same columns again", () => {
    const job = planRerun(saved(1, true), lib, [], null).buildJob!();
    expect((job.view as { rules: unknown }).rules).toEqual([{ id: "k", label: "Name", path: "$.name" }]);
  });
});

describe("exporting a send as cURL", () => {
  it("has what was typed in your own row, and a placeholder for what was not kept", async () => {
    const def = reqDef("r1", "https://api.test/{{id}}?t={{tok}}");
    const entry = { id: "s", method: "GET", url: def.url, def, status: 200, sentAt: T1, inputs: { id: "typed" }, withheld: ["tok"] } as HistoryEntry;
    const saved = storedOf({ kind: "send", entry }, [], { environment: { environmentId: "e", environmentName: "E", values: { id: "default", tok: "default" } } });
    const { content } = await buildRunExports(saved, emptyLib(), []).find((o) => o.id === "send-curl-bash")!.run();
    expect(content).toContain("/typed?");
    expect(content).not.toContain("default");
  });

  it("does not carry a secret password inside the Basic header", async () => {
    const secret = "made up secret 9";
    const def = { ...newRequest(), url: "https://api.test/a", auth: { type: "basic", username: "u", password: secret } } as RequestDef;
    const entry = { id: "s", method: "GET", url: def.url, def, status: 200, sentAt: T1 } as HistoryEntry;
    for (const option of buildRunExports(storedOf({ kind: "send", entry }, []), emptyLib(), [secret])) {
      if (option.disabled) continue;
      const { content } = await option.run();
      expect(content).not.toContain(btoa(`u:${secret}`));
    }
  });

  it("masks a plain secret in a cURL export header, not only inside a Basic header", async () => {
    const secret = "plain-header-secret-7319";
    const def = {
      ...newRequest(),
      url: "https://api.test/a",
      headers: [{ id: "h1", key: "X-Custom-Auth", value: `Token ${secret}`, enabled: true }],
    } as RequestDef;
    const entry = { id: "s", method: "GET", url: def.url, def, status: 200, sentAt: T1 } as HistoryEntry;
    const saved = storedOf({ kind: "send", entry }, []);
    for (const id of ["send-curl-bash", "send-curl-cmd", "send-copy-curl"]) {
      const { content } = await buildRunExports(saved, emptyLib(), [secret]).find((o) => o.id === id)!.run();
      expect(content, `${id} must not contain plain secret`).not.toContain(secret);
      expect(content, `${id} must mask plain secret`).toContain(SECRET_MASK);
    }
  });
});
