// The real lookupStore on an in-memory IndexedDB.
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { closeRunsForTests, setPinned, trimRuns } from "../runs/runStore";
import { installFakeIndexedDb } from "./fakeIndexedDbHelper";
import { clearLookups, countLookups, deleteLookups, getLookup, LISTED_LOOKUPS, listLookups, saveLookup } from "./lookupStore";
import type { LookupRecord } from "./types";

beforeAll(async () => {
  await installFakeIndexedDb();
});
afterEach(async () => {
  vi.restoreAllMocks();
  await closeRunsForTests();
});

const start = Date.now() - 60 * 60_000;
const at = (minute: number) => new Date(start + minute * 60_000).toISOString();

function lookup(id: string, toolId: string, startedAt: string, extra: Partial<LookupRecord> = {}): LookupRecord {
  return {
    id,
    toolId,
    toolName: toolId,
    startedAt,
    inputs: {},
    stopped: false,
    results: [{ callId: "a", name: "A", state: "done", status: 200, response: { status: 200, statusText: "OK", headers: [], body: `{"id":"${id}"}`, sizeBytes: 10, durationMs: 1 } }],
    ...extra,
  };
}

const ids = async (toolId: string) => (await listLookups(toolId)).map((r) => r.id);

describe("a tool's saved lookups", () => {
  it("lists the newest 20 of a tool and keeps the older ones", async () => {
    for (let i = 0; i < 25; i++) await saveLookup(lookup(`a${String(i).padStart(2, "0")}`, "A", at(i)));
    await saveLookup(lookup("b1", "B", at(1)));
    expect(await ids("A")).toEqual(Array.from({ length: LISTED_LOOKUPS }, (_, i) => `a${String(24 - i).padStart(2, "0")}`));
    expect(await countLookups("A")).toBe(25);
    expect(await getLookup("a00")).toEqual(lookup("a00", "A", at(0)));
    expect(await ids("B")).toEqual(["b1"]);
  });

  it("Clear history removes the ones the list does not show too, but none made after it", async () => {
    await saveLookup(lookup("late", "A", at(40)));
    await clearLookups("A", at(24));
    expect(await ids("A")).toEqual(["late"]);
    expect(await countLookups("A")).toBe(1);
    expect(await ids("B")).toEqual(["b1"]);
  });

  it("clears one tool without touching another or a pinned lookup", async () => {
    await saveLookup(lookup("keep", "A", at(41)));
    await setPinned("keep", true);
    await clearLookups("A");
    expect(await ids("A")).toEqual(["keep"]);
    await deleteLookups(["keep"]);
    expect(await ids("A")).toEqual([]);
    expect(await ids("B")).toEqual(["b1"]);
  });

  it("writes nothing with history off", async () => {
    expect(await saveLookup(lookup("off", "OFF", at(1)), false)).toBe(false);
    expect(await getLookup("off")).toBeUndefined();
  });

  it("keeps an imported sample, however old its answers are", async () => {
    await saveLookup(lookup("sample", "S", "2020-01-01T00:00:00.000Z", { sample: true }));
    await saveLookup(lookup("old", "S", "2020-01-01T00:00:00.000Z"));
    await trimRuns();
    expect(await ids("S")).toEqual(["sample"]);
  });
});
