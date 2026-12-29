// Saved runs under every operation at once, in made-up orders: what is stored must always add up.
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { forgetSecretsForTests } from "../redactStorage";
import { createFakeBackend, initSecretStore, resetSecretStoreForTests, setBackend, setSecrets } from "../secretStore";
import { newSuite } from "../testing/suites";
import { buildTestRun, type TestRun } from "../testing/testRun";
import { saveTestRun } from "../testing/testRunStore";
import type { CaseResult } from "../testing/types";
import { installFakeIndexedDb } from "../tools/fakeIndexedDbHelper";
import { listing, OWN_STEP, suiteRecord, type StoredPiece, type StoredRun } from "./record";
import { appendPieces, clearRuns, closeRunsForTests, deleteRuns, scrubRuns, setPinned, trimRuns } from "./runStore";
import { ALL_STORES, RUNS_DB } from "./trim";

const DAY = 24 * 60 * 60_000;
const ago = (days: number) => new Date(Date.now() - days * DAY).toISOString();

beforeAll(async () => void (await installFakeIndexedDb()));
beforeEach(() => {
  const stored = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (k: string) => stored.get(k) ?? null, setItem: (k: string, v: string) => void stored.set(k, v), removeItem: (k: string) => void stored.delete(k) });
  vi.stubGlobal("window", { __TAURI_INTERNALS__: {} });
});
afterEach(async () => {
  await closeRunsForTests();
  await new Promise((resolve) => (indexedDB.deleteDatabase(RUNS_DB).onsuccess = resolve));
  resetSecretStoreForTests();
  forgetSecretsForTests();
  vi.unstubAllGlobals();
});

function suiteRun(id: string, days: number, caseId: string, note: string): TestRun {
  const startedAt = ago(days);
  const result: CaseResult = { iteration: 0, rowIndex: null, repeatIndex: 0, caseId, caseName: caseId, caseIndex: 0, vars: {}, checks: [], passed: true, notes: [note], startedAt, durationMs: 1 };
  return buildTestRun({ id, suite: { ...newSuite("Smoke"), id: "s1" }, columns: [], iterations: 1, startedAt, finishedAt: startedAt, end: "completed", results: [result] });
}

async function stored() {
  const db = await new Promise<IDBDatabase>((resolve) => (indexedDB.open(RUNS_DB).onsuccess = (e) => resolve((e.target as IDBOpenDBRequest).result)));
  const tx = db.transaction(ALL_STORES);
  const [runs, pieces, listings] = await Promise.all(ALL_STORES.map((s) => new Promise<unknown[]>((resolve) => (tx.objectStore(s).getAll().onsuccess = (e) => resolve((e.target as IDBRequest<unknown[]>).result)))));
  db.close();
  return { runs: runs as StoredRun[], pieces: pieces as StoredPiece[], listings: listings as { runId: string }[] };
}

it("saving, masking, pinning, clearing, trimming and deleting at the same time leave right sizes and no orphans", async () => {
  setBackend(createFakeBackend());
  await initSecretStore();
  let seed = 20261226;
  const rand = (n: number) => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) >> 8) % n;
  let secrets = 0;
  let masked = 0;
  for (let round = 0; round < 25; round++) {
    let jobs: Promise<unknown>[] = [];
    const cleared: Awaited<ReturnType<typeof clearRuns>>[] = [];
    const finish = async () => {
      await Promise.all(jobs);
      jobs = [];
    };
    for (let i = 0; i < 14; i++) {
      const id = ["a", "b", "c", "d"][rand(4)];
      const run = suiteRun(id, rand(29), `c${rand(3)}`, `${"x".repeat(rand(2000))} hidden-made-up-${secrets + rand(3)}. é`);
      switch (rand(9)) {
        case 0:
          jobs.push(saveTestRun(run));
          break;
        case 1:
          jobs.push(appendPieces({ ...suiteRecord(run), state: rand(2) ? { at: "running" } : undefined, listings: () => [listing(id, OWN_STEP, "suite", "s1", ago(1), {})] }));
          break;
        case 2:
          jobs.push(setPinned(id, rand(2) === 1));
          break;
        case 3:
          jobs.push(deleteRuns([id]));
          break;
        case 4:
          // One that saved runs may already show, so that there is something to mask again.
          setSecrets("env", { token: `hidden-made-up-${secrets++}.` });
          jobs.push(scrubRuns().then((n) => (masked += n)));
          break;
        case 5:
          jobs.push(trimRuns(Date.now(), { ageMs: rand(30) * DAY, bytes: 3000 }));
          break;
        case 6:
          jobs.push(clearRuns().then((c) => cleared.push(c)));
          break;
        case 7:
          const next = cleared.pop();
          if (next) jobs.push(next.undo());
          break;
        default:
          jobs.push(cleared.pop()?.commit() ?? Promise.resolve());
      }
      if (rand(3) === 0) await finish();
      else await new Promise((resolve) => setTimeout(resolve, 0));
    }
    await finish();
    masked += await scrubRuns();
    const { runs, pieces, listings } = await stored();
    const wrong = runs.flatMap((r) => {
      const own = pieces.filter((p) => p.runId === r.id);
      return [
        own.reduce((n, p) => n + p.json.byteLength, 0) !== r.bytes && "size",
        own.find((p) => p.seq === 0)?.json.byteLength !== r.headBytes && "head size",
        !!r.pinnedAt && !!r.trimAt && "pinned, but may be trimmed",
        !r.pinnedAt && !r.trimAt && r.summary.state.at !== "running" && "can never be trimmed",
        own.some((p) => p.maskedAt < r.maskedAt) && "counts as masked, but is not",
      ].flatMap((w) => (w ? [`${r.id}: ${w}`] : []));
    });
    const orphans = [...pieces, ...listings].filter((p) => !runs.some((r) => r.id === p.runId)).map((p) => `${p.runId}: left behind`);
    expect([...wrong, ...orphans], `round ${round}`).toEqual([]);
  }
  expect(masked, "runs were masked again").toBeGreaterThan(20);
}, 30_000);
