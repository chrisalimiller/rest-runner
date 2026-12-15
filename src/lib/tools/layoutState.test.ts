import { beforeEach, describe, expect, it } from "vitest";
import {
  clearToolLayoutState,
  loadActiveTab,
  loadCollapsedSections,
  nextTabIndex,
  resolveActiveTab,
  saveActiveTab,
  saveCollapsedSections,
  toggleCollapsedSection,
  TOOLS_ACTIVE_TAB_KEY,
  TOOLS_COLLAPSED_KEY,
} from "./layoutState";

function fakeStorage(): Storage {
  const m = new Map<string, string>();
  return {
    get length() {
      return m.size;
    },
    clear: () => m.clear(),
    getItem: (k) => (m.has(k) ? m.get(k)! : null),
    key: (i) => [...m.keys()][i] ?? null,
    removeItem: (k) => void m.delete(k),
    setItem: (k, v) => void m.set(k, String(v)),
  };
}

beforeEach(() => {
  globalThis.localStorage = fakeStorage();
});

describe("collapsed sections persistence", () => {
  it("remembers collapsed section ids per tool independently", () => {
    expect(loadCollapsedSections("t1")).toEqual([]);
    saveCollapsedSections("t1", ["s1", "s2", "s1"]);
    saveCollapsedSections("t2", ["s9"]);
    expect(loadCollapsedSections("t1")).toEqual(["s1", "s2"]);
    expect(loadCollapsedSections("t2")).toEqual(["s9"]);

    saveCollapsedSections("t1", []);
    expect(loadCollapsedSections("t1")).toEqual([]);
    expect(loadCollapsedSections("t2")).toEqual(["s9"]);
  });

  it("toggles ids cleanly without mutating the input", () => {
    const start = ["s1"];
    expect(toggleCollapsedSection(start, "s2")).toEqual(["s1", "s2"]);
    expect(toggleCollapsedSection(["s1", "s2"], "s1")).toEqual(["s2"]);
    expect(start).toEqual(["s1"]);
  });

  it("ignores malformed localStorage data without throwing", () => {
    localStorage.setItem(TOOLS_COLLAPSED_KEY, "{bad");
    expect(loadCollapsedSections("t1")).toEqual([]);
    localStorage.setItem(TOOLS_COLLAPSED_KEY, JSON.stringify({ t1: [1, 2] }));
    expect(loadCollapsedSections("t1")).toEqual([]);
  });
});

describe("active tab persistence and resolution", () => {
  it("remembers the active tab per tool across refreshes and falls back when removed", () => {
    expect(loadActiveTab("t1")).toBeNull();
    saveActiveTab("t1", "s2");
    saveActiveTab("t2", "s8");
    expect(loadActiveTab("t1")).toBe("s2");
    expect(loadActiveTab("t2")).toBe("s8");

    expect(resolveActiveTab(["s1", "s2", "s3"], loadActiveTab("t1"))).toBe("s2");
    expect(resolveActiveTab(["s1", "s3"], loadActiveTab("t1"))).toBe("s1");
    expect(resolveActiveTab([], loadActiveTab("t1"))).toBeNull();
  });

  it("clears both collapsed and active tab entries for a deleted tool only", () => {
    saveCollapsedSections("t1", ["s1"]);
    saveCollapsedSections("t2", ["s2"]);
    saveActiveTab("t1", "s1");
    saveActiveTab("t2", "s2");

    clearToolLayoutState("t1");
    expect(loadCollapsedSections("t1")).toEqual([]);
    expect(loadActiveTab("t1")).toBeNull();
    expect(loadCollapsedSections("t2")).toEqual(["s2"]);
    expect(loadActiveTab("t2")).toBe("s2");
  });

  it("ignores malformed tab storage without throwing", () => {
    localStorage.setItem(TOOLS_ACTIVE_TAB_KEY, JSON.stringify({ t1: 42 }));
    expect(loadActiveTab("t1")).toBeNull();
  });
});

describe("ARIA tablist keyboard navigation", () => {
  it("wraps ArrowRight/ArrowLeft and jumps on Home/End", () => {
    expect(nextTabIndex("ArrowRight", 0, 3)).toBe(1);
    expect(nextTabIndex("ArrowRight", 2, 3)).toBe(0);
    expect(nextTabIndex("ArrowLeft", 0, 3)).toBe(2);
    expect(nextTabIndex("ArrowLeft", 1, 3)).toBe(0);
    expect(nextTabIndex("Home", 2, 3)).toBe(0);
    expect(nextTabIndex("End", 0, 3)).toBe(2);
    expect(nextTabIndex("Enter", 0, 3)).toBeNull();
    expect(nextTabIndex("ArrowRight", 0, 0)).toBeNull();
  });
});
