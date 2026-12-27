import { describe, expect, it } from "vitest";
import { MAX_ANIMATED_ROWS, shouldAnimateToggle } from "./treeMotion";

const base = { rows: 5, reducedMotion: false, sinceLastToggleMs: 1000 };

describe("shouldAnimateToggle", () => {
  it("animates small subtrees", () => expect(shouldAnimateToggle(base)).toBe(true));
  it("skips reduced motion, drag, empty, huge and rapid toggles", () => {
    expect(shouldAnimateToggle({ ...base, reducedMotion: true })).toBe(false);
    expect(shouldAnimateToggle({ ...base, dragging: true })).toBe(false);
    expect(shouldAnimateToggle({ ...base, rows: 0 })).toBe(false);
    expect(shouldAnimateToggle({ ...base, rows: MAX_ANIMATED_ROWS + 1 })).toBe(false);
    expect(shouldAnimateToggle({ ...base, sinceLastToggleMs: 50 })).toBe(false);
  });
});
