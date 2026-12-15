import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CHART_PALETTE, CHART_SURFACE, contrastRatio } from "./chartPalette";

describe("the chart palette", () => {
  it.each(["dark", "light"] as const)("every %s colour reads on its background (4.5:1, as text does)", (theme) => {
    for (const c of CHART_PALETTE[theme]) expect(contrastRatio(c, CHART_SURFACE[theme]), `${c} on ${CHART_SURFACE[theme]}`).toBeGreaterThanOrEqual(4.5);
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

  const css = readFileSync(new URL("../../styles.css", import.meta.url), "utf8");
  const tokens = [...css.matchAll(/--chart-(\d):\s*(#[0-9a-fA-F]{6});/g)].map((m) => [Number(m[1]), m[2].toLowerCase()] as const);
  it("the app stylesheet declares the same six colours in each of its three theme blocks (dark, Mist, and Mist by system preference)", () => {
    expect(tokens).toHaveLength(18);
    const [dark, mist, system] = [0, 6, 12].map((i) => tokens.slice(i, i + 6));
    expect(dark.map(([n]) => n)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(dark.map(([, c]) => c)).toEqual([...CHART_PALETTE.dark]);
    expect(mist.map(([, c]) => c)).toEqual([...CHART_PALETTE.light]);
    expect(system.map(([, c]) => c)).toEqual([...CHART_PALETTE.light]);
  });
  it("the surfaces the contrast is measured on are the stylesheet's --bg-soft", () => {
    const soft = [...css.matchAll(/--bg-soft:\s*(#[0-9a-fA-F]{6});/g)].map((m) => m[1].toLowerCase());
    expect(soft[0]).toBe(CHART_SURFACE.dark);
    expect(soft.slice(1)).toEqual([CHART_SURFACE.light, CHART_SURFACE.light]);
  });
  it("the chart stylesheet draws marks in the system colour for a high-contrast display, and has no colours of its own", () => {
    const chart = readFileSync(new URL("../../components/tools/chart.css", import.meta.url), "utf8");
    expect(chart).toContain("@media (forced-colors: active)");
    expect(chart).not.toMatch(/--chart-\d:\s*#/);
    expect(chart).not.toMatch(/rgba?\(/);
  });
});
