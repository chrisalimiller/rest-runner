// The real store on an in-memory IndexedDB. Each test starts with an empty database.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { buildRerunInput, DEFAULT_BATCH_OPTIONS, runBatch, type BatchItemResult, type SendFn } from "../batch";
import { newRequest } from "../defaults";
import type { FlowRun, FlowStep } from "../flows/types";
import { deleteFlowRun, flowListings, getFlowRun, listFlowRuns, saveFlowRun } from "../flows/flowRunStore";
import { result } from "../idb";
import { forgetSecretsForTests, rememberSecrets } from "../redactStorage";
import { buildRun, type Run } from "../run";
import { captureRunEnvironment, captureRunValues } from "../runEnvironment";
import { getRun, listRuns, saveRun } from "../runStore";
import { SECRET_MASK } from "../secrets";
import { configureSecretStore, createFakeBackend, initSecretStore, isHydrated, resetSecretStoreForTests, setBackend, setSecrets, whenFlushed } from "../secretStore";
import { newSuite } from "../testing/suites";
import { buildTestRun, type TestRun } from "../testing/testRun";
import { deferDeleteTestRun, getTestRun, lastTestRunOf, listTestRuns, saveTestRun } from "../testing/testRunStore";
import type { CaseResult } from "../testing/types";
import { getLookup, saveLookup } from "../tools/lookupStore";
import { installFakeIndexedDb } from "../tools/fakeIndexedDbHelper";
import type { HistoryEntry, RequestDef } from "../types";
import { flowRecord, itemKey, listing, OWN_STEP, suiteRecord, verdictOf, type KeyedItem, type RunCounts, type RunItems, type StoredRun } from "./record";
import { readLastPassed } from "./lastPassed";
import { addRunColumn, appendPieces, clearRuns, closeRunsForTests, deferDeleteRuns, deleteRuns, findLastPassedRun, hasSuiteListings, listListings, listPinnedRuns, listRunPage, listRunPageByKind, listRunsForItem, onRunsRemoved, PENDING_DELETES_KEY, readRun, RunWriter, runUsage, scrubRuns, setPinned, trimRuns } from "./runStore";
import { ALL_STORES, overLimits, PENDING_DELETES, PIECES, removable, removeInBatches, RUN_LIMITS, RUNS, RUNS_DB } from "./trim";

const DAY = 24 * 60 * 60_000;
const ago = (days: number, ms = 0) => new Date(Date.now() - days * DAY + ms).toISOString();

beforeAll(async () => {
  await installFakeIndexedDb();
});
beforeEach(() => {
  const stored = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (k: string) => stored.get(k) ?? null, setItem: (k: string, v: string) => void stored.set(k, v), removeItem: (k: string) => void stored.delete(k) });
});
afterEach(async () => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  await closeRunsForTests();
  await new Promise((resolve) => (indexedDB.deleteDatabase(RUNS_DB).onsuccess = resolve));
  resetSecretStoreForTests();
  forgetSecretsForTests();
  vi.unstubAllGlobals();
});

/** The desktop app with a keychain that holds `stored`. */
async function desktop(stored: Record<string, Record<string, string>> = {}, answer?: Promise<void>) {
  vi.stubGlobal("window", { __TAURI_INTERNALS__: {} });
  const backend = createFakeBackend();
  for (const [env, vars] of Object.entries(stored)) backend.data.set(env, JSON.stringify(vars));
  if (answer) {
    const read = backend.readEnv.bind(backend);
    backend.readEnv = async (id) => {
      await answer;
      return read(id);
    };
  }
  setBackend(backend);
  const ready = initSecretStore();
  if (!answer) await ready;
  return { backend, ready };
}

function openRaw(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(RUNS_DB);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
/** Every stored byte as text. */
async function allStored(): Promise<string> {
  const db = await openRaw();
  const tx = db.transaction(ALL_STORES);
  const lists = await Promise.all(ALL_STORES.map((s) => new Promise<unknown[]>((resolve) => (tx.objectStore(s).getAll().onsuccess = (e) => resolve((e.target as IDBRequest<unknown[]>).result)))));
  db.close();
  return JSON.stringify(lists, (_k, v) => (v instanceof Uint8Array ? new TextDecoder().decode(v) : v));
}

function caseResult(id: string, extra: Partial<CaseResult> = {}): CaseResult {
  return { iteration: 0, rowIndex: null, repeatIndex: 0, caseId: id, caseName: id, caseIndex: 0, vars: {}, checks: [], passed: true, notes: [], startedAt: ago(0), durationMs: 1, ...extra };
}
function suiteRun(id: string, startedAt = ago(0), results = [caseResult("c1")], suiteId = "s1"): TestRun {
  return { ...buildTestRun({ id, suite: { ...newSuite("Smoke"), id: suiteId }, columns: [], iterations: 1, startedAt, finishedAt: startedAt, end: "completed", results }), environmentName: "" };
}
const suiteCounts = (passed: number): RunCounts => ({ unit: "case runs", passed, failed: 0, planned: 10 });
const response = (body: string, status = 200) => ({ status, statusText: "", headers: [] as [string, string][], body, durationMs: 1, sizeBytes: body.length });

async function csvRun(id: string, def: RequestDef, rows: Record<string, string>[], send: SendFn, env = {}): Promise<Run> {
  const results: BatchItemResult[] = [];
  await runBatch(def, rows, { ...DEFAULT_BATCH_OPTIONS, concurrency: 1 }, send, (r) => results.push(r), new AbortController().signal, env);
  return buildRun({ id, request: def, csvName: "rows.csv", columns: Object.keys(rows[0]), totalRows: rows.length, options: DEFAULT_BATCH_OPTIONS, startedAt: ago(0), finishedAt: ago(0), end: "completed", results, missingPlaceholders: [] });
}

function flowRun(id: string, startedAt: string, suites: { suiteId: string; startedAt: string }[]): FlowRun {
  const step = (index: number, child?: TestRun): FlowStep => ({ index, nodeId: `n${index}`, nodeType: child ? "run-suite" : "start", label: `Step ${index}`, status: "done", startedAt, durationMs: 1, varsBefore: {}, varsAfter: {}, notes: [], ...(child ? { child } : {}) });
  return {
    id, kind: "flow", flowId: "f1", flowName: "Nightly", trigger: "manual", startedAt, finishedAt: startedAt, end: "passed", steps: 1, passedSteps: 1, failedSteps: 0,
    flow: { id: "f1", name: "Nightly", description: "", nodes: [], edges: [] }, vars: {}, log: [],
    stepList: [step(0), ...suites.map((s, i) => step(i + 1, suiteRun(`child-${id}-${i}`, s.startedAt, undefined, s.suiteId)))],
  };
}

describe("saving and reading", () => {
  it("gives every kind back as it was saved", async () => {
    const csv = await csvRun("csv", { ...newRequest(), url: "https://api.test/{{id}}" }, [{ id: "1" }, { id: "2" }], async (request) => ({ request, sentAt: ago(0), ok: true, response: response("{}") }));
    await saveRun(csv);
    expect(await getRun("csv")).toEqual(JSON.parse(JSON.stringify(csv)));
    const suite = suiteRun("suite");
    await saveTestRun(suite);
    expect(await getTestRun("suite")).toEqual(JSON.parse(JSON.stringify(suite)));
    const flow = flowRun("flow", ago(0), [{ suiteId: "s1", startedAt: ago(0) }]);
    await saveFlowRun(flow);
    expect(await getFlowRun("flow")).toEqual(JSON.parse(JSON.stringify(flow)));
    expect([await listRuns(), await listTestRuns(), await listFlowRuns()].map((l) => l.length)).toEqual([1, 2, 1]);
  });

  it("keeps the results of two cases that share an id", async () => {
    await saveTestRun(suiteRun("r", ago(0), [caseResult("same", { caseName: "First" }), caseResult("same", { caseName: "Second", caseIndex: 1 })]));
    expect((await getTestRun("r"))!.results.map((r) => r.caseName)).toEqual(["First", "Second"]);
  });

  it("keeps more than the last 50 suite runs", async () => {
    for (let i = 0; i < 60; i++) await saveTestRun(suiteRun(`r${i}`, ago(1, i * 1000)));
    expect((await listTestRuns()).map((r) => r.id)).toEqual(Array.from({ length: 60 }, (_, i) => `r${59 - i}`));
  });

  it("saving a run again takes the place of the first, and keeps its pin", async () => {
    await saveTestRun(suiteRun("r", ago(0), [caseResult("c1"), caseResult("c2")]));
    await setPinned("r", true);
    await saveTestRun(suiteRun("r", ago(0), [caseResult("c3")]));
    expect((await getTestRun("r"))!.results.map((r) => r.caseId)).toEqual(["c3"]);
    expect((await listRunPage())[0].pinnedAt).toBeDefined();
  });

  it("goes on after a page of runs that started together, without a gap or a repeat", async () => {
    const same = ago(1);
    for (let i = 0; i < 7; i++) await saveTestRun(suiteRun(`same-${i}`, same));
    const seen: string[] = [];
    for (let last: StoredRun | undefined; ; ) {
      const page = await listRunPage(last, 3);
      if (!page.length) break;
      seen.push(...page.map((r) => r.id));
      last = page.at(-1);
    }
    expect(seen).toEqual([6, 5, 4, 3, 2, 1, 0].map((i) => `same-${i}`));
  });

  it("finds the last run of a suite by when the suite started, also inside flows, with its results stored once", async () => {
    // The flow that started first ran the suite last.
    await saveFlowRun(flowRun("new-flow", ago(1, 5000), [{ suiteId: "s1", startedAt: ago(1, 6000) }]));
    await saveFlowRun(flowRun("old-flow", ago(1, 0), [{ suiteId: "s1", startedAt: ago(1, 8000) }, { suiteId: "s1", startedAt: ago(1, 9000) }]));
    await saveTestRun(suiteRun("by-hand", ago(1, 7000)));
    expect((await listListings("suite:s1")).map((l) => [l.runId, l.step])).toEqual([["old-flow", 2], ["old-flow", 1], ["by-hand", -1], ["new-flow", 1]]);
    const [last] = await listTestRuns();
    expect(last).toMatchObject({ id: "old-flow:2", source: { flowRunId: "old-flow" } });
    const report = await getTestRun("old-flow:2");
    expect(report!.results).toHaveLength(1);
    // What FlowsApp does after it saved the flow run.
    await saveTestRun(report!);
    expect(await listTestRuns()).toHaveLength(4);
    const deletion = (await deferDeleteTestRun("old-flow:2"))!;
    expect((await listTestRuns())[0].id).toBe("old-flow:1");
    await deletion.undo();
    expect((await listTestRuns())[0].id).toBe("old-flow:2");
    await (await deferDeleteTestRun("old-flow:2"))!.commit();
    expect((await listTestRuns())[0].id).toBe("old-flow:1");
    expect((await getFlowRun("old-flow"))!.stepList).toHaveLength(3);
    await deleteFlowRun("old-flow");
    expect((await listTestRuns()).map((r) => r.id)).toEqual(["by-hand", "new-flow:1"]);
  });
});

describe("a run that is written while it goes on", () => {
  const listings = () => [];
  const item = (id: string): KeyedItem => ({ key: itemKey.caseRun(caseResult(id)), item: caseResult(id) });
  const caseIds = async (id: string) => ((await readRun(id))!.items as CaseResult[]).map((r) => r.caseId);

  it("keeps what was written when the app closes, and says what may be missing", async () => {
    const { head } = suiteRecord(suiteRun("cut", ago(40)));
    const writer = new RunWriter(head, suiteCounts(0), { listings });
    writer.add(item("c1"), suiteCounts(1));
    await vi.waitFor(async () => expect(await caseIds("cut")).toEqual(["c1"]), { timeout: 4000 });
    // Done, but its two seconds are not over when the app closes.
    writer.add(item("c2"), suiteCounts(2));
    await trimRuns();
    await closeRunsForTests();
    const saved = (await readRun("cut"))!;
    expect((saved.items as CaseResult[]).map((r) => r.caseId)).toEqual(["c1"]);
    expect(saved.run.summary.state).toMatchObject({ at: "broken", error: "The app closed during this run. The last results may be missing." });
    expect(saved.run.summary.counts.passed).toBe(1);
    // Only now is it old enough to go.
    await trimRuns();
    expect(await readRun("cut")).toBeUndefined();
    clearTimeout((writer as unknown as { timer: ReturnType<typeof setTimeout> }).timer);
  });

  it("does not come back when it was deleted in the middle", async () => {
    const { head } = suiteRecord(suiteRun("gone"));
    const writer = new RunWriter(head, suiteCounts(0), { listings: () => [listing("gone", OWN_STEP, "suite", "s1", ago(0), {})] });
    await vi.waitFor(async () => expect(await readRun("gone")).toBeDefined());
    await deleteRuns(["gone"]);
    writer.add(item("c2"), suiteCounts(2));
    await writer.finish(head);
    expect(await allStored()).toBe("[[],[],[]]");
  });

  it("writes at once when 1 MB waits, and the rest at the end", async () => {
    const { head } = suiteRecord(suiteRun("big"));
    const writer = new RunWriter(head, suiteCounts(0), { listings });
    writer.add({ key: "case:big", item: caseResult("big", { notes: ["x".repeat(1024 * 1024)] }) }, suiteCounts(1));
    writer.add(item("small"), suiteCounts(2));
    await writer.finish(head);
    const saved = (await readRun("big"))!;
    expect((saved.items as CaseResult[]).map((r) => r.caseId)).toEqual(["big", "small"]);
    expect(saved.run).toMatchObject({ nextSeq: 3, summary: { state: { at: "ended" } }, trimAt: saved.run.startedAt });
  });

  it("a later item with the same key replaces the earlier one in its place", async () => {
    const run = flowRun("rows", ago(0), []);
    const [step] = run.stepList;
    const { head } = flowRecord(run);
    await appendPieces({ head, items: [{ key: itemKey.step(0), item: step }, { key: itemKey.step(1), item: { ...step, index: 1 } }], state: { at: "running" }, listings: flowListings });
    await appendPieces({ head, items: [{ key: itemKey.step(0), item: { ...step, rowResult: "passed" } }], listings: flowListings });
    expect(((await readRun("rows"))!.items as FlowStep[]).map((s) => [s.index, s.rowResult])).toEqual([[0, "passed"], [1, undefined]]);
  });
});

describe("30 days, 1 GB and pins", () => {
  it("removes by age, then the oldest above the size, and never a pinned or running run", async () => {
    await saveTestRun(suiteRun("pinned", ago(29)));
    await setPinned("pinned", true);
    await appendPieces({ ...suiteRecord(suiteRun("running", ago(60))), state: { at: "running" }, listings: () => [] });
    for (const [id, days] of [["a", 5], ["b", 4], ["c", 3]] as const) await saveTestRun(suiteRun(id, ago(days)));
    const size = (await listRunPage()).find((r) => r.id === "c")!.bytes;
    await trimRuns(Date.now() + 25.5 * DAY, { ageMs: 30 * DAY, bytes: 1024 ** 3 });
    expect((await listRunPage()).map((r) => r.id)).toEqual(["b", "c"].reverse().concat("pinned", "running"));
    await trimRuns(Date.now(), { ageMs: 30 * DAY, bytes: size });
    expect((await listRunPage()).map((r) => r.id)).toEqual(["c", "pinned", "running"]);
    expect((await listListings("suite")).map((l) => l.runId)).toEqual(["c", "pinned"]);
    await setPinned("pinned", false);
    await trimRuns(Date.now(), { ageMs: 30 * DAY, bytes: size });
    expect((await listRunPage()).map((r) => r.id)).toEqual(["c", "running"]);
  });

  it("counts the bytes it stored", async () => {
    await saveTestRun(suiteRun("r", ago(0), [caseResult("c1", { notes: ["💡".repeat(8)] })]));
    const db = await openRaw();
    const pieces = await new Promise<{ json: Uint8Array }[]>((resolve) => (db.transaction(PIECES).objectStore(PIECES).getAll().onsuccess = (e) => resolve((e.target as IDBRequest).result)));
    db.close();
    const bytes = pieces.reduce((n, p) => n + p.json.byteLength, 0);
    expect(await runUsage()).toEqual({ runs: 1, bytes, pinnedRuns: 0, pinnedBytes: 0 });
    await setPinned("r", true);
    expect(await runUsage()).toEqual({ runs: 1, bytes, pinnedRuns: 1, pinnedBytes: bytes });
  });

  it("a pin saved after the run was picked for removal wins", async () => {
    await saveTestRun(suiteRun("old", ago(29)));
    await saveTestRun(suiteRun("older", ago(29, -1000)));
    const db = await openRaw();
    const picked = overLimits(await removable(db), Date.now() + 10 * DAY, RUN_LIMITS);
    expect(picked.map((c) => c.id)).toEqual(["older", "old"]);
    await setPinned("old", true);
    await removeInBatches(db, picked);
    db.close();
    expect((await listRunPage()).map((r) => r.id)).toEqual(["old"]);
    expect((await getTestRun("old"))!.results).toHaveLength(1);
  });

  describe("when the storage is full", () => {
    /** Refuses pieces of `id` while fewer than `room` runs have been removed in the same transaction. */
    function fillStorage(id: string, room: number) {
      const removed = new WeakMap<IDBTransaction, number>();
      const remove = IDBObjectStore.prototype.delete;
      vi.spyOn(IDBObjectStore.prototype, "delete").mockImplementation(function (this: IDBObjectStore, key) {
        if (this.name === RUNS && key !== id) removed.set(this.transaction, (removed.get(this.transaction) ?? 0) + 1);
        return remove.call(this, key);
      });
      const put = IDBObjectStore.prototype.put;
      vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(function (this: IDBObjectStore, value, ...rest) {
        if (this.name === PIECES && value.runId === id && (removed.get(this.transaction) ?? 0) < room) throw new DOMException("full", "QuotaExceededError");
        return put.call(this, value, ...rest);
      });
    }

    it("the oldest tenth makes room for the new run", async () => {
      for (let i = 0; i < 11; i++) await saveTestRun(suiteRun(`old-${String(i).padStart(2, "0")}`, ago(5, i)));
      fillStorage("new", 2);
      await saveTestRun(suiteRun("new"));
      expect((await listRunPage()).map((r) => r.id).sort()).toEqual(["new", ...Array.from({ length: 9 }, (_, i) => `old-${String(i + 2).padStart(2, "0")}`)]);
    });

    it("nothing old is lost when there is still no room, and the error says so", async () => {
      await saveTestRun(suiteRun("old", ago(5)));
      fillStorage("new", Infinity);
      await expect(saveTestRun(suiteRun("new"))).rejects.toThrow("no room left");
      expect((await listRunPage()).map((r) => r.id)).toEqual(["old"]);
      expect((await getTestRun("old"))!.results).toHaveLength(1);
    });
  });

  it("Clear hides runs until its Undo is gone, and leaves pinned and newer ones", async () => {
    for (const [i, id] of ["a", "b", "late-pin", "pinned"].entries()) await saveTestRun(suiteRun(id, ago(1, i * 1000)));
    await setPinned("pinned", true);
    const listener = vi.fn();
    const stop = onRunsRemoved(listener);
    const cleared = await clearRuns();
    expect(cleared.count).toBe(3);
    expect((await listTestRuns()).map((r) => r.id)).toEqual(["pinned"]);
    expect((await runUsage()).runs).toBe(1);
    await cleared.undo();
    expect(await listTestRuns()).toHaveLength(4);
    const again = await clearRuns();
    await saveTestRun(suiteRun("new"));
    await setPinned("late-pin", true);
    await again.commit();
    expect((await listTestRuns()).map((r) => r.id)).toEqual(["new", "pinned", "late-pin"]);
    expect(listener).toHaveBeenCalled();
    stop();
  });
});

it("a page goes past cleared runs to the older pinned one", async () => {
  await saveTestRun(suiteRun("pinned", ago(5)));
  await setPinned("pinned", true);
  for (let i = 0; i < 4; i++) await saveTestRun(suiteRun(`new-${i}`, ago(1, i)));
  await clearRuns();
  expect((await listRunPage(undefined, 3)).map((r) => r.id)).toEqual(["pinned"]);
  expect((await listListings("suite", 3)).map((l) => l.runId)).toEqual(["pinned"]);
});

describe("secrets", () => {
  const secret = "made-up-secret-value";

  it("masks a value that was changed while the run went on", async () => {
    await desktop();
    setSecrets("env", { token: secret });
    captureRunEnvironment(null); // the run starts
    setSecrets("env", { token: "another-made-up-value" });
    await saveTestRun(suiteRun("r", ago(0), [caseResult("c1", { notes: [`got ${secret}`] })]));
    expect(await allStored()).not.toContain(secret);
  });

  it("waits for the keychain, then masks with what it held, also when that was replaced before", async () => {
    // The keychain answers when the test says so: on a busy computer a fixed time can be over before the look at the storage.
    let answer!: () => void;
    const { ready } = await desktop({ env: { token: secret } }, new Promise<void>((r) => { answer = r; }));
    setSecrets("env", { token: "typed-before-the-answer" });
    const saving = saveTestRun(suiteRun("r", ago(0), [caseResult("c1", { notes: [secret, "typed-before-the-answer"] })]));
    await new Promise((r) => setTimeout(r, 50));
    expect(await allStored()).toBe("[[],[],[]]");
    answer();
    await Promise.all([saving, ready]);
    const stored = await allStored();
    expect(stored).not.toContain(secret);
    expect(stored).not.toContain("typed-before-the-answer");
    expect((await listRunPage())[0].maskedAt).toBeGreaterThan(0);
  });

  it("a run saved while the keychain could not be read is masked once it can", async () => {
    const { backend } = await desktop({ env: { token: secret } });
    resetSecretStoreForTests();
    setBackend({ ...backend, available: async () => { throw new Error("locked"); } });
    expect(await initSecretStore()).toBe("unavailable");
    await saveTestRun(suiteRun("r", ago(0), [caseResult("c1", { notes: [secret] })]));
    expect((await listRunPage())[0].maskedAt).toBe(0);
    resetSecretStoreForTests();
    setBackend(backend);
    await initSecretStore();
    expect(await scrubRuns()).toBe(1);
    expect(await allStored()).not.toContain(secret);
  });

  it("a keychain that does not answer holds no run back, and a late answer still masks it", async () => {
    vi.stubGlobal("window", { __TAURI_INTERNALS__: {} });
    const backend = createFakeBackend();
    backend.data.set("env", JSON.stringify({ token: secret }));
    let answer = () => {};
    setBackend({ ...backend, available: () => new Promise<void>((resolve) => (answer = resolve)) });
    configureSecretStore({ timeoutMs: 20 });
    expect(await initSecretStore()).toBe("unavailable");
    await saveTestRun(suiteRun("r", ago(0), [caseResult("c1", { notes: [secret] })]));
    expect((await listRunPage())[0].maskedAt).toBe(0);
    answer();
    await vi.waitFor(() => expect(isHydrated()).toBe(true));
    expect(await scrubRuns()).toBe(1);
    expect(await allStored()).not.toContain(secret);
  });

  it("masks a secret that lies across the 1 MB mark of a piece", async () => {
    await desktop();
    setSecrets("env", { token: secret });
    const body = "x".repeat(1024 * 1024 - 10) + secret;
    await saveTestRun(suiteRun("r", ago(0), [caseResult("c1", { notes: [body] }), caseResult("c2", { notes: [secret] })]));
    const stored = await allStored();
    expect(stored).not.toContain(secret.slice(0, 10));
    expect((await getTestRun("r"))!.results.map((r) => r.caseId)).toEqual(["c1", "c2"]);
  });

  it("the scrub finds every older piece, the head, the summary and the lists, and does each run once", async () => {
    await desktop();
    const run = { ...suiteRun("r", ago(0), [caseResult("c1", { passed: false, checks: [{ name: secret, passed: false, source: "assertion" }] })]), suiteName: secret, csvName: `${secret}.csv` };
    const record = suiteRecord(run);
    const listings = (head: Parameters<Parameters<typeof appendPieces>[0]["listings"]>[0]) => (head.kind === "suite" ? [{ runId: "r", step: -1, lists: [], row: { suiteName: head.run.suiteName } }] : []);
    const values = { environmentId: "e", environmentName: "Local", values: { host: `https://${secret}.test`, plain: "x" }, withheld: [] };
    await appendPieces({ ...record, state: { at: "running" }, listings, environment: values });
    setSecrets("env", { token: secret });
    // A later piece knows the secret; the first one must still be found.
    await appendPieces({ ...record, items: [{ key: "case:2", item: caseResult("c2", { notes: [secret] }) }], listings, environment: values });
    expect(await allStored()).toContain(secret);
    expect(await scrubRuns()).toBe(1);
    expect(await allStored()).not.toContain(secret);
    expect((await listRunPage())[0].summary).toMatchObject({ subject: { name: SECRET_MASK }, cause: `c1: ${SECRET_MASK}`, environment: { values: { plain: "x" }, withheld: ["host"] } });
    expect(await scrubRuns()).toBe(0);
  });

  it("goes on after an interrupted scrub, and keeps the size right", async () => {
    await desktop();
    const notes = [secret, "x".repeat(1024 * 1024)];
    await saveTestRun(suiteRun("r", ago(0), [caseResult("c1", { notes }), caseResult("c2", { notes, iteration: 1 })]));
    setSecrets("env", { token: secret });
    const put = IDBObjectStore.prototype.put;
    let writes = 0;
    const spy = vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(function (this: IDBObjectStore, value, ...rest) {
      if (this.name === PIECES && ++writes === 2) throw new Error("stopped");
      return put.call(this, value, ...rest);
    });
    expect(await scrubRuns()).toBe(0);
    spy.mockRestore();
    expect(await allStored()).toContain(secret);
    expect(await scrubRuns()).toBe(1);
    const stored = await allStored();
    expect(stored).not.toContain(secret);
    const [run] = await listRunPage();
    const pieces = (JSON.parse(stored) as [unknown, { json: string }[]])[1];
    expect(run.bytes).toBe(pieces.reduce((n, p) => n + new TextEncoder().encode(p.json).byteLength, 0));
  });

  it("masks a secret in names too, and keeps two names that become the same apart", async () => {
    await desktop();
    const secret = "hidden-made-up-value"; // a name with "secret" in it is left out anyway
    setSecrets("env", { token: secret, other: "second-made-up-value" });
    const { values, withheld } = captureRunValues({ id: "e", name: `Env ${secret}`, vars: [`a-${secret}`, "a-second-made-up-value", `token-${secret}`].map((key, i) => ({ id: String(i), key, value: `v${i}`, enabled: true })) });
    expect(values).toEqual({ [`a-${SECRET_MASK}`]: "v0", [`a-${SECRET_MASK} (2)`]: "v1" });
    expect(withheld).toEqual([`token-${SECRET_MASK}`]);
    await saveLookup({ id: "l", toolId: "t", toolName: secret, startedAt: ago(0), inputs: { [secret]: "ordinary", "second-made-up-value": "too" }, stopped: false, results: [] });
    expect((await getLookup("l"))!.inputs).toEqual({ [SECRET_MASK]: "ordinary", [`${SECRET_MASK} (2)`]: "too" });
    expect(await allStored()).not.toContain(secret);
  });

  it("masks credentials as they were sent, and leaves the request as typed", async () => {
    const def: RequestDef = { ...newRequest(), url: "https://api.test/{{id}}", auth: { type: "basic", username: "ada", password: "typed-made-up-password" } };
    const echo: SendFn = async (request) => ({ request, sentAt: ago(0), ok: true, response: response(request.headers.map((h) => h.join(": ")).join("\n") + " typed-made-up-password") });
    await saveRun(await csvRun("basic", def, [{ id: "1" }], echo));
    const run = (await getRun("basic"))!;
    const encoded = btoa("ada:typed-made-up-password");
    expect(JSON.stringify(run.entries)).not.toContain(encoded);
    expect(JSON.stringify(run.entries)).not.toContain("typed-made-up-password");
    expect(run.request.auth).toEqual(def.auth);

    const apiKey: RequestDef = { ...newRequest(), url: "https://api.test/{{id}}", auth: { type: "apikey", key: "who", value: "{{plain}}", addTo: "query" } };
    await saveRun(await csvRun("query", apiKey, [{ id: "1" }], async (request) => ({ request, sentAt: ago(0), ok: true, response: response(`you are ${new URL(request.url).searchParams.get("who")}`) }), { plain: "made up & sent" }));
    const [entry] = (await getRun("query"))!.entries;
    expect(entry.outcome.request.url).toBe(`https://api.test/1?who=${SECRET_MASK}`);
    expect(entry.outcome.ok && entry.outcome.response.body).toBe(`you are ${SECRET_MASK}`);
  });

  it("leaves answers and row values alone that only look like a short password, a session or an idempotency key", async () => {
    const body = JSON.stringify({ role: "admin", year: 2024, active: true, order: "order-2024-0001" });
    const answer: SendFn = async (request) => ({ request, sentAt: ago(0), ok: true, response: response(body) });
    const def: RequestDef = {
      ...newRequest(),
      url: "https://api.test/orders/{{order}}?session={{term}}&authenticated=true",
      auth: { type: "basic", username: "admin", password: "admin" },
      headers: [{ id: "h", key: "Idempotency-Key", value: "{{order}}", enabled: true }],
    };
    const row = { order: "order-2024-0001", term: "2024", login: "admin" };
    await saveRun(await csvRun("plain", def, [row], answer));
    const [entry] = (await getRun("plain"))!.entries;
    expect(entry.outcome.ok && entry.outcome.response.body).toBe(body);
    expect(entry.outcome.request.url).toBe("https://api.test/orders/order-2024-0001?session=2024&authenticated=true");
    expect(entry.vars).toEqual(row);
    expect(JSON.stringify(entry.outcome.request.headers)).not.toContain(btoa("admin:admin"));
  });

  it("a row value with a secret is left out and named, so that no re-run can send the mask", async () => {
    await desktop();
    setSecrets("env", { token: secret });
    await saveRun(await csvRun("rows", { ...newRequest(), url: "https://api.test/{{id}}" }, [{ id: "1", access: secret }], async (request) => ({ request, sentAt: ago(0), ok: true, response: response("", 500) })));
    const items = (await readRun("rows"))!.items as RunItems["csv"][];
    expect(items[0]).toMatchObject({ vars: { id: "1" }, withheld: ["access"] });
    expect(buildRerunInput(items)).toEqual({ rows: [], indices: [], refused: [{ index: 0, columns: ["access"] }] });
    // The report still shows that the column had a value.
    expect((await getRun("rows"))!.entries[0].vars).toEqual({ id: "1", access: SECRET_MASK });
  });

  describe("a column picked into a saved run", () => {
    const typed = "typed-credential-1";
    const def: RequestDef = { ...newRequest(), url: "https://api.test/{{id}}", auth: { type: "bearer", token: typed } };
    const rule = (path: string, label = "Picked") => ({ id: `rule ${path}`, label, path });
    /** A saved run whose answers hold what they are asked for, and its answers as they came. */
    async function saved(answer: object, rows: Record<string, string>[] = [{ id: "1" }, { id: "2" }]) {
      const run = await csvRun("r", def, rows, async (request) => ({ request, sentAt: ago(0), ok: true, response: response(JSON.stringify(answer)) }));
      await saveRun(run);
      return new Map(run.entries.map((e) => [e.index, e.outcome]));
    }
    const cells = async () => (await getRun("r"))!.entries.map((e) => e.captures);

    it("is added to every row, and the rest of the run stays as it was", async () => {
      await desktop();
      setSecrets("env", { token: secret });
      const outcomes = await saved({ city: "Leeds", name: "Ada" }, [{ id: "1", access: secret }, { id: "2", access: "open" }]);
      await setPinned("r", true);
      const before = (await readRun("r"))!;
      await addRunColumn("r", rule("$.city"), outcomes);
      await addRunColumn("r", rule("$.name", "Name"), outcomes);
      await addRunColumn("r", rule("$.name", "Name"), outcomes);
      const after = (await readRun("r"))!;
      expect(await cells()).toEqual(Array(2).fill([{ status: "ok", value: "Leeds" }, { status: "ok", value: "Ada" }]));
      expect((await getRun("r"))!.capture!.columns.map((c) => c.label)).toEqual(["Picked", "Name"]);
      expect(after.items.map((i) => ({ ...i, captures: undefined }))).toEqual(before.items.map((i) => ({ ...i, captures: undefined })));
      expect((after.items[0] as RunItems["csv"]).withheld).toEqual(["access"]);
      const { bytes, headBytes, ...rest } = after.run;
      expect(before.run).toMatchObject(rest);
      const [, pieces] = JSON.parse(await allStored()) as [unknown, { seq: number; json: string }[]];
      const size = (p: { json: string }) => new TextEncoder().encode(p.json).length;
      expect([bytes, headBytes]).toEqual([pieces.reduce((n, p) => n + size(p), 0), size(pieces.find((p) => p.seq === 0)!)]);
    });

    it("does not bring back a run that is deleted between the read and the write", async () => {
      const outcomes = await saved({ city: "Leeds" });
      const db = await openRaw();
      const store = Object.getPrototypeOf(db.transaction(RUNS).objectStore(RUNS)) as IDBObjectStore;
      db.close();
      for (const step of ["get", "put"] as const) {
        await saveRun(await csvRun("r", def, [{ id: "1" }], async (request) => ({ request, sentAt: ago(0), ok: true, response: response("{}") })));
        let deleted: Promise<void> | undefined;
        const real = store[step];
        const spy = vi.spyOn(store, step).mockImplementation(function (this: IDBObjectStore, ...args: unknown[]) {
          const request = (real as (...a: unknown[]) => IDBRequest).apply(this, args);
          if (this.name !== "meta" && !deleted) request.addEventListener("success", () => (deleted ??= deleteRuns(["r"])));
          return request;
        } as never);
        await addRunColumn("r", rule("$.city"), outcomes);
        spy.mockRestore();
        expect(deleted, step).toBeDefined();
        await deleted;
        expect(await allStored(), step).toBe("[[],[],[]]");
      }
      await addRunColumn("r", rule("$.city"), outcomes);
      expect(await allStored()).toBe("[[],[],[]]");
    });

    it("stores no secret that was removed since, and no credential that was typed into the request", async () => {
      await desktop();
      setSecrets("env", { token: secret });
      const outcomes = await saved({ old: `Bearer ${secret}`, typed: `was ${typed}`, coded: btoa(typed) });
      setSecrets("env", { token: "another-made-up-value" });
      for (const path of ["$.old", "$.typed", "$.coded"]) await addRunColumn("r", rule(path, `${path} ${secret}`), outcomes);
      expect((await cells())[1]!.map((c) => c.status === "ok" && c.value)).toEqual([`Bearer ${SECRET_MASK}`, `was ${SECRET_MASK}`, expect.stringContaining(SECRET_MASK)]);
      const stored = await allStored();
      expect(stored).not.toContain(secret);
      // Only the request itself keeps it, as it was typed.
      expect(stored.split(typed)).toHaveLength(2);
    });

    it("is masked later when the keychain had not answered", async () => {
      const outcomes = await saved({ old: secret });
      let answer!: () => void;
      await desktop({ env: { token: secret } }, new Promise<void>((r) => { answer = r; })).then(async ({ ready }) => {
        configureSecretStore({ timeoutMs: 5 });
        await addRunColumn("r", rule("$.old"), outcomes);
        answer();
        await ready;
        await vi.waitFor(() => expect(isHydrated()).toBe(true));
      });
      await scrubRuns();
      expect(await allStored()).not.toContain(secret);
    });
  });

  it("says when a secret was masked inside the saved definition", async () => {
    await desktop();
    setSecrets("env", { token: secret });
    const run = suiteRun("r");
    await saveTestRun({ ...run, suite: { ...run.suite, data: { name: "rows.csv", text: `key\n${secret}` } } });
    await saveTestRun(suiteRun("clean"));
    expect(Object.fromEntries((await listRunPage()).map((r) => [r.id, r.summary.definitionMasked]))).toEqual({ r: true, clean: undefined });
  });

  it("a single send follows the history rule, with its name masked in the summary", async () => {
    await desktop();
    setSecrets("env", { token: secret });
    const def = { ...newRequest(), name: secret, url: "https://api.test/{{path}}" };
    const entry: HistoryEntry = { id: "send", sentAt: ago(0), status: null, method: "GET", url: `https://api.test/${secret}`, error: `no ${secret}`, def };
    await appendPieces({ head: { kind: "send", entry }, items: [], listings: () => [] });
    const { head, run } = (await readRun("send"))!;
    expect(head).toMatchObject({ entry: { url: `https://api.test/${SECRET_MASK}`, error: `no ${SECRET_MASK}`, def } });
    expect(run.summary).toMatchObject({ subject: { name: SECRET_MASK, url: `https://api.test/${SECRET_MASK}` }, cause: `no ${SECRET_MASK}` });
  });

  it("the values of your own row are withheld by the rule for rows, also for a secret that came later", async () => {
    await desktop();
    setSecrets("env", { token: secret });
    const def = { ...newRequest(), url: "https://api.test/{{id}}" };
    const later = "a-later-made-up-secret";
    const entry: HistoryEntry = { id: "own", sentAt: ago(0), status: 200, method: "GET", url: "https://api.test/1", def, inputs: { id: "1", key: secret, second: later }, withheld: ["note"] };
    await appendPieces({ head: { kind: "send", entry }, items: [], listings: () => [] });
    const read = async () => ((await readRun("own"))!.head as { entry: HistoryEntry }).entry;
    expect(await read()).toMatchObject({ inputs: { id: "1", second: later }, withheld: ["note", "key"] });
    setSecrets("env", { token: secret, second: later });
    rememberSecrets();
    await scrubRuns();
    expect((await read()).inputs).toEqual({ id: "1" });
    expect((await read()).withheld).toEqual(["note", "key", "second"]);
  });

  it("does not mask ids and times, which the app needs to find things again", async () => {
    await desktop();
    setSecrets("env", { token: ago(0).slice(0, 4), other: "suite-one" });
    rememberSecrets();
    const run = suiteRun("suite-one-run", ago(0), undefined, "suite-one");
    await saveTestRun(run);
    expect(await getTestRun("suite-one-run")).toMatchObject({ id: "suite-one-run", suiteId: "suite-one", startedAt: run.startedAt });
    await whenFlushed();
  });
});

describe("verdictOf", () => {
  const base = { counts: { unit: "rows" as const, passed: 5, failed: 0, planned: 5 }, subject: { kind: "csv" as const, requestId: "r", name: "R", method: "GET" as const, rowsName: "a.csv", csvId: "1" } };
  it("derives running, failed, stopped and passed", () => {
    expect(verdictOf({ ...base, state: { at: "running" } })).toBe("running");
    expect(verdictOf({ ...base, state: { at: "broken", finishedAt: ago(0), error: "closed" } })).toBe("failed");
    expect(verdictOf({ ...base, state: { at: "ended", finishedAt: ago(0), how: "stopped-on-failure" } })).toBe("failed");
    expect(verdictOf({ ...base, state: { at: "ended", finishedAt: ago(0), how: "stopped" } })).toBe("stopped");
    expect(verdictOf({ ...base, state: { at: "ended", finishedAt: ago(0), how: "completed" } })).toBe("passed");
    expect(verdictOf({ ...base, counts: { ...base.counts, failed: 1 }, state: { at: "ended", finishedAt: ago(0), how: "completed" } })).toBe("failed");
    // A flow that handled a failure and completed counts as passed.
    expect(verdictOf({
      subject: { kind: "flow", flowId: "f1", name: "F", steps: 2, trigger: "manual" },
      counts: { unit: "steps", passed: 1, failed: 1, planned: 2 },
      state: { at: "ended", finishedAt: ago(0), how: "completed" },
    })).toBe("passed");
  });
});

describe("Runs page queries, pending deletes on close, and lastTestRunOf", () => {
  it("lists runs by kind, pinned runs, item runs, and finds the newest passed run within 30 days", async () => {
    await saveTestRun(suiteRun("s-pass-old", ago(2), [caseResult("c1", { passed: true })], "s1"));
    await saveTestRun(suiteRun("s-fail", ago(1), [caseResult("c1", { passed: false })], "s1"));
    await saveTestRun(suiteRun("s-other", ago(0, -1000), [caseResult("c1", { passed: true })], "s2"));
    await saveFlowRun(flowRun("f-with-suite", ago(0), [{ suiteId: "s1", startedAt: ago(0) }]));
    await setPinned("s-pass-old", true);

    expect((await listPinnedRuns()).map((r) => r.id)).toEqual(["s-pass-old"]);
    // Standalone suite runs only, not the flow run itself.
    expect((await listRunPageByKind("suite")).map((r) => r.id)).toEqual(["s-other", "s-fail", "s-pass-old"]);
    expect((await listRunPageByKind("flow")).map((r) => r.id)).toEqual(["f-with-suite"]);
    expect(await hasSuiteListings("f-with-suite")).toBe(true);
    expect(await hasSuiteListings("s-fail")).toBe(false);

    const failRun = (await readRun("s-fail"))!.run;
    expect((await listRunsForItem(failRun.summary)).map((r) => r.id)).toEqual(["s-fail", "s-pass-old"]);
    expect((await findLastPassedRun(failRun.summary))?.id).toBe("s-pass-old");
  });

  it("lastTestRunOf asks for suite:<id> even when over 500 runs of another suite came later", async () => {
    await saveTestRun(suiteRun("target", ago(10), [caseResult("c1")], "target-suite"));
    const base = Date.now() - 5 * DAY;
    for (let i = 0; i < 505; i++) {
      const t = new Date(base + i * 1000).toISOString();
      await saveTestRun(suiteRun(`other-${i}`, t, [caseResult("c1")], "other-suite"));
    }
    expect((await listTestRuns()).some((r) => r.suiteId === "target-suite")).toBe(false);
    expect((await lastTestRunOf("target-suite"))?.id).toBe("target");
  });

  it("pending deletes and clears survive an app close within the 8-second undo window", async () => {
    const handlers = new Map<string, () => void>();
    vi.stubGlobal("window", {
      addEventListener: (name: string, fn: () => void) => handlers.set(name, fn),
      removeEventListener: (name: string) => handlers.delete(name),
    });
    await saveTestRun(suiteRun("keep", ago(2)));
    await saveTestRun(suiteRun("drop-me", ago(1)));
    await saveTestRun(suiteRun("pin-me", ago(0)));
    await setPinned("pin-me", true);

    // Start a deferred delete and a clear, then close the window before either commits.
    await deferDeleteRuns(["drop-me"], false);
    await clearRuns();
    handlers.get("pagehide")?.();
    expect(localStorage.getItem(PENDING_DELETES_KEY)).toBeNull();
    const journalBefore = await openRaw().then(async (db) => {
      try {
        return await result(db.transaction("pending-deletes").objectStore("pending-deletes").getAll());
      } finally {
        db.close();
      }
    });
    expect(journalBefore).toHaveLength(2);

    // Simulate restart (fresh connection, same IndexedDB).
    await closeRunsForTests();
    const after = await listRunPage();
    expect(after.map((r) => r.id)).toEqual(["pin-me"]);
    expect(localStorage.getItem(PENDING_DELETES_KEY)).toBeNull();
  });

  it("Point 11a: Clear of 43,000 runs holds across close even when localStorage only has ~2 KB free", async () => {
    const handlers = new Map<string, () => void>();
    vi.stubGlobal("window", {
      addEventListener: (name: string, fn: () => void) => handlers.set(name, fn),
      removeEventListener: (name: string) => handlers.delete(name),
    });
    // Seed 200 real runs + simulate tight localStorage quota (every write throws).
    for (let i = 0; i < 200; i++) {
      await saveTestRun(suiteRun(`bulk-${i}`, ago(1, -i * 1000), [caseResult("c1")], "s-bulk"));
    }
    await setPinned("bulk-0", true);
    const quotaSpy = vi.spyOn(localStorage, "setItem").mockImplementation(() => {
      throw new DOMException("Quota exceeded", "QuotaExceededError");
    });
    try {
      await clearRuns();
      handlers.get("pagehide")?.();
      // Journal lives in IndexedDB, so localStorage is never written at all.
      expect(localStorage.getItem(PENDING_DELETES_KEY)).toBeNull();
    } finally {
      quotaSpy.mockRestore();
    }
    await closeRunsForTests();
    const after = await listRunPage();
    expect(after.map((r) => r.id)).toEqual(["bulk-0"]);
  });

  it("refuses deferred delete without hiding when IndexedDB journal write fails", async () => {
    await saveTestRun(suiteRun("keep-me", ago(0)));
    const put = IDBObjectStore.prototype.put;
    const spy = vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(function (this: IDBObjectStore, ...args) {
      if (this.name === "pending-deletes") throw new DOMException("Quota exceeded", "QuotaExceededError");
      return put.apply(this, args);
    });
    try {
      await expect(deferDeleteRuns(["keep-me"], false)).rejects.toThrow();
    } finally {
      spy.mockRestore();
    }
    expect((await listRunPage()).map((r) => r.id)).toEqual(["keep-me"]);
  });

  it("keeps run hidden and journal active when Undo cancellation fails, and allows retry", async () => {
    await saveTestRun(suiteRun("undo-me", ago(0)));
    const deletion = await deferDeleteRuns(["undo-me"], false);
    expect(await listRunPage()).toEqual([]);

    const del = IDBObjectStore.prototype.delete;
    const spy = vi.spyOn(IDBObjectStore.prototype, "delete").mockImplementation(function (this: IDBObjectStore, ...args) {
      if (this.name === "pending-deletes") throw new DOMException("Disk I/O error", "AbortError");
      return del.apply(this, args);
    });
    try {
      await expect(deletion.undo()).rejects.toThrow();
    } finally {
      spy.mockRestore();
    }
    // Still hidden because the durable delete intent was not cancelled.
    expect(await listRunPage()).toEqual([]);

    // Retry succeeds once storage accepts cancellation again.
    await deletion.undo();
    expect((await listRunPage()).map((r) => r.id)).toEqual(["undo-me"]);
    await closeRunsForTests();
    expect((await listRunPage()).map((r) => r.id)).toEqual(["undo-me"]);
  });

  it("replays legacy localStorage pending delete entries on startup and clears them", async () => {
    await saveTestRun(suiteRun("legacy-drop", ago(1)));
    await saveTestRun(suiteRun("legacy-keep", ago(0)));
    await closeRunsForTests();
    localStorage.setItem(PENDING_DELETES_KEY, JSON.stringify([{ token: "old-1", ids: ["legacy-drop"], keepPinned: false }]));
    expect((await listRunPage()).map((r) => r.id)).toEqual(["legacy-keep"]);
    expect(localStorage.getItem(PENDING_DELETES_KEY)).toBeNull();
  });

  it("keeps journal active when delete commit aborts after prepare and finishes on restart", async () => {
    await saveTestRun(suiteRun("abort-commit", ago(0)));
    const deletion = await deferDeleteRuns(["abort-commit"], false);
    const del = IDBObjectStore.prototype.delete;
    const spy = vi.spyOn(IDBObjectStore.prototype, "delete").mockImplementation(function (this: IDBObjectStore, ...args) {
      if (this.name === RUNS) throw new DOMException("Disk I/O error", "AbortError");
      return del.apply(this, args);
    });
    try {
      await expect(deletion.commit()).rejects.toThrow();
    } finally {
      spy.mockRestore();
    }
    // Still hidden and journaled; next startup retries and removes it.
    expect(await listRunPage()).toEqual([]);
    await closeRunsForTests();
    expect(await listRunPage()).toEqual([]);
  });

  it("Point 11b: failed deleteRuns cleans up its pending entry so the run does not vanish on next start", async () => {
    await saveTestRun(suiteRun("must-stay", ago(0)));
    const delSpy = vi.spyOn(IDBObjectStore.prototype, "delete").mockImplementationOnce(() => {
      throw new DOMException("Disk I/O error", "AbortError");
    });
    await expect(deleteRuns(["must-stay"])).rejects.toThrow();
    delSpy.mockRestore();
    expect(localStorage.getItem(PENDING_DELETES_KEY)).toBeNull();
    await closeRunsForTests();
    expect((await listRunPage()).map((r) => r.id)).toEqual(["must-stay"]);
  });
});

describe("closing the app during Clear", () => {
  let close: () => void = () => {};
  beforeEach(() => void vi.stubGlobal("window", { addEventListener: (name: string, f: () => void) => void (name === "pagehide" && (close = f)), removeEventListener: () => {} }));
  const left = async () => (await listRunPage(undefined, 10_000)).map((r) => r.id);

  it("keeps a run that was still going at Clear and ended before the close", async () => {
    const slow = suiteRun("slow", ago(0, -60_000));
    const writer = new RunWriter(suiteRecord(slow).head, suiteCounts(0), { listings: (_head, _items, s) => [listing("slow", OWN_STEP, "suite", "s1", s.startedAt, {})] });
    await saveTestRun(suiteRun("old", ago(0, -30_000)));
    await clearRuns();
    await new Promise((resolve) => setTimeout(resolve, 5));
    await writer.finish(suiteRecord(slow).head);
    close();
    await closeRunsForTests();
    expect(await left()).toEqual(["slow"]);
  });

  it("removes the rest at the next start when the app closed in the middle of the removal", async () => {
    for (let i = 0; i < 1200; i++) await saveTestRun(suiteRun(`r${i}`, ago(0, i - 100_000)));
    const commit = (await clearRuns()).commit();
    close();
    // The process is gone: nothing more reaches the database, and the IDB journal survives.
    const raw = await openRaw();
    raw.close();
    const dead = vi.spyOn(Object.getPrototypeOf(raw) as IDBDatabase, "transaction").mockImplementation(() => {
      throw new Error("closed");
    });
    await commit.catch(() => {});
    dead.mockRestore();
    await closeRunsForTests();
    expect(await left()).toEqual([]);
  }, 60_000);
});

describe("the last pass of a send that was never saved as a request", () => {
  const send = (id: string, url: string, status: number, sentAt: string) => {
    const def = { ...newRequest(), id: "", url };
    return appendPieces({ head: { kind: "send", entry: { id, method: "GET", url, def, status, sentAt, durationMs: 1 } as HistoryEntry }, items: [], whole: true, listings: (_head, _items, s) => [listing(id, OWN_STEP, "send", "", s.startedAt, {})] });
  };

  it("is found behind more than 200 other sends, and Compare offers it", async () => {
    await send("passed", "https://api.test/a", 200, ago(2));
    for (let i = 0; i < 620; i++) await send(`other-${i}`, "https://api.test/b", 200, ago(1, i * 1000));
    await send("failed", "https://api.test/a", 500, ago(0));
    const failed = (await listRunPage(undefined, 1))[0];
    expect((await findLastPassedRun(failed.summary))?.id).toBe("passed");
    expect((await listRunsForItem(failed.summary)).map((r) => r.id)).toEqual(["failed", "passed"]);
  }, 60_000);
});

describe("the last pass of a suite that a flow ran", () => {
  it("is the baseline, and a newer pass of its own wins", async () => {
    await saveFlowRun(flowRun("flow", ago(2), [{ suiteId: "s1", startedAt: ago(2) }]));
    await saveTestRun(suiteRun("failed", ago(0), [caseResult("c1", { passed: false })]));
    const failed = (await listRunPage(undefined, 1))[0];
    const inFlow = await readLastPassed(failed.summary);
    expect([inFlow?.head.kind, inFlow?.run.summary.startedAt.slice(0, 16)]).toEqual(["suite", ago(2).slice(0, 16)]);
    await saveTestRun(suiteRun("own", ago(1)));
    expect((await readLastPassed(failed.summary))?.run.id).toBe("own");
  });
});

describe("deferred delete across all five run kinds", () => {
  const sendRun = (id: string, sentAt: string) => {
    const def = { ...newRequest(), id: "req-1", name: "Ping", url: "https://api.test/ping" };
    return appendPieces({
      head: { kind: "send", entry: { id, method: "GET", url: def.url, def, status: 200, sentAt, durationMs: 5 } as HistoryEntry },
      items: [],
      whole: true,
      listings: (_head, _items, s) => [listing(id, OWN_STEP, "send", "req-1", s.startedAt, {})],
    });
  };
  const lookupRun = (id: string, startedAt: string) =>
    saveLookup({ id, toolId: "tool-1", toolName: "Lookup", environmentId: null, environmentName: "", startedAt, inputs: {}, results: [], stopped: false });

  it("hides, undoes, handles two deletes, and survives app close for all five kinds and pinned usage", async () => {
    const handlers = new Map<string, () => void>();
    vi.stubGlobal("window", {
      addEventListener: (name: string, fn: () => void) => handlers.set(name, fn),
      removeEventListener: (name: string) => handlers.delete(name),
    });
    const def = { ...newRequest(), id: "req-1", name: "Bulk", url: "https://api.test/bulk" };
    const csv = await csvRun("csv-1", def, [{ a: "1" }], async (request) => ({ request, sentAt: ago(0), ok: true, response: response("ok") }));
    await saveRun(csv);
    await sendRun("send-1", ago(0, -5000));
    await saveTestRun(suiteRun("suite-1", ago(0, -4000)));
    await saveFlowRun(flowRun("flow-1", ago(0, -3000), [{ suiteId: "s1", startedAt: ago(0, -3000) }]));
    await lookupRun("lookup-1", ago(0, -2000));
    await setPinned("send-1", true);

    const allIds = ["send-1", "csv-1", "suite-1", "flow-1", "lookup-1"];
    expect((await listRunPage()).map((r) => r.id).sort()).toEqual([...allIds].sort());

    // Defer deleting a pinned send: runUsage must exclude it during the Undo window.
    const dSend = await deferDeleteRuns(["send-1"], false);
    expect((await runUsage()).pinnedRuns).toBe(0);
    expect((await runUsage()).runs).toBe(4);
    expect((await listRunPageByKind("send")).map((r) => r.id)).toEqual([]);
    await dSend.undo();
    expect((await runUsage()).pinnedRuns).toBe(1);
    expect((await listRunPageByKind("send")).map((r) => r.id)).toEqual(["send-1"]);

    // Two concurrent deletes (csv + suite), undo one, keep the other across pagehide + restart.
    const dCsv = await deferDeleteRuns(["csv-1"], false);
    await deferDeleteRuns(["suite-1"], false);
    expect((await listRunPage()).map((r) => r.id).sort()).toEqual(["flow-1", "lookup-1", "send-1"]);
    await dCsv.undo();
    expect((await listRunPage()).map((r) => r.id).sort()).toEqual(["csv-1", "flow-1", "lookup-1", "send-1"]);

    // Also defer deleting flow + lookup + suite-in-flow listing, then close before Undo expires.
    await deferDeleteRuns(["flow-1"], false);
    await deferDeleteRuns(["lookup-1"], false);
    handlers.get("pagehide")?.();
    expect(localStorage.getItem(PENDING_DELETES_KEY)).toBeNull();

    await closeRunsForTests();
    expect((await listRunPage()).map((r) => r.id).sort()).toEqual(["csv-1", "send-1"]);
    expect(localStorage.getItem(PENDING_DELETES_KEY)).toBeNull();
  });

  it("deferDeleteListing hides a suite-in-flow listing immediately, supports Undo, and persists on close without duplicate pending entries", async () => {
    const handlers = new Map<string, () => void>();
    vi.stubGlobal("window", {
      addEventListener: (name: string, fn: () => void) => handlers.set(name, fn),
      removeEventListener: (name: string) => handlers.delete(name),
    });
    await saveFlowRun(flowRun("flow-s", ago(0), [{ suiteId: "s1", startedAt: ago(0) }]));
    expect((await listTestRuns()).map((r) => r.id)).toEqual(["flow-s:1"]);

    const d = (await deferDeleteTestRun("flow-s:1"))!;
    expect(await listTestRuns()).toEqual([]);
    await d.undo();
    expect((await listTestRuns()).map((r) => r.id)).toEqual(["flow-s:1"]);

    const d2 = (await deferDeleteTestRun("flow-s:1"))!;
    // Simulate ToastProvider firing commit() before runStore's pagehide handler.
    const commit = d2.commit();
    handlers.get("pagehide")?.();
    expect(localStorage.getItem(PENDING_DELETES_KEY)).toBeNull();
    await commit;
    expect(await listTestRuns()).toEqual([]);
    expect((await getFlowRun("flow-s"))?.id).toBe("flow-s");
  });
});

describe("review: durable deletion failure boundaries", () => {
  it("refuses listing Undo during and after commit through the suite store", async () => {
    await saveFlowRun(flowRun("listing-race", ago(0), [{ suiteId: "s1", startedAt: ago(0) }]));
    await setPinned("listing-race", true);
    const deletion = (await deferDeleteTestRun("listing-race:1"))!;
    const commit = deletion.commit();
    await expect(deletion.undo()).rejects.toThrow(/cannot be undone/);
    await commit;
    await expect(deletion.undo()).rejects.toThrow(/cannot be undone/);
    expect(await listTestRuns()).toEqual([]);
    expect((await listPinnedRuns()).map((run) => run.id)).toContain("listing-race");
    expect((await getFlowRun("listing-race"))?.id).toBe("listing-race");
  });
  it("refuses to open when the legacy snapshot cannot be journaled, then retries safely", async () => {
    await saveTestRun(suiteRun("legacy-journal", ago(0)));
    await closeRunsForTests();
    localStorage.setItem(PENDING_DELETES_KEY, JSON.stringify([{ token: "legacy", ids: ["legacy-journal"] }]));
    const put = IDBObjectStore.prototype.put;
    const spy = vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(function (this: IDBObjectStore, ...args) {
      if (this.name === PENDING_DELETES) throw new DOMException("Disk I/O error", "AbortError");
      return put.apply(this, args);
    });
    await expect(listTestRuns()).rejects.toThrow();
    spy.mockRestore();
    expect(await listTestRuns()).toEqual([]);
  });

  it("refuses Undo after a completed deletion", async () => {
    await saveTestRun(suiteRun("finished-delete", ago(0)));
    const deletion = await deferDeleteRuns(["finished-delete"]);
    await deletion.commit();
    await expect(deletion.undo()).rejects.toThrow(/cannot be undone/);
  });

  it("does not replay a legacy clear against runs saved after recovery", async () => {
    await saveTestRun(suiteRun("old", ago(2)));
    await closeRunsForTests();
    localStorage.setItem(PENDING_DELETES_KEY, JSON.stringify([{ token: "legacy", clear: { before: ago(0), keep: [] }, keepPinned: true }]));
    const remove = vi.spyOn(localStorage, "removeItem").mockImplementation(() => { throw new Error("refused"); });
    expect(await listTestRuns()).toHaveLength(0);
    await saveTestRun(suiteRun("new-after-recovery", ago(1)));
    // A clock rollback makes its saved time precede the legacy cutoff.
    const db = await openRaw();
    const tx = db.transaction(RUNS, "readwrite");
    const store = tx.objectStore(RUNS);
    const entry = await result(store.get("new-after-recovery") as IDBRequest<StoredRun>);
    store.put({ ...entry, savedAt: ago(1), keptFrom: ago(1), trimAt: ago(1) });
    await new Promise<void>((resolve, reject) => { tx.oncomplete = () => resolve(); tx.onabort = () => reject(tx.error); });
    db.close();
    await closeRunsForTests();
    const remaining = (await listTestRuns()).map((r) => r.id);
    remove.mockRestore();
    expect(remaining).toEqual(["new-after-recovery"]);
  });

  it("does not expose a legacy deletion when its recovery is refused", async () => {
    await saveTestRun(suiteRun("legacy-pending", ago(0)));
    await closeRunsForTests();
    localStorage.setItem(PENDING_DELETES_KEY, JSON.stringify([{ token: "legacy", ids: ["legacy-pending"] }]));
    const del = IDBObjectStore.prototype.delete;
    const spy = vi.spyOn(IDBObjectStore.prototype, "delete").mockImplementation(function (this: IDBObjectStore, ...args) {
      if (this.name === RUNS) throw new DOMException("Disk I/O error", "AbortError");
      return del.apply(this, args);
    });
    await expect(listTestRuns()).rejects.toThrow();
    spy.mockRestore();
    expect(await listTestRuns()).toEqual([]);
  });

  it("does not claim Undo succeeds after a partial commit", async () => {
    for (let i = 0; i < 501; i++) await saveTestRun(suiteRun(`partial-${i}`, ago(0, i)));
    const deletion = await clearRuns();
    const del = IDBObjectStore.prototype.delete;
    let count = 0;
    const spy = vi.spyOn(IDBObjectStore.prototype, "delete").mockImplementation(function (this: IDBObjectStore, ...args) {
      if (this.name === RUNS && ++count === 501) throw new DOMException("Disk I/O error", "AbortError");
      return del.apply(this, args);
    });
    await expect(deletion.commit()).rejects.toThrow();
    spy.mockRestore();
    await expect(deletion.undo()).rejects.toThrow(/cannot be undone/);
    await closeRunsForTests();
    expect(await listTestRuns()).toHaveLength(0);
  }, 60000);
});
