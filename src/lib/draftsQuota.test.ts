import { describe, expect, it } from "vitest";
import { newRequest } from "./defaults";
import { fitTabs, saveOverDrafts, type StoredTabs, type TabsState } from "./library/tabs";

const tab = (id: string, size: number) => ({ id, def: { ...newRequest(), id, name: id, url: "/" + id, body: "x".repeat(size) }, pinned: false, preview: false });
const withClosed = (...sizes: [string, number][]): TabsState => ({ tabs: [tab("open", 10)], activeId: "open", closed: sizes.map(([id, size]) => ({ ...tab(id, size), unsaved: true })) });

/** Storage with room for `room` characters, shared by the tabs and whatever else is saved. */
function storage(room: number) {
  const s = { tabs: null as StoredTabs | null, other: 0 };
  const size = (t: StoredTabs | null) => (t ? JSON.stringify(t).length : 0);
  return {
    s,
    saveTabs: (t: StoredTabs) => (size(t) + s.other <= room ? ((s.tabs = t), true) : false),
    saveOther: (length: number) => () => (size(s.tabs) + length <= room ? ((s.other = length), true) : false),
  };
}
const closedIds = (t: StoredTabs | null) => (t?.closed ?? []).map((c) => c.id);

describe("an explicit save that storage refuses", () => {
  const state = withClosed(["newest", 1000], ["middle", 1000], ["oldest", 1000]);

  it("drops stored closed drafts, oldest first, until it fits", () => {
    const { s, saveTabs, saveOther } = storage(6000);
    fitTabs(state, saveTabs);
    expect(saveOverDrafts(saveOther(3500), s.tabs, saveTabs)).toBe(true);
    expect(closedIds(s.tabs)).toEqual(["newest"]);
    expect(state.closed).toHaveLength(3);
  });

  it("puts the drafts back when dropping them all would not be enough", () => {
    const { s, saveTabs, saveOther } = storage(6000);
    fitTabs(state, saveTabs);
    expect(saveOverDrafts(saveOther(7000), s.tabs, saveTabs)).toBe(false);
    expect(closedIds(s.tabs)).toEqual(["newest", "middle", "oldest"]);
  });
});

describe("a closed draft too large to store", () => {
  it("is skipped, and the older ones are kept", () => {
    const { s, saveTabs } = storage(5000);
    expect(fitTabs(withClosed(["a", 100], ["huge", 9000], ["b", 100], ["big", 9000], ["c", 100]), saveTabs)).toEqual({ stored: true, leftOut: ["huge", "big"] });
    expect(closedIds(s.tabs)).toEqual(["a", "b", "c"]);
  });
});
