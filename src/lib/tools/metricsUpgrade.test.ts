// The one-time upgrade of a version 1 metrics database: `npm i --no-save fake-indexeddb@6.2.9`; the suite skips without it.
import { beforeAll, describe, expect, it } from "vitest";
import { ACTIVE_ENV_KEY } from "../storage";
import { ENVIRONMENTS_KEY } from "../environments";
import { installFakeIndexedDb } from "./fakeIndexedDbHelper";
import { METRICS_DB, seriesFor } from "./metricsStore";
import { TOOLS_KEY } from "./tools";

const hasIdb = await installFakeIndexedDb();

const old = (toolId: string, metricKey: string, at: number, value: number) => ({ toolId, metricKey, at, value });
const PLAIN = '["b","$.v"]';

/** A version 1 database as the app before this change left it. */
function seed(points: object[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(METRICS_DB, 1);
    open.onupgradeneeded = () => open.result.createObjectStore("points", { keyPath: ["toolId", "metricKey", "at"] }).createIndex("by-at", "at");
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const tx = open.result.transaction("points", "readwrite");
      for (const p of points) tx.objectStore("points").put(p);
      tx.oncomplete = () => {
        open.result.close();
        resolve();
      };
    };
  });
}

describe.skipIf(!hasIdb)("upgrading stored readings", () => {
  beforeAll(async () => {
    const m = new Map<string, string>([
      [ENVIRONMENTS_KEY, JSON.stringify([{ id: "staging", name: "Staging", vars: [] }])],
      [ACTIVE_ENV_KEY, JSON.stringify("staging")],
      [
        TOOLS_KEY,
        JSON.stringify([
          { id: "stored", settings: { environmentId: "staging" } },
          { id: "gone", settings: { environmentId: "deleted" } },
          { id: "none", settings: { environmentId: null } },
          { id: "follows", settings: { environment: { kind: "follow" } } },
        ]),
      ],
    ]);
    globalThis.localStorage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) } as Storage;
    await seed([
      old("stored", PLAIN, 1, 10),
      // Two old keys for one value (one written without trimming its empty parts): they become one.
      old("stored", '["b","$.v",null,null]', 2, 20),
      old("stored", '["b","$.v",null,null]', 1, 11),
      old("stored", '["b","$.v",null,"web",null,"scope"]', 1, 5),
      old("gone", PLAIN, 1, 30),
      old("none", PLAIN, 1, 40),
      old("follows", PLAIN, 1, 50),
      old("no-such-tool", PLAIN, 1, 60),
    ]);
  });

  const values = async (toolId: string, key: string) => (await seriesFor(toolId, key)).map((p) => p.value);

  it("moves each tool's readings to the environment the tool had, and loses none", async () => {
    expect(await values("stored", '["b","$.v",null,null,null,null,"staging"]')).toEqual([expect.any(Number), 20]);
    expect(await values("stored", '["b","$.v",null,"web",null,"scope","staging"]')).toEqual([5]);
    expect(await values("gone", '["b","$.v",null,null,null,null,"deleted"]')).toEqual([30]);
    expect(await values("follows", '["b","$.v",null,null,null,null,"staging"]')).toEqual([50]);
    expect(await values("none", PLAIN)).toEqual([40]);
    expect(await values("no-such-tool", PLAIN)).toEqual([60]);
    expect(await values("stored", PLAIN)).toEqual([]);
  });
});
