import { describe, expect, it } from "vitest";
import { chooseView, fitZoom, revealPan } from "./view";

const view = { width: 1000, height: 600 };

describe("chooseView", () => {
  it("fits a small flow", () => {
    const bounds = { x: 0, y: 0, width: 800, height: 300 };
    expect(fitZoom(bounds, view)).toBeGreaterThan(0.45);
    expect(chooseView(bounds, view, { x: 0, y: 0, width: 220, height: 80 })).toEqual({ kind: "fit" });
  });

  it("opens a big flow at zoom 1 with Start near the left edge", () => {
    const bounds = { x: 0, y: 0, width: 3000, height: 1200 };
    expect(fitZoom(bounds, view)).toBeLessThan(0.45);
    expect(chooseView(bounds, view, { x: 100, y: 200, width: 220, height: 80 })).toEqual({ kind: "centre", x: 100 + 500 - 48, y: 240, zoom: 1 });
  });

  it("centres on the flow itself when there is no Start", () => {
    expect(chooseView({ x: 0, y: 0, width: 4000, height: 2000 }, view, null)).toEqual({ kind: "centre", x: 2000, y: 1000, zoom: 1 });
  });

  it("fits at exactly the readable limit", () => {
    // usable width 880 / 0.45
    expect(chooseView({ x: 0, y: 0, width: 880 / 0.45, height: 100 }, view, null)).toEqual({ kind: "fit" });
    expect(chooseView({ x: 0, y: 0, width: 881 / 0.45, height: 100 }, view, null).kind).toBe("centre");
  });

  it("fits a three-step flow in the narrowest canvas of a 1100px window", () => {
    expect(chooseView({ x: 80, y: 160, width: 740, height: 110 }, { width: 392, height: 559 }, null)).toEqual({ kind: "fit" });
  });
});

describe("revealPan", () => {
  it("leaves a step that is already in view", () => {
    expect(revealPan({ x: 100, y: 100, width: 220, height: 80 }, view)).toEqual({ x: 0, y: 0 });
  });

  it("moves just far enough from each side", () => {
    expect(revealPan({ x: 900, y: -30, width: 220, height: 80 }, view)).toEqual({ x: -136, y: 46 });
    expect(revealPan({ x: -50, y: 580, width: 220, height: 80 }, view)).toEqual({ x: 66, y: -76 });
  });

  it("keeps the left edge of a step wider than the view", () => {
    expect(revealPan({ x: 100, y: 100, width: 2000, height: 80 }, view)).toEqual({ x: -84, y: 0 });
  });
});
