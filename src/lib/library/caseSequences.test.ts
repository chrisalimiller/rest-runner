import { afterEach, expect, it, vi } from "vitest";
import { listRequests, locate, move, newFolder, removeWithRestore, requestNode, updateRequest } from "../collections";
import { newRequest } from "../defaults";
import { toFlowsFile } from "../flows/flowFile";
import { runFlow } from "../flows/engine";
import { newEdge, newFlow, newNode } from "../flows/flows";
import type { RunRequestNode } from "../flows/types";
import { defaultChoice, resolutionsFor, scanText, type Resolution } from "../importFlow";
import { reinsert, removeById } from "../listUndo";
import { prepareRequest } from "../request";
import { editCase, requestFinder, resolveSuites } from "../testing/caseRequest";
import { toSuitesFile } from "../testing/suiteFile";
import { newSuite, newTestCase } from "../testing/suites";
import { inlineScriptRunner } from "../testing/scriptTestHelper";
import { runLookup } from "../tools/engine";
import { newCall, newTool } from "../tools/tools";
import { toToolsFile } from "../tools/toolsFile";
import type { PreparedRequest, RequestDef, SendOutcome } from "../types";
import { toWorkspaceFile } from "../workspace";
import type { LibraryState, LibraryStore } from "./libraryStore";
import { settleLinks, undoOfDelete } from "./links";
import { lookup, rng } from "./linkTestHelper";

const request = (body: string, id = "r") => ({
  ...newRequest(), id, name: id, url: "https://example.test/read", method: "POST" as const, bodyMode: "text" as const, body,
});
const caseUrl = (n: number) => n % 3 === 0 ? request("").url : `https://example.test/case/${n % 5}`;
const folderId = "folder";
const wire = (body: string, id = "r") => [request(body, id).method, request(body, id).url, body];
const payload = (r: RequestDef | null) => {
  if (!r) return null;
  const prepared = prepareRequest(r);
  return [prepared.method, prepared.url, prepared.body];
};

function fixture(body: string, id = "r"): LibraryState {
  const r = request(body, id);
  const { request: _request, sourceRequestId: _source, ...rest } = newTestCase(r);
  void _request;
  void _source;
  const suite = { ...newSuite("Suite"), id: "suite", cases: [{ ...rest, id: "case", request: { kind: "linked" as const, requestId: id, overrides: {} } }] };
  const flow = { ...newFlow("Flow"), id: "flow" };
  const step = { ...newNode("run-request") as RunRequestNode, requestId: id };
  flow.edges = [newEdge(flow.nodes[0].id, "next", step.id)];
  flow.nodes.push(step);
  return {
    projects: [{ id: "p", name: "My project" }],
    collections: [
      { id: "a", name: "API", items: [{ ...newFolder("Folder"), id: folderId, items: [requestNode(r)] }] },
      { id: "b", name: "Archive", items: [] },
    ],
    suites: [suite],
    flows: [flow],
    tools: [{ ...newTool("Tool"), id: "tool", calls: [newCall(id, "Read")] }],
  };
}

function sends(state: LibraryState) {
  const find = lookup(state.collections);
  return {
    cases: resolveSuites(state.suites, state.collections).map((s) => [s.name, ...s.cases.map((c) => c.blocked ? null : payload(c.request))]),
    flows: state.flows.map((f) => [f.name, ...f.nodes.flatMap((n) => n.type === "run-request" ? [payload(find(n.requestId))] : [])]),
    tools: state.tools.map((t) => [t.name, ...t.calls.map((c) => payload(find(c.requestId)))]),
  };
}

type FileKind = "workspace" | "suite" | "flow" | "tool";
function choices(state: LibraryState, kind: FileKind, mode: Resolution, file = kind as string) {
  const { collections, suites, flows, tools } = state;
  const text = kind === "workspace" ? toWorkspaceFile(collections, [], state)
    : kind === "suite" ? toSuitesFile(suites, collections)
    : kind === "flow" ? toFlowsFile(flows, suites, collections)
    : toToolsFile(tools, collections);
  return scanText(`${file}.json`, text, file).items.map((item) => ({
    ...defaultChoice(item), resolution: resolutionsFor(item.kind).includes(mode) ? mode : "replace" as const,
  }));
}

afterEach(() => { vi.doUnmock("./libraryStore"); vi.unstubAllGlobals(); });

async function start() {
  vi.resetModules();
  const data = new Map<string, string>();
  const refusals = new Set<number>();
  let writes = 0;
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => data.get(key) ?? null,
    removeItem: (key: string) => void data.delete(key),
    setItem: (key: string, value: string) => {
      if (refusals.has(++writes)) throw new Error("full");
      data.set(key, value);
    },
  });
  const actual = await vi.importActual<typeof import("./libraryStore")>("./libraryStore");
  const { createLibraryStore } = actual;
  let current = createLibraryStore();
  const libraryStore: LibraryStore = {
    get: () => current.get(),
    update: (change, options) => current.update(change, options),
    store: (list) => current.store(list),
    subscribe: (listen) => current.subscribe(listen),
  };
  vi.doMock("./libraryStore", () => ({ ...actual, libraryStore }));
  const { commitImport: commit } = await import("../importCommit");
  return {
    commit, libraryStore, createLibraryStore, reload: () => { current = createLibraryStore(); },
    refuse: (...at: number[]) => { writes = 0; refusals.clear(); at.forEach((i) => refusals.add(i)); },
  };
}

// The model stores two wire fields and where the request lives. It never reads a
// stored case or asks app code to decide what a link should send.
type CollectionId = "a" | "b";
type Tree = { folder: CollectionId | null; source: { body: string; parent: CollectionId | "folder" } | null };
type ModelCase = { url?: string; detachedBody?: string };
type Model = { tree: Tree; test: ModelCase | null };
type Action = {
  kind: "save" | "case" | "move request" | "move folder" | "delete request" | "delete folder" | "delete suite" | "undo" | "reload" | FileKind;
  n: number;
  full: boolean;
};
const actions: Action["kind"][] = ["save", "case", "move request", "move folder", "delete request", "delete folder", "delete suite", "undo", "undo", "undo", "reload", "workspace", "suite", "flow", "tool"];

/** After an Undo: a case whose suite and request are both back follows the request again, unless it sends something else by now. */
const linkedAgain = (s: Model): Model => (s.test?.detachedBody !== undefined && s.test.detachedBody === s.tree.source?.body ? { ...s, test: { url: s.test.url } } : s);

function expected({ tree, test }: Model) {
  const live = tree.source && wire(tree.source.body);
  const body = test?.detachedBody ?? tree.source?.body;
  return {
    cases: test ? [["Suite", body === undefined ? null : ["POST", test.url ?? request("").url, body]]] : [],
    flows: [["Flow", live]],
    tools: [["Tool", live]],
  };
}

type Session = Awaited<ReturnType<typeof start>>;

async function importCycle(session: Session, store: Session["libraryStore"], kind: FileKind, n: number, full: boolean) {
  const before = sends(store.get());
  const file = fixture("first", "import-r");
  file.collections = [{ id: "import-c", name: "Imported API", items: [requestNode(request("first", "import-r"))] }];
  file.suites[0].name = "Imported suite";
  file.flows[0].name = "Imported flow";
  file.tools[0].name = "Imported tool";
  const chosen = choices(file, kind, "replace");
  if (full) {
    session.refuse(1);
    await expect(session.commit(chosen)).rejects.toThrow("local storage is full");
    session.refuse();
    expect(sends(store.get())).toEqual(before);
    return;
  }
  const first = await session.commit(chosen);
  const mode = (["merge", "replace", "keep-both"] as const)[n % 3];
  const landed = store.get();
  const reexport = {
    projects: landed.projects,
    collections: landed.collections.filter((c) => c.name === "Imported API"),
    suites: landed.suites.filter((s) => s.name === "Imported suite"),
    flows: landed.flows.filter((f) => f.name === "Imported flow"),
    tools: landed.tools.filter((t) => t.name === "Imported tool"),
  };
  const sent = wire("first");
  const withFile = {
    cases: [...before.cases, ...((kind === "suite" || kind === "workspace") ? [["Imported suite", sent]] : [])],
    flows: [...before.flows, ...((kind === "flow" || kind === "workspace") ? [["Imported flow", sent]] : [])],
    tools: [...before.tools, ...((kind === "tool" || kind === "workspace") ? [["Imported tool", sent]] : [])],
  };
  expect(sends(landed)).toEqual(withFile);
  reexport.collections = updateRequest(reexport.collections, request("second", "import-r"));
  const second = await session.commit(choices(reexport, kind, mode));
  const again = (rows: unknown[][], oldRows: unknown[][]) => {
    const secondSend = rows.slice(oldRows.length).map(([name]) => [name, wire("second")]);
    if (mode !== "keep-both") return [...oldRows, ...secondSend];
    return [...rows, ...secondSend.map(([name, send]) => [`${name} (2)`, send])];
  };
  const expectedAgain = {
    cases: again(withFile.cases, before.cases),
    flows: again(withFile.flows, before.flows),
    tools: again(withFile.tools, before.tools),
  };
  expect(sends(store.get())).toEqual(expectedAgain);
  expect(sends(session.createLibraryStore().get())).toEqual(expectedAgain);
  expect(second.undo()).toBe(true);
  expect(sends(store.get())).toEqual(withFile);
  expect(first.undo()).toBe(true);
  expect(sends(store.get())).toEqual(before);
}

async function replay(session: Session, steps: Action[]) {
  const { libraryStore: store } = session;
  session.refuse();
  session.reload();
  store.update(() => fixture("initial"));
  let model: Model = { tree: { folder: "a", source: { body: "initial", parent: "folder" } }, test: {} };
  let disk = model;
  type Undo = { perform: () => { stored: boolean }; change: (now: Model) => Model; end: () => void; collection?: boolean; rewritesSuite?: boolean };
  const undos: Undo[] = [];

  for (const { kind, n, full } of steps) {
    session.refuse();
    // Refuse the first changed key only. The separate rollback proof below
    // injects multiple refusals within one transaction.
    const update = (next: Model, perform: Undo["perform"], collection: boolean, suite: boolean) => {
      if (full) session.refuse(1);
      const stored = perform().stored;
      expect(stored).toBe(!full || (!collection && !suite));
      session.refuse();
      if (stored) disk = { tree: collection ? next.tree : disk.tree, test: suite ? next.test : disk.test };
      if (stored || !collection || !suite) model = next;
    };

    if (kind === "reload") {
      session.reload();
      model = disk;
      for (const undo of undos.splice(0)) undo.end();
    } else if (kind === "workspace" || kind === "suite" || kind === "flow" || kind === "tool") {
      // Flush in-memory edits, as Requests does before opening Import.
      expect(store.store("suites") && store.store("collections")).toBe(true);
      disk = model;
      await importCycle(session, store, kind, n, full);
    } else if (kind === "save" && model.tree.source) {
      const body = `saved ${n}`;
      update({ ...model, tree: { ...model.tree, source: { ...model.tree.source, body } } },
        () => store.update((s) => ({ ...s, collections: updateRequest(s.collections, request(body)) })), true, false);
    } else if (kind === "case" && model.test) {
      const url = caseUrl(n);
      update({ ...model, test: { ...model.test, url: url === request("").url && model.test.detachedBody === undefined ? undefined : url } },
        () => store.update((s) => {
          const shown = resolveSuites(s.suites, s.collections)[0].cases[0];
          const edited = editCase(s.suites[0].cases[0], { ...shown, request: { ...shown.request, url } }, requestFinder(s.collections));
          return { ...s, suites: [{ ...s.suites[0], cases: [edited] }] };
        }), false, true);
    } else if ((kind === "move request" && model.tree.source) || (kind === "move folder" && model.tree.folder)) {
      const collectionId = n % 2 === 0 ? "a" : "b";
      const movingFolder = kind === "move folder";
      const tree: Tree = movingFolder ? { ...model.tree, folder: collectionId } : { ...model.tree, source: { ...model.tree.source!, parent: collectionId } };
      update({ ...model, tree }, () => store.update((s) => ({
        ...s, collections: move(s.collections, movingFolder ? folderId : "r", { collectionId, folderId: null }),
      })), true, false);
    } else if (kind === "delete suite" && model.test) {
      const { suites, collections } = store.get();
      const { item, index, list } = removeById(suites, "suite")!;
      const previous = model.test;
      const sourceAtDelete = model.tree.source;
      const links = undoOfDelete();
      update({ ...model, test: null }, () => store.update((s) => ({ ...s, suites: list })), false, true);
      undos.push({
        end: links.end,
        perform: () => store.update((s) => {
          const back = settleLinks(collections, s.collections, [item]);
          const next = { ...s, suites: reinsert(s.suites, back.suites[0], index) };
          return { ...next, suites: links.relink(s, next, back.settled) };
        }),
        change: (s) => ({ ...s, test: s.test ?? (s.tree.source || !sourceAtDelete ? previous : { ...previous, detachedBody: previous.detachedBody ?? sourceAtDelete.body }) }),
      });
    } else if ((kind === "delete folder" && model.tree.folder) || (kind === "delete request" && model.tree.source)) {
      const { collections, suites } = store.get();
      const deletingFolder = kind === "delete folder";
      const taken = removeWithRestore(collections, deletingFolder ? folderId : "r")!;
      const tree = model.tree;
      const removedSource = tree.source && (!deletingFolder || tree.source.parent === "folder") ? tree.source : null;
      const test = removedSource && model.test && model.test.detachedBody === undefined ? { ...model.test, detachedBody: removedSource.body } : model.test;
      const detached = test !== model.test;
      const { settled } = settleLinks(collections, taken.collections, suites);
      update({ tree: { folder: deletingFolder ? null : tree.folder, source: removedSource ? null : tree.source }, test },
        () => store.update((s) => ({ ...s, collections: taken.collections })), true, test !== model.test);
      const links = undoOfDelete(settled);
      if (full && detached) links.end();
      else undos.push({
        end: links.end,
        collection: true,
        rewritesSuite: detached,
        perform: () => store.update((s) => {
          const next = { ...s, collections: taken.restore(s.collections) };
          return { ...next, suites: links.relink(s, next) };
        }),
        change: (s) => {
          const parent = removedSource?.parent === "folder" && !deletingFolder && s.tree.folder !== tree.folder ? tree.folder! : removedSource?.parent;
          const restored = s.tree.source ?? (removedSource && { ...removedSource, parent: parent! });
          return {
            tree: { folder: deletingFolder ? s.tree.folder ?? tree.folder : s.tree.folder, source: restored },
            test: s.test,
          };
        },
      });
    } else if (kind === "undo" && undos.length) {
      const [undo] = undos.splice(n % undos.length, 1);
      // Undo is retried with room available. This isolates the ordering of the
      // closures from the store's separate transaction rollback behavior.
      const next = linkedAgain(undo.change(model));
      const previous = model;
      expect(undo.perform().stored).toBe(true);
      disk = { tree: undo.collection ? next.tree : disk.tree, test: next.test !== previous.test || undo.rewritesSuite ? next.test : disk.test };
      model = next;
    }
    expect(sends(store.get())).toEqual(expected(model));
    expect(sends(session.createLibraryStore().get())).toEqual(expected(disk));
    expect(listRequests(store.get().collections).filter((x) => x.request.id === "r")).toHaveLength(model.tree.source ? 1 : 0);
    if (model.tree.folder) expect(locate(store.get().collections, folderId)?.collection.id).toBe(model.tree.folder);
  }
}

async function shrink<T>(steps: T[], fails: (candidate: T[]) => Promise<boolean>) {
  let shortest = steps;
  for (let size = Math.floor(steps.length / 2); size >= 1; size = Math.floor(size / 2)) {
    for (let i = 0; i <= shortest.length - size;) {
      const candidate = [...shortest.slice(0, i), ...shortest.slice(i + size)];
      if (await fails(candidate)) shortest = candidate;
      else i++;
    }
  }
  return shortest;
}

it("models 40 seeded sequences of 64 library actions", async () => {
  const session = await start();
  const seed = Number(process.env.CASE_LINK_SEED ?? 82736);
  const next = rng(seed);
  const runs = Number(process.env.CASE_LINK_RUNS ?? 40);
  for (let i = 0; i < runs; i++) {
    const steps = Array.from({ length: 64 }, () => ({
      kind: actions[Math.floor(next() * actions.length)], n: Math.floor(next() * 1000), full: next() < 0.12,
    }));
    try {
      await replay(session, steps);
    } catch (error) {
      const signature = (e: unknown) => String(e).split("\n")[0];
      const reduced = await shrink(steps, async (candidate) => {
        try { await replay(session, candidate); }
        catch (e) { return signature(e) === signature(error); }
        return false;
      });
      try { await replay(session, reduced); }
      catch (cause) {
        throw new Error(`seed ${seed}, sequence ${i + 1}: ${JSON.stringify(reduced)}`, { cause });
      }
      throw error;
    }
  }
}, 9000);

it("a later workspace Replace preserves the first file's flow and tool sends", async () => {
  const { commit, libraryStore } = await start();
  const first = fixture("first");
  const second = { ...fixture("second"), suites: [], flows: [], tools: [] };
  const imported = await commit([...choices(first, "workspace", "replace", "first"), ...choices(second, "workspace", "replace", "second")]);
  const state = libraryStore.get();
  const sent: PreparedRequest[] = [];
  const send = async (r: PreparedRequest): Promise<SendOutcome> => {
    sent.push(r);
    return { ok: true, request: r, sentAt: "", response: { status: 200, statusText: "OK", headers: [], body: "{}", sizeBytes: 2, durationMs: 0 } };
  };
  const ctx = { findRequest: lookup(state.collections), envVars: {}, send, scripts: inlineScriptRunner, signal: new AbortController().signal };
  await runFlow(state.flows[0], { ...ctx, suites: resolveSuites(state.suites, state.collections), environmentName: "", maxSteps: 100 });
  await runLookup(state.tools[0], {}, ctx);
  expect(sent.map((r) => [r.method, r.url, r.body])).toEqual([wire("first"), wire("first")]);
  expect(sends(state)).toEqual({ cases: [["Suite", wire("first")]], flows: [["Flow", wire("first")]], tools: [["Tool", wire("first")]] });
  expect(imported.undo()).toBe(true);
  expect(libraryStore.get().flows).toHaveLength(0);
  expect(libraryStore.get().tools).toHaveLength(0);
});

it("preserves earlier file links when a merged collection is then replaced", async () => {
  const { commit, libraryStore } = await start();
  const first = fixture("first");
  const middle = { ...fixture("middle", "middle-r"), suites: [], flows: [], tools: [] };
  const last = { ...fixture("last"), suites: [], flows: [], tools: [] };
  const result = await commit([
    ...choices(first, "workspace", "replace", "first"),
    ...choices(middle, "workspace", "merge", "middle"),
    ...choices(last, "workspace", "replace", "last"),
  ]);
  expect(sends(libraryStore.get())).toEqual({ cases: [["Suite", wire("first")]], flows: [["Flow", wire("first")]], tools: [["Tool", wire("first")]] });
  expect(result.undo()).toBe(true);
  expect(libraryStore.get().collections).toEqual([]);
});

// Older fault, also in 0.3.10. A fix makes this fail until `.fails` goes.
it.fails("a refused import leaves the same cases after reopening, also when storage refuses to put the old text back", async () => {
  const { commit, libraryStore, createLibraryStore, refuse } = await start();
  libraryStore.update(() => fixture("before"));
  const before = sends(libraryStore.get());
  const incoming = fixture("incoming");
  incoming.suites[0].name = "Unexpected suite";
  refuse(2, 3); // The flow write, then the previous suite text.
  await commit(choices(incoming, "workspace", "replace")).catch(() => {});
  expect(sends(createLibraryStore().get())).toEqual(before);
});

it("review: two files and replacement survive reload with preexisting references", async () => {
  const session = await start();
  const before = fixture("existing", "existing-r");
  before.collections[0].name = "Existing";
  before.suites[0].name = "Existing suite";
  before.flows[0].name = "Existing flow";
  before.tools[0].name = "Existing tool";
  session.libraryStore.update(() => before);
  const first = fixture("first");
  const middle = fixture("middle", "middle-r");
  middle.suites[0].name = "Middle suite";
  middle.flows[0].name = "Middle flow";
  middle.tools[0].name = "Middle tool";
  const last = { ...fixture("last"), suites: [], flows: [], tools: [] };
  await session.commit([...choices(first, "workspace", "replace", "first"), ...choices(middle, "workspace", "merge", "middle"), ...choices(last, "workspace", "replace", "last")]);
  const expected = sends(session.libraryStore.get());
  expect(expected.flows.map((x) => x[1])).toEqual([wire("existing", "existing-r"), wire("first"), wire("middle", "middle-r")]);
  expect(expected.tools.map((x) => x[1])).toEqual([wire("existing", "existing-r"), wire("first"), wire("middle", "middle-r")]);
  expect(expected.cases.map((x) => x[1])).toEqual([wire("existing", "existing-r"), wire("first"), wire("middle", "middle-r")]);
  session.reload();
  expect(sends(session.libraryStore.get())).toEqual(expected);
});
