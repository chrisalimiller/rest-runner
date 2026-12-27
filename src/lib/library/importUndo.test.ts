import { beforeEach, describe, expect, it, vi } from "vitest";
import { commitImport, revertList } from "../importCommit";
import { defaultChoice, scanText } from "../importFlow";
import { newSuite } from "../testing/suites";
import { libraryStore, updateList } from "./libraryStore";

const data = new Map<string, string>();
let refused: string[] = [];
/** Text that is too long for storage. */
let tooLong: string | null = null;
beforeEach(() => {
  data.clear();
  refused = [];
  tooLong = null;
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => data.get(k) ?? null,
    removeItem: (k: string) => void data.delete(k),
    setItem: (k: string, v: string) => {
      if (refused.includes(k) || (tooLong && v.includes(tooLong))) throw new Error("full");
      data.set(k, v);
    },
  });
  libraryStore.update((now) => ({ projects: now.projects, collections: [], suites: [newSuite("Mine")], flows: [], tools: [] }));
});

const fileWith = (environments: object[]) => JSON.stringify({ app: "rest-runner", version: 4, collections: [{ id: "c", name: "From file", items: [] }], environments, suites: [{ ...newSuite("Theirs"), id: "theirs" }], flows: [] });
const choices = (environments: object[] = []) => scanText("workspace.json", fileWith(environments), "1").items.map(defaultChoice);
const withEnvironment = () => choices([{ id: "e", name: "Theirs", vars: [] }]);
const suites = () => libraryStore.get().suites.map((s) => s.name);
const storedSuites = () => (JSON.parse(data.get("rest-runner.test-suites")!) as { name: string }[]).map((s) => s.name);

describe("an import through the library store", () => {
  it("shows at once, and Undo puts everything back", async () => {
    const before = libraryStore.get();
    const done = await commitImport(choices());
    expect(suites()).toEqual(["Mine", "Theirs"]);
    expect(storedSuites()).toEqual(["Mine", "Theirs"]);
    expect(done.undo()).toBe(true);
    expect(libraryStore.get()).toEqual(before);
    expect(storedSuites()).toEqual(["Mine"]);
  });

  it("keeps what was changed between the import and its Undo", async () => {
    const done = await commitImport(choices());
    updateList("suites", (list) => [...list.map((s) => (s.name === "Mine" ? { ...s, name: "Mine, edited" } : s)), newSuite("Added since")]);
    expect(done.undo()).toBe(true);
    expect(suites()).toEqual(["Mine, edited", "Added since"]);
    expect(storedSuites()).toEqual(["Mine, edited", "Added since"]);
    expect(libraryStore.get().collections).toEqual([]);
  });

  it.each(["rest-runner.collections", "rest-runner.test-suites", "rest-runner.environments"])("changes nothing when storage refuses %s", async (key) => {
    const before = libraryStore.get();
    const texts = JSON.stringify([...data].filter(([k]) => k !== "rest-runner.environments").sort());
    refused = [key];
    await expect(commitImport(withEnvironment())).rejects.toThrow("local storage is full");
    expect(libraryStore.get()).toEqual(before);
    expect(JSON.stringify([...data].filter(([k]) => k !== "rest-runner.environments").sort())).toBe(texts);
  });

  it("changes nothing when the environments are refused while an earlier change waits for room", async () => {
    tooLong = "A long text";
    updateList("suites", (list) => list.map((s) => ({ ...s, description: "A long text" })));
    const before = libraryStore.get();
    refused = ["rest-runner.environments"];
    const replace = withEnvironment().map((c) => (c.item.kind === "suite" ? { ...c, name: "Mine", resolution: "replace" as const } : c));
    const text = data.get("rest-runner.test-suites");
    await expect(commitImport(replace)).rejects.toThrow("local storage is full");
    expect(libraryStore.get()).toEqual(before);
    expect(data.get("rest-runner.test-suites")).toBe(text);
    tooLong = null;
    expect(libraryStore.store("suites")).toBe(true);
    expect(data.get("rest-runner.test-suites")).toContain("A long text");
  });

  it("can be undone later when storage refuses the Undo", async () => {
    const done = await commitImport(choices());
    refused = ["rest-runner.test-suites"];
    expect(done.undo()).toBe(false);
    expect(suites()).toEqual(["Mine", "Theirs"]);
    refused = [];
    expect(done.undo()).toBe(true);
    expect(suites()).toEqual(["Mine"]);
  });
});

describe("taking an import out of a list", () => {
  const item = (id: string, v = 1) => ({ id, v });
  const a = item("a");
  const b = item("b");
  const c = item("c");

  it("brings back what the import replaced, in its place", () => {
    const newB = item("b", 2);
    const landed = [a, newB, c];
    expect(revertList([a, b], landed, landed)).toEqual([a, b]);
    expect(revertList([a, b], landed, [item("a", 5), newB, c])).toEqual([item("a", 5), b]);
    expect(revertList([a, b], [a, c], [a, c, item("d")])).toEqual([a, b, item("d")]);
  });

  it("brings back what the import replaced, also when that was edited or deleted since", () => {
    const landed = [a, item("b", 2), c];
    expect(revertList([a, b], landed, [a, item("b", 3), c])).toEqual([a, b]);
    expect(revertList([a, b], landed, [item("a", 5), c])).toEqual([item("a", 5), b]);
  });

  it("keeps an imported item that was edited, and leaves a deleted one deleted", () => {
    const landed = [a, b, c];
    expect(revertList([a, b], landed, [b, item("c", 9)])).toEqual([b, item("c", 9)]);
  });
});
