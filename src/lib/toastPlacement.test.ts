import { describe, expect, it } from "vitest";
import { TOAST_GAP_PX, toastBottom, type Box } from "./toastPlacement";

const space = { viewportHeight: 600, left: 16, right: 436, height: 40, resting: 52, ceiling: 52 };
const footer = (top: number, bottom: number, left = 0, right = 260): Box => ({ left, right, top, bottom });

describe("toastBottom", () => {
  it("rests above the status bar when no footer is in the way", () => {
    expect(toastBottom(space, [])).toBe(52);
    // Beside the notice, and well above it.
    expect(toastBottom(space, [footer(508, 560, 500, 900), footer(100, 140)])).toBe(52);
  });

  it("rises above a footer it would cover", () => {
    expect(toastBottom(space, [footer(508, 560)])).toBe(600 - 508 + TOAST_GAP_PX);
  });

  it("keeps rising when the first lift lands on another footer, whatever their order", () => {
    const lower = footer(508, 560);
    const upper = footer(440, 495, 100, 600);
    expect(toastBottom(space, [upper, lower])).toBe(600 - 440 + TOAST_GAP_PX);
  });

  it("stops at the ceiling", () => {
    expect(toastBottom(space, [footer(20, 560)])).toBe(600 - 52 - 40);
  });
});
