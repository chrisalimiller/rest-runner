import { describe, expect, it } from "vitest";
import { nextFocusIndex, resolveTabTarget } from "./useFocusTrap";

describe("nextFocusIndex", () => {
  it("moves forward and back, wrapping at the ends", () => {
    expect(nextFocusIndex(3, 0, false)).toBe(1);
    expect(nextFocusIndex(3, 2, false)).toBe(0);
    expect(nextFocusIndex(3, 0, true)).toBe(2);
    expect(nextFocusIndex(3, 2, true)).toBe(1);
  });

  it("starts at an end when focus is outside, and does nothing with nothing to focus", () => {
    expect(nextFocusIndex(3, -1, false)).toBe(0);
    expect(nextFocusIndex(3, -1, true)).toBe(2);
    expect(nextFocusIndex(0, -1, false)).toBe(-1);
  });
});

describe("resolveTabTarget", () => {
  const makeEl = () => ({}) as HTMLElement;

  it("traps Tab and Shift+Tab when focus starts on a tabIndex=-1 container inside the modal", () => {
    const body = makeEl();
    const first = makeEl();
    const last = makeEl();
    const inside = new Set<unknown>([body, first, last]);
    const root = { contains: (node: Node | null) => inside.has(node) };

    expect(resolveTabTarget(root, [first, last], body, false)).toEqual({ preventDefault: true, target: first });
    expect(resolveTabTarget(root, [first, last], body, true)).toEqual({ preventDefault: true, target: last });
  });

  it("lets the browser handle Tab between interior tabbable items and wraps at edges", () => {
    const first = makeEl();
    const middle = makeEl();
    const last = makeEl();
    const inside = new Set<unknown>([first, middle, last]);
    const root = { contains: (node: Node | null) => inside.has(node) };

    expect(resolveTabTarget(root, [first, middle, last], middle, false)).toEqual({ preventDefault: false });
    expect(resolveTabTarget(root, [first, middle, last], middle, true)).toEqual({ preventDefault: false });
    expect(resolveTabTarget(root, [first, middle, last], last, false)).toEqual({ preventDefault: true, target: first });
    expect(resolveTabTarget(root, [first, middle, last], first, true)).toEqual({ preventDefault: true, target: last });
    expect(resolveTabTarget(root, [], middle, false)).toEqual({ preventDefault: true });
  });
});
