// Security re-check of 242a8201. Runs on the branch and on origin/beta/ux. Made-up secrets only.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { result } from "./idb";
import { SECRET_MASK } from "./secrets";
import { newRequest } from "./defaults";
import { forgetSecretsForTests } from "./redactStorage";
import { flowListings } from "./flows/flowRunStore";
import { csvListings } from "./runStore";
import { addRunColumn, closeRunsForTests, readRun, RunWriter, scrubRuns } from "./runs/runStore";
import { ALL_STORES, RUNS_DB } from "./runs/trim";
import { createFakeBackend, initSecretStore, resetSecretStoreForTests, setBackend, setSecrets } from "./secretStore";
import { installFakeIndexedDb } from "./tools/fakeIndexedDbHelper";

beforeAll(async () => {
  await installFakeIndexedDb();
});
beforeEach(() => {
  const local = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (k: string) => local.get(k) ?? null, setItem: (k: string, v: string) => void local.set(k, v), removeItem: (k: string) => void local.delete(k) });
});
afterEach(async () => {
  await closeRunsForTests();
  await new Promise((resolve) => (indexedDB.deleteDatabase(RUNS_DB).onsuccess = resolve));
  resetSecretStoreForTests();
  forgetSecretsForTests();
  vi.unstubAllGlobals();
});

async function desktop(): Promise<void> {
  vi.stubGlobal("window", { __TAURI_INTERNALS__: {} });
  setBackend(createFakeBackend());
  await initSecretStore();
}

async function dump(): Promise<string> {
  const db = await result(indexedDB.open(RUNS_DB));
  let out = "";
  for (const store of ALL_STORES) {
    const rows = await result(db.transaction(store).objectStore(store).getAll() as IDBRequest<{ json?: Uint8Array }[]>);
    for (const row of rows) out += (row.json ? new TextDecoder().decode(row.json) : JSON.stringify(row)) + "\n";
  }
  db.close();
  return out;
}

const outcome = (body: string, url = "https://example.test/x") => ({
  ok: true as const,
  sentAt: "2027-01-01T00:00:00.000Z",
  request: { method: "GET" as const, url, headers: [] as [string, string][] },
  response: { status: 200, statusText: "OK", headers: [] as [string, string][], body, sizeBytes: body.length, durationMs: 1, finalUrl: url },
});
const item = (index: number, body: string, url?: string) => ({ key: `row:${index}`, item: { index, vars: {}, outcome: outcome(body, url), failed: false, notes: [] } as never });
const head = (id: string) => ({
  kind: "csv" as const,
  run: { id, requestId: "r", request: { ...newRequest(), id: "r" }, csvName: "a.csv", csvId: "a", columns: [], totalRows: 2, options: {}, startedAt: new Date().toISOString(), finishedAt: new Date().toISOString(), end: "completed", log: [], passed: 0, failed: 0, completed: 0, notes: [] } as never,
});
const counts = { unit: "rows" as const, passed: 0, failed: 0, planned: 2 };
/** Writes what waits and leaves the run marked as running. */
const flush = (w: RunWriter, h: ReturnType<typeof head>) => w.finish(h, { at: "running" });

describe("a running run", () => {
  it("keeps a secret masked after it is edited by one character, then scrubbed", async () => {
    await desktop();
    const h = head("edit");
    const w = new RunWriter(h, counts, { listings: csvListings });
    await flush(w, h);
    setSecrets("env", { token: "fixture-midrun-value-4471" });
    w.add(item(0, "Echo fixture-midrun-value-4471"), counts);
    await flush(w, h);
    expect(await dump()).not.toContain("fixture-midrun-value-4471");
    setSecrets("env", { token: "fixture-midrun-value-4472" });
    await scrubRuns();
    expect(await dump()).not.toContain("fixture-midrun-value-4471");
  });

  it("masks an earlier row when its API key name is learned later", async () => {
    await desktop();
    const h = head("key-name");
    const w = new RunWriter(h, counts, { listings: csvListings });
    await flush(w, h);
    w.add(item(0, "first", "https://example.test/a?zz=fixture-query-value-8812"), counts);
    await flush(w, h);
    const later = item(1, "second");
    Object.assign(later.item as object, { def: { ...newRequest(), auth: { type: "apikey", key: "zz", value: "fixture-typed-value-9034", addTo: "query" } } });
    w.add(later, counts);
    await flush(w, h);
    expect(await dump()).not.toContain("fixture-query-value-8812");
  });

  it("keeps a column added to it through a scrub", async () => {
    await desktop();
    setSecrets("env", { token: "fixture-column-secret-5521" });
    const h = head("column");
    const w = new RunWriter(h, counts, { listings: csvListings });
    const answer = '{"n":"plain","echo":"fixture-column-secret-5521"}';
    w.add(item(0, answer), counts);
    await flush(w, h);
    await addRunColumn("column", { id: "c", label: "N", path: "$.n", from: "body" } as never, new Map([[0, outcome(answer)]]));
    const cells = async () => ((await readRun("column"))!.items[0] as { captures?: unknown[] }).captures?.length ?? 0;
    expect(await cells()).toBe(1);
    setSecrets("env", { other: "fixture-unrelated-0001" });
    await scrubRuns();
    expect(await cells()).toBe(1);
  });
});


describe("scrubbing saved runs", () => {
  it.each(["running", "broken", "finished"])("never unmasks an existing row or added capture in a %s run", async (state) => {
    await desktop();
    const oldSecret = "fixture-old-secret-4815";
    const newSecret = "fixture-new-secret-1623";
    setSecrets("env", { token: oldSecret });
    const h = head(state);
    const w = new RunWriter(h, counts, { listings: csvListings });
    const answer = JSON.stringify({ n: oldSecret, other: newSecret });
    w.add(item(0, answer), counts);
    await flush(w, h);
    await addRunColumn(state, { id: "c", label: "N", path: "$.n", from: "body" } as never, new Map([[0, outcome(answer)]]));
    if (state === "finished") await w.finish(h, { at: "ended", finishedAt: new Date().toISOString(), how: "completed" });
    if (state === "broken") await closeRunsForTests();
    const before = JSON.stringify((await readRun(state))!.items);
    expect(before).toContain(SECRET_MASK);
    expect(before).not.toContain(oldSecret);
    expect(before).toContain(newSecret);
    expect(before).toContain("captures");
    setSecrets("env", { token: newSecret });
    await scrubRuns();
    const after = JSON.stringify((await readRun(state))!.items);
    expect(after).toBe(before.replaceAll(newSecret, SECRET_MASK));
    expect(after).not.toContain(oldSecret);
  });
});

const flowHead = (id: string) => ({ kind: "flow" as const, run: { id, flowId: "f", flowName: "F", flow: { id: "f", name: "F", nodes: [], edges: [] }, vars: {}, log: [], startedAt: new Date().toISOString(), finishedAt: new Date().toISOString(), end: "cancelled", steps: 2, passedSteps: 0, failedSteps: 0 } as never });
/** A flow's request step as the flow job saves it: its report holds the suite made of the saved request. */
const step = (index: number, url: string, auth: object = { type: "none" }, body = "answer") => ({
  key: `step:${index}`,
  item: { index, nodeId: `n${index}`, nodeType: "request", label: "R", status: "passed", startedAt: new Date().toISOString(), durationMs: 1, varsBefore: {}, varsAfter: {}, notes: [],
    child: { suite: { id: "s", name: "S", cases: [{ id: "c", request: { ...newRequest(), url: "{{base}}", auth } }] }, results: [{ outcome: outcome(body, url) }] } } as never,
});

describe("a running flow", () => {
  it("masks an earlier step when a later step names the API key", async () => {
    await desktop();
    const h = flowHead("flow-key");
    const w = new RunWriter(h, counts, { listings: flowListings });
    await w.finish(h, { at: "running" });
    w.add(step(0, "https://example.test/a?zz=fixture-query-value-8812"), counts);
    await w.finish(h, { at: "running" });
    w.add(step(1, "https://example.test/b", { type: "apikey", key: "zz", value: "fixture-typed-value-9034", addTo: "query" }), counts);
    await w.finish(h, { at: "ended", finishedAt: new Date().toISOString(), how: "completed" });
    expect((await dump()).includes("fixture-query-value-8812")).toBe(false);
  });

  it("keeps a secret masked after it is edited by one character", async () => {
    await desktop();
    const h = flowHead("flow-edit");
    const w = new RunWriter(h, counts, { listings: flowListings });
    await w.finish(h, { at: "running" });
    setSecrets("env", { token: "fixture-midrun-value-4471" });
    w.add(step(0, "https://example.test/a", undefined, "Echo fixture-midrun-value-4471"), counts);
    await w.finish(h, { at: "running" });
    expect((await dump()).includes("fixture-midrun-value-4471")).toBe(false);
    setSecrets("env", { token: "fixture-midrun-value-4472" });
    await scrubRuns();
    expect((await dump()).includes("fixture-midrun-value-4471")).toBe(false);
  });
});
