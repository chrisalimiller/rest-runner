import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CHART_PALETTE, CHART_SURFACE, contrastRatio } from "./chartPalette";

describe("the chart palette", () => {
  it.each(["dark", "light"] as const)("every %s colour can be seen on its background (3:1 for graphics)", (theme) => {
    for (const c of CHART_PALETTE[theme]) expect(contrastRatio(c, CHART_SURFACE[theme]), `${c} on ${CHART_SURFACE[theme]}`).toBeGreaterThanOrEqual(3);
  });
  it("no two colours of a theme are the same, and the two themes use different values", () => {
    expect(new Set(CHART_PALETTE.dark).size).toBe(6);
    expect(new Set(CHART_PALETTE.light).size).toBe(6);
    expect(CHART_PALETTE.dark[0]).not.toBe(CHART_PALETTE.light[0]);
  });
  it("contrastRatio is the WCAG ratio", () => {
    expect(contrastRatio("#000000", "#ffffff")).toBeCloseTo(21, 5);
    expect(contrastRatio("#777777", "#777777")).toBeCloseTo(1, 5);
  });
  it("the app stylesheet declares the same colours for both themes", () => {
    const css = readFileSync(new URL("../../components/tools/chart.css", import.meta.url), "utf8").toLowerCase();
    for (const c of [...CHART_PALETTE.dark, ...CHART_PALETTE.light]) expect(css, c).toContain(c);
  });
});
