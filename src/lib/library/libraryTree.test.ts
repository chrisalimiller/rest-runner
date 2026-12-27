import { describe, expect, it, vi } from "vitest";
import { newCollection, requestNode, type Collection } from "../collections";
import { newRequest } from "../defaults";
import { newFlow } from "../flows/flows";
import { newSuite } from "../testing/suites";
import { newTool } from "../tools/tools";
import { libraryTree, rowAfter, rowKey, visibleRows, type LibraryRow } from "./libraryTree";
import { rowMenu, type RowCommands } from "./rowMenu";
import type { LibraryState } from "./projects";

const request = (name: string) => requestNode({ ...newRequest(), id: name, name, url: `http://api.example.test/${name}` });
const collection = (id: string, projectId: string, ...names: string[]): Collection => ({ ...newCollection(id), id, projectId, items: names.map(request) });
const library = (extra: Partial<LibraryState> = {}): LibraryState => ({
  projects: [{ id: "p", name: "People" }, { id: "o", name: "Orders" }],
  collections: [collection("one", "p", "get", "list"), collection("two", "o", "pay"), collection("three", "o", "refund")],
  suites: [{ ...newSuite("Smoke"), id: "s", projectId: "p" }],
  flows: [{ ...newFlow("Nightly"), id: "f", projectId: "o" }],
  tools: [{ ...newTool("Find"), id: "t", projectId: "o" }],
  ...extra,
});
const none = new Set<never>();
const tree = (l: LibraryState, options: Partial<Parameters<typeof libraryTree>[1]> = {}) => libraryTree(l, { expanded: none, closed: none, query: "", ...options });
const outline = (rows: LibraryRow[]): unknown[] => rows.map((r) => (r.children?.length ? [r.name, outline(r.children)] : r.name));

describe("the tree of the library", () => {
  it("leaves out the level of a project's only collection", () => {
    expect(outline(tree(library()))).toEqual([
      ["People", ["get", "list", "Smoke"]],
      ["Orders", ["two", "three", "Nightly", "Find"]],
    ]);
    expect(outline(tree(library(), { renaming: "collection:one" }))[0]).toEqual(["People", ["one", "Smoke"]]);
  });

  it("tells items of different kinds with one id apart", () => {
    const l = library({
      projects: [{ id: "same", name: "Project" }],
      collections: [{ ...collection("same", "same"), name: "Collection", items: [request("same")] }, collection("other", "same")],
      suites: [{ ...newSuite("Suite"), id: "same", projectId: "same" }],
      flows: [{ ...newFlow("Flow"), id: "same", projectId: "same" }],
      tools: [{ ...newTool("Tool"), id: "same", projectId: "same" }],
    });
    const keys = (rows: LibraryRow[]): string[] => rows.flatMap((r) => [r.key, ...keys(r.children ?? [])]);
    const all = keys(tree(l, { expanded: new Set(["collection:same"] as const) }));
    expect(all).toEqual(["project:same", "collection:same", "request:same", "collection:other", "suite:same", "flow:same", "tool:same"]);
    // Only the row that was opened is open, and a menu names its own row.
    expect(keys(tree(l, { expanded: new Set(["request:same"] as const) }))).not.toContain("request:same");
    const suiteRow = tree(l)[0].children!.find((r) => r.kind === "suite")!;
    const done: string[] = [];
    const commands = { rename: (k: string) => done.push(k), remove: (k: string) => done.push(k) } as unknown as RowCommands;
    for (const item of rowMenu(suiteRow, commands, { usedBy: [], projectCount: 1, whyKept: null })) if (item.label === "Rename" || item.label === "Delete") item.run();
    expect(done).toEqual(["suite:same", "suite:same"]);
  });

  it("says which items stand beside collections", () => {
    const beside = (l: LibraryState, query = "") => tree(l, { query }).flatMap((p) => p.children!).filter((r) => r.beside).map((r) => r.name);
    expect(beside(library())).toEqual(["Nightly", "Find"]);
    expect(beside(library({ collections: [] }))).toEqual([]);
    expect(beside(library(), "night")).toEqual([]);
  });

  it("shows no rows under what is closed", () => {
    expect(outline(tree(library(), { closed: new Set(["p"]), expanded: new Set(["collection:two"] as const) }))).toEqual(["People", ["Orders", [["two", ["pay"]], "three", "Nightly", "Find"]]]);
  });

  it("filters every kind, opens what holds a match, and leaves out projects without one", () => {
    expect(outline(tree(library(), { query: "pay", closed: new Set(["o"]) }))).toEqual([["Orders", [["two", ["pay"]]]]]);
    expect(outline(tree(library(), { query: "NIGHT" }))).toEqual([["Orders", ["Nightly"]]]);
    expect(outline(tree(library(), { query: "people" }))).toEqual([["People", ["get", "list", "Smoke"]]]);
    expect(tree(library(), { query: "nothing" })).toEqual([]);
  });

  it("an empty project still has its row", () => {
    expect(outline(tree(library({ projects: [...library().projects, { id: "e", name: "Empty" }] }))).at(-1)).toBe("Empty");
  });

  it("the focus goes to the row that took the place, else the one above", () => {
    const rows = (...ids: string[]) => ids.map((id) => ({ id, parentId: null }));
    const before = rows("a", "b", "c");
    expect(rowAfter(before, rows("a", "c"), "b")).toBe("c");
    expect(rowAfter(before, rows("a", "b"), "c")).toBe("b");
    expect(rowAfter(before, [], "a")).toBeUndefined();
    expect(visibleRows(tree(library())).map((r) => r.id)).toEqual(["project:p", "request:get", "request:list", "suite:s", "project:o", "collection:two", "collection:three", "flow:f", "tool:t"]);
  });
});

describe("the menu of a row", () => {
  const commands = () => new Proxy({} as Record<string, ReturnType<typeof vi.fn>>, { get: (all, key: string) => (all[key] ??= vi.fn()) }) as unknown as RowCommands;
  const labels = (row: LibraryRow, projectCount = 2, whyKept: string | null = null, usedBy: string[] = []) => rowMenu(row, commands(), { usedBy, projectCount, whyKept }).map((i) => i.label);
  const row = (kind: LibraryRow["kind"], extra: Partial<LibraryRow> = {}): LibraryRow => ({ key: rowKey(kind, "x"), id: "x", kind, name: "X", ...extra });

  it("has the commands of the collection whose level is left out", () => {
    expect(labels(row("project", { collections: 1, only: { id: "c", name: "C" } }))).toEqual([
      "New request", "New folder", "New collection", "New suite", "New flow", "New tool", "Rename",
      "Rename the collection", "Move the collection to project…", "Split the collection into a project", "Delete the collection", "Delete project",
    ]);
    expect(labels(row("project", { collections: 2 }))).toEqual(["New collection", "New suite", "New flow", "New tool", "Rename", "Delete project"]);
  });

  it("offers another project only when there is one", () => {
    for (const kind of ["suite", "flow", "tool"] as const) {
      expect(labels(row(kind))).toContain("Move to project…");
      expect(labels(row(kind), 1)).not.toContain("Move to project…");
    }
    expect(labels(row("collection"))).toEqual(["New request", "New folder", "Rename", "Move to project…", "Split into a project", "Delete"]);
  });

  it("says why something cannot be deleted, and which tools use a request", () => {
    expect(rowMenu(row("suite"), commands(), { usedBy: [], projectCount: 1, whyKept: "Stop the run first" }).at(-1)).toMatchObject({ label: "Delete", off: "Stop the run first" });
    expect(rowMenu(row("request"), commands(), { usedBy: ["Find", "Pay"], projectCount: 1, whyKept: null })[0]).toMatchObject({ note: "Find, Pay" });
  });

  it("acts on the row, and on the hidden collection where it says so", () => {
    const c = commands();
    const menu = rowMenu(row("project", { collections: 1, only: { id: "c", name: "C" } }), c, { usedBy: [], projectCount: 2, whyKept: null });
    const run = (label: string) => menu.find((i) => i.label === label)!.run();
    run("Rename");
    run("Rename the collection");
    run("Delete the collection");
    run("New request");
    expect(vi.mocked(c.rename).mock.calls).toEqual([["project:x"], ["collection:c"]]);
    expect(vi.mocked(c.remove).mock.calls[0][0]).toBe("collection:c");
    expect(c.newRequest).toHaveBeenCalledWith({ collectionId: "c", folderId: null });
  });
});
