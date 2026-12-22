import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { draggedColumnWidth, fittedColumnWidth, flowPanelWidth, LAST_RUN_STACKS_AT, lastRunColumnWidth } from "./columnWidth";

it("commits a drag only when the fitted width differs from the starting width", () => {
  expect(draggedColumnWidth(352, 352)).toBeUndefined();
  expect(draggedColumnWidth(352, 330)).toBe(330);
});

describe("fitted column widths", () => {
  it("keeps the preference until there is a visible layout to fit", () => {
    expect(fittedColumnWidth(320, 0, 700, 180, 480)).toBe(320);
  });

  it("fits a narrow layout and restores the same preference when space returns", () => {
    const preferred = 320;
    expect(fittedColumnWidth(preferred, 900, 700, 180, 480)).toBe(200);
    expect(fittedColumnWidth(preferred, 1280, 700, 180, 480)).toBe(320);
  });

  it("fits the panel around the actual sidebar and palette", () => {
    expect(flowPanelWidth(640, 900, 0, 148)).toBe(392);
    expect(flowPanelWidth(640, 1100, 240, 148)).toBe(352);
    expect(flowPanelWidth(640, 1100, 40, 148)).toBe(552);
    expect(flowPanelWidth(640, 1100, 240, 0)).toBe(500);
    expect(flowPanelWidth(640, 1920, 240, 148)).toBe(640);
  });
});

describe("Testing's Last run column", () => {
  it("is reserved only while the section has room for it beside the suite", () => {
    expect(lastRunColumnWidth(960)).toBe(0);
    expect(lastRunColumnWidth(LAST_RUN_STACKS_AT)).toBe(0);
    expect(lastRunColumnWidth(LAST_RUN_STACKS_AT + 1)).toBe(280);
  });

  it("stacks in CSS at the same section width, not the window's", () => {
    const css = readFileSync("src/layout.css", "utf8");
    expect(css).toContain(`@container testing (max-width: ${LAST_RUN_STACKS_AT}px)`);
    expect(css).not.toMatch(/@media[^{]*\{\s*\.(runbook|last-run)\b/);
  });
});
