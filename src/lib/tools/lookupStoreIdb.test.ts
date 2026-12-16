// The real lookupStore on an in-memory IndexedDB: `npm i --no-save fake-indexeddb@6.2.9` (it is not a project dependency); the suite skips without it.
import { afterEach, describe, expect, it, vi } from "vitest";
import { installFakeIndexedDb } from "./fakeIndexedDbHelper";
import { clearLookups, deleteLookups, getLookup, listLookups, MAX_LOOKUPS_PER_TOOL, saveLookup } from "./lookupStore";
import type { LookupRecord } from "./types";

const hasIdb = await installFakeIndexedDb();

const at = (minute: number) => new Date(Date.UTC(2026, 0, 1, 0, minute)).toISOString();

function lookup(id: string, toolId: string, startedAt: string): LookupRecord {
  return {
    id,
    toolId,
    toolName: toolId,
    startedAt,
    inputs: {},
    stopped: false,
    results: [{ callId: "a", name: "A", state: "done", status: 200, response: { status: 200, statusText: "OK", headers: [], body: `{"id":"${id}"}`, sizeBytes: 10, durationMs: 1 } }],
  };
}

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/** A `rest-runner-tests` database as version 3 left it: the five stores, no index. The connection stays open. */
function seedVersion3(records: Record<string, unknown[]>): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open("rest-runner-tests", 3);
    open.onupgradeneeded = () => {
      for (const name of ["summaries", "runs", "flow-summaries", "flow-runs", "tool-lookups"]) {
        const store = open.result.createObjectStore(name, { keyPath: "id" });
        for (const r of records[name] ?? []) store.put(r);
      }
    };
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
}

async function readAll(name: string): Promise<unknown[]> {
  const db = await request(indexedDB.open("rest-runner-tests"));
  const all = await request(db.transaction(name).objectStore(name).getAll());
  db.close();
  return all;
}

/** Spies on every way to read a whole object store, and on index reads, so a test can see what a call scanned. */
function spyReads() {
  return {
    storeGetAll: vi.spyOn(IDBObjectStore.prototype, "getAll"),
    storeGetAllKeys: vi.spyOn(IDBObjectStore.prototype, "getAllKeys"),
    storeCursor: vi.spyOn(IDBObjectStore.prototype, "openCursor"),
    storeKeyCursor: vi.spyOn(IDBObjectStore.prototype, "openKeyCursor"),
    indexGetAll: vi.spyOn(IDBIndex.prototype, "getAll"),
    indexGetAllKeys: vi.spyOn(IDBIndex.prototype, "getAllKeys"),
    indexKeyCursor: vi.spyOn(IDBIndex.prototype, "openKeyCursor"),
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

// One database for the file, in order: these tests build on the version 3 fixture the first one seeds.
describe.skipIf(!hasIdb)("tool lookup history on the tool/time index", () => {
  // Tool A has a tie (a2 and a3 started in the same minute); tool B is the unrelated one.
  const a = [lookup("a1", "A", at(1)), lookup("a3", "A", at(2)), lookup("a2", "A", at(2)), lookup("a4", "A", at(3))];
  const b = [lookup("b1", "B", at(1)), lookup("b2", "B", at(5))];
  const testRun = { id: "run1", startedAt: at(1), name: "suite" };
  const flowRun = { id: "flow1", startedAt: at(1), name: "flow" };
  /** What version 3's listLookups returned: getAll in id order, filtered, then a stable newest-first sort. */
  const version3List = (all: LookupRecord[], toolId: string) =>
    [...all].sort((x, y) => (x.id < y.id ? -1 : 1)).filter((r) => r.toolId === toolId).sort((x, y) => y.startedAt.localeCompare(x.startedAt));

  it("refuses to upgrade while another window holds version 3, with the existing message", async () => {
    const held = await seedVersion3({ "tool-lookups": [...a, ...b], summaries: [testRun], runs: [testRun], "flow-summaries": [flowRun], "flow-runs": [flowRun] });
    await expect(listLookups("A")).rejects.toThrow("another REST Runner window is holding the run history open");
    held.close();
  });

  it("upgrades a version 3 database without losing a lookup, and leaves test and flow runs alone", async () => {
    const listed = await listLookups("A");
    expect(listed).toEqual(version3List([...a, ...b], "A"));
    expect(listed.map((r) => r.id)).toEqual(["a4", "a2", "a3", "a1"]);
    expect(await listLookups("B")).toEqual(version3List([...a, ...b], "B"));
    expect(await readAll("summaries")).toEqual([testRun]);
    expect(await readAll("runs")).toEqual([testRun]);
    expect(await readAll("flow-summaries")).toEqual([flowRun]);
    expect(await readAll("flow-runs")).toEqual([flowRun]);
    const db = await request(indexedDB.open("rest-runner-tests"));
    expect(db.version).toBe(4);
    expect([...db.transaction("tool-lookups").objectStore("tool-lookups").indexNames]).toEqual(["toolId-startedAt"]);
    db.close();
  });

  it("lists, trims and clears without reading the whole store", async () => {
    const reads = spyReads();
    await listLookups("A");
    await saveLookup(lookup("a5", "A", at(4)));
    await clearLookups("nobody");
    expect(reads.storeGetAll).not.toHaveBeenCalled();
    expect(reads.storeGetAllKeys).not.toHaveBeenCalled();
    expect(reads.storeCursor).not.toHaveBeenCalled();
    expect(reads.storeKeyCursor).not.toHaveBeenCalled();
    // Each index read is bounded to the one tool's keys: B's lookups are outside every range used.
    const ranges = [...reads.indexGetAll.mock.calls, ...reads.indexGetAllKeys.mock.calls, ...reads.indexKeyCursor.mock.calls].map((c) => c[0] as IDBKeyRange);
    expect(ranges).toHaveLength(3);
    for (const range of ranges) for (const r of b) expect(range.includes([r.toolId, r.startedAt])).toBe(false);
  });

  it("keeps the newest 20 of each tool, dropping the later id first among lookups that started together", async () => {
    // A now holds a1..a5; 17 more push it to 22, so two go: a1, then from the a2/a3 tie a3, as version 3 chose.
    for (let i = 0; i < 17; i++) await saveLookup(lookup(`a-new-${String(i).padStart(2, "0")}`, "A", at(10 + i)));
    const keptA = (await listLookups("A")).map((r) => r.id);
    expect(keptA).toHaveLength(MAX_LOOKUPS_PER_TOOL);
    expect(keptA).not.toContain("a1");
    expect(keptA).not.toContain("a3");
    expect(keptA.slice(-3)).toEqual(["a5", "a4", "a2"]);
    for (let i = 0; i < 3; i++) await saveLookup(lookup(`b-new-${i}`, "B", at(20 + i)));
    expect((await listLookups("B")).map((r) => r.id)).toEqual(["b-new-2", "b-new-1", "b-new-0", "b2", "b1"]);
  });

  it("trims a tie the same way version 3 did", async () => {
    // 21 lookups of one tool at the same time: version 3 sorted newest first (stable, id order) and dropped the last one, the highest id.
    for (let i = 0; i < MAX_LOOKUPS_PER_TOOL + 1; i++) await saveLookup(lookup(`t${String(i).padStart(2, "0")}`, "T", at(1)));
    const kept = (await listLookups("T")).map((r) => r.id);
    expect(kept).toEqual(Array.from({ length: MAX_LOOKUPS_PER_TOOL }, (_, i) => `t${String(i).padStart(2, "0")}`));
  });

  it("deletes chosen lookups and clears one tool without touching another", async () => {
    await deleteLookups(["b1"]);
    expect((await listLookups("B")).map((r) => r.id)).not.toContain("b1");
    await clearLookups("A");
    expect(await listLookups("A")).toEqual([]);
    expect(await listLookups("B")).toHaveLength(4);
  });

  it("writes nothing with history off", async () => {
    expect(await saveLookup(lookup("off", "OFF", at(1)), false)).toBe(false);
    expect(await listLookups("OFF")).toEqual([]);
  });

  it("reads one lookup by id, as the list gives it, and nothing for an id it does not keep", async () => {
    await saveLookup(lookup("by-id", "ID", at(1)));
    expect(await getLookup("by-id")).toEqual((await listLookups("ID"))[0]);
    await clearLookups("ID");
    expect(await getLookup("by-id")).toBeUndefined();
  });
});
