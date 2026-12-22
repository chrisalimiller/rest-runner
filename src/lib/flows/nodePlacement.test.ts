import { expect, it } from "vitest";
import { newNode } from "./flows";
import { addedNodePosition, freeNodePosition } from "./nodePlacement";

it("keeps a step inside a note and lets a note cover a step", () => {
  const step = newNode("wait", { x: 100, y: 120 });
  const note = { ...newNode("note", { x: 50, y: 80 }), width: 900, height: 600 };
  expect(addedNodePosition(step, [note], new Map())).toEqual(step.position);
  expect(addedNodePosition(note, [step], new Map())).toEqual(note.position);
});

it("places a full-size request clear of a card immediately below it", () => {
  const request = newNode("run-request", { x: 340, y: 160 });
  const wait = newNode("wait", { x: 340, y: 266 });
  expect(addedNodePosition(request, [wait], new Map([[wait.id, { height: 95 }]]))).toEqual({ x: 340, y: 373 });
});

it("uses the larger of the estimated and measured step heights", () => {
  const request = newNode("run-request", { x: 340, y: 160 });
  const wait = newNode("wait", { x: 340, y: 160 });
  expect(addedNodePosition(wait, [request], new Map([[request.id, { height: 80 }]]))).toEqual({ x: 340, y: 285 });
  expect(addedNodePosition(wait, [request], new Map([[request.id, { height: 124 }]]))).toEqual({ x: 340, y: 296 });
});

it("moves a step below a card that overlaps the edge of its proposed position", () => {
  expect(freeNodePosition({ x: 340, y: 160 }, { width: 220, height: 78 }, [
    { x: 545, y: 160, width: 220, height: 78 },
  ])).toEqual({ x: 340, y: 250 });
});

it("clears a tall obstacle and checks for another card at the new position", () => {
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
