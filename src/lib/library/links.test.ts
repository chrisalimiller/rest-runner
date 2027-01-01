import { beforeEach, describe, expect, it, vi } from "vitest";
import { COLLECTIONS_KEY, listRequests, remove, removeWithRestore, requestNode, updateRequest, type Collection } from "../collections";
import { newRequest } from "../defaults";
import { commitImport } from "../importCommit";
import { defaultChoice, scanText } from "../importFlow";
import { requestFinder, resolveSuites } from "../testing/caseRequest";
import { cleanSuites, loadSuites, newSuite, newTestCase, OLD_SUITES_KEY, saveSuites, SUITES_KEY, takeRestoredCases } from "../testing/suites";
import type { SavedSuite, TestSuite } from "../testing/types";
import type { RequestDef } from "../types";
import { toWorkspaceFile } from "../workspace";
import { reinsert, removeById } from "../listUndo";
import { createLibraryStore, libraryStore, updateList } from "./libraryStore";
import { settleLinks, undoOfDelete } from "./links";

const data = new Map<string, string>();
let room = Infinity;
beforeEach(() => {
  data.clear();
  room = Infinity;
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => data.get(k) ?? null,
    removeItem: (k: string) => void data.delete(k),
    setItem: (k: string, v: string) => {
      const others = [...data].reduce((n, [key, value]) => (key === k ? n : n + value.length), 0);
      if (others + v.length > room) throw new Error("full");
      data.set(k, v);
    },
  });
});

const req = (id: string, body = id): RequestDef => ({ ...newRequest(), id, name: id, url: `https://a.test/${id}`, bodyMode: "text", body });
const cols = (...requests: RequestDef[]): Collection[] => [{ id: "c", name: "API", items: requests.map((r) => requestNode(r)) }];
/** A suite as 0.3 stored it: each case holds a copy of its request. */
const oldSuite = (id: string, ...from: RequestDef[]): TestSuite => ({ ...newSuite(id), id, cases: from.map((r, i) => ({ ...newTestCase(r), id: `${id}-${i}` })) });
const suiteOf = (id: string, ...from: RequestDef[]): SavedSuite => cleanSuites([oldSuite(id, ...from)], requestFinder(cols(...from)))[0];
const sentBodies = (suites: SavedSuite[], collections: Collection[]) => resolveSuites(suites, collections).flatMap((s) => s.cases.map((c) => c.blocked ?? c.request.body));
const kinds = (suites: SavedSuite[]) => suites.flatMap((s) => s.cases.map((c) => c.request.kind));

describe("a delete of a request", () => {
  it("gives its cases their own copy, in the same change, and leaves other suites alone", () => {
    const store = createLibraryStore();
    store.update((now) => ({ projects: now.projects, collections: cols(req("a"), req("b")), suites: [suiteOf("s", req("a")), suiteOf("t", req("b"))], flows: [], tools: [] }));
    const other = store.get().suites[1];
    expect(store.update((now) => ({ ...now, collections: remove(now.collections, "a") })).stored).toBe(true);
    for (const now of [store.get(), createLibraryStore().get()]) {
      expect(kinds(now.suites)).toEqual(["own", "linked"]);
      expect(sentBodies(now.suites, now.collections)).toEqual(["a", "b"]);
    }
    expect(store.get().suites[1]).toBe(other);
  });

  it("changes nothing when the copies do not fit", () => {
    const big = req("a", "x".repeat(5000));
    const store = createLibraryStore();
    const suite = { ...suiteOf("s", big), cases: Array.from({ length: 8 }, (_, i) => ({ ...suiteOf("s", big).cases[0], id: `k${i}` })) };
    store.update((now) => ({ projects: now.projects, collections: cols(big), suites: [suite], flows: [], tools: [] }));
    const before = store.get();
    const texts = JSON.stringify([...data].sort());
    room = 20_000;
    expect(store.update((now) => ({ ...now, collections: remove(now.collections, "a") })).stored).toBe(false);
    expect(store.get()).toBe(before);
    expect(JSON.stringify([...data].sort())).toBe(texts);
  });

  it("is undone with the links, and an edit made in between stays as an override", () => {
    const store = createLibraryStore();
    store.update((now) => ({ projects: now.projects, collections: cols(req("a")), suites: [suiteOf("s", req("a"), req("a"))], flows: [], tools: [] }));
    const { collections, suites } = store.get();
    const taken = removeWithRestore(collections, "a")!;
    const links = undoOfDelete(settleLinks(collections, taken.collections, suites).settled);
    store.update((now) => ({ ...now, collections: taken.collections }));
    store.update((now) => ({
      ...now,
      suites: now.suites.map((x) => ({
        ...x,
        cases: x.cases.map((c, i) => (i === 1 && c.request.kind === "own" ? { ...c, request: { kind: "own" as const, request: { ...c.request.request, url: "https://mine" } } } : c)),
      })),
    }));
    store.update((now) => {
      const next = { ...now, collections: taken.restore(now.collections) };
      return { ...next, suites: links.relink(now, next) };
    });
    expect(store.get().suites[0].cases[0].request).toEqual(suites[0].cases[0].request);
    expect(store.get().suites[0].cases[1].request).toEqual({ kind: "linked", requestId: "a", overrides: { url: "https://mine" } });
  });
});

describe("Undo", () => {
  it("gives a case back a part that it holds and that is now as saved", () => {
    const store = createLibraryStore();
    const suite = suiteOf("s", req("a"));
    const held: SavedSuite = { ...suite, cases: suite.cases.map((c) => ({ ...c, request: { kind: "linked", requestId: "a", overrides: { url: "https://a.test/a" } } })) };
    store.update((now) => ({ projects: now.projects, collections: cols(req("a")), suites: [held], flows: [], tools: [] }));
    const { collections, suites } = store.get();
    const taken = removeWithRestore(collections, "a")!;
    const links = undoOfDelete(settleLinks(collections, taken.collections, suites).settled);
    store.update((now) => ({ ...now, collections: taken.collections }));
    store.update((now) => {
      const next = { ...now, collections: taken.restore(now.collections) };
      return { ...next, suites: links.relink(now, next) };
    });
    expect(store.get().suites[0].cases).toEqual(held.cases);
  });

  const both = [["suite", "request"], ["request", "suite"]] as const;
  it.each(both.flatMap((deletes) => both.map((undos) => [deletes, undos] as const)))("of a suite and its request, deleted %s, taken back %s, links the case again", (deletes, undos) => {
    const store = createLibraryStore();
    store.update((now) => ({ projects: now.projects, collections: cols(req("a"), req("b")), suites: [suiteOf("s", req("a"))], flows: [], tools: [] }));
    const before = store.get();
    const undo = { suite: () => {}, request: () => {} };
    for (const what of deletes) {
      const { suites, collections } = store.get();
      if (what === "suite") {
        const taken = removeById(suites, "s")!;
        store.update((now) => ({ ...now, suites: taken.list }));
        const links = undoOfDelete();
        undo.suite = () => void store.update((now) => {
          const back = settleLinks(collections, now.collections, [taken.item]);
          const next = { ...now, suites: reinsert(now.suites, back.suites[0], taken.index) };
          return { ...next, suites: links.relink(now, next, back.settled) };
        });
      } else {
        const taken = removeWithRestore(collections, "a")!;
        const { settled } = settleLinks(collections, taken.collections, suites);
        store.update((now) => ({ ...now, collections: taken.collections }));
        const links = undoOfDelete(settled);
        undo.request = () => void store.update((now) => {
          const next = { ...now, collections: taken.restore(now.collections) };
          return { ...next, suites: links.relink(now, next) };
        });
      }
    }
    for (const what of undos) undo[what]();
    expect(store.get()).toEqual(before);
  });

  /** The suite comes back while its request is gone, so its case has a copy. The request then comes back with an import. */
  const suiteBackFirst = () => {
    const here = { collections: cols(req("a"), req("b")), suites: [suiteOf("s", req("a"))] };
    const gone = { ...here, collections: remove(here.collections, "a"), suites: [] };
    const { suites, settled } = settleLinks(here.collections, gone.collections, here.suites);
    return { here, own: { ...here, suites }, back: () => undoOfDelete().relink(gone, { ...gone, suites }, settled) };
  };

  it("of another delete, later, leaves a case alone that has its own request since", () => {
    const { own, back } = suiteBackFirst();
    const request = undoOfDelete();
    back();
    request.end();
    expect(undoOfDelete().relink(own, own)).toEqual(own.suites);
  });

  it("does not link a case when its request came back with an import instead", () => {
    const { own, back } = suiteBackFirst();
    const other = undoOfDelete();
    back();
    expect(other.relink(own, own)).toEqual(own.suites);
  });
});

describe("the first start with suites from 0.3", () => {
  const find = requestFinder(cols(req("a")));
  const old = () => JSON.stringify([oldSuite("s", req("a"))]);
  const start = () => {
    data.set(COLLECTIONS_KEY, JSON.stringify(cols(req("a"))));
    data.set(SUITES_KEY, old());
    return data.get(SUITES_KEY)!;
  };

  it("stores links and keeps the old text until a later start has read them", () => {
    const text = start();
    expect(kinds(loadSuites(find))).toEqual(["linked"]);
    expect(data.get(OLD_SUITES_KEY)).toBe(text);
    expect(data.get(SUITES_KEY)).toContain('"linked"');
    expect(kinds(loadSuites(find))).toEqual(["linked"]);
    expect(data.has(OLD_SUITES_KEY)).toBe(false);
  });

  it.each([
    ["one case", (text: string) => text.replace('"kind":"linked"', '"kind":"other"')],
    ["anything", (text: string) => text.slice(0, 200)],
  ])("takes the old text when the next start cannot read %s, and gives it up once a start has read all", (_, spoil) => {
    const text = start();
    const suites = loadSuites(find);
    data.set(SUITES_KEY, spoil(data.get(SUITES_KEY)!));
    const back = loadSuites(find);
    expect(back).toEqual(suites);
    expect(data.get(OLD_SUITES_KEY)).toBe(text);
    // The store writes the lists again after a start.
    saveSuites(back);
    expect(loadSuites(find)).toEqual(suites);
    expect(data.has(OLD_SUITES_KEY)).toBe(false);
  });

  it("takes each case from its own suite, also when a copy of the suite has the same case ids", () => {
    const [one] = JSON.parse(start()) as TestSuite[];
    const copy = { ...one, id: "copy", cases: one.cases.map((c) => ({ ...c, request: { ...c.request, body: "of the copy" } })) };
    data.set(SUITES_KEY, JSON.stringify([one, copy]));
    const suites = loadSuites(find);
    data.set(SUITES_KEY, data.get(SUITES_KEY)!.replaceAll('"kind":"linked"', '"kind":"other"'));
    expect(loadSuites(find)).toEqual(suites);
  });

  it("does not bring back a case that was deleted since", () => {
    start();
    saveSuites(loadSuites(find).map((s) => ({ ...s, cases: [] })));
    expect(loadSuites(find)[0].cases).toEqual([]);
  });

  it("loses nothing without room for both, and stores the links with the first change", () => {
    const text = start();
    room = [...data.values()].join("").length + 10;
    const suites = loadSuites(find);
    expect(kinds(suites)).toEqual(["linked"]);
    expect(data.get(SUITES_KEY)).toBe(text);
    expect(data.has(OLD_SUITES_KEY)).toBe(false);
    expect(saveSuites(suites)).toBe(true);
    expect(data.get(SUITES_KEY)).toBe(text);
    expect(saveSuites([...suites])).toBe(true);
    expect(data.get(SUITES_KEY)).toContain('"linked"');
    expect(sentBodies(loadSuites(find), cols(req("a")))).toEqual(["a"]);
  });
});

describe("a start that reads cases from the old text", () => {
  const find = requestFinder(cols(req("a"), req("b")));

  it("names them once, for a notice, and names nothing after a start that read all", () => {
    data.set(SUITES_KEY, JSON.stringify([oldSuite("s", req("a"), req("b"))]));
    const suites = loadSuites(find);
    expect(takeRestoredCases()).toEqual([]);
    // The last one is edited after the first start, and cannot be read by the next.
    saveSuites(suites.map((s) => ({ ...s, cases: s.cases.map((c, i) => (i === 1 ? { ...c, request: { kind: "linked", requestId: "b", overrides: { url: "https://edited" } } } : c)) })));
    data.set(SUITES_KEY, data.get(SUITES_KEY)!.replace('"kind":"linked","requestId":"b"', '"kind":"other","requestId":"b"'));
    const back = loadSuites(find);
    expect(back).toEqual(suites);
    expect(takeRestoredCases()).toEqual(["b"]);
    expect(takeRestoredCases()).toEqual([]);
    saveSuites(back);
    loadSuites(find);
    expect(takeRestoredCases()).toEqual([]);
  });

  it("names all of them when nothing of the new text can be read", () => {
    data.set(SUITES_KEY, JSON.stringify([oldSuite("s", req("a"), req("b"))]));
    loadSuites(find);
    data.set(SUITES_KEY, data.get(SUITES_KEY)!.slice(0, 100));
    loadSuites(find);
    expect(takeRestoredCases()).toEqual(["a", "b"]);
  });
});

describe("a first start without room for both texts", () => {
  /** A new start of the app: the modules forget what they knew. */
  const open = async () => {
    vi.resetModules();
    const store = (await import("./libraryStore")).createLibraryStore();
    store.get();
    store.store("suites");
    return store;
  };
  const sent = (store: { get: typeof libraryStore.get }) => sentBodies(store.get().suites, store.get().collections);

  it("sends an edited request from its cases, also after the next start", async () => {
    data.set(COLLECTIONS_KEY, JSON.stringify(cols(req("a"), req("b"))));
    data.set(SUITES_KEY, JSON.stringify([oldSuite("s", req("a"), req("b"))]));
    room = [...data.values()].join("").length + 10;
    const store = await open();
    expect(store.update((now) => ({ ...now, collections: updateRequest(now.collections, req("a", "v2")) })).stored).toBe(true);
    expect(sent(store)).toEqual(["v2", "b"]);
    expect(sent(await open())).toEqual(["v2", "b"]);
  });

  describe("and none for the links alone", () => {
    /** Cases with their own request are longer in the new form. */
    const begin = () => {
      const own = oldSuite("o", ...Array.from({ length: 60 }, (_, i) => req(`x${i}`)));
      data.set(COLLECTIONS_KEY, JSON.stringify(cols(req("a"))));
      data.set(SUITES_KEY, JSON.stringify([oldSuite("s", req("a")), { ...own, cases: own.cases.map((c) => ({ ...c, sourceRequestId: undefined })) }]));
      room = [...data.values()].join("").length + 20;
      return data.get(SUITES_KEY);
    };
    const edit = (store: { update: typeof libraryStore.update }, onlyIfStored = false) => store.update((now) => ({ ...now, collections: updateRequest(now.collections, req("a", "b")) }), { onlyIfStored }).stored;

    it.each([
      ["", false],
      [", also while an edit of a suite waits", true],
    ])("refuses an edit of a request, and stores both once there is room%s", async (_, suiteWaits) => {
      const text = begin();
      const store = await open();
      if (suiteWaits) expect(store.update((now) => ({ ...now, suites: now.suites.map((s) => ({ ...s, name: `${s.name}!` })) })).stored).toBe(false);
      expect(edit(store)).toBe(false);
      expect(store.store("collections")).toBe(false);
      expect(sent(store)[0]).toBe("b");
      expect(data.get(SUITES_KEY)).toBe(text);
      // A restart now loses the edit, and says so before. It does not turn the old version into the case's own.
      const copy = new Map(data);
      const next = await open();
      expect(sent(next)[0]).toBe("a");
      expect(next.get().suites[0].cases[0].request).toEqual({ kind: "linked", requestId: "a", overrides: {} });
      expect(new Map(data)).toEqual(copy);
    });

    it("stores the links and the edit with the next try that fits", async () => {
      begin();
      const store = await open();
      expect(edit(store, true)).toBe(false);
      expect(sent(store)[0]).toBe("a");
      expect(edit(store)).toBe(false);
      room = Infinity;
      expect(store.store("collections")).toBe(true);
      const next = await open();
      expect(sent(next)[0]).toBe("b");
      expect(next.get().suites[0].cases[0].request).toEqual({ kind: "linked", requestId: "a", overrides: {} });
    });

    it("keeps the old text while no request changes", async () => {
      const text = begin();
      const store = await open();
      room = Infinity;
      expect(store.store("collections")).toBe(true);
      expect(data.get(SUITES_KEY)).toBe(text);
    });
  });
});

describe("Undo of an import that replaced a collection", () => {
  beforeEach(() => libraryStore.update((now) => ({ projects: now.projects, collections: cols(req("a"), req("b")), suites: [suiteOf("s", req("a"), req("b"))], flows: [], tools: [] })));
  const replace = () => commitImport(scanText("f.json", toWorkspaceFile(cols(req("a", "a, from the file")), []), "1").items.map((i) => ({ ...defaultChoice(i), resolution: "replace" as const })));
  const now = () => libraryStore.get();

  it("links the cases again that had lost their request", async () => {
    const before = now();
    const done = await replace();
    expect(kinds(now().suites)).toEqual(["linked", "own"]);
    expect(sentBodies(now().suites, now().collections)).toEqual(["a, from the file", "b"]);
    expect(done.undo()).toBe(true);
    expect(now()).toEqual(before);
  });

  it("keeps an edit of such a suite", async () => {
    const done = await replace();
    updateList("suites", (list) => list.map((s) => ({ ...s, name: "Edited since" })));
    expect(done.undo()).toBe(true);
    expect(now().suites[0].name).toBe("Edited since");
    expect(kinds(now().suites)).toEqual(["linked", "linked"]);
    expect(listRequests(now().collections).map((e) => e.request.body)).toEqual(["a", "b"]);
  });
});
