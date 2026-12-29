// Breaks an adversarial review proved in the run store, and what held. Each test shows the right behaviour.
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { buildRerunInput, DEFAULT_BATCH_OPTIONS, runBatch } from "../batch";
import { newRequest } from "../defaults";
import { saveFlowRun } from "../flows/flowRunStore";
import { result } from "../idb";
import { forgetSecretsForTests } from "../redactStorage";
import { prepareRequest } from "../request";
import { buildRun } from "../run";
import { getRun, saveRun } from "../runStore";
import { createFakeBackend, deleteEnv, initSecretStore, removeSecrets, resetSecretStoreForTests, setBackend, setSecrets, whenFlushed } from "../secretStore";
import { SECRET_MASK } from "../secrets";
import { newSuite } from "../testing/suites";
import { buildTestRun } from "../testing/testRun";
import { saveTestRun } from "../testing/testRunStore";
import type { CaseResult } from "../testing/types";
import { installFakeIndexedDb } from "../tools/fakeIndexedDbHelper";
import { getLookup, saveLookup } from "../tools/lookupStore";
import type { RequestDef } from "../types";
import { suiteRecord } from "./record";
import { appendPieces, clearRuns, closeRunsForTests, listRunPage, readRun, RunWriter, scrubRuns, setPinned, trimRuns } from "./runStore";
import { ALL_STORES, PIECES, RUNS, RUNS_DB } from "./trim";

const DAY = 86_400_000;
const now = Date.now();
const date = (days = 0) => new Date(now - days * DAY).toISOString();
const marker = (label: string) => `synthetic-probe-${label}-value`;
let local: Map<string, string>;
let refuseLocalWrite: boolean;

beforeAll(installFakeIndexedDb);
beforeEach(() => {
  local = new Map();
  refuseLocalWrite = false;
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => local.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (refuseLocalWrite) throw new DOMException("full", "QuotaExceededError");
      local.set(key, value);
    },
    removeItem: (key: string) => local.delete(key),
  });
});
afterEach(async () => {
  vi.restoreAllMocks();
  await closeRunsForTests();
  await result(indexedDB.deleteDatabase(RUNS_DB));
  resetSecretStoreForTests();
  forgetSecretsForTests();
  vi.unstubAllGlobals();
});

async function desktop(backend = createFakeBackend()) {
  vi.stubGlobal("window", { __TAURI_INTERNALS__: {} });
  setBackend(backend);
  expect(await initSecretStore()).toBe("ready");
  return backend;
}

async function bytes(): Promise<string> {
  const db = await result(indexedDB.open(RUNS_DB));
  try {
    const tx = db.transaction(ALL_STORES);
    const requests = ALL_STORES.flatMap((name) => {
      const store = tx.objectStore(name);
      return [store.getAll(), store.getAllKeys(), ...Array.from(store.indexNames, (index) => store.index(index).getAllKeys())];
    });
    const rows = await Promise.all(requests.map((request) => result(request)));
    const pieceText: string[] = [];
    const metadata = JSON.stringify([...rows, [...local]], (_key, value) => {
      if (!(value instanceof Uint8Array)) return value;
      pieceText.push(new TextDecoder().decode(value));
      return null;
    });
    return [metadata, ...pieceText].join("\n");
  } finally {
    db.close();
  }
}

function suite(id: string, overrides: Partial<CaseResult> = {}, startedAt = date()) {
  const testCase: CaseResult = {
    iteration: 0, rowIndex: null, repeatIndex: 0, caseId: "c", caseName: "Case", caseIndex: 0,
    vars: {}, checks: [], passed: true, notes: [], startedAt, durationMs: 1, ...overrides,
  };
  return buildTestRun({ id, suite: newSuite("Suite"), columns: [], iterations: 1, startedAt, finishedAt: startedAt, end: "completed", results: [testCase] });
}

it("masks a known value in every encoded form a server may give back", async () => {
  await desktop();
  const secret = "Synthetic \u00e9&\" probe";
  setSecrets("e", { value: secret });
  const forms = {
    raw: secret,
    json: JSON.stringify(secret).slice(1, -1),
    percent: encodeURIComponent(secret),
    lowercasePercent: encodeURIComponent(secret).replace(/%[\dA-F]{2}/g, (code) => code.toLowerCase()),
    form: new URLSearchParams({ value: secret }).toString().slice(6),
    lowercaseForm: new URLSearchParams({ value: secret }).toString().slice(6).toLowerCase().replace("synthetic", "Synthetic"),
    base64: Buffer.from(secret).toString("base64"),
    base64url: Buffer.from(secret).toString("base64url"),
  };
  await saveTestRun(suite("formats", { notes: Object.values(forms) }));
  const saved = await bytes();
  const found = Object.keys(forms).filter((key) => saved.includes(forms[key as keyof typeof forms]));
  expect(found).toEqual([]);
});

it.each([
  ["removed", () => removeSecrets("e", ["value"])],
  ["changed", () => setSecrets("e", { value: marker("other") })],
  ["removed with its environment", () => deleteEnv("e")],
])("masks a value that was set and %s while the run went on", async (_how, forget) => {
  await desktop();
  const added = marker("added");
  const record = suiteRecord(suite("rotation"));
  await appendPieces({ ...record, state: { at: "running" }, listings: () => [] });
  setSecrets("e", { value: added });
  forget();
  await appendPieces({ ...suiteRecord(suite("rotation", { notes: [added] })), listings: () => [] });
  expect(await bytes()).not.toContain(added);
});

it("does not remember each half of a value that is being typed", async () => {
  await desktop();
  for (const value of ["pas", "pass", "passp", "passphrase-made-up"]) setSecrets("e", { value });
  await saveTestRun(suite("typed", { notes: ["3 passed", "passphrase-made-up"] }));
  // The paste over "passp" keeps that one.
  expect((await readRun("typed"))!.items).toMatchObject([{ notes: ["3 passed", SECRET_MASK] }]);
});

it("keeps pieces in memory until a pending keychain answer, including a replaced value", async () => {
  const secret = marker("pending");
  const replacement = marker("replacement");
  const backend = createFakeBackend();
  backend.data.set("e", JSON.stringify({ value: secret }));
  const read = backend.readEnv.bind(backend);
  let release = () => {};
  let started = () => {};
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const reading = new Promise<void>((resolve) => { started = resolve; });
  backend.readEnv = async (id) => {
    started();
    await gate;
    return read(id);
  };
  const starting = desktop(backend);
  await reading;
  try {
    setSecrets("e", { value: replacement });
    const saving = saveTestRun(suite("pending", { notes: [secret, replacement] }));
    await expect(listRunPage()).resolves.toEqual([]);
    release();
    await Promise.all([starting, saving]);
    const saved = await bytes();
    expect(saved).not.toContain(secret);
    expect(saved).not.toContain(replacement);
    expect((await readRun("pending"))!.items).toHaveLength(1);
  } finally {
    release();
    await starting;
  }
});

it("masks an older run after a restart, also when local storage was full", async () => {
  const backend = await desktop();
  const secret = marker("restart");
  await saveTestRun(suite("old", { notes: [secret] }));
  refuseLocalWrite = true;
  setSecrets("e", { value: secret });
  await whenFlushed();
  await closeRunsForTests();
  forgetSecretsForTests();
  resetSecretStoreForTests();
  await desktop(backend);
  const observed = { scrubbed: await scrubRuns(), stored: (await bytes()).includes(secret) };
  expect(observed).toEqual({ scrubbed: 1, stored: false });
  expect(await scrubRuns()).toBe(0);
});

it("masks a credential in the earlier pieces once a later one tells it apart", async () => {
  const password = marker("basic");
  const encoded = btoa(`guest:${password}`);
  const head = suiteRecord(suite("basic")).head;
  const request = { method: "GET" as const, url: "https://api.test", headers: [["Authorization", `Basic ${encoded}`]] as [string, string][] };
  const later = suiteRecord(suite("basic", {
    caseId: "later", outcome: { request, sentAt: date(), ok: false, error: "closed", durationMs: 1 },
  }));
  await appendPieces({ ...suiteRecord(suite("basic", { notes: [encoded] })), state: { at: "running" }, listings: () => [] });
  await appendPieces({ head, items: later.items, listings: () => [] });
  const answer = await readRun("basic");
  const found = (answer!.items as CaseResult[]).map((item) => JSON.stringify(item).includes(encoded));
  expect(found).toEqual([false, false]);
  expect(await bytes()).not.toContain(encoded);
});

it("masks the shown name and script variable names of a single send, and keeps the request as typed", async () => {
  await desktop();
  const name = marker("name");
  const field = marker("field");
  setSecrets("e", { name, field });
  const def = { ...newRequest(), name, url: "https://api.test/{{path}}" };
  await appendPieces({
    head: { kind: "send", entry: {
      id: "send", sentAt: date(), status: 200, method: "GET", url: "https://api.test/item", def,
      postScript: { vars: { [field]: "ordinary" }, logs: [field], durationMs: 1, tests: [] },
    } },
    items: [], listings: () => [],
  });
  const { head, run } = (await readRun("send"))!;
  expect(head).toMatchObject({ entry: { def, postScript: { vars: { [SECRET_MASK]: "ordinary" }, logs: [SECRET_MASK] } } });
  expect(run.summary.subject).toMatchObject({ name: SECRET_MASK });
  expect(await bytes()).not.toContain(field);
});

async function csv(id: string, def: RequestDef, row: Record<string, string>) {
  const entries: Parameters<typeof buildRun>[0]["results"] = [];
  await runBatch(def, [row], DEFAULT_BATCH_OPTIONS, async (request) => ({
    request, sentAt: date(), ok: true, response: { status: 500, statusText: "", headers: [], body: "", durationMs: 1, sizeBytes: 0 },
  }), (entry) => entries.push(entry), new AbortController().signal);
  return buildRun({
    id, request: def, csvName: "test.csv", columns: Object.keys(row), startedAt: date(), finishedAt: date(),
    end: "completed", options: DEFAULT_BATCH_OPTIONS, results: entries, totalRows: 1, missingPlaceholders: [],
  });
}

it("never sends the mask of a saved row: takes the live value, or refuses the row and names the column", async () => {
  await desktop();
  const secret = marker("cell");
  setSecrets("e", { value: secret });
  const def = { ...newRequest(), method: "POST" as const, url: "https://api.test", bodyMode: "json" as const, body: '{"cell":"{{cell}}"}' };
  await saveRun(await csv("csv", def, { cell: secret, ordinary: "42" }));
  const run = (await getRun("csv"))!;
  expect(run.entries[0]).toMatchObject({ vars: { cell: SECRET_MASK, ordinary: "42" }, withheld: ["cell"] });
  expect(buildRerunInput(run.entries)).toEqual({ rows: [], indices: [], refused: [{ index: 0, columns: ["cell"] }] });
  const input = buildRerunInput(run.entries, () => ({ cell: "live", ordinary: "changed since" }));
  expect(input).toEqual({ rows: [{ cell: "live", ordinary: "42" }], indices: [0], refused: [] });
  expect(prepareRequest(run.request, input.rows[0]).body).toBe('{"cell":"live"}');
  expect(await bytes()).not.toContain(secret);
});

it("saves CSV columns with the names of request fields like any other", async () => {
  const def = { ...newRequest(), url: "https://api.test" };
  const row = { auth: "a", params: "b", headers: "c", url: "d", method: "e", finalUrl: "f", credentialHeaders: "g", vars: "h" };
  const run = await csv("ordinary", def, row);
  await saveRun(run);
  expect((await getRun("ordinary"))!.entries[0].vars).toEqual(row);
});

it("keeps a withheld input and an ordinary one apart when their names become the same", async () => {
  await desktop();
  const first = marker("first-name");
  const second = marker("second-name");
  setSecrets("e", { first, second });
  await saveLookup({ id: "collision", toolId: "t", toolName: "Tool", startedAt: date(),
    inputs: { [first]: first, [second]: "ordinary" }, stopped: false, results: [],
  });
  const stored = await readRun("collision");
  expect(stored?.head).toMatchObject({ run: { inputs: { [`${SECRET_MASK} (2)`]: "ordinary" }, withheld: [SECRET_MASK] } });
  const loaded = (await getLookup("collision"))!.inputs;
  expect(loaded).toEqual({ [SECRET_MASK]: "", [`${SECRET_MASK} (2)`]: "ordinary" });
});

it("gives an imported sample its own 30 days back when it is unpinned", async () => {
  await saveLookup({ id: "sample", toolId: "t", toolName: "Tool", startedAt: date(31), inputs: {}, results: [], stopped: false, sample: true });
  await trimRuns();
  const [before] = await listRunPage();
  expect(Date.parse(before.trimAt!) - Date.parse(before.startedAt)).toBeGreaterThan(30 * DAY);
  await setPinned("sample", true);
  await setPinned("sample", false);
  await trimRuns();
  const left = (await listRunPage()).map((r) => r.id);
  expect(left).toEqual(["sample"]);
  expect((await listRunPage())[0].trimAt).toBe(before.trimAt);
});

it("holds for ordinary raw fields, GraphQL, form data, and query API keys across four adapters", async () => {
  await desktop();
  const secret = "Synthetic-probe & value";
  setSecrets("e", { value: secret });
  const form = { ...newRequest(), id: "form", name: secret, method: "POST" as const, url: "https://api.test", bodyMode: "urlencoded" as const,
    formBody: [{ id: "pair", enabled: true, key: "input", value: "{{cell}}" }],
    auth: { type: "apikey" as const, key: "who", value: "{{cell}}", addTo: "query" as const },
  };
  const graphql = { ...form, id: "graphql", bodyMode: "graphql" as const, body: "query Q($v: String) { field(value: $v) }", graphqlVariables: '{"v":"{{cell}}"}' };
  for (const def of [form, graphql]) {
    const run = await csv(def.id, def, { cell: secret, ordinary: "42" });
    const request = run.entries[0].outcome.request;
    expect(request.url).toContain(encodeURIComponent(secret));
    expect(request.body).toContain(def === form ? encodeURIComponent(secret) : secret);
    await saveRun({ ...run, csvName: `${secret}.csv`, log: [{ at: date(), message: secret }] });
  }
  const child = suite("child", { caseName: secret, notes: [secret], vars: { [secret]: "ordinary" } });
  await saveTestRun({ ...child, csvName: `${secret}.csv` });
  await saveFlowRun({
    id: "flow", kind: "flow", flowId: "f", flowName: secret, trigger: "manual", startedAt: date(), finishedAt: date(),
    end: "passed", steps: 1, passedSteps: 1, failedSteps: 0, flow: { id: "f", name: secret, description: secret, nodes: [], edges: [] },
    vars: { [secret]: "ordinary" }, log: [],
    stepList: [{ index: 0, nodeId: "n", nodeType: "run-suite", label: secret, status: "done", startedAt: date(), durationMs: 1, varsBefore: {}, varsAfter: {}, notes: [secret], child }],
  });
  await saveLookup({
    id: "lookup", toolId: "t", toolName: secret, startedAt: date(), inputs: { [secret]: "ordinary" }, stopped: false,
    results: [{ callId: "c", name: secret, state: "done", status: 200,
      response: { status: 200, statusText: "", headers: [[secret, secret]], body: JSON.stringify([[secret]]), durationMs: 1, sizeBytes: 1 },
    }],
  });
  const saved = await bytes();
  expect(saved).not.toContain(secret);
  expect(saved).not.toContain(encodeURIComponent(secret));
  expect((await listRunPage()).map((run) => run.id).sort()).toEqual(["child", "flow", "form", "graphql", "lookup"]);
});

it("keeps placeholders when a secret has the same text, and leaves values under four characters", async () => {
  await desktop();
  const def = { ...newRequest(), id: "path", name: "ordinary path name", url: "https://api.test/{{path}}" };
  setSecrets("e", { short: "xyz", common: "path" });
  await saveRun(await csv("common", def, { path: "ordinary", short: "xyz", digits: "1234" }));
  const saved = (await getRun("common"))!;
  const observed = {
    short: saved.entries[0].vars.short, digits: saved.entries[0].vars.digits, id: saved.request.id,
    originalPlaceholder: saved.request.url.includes("{{path}}"), ordinaryName: saved.requestName,
  };
  expect(observed).toEqual({ short: "xyz", digits: "1234", id: "path", originalPlaceholder: true, ordinaryName: `ordinary ${SECRET_MASK} name` });
});

/** A synthetic quota. Only a same-transaction deletion can make space on the second attempt. */
function quota(id: string, mode: "retry" | "hard") {
  const removed = new WeakSet<IDBTransaction>();
  const remove = IDBObjectStore.prototype.delete;
  const put = IDBObjectStore.prototype.put;
  const deleteSpy = vi.spyOn(IDBObjectStore.prototype, "delete").mockImplementation(function (this: IDBObjectStore, key) {
    if (this.name === RUNS && key !== id) removed.add(this.transaction);
    return remove.call(this, key);
  });
  const putSpy = vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(function (this: IDBObjectStore, value, ...keys) {
    if (this.name === PIECES && value.runId === id && (mode === "hard" || !removed.has(this.transaction))) {
      throw new DOMException("synthetic full store", "QuotaExceededError");
    }
    return put.call(this, value, ...keys);
  });
  return () => { putSpy.mockRestore(); deleteSpy.mockRestore(); };
}

it("removes the oldest tenth for a new run when the disk is full, also below both limits", async () => {
  await saveTestRun(suite("old", {}, date(1)));
  const [old] = await listRunPage();
  const restore = quota("new", "retry");
  try {
    await saveTestRun(suite("new"));
  } finally {
    restore();
  }
  const kept = (await listRunPage()).map((run) => run.id);
  expect(old.bytes).toBeLessThan(1024 ** 3);
  expect(kept).toEqual(["new"]);
});

type ModelRow = { id: string; age: number; state: "running" | "ended" | "broken"; pinned: boolean; note: string };
const operations = ["append", "finish", "crash", "pin", "unpin", "trim", "clear", "undo", "commit", "scrub", "quota", "quota"] as const;

it("replays 16 seeded retention traces against a model, tracking the explicit quota exception", async () => {
  await desktop();
  let quotaVictims = 0;
  for (let seed = 1; seed <= 16; seed++) {
    let rng = seed;
    const rand = (size: number) => {
      rng = (Math.imul(rng, 1664525) + 1013904223) >>> 0;
      return (rng >>> 8) % size;
    };
    const model = new Map<string, ModelRow>();
    let clear: { saved: Awaited<ReturnType<typeof clearRuns>>; ids: string[] } | undefined;
    const prefix = `s${seed}-`;
    for (let i = 0; i < 48; i++) {
      const op = operations[rand(operations.length)];
      const rows = [...model.values()];
      const chosen = rows[rand(rows.length)];
      if (op === "append" || op === "quota") {
        const row: ModelRow = { id: prefix + i, age: 2 - i / 64, state: op === "append" ? "running" : "ended", pinned: false, note: marker(`${seed}-${i}`) };
        const record = suiteRecord(suite(row.id, { notes: [row.note] }, date(row.age)));
        if (op === "append") {
          await appendPieces({ ...record, state: { at: "running" }, listings: () => [] });
          model.set(row.id, row);
        } else {
          const mode = rand(2) === 0 ? "hard" : "retry";
          const eligible = rows.filter((r) => !r.pinned && r.state !== "running").sort((a, b) => b.age - a.age);
          const restore = quota(row.id, mode);
          try {
            const save = saveTestRun(suite(row.id, { notes: [row.note] }, date(row.age)));
            if (mode === "hard" || !eligible.length) {
              await expect(save).rejects.toThrow("no room left");
            } else {
              await save;
              model.set(row.id, row);
              const victims = eligible.slice(0, Math.ceil(eligible.length / 10));
              quotaVictims += victims.length;
              for (const victim of victims) model.delete(victim.id);
            }
          } finally {
            restore();
          }
        }
      } else if (op === "finish" && chosen?.state === "running") {
        await appendPieces({ ...suiteRecord(suite(chosen.id, {}, date(chosen.age))), items: [], listings: () => [] });
        chosen.state = "ended";
      } else if (op === "crash") {
        await closeRunsForTests();
        if (clear) {
          for (const id of clear.ids) if (!model.get(id)?.pinned) model.delete(id);
          clear = undefined;
        }
        for (const row of rows) if (row.state === "running") row.state = "broken";
      } else if ((op === "pin" || op === "unpin") && chosen) {
        await setPinned(chosen.id, op === "pin");
        chosen.pinned = op === "pin";
      } else if (op === "trim") {
        const age = rand(2) ? 2 : 1.5;
        await trimRuns(now, { ageMs: age * DAY, bytes: 1024 ** 3 });
        for (const row of rows) if (!row.pinned && row.state !== "running" && row.age > age) model.delete(row.id);
      } else if (op === "clear" && !clear) {
        const ids = rows.filter((r) => !r.pinned && r.state !== "running").map((row) => row.id);
        const saved = await clearRuns();
        expect(saved.count).toBe(ids.length);
        clear = { saved, ids };
      } else if (op === "undo" && clear) {
        await clear.saved.undo();
        clear = undefined;
      } else if (op === "commit" && clear) {
        await clear.saved.commit();
        for (const id of clear.ids) if (!model.get(id)?.pinned) model.delete(id);
        clear = undefined;
      } else if (op === "scrub" && chosen && chosen.note !== SECRET_MASK) {
        setSecrets("e", { value: chosen.note });
        await scrubRuns();
        chosen.note = SECRET_MASK;
      }
      const page = await listRunPage();
      const visible = [...model.keys()].filter((id) => !clear?.ids.includes(id)).sort();
      expect(page.map((run) => run.id).sort(), `seed ${seed}, step ${i}, ${op}`).toEqual(visible);
      for (const run of page) {
        const row = model.get(run.id)!;
        expect([run.summary.state.at, !!run.pinnedAt], `seed ${seed}, step ${i}, ${op}, ${row.id}`).toEqual([row.state, row.pinned]);
      }
      if (chosen && visible.includes(chosen.id)) {
        const saved = await readRun(chosen.id);
        expect((saved?.items[0] as CaseResult).notes, `seed ${seed}, step ${i}, ${op}, ${chosen.id}`).toEqual([chosen.note]);
      }
    }
    await clear?.saved.undo();
    await closeRunsForTests();
    await result(indexedDB.deleteDatabase(RUNS_DB));
  }
  expect(quotaVictims).toBeGreaterThan(0);
});

it("a running run masks a secret that is new since its start, and the old one it was changed from", async () => {
  await desktop();
  const [first, second] = [marker("first"), marker("second")];
  setSecrets("e", { password: first });
  const { head } = suiteRecord(suite("live"));
  const writer = new RunWriter(head, { unit: "case runs", passed: 0, failed: 0, planned: 2 }, { listings: () => [] });
  setSecrets("e", { password: second });
  for (const [caseId, note] of [["one", first], ["two", second]]) writer.add(suiteRecord(suite("live", { caseId, notes: [note] })).items[0], { unit: "case runs", passed: 1, failed: 0, planned: 2 });
  await writer.finish(head);
  const items = (await readRun("live"))!.items as CaseResult[];
  expect(items.map((i) => i.notes)).toEqual([[SECRET_MASK], [SECRET_MASK]]);
  const all = await bytes();
  expect(all).not.toContain(first);
  expect(all).not.toContain(second);
});

it("masks a new query credential in earlier pieces even with non-Latin letters and JSON escapes", async () => {
  const token = '確認"試験\n東京-שיר';
  const first = suiteRecord(suite("quoted", { caseId: "a", notes: [token, JSON.stringify(token), encodeURIComponent(token)] }));
  await appendPieces({ ...first, state: { at: "running" }, listings: () => [] });
  const request = { method: "GET" as const, url: "https://api.test?api_key=" + encodeURIComponent(token), headers: [] };
  const next = suiteRecord(suite("quoted", { caseId: "b", outcome: { request, sentAt: date(), ok: false, error: "closed", durationMs: 1 } }));
  await appendPieces({ ...next, listings: () => [] });
  const items = (await readRun("quoted"))!.items as CaseResult[];
  expect(items[0].notes).toEqual([SECRET_MASK, JSON.stringify(SECRET_MASK), SECRET_MASK]);
});

it("flushes a megabyte of multibyte results before the two second timer", async () => {
  const { head, items } = suiteRecord(suite("wide", { notes: ["界".repeat(360_000)] }));
  const counts = { unit: "case runs" as const, passed: 1, failed: 0, planned: 1 };
  const writer = new RunWriter(head, counts, { listings: () => [] });
  try {
    await vi.waitFor(async () => expect((await readRun("wide"))?.items).toHaveLength(0));
    writer.add(items[0], counts);
    await vi.waitFor(async () => expect((await readRun("wide"))?.items.length).toBe(1), { timeout: 1200 });
  } finally {
    await writer.discard();
  }
});

it("a new token is looked for in every earlier piece, and only those that hold it are written again", async () => {
  const { head } = suiteRecord(suite("tokens"));
  const add = (caseId: string, token: string, note: string) => {
    const request = { method: "GET" as const, url: "https://api.test", headers: [["Authorization", `Bearer ${token}`]] as [string, string][] };
    const { items } = suiteRecord(suite("tokens", { caseId, notes: [note], outcome: { request, sentAt: date(), ok: false, error: "closed", durationMs: 1 } }));
    return appendPieces({ head, items, state: { at: "running" }, listings: () => [] });
  };
  await add("a", marker("t1"), "plain");
  await add("b", marker("t2"), `shows ${marker("t3")}`);
  const put = vi.spyOn(IDBObjectStore.prototype, "put");
  await add("c", marker("t3"), "plain");
  // The head, the new piece, and the one that showed the token.
  expect(put.mock.calls.filter(([value]) => value && typeof value === "object" && "seq" in value).map(([value]) => (value as { seq: number }).seq)).toEqual([2, 0, 3]);
  expect(await bytes()).not.toContain(marker("t3"));
});
