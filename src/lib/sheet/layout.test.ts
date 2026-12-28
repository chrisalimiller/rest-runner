import { describe, expect, it } from "vitest";
import { drawn, heightOf, makeLayout, PANEL_HEIGHT, placeAt, shiftOf, topOf } from "./layout";
import type { RowId } from "./sheet";

const ids = (n: number, from = 1) => Array.from({ length: n }, (_, i) => (from + i) as RowId);
const set = (...n: number[]) => new Set(n as RowId[]);
const H = 30;

describe("where rows stand", () => {
  it("agrees with adding up every row", () => {
    const layout = makeLayout(ids(50), set(1, 7, 8, 50), H);
    let y = 0;
    layout.ids.forEach((id, i) => {
      expect(topOf(layout, i)).toBe(y);
      expect(placeAt(layout, y)).toBe(i);
      y += H + (set(1, 7, 8, 50).has(id) ? PANEL_HEIGHT : 0);
      expect(placeAt(layout, y - 1)).toBe(i);
    });
    expect(heightOf(layout)).toBe(y);
  });

  it("draws what is in view and at least twelve rows around it, and never a row that is not there", () => {
    const layout = makeLayout(ids(1000), set(100, 101), H);
    for (let top = 0; top < heightOf(layout); top += 777) {
      const [first, end] = drawn(layout, top, top + 600);
      expect(first).toBeLessThanOrEqual(Math.max(0, placeAt(layout, top) - 8));
      expect(end).toBeGreaterThanOrEqual(Math.min(1000, placeAt(layout, top + 600) + 12));
      expect(end - first).toBeLessThan(60);
    }
    expect(drawn(makeLayout([], new Set(), H), 0, 600)).toEqual([0, 0]);
  });
});

describe("holding what is on screen still", () => {
  const closed = makeLayout(ids(100), new Set(), H);
  it("keeps the active row in its place when rows above it open", () => {
    const after = makeLayout(ids(100), set(2, 30, 60), H);
    expect(shiftOf(closed, after, 900, 1500, 41 as RowId)).toBe(2 * PANEL_HEIGHT);
  });
  it("keeps the top row when the active one is out of view", () => {
    const after = makeLayout(ids(100), set(2, 60), H);
    expect(shiftOf(closed, after, 900, 1500, 90 as RowId)).toBe(PANEL_HEIGHT);
  });
  it("does not leave the top of the sheet, and takes the next row for one that is gone", () => {
    expect(shiftOf(closed, makeLayout(ids(100), set(1), H), 0, 600, null)).toBe(0);
    const less = closed.ids.filter((id) => id !== 31 && id !== 5);
    expect(shiftOf(closed, makeLayout(less, new Set(), H), 900, 1500, null)).toBe(-2 * H);
  });
});
