import { expect, it } from "vitest";
import { freeNodePosition } from "./nodePlacement";

it("moves a step below a card that overlaps the edge of its proposed position", () => {
  expect(freeNodePosition({ x: 340, y: 160 }, { width: 220, height: 78 }, [
    { x: 545, y: 160, width: 220, height: 78 },
  ])).toEqual({ x: 340, y: 250 });
});

it("clears a tall note and checks for another card at the new position", () => {
  expect(freeNodePosition({ x: 340, y: 160 }, { width: 220, height: 100 }, [
    { x: 0, y: 100, width: 390, height: 200 },
    { x: 340, y: 390, width: 220, height: 100 },
  ])).toEqual({ x: 340, y: 502 });
});

it("rounds a free position without shifting it", () => {
  expect(freeNodePosition({ x: 340.4, y: 160.6 }, { width: 220, height: 78 }, [
    { x: 80, y: 160, width: 220, height: 78 },
  ])).toEqual({ x: 340, y: 161 });
});
