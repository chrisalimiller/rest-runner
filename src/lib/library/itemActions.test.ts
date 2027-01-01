import { beforeEach, describe, expect, it, vi } from "vitest";

const data = new Map<string, string>();
beforeEach(() => {
  data.clear();
  vi.resetModules();
  vi.stubGlobal("localStorage", { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k) });
  data.set("rest-runner.projects", JSON.stringify([{ id: "p", name: "People" }, { id: "o", name: "Orders" }]));
});
const LISTS = { suite: "suites", flow: "flows", tool: "tools" } as const;
const KINDS = ["suite", "flow", "tool"] as const;
const start = async () => {
  const actions = await import("./itemActions");
  const { libraryStore } = await import("./libraryStore");
  const items = (kind: (typeof KINDS)[number]) => libraryStore.get()[LISTS[kind]].map((x) => ({ id: x.id, name: x.name, projectId: x.projectId }));
  return { ...actions, items };
};

describe.each(KINDS)("a %s", (kind) => {
  it("is made in the project that was asked for, renamed, deleted, and put back where it was", async () => {
    const { createItem, deleteItem, items, renameItem, whyNotDeletable } = await start();
    const [a, b, c] = ["p", "o", "p"].map((project) => createItem(kind, project));
    renameItem(kind, b, "Second");
    const before = items(kind);
    expect(before.map((x) => [x.id, x.projectId])).toEqual([[a, "p"], [b, "o"], [c, "p"]]);
    expect(before[1].name).toBe("Second");
    expect(whyNotDeletable(kind, b)).toBeNull();
    const gone = deleteItem(kind, b)!;
    expect(gone.message).toContain('"Second"');
    expect(items(kind).map((x) => x.id)).toEqual([a, c]);
    expect(deleteItem(kind, b), "a second time").toBeNull();
    gone.onUndo!();
    expect(items(kind)).toEqual(before);
  });
});

it("a copy is beside its original, in the same project, and a copied schedule has its own state", async () => {
  const { createItem, duplicateItem, items } = await start();
  const { updateList, libraryStore } = await import("./libraryStore");
  const id = createItem("flow", "o");
  updateList("flows", (list) => list.map((f) => ({ ...f, nodes: [...f.nodes, { id: "daily", type: "schedule", position: { x: 0, y: 0 }, schedule: { kind: "daily", time: "08:00" }, enabled: true }] })));
  const copy = duplicateItem("flow", id)!;
  expect(items("flow").find((f) => f.id === copy)).toMatchObject({ projectId: "o", name: expect.stringMatching(/ copy$/) });
  expect(libraryStore.get().flows.find((f) => f.id === copy)!.nodes.map((n) => n.id)).not.toContain("daily");
  expect(duplicateItem("suite", "nothing")).toBeNull();
});

it("refuses to delete a running flow", async () => {
  const { whyNotDeletable } = await start();
  const { start: startRun, resetRunsForTests } = await import("../runs/registry");
  startRun({ kind: "flow", item: "flow:f", name: "Flow", view: { flowId: "f", running: true, steps: [], runningNodeIds: [], startedAt: 0 }, run: () => new Promise(() => {}) });
  try { expect(whyNotDeletable("flow", "f")).toBe("Stop the run first"); }
  finally { resetRunsForTests(); }
});
