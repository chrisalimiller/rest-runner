import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { DEFAULT_BATCH_OPTIONS } from "../batch";
import { newRequest } from "../defaults";
import type { Environment } from "../environments";
import { newEdge, newFlow, newNode } from "../flows/flows";
import { flowListings } from "../flows/flowRunStore";
import { result } from "../idb";
import { libraryStore, type LibraryState } from "../library/libraryStore";
import type { RunEntry } from "../run";
import { csvListings } from "../runStore";
import { SECRET_MASK } from "../secrets";
import { migrateCase } from "../testing/caseRequest";
import { newSuite, newTestCase } from "../testing/suites";
import { buildTestRun } from "../testing/testRun";
import { suiteListings } from "../testing/testRunStore";
import { installFakeIndexedDb } from "../tools/fakeIndexedDbHelper";
import { lookupListings } from "../tools/lookupStore";
import { newCall, newInput, newTool } from "../tools/tools";
import type { PreparedRequest, RequestDef, SendOutcome } from "../types";
import { readLastPassed } from "./lastPassed";
import { csvRecord, flowRecord, listing, lookupRecord, OWN_STEP, suiteRecord, type RunKind } from "./record";
import { planRerun, type RerunAction } from "./rerun";
import {
  appendPieces, clearRuns, closeRunsForTests, countPinnedRuns, deferDeleteRuns, hasSuiteListings,
  listListings, listPinnedRuns, listRunPage, listRunPageByKind, PENDING_DELETES_KEY, readRun,
  setPinned, trimRuns, type ClearedRuns,
} from "./runStore";
import { PENDING_DELETES, PIECES, RUNS_DB } from "./trim";

const wire = vi.hoisted(() => ({ sent: [] as PreparedRequest[] }));
vi.mock("../http", async (original) => ({
  ...(await original<object>()),
  sendRequest: async (request: PreparedRequest): Promise<SendOutcome> => {
    wire.sent.push(request);
    return {
      ok: true, request, sentAt: new Date().toISOString(),
      response: { status: 200, statusText: "OK", headers: [], body: "{}", durationMs: 1, sizeBytes: 2 },
    };
  },
}));

const DAY = 86_400_000;
const START = Date.UTC(2026, 0, 1);
const KINDS = ["send", "csv", "suite", "flow", "lookup"] as const;
const iso = (time: number) => new Date(time).toISOString();
const request = (path: string): RequestDef => ({ ...newRequest(), id: "request", name: "Request", url: "https://example.test/" + path });

function rng(seed: number) {
  return (bound: number) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return (seed >>> 8) % bound;
  };
}

beforeAll(installFakeIndexedDb);
async function eraseDatabase() {
  await closeRunsForTests();
  await result(indexedDB.deleteDatabase(RUNS_DB));
}
afterEach(async () => {
  await eraseDatabase();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

interface Row {
  id: string;
  kind: RunKind;
  at: number;
  passed: boolean;
  child: boolean;
  slot?: number;
  pinned: boolean;
  state: "running" | "ended" | "broken";
  bytes: number;
}

type Write = Parameters<typeof appendPieces>[0];

const itemId = (base: string, slot = 0) => slot ? `${base}-${slot}` : base;

function fixture(row: Row, def = { ...request("original"), id: itemId("request", row.slot) }, entries: RunEntry[] = []): Write {
  const { id, kind, passed, child } = row;
  const at = iso(row.at);
  const status = passed ? 200 : 500;
  const suite = { ...newSuite("Suite"), id: itemId("suite", row.slot), cases: [{ ...newTestCase(), id: "case", request: def }] };
  const suiteRun = buildTestRun({
    id, suite, columns: [], iterations: 1, startedAt: at, finishedAt: at, end: "completed",
    results: [{
      caseId: "case", caseName: "Case", caseIndex: 0, iteration: 0, rowIndex: null, repeatIndex: 0,
      vars: {}, checks: [], passed, notes: [], startedAt: at, durationMs: 1,
    }],
  });
  switch (kind) {
    case "send":
      return {
        head: { kind, entry: { id, method: "GET", url: def.url, status, sentAt: at, def } },
        items: [],
        listings: () => [listing(id, OWN_STEP, kind, def.id, at)],
      };
    case "csv":
      return {
        ...csvRecord({
          id, requestId: def.id, request: def, requestName: def.name, method: "GET", urlTemplate: def.url,
          csvName: "rows.csv", csvId: "csv", totalRows: entries.length || 1, startedAt: at, finishedAt: at,
          end: "completed", options: DEFAULT_BATCH_OPTIONS, completed: entries.length || 1, passed: passed ? 1 : 0,
          failed: passed ? 0 : 1, entries, columns: ["row"], log: [],
        }),
        listings: csvListings,
      };
    case "suite":
      return { ...suiteRecord(suiteRun), listings: suiteListings };
    case "flow":
      return {
        ...flowRecord({
          id, kind, flowId: itemId("flow", row.slot), flowName: "Flow", trigger: "manual", startedAt: at, finishedAt: at,
          end: passed ? "passed" : "failed", steps: 1, passedSteps: passed ? 1 : 0, failedSteps: passed ? 0 : 1,
          flow: { ...newFlow("Flow"), id: itemId("flow", row.slot) }, vars: {}, log: [],
          stepList: child ? [{
            index: 0, nodeId: "suite-step", nodeType: "run-suite", label: "Suite", status: "done", startedAt: at,
            durationMs: 1, varsBefore: {}, varsAfter: {}, notes: [], child: suiteRun,
          }] : [],
        }),
        listings: flowListings,
      };
    case "lookup":
      return {
        ...lookupRecord({
          id, toolId: itemId("tool", row.slot), toolName: "Tool", startedAt: at, inputs: {}, stopped: false,
          results: [{ callId: "call", name: "Call", state: "done", status, sentAt: at }],
        }),
        listings: lookupListings,
      };
  }
}

const OPS = ["save", "save", "start", "finish", "pin", "unpin", "delete", "delete many", "clear", "undo", "undo", "close", "wait", "trim age", "trim size", "full"] as const;
type Op = typeof OPS[number] | "close full";
interface Action {
  op: Op;
  pick?: number;
  kind?: RunKind;
  passed?: boolean;
  child?: boolean;
  slot?: number;
  ms?: number;
}

interface Notice {
  ids: string[];
  expires: number;
  store: ClearedRuns;
  keepPinned: boolean;
  unpin?: string;
}

type Fault = "ignore pin" | "lose close journal" | "include hidden pass";

function setupStorage() {
  const disk = new Map<string, string>();
  const page = new EventTarget();
  let full = false;
  vi.stubGlobal("window", page);
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => disk.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (full) throw new DOMException("Synthetic full localStorage", "QuotaExceededError");
      disk.set(key, value);
    },
    removeItem: (key: string) => void disk.delete(key),
  });
  return {
    close: async (quota = false) => {
      full = quota;
      page.dispatchEvent(new Event("pagehide"));
      full = false;
      await closeRunsForTests();
    },
  };
}

async function readPendingJournal(): Promise<unknown[]> {
  const db = await result(indexedDB.open(RUNS_DB));
  try {
    return await result(db.transaction(PENDING_DELETES).objectStore(PENDING_DELETES).getAll());
  } finally {
    db.close();
  }
}

async function clearPendingJournal(): Promise<void> {
  const db = await result(indexedDB.open(RUNS_DB));
  try {
    const tx = db.transaction(PENDING_DELETES, "readwrite");
    tx.objectStore(PENDING_DELETES).clear();
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

const pick = <T>(values: T[], n: number) => values.length ? values[n % values.length] : undefined;

async function replay(actions: readonly Action[], fault?: Fault, covered?: Set<string>) {
  await eraseDatabase();
  const storage = setupStorage();
  vi.useFakeTimers({ toFake: ["Date"] });
  let now = START;
  const rows = new Map<string, Row>();
  const notices: Notice[] = [];
  // Used only by the planted fault that keeps showing a comparison after its run disappears.
  const savedComparisons = new Map<string, string>();
  const visible = () => [...rows.values()].filter((row) => !notices.some((notice) => notice.ids.includes(row.id)));
  const remove = ({ ids, keepPinned }: Notice) => {
    for (const id of ids) if (!keepPinned || !rows.get(id)?.pinned) rows.delete(id);
  };
  const trimModel = (budget: number) => {
    const eligible = [...rows.values()].filter((row) => !row.pinned && row.state !== "running").sort((a, b) => a.at - b.at);
    let bytes = eligible.reduce((sum, row) => sum + row.bytes, 0);
    for (const row of eligible) {
      if (row.at >= now - 30 * DAY && bytes <= budget) break;
      rows.delete(row.id);
      bytes -= row.bytes;
    }
  };
  const addNotice = (ids: string[], store: ClearedRuns, keepPinned = false, unpin?: string) => {
    expect([...store.ids].sort(), "notice membership").toEqual([...ids].sort());
    if (ids.length) notices.push({ ids, store, expires: now + 8000, keepPinned, unpin });
  };

  for (const [index, action] of actions.entries()) {
    const { op, pick: n = 0, kind = "suite", passed = true, child = false, slot = 0 } = action;
    const due = action.ms ?? 1;
    now += due;
    vi.setSystemTime(now);
    let expired = false;
    while (notices[0]?.expires <= now) {
      const notice = notices.shift()!;
      if (notice.unpin) await setPinned(notice.unpin, false);
      await notice.store.commit();
      remove(notice);
      covered?.add("expire");
      expired = true;
    }
    const shown = visible();
    const ended = shown.filter((row) => row.state !== "running");
    const selected = pick(ended, n);

    if (op === "save" || op === "start" || op === "finish" || op === "full") {
      const row: Row | undefined = op === "finish"
        ? pick(shown.filter((r) => r.state === "running"), n)
        : { id: `run-${String(index).padStart(3, "0")}`, kind, at: now, passed, child, slot, pinned: false, state: "running", bytes: 0 };
      if (row) {
        const { items, ...record } = fixture(row);
        const write: Write = op === "start" ? { ...record, items: [], state: { at: "running" } } : { ...record, items };
        if (op === "full") {
          const put = IDBObjectStore.prototype.put;
          const spy = vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(function (this: IDBObjectStore, ...args) {
            if (this.name === PIECES) throw new DOMException("Synthetic full disk", "QuotaExceededError");
            return put.apply(this, args);
          });
          try {
            await expect(appendPieces(write)).rejects.toThrow("no room left");
          } finally {
            spy.mockRestore();
          }
          if (ended.some((r) => !r.pinned)) covered?.add("full with victim");
        } else {
          await appendPieces(write);
          row.state = op === "start" ? "running" : "ended";
          // Use measured sizes as inputs to the eviction policy. The byte encoding is outside this model.
          row.bytes = (await readRun(row.id))?.run.bytes ?? row.bytes;
          rows.set(row.id, row);
          if (row.state === "ended") {
            await trimRuns(now);
            trimModel(Infinity);
          }
          covered?.add(`${op}:${row.kind}`);
        }
      }
    } else if ((op === "pin" || op === "unpin") && selected) {
      if (op === "unpin" && selected.pinned && selected.at < now - 30 * DAY) {
        addNotice([selected.id], await deferDeleteRuns([selected.id]), false, selected.id);
        covered?.add("old unpin");
      } else {
        await setPinned(selected.id, op === "pin" && fault !== "ignore pin");
        selected.pinned = op === "pin";
        covered?.add(op);
      }
    } else if (op === "delete" || op === "delete many") {
      const ids = (op === "delete" ? (selected ? [selected] : []) : ended.filter((_, i) => (i + n) % 2 === 0)).map((r) => r.id);
      addNotice(ids, await deferDeleteRuns(ids));
      if (ids.length) covered?.add(op);
    } else if (op === "clear") {
      const ids = ended.filter((row) => !row.pinned).map((row) => row.id);
      addNotice(ids, await clearRuns(), true);
      if (ids.length) covered?.add(op);
    } else if (op === "undo" && notices.length) {
      if (notices.length > 1) {
        covered?.add(n % notices.length === 0 ? "undo oldest" : "undo out of order");
      }
      await notices.splice(n % notices.length, 1)[0].store.undo();
      covered?.add(op);
    } else if (op === "close" || op === "close full") {
      if (notices.length && fault !== "lose close journal") {
        expect((await readPendingJournal()).length, "close journal").toBeGreaterThan(0);
      }
      if (fault === "lose close journal") await clearPendingJournal();
      await storage.close(op === "close full");
      covered?.add(notices.length ? "close during Undo" : "close without Undo");
      if (expired) covered?.add("close after expiry");
      for (const notice of notices.splice(0)) remove(notice);
      for (const row of rows.values()) if (row.state === "running") row.state = "broken";
      await trimRuns(now);
      trimModel(Infinity);
    } else if (op === "trim age" || op === "trim size") {
      const budget = op === "trim size" ? 1500 : 1024 ** 3;
      await trimRuns(now, { ageMs: 30 * DAY, bytes: budget });
      const before = rows.size;
      trimModel(budget);
      if (before !== rows.size) covered?.add(op);
    }

    const expected = visible().sort((a, b) => b.at - a.at || b.id.localeCompare(a.id));
    const page = await listRunPage();
    expect(page.map((run) => run.id), "visible runs").toEqual(expected.map((row) => row.id));
    expect(page.map((run) => run.summary.state.at), "run states").toEqual(expected.map((row) => row.state));
    const pins = expected.filter((row) => row.pinned).map((row) => row.id);
    expect((await listPinnedRuns()).map((run) => run.id), "pinned runs").toEqual(pins);
    expect(await countPinnedRuns(), "pinned count").toBe(pins.length);
    if (op === "close" || op === "close full") {
      expect(localStorage.getItem(PENDING_DELETES_KEY)).toBeNull();
      expect(await readPendingJournal()).toEqual([]);
    }

    for (const kind of KINDS) {
      const ofKind = expected.filter((r) => r.kind === kind);
      expect((await listRunPageByKind(kind)).map((run) => run.id), `visible ${kind} runs`).toEqual(ofKind.map((r) => r.id));
      const target = ofKind[0];
      if (!target) continue;
      const targetRun = page.find((r) => r.id === target.id)!;
      const lastPassed = expected.find((r) => r.slot === target.slot && r.state === "ended" && r.passed && r.at >= now - 30 * DAY &&
        r.at < target.at && (r.kind === kind || (kind === "suite" && r.kind === "flow" && r.child)));
      if (lastPassed) covered?.add(lastPassed.kind === kind ? "previous own pass" : "previous pass from flow");
      const actual = (await readLastPassed(targetRun.summary, now))?.run.id;
      if (actual && fault === "include hidden pass") savedComparisons.set(target.id, actual);
      const shownPass = fault === "include hidden pass" ? savedComparisons.get(target.id) : actual;
      expect(shownPass, `last pass for ${kind}`).toBe(lastPassed?.id);
    }

    const suiteFlows = expected.filter((r) => r.child && r.kind === "flow" && r.state === "ended");
    expect((await listListings("suite")).filter((l) => l.step >= 0).map((l) => l.runId), "suite results inside flows")
      .toEqual(suiteFlows.map((r) => r.id));
    for (const flow of suiteFlows) expect(await hasSuiteListings(flow.id)).toBe(true);
  }
}

function matches(error: unknown, label: string) {
  return error instanceof Error && error.message.startsWith(label);
}

/** Reduce a trace to one where deleting any action stops reproducing the same assertion. */
async function shorten<T>(trace: readonly T[], fails: (candidate: readonly T[]) => Promise<boolean>): Promise<readonly T[]> {
  let current = trace;
  for (let chunk = Math.ceil(current.length / 2); chunk >= 1; chunk = Math.floor(chunk / 2)) {
    for (let i = 0; i < current.length;) {
      const candidate = [...current.slice(0, i), ...current.slice(i + chunk)];
      if (await fails(candidate)) {
        current = candidate;
        i = 0;
      } else i += chunk;
    }
  }
  return current;
}

function traceFor(seed: number): Action[] {
  const draw = rng(seed);
  const actions = Array.from({ length: 96 }, (_, index): Action => {
    const op = index < 6 ? "save" : OPS[draw(OPS.length)];
    const kind = KINDS[index < 6 ? index % KINDS.length : draw(KINDS.length)];
    return {
      op, kind: op === "start" && kind === "send" ? "suite" : kind,
      passed: draw(4) !== 0, child: draw(2) === 0, pick: draw(16), slot: index % 3 === 0 ? 1 : 0,
      ms: op === "wait" ? [7998, 8000, 31 * DAY][draw(3)] : 1,
    };
  });
  if (seed === 1) actions.splice(1, 3, { op: "delete" }, { op: "close", ms: 8000 }, { op: "save", kind: "flow", child: true });
  return actions;
}

it("matches the Runs lists, Undo notices and previous passes after each action and reopening", async () => {
  const covered = new Set<string>();
  for (let seed = 1; seed <= 24; seed++) {
    const trace = traceFor(seed);
    try {
      await replay(trace, undefined, covered);
    } catch (error) {
      const label = (error as Error).message.split(":")[0];
      let output = (error as Error).message;
      const reduced = await shorten(trace, async (candidate) => {
        try {
          await replay(candidate);
          return false;
        } catch (next) {
          if (!matches(next, label)) return false;
          output = (next as Error).message;
          return true;
        }
      });
      throw new Error(`Seed ${seed}, reduced trace ${JSON.stringify(reduced)}\n${output}`, { cause: error });
    }
  }
  expect([...covered]).toEqual(expect.arrayContaining([
    ...KINDS.map((kind) => `save:${kind}`), ...KINDS.slice(1).map((kind) => `finish:${kind}`), "full with victim", "expire", "undo oldest", "undo out of order",
    "delete", "delete many", "clear", "close during Undo", "close without Undo", "close after expiry",
    "old unpin", "trim age", "trim size", "previous own pass", "previous pass from flow",
  ]));
}, 10_000);

function rerunFixture(kind: RunKind, mode: string, n: number) {
  const isCsv = kind === "csv";
  const isLookup = kind === "lookup";
  const template = isCsv || isLookup || mode === "masked environment" ? "/{{row}}" : "";
  const old = request("original" + template);
  const live = request("edited" + template);
  const deleted = mode === "deleted" || mode === "masked copy" || mode === "missing dependency";
  const masked = mode === "masked copy";
  const withhold = mode === "restore" || mode === "missing value" || mode === "masked environment" || mode === "partial";
  const available = mode === "restore" || mode === "masked environment";
  const value = mode === "masked environment" ? `prefix-${SECRET_MASK}` : "restored";
  const badRow = n - 1;
  const rows: RunEntry[] = Array.from({ length: n }, (_, index): RunEntry => ({
    index,
    failed: mode !== "stopped" && mode !== "partial" && index === badRow && n > 1,
    vars: withhold && index === badRow ? (n % 2 ? { row: SECRET_MASK } : {}) : { row: `row${index}` },
    ...(withhold && index === badRow && n % 2 === 0 ? { withheld: ["row"] } : {}),
    notes: [],
    outcome: { ok: false, request: { method: "GET", url: "https://example.test/original", headers: [] }, sentAt: iso(START), error: "Earlier response", durationMs: 1 },
  }));
  const row: Row = { id: "source", kind, at: START, child: false, passed: true, pinned: false, state: "ended", bytes: 0 };
  const write = fixture(row, old, isCsv ? rows : []);
  const input = newInput("row");
  const call = { ...newCall(old.id, "Call"), mappings: { row: { input: input.name } } };
  const tool = { ...newTool("Tool"), id: "tool", inputs: [input], calls: [call] };
  const suite = { ...newSuite("Edited suite"), id: "suite", cases: [{ ...newTestCase(), request: live }] };
  const flow = { ...newFlow("Flow"), id: "flow" };
  const node = { ...newNode("run-request"), type: "run-request" as const, retry: { times: 0, delayMs: 0 }, requestId: old.id };
  const linkedFlow = { ...flow, nodes: [...flow.nodes, node], edges: [newEdge(flow.nodes[0].id, "next", node.id)] };
  const state: LibraryState = {
    projects: [{ id: "project", name: "Project" }],
    collections: mode === "missing dependency" || (deleted && (kind === "send" || isCsv)) ? [] : [{ id: "collection", name: "Collection", items: [
      { id: old.id, kind: "request", request: deleted ? old : live, examples: [] },
    ] }],
    suites: deleted ? [] : [{ ...suite, cases: suite.cases.map((c) => migrateCase(c, () => null)) }],
    flows: deleted ? [] : [linkedFlow],
    tools: deleted ? [] : [tool],
  };
  const environment: Environment = {
    id: "local", name: "Local",
    vars: available ? [{ id: "var", key: "row", value, enabled: true }] : [],
  };

  if (write.head.kind === "send" && masked) write.head.entry.def = request(SECRET_MASK);
  if (write.head.kind === "csv" && masked) write.head.run.request = request(SECRET_MASK);
  if (write.head.kind === "csv" && mode === "stopped") {
    write.head.run.totalRows = n + 2;
    write.head.run.end = "cancelled";
  }
  if (write.head.kind === "suite" && masked) write.head.run.suite.cases[0].request = request(SECRET_MASK);
  if (write.head.kind === "flow") write.head.run.flow = masked ? { ...linkedFlow, description: SECRET_MASK } : linkedFlow;
  if (write.head.kind === "lookup") {
    write.head.tool = masked ? undefined : tool;
    write.head.run.inputs = withhold ? {} : { row: "saved" };
    if (withhold) write.head.run.withheld = ["row"];
  }
  write.environment = { environmentId: environment.id, environmentName: environment.name };
  return { write, state, environment, withhold, deleted, badRow };
}

async function checkRerun(kind: RunKind, mode: string, n: number) {
  const { write, state, environment, withhold, deleted, badRow } = rerunFixture(kind, mode, n);
  libraryStore.update(() => state);
  await appendPieces({ ...write, whole: true });
  const saved = (await readRun("source"))!;
  const plan = planRerun(saved, libraryStore.get(), [environment], environment.id);
  const disabled = mode === "masked copy" || mode === "masked environment" ||
    (mode === "missing dependency" && (kind === "flow" || kind === "lookup")) ||
    // What a row had is never taken from the environment, also when it has a value of that name.
    (kind === "csv" && withhold && mode !== "partial") ||
    (kind === "lookup" && withhold);
  // Each enabled job runs through preparation, scripts/engine and history, with only the HTTP transport replaced.
  const send = async (action: Pick<RerunAction, "buildJob" | "askWhat" | "label">, expected: string[]) => {
    wire.sent = [];
    const job = action.buildJob();
    const controller = new AbortController();
    await job.run({
      id: "replayed", startedAt: new Date(), signal: controller.signal, abort: () => controller.abort(),
      scripts: async () => { throw new Error("Fixture unexpectedly ran a script"); },
      show: () => {}, end: () => {},
    });
    for (const sent of wire.sent) expect(decodeURIComponent(JSON.stringify(sent)), "mask on wire").not.toContain(SECRET_MASK);
    expect(wire.sent.map((sent) => new URL(sent.url).pathname).sort(), "requests sent").toEqual([...expected].sort());
    if (kind === "csv") {
      expect(Number(action.askWhat.match(/\d+/)?.[0]), "confirmation request count").toBe(wire.sent.length);
      const count = action.label.match(/\d+/)?.[0];
      if (count) expect(Number(count), "button row count").toBe(wire.sent.length);
    }
  };
  expect(plan.canRun, `re-run availability (${plan.disabledReason ?? plan.label}) ${JSON.stringify(saved.run.summary.environment)}`).toBe(!disabled);
  if (disabled) {
    expect(plan.disabledReason, "disabled reason").toMatch(/missing|deleted|masked|needs|not kept|no value/i);
    expect(plan.buildJob).toBeUndefined();
    return;
  }
  if (deleted) expect(plan.note, "saved copy notice").toMatch(/saved copy/i);
  const base = deleted ? "/original" : "/edited";
  if (kind === "csv") {
    const paths = Array.from({ length: n }, (_, index) => `${base}/row${index}`);
    await send({ ...plan, buildJob: plan.buildJob! }, mode === "partial" ? paths.slice(0, -1) : mode === "stopped" ? paths : [paths[badRow]]);
    if (n > 1 && mode !== "stopped" && mode !== "partial") {
      expect(plan.secondary, "all rows action").toBeDefined();
      await send(plan.secondary!, paths);
    }
  } else {
    await send({ ...plan, buildJob: plan.buildJob! }, [kind === "lookup" ? base + "/saved" : base]);
  }
}

it("agrees with the wire for seeded re-run plans and names the reason for disabled actions", async () => {
  setupStorage();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(START + DAY);
  const modes = ["edited", "deleted", "masked copy", "missing dependency", "restore", "missing value"] as const;
  const draw = rng(206);
  for (const kind of KINDS) {
    const scenarios = kind === "csv" ? [...modes, "stopped", "partial"] : modes;
    for (const mode of scenarios) for (let trial = 0; trial < 3; trial++) {
      const rows = (mode === "partial" ? 2 : 1) + draw(mode === "partial" ? 3 : 4);
      try {
        await checkRerun(kind, mode, rows);
      } catch (error) {
        throw new Error(`Seed 206, ${kind}, ${mode}, ${rows} rows\n${(error as Error).message}`, { cause: error });
      }
    }
  }
}, 10_000);

it("keeps a pinned run older than 30 days available with no earlier pass to compare", async () => {
  await replay([{ op: "save" }, { op: "pin" }, { op: "close", ms: 30 * DAY + 1 }]);
});

it("keeps a pending delete durable when localStorage cannot be written at close", async () => {
  await replay([{ op: "save" }, { op: "delete" }, { op: "close full" }]);
});

it("Clear after a clock rewind keeps a run saved after Clear on reopening", async () => {
  await replay([{ op: "save" }, { op: "clear" }, { op: "save", ms: -1 }, { op: "close" }]);
});

it.each(KINDS)("%s re-run treats a live replacement containing a mask as missing", async (kind) => {
  setupStorage();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(START + DAY);
  await checkRerun(kind, "masked environment", 1);
});

it("detects three planted regressions and reduces each trace to its necessary actions", async () => {
  const probes: { fault: Fault; label: string; trace: Action[]; minimum: Op[] }[] = [
    { fault: "ignore pin", label: "pinned runs", trace: [{ op: "save" }, { op: "wait" }, { op: "pin" }, { op: "close" }], minimum: ["save", "pin"] },
    { fault: "lose close journal", label: "visible runs", trace: [{ op: "save" }, { op: "wait" }, { op: "delete" }, { op: "close" }], minimum: ["save", "delete", "close"] },
    { fault: "include hidden pass", label: "last pass for suite", trace: [{ op: "save" }, { op: "save" }, { op: "wait" }, { op: "delete" }], minimum: ["save", "save", "delete"] },
  ];
  for (const { fault, label, trace, minimum } of probes) {
    const fails = async (candidate: readonly Action[]) => {
      try {
        await replay(candidate, fault);
        return false;
      } catch (error) {
        if (!matches(error, label)) throw error;
        return true;
      }
    };
    expect(await fails(trace)).toBe(true);
    expect((await shorten(trace, fails)).map((action) => action.op)).toEqual(minimum);
  }
});
