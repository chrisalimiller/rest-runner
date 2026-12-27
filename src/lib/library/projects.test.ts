import { beforeEach, describe, expect, it, vi } from "vitest";
import { newCollection, requestNode, type Collection } from "../collections";
import { newRequest } from "../defaults";
import { newFlow } from "../flows/flows";
import { computeImport, defaultChoice, scanText } from "../importFlow";
import { newSuite } from "../testing/suites";
import { newTool } from "../tools/tools";
import { importWorkspace, toWorkspaceFile } from "../workspace";
import type { LibraryState, LibraryStore } from "./libraryStore";
import { rng } from "./linkTestHelper";
import { addProject, HOMED_LISTS, isEmptyProject, MAX_PROJECT_NAME, MAX_PROJECTS, moveItem, newProject, PROJECTS_KEY, removeProject, renameProject, splitCollection, type HomedList, type Project } from "./projects";

let data: Map<string, string>;
let refused: (key: string) => boolean;

/** The app as it starts on what is stored now. */
async function restart() {
  vi.resetModules();
  const library = await import("./libraryStore");
  const { commitImport } = await import("../importCommit");
  const { readKeychain } = await import("../secretStore");
  await readKeychain();
  return { store: library.libraryStore, setOpenProject: library.setOpenProject, commitImport };
}

beforeEach(() => {
  data = new Map();
  refused = () => false;
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => {
      if (refused(k)) throw new Error("full");
      data.set(k, v);
    },
    removeItem: (k: string) => void data.delete(k),
  });
});

const make: Record<HomedList, (name: string) => { id: string; projectId?: string }> = {
  collections: (name) => ({ ...newCollection(name), items: [requestNode({ ...newRequest(), name: `${name} request` })] }),
  suites: newSuite,
  flows: newFlow,
  tools: newTool,
};
const items = (s: LibraryState) => HOMED_LISTS.flatMap((list) => (s[list] as { id: string; name: string; projectId?: string }[]).map((x) => ({ list, ...x })));
const add = (store: LibraryStore, list: HomedList, item: object, options = {}) => store.update((now) => ({ ...now, [list]: [...now[list], item] }), options);

/** The rule: every item is in exactly one project, and that project exists. */
function check(s: LibraryState, label: string) {
  const ids = s.projects.map((p) => p.id);
  expect(ids.length, label).toBeGreaterThan(0);
  expect(new Set(ids).size, label).toBe(ids.length);
  for (const x of items(s)) expect(ids, `${label}: ${x.list} ${x.name}`).toContain(x.projectId);
  const seen = items(s).map((x) => `${x.list}:${x.id}`);
  expect(new Set(seen).size, label).toBe(seen.length);
}

describe("the first start with projects", () => {
  it("puts everything that is there into one project, and the next start finds the same", async () => {
    data.set("rest-runner.collections", JSON.stringify([{ id: "c", name: "API", items: [] }, { id: "d", name: "Other", items: [] }]));
    data.set("rest-runner.flows", JSON.stringify([newFlow("Nightly")]));
    const first = (await restart()).store.get();
    expect(first.projects).toEqual([{ id: expect.any(String), name: "My project" }]);
    check(first, "first start");
    expect(new Set(items(first).map((x) => x.projectId)).size).toBe(1);
    expect((await restart()).store.get().projects).toEqual(first.projects);
  });
});

describe("a damaged file", () => {
  const list = { id: "c", name: "API", items: [], projectId: "b" };
  it.each([
    ["is no JSON", "{", undefined],
    ["is empty", "[]", undefined],
    ["has no usable project", '[{"id":4},null,"x"]', undefined],
    ["lost the project of an item", '[{"id":"a","name":"A"}]', "a"],
    ["holds a project twice", '[{"id":"b","name":"B"},{"id":"b","name":"Again"}]', "b"],
    ["has a number as the name", '[{"id":"b","name":7}]', "b"],
  ])("that %s still gives every item one project", async (_name, text, home) => {
    data.set(PROJECTS_KEY, text);
    data.set("rest-runner.collections", JSON.stringify([list, { ...list, id: "d", projectId: 12 }]));
    const { store } = await restart();
    check(store.get(), text);
    if (home) expect(store.get().collections[0].projectId).toBe(home);
  });
});

describe("a change that brings back an old copy", () => {
  it("does not take the item out of the project it was moved to", async () => {
    const { store } = await restart();
    const b = newProject("B");
    add(store, "flows", newFlow("Nightly"));
    const old = store.get().flows[0];
    store.update((now) => addProject(now, b));
    store.update((now) => moveItem(now, "flows", old.id, b.id), { move: true });
    store.update((now) => ({ ...now, flows: now.flows.map(() => ({ ...old, name: "Before the edit" })) }));
    expect(store.get().flows[0]).toMatchObject({ name: "Before the edit", projectId: b.id });
  });
});

describe("the limits", () => {
  it("cuts long names, keeps a name when the new one is blank, and stops at the most projects", async () => {
    const { store } = await restart();
    const { id } = store.get().projects[0];
    store.update((now) => renameProject(now, id, "x".repeat(500)));
    expect(store.get().projects[0].name).toHaveLength(MAX_PROJECT_NAME);
    store.update((now) => renameProject(now, id, "  "));
    expect(store.get().projects[0].name).toHaveLength(MAX_PROJECT_NAME);
    for (let i = 0; i < MAX_PROJECTS + 5; i++) store.update((now) => addProject(now, newProject(`P${i}`)));
    expect(store.get().projects).toHaveLength(MAX_PROJECTS);
  });
});

describe("the workspace file", () => {
  const two = (): LibraryState => {
    const [a, b] = [newProject("API"), newProject("Billing")];
    const { suites, flows, tools } = { suites: [{ ...newSuite("Smoke"), projectId: b.id }], flows: [{ ...newFlow("Nightly"), projectId: a.id }], tools: [{ ...newTool("Lookup"), projectId: b.id }] };
    return { projects: [a, b], collections: [{ ...newCollection("People"), projectId: a.id }], suites, flows, tools };
  };
  const file = (s: LibraryState) => toWorkspaceFile(s.collections, [], s);
  const homes = (s: LibraryState) => Object.fromEntries(items(s).map((x) => [x.name, s.projects.find((p) => p.id === x.projectId)?.name]));

  it("brings its projects along, and Undo takes them back", async () => {
    const { store, commitImport } = await restart();
    add(store, "collections", newCollection("Mine"));
    const before = store.get();
    expect(JSON.parse(file(two()))).toMatchObject({ version: 8, projects: [{ name: "API" }, { name: "Billing" }] });
    const done = await commitImport(scanText("f.json", file(two())).items.map(defaultChoice));
    expect(homes(store.get())).toEqual({ Mine: "My project", People: "API", Nightly: "API", Smoke: "Billing", Lookup: "Billing" });
    expect(done.outcome.lines).toContain('Added project "API".');
    expect(done.undo()).toBe(true);
    expect(store.get()).toEqual(before);
  });

  it("uses a project that is here with that name, and leaves what it replaces where it is", async () => {
    const { store, commitImport } = await restart();
    const mine = newProject("billing");
    store.update((now) => addProject(now, mine));
    add(store, "suites", { ...newSuite("Smoke"), projectId: store.get().projects[0].id });
    const done = await commitImport(scanText("f.json", file(two())).items.map((i) => ({ ...defaultChoice(i), resolution: "replace" as const })));
    expect(homes(store.get())).toEqual({ Smoke: "My project", People: "API", Nightly: "API", Lookup: "billing" });
    expect(done.outcome.lines).not.toContain('Added project "Billing".');
  });

  it("keeps a new project after Undo when something else is in it by then", async () => {
    const { store, commitImport } = await restart();
    add(store, "flows", newFlow("Mine"));
    const done = await commitImport(scanText("f.json", file(two())).items.map(defaultChoice));
    const [, api] = store.get().projects;
    store.update((now) => moveItem(now, "flows", now.flows[0].id, api.id), { move: true });
    expect(done.undo()).toBe(true);
    expect(homes(store.get())).toEqual({ Mine: "API" });
    expect(store.get().projects.map((p) => p.name)).toEqual(["My project", "API"]);
  });

  it("without projects goes into the project that is open, and says so", async () => {
    const { store, setOpenProject, commitImport } = await restart();
    const b = newProject("Billing");
    store.update((now) => addProject(now, b));
    setOpenProject(b.id);
    // What an older version wrote: no projects, and no word of one in any item.
    const one = { ...two(), projects: [newProject("My project")] };
    const text = file(one);
    expect(text).not.toContain("project");
    const { outcome } = await commitImport(scanText("f.json", text).items.map(defaultChoice));
    expect(new Set(Object.values(homes(store.get())))).toEqual(new Set(["Billing"]));
    expect(outcome.lines).toContain('Put 4 new items into the project that is open, "Billing".');
  });

  const empty = { id: "empty", name: "Next exercise" };

  it("brings projects that hold nothing, alone or beside others, and Undo takes them back", async () => {
    const filled = two();
    for (const [state, names] of [
      [{ projects: [empty, { id: "e2", name: "Later" }], collections: [], suites: [], flows: [], tools: [] }, ["Next exercise", "Later"]],
      [{ ...filled, projects: [...filled.projects, empty] }, ["API", "Billing", "Next exercise"]],
    ] as [LibraryState, string[]][]) {
      const { store, commitImport } = await restart();
      const before = store.get();
      const scan = scanText("f.json", file(state));
      const done = await commitImport(scan.items.map(defaultChoice));
      expect(store.get().projects.map((p) => p.name).sort()).toEqual(["My project", ...names].sort());
      expect(done.outcome.lines).toContain('Added project "Next exercise".');
      expect(done.undo()).toBe(true);
      expect(store.get()).toEqual(before);
      // Not checked, it stays out.
      if (state.collections.length > 0) await commitImport(scan.items.map((i) => ({ ...defaultChoice(i), checked: i.kind !== "project" })));
      expect(store.get().projects.map((p) => p.name)).not.toContain("Next exercise");
    }
  });

  it("finds an empty project that is here by its id or name, and says when there is no room", () => {
    const text = file({ projects: [empty, { id: "e2", name: "Later" }], collections: [], suites: [], flows: [], tools: [] });
    const run = (projects: LibraryState["projects"]) => computeImport({ projects, collections: [], suites: [], flows: [], tools: [], environments: [] }, scanText("f.json", text).items.map(defaultChoice), projects[0]);
    const here = [{ id: "empty", name: "Renamed" }, { id: "x", name: "LATER" }];
    expect(run(here).workspace.projects).toEqual(here);
    expect(run(here).unresolved).toBe(0);
    const full = Array.from({ length: MAX_PROJECTS }, (_, i) => ({ id: `p${i}`, name: `P${i}` }));
    expect(run(full).workspace.projects).toEqual(full);
    expect(JSON.stringify(run(full))).toContain('Project \\"Later\\" was not added.');
  });

  it("brought in from the welcome screen keeps its projects, also the empty ones", async () => {
    const state = two();
    const here = { projects: [newProject("My project"), newProject("billing")], collections: [], suites: [], flows: [], tools: [], environments: [] };
    const next = { ...importWorkspace(file({ ...state, projects: [...state.projects, empty] }), here) } as LibraryState;
    expect(next.projects.map((p) => p.name)).toEqual(["My project", "billing", "API", "Next exercise"]);
    expect(homes(next)).toEqual({ People: "API", Nightly: "API", Smoke: "billing", Lookup: "billing" });
    expect(importWorkspace(file({ projects: [empty, here.projects[0]], collections: [], suites: [], flows: [], tools: [] }), here).projects).toHaveLength(3);
  });

  it("is read without touching anything", () => {
    const now = two();
    const text = JSON.stringify(now);
    computeImport({ ...now, environments: [] }, scanText("f.json", file(two())).items.map(defaultChoice), now.projects[0]);
    expect(JSON.stringify(now)).toBe(text);
  });
});

describe("any order of steps", () => {
  const STEPS = 60;
  it("leaves every item in exactly one project", { timeout: 60_000 }, async () => {
    const taken: Record<string, number> = {};
    for (let seed = 1; seed <= 25; seed++) {
      const random = rng(seed);
      const pick = <T,>(list: readonly T[]): T => list[Math.floor(random() * list.length)];
      data.clear();
      refused = () => false;
      let app = await restart();
      const undos: (() => unknown)[] = [];
      const old: LibraryState[] = [];
      let made = 0;
      for (let step = 0; step < STEPS; step++) {
        const { store } = app;
        const now = store.get();
        const all = items(now);
        const project = pick(now.projects);
        const steps: Record<string, () => unknown> = {
          "new project": () => store.update((s) => addProject(s, newProject(`P${++made}`), Math.floor(random() * (s.projects.length + 1)))),
          rename: () => store.update((s) => renameProject(s, project.id, `Renamed ${++made}`)),
          "new item": () => {
            const list = pick(HOMED_LISTS);
            app.setOpenProject(random() < 0.5 ? project.id : "gone");
            // Also with a project that does not exist, as an old copy can have.
            add(store, list, { ...make[list](`I${++made}`), ...(random() < 0.3 ? { projectId: pick([project.id, "gone"]) } : {}) }, { onlyIfStored: random() < 0.5 });
          },
          move: () => {
            if (all.length === 0) return;
            const x = pick(all);
            const { stored } = store.update((s) => moveItem(s, x.list, x.id, project.id), { move: true, onlyIfStored: true });
            if (stored) expect(items(store.get()).find((y) => y.list === x.list && y.id === x.id)?.projectId).toBe(project.id);
          },
          split: () => {
            if (now.collections.length === 0) return;
            const c = pick(now.collections);
            const next = newProject(c.name);
            const { stored } = store.update((s) => splitCollection(s, c.id, next), { move: true });
            if (stored && now.projects.length < MAX_PROJECTS) expect(store.get().collections.find((x) => x.id === c.id)?.projectId).toBe(next.id);
          },
          "delete project": () => {
            const allowed = now.projects.length > 1 && isEmptyProject(now, project.id);
            const { stored } = store.update((s) => removeProject(s, project.id), { onlyIfStored: true });
            if (stored) expect(store.get().projects.some((p) => p.id === project.id)).toBe(!allowed);
          },
          // By force, as a bug or a stale copy could: what was in it must still have a project.
          "lose project": () => store.update((s) => ({ ...s, projects: s.projects.filter((p) => p.id !== project.id) })),
          "delete item": () => {
            if (all.length === 0) return;
            const x = pick(all);
            const gone = (now[x.list] as { id: string }[]).find((y) => y.id === x.id);
            store.update((s) => ({ ...s, [x.list]: (s[x.list] as { id: string }[]).filter((y) => y.id !== x.id) }));
            undos.push(() => {
              if (!(store.get()[x.list] as { id: string }[]).some((y) => y.id === x.id)) add(store, x.list, gone!);
            });
          },
          // The undo of an editor puts back the item as it was.
          "old copy": () => {
            if (old.length === 0) return;
            const from = pick(old);
            const list = pick(HOMED_LISTS);
            store.update((s) => ({ ...s, [list]: (s[list] as { id: string }[]).map((x) => (from[list] as { id: string }[]).find((y) => y.id === x.id) ?? x) }));
          },
          import: async () => {
            const from = random() < 0.5 && old.length > 0 ? pick(old) : now;
            const text = toWorkspaceFile(from.collections as Collection[], [], { ...from, projects: random() < 0.5 ? from.projects : ([] as Project[]) });
            const scan = scanText(`f${++made}.json`, text);
            const choices = scan.items.map((i) => ({ ...defaultChoice(i), checked: random() < 0.7, resolution: pick(["replace", "keep-both"] as const) }));
            try {
              const done = await app.commitImport(choices);
              undos.push(done.undo);
            } catch {
              // Nothing checked, or storage refused it: then nothing changed.
              expect(store.get()).toEqual(now);
            }
          },
          undo: () => undos.splice(Math.floor(random() * undos.length), 1)[0]?.(),
          reload: async () => {
            // The items that storage still waits for are lost with the app, as today. What it has must follow the rule.
            app = await restart();
            undos.length = 0;
          },
        };
        const name = pick(Object.keys(steps));
        const full = random() < 0.15 ? pick([...HOMED_LISTS.map((l) => `rest-runner.${l === "suites" ? "test-suites" : l}`), PROJECTS_KEY]) : null;
        refused = (k) => k === full;
        await steps[name]();
        refused = () => false;
        taken[name] = (taken[name] ?? 0) + 1;
        check(app.store.get(), `seed ${seed}, step ${step}: ${name}`);
        if (random() < 0.3) old.push(app.store.get());
      }
      check((await restart()).store.get(), `seed ${seed}, after a restart`);
    }
    expect(Object.keys(taken)).toHaveLength(12);
  });
});
