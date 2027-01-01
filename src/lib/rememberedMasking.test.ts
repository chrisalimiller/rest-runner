import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { forgetSecretsForTests, redactRunForStorage } from "./redactStorage";
import { captureRunEnvironment } from "./runEnvironment";
import { resetSecretStoreForTests, setSecrets } from "./secretStore";
import { SECRET_MASK } from "./secrets";
import { installFakeIndexedDb } from "./tools/fakeIndexedDbHelper";
import { newSuite } from "./testing/suites";
import { buildTestRun } from "./testing/testRun";
import { suiteRecord } from "./runs/record";
import { closeRunsForTests, RunWriter, startRunStore } from "./runs/runStore";
import { RUNS_DB } from "./runs/trim";
import { closeSheetsForTests, startSheets } from "./sheet/sheetStore";
import { SHEETS_DB } from "./sheet/sheetDb";

const secret = "made-up-remembered-value-7744";
const addSecret = () => setSecrets("env", { key: secret });
const removeSecret = () => resetSecretStoreForTests();
const masked = () => expect(redactRunForStorage({ note: `answer ${secret}` }).note).toBe(`answer ${SECRET_MASK}`);

beforeAll(installFakeIndexedDb);
beforeEach(() => {
  const data = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => void data.set(key, value), removeItem: (key: string) => void data.delete(key) });
  vi.stubGlobal("navigator", { storage: {} });
});
afterEach(async () => {
  vi.useRealTimers();
  await closeRunsForTests();
  await closeSheetsForTests();
  resetSecretStoreForTests();
  forgetSecretsForTests();
  for (const name of [RUNS_DB, SHEETS_DB]) await new Promise<void>((resolve) => { indexedDB.deleteDatabase(name).onsuccess = () => resolve(); });
  vi.unstubAllGlobals();
});

it("masks a removed secret captured when a run starts", () => {
  addSecret();
  captureRunEnvironment(null);
  removeSecret();
  masked();
});

it("masks a removed secret captured by the run writer", async () => {
  const date = new Date().toISOString();
  const run = buildTestRun({ id: "run", suite: newSuite("suite"), columns: [], iterations: 1, startedAt: date, finishedAt: date, end: "completed", results: [] });
  const { head } = suiteRecord(run);
  addSecret();
  const writer = new RunWriter(head, { unit: "case runs", passed: 0, failed: 0, planned: 0 }, { listings: () => [] });
  removeSecret();
  masked();
  await writer.finish(head);
});

it("masks a removed secret captured when the run store starts", () => {
  addSecret();
  startRunStore();
  removeSecret();
  masked();
});

it("masks a removed secret after the sheet store observes it settle", async () => {
  await startSheets();
  vi.useFakeTimers();
  addSecret();
  await vi.advanceTimersByTimeAsync(10_000);
  removeSecret();
  masked();
});
