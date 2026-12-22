import { describe, expect, it } from "vitest";
import { fittedColumnWidth } from "./columnWidth";

describe("fitted column widths", () => {
  it("keeps the preference until there is a visible layout to fit", () => {
    expect(fittedColumnWidth(320, 0, 700, 180, 480)).toBe(320);
  });

  it("fits a narrow layout and restores the same preference when space returns", () => {
    const preferred = 320;
    expect(fittedColumnWidth(preferred, 900, 700, 180, 480)).toBe(200);
    expect(fittedColumnWidth(preferred, 1280, 700, 180, 480)).toBe(320);
  });
});
