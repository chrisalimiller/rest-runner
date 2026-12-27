import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { COLLECTIONS_KEY } from "../collections";
import { ENVIRONMENTS_KEY, type Environment } from "../environments";
import { FLOWS_KEY } from "../flows/flows";
import type { Flow } from "../flows/types";
import { PROJECTS_KEY } from "./projects";
import { createLibraryStore } from "./libraryStore";
import { adoptSections, forgetSectionPage, forgetSections, oldPage } from "./openTabs";
import { fitTabs, loadTabs } from "./tabs";
import { OLD_SUITES_KEY, SUITES_KEY } from "../testing/suites";
import { upgradeEnvironmentStorage } from "../workspaceStore";

function makeStorage(initial: Record<string, string>, refuse: ReadonlySet<string>) {
  const map = new Map(Object.entries(initial));
  return {
    map,
    storage: {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => {
        if (refuse.has(k)) throw new DOMException(`refused ${k}`, "QuotaExceededError");
        map.set(k, v);
      },
      removeItem: (k: string) => {
        map.delete(k);
      },
      clear: () => map.clear(),
      key: (i: number) => [...map.keys()][i] ?? null,
      get length() {
        return map.size;
      },
    } as Storage,
  };
}

const env: Environment = { id: "local", name: "Local", vars: [{ id: "v1", key: "baseUrl", value: "http://api.example.test", enabled: true }] };
const req = {
  id: "r1",
  name: "List",
  method: "GET",
  url: "{{baseUrl}}/people",
  params: [],
  headers: [],
  bodyMode: "none",
  body: "",
  formBody: [],
  auth: { type: "none" },
};
const flow: Flow = {
  id: "f1",
  name: "Nightly",
  description: "",
  nodes: [{ id: "sched", type: "schedule", position: { x: 0, y: 0 }, enabled: true, schedule: { kind: "daily", time: "09:00" } }],
  edges: [],
};

const legacyBase = (): Record<string, string> => ({
  [ENVIRONMENTS_KEY]: JSON.stringify([env]),
  [COLLECTIONS_KEY]: JSON.stringify([{ id: "c1", name: "People", items: [{ kind: "request", id: "r1", request: req, examples: [] }] }]),
  [SUITES_KEY]: JSON.stringify([
    {
      id: "s1",
      name: "Smoke",
      description: "",
      options: { mode: "sequential", concurrency: 1, repeat: 1, stopOnFailure: false, scriptTimeoutMs: 5000 },
      cases: [{ id: "tc1", name: "Check", enabled: true, request: req, sourceRequestId: "r1", preScript: "", postScript: "", assertions: [] }],
    },
  ]),
  [FLOWS_KEY]: JSON.stringify([flow]),
  "rest-runner.flow-environment": JSON.stringify("local"),
  "rest-runner.test-environment": JSON.stringify("local"),
  "rest-runner.section": JSON.stringify("runs"),
  "rest-runner.test-open-suite": JSON.stringify("s1"),
  "rest-runner.flow-open": JSON.stringify("f1"),
  "rest-runner.tabs": JSON.stringify({ v: 1, activeId: "t1", tabs: [{ id: "t1", def: { ...req, url: "{{baseUrl}}/draft" }, pinned: true, preview: false }] }),
});

describe("first start after 0.3.10 under partial storage write failures", () => {
  beforeEach(() => vi.restoreAllMocks());
  afterEach(() => vi.unstubAllGlobals());

  const KEYS = [
    "rest-runner.page",
    "rest-runner.tabs",
    PROJECTS_KEY,
    SUITES_KEY,
    OLD_SUITES_KEY,
    FLOWS_KEY,
    "rest-runner.schedule-environments-saved",
  ] as const;

  it("never deletes a legacy key before its replacement is stored, across all single-key and pair refusals", () => {
    const subsets: string[][] = [];
    for (let i = 0; i < KEYS.length; i++) {
      subsets.push([KEYS[i]]);
      for (let j = i + 1; j < KEYS.length; j++) subsets.push([KEYS[i], KEYS[j]]);
    }

    for (const refusedList of subsets) {
      const refuse = new Set(refusedList);
      const { map, storage } = makeStorage(legacyBase(), refuse);
      vi.stubGlobal("localStorage", storage);

      // Run the real first-start migration sequence.
      upgradeEnvironmentStorage();
      const store = createLibraryStore();
      store.get();
      const page = oldPage();
      const tabsRaw = map.get("rest-runner.tabs") ?? null;
      const loaded = loadTabs(tabsRaw, null);
      const adopted = adoptSections(loaded);
      const { stored: tabsStored } = fitTabs(adopted, (v) => {
        try {
          storage.setItem("rest-runner.tabs", JSON.stringify(v));
          return true;
        } catch {
          return false;
        }
      });
      if (tabsStored) forgetSections();
      try {
        storage.setItem("rest-runner.page", JSON.stringify(page));
        forgetSectionPage();
      } catch {
        /* refused */
      }

      // Invariant 1: if schedule migration didn't store both flows & marker, legacy env keys stay.
      if (refuse.has(FLOWS_KEY) || refuse.has("rest-runner.schedule-environments-saved")) {
        expect(map.has("rest-runner.flow-environment"), refusedList.join("+")).toBe(true);
        expect(map.has("rest-runner.test-environment"), refusedList.join("+")).toBe(true);
      }
      // Invariant 2: if suites migration failed to write backup or linked suites, old unlinked suites remain intact.
      if (refuse.has(OLD_SUITES_KEY) || refuse.has(SUITES_KEY)) {
        const suites = JSON.parse(map.get(SUITES_KEY)!);
        expect("kind" in suites[0].cases[0].request, refusedList.join("+")).toBe(false);
      }
      // Invariant 3: if tabs failed, legacy open-item keys and section stay.
      if (refuse.has("rest-runner.tabs")) {
        expect(map.has("rest-runner.test-open-suite"), refusedList.join("+")).toBe(true);
        expect(map.has("rest-runner.flow-open"), refusedList.join("+")).toBe(true);
        expect(map.has("rest-runner.section"), refusedList.join("+")).toBe(true);
      }
      // Invariant 4: if page failed, rest-runner.section MUST stay so reload still knows the page was "runs".
      if (refuse.has("rest-runner.page")) {
        expect(map.has("rest-runner.page"), refusedList.join("+")).toBe(false);
        expect(map.get("rest-runner.section"), `section lost when refusing ${refusedList.join("+")}`).toBe(JSON.stringify("runs"));
      }
    }
  });
});
