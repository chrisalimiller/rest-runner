import { describe, expect, it } from "vitest";
import { blockText, HEAD, move, OWN, tab } from "./moves";
import { parseBlock } from "./sheet";

const size = { rows: 5, columns: 4, page: 3 };
const at = (row: number, column: number) => ({ row, column });

describe("moving in the grid", () => {
  it.each([
    ["ArrowUp", false, at(0, 1), at(OWN, 1)],
    ["ArrowUp", false, at(HEAD, 1), at(HEAD, 1)],
    ["ArrowDown", false, at(4, 1), at(5, 1)],
    ["ArrowDown", false, at(5, 1), at(5, 1)],
    ["ArrowDown", true, at(1, 1), at(4, 1)],
    ["ArrowDown", true, at(4, 1), at(5, 1)],
    ["ArrowUp", true, at(3, 1), at(0, 1)],
    ["ArrowUp", true, at(0, 1), at(HEAD, 1)],
    ["ArrowLeft", false, at(1, 0), at(1, 0)],
    ["ArrowRight", true, at(1, 0), at(1, 3)],
    ["Home", false, at(2, 3), at(2, 0)],
    ["Home", true, at(3, 3), at(0, 0)],
    ["End", true, at(0, 0), at(4, 3)],
    ["PageDown", false, at(1, 2), at(4, 2)],
    ["PageUp", false, at(2, 2), at(0, 2)],
  ])("%s, with Ctrl %s, from %o to %o", (key, ctrl, from, to) => expect(move(from, key, ctrl, size)).toEqual(to));

  it("leaves other keys alone, and stays inside a sheet with no rows", () => {
    expect(move(at(0, 0), "a", false, size)).toBeNull();
    const none = { ...size, rows: 0 };
    expect(move(at(0, 0), "End", true, none)).toEqual(at(OWN, 3));
    expect(move(at(0, 0), "Home", true, none)).toEqual(at(OWN, 0));
  });

  it("goes with Tab through the cells to type in, and out at both ends", () => {
    expect(tab(at(1, 0), false, 0, 1, 5)).toEqual(at(1, 1));
    expect(tab(at(1, 1), false, 0, 1, 5)).toEqual(at(2, 0));
    expect(tab(at(5, 1), false, 0, 1, 5)).toBeNull();
    expect(tab(at(1, 0), true, 0, 1, 5)).toEqual(at(0, 1));
    expect(tab(at(1, 3), true, 0, 1, 5)).toEqual(at(1, 1));
    expect(tab(at(HEAD, 0), true, 0, 1, 5)).toBeNull();
  });
});

it("copies cells so that a paste gives the same ones", () => {
  const cells = [["a", "", "two\nlines"], ['say "hi"', "tab\there", "ü"]];
  expect(parseBlock(blockText(cells))).toEqual(cells);
});
