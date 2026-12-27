import { describe, expect, it } from "vitest";
import { nextByArrow } from "./arrowKeys";

describe("nextByArrow", () => {
  it("wraps with the arrow keys", () => {
    expect(nextByArrow(4, "ArrowRight", 5)).toBe(0);
    expect(nextByArrow(0, "ArrowLeft", 5)).toBe(4);
    expect(nextByArrow(0, "ArrowRight", 5)).toBe(1);
    expect(nextByArrow(4, "ArrowDown", 5)).toBe(0);
    expect(nextByArrow(0, "ArrowUp", 5)).toBe(4);
  });

  it("jumps with Home and End, and ignores other keys", () => {
    expect(nextByArrow(1, "Home", 5)).toBe(0);
    expect(nextByArrow(1, "End", 5)).toBe(4);
    expect(nextByArrow(1, "a", 5)).toBeNull();
  });
});
