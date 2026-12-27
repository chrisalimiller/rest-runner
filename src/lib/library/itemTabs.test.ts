import { beforeEach, describe, expect, it, vi } from "vitest";
import { newRequest } from "../defaults";
import { closeTab, dropGoneItems, initialTabs, isRequestTab, openInTab, openItemTab, reopenClosed, setPlace, type TabsState } from "./tabs";

const always = () => true;
const ids = (s: TabsState) => s.tabs.map((t) => t.id);

describe("tabs of suites, flows and tools", () => {
  it("one item has one tab, however often it is opened", () => {
    let s = openItemTab(initialTabs(), "suite", "a", { preview: false });
    s = openItemTab(s, "flow", "a", { preview: false });
    s = openItemTab(s, "suite", "a", { preview: true });
    expect(ids(s).slice(1)).toEqual(["suite:a", "flow:a"]);
    expect(s.activeId).toBe("suite:a");
    expect(s.tabs[1].preview, "a tab that stays goes on staying").toBe(false);
  });

  it("a single click reuses the preview tab for every kind, but not one with work in it", () => {
    let s = openItemTab(initialTabs({ ...newRequest(), url: "http://api.example.test" }), "suite", "a", { preview: true });
    s = openItemTab(s, "flow", "b", { preview: true });
    s = openInTab(s, { ...newRequest(), url: "http://api.example.test/c" }, { preview: true });
    expect(s.tabs).toHaveLength(2);
    s = openItemTab(s, "tool", "d", { preview: true, hasWork: (t) => isRequestTab(t) });
    expect(s.tabs).toHaveLength(3);
    expect(s.tabs.filter((t) => t.preview).map((t) => t.id)).toEqual(["tool:d"]);
  });

  it("takes the place of a request nobody has typed into", () => {
    expect(ids(openItemTab(initialTabs(), "tool", "a", { preview: false, mayReplaceBlank: always }))).toEqual(["tool:a"]);
    expect(openItemTab(initialTabs({ ...newRequest(), url: "x" }), "tool", "a", { preview: false, mayReplaceBlank: always }).tabs).toHaveLength(2);
  });

  it("a closed tab comes back once, with its place", () => {
    let s = setPlace(openItemTab(initialTabs(), "suite", "a", { preview: false }), "suite:a", { caseId: "k" });
    s = closeTab(s, "suite:a");
    const again = openItemTab(s, "suite", "a", { preview: false });
    expect(again.closed.map((t) => t.id)).not.toContain("suite:a");
    s = reopenClosed(s);
    expect(s.tabs.find((t) => t.id === "suite:a")).toMatchObject({ caseId: "k" });
  });

  it("the same place is no change", () => {
    const s = openItemTab(initialTabs(), "suite", "a", { preview: false, caseId: "k" });
    expect(setPlace(s, "suite:a", { caseId: "k" })).toBe(s);
  });

  it("an item that is gone leaves no tab, open or closed, and there is always one tab", () => {
    let s = openItemTab(initialTabs(), "suite", "a", { preview: false, mayReplaceBlank: always });
    expect(dropGoneItems(s, always)).toBe(s);
    s = closeTab(openItemTab(s, "flow", "b", { preview: false }), "flow:b");
    s = dropGoneItems(s, () => false);
    expect(s.closed).toEqual([]);
    expect(s.tabs).toHaveLength(1);
    expect(isRequestTab(s.tabs[0])).toBe(true);
    expect(s.activeId).toBe(s.tabs[0].id);
  });
});

describe("a person coming from the version with four sections", () => {
  const data = new Map<string, string>();
  beforeEach(() => {
    data.clear();
    vi.resetModules();
    vi.stubGlobal("localStorage", { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k) });
  });
  const put = (values: Record<string, unknown>) => Object.entries(values).forEach(([k, v]) => data.set(`rest-runner.${k}`, JSON.stringify(v)));
  const start = async () => ({ ...(await import("./openTabs")), ...(await import("./tabs")) });
  const suite = { id: "s", name: "S", description: "", cases: [], options: {} };
  const tool = { id: "t", name: "T", description: "", inputs: [], calls: [], blocks: [], settings: {} };

  it("finds the item of each section in a tab, and the one that was on screen on screen", async () => {
    put({ section: "tools", "test-suites": [suite], tools: [tool], "test-open-suite": "s", "tool-open": "t", "tools-mode": "build" });
    const { adoptSections, initialTabs: fresh, oldPage } = await start();
    const s = adoptSections(fresh());
    expect(s.tabs).toMatchObject([{ id: "suite:s" }, { id: "tool:t", editing: true }]);
    expect(s.activeId).toBe("tool:t");
    expect(oldPage()).toBe("library");
  });

  it("keeps the requests that were open, and stays on them", async () => {
    put({ section: "requests", "test-suites": [suite], "test-open-suite": "s" });
    const { adoptSections, initialTabs: fresh } = await start();
    const before = fresh({ ...newRequest(), url: "http://api.example.test" });
    const s = adoptSections(before);
    expect(s.tabs.map((t) => t.id)).toEqual([before.activeId, "suite:s"]);
    expect(s.activeId).toBe(before.activeId);
  });

  it("opens nothing for an item that is gone, and forgets the old keys only when asked", async () => {
    put({ section: "runs", "test-open-suite": "gone", "flow-open": 7, "tools-nav-width": 300 });
    const { adoptSections, forgetSectionPage, forgetSections, initialTabs: fresh, oldPage } = await start();
    const before = fresh();
    expect(adoptSections(before)).toBe(before);
    expect(oldPage()).toBe("runs");
    expect(data.has("rest-runner.section")).toBe(true);
    // Without rest-runner.page stored yet, forgetSections keeps rest-runner.section.
    forgetSections();
    for (const key of ["test-open-suite", "flow-open", "tools-nav-width"]) expect(data.has(`rest-runner.${key}`), key).toBe(false);
    expect(data.has("rest-runner.section")).toBe(true);
    // Once both page and v2 tabs are stored, rest-runner.section is removed too.
    put({ page: "runs", tabs: { v: 2, activeId: before.activeId, tabs: before.tabs } });
    forgetSectionPage();
    expect(data.has("rest-runner.section")).toBe(false);
  });
});
