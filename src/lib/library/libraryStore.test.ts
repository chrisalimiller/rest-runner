import { newProject, PROJECTS_KEY } from "./projects";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { COLLECTIONS_KEY, insertAt, newCollection, requestNode, rename } from "../collections";
import { newRequest } from "../defaults";
import { FLOWS_KEY, newFlow } from "../flows/flows";
import { reinsert, removeById } from "../listUndo";
import { newSuite } from "../testing/suites";
import { newTool, TOOLS_KEY } from "../tools/tools";
import { upgradeEnvironmentStorage } from "../workspaceStore";
import { createLibraryStore, type LibraryList, type LibraryState, type LibraryStore } from "./libraryStore";

const SUITES_KEY = "rest-runner.test-suites";
const data = new Map<string, string>();
/** Characters storage takes in all, and keys it refuses. */
let room = Infinity;
let refused: string[] = [];

beforeEach(() => {
  data.clear();
  room = Infinity;
  refused = [];
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => data.get(k) ?? null,
    removeItem: (k: string) => void data.delete(k),
    setItem: (k: string, v: string) => {
      const others = [...data].reduce((n, [key, value]) => (key === k ? n : n + value.length), 0);
      if (refused.includes(k) || others + v.length > room) throw new Error("full");
      data.set(k, v);
    },
  });
});

const names = (list: readonly { name: string }[]) => list.map((x) => x.name);
const addSuite = (name: string) => (now: LibraryState): LibraryState => ({ ...now, suites: [...now.suites, newSuite(name)] });
const addCollection = (name: string) => (now: LibraryState): LibraryState => ({ ...now, collections: [...now.collections, newCollection(name)] });
const removeSuite = (id: string) => (now: LibraryState): LibraryState => ({ ...now, suites: now.suites.filter((s) => s.id !== id) });
const reloaded = () => createLibraryStore().get();

function start(): LibraryStore {
  const store = createLibraryStore();
  store.update((now) => ({ projects: now.projects, collections: [...now.collections, newCollection("API")], suites: [newSuite("One"), newSuite("Two")], flows: [newFlow("Nightly")], tools: [newTool("Lookup")] }));
  return store;
}

describe("changing saved items", () => {
  it("keeps two changes that start from the same state", () => {
    const store = start();
    const seen = store.get();
    const rows = seen.suites[0];
    store.update((now) => ({ ...now, suites: now.suites.map((s) => (s.id === rows.id ? { ...s, name: "Renamed" } : s)) }));
    store.update(addSuite("Three"));
    expect(names(store.get().suites)).toEqual(["Renamed", "Two", "Three"]);
    expect(names(reloaded().suites)).toEqual(["Renamed", "Two", "Three"]);
    expect(names(seen.suites)).toEqual(["One", "Two"]);
  });

  it("leaves the other lists as they are, so what shows them does not change", () => {
    const store = start();
    const before = store.get();
    const heard = vi.fn();
    const stop = store.subscribe(heard);
    store.update(addSuite("Three"));
    expect(heard).toHaveBeenCalledTimes(1);
    expect(store.get().collections).toBe(before.collections);
    expect(store.get().flows).toBe(before.flows);
    expect(store.get().tools).toBe(before.tools);
    store.update((now) => ({ ...now }));
    expect(heard).toHaveBeenCalledTimes(1);
    stop();
    store.update(addSuite("Four"));
    expect(heard).toHaveBeenCalledTimes(1);
  });

  it("writes only the lists that changed, under the keys of today", () => {
    const store = start();
    expect([...data.keys()].sort()).toEqual([PROJECTS_KEY, COLLECTIONS_KEY, FLOWS_KEY, SUITES_KEY, TOOLS_KEY].sort());
    data.delete(FLOWS_KEY);
    store.update(addSuite("Three"));
    expect(data.has(FLOWS_KEY)).toBe(false);
  });

  it("writes what it read at the start, which may have been repaired", () => {
    data.set(SUITES_KEY, JSON.stringify([{ id: "s", cases: [] }]));
    const store = createLibraryStore();
    expect(store.store("suites")).toBe(true);
    expect(JSON.parse(data.get(SUITES_KEY)!)[0]).toMatchObject({ id: "s", name: "Test suite", options: { repeat: 1 } });
  });

  it("keeps a CSV that is too large to save while the app is open", () => {
    const store = start();
    const big = { ...newSuite("Big"), data: { name: "big.csv", text: "x".repeat(2 * 1024 * 1024 + 1) } };
    store.update((now) => ({ ...now, suites: [big] }));
    expect(store.get().suites[0].data?.name).toBe("big.csv");
    expect(reloaded().suites[0].data).toBeUndefined();
  });
});

describe("when storage refuses", () => {
  it("restores the exact suite text even when the repaired suite fits", () => {
    const original = '[ { "id": "s", "name": "Mine", "cases": [] } ]';
    data.set(SUITES_KEY, original);
    const store = createLibraryStore();
    expect(store.update(addSuite("Imported"), { also: () => false })).toEqual({ stored: false });
    expect(data.get(SUITES_KEY)).toBe(original);
  });

  it("restores an absent suites key when another write is refused", () => {
    const store = createLibraryStore();
    expect(store.update(addSuite("Imported"), { also: () => false })).toEqual({ stored: false });
    expect(data.has(SUITES_KEY)).toBe(false);
  });

  it("has room to restore closed drafts after a refused change with a legacy suite", () => {
    const store = start();
    const suiteText = JSON.stringify([{ id: "s", name: "Mine", cases: [] }]);
    data.set(SUITES_KEY, suiteText);
    const closed = { id: "closed", def: { ...newRequest(), body: "x".repeat(2000) }, pinned: false, preview: false };
    const tabs = JSON.stringify({ v: 1, activeId: null, tabs: [], closed: [closed] });
    data.set("rest-runner.tabs", tabs);
    room = [...data.values()].reduce((size, value) => size + value.length, 0);
    const fresh = createLibraryStore();
    expect(fresh.get().collections).toEqual(store.get().collections);
    expect(fresh.update((now) => ({ ...addCollection("A long name ".repeat(50))(now), suites: [] }), { also: () => false })).toEqual({ stored: false });
    expect(JSON.parse(data.get("rest-runner.tabs")!).closed.map((tab: { id: string }) => tab.id)).toEqual(["closed"]);
    expect(data.get("rest-runner.tabs")).toBe(tabs);
    expect(data.get(SUITES_KEY)).toBe(suiteText);
  });

  it("keeps a change of one list in memory, says so, and stores it with the next one that fits", () => {
    const store = start();
    refused = [SUITES_KEY];
    expect(store.update(addSuite("Three"))).toEqual({ stored: false });
    expect(names(store.get().suites)).toEqual(["One", "Two", "Three"]);
    expect(names(reloaded().suites)).toEqual(["One", "Two"]);
    expect(store.store("suites")).toBe(false);
    refused = [];
    expect(store.update(addSuite("Four"))).toEqual({ stored: true });
    expect(names(reloaded().suites)).toEqual(["One", "Two", "Three", "Four"]);
  });

  it("stores it on Retry, and other lists are saved meanwhile", () => {
    const store = start();
    refused = [COLLECTIONS_KEY];
    store.update(addCollection("New"));
    expect(store.update(addSuite("Three"))).toEqual({ stored: true });
    refused = [];
    expect(store.store("collections")).toBe(true);
    expect(names(reloaded().collections)).toEqual(["API", "New"]);
  });

  it("changes nothing when an explicit save is refused", () => {
    const store = start();
    const before = store.get();
    const heard = vi.fn();
    store.subscribe(heard);
    refused = [COLLECTIONS_KEY];
    expect(store.update(addCollection("New"), { onlyIfStored: true })).toEqual({ stored: false });
    expect(store.get()).toBe(before);
    expect(heard).not.toHaveBeenCalled();
    refused = [];
    expect(store.store("collections")).toBe(true);
    expect(names(reloaded().collections)).toEqual(["API"]);
  });

  // A delete that turns links into copies needs room for the suites, while the collections get smaller.
  it.each([
    ["suites", SUITES_KEY],
    ["collections", COLLECTIONS_KEY],
    ["tools", TOOLS_KEY],
  ])("changes several lists together or not at all when the %s do not fit", (_list, key) => {
    const store = start();
    const before = store.get();
    const texts = new Map(data);
    refused = [key];
    const change = (now: LibraryState): LibraryState => ({ ...addSuite("Three")(addCollection("New")(now)), flows: [], tools: [] });
    expect(store.update(change)).toEqual({ stored: false });
    expect(store.get()).toBe(before);
    expect(new Map(data)).toEqual(texts);
    expect(reloaded()).toEqual(before);
    refused = [];
    expect(store.update(change)).toEqual({ stored: true });
    expect(names(reloaded().suites)).toEqual(["One", "Two", "Three"]);
  });

  it("loses nothing after a reload when the collections fit and the suites are too large", () => {
    const store = start();
    const request = requestNode({ ...newRequest(), id: "r", body: "x".repeat(4000) });
    store.update((now) => ({ ...now, collections: insertAt(now.collections, { collectionId: now.collections[0].id, folderId: null }, [request]) }));
    room = [...data.values()].reduce((n, v) => n + v.length, 0) + 1000;
    const before = store.get();
    const copies = (now: LibraryState): LibraryState => ({
      ...now,
      collections: now.collections.map((c) => ({ ...c, items: [] })),
      suites: now.suites.map((s) => ({ ...s, description: "x".repeat(4000) })),
    });
    expect(store.update(copies)).toEqual({ stored: false });
    expect(reloaded()).toEqual(before);
    expect(store.get()).toBe(before);
  });

  it("still has an earlier refused change waiting after a change of several lists was refused", () => {
    const store = start();
    refused = [SUITES_KEY];
    store.update(addSuite("Three"));
    refused = [COLLECTIONS_KEY];
    expect(store.update((now) => addSuite("Four")(addCollection("New")(now)))).toEqual({ stored: false });
    expect(names(store.get().suites)).toEqual(["One", "Two", "Three"]);
    expect(names(reloaded().suites)).toEqual(["One", "Two"]);
    refused = [];
    expect(store.store("suites")).toBe(true);
    expect(names(reloaded().suites)).toEqual(["One", "Two", "Three"]);
  });

  it("changes nothing when what belongs with the change is refused, also with an earlier change waiting", () => {
    const store = start();
    refused = [SUITES_KEY];
    store.update(addSuite("Three"));
    refused = [];
    const before = store.get();
    const texts = new Map(data);
    const heard = vi.fn();
    store.subscribe(heard);
    const empty = (): LibraryState => ({ projects: before.projects, collections: [], suites: [], flows: [], tools: [] });
    expect(store.update(empty, { also: () => false })).toEqual({ stored: false });
    expect(store.get()).toBe(before);
    expect(new Map(data)).toEqual(texts);
    expect(heard).not.toHaveBeenCalled();
    expect(store.store("suites")).toBe(true);
    expect(names(reloaded().suites)).toEqual(["One", "Two", "Three"]);
    expect(store.update(empty, { also: () => true })).toEqual({ stored: true });
    expect(reloaded()).toEqual(empty());
  });

  it("puts everything back when each part fits only after the one before it got smaller", () => {
    const store = start();
    const long = "x".repeat(4000);
    store.update((now) => ({ ...now, suites: now.suites.map((s) => ({ ...s, description: long })) }));
    room = [...data.values()].reduce((n, v) => n + v.length, 0) + 100;
    const texts = new Map(data);
    const swap = (now: LibraryState): LibraryState => ({ ...now, suites: [], flows: now.flows.map((f) => ({ ...f, description: long + long })) });
    expect(store.update(swap, { also: () => false })).toEqual({ stored: false });
    expect(new Map(data)).toEqual(texts);
  });

  it("puts back items from an older version, which take more room once repaired", () => {
    const old = JSON.stringify([{ id: "s", name: "Mine", cases: [] }]);
    data.set(SUITES_KEY, old);
    room = old.length + 5;
    const store = createLibraryStore();
    expect(store.store("suites")).toBe(false);
    const before = store.get();
    expect(store.update((now) => ({ ...now, suites: [] }), { also: () => false })).toEqual({ stored: false });
    expect(data.get(SUITES_KEY)).toBe(old);
    expect(store.get()).toBe(before);
    room = Infinity;
    expect(store.store("suites")).toBe(true);
    expect(names(reloaded().suites)).toEqual(["Mine"]);
  });

  it("puts back closed drafts it gave up for a change that is refused after all", () => {
    const store = start();
    const draft = (id: string) => ({ id, def: { ...newRequest(), body: "x".repeat(2000) }, pinned: false, preview: false });
    data.set("rest-runner.tabs", JSON.stringify({ v: 1, activeId: "open", tabs: [draft("open")], closed: [draft("newer"), draft("older")] }));
    room = [...data.values()].reduce((n, v) => n + v.length, 0) + 100;
    const texts = new Map(data);
    expect(store.update(addCollection("A long name ".repeat(50)), { also: () => false })).toEqual({ stored: false });
    expect(new Map(data)).toEqual(texts);
  });

  it("gives up closed drafts for collections, as before", () => {
    const store = start();
    const draft = (id: string) => ({ id, def: { ...newRequest(), body: "x".repeat(2000) }, pinned: false, preview: false });
    data.set("rest-runner.tabs", JSON.stringify({ v: 1, activeId: "open", tabs: [draft("open")], closed: [draft("newer"), draft("older")] }));
    room = [...data.values()].reduce((n, v) => n + v.length, 0) + 100;
    expect(store.update(addCollection("A long name ".repeat(50)), { onlyIfStored: true })).toEqual({ stored: true });
    expect(JSON.parse(data.get("rest-runner.tabs")!).closed.map((t: { id: string }) => t.id)).toEqual(["newer"]);
  });
});

describe("Undo of a delete", () => {
  it("keeps a change made after the delete", () => {
    const store = start();
    const taken = removeById(store.get().suites, store.get().suites[0].id)!;
    store.update(removeSuite(taken.item.id));
    store.update((now) => ({ ...now, suites: [...now.suites.map((s) => ({ ...s, name: "Two, edited" })), newSuite("Three")] }));
    store.update((now) => ({ ...now, collections: rename(now.collections, now.collections[0].id, "Renamed") }));
    store.update((now) => ({ ...now, suites: reinsert(now.suites, taken.item, taken.index) }));
    expect(names(reloaded().suites)).toEqual(["One", "Two, edited", "Three"]);
    expect(names(reloaded().collections)).toEqual(["Renamed"]);
  });

  it("brings the item back on screen when storage has become full", () => {
    const store = start();
    const taken = removeById(store.get().suites, store.get().suites[0].id)!;
    store.update(removeSuite(taken.item.id));
    refused = [SUITES_KEY];
    expect(store.update((now) => ({ ...now, suites: reinsert(now.suites, taken.item, taken.index) }))).toEqual({ stored: false });
    expect(names(store.get().suites)).toEqual(["One", "Two"]);
    refused = [];
    store.store("suites");
    expect(names(reloaded().suites)).toEqual(["One", "Two"]);
  });
});

describe("every refusal", () => {
  const KEYS: Record<LibraryList, string> = { projects: PROJECTS_KEY, collections: COLLECTIONS_KEY, suites: SUITES_KEY, flows: FLOWS_KEY, tools: TOOLS_KEY };
  const lists = Object.keys(KEYS) as LibraryList[];
  const make: Record<LibraryList, (name: string) => object> = { projects: newProject, collections: newCollection, suites: newSuite, flows: newFlow, tools: newTool };
  const add = (to: LibraryList[], name: string) => (now: LibraryState): LibraryState => ({ ...now, ...Object.fromEntries(to.map((l) => [l, [...now[l], make[l](name)]])) });
  const subsets = Array.from({ length: 32 }, (_, n) => lists.filter((_l, i) => n & (1 << i)));

  it.each([{}, { onlyIfStored: true }, { also: () => false }])("leaves screen and storage right, whatever waits, changes or is refused (%o)", (options) => {
    for (const waiting of subsets)
      for (const change of subsets.slice(1))
        for (const list of lists) {
          data.clear();
          refused = [];
          const store = createLibraryStore();
          store.update(add(lists, "first"));
          refused = waiting.map((l) => KEYS[l]);
          for (const l of waiting) store.update(add([l], "waiting"));
          const before = store.get();
          const texts = new Map(data);
          refused = [KEYS[list]];
          const { stored } = store.update(add(change, "second"), options);
          const label = JSON.stringify({ waiting, change, list });
          expect(stored, label).toBe(!change.includes(list) && !("also" in options));
          if (!stored && (change.length > 1 || Object.keys(options).length > 0)) {
            expect(store.get(), label).toBe(before);
            expect(new Map(data), label).toEqual(texts);
          }
          refused = [];
          for (const l of lists) expect(store.store(l), label).toBe(true);
          for (const l of lists) expect(names(JSON.parse(data.get(KEYS[l])!)), label).toEqual(names(store.get()[l]));
        }
  });

  it("keeps an upgrade of old schedules waiting until flows fit", () => {
    const nightly = { ...newFlow("Nightly"), nodes: [{ id: "s", type: "schedule", position: { x: 0, y: 0 }, enabled: true, schedule: { kind: "daily", time: "03:00" } }] };
    data.set(FLOWS_KEY, JSON.stringify([nightly]));
    data.set("rest-runner.environments", JSON.stringify([{ id: "prod", name: "Production", vars: [] }]));
    data.set("rest-runner.flow-environment", JSON.stringify("prod"));
    const usedBy = (flows: unknown) => (flows as { nodes: { environmentId?: string }[] }[])[0].nodes[0].environmentId;
    refused = [FLOWS_KEY];
    upgradeEnvironmentStorage();
    const store = createLibraryStore();
    expect(usedBy(store.get().flows)).toBe("prod");
    expect(store.update(add(["suites", "flows"], "x"))).toEqual({ stored: false });
    refused = [COLLECTIONS_KEY];
    expect(store.update(add(["flows", "collections"], "y"))).toEqual({ stored: false });
    expect(usedBy(store.get().flows)).toBe("prod");
    refused = [];
    expect(store.store("flows")).toBe(true);
    expect(usedBy(JSON.parse(data.get(FLOWS_KEY)!))).toBe("prod");
    expect(data.has("rest-runner.flow-environment")).toBe(false);
  });
});
