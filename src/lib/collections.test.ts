import { describe, expect, it } from "vitest";
import {
  addExample,
  canMove,
  cleanCollections,
  countRequests,
  destinations,
  duplicate,
  exampleContent,
  requestDiffers,
  setExampleSample,
  insertAt,
  listRequests,
  locate,
  migrateSavedRequests,
  move,
  existingExpanded,
  newCollection,
  newFolder,
  remove,
  removeImported,
  removeWithRestore,
  rename,
  requestNode,
  updateExample,
  updateRequest,
  type Collection,
  type TreeNode,
} from "./collections";
import { newRequest } from "./defaults";
import type { RequestDef, ResponseResult } from "./types";

function setup() {
  const a = { ...newRequest(), name: "A" };
  const b = { ...newRequest(), name: "B" };
  const folder = newFolder("Users");
  const sub = newFolder("Admin");
  const col: Collection = { ...newCollection("API"), items: [requestNode(a), { ...folder, items: [{ ...sub, items: [requestNode(b)] }] }] };
  return { a, b, folder, sub, col, cols: [col] };
}

describe("collections", () => {
  it("migrates old saved requests into one collection", () => {
    expect(migrateSavedRequests([])).toEqual([]);
    const cols = migrateSavedRequests([newRequest(), newRequest()]);
    expect(cols).toHaveLength(1);
    expect(countRequests(cols[0].items)).toBe(2);
  });

  it("locates nodes and lists requests with folder paths", () => {
    const { b, sub, cols } = setup();
    const found = locate(cols, b.id);
    expect(found?.kind).toBe("request");
    expect(found && "path" in found ? found.path.map((f) => f.name) : []).toEqual(["Users", "Admin"]);
    expect(locate(cols, sub.id)?.kind).toBe("folder");
    expect(listRequests(cols).map((r) => [r.request.name, r.folderPath.join("/")])).toEqual([
      ["A", ""],
      ["B", "Users/Admin"],
    ]);
  });

  it("adds, updates, renames and removes examples", () => {
    const { a, cols } = setup();
    const { collections, example } = addExample(cols, a.id, "Bad input", { ...a, body: "{}" }, { status: 400, statusText: "Bad", headers: [], body: "" });
    expect(example.request.id).toBe(example.id);
    expect(locate(collections, example.id)?.kind).toBe("example");
    const updated = updateExample(collections, { ...example.request, body: "{\"x\":1}" });
    const ex = locate(updated, example.id);
    expect(ex?.kind === "example" && ex.example.request.body).toBe('{"x":1}');
    expect(ex?.kind === "example" && ex.example.response?.status).toBe(400);
    const renamed = rename(updated, example.id, "Empty");
    const r = locate(renamed, example.id);
    expect(r?.kind === "example" && r.example.name).toBe("Empty");
    expect(locate(remove(renamed, example.id), example.id)).toBeNull();
    expect(locate(remove(renamed, example.id), a.id)?.kind).toBe("request");
  });

  it("updates a request but keeps its examples", () => {
    const { a, cols } = setup();
    const withEx = addExample(cols, a.id, "Ex", a).collections;
    const next = updateRequest(withEx, { ...a, url: "https://x" });
    const found = locate(next, a.id);
    expect(found?.kind === "request" && found.node.request.url).toBe("https://x");
    expect(found?.kind === "request" && found.node.examples).toHaveLength(1);
  });

  it("removes folders with their contents", () => {
    const { b, folder, cols } = setup();
    const next = remove(cols, folder.id);
    expect(locate(next, b.id)).toBeNull();
    expect(countRequests(next[0].items)).toBe(1);
  });

  it("duplicates with new ids", () => {
    const { folder, cols } = setup();
    const r = duplicate(cols, folder.id);
    expect(r.newId).not.toBeNull();
    expect(listRequests(r.collections)).toHaveLength(3);
    const ids = listRequests(r.collections).map((x) => x.request.id);
    expect(new Set(ids).size).toBe(3);
    expect(r.collections[0].items.map((i) => (i.kind === "folder" ? i.name : i.request.name))).toEqual(["A", "Users", "Users copy"]);
  });

  it("gives a duplicated request's rows their own ids", () => {
    const { a, cols } = setup();
    const r = duplicate(cols, a.id);
    const copy = locate(r.collections, r.newId!);
    const rowIds = (def: { params: { id: string }[]; headers: { id: string }[]; formBody: { id: string }[] }) => [...def.params, ...def.headers, ...def.formBody].map((x) => x.id);
    expect(copy?.kind).toBe("request");
    const copied = copy?.kind === "request" ? rowIds(copy.node.request) : [];
    expect(copied.length).toBeGreaterThan(0);
    for (const id of copied) expect(rowIds(a)).not.toContain(id);
  });

  it("moves requests and folders but not a folder into itself", () => {
    const { a, folder, sub, col, cols } = setup();
    expect(canMove(cols, folder.id, { collectionId: col.id, folderId: sub.id })).toBe(false);
    expect(canMove(cols, folder.id, { collectionId: col.id, folderId: folder.id })).toBe(false);
    expect(move(cols, folder.id, { collectionId: col.id, folderId: sub.id })).toBe(cols);
    const moved = move(cols, a.id, { collectionId: col.id, folderId: sub.id });
    expect(listRequests(moved).map((r) => [r.request.name, r.folderPath.join("/")])).toEqual([
      ["B", "Users/Admin"],
      ["A", "Users/Admin"],
    ]);
    const other = newCollection("Other");
    const across = move([...cols, other], sub.id, { collectionId: other.id, folderId: null });
    expect(listRequests(across).map((r) => [r.collectionName, r.request.name])).toEqual([
      ["API", "A"],
      ["Other", "B"],
    ]);
  });

  it("lists destinations and inserts", () => {
    const { col, sub, cols } = setup();
    expect(destinations(cols).map((d) => d.label)).toEqual(["API", "API / Users", "API / Users / Admin"]);
    const next = insertAt(cols, { collectionId: col.id, folderId: sub.id }, [requestNode(newRequest())]);
    expect(countRequests(next[0].items)).toBe(3);
  });

  it("cleans bad data from storage", () => {
    expect(cleanCollections("x")).toEqual([]);
    expect(cleanCollections([{ id: "c", name: "C", items: [{ kind: "nope" }] }])).toEqual([{ id: "c", name: "C", items: [] }]);
  });
});

describe("removeWithRestore", () => {
  const build = () => {
    const a = { ...newRequest(), name: "A" };
    const b = { ...newRequest(), name: "B" };
    const c = { ...newRequest(), name: "C" };
    const folder = { ...newFolder("F"), items: [requestNode(a), requestNode(b)] };
    const col = { ...newCollection("Col"), items: [folder, requestNode(c)] };
    return { a, b, c, folder, col, cols: [col, newCollection("Other")] };
  };

  it("puts a request back at its old position", () => {
    const { a, b, cols, folder } = build();
    const r = removeWithRestore(cols, a.id)!;
    expect(listRequests(r.collections).map((x) => x.request.name)).toEqual(["B", "C"]);
    const back = r.restore(r.collections);
    expect(listRequests(back).map((x) => x.request.name)).toEqual(["A", "B", "C"]);
    expect((back[0].items[0] as typeof folder).items.map((n) => n.id)).toEqual([a.id, b.id]);
  });

  it("restores into the current state, keeping changes made since", () => {
    const { a, cols } = build();
    const r = removeWithRestore(cols, a.id)!;
    const edited = [...r.collections, newCollection("Added meanwhile")];
    expect(r.restore(edited).map((c) => c.name)).toEqual(["Col", "Other", "Added meanwhile"]);
    expect(listRequests(r.restore(edited))).toHaveLength(3);
  });

  it("restores a folder with its contents, and a collection in place", () => {
    const { folder, cols } = build();
    const f = removeWithRestore(cols, folder.id)!;
    expect(listRequests(f.collections)).toHaveLength(1);
    expect(listRequests(f.restore(f.collections))).toHaveLength(3);
    const c = removeWithRestore(cols, cols[0].id)!;
    expect(c.collections.map((x) => x.name)).toEqual(["Other"]);
    expect(c.restore(c.collections).map((x) => x.name)).toEqual(["Col", "Other"]);
  });

  it("restores an example, and does not duplicate on a second restore", () => {
    const { a } = build();
    const node = addExample([{ ...newCollection("X"), items: [requestNode(a)] }], a.id, "Ex", a);
    const r = removeWithRestore(node.collections, node.example.id)!;
    expect(locate(r.collections, node.example.id)).toBeNull();
    const back = r.restore(r.collections);
    expect(locate(back, node.example.id)?.kind).toBe("example");
    expect(r.restore(back)).toEqual(back);
  });

  it("leaves a request that was saved again since where it is, and gives it its examples back", () => {
    const { a, b, folder, cols: plain } = build();
    const { collections: cols, example } = addExample(plain, a.id, "Ex", a);
    const [col, other] = cols;
    const newer = { ...a, url: "https://newer" };
    const shape = (list: Collection[]) => list.map((c) => [c.name, listRequests([c]).map((x) => x.request.url || x.request.name)]);
    for (const [id, rest] of [[a.id, ["B", "C"]], [folder.id, ["B", "C"]], [col.id, ["B", "C"]]] as const) {
      const r = removeWithRestore(cols, id)!;
      const back = r.restore(insertAt(r.collections, { collectionId: other.id, folderId: null }, [requestNode(newer)]));
      expect(shape(back)).toEqual([["Col", rest], ["Other", ["https://newer"]]]);
      expect(locate(back, example.id)).toMatchObject({ kind: "example", node: { id: a.id } });
    }
    expect(b.name).toBe("B");
  });

  it("returns null for an unknown id", () => {
    expect(removeWithRestore([], "nope")).toBeNull();
  });
});

describe("existingExpanded", () => {
  it("drops ids of collections and folders that no longer exist", () => {
    const col = newCollection("C");
    const folder = newFolder("F");
    const cols = [{ ...col, items: [folder] }];
    expect(existingExpanded([col.id, folder.id, "gone"], cols)).toEqual([col.id, folder.id]);
  });
});

describe("examples from a send", () => {
  const response: ResponseResult = { status: 201, statusText: "Created", headers: [["x", "1"]], body: "made", sizeBytes: 4, durationMs: 5 };
  const sample = { status: 201, statusText: "Created", headers: [["x", "1"]], body: "made" };
  const row = (key: string, value: string, enabled = true) => ({ id: `${key}-${value}`, key, value, enabled });

  it("pairs the response with the request as sent, not with later edits", () => {
    const { a } = setup();
    const sent: RequestDef = { ...a, url: "http://x/sent" };
    const content = exampleContent({ ...a, url: "http://x/edited" }, { def: sent, response });
    expect(content.request.url).toBe("http://x/sent");
    expect(content.response).toEqual(sample);
  });

  it("uses the editor's request and no response without a sample", () => {
    const { a } = setup();
    const content = exampleContent({ ...a, url: "http://x/edited" }, null);
    expect(content.request.url).toBe("http://x/edited");
    expect(content).not.toHaveProperty("response");
  });

  it("replaces a saved example's request and response together, keeping id and name", () => {
    const { a, cols } = setup();
    const added = addExample(cols, a.id, "Bad input", { ...a, url: "http://x/old" }, { status: 400, statusText: "Bad", headers: [], body: "" });
    const sent: RequestDef = { ...a, name: "Editor name", url: "http://x/sent" };
    const next = setExampleSample(added.collections, added.example.id, { def: sent, response });
    const found = locate(next, added.example.id);
    expect(found?.kind).toBe("example");
    if (found?.kind !== "example") return;
    expect(found.example.name).toBe("Bad input");
    expect(found.example.request).toMatchObject({ id: added.example.id, name: "Bad input", url: "http://x/sent" });
    expect(found.example.response).toEqual(sample);
    expect(found.node.request).toEqual(a);
    expect(found.node.examples).toHaveLength(1);
  });

  it("ignores ids, names, unused rows and the body of another body type", () => {
    const base: RequestDef = { ...newRequest(), url: "http://x", headers: [row("A", "1")] };
    const cosmetic: RequestDef = {
      ...base,
      id: "other",
      name: "Other",
      headers: [{ ...row("A", "1"), id: "z" }, row("B", "2", false), row("", "3")],
      body: "left over",
      preScript: "",
      noCertificate: false,
    };
    expect(requestDiffers(base, cosmetic)).toBe(false);
  });

  it.each<[string, Partial<RequestDef>]>([
    ["method", { method: "POST" }],
    ["url", { url: "http://y" }],
    ["query", { params: [row("q", "1")] }],
    ["headers", { headers: [row("A", "2")] }],
    ["body type", { bodyMode: "text" }],
    ["auth", { auth: { type: "bearer", token: "{{t}}" } }],
    ["pre-request script", { preScript: "x()" }],
    ["post-response script", { postScript: "x()" }],
    ["certificate choice", { noCertificate: true }],
  ])("sees a changed %s", (_name, change) => {
    const base: RequestDef = { ...newRequest(), url: "http://x", bodyMode: "none", headers: [row("A", "1")] };
    expect(requestDiffers(base, { ...base, ...change })).toBe(true);
  });

  it.each<[RequestDef["bodyMode"], Partial<RequestDef>]>([
    ["json", { body: "2" }],
    ["text", { body: "2" }],
    ["urlencoded", { formBody: [row("f", "2")] }],
    ["graphql", { body: "{ b }" }],
    ["graphql", { graphqlVariables: "{}" }],
    ["graphql", { graphqlOperationName: "Q" }],
    ["graphql", { graphqlErrorsFail: false }],
  ])("sees a changed %s body: %o", (bodyMode, change) => {
    const base: RequestDef = { ...newRequest(), bodyMode, body: "1" };
    expect(requestDiffers(base, { ...base, ...change })).toBe(true);
  });
});

describe("undoing an import that made its own collection", () => {
  const imported = requestNode({ ...newRequest(), id: "imported" });
  const later = requestNode({ ...newRequest(), id: "later" });
  const col = (items: TreeNode[]) => [{ ...newCollection("From cURL"), id: "col", items }];

  it("removes the collection when only the imported requests are in it", () => {
    expect(removeImported(col([imported]), ["imported"], ["col"])).toEqual([]);
    expect(removeImported(col([{ ...newFolder("Batch"), id: "f", items: [imported] }]), ["imported"], ["f", "col"])).toEqual([]);
  });

  it("keeps the collection and folder when something was added since", () => {
    expect(removeImported(col([imported, later]), ["imported"], ["col"])[0].items).toEqual([later]);
    const folder = { ...newFolder("Batch"), id: "f", items: [imported, later] };
    expect(removeImported(col([folder]), ["imported"], ["f", "col"])[0].items).toEqual([{ ...folder, items: [later] }]);
  });

  it("keeps a collection the import did not make", () => {
    expect(removeImported(col([imported]), ["imported"], [])).toMatchObject([{ id: "col", items: [] }]);
  });
});
