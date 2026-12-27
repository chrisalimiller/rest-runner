import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { commitImport } from "./importCommit";
import { defaultChoice, scanText } from "./importFlow";
import { recordEnvironmentSave, setPendingWrites, storePendingEnvironments, storePendingWrites } from "./pendingWrites";

const data = new Map<string, string>();
beforeEach(() => {
  data.clear();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  });
});
afterEach(() => setPendingWrites(null));

const choices = () => scanText("env.json", JSON.stringify({ app: "rest-runner", version: 2, collections: [], environments: [{ id: "e", name: "Imported", vars: [] }] }), "1").items.map(defaultChoice);

describe("importing while a request has a refused change", () => {
  it("writes nothing when it still cannot be stored, and says what to do", async () => {
    setPendingWrites(() => false);
    await expect(commitImport(choices())).rejects.toThrow(/unsaved changes to requests must be stored first.*Freeing space/i);
    expect(data.size).toBe(0);
  });

  it("stores the refused change first, then imports", async () => {
    const order: string[] = [];
    setPendingWrites(() => {
      order.push(`flush with ${data.size} keys`);
      return true;
    });
    await commitImport(choices());
    expect(order).toEqual(["flush with 0 keys"]);
    expect(data.get("rest-runner.environments")).toContain("Imported");
  });
});

describe("which refused change is still waiting", () => {
  const retry = (environments: boolean, all: boolean) =>
    setPendingWrites(() => {
      recordEnvironmentSave(environments);
      return all;
    });

  it("lets a run start when only something else is refused, but not an import", () => {
    retry(true, false);
    expect(storePendingEnvironments()).toBe(true);
    expect(storePendingWrites()).toBe(false);
  });

  it("stops both when environments are refused, and forgets it by the next try", () => {
    retry(false, false);
    expect(storePendingEnvironments()).toBe(false);
    expect(storePendingWrites()).toBe(false);
    retry(true, true);
    expect(storePendingEnvironments()).toBe(true);
    expect(storePendingWrites()).toBe(true);
  });
});
