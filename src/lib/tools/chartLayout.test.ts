import { formatDate } from "../format";
import { describe, expect, it } from "vitest";
import type { ChartData, XKind } from "./chartData";
import { chartLayout, keyActive, markersAt, nearestIndex, pickIndices, pointText, stepIndex, tooltipAt, yAxisLabels, type Shape } from "./chartLayout";

const SIZE = { width: 400, height: 200 };

function data(ys: (number | null)[][], over: Partial<ChartData> & { xs?: number[] } = {}): ChartData {
  const { xs, ...rest } = over;
  const n = ys.length;
  const seriesCount = Math.max(1, ...ys.map((r) => r.length));
  return {
    kind: "line",
    stacked: false,
    xKind: "linear" as XKind,
    xLabel: "x",
    xFormat: "text",
    series: Array.from({ length: seriesCount }, (_, i) => ({ label: `S${i + 1}`, slot: i + 1, format: "number" as const })),
    points: ys.map((y, i) => ({ x: xs?.[i] ?? i, y })),
    skipped: 0,
    xText: (i: number) => String(xs?.[i] ?? i),
    ...rest,
  } as ChartData;
  void n;
}

/** The pixel y of a value on the layout's own y axis. */
const yOf = (l: { plot: { top: number; bottom: number }; domain: { min: number; max: number } }, v: number) => l.plot.top + ((l.domain.max - v) / (l.domain.max - l.domain.min)) * (l.plot.bottom - l.plot.top);
const allFinite = (v: unknown) => !/NaN|Infinity|undefined/.test(JSON.stringify(v));
const lines = (shapes: Shape[]) => shapes.filter((s): s is Extract<Shape, { kind: "line" }> => s.kind === "line");
const bars = (shapes: Shape[]) => shapes.filter((s): s is Extract<Shape, { kind: "bar" }> => s.kind === "bar");
/** The "x y" pairs of a path like M10 20L30 40. */
const coords = (d: string) => [...d.matchAll(/([\d.-]+) ([\d.-]+)/g)].map((m) => [Number(m[1]), Number(m[2])]);

describe("a line on a number axis", () => {
  const d = data([[0], [50], [100]], { xs: [0, 5, 10] });
  const l = chartLayout(d, SIZE);
  it("puts the lowest value on the bottom edge, the highest on the top edge, and the x range across the plot", () => {
    const pts = coords(lines(l.shapes)[0].d);
    expect(pts[0][0]).toBeCloseTo(l.plot.left, 1);
    expect(pts[0][1]).toBeCloseTo(l.plot.bottom, 1);
    expect(pts[2][0]).toBeCloseTo(l.plot.right, 1);
    expect(pts[2][1]).toBeCloseTo(l.plot.top, 1);
    expect(pts[1][1]).toBeCloseTo((l.plot.top + l.plot.bottom) / 2);
  });
  it("labels the y axis with 1-2-5 steps and puts each label where its value is", () => {
    expect(l.yTicks.map((t) => t.label)).toEqual(["0", "50", "100"]);
    expect(l.yTicks[0].pos).toBe(l.plot.bottom);
    expect(l.yTicks[2].pos).toBe(l.plot.top);
    const tall = chartLayout(d, { width: 400, height: 300 });
    expect(tall.yTicks.map((t) => t.label)).toEqual(["0", "20", "40", "60", "80", "100"]);
  });
  it("labels the x axis with number steps inside the data", () => {
    expect(l.xTicks.map((t) => t.label)).toEqual(["0", "2", "4", "6", "8", "10"]);
    expect(l.xTicks[0].pos).toBe(l.plot.left);
    expect(l.xTicks[5].pos).toBe(l.plot.right);
  });
  it("leaves room on the left for the widest y label", () => {
    const wide = chartLayout(data([[0], [123456789]]), SIZE);
    expect(wide.plot.left).toBeGreaterThan(l.plot.left);
  });
  it("has no bad numbers anywhere", () => {
    expect(allFinite(l)).toBe(true);
  });
});

describe("data with nothing to draw", () => {
  it("no points: an empty plot, no ticks, nothing thrown", () => {
    const l = chartLayout(data([]), SIZE);
    expect(l.shapes).toEqual([]);
    expect(l.xTicks).toEqual([]);
    expect(l.yTicks).toEqual([]);
    expect(allFinite(l)).toBe(true);
  });
  it("points but no numbers: the same", () => {
    expect(chartLayout(data([[null], [null]]), SIZE).shapes).toEqual([]);
  });
  it("no series: the same", () => {
    expect(chartLayout({ ...data([[1]]), series: [] }, SIZE).shapes).toEqual([]);
  });
  it("a zero-size or negative-size box does not throw", () => {
    for (const size of [{ width: 0, height: 0 }, { width: -5, height: 10 }, { width: 3, height: 3 }]) {
      for (const kind of ["line", "bar", "area", "sparkline"] as const) expect(allFinite(chartLayout(data([[1], [2], [3]], { kind }), size))).toBe(true);
    }
  });
});

describe("one point", () => {
  it("a line is a dot in the middle of the plot, not a zero-length path", () => {
    const l = chartLayout(data([[7]]), SIZE);
    expect(lines(l.shapes)).toEqual([]);
    expect(l.shapes).toHaveLength(1);
    expect(l.shapes[0]).toMatchObject({ kind: "dot", cx: (l.plot.left + l.plot.right) / 2 });
    expect(allFinite(l)).toBe(true);
  });
  it("a bar is one bar in the middle, an area is a dot", () => {
    const b = chartLayout(data([[7]], { kind: "bar" }), SIZE);
    expect(bars(b.shapes)).toHaveLength(1);
    const bar = bars(b.shapes)[0];
    expect(bar.x + bar.width / 2).toBeCloseTo((b.plot.left + b.plot.right) / 2);
    expect(chartLayout(data([[7]], { kind: "area" }), SIZE).shapes[0].kind).toBe("dot");
  });
});

describe("equal values", () => {
  it("a flat line sits in the middle of a range around the value, and the axis includes the value", () => {
    const l = chartLayout(data([[5], [5], [5]]), SIZE);
    const ys = coords(lines(l.shapes)[0].d).map((p) => p[1]);
    expect(new Set(ys).size).toBe(1);
    expect(ys[0]).toBeGreaterThan(l.plot.top);
    expect(ys[0]).toBeLessThan(l.plot.bottom);
    expect(l.yTicks.some((t) => t.label === "5")).toBe(true);
    expect(allFinite(l)).toBe(true);
  });
  it("all zero gives an axis from 0 to 1", () => {
    const l = chartLayout(data([[0], [0]]), SIZE);
    expect(l.domain).toEqual({ min: 0, max: 1 });
  });
  it("equal bars all reach the same height, from zero", () => {
    const l = chartLayout(data([[4], [4], [4]], { kind: "bar" }), SIZE);
    expect(new Set(bars(l.shapes).map((b) => b.height)).size).toBe(1);
    expect(bars(l.shapes)[0].y + bars(l.shapes)[0].height).toBeCloseTo(l.zeroY!);
  });
});

describe("negative values", () => {
  it("a line's axis covers them, with the ticks below zero", () => {
    const l = chartLayout(data([[-30], [-10], [20]]), SIZE);
    expect(l.domain.min).toBeLessThanOrEqual(-30);
    expect(l.yTicks.map((t) => t.label)).toContain("-20");
  });
  it("bars grow down from the zero line when negative and up when positive", () => {
    const l = chartLayout(data([[-10], [10], [0]], { kind: "bar" }), SIZE);
    const [down, up, zero] = [bars(l.shapes).find((b) => b.height > 0 && b.y >= l.zeroY! - 0.01), bars(l.shapes).find((b) => b.y + b.height <= l.zeroY! + 0.01), undefined];
    expect(down).toBeDefined();
    expect(up).toBeDefined();
    expect(zero).toBeUndefined();
    expect(bars(l.shapes)).toHaveLength(2);
    expect(down!.y).toBeCloseTo(l.zeroY!);
    expect(up!.y + up!.height).toBeCloseTo(l.zeroY!);
  });
  it("an area fills to the zero line", () => {
    const l = chartLayout(data([[-5], [5]], { kind: "area" }), SIZE);
    const area = l.shapes.find((s) => s.kind === "area") as Extract<Shape, { kind: "area" }>;
    expect(coords(area.d).slice(-2).every((p) => Math.abs(p[1] - l.zeroY!) < 0.01)).toBe(true);
  });
});

describe("dates", () => {
  const day = (d: number) => new Date(2026, 11, d).getTime();
  const d = data([[1], [4], [2]], { xKind: "time", xs: [day(1), day(3), day(5)] });
  const l = chartLayout(d, SIZE);
  it("spaces points by time, so the middle point (day 3 of 1 to 5) is in the middle", () => {
    const xs = coords(lines(l.shapes)[0].d).map((p) => p[0]);
    expect(xs[1]).toBeCloseTo((l.plot.left + l.plot.right) / 2);
  });
  it("puts date labels at whole days, in place", () => {
    expect(l.xTicks.map((t) => t.label)).toEqual([1, 2, 3, 4, 5].map((d) => formatDate(new Date(2026, 11, d), { year: false })));
    expect(l.xTicks[0].pos).toBe(l.plot.left);
    expect(l.xTicks[4].pos).toBe(l.plot.right);
  });
  it("points a day apart are as far apart as the days between them", () => {
    const uneven = chartLayout(data([[1], [1], [1]], { xKind: "time", xs: [day(1), day(2), day(10)] }), SIZE);
    const xs = uneven.xs;
    expect((xs[1] - xs[0]) / (xs[2] - xs[1])).toBeCloseTo(1 / 8);
  });
});

describe("categories", () => {
  it("sit one after another with equal gaps, whatever they are", () => {
    const l = chartLayout(data([[1], [2], [3], [4]], { xKind: "category" }), SIZE);
    const gaps = l.xs.slice(1).map((x, i) => x - l.xs[i]);
    expect(new Set(gaps.map((g) => g.toFixed(6))).size).toBe(1);
    expect(l.xs[0]).toBeGreaterThan(l.plot.left);
    expect(l.xs[3]).toBeLessThan(l.plot.right);
  });
  it("thin their labels so they do not overlap, and keep the first", () => {
    const ys = Array.from({ length: 60 }, (_, i) => [i]);
    const l = chartLayout(data(ys, { xKind: "category" }), SIZE);
    expect(l.xTicks.length).toBeLessThanOrEqual(Math.floor((l.plot.right - l.plot.left) / 56));
    expect(l.xTicks[0].label).toBe("0");
    const gaps = l.xTicks.slice(1).map((t, i) => t.pos - l.xTicks[i].pos);
    expect(Math.min(...gaps)).toBeGreaterThanOrEqual(56 - 1);
  });
});

describe("gaps", () => {
  it("a missing value breaks the line, and a point alone between gaps is a dot", () => {
    const l = chartLayout(data([[1], [2], [null], [3], [null], [4], [5]]), SIZE);
    expect(lines(l.shapes)).toHaveLength(2);
    expect(l.shapes.filter((s) => s.kind === "dot")).toHaveLength(1);
  });
});

describe("several series", () => {
  it("each series has its own line in its own slot, on one shared axis", () => {
    const l = chartLayout(data([[1, 10], [2, 20], [3, 30]]), SIZE);
    expect(lines(l.shapes).map((s) => s.slot)).toEqual([1, 2]);
    expect(l.domain.max).toBeGreaterThanOrEqual(30);
  });
  it("grouped bars sit side by side inside the band, each in its own slot", () => {
    const l = chartLayout(data([[1, 2], [3, 4]], { kind: "bar" }), SIZE);
    const b = bars(l.shapes);
    expect(b).toHaveLength(4);
    expect(b[0].x + b[0].width).toBeLessThanOrEqual(b[1].x + 0.01);
    expect(b.map((x) => x.slot)).toEqual([1, 2, 1, 2]);
  });
  it("stacked bars rise one on top of the other, positives up and negatives down", () => {
    const l = chartLayout(data([[3, 2, -1]], { kind: "bar", stacked: true }), SIZE);
    const [a, b, c] = bars(l.shapes);
    expect(a.y + a.height).toBeCloseTo(l.zeroY!);
    expect(b.y + b.height).toBeCloseTo(a.y);
    expect(c.y).toBeCloseTo(l.zeroY!);
    expect(l.domain.max).toBeGreaterThanOrEqual(5);
    expect(l.domain.min).toBeLessThanOrEqual(-1);
  });
  it("stacked areas run from the total below to the total including them", () => {
    const l = chartLayout(data([[1, 2], [1, 2]], { kind: "area", stacked: true }), SIZE);
    const [first, second] = l.shapes.filter((s) => s.kind === "area") as Extract<Shape, { kind: "area" }>[];
    const topOfFirst = coords(first.d)[0][1];
    const floorOfSecond = coords(second.d).slice(-2)[0][1];
    expect(floorOfSecond).toBeCloseTo(topOfFirst);
  });
});

describe("a sparkline", () => {
  const l = chartLayout(data([[1], [5], [3], [8]], { kind: "sparkline" }), { width: 120, height: 32 });
  it("has no axes, fills the box, and marks the last value", () => {
    expect(l.axes).toBe(false);
    expect(l.xTicks).toEqual([]);
    expect(l.yTicks).toEqual([]);
    expect(l.plot.left).toBeLessThanOrEqual(2);
    expect(l.shapes.filter((s) => s.kind === "dot")).toHaveLength(1);
    expect(lines(l.shapes)).toHaveLength(1);
    expect(allFinite(l)).toBe(true);
  });
  it("copes with one point and with equal values", () => {
    expect(allFinite(chartLayout(data([[3]], { kind: "sparkline" }), { width: 120, height: 32 }))).toBe(true);
    expect(allFinite(chartLayout(data([[3], [3]], { kind: "sparkline" }), { width: 120, height: 32 }))).toBe(true);
  });
});

describe("a very large set", () => {
  const N = 10_000;
  const ys = Array.from({ length: N }, (_, i) => [Math.sin(i / 50) * 10 + (i === 5000 ? 500 : 0)]);
  it("draws about a few points per pixel column, and keeps the spike", () => {
    const l = chartLayout(data(ys), SIZE);
    const w = l.plot.right - l.plot.left;
    expect(l.drawn.total).toBe(N);
    expect(l.drawn.shown).toBeLessThanOrEqual(Math.ceil(w) * 4);
    const top = Math.min(...coords(lines(l.shapes)[0].d).map((p) => p[1]));
    expect(top).toBeCloseTo(yOf(l, ys[5000][0]), 1);
    expect(allFinite(l)).toBe(true);
  });
  it("bars are thinned to what fits, keeping the tallest in each stretch", () => {
    const l = chartLayout(data(ys, { kind: "bar" }), SIZE);
    expect(bars(l.shapes).length).toBeLessThanOrEqual(Math.floor((l.plot.right - l.plot.left) / 3));
    expect(Math.min(...bars(l.shapes).map((b) => b.y))).toBeCloseTo(yOf(l, ys[5000][0]), 1);
  });
  it("a spike and a dip in the same band of bars both show: the band draws its whole span", () => {
    const flat = Array.from({ length: N }, (_, i) => [i === 4321 ? 950 : i === 4322 ? -200 : 100]);
    const l = chartLayout(data(flat, { kind: "bar" }), SIZE);
    const all = bars(l.shapes);
    expect(Math.min(...all.map((b) => b.y))).toBeCloseTo(yOf(l, 950), 1);
    expect(Math.max(...all.map((b) => b.y + b.height))).toBeCloseTo(yOf(l, -200), 1);
    // The band that holds both is one bar from the dip up to the spike.
    const both = all.find((b) => Math.abs(b.y - yOf(l, 950)) < 0.1)!;
    expect(both.y + both.height).toBeCloseTo(yOf(l, -200), 1);
  });
  it("a thinned band stands on the zero line: a band of values from 90 to 110 is a bar from 0 to 110, not a floating one", () => {
    const l = chartLayout(data(Array.from({ length: N }, (_, i) => [90 + (i % 21)]), { kind: "bar" }), SIZE);
    for (const b of bars(l.shapes)) {
      expect(b.y + b.height).toBeCloseTo(l.zeroY!, 1);
      expect(b.y).toBeCloseTo(yOf(l, 110), 1);
    }
  });
  it("a band of values that are all below zero is a bar from 0 down to the lowest", () => {
    const l = chartLayout(data(Array.from({ length: N }, (_, i) => [-5 - (i % 40)]), { kind: "bar" }), SIZE);
    for (const b of bars(l.shapes)) {
      expect(b.y).toBeCloseTo(l.zeroY!, 1);
      expect(b.y + b.height).toBeCloseTo(yOf(l, -44), 1);
    }
  });
  it("stacked bars keep the stack with the most above zero and the one with the most below it", () => {
    const rows = Array.from({ length: N }, (_, i) => (i === 4321 ? [900, 50] : i === 4322 ? [-100, -100] : [10, 10]));
    const l = chartLayout(data(rows, { kind: "bar", stacked: true }), SIZE);
    const all = bars(l.shapes);
    expect(Math.min(...all.map((b) => b.y))).toBeCloseTo(yOf(l, 950), 1);
    expect(Math.max(...all.map((b) => b.y + b.height))).toBeCloseTo(yOf(l, -200), 1);
  });
  it("areas, stacked areas and sparklines are thinned too", () => {
    for (const over of [{ kind: "area" as const }, { kind: "area" as const, stacked: true }, { kind: "sparkline" as const }]) {
      const two = ys.map((r) => [r[0], Math.abs(r[0])]);
      const l = chartLayout(data(two, over), SIZE);
      expect(l.shapes.length).toBeLessThan(40);
      expect(JSON.stringify(l.shapes).length).toBeLessThan(60_000);
    }
  });
  it("is fast: layout of 10 000 points with three series stays well under a second", () => {
    const three = ys.map((r, i) => [r[0], r[0] + 3, Math.cos(i / 30)]);
    const t = performance.now();
    chartLayout(data(three), SIZE);
    chartLayout(data(three, { kind: "area", stacked: true }), SIZE);
    chartLayout(data(three, { kind: "bar" }), SIZE);
    expect(performance.now() - t).toBeLessThan(1000);
  });
  it("pickIndices keeps first, lowest, highest and last of each column, in order, and marks gaps", () => {
    const values = [5, 1, 9, 4, 4, null, 2, 2];
    const xs = [0.1, 0.2, 0.3, 0.4, 1.1, 1.2, 2.1, 2.2];
    expect(pickIndices(values, xs, 0, 3)).toEqual([0, 1, 2, 3, 4, -1, 6, 7]);
    expect(pickIndices([3, 3, 3], [0, 0, 0], 0, 1)).toEqual([0, 2]);
  });
});

describe("finding a point", () => {
  it("nearestIndex finds the closest x, at both ends and between", () => {
    const xs = [10, 20, 40];
    expect([nearestIndex(xs, -5), nearestIndex(xs, 14), nearestIndex(xs, 16), nearestIndex(xs, 31), nearestIndex(xs, 99), nearestIndex([], 5)]).toEqual([0, 0, 1, 2, 2, -1]);
  });
  it("stepIndex moves by the keys and stops at the ends", () => {
    expect([stepIndex(2, "ArrowRight", 5), stepIndex(4, "ArrowRight", 5), stepIndex(0, "ArrowLeft", 5), stepIndex(2, "Home", 5), stepIndex(2, "End", 5), stepIndex(2, "PageDown", 5), stepIndex(2, "a", 5), stepIndex(0, "ArrowRight", 0)]).toEqual([3, 4, 0, 0, 4, 4, null, null]);
  });
  it("the tooltip says x and every series' value in its format, and a missing value as a dash", () => {
    const d = data([[1234.5, null]], { xs: [7] });
    d.series[0].format = "money";
    const t = tooltipAt(d, 0)!;
    expect(t.x).toBe("7");
    expect(t.rows.map((r) => [r.label, r.value])).toEqual([["S1", (1234.5).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })], ["S2", "—"]]);
    expect(tooltipAt(d, 3)).toBeNull();
    expect(pointText(d, 0)).toContain("S1");
  });
  it("markers sit on the line, and on the top of the layer when stacked", () => {
    const d = data([[1, 2], [3, 4]], { kind: "bar", stacked: true });
    const l = chartLayout(d, SIZE);
    const m = markersAt(l, d, 1);
    expect(m).toHaveLength(2);
    expect(m[0].cy).toBeGreaterThan(m[1].cy);
    expect(markersAt(l, d, 9)).toEqual([]);
    const plain = data([[1, 2]]);
    expect(markersAt(chartLayout(plain, SIZE), plain, 0).map((x) => x.cx)).toEqual([chartLayout(plain, SIZE).xs[0], chartLayout(plain, SIZE).xs[0]]);
  });
});

describe("the y axis labels", () => {
  const labels = (ys: number[], format: "percent" | "number" | "money" | "bytes", size = SIZE) => chartLayout(data(ys.map((y) => [y]), { series: [{ label: "S", slot: 1, format }] }), size).yTicks.map((t) => t.label);

  it("reads every percent tick as a share while the axis stays within 0 to 1, and as a percent once it goes past", () => {
    expect(yAxisLabels([0, 0.5, 1], "percent", 1)).toEqual(["0%", "50%", "100%"]);
    expect(yAxisLabels([0, 0.5, 1, 1.5, 2], "percent", 1)).toEqual(["0%", "0.5%", "1%", "1.5%", "2%"]);
    expect(yAxisLabels([-1, 0, 1], "percent", 0)).toEqual(["-100%", "0%", "100%"]);
  });
  it("a percent axis that crosses 1.0 is still in order, in a drawn chart", () => {
    const l = labels([0, 1, 2], "percent");
    const nums = l.map((t) => parseFloat(t));
    expect(nums).toEqual([...nums].sort((a, b) => a - b));
    expect(new Set(l).size).toBe(l.length);
  });
  it("shortens plain numbers from 10,000, and leaves them whole when shortening would make two ticks the same", () => {
    expect(labels([0, 50_000], "number")).toContain("20K");
    expect(yAxisLabels([10_000, 10_001, 10_002], "number", 0)).toEqual(["10,000", "10,001", "10,002"]);
    expect(yAxisLabels([0, 5, 10], "number", 0)).toEqual(["0", "5", "10"]);
  });
  it("reads other formats tick by tick", () => {
    expect(yAxisLabels([0, 1024, 2048], "bytes", 0)).toEqual(["0 B", "1 KB", "2 KB"]);
  });
});

describe("stacked series that are all gaps", () => {
  it("draws nothing, like any other chart with no numbers", () => {
    const d = data([[null, null], [null, null]], { kind: "bar", stacked: true });
    const l = chartLayout(d, SIZE);
    expect(l.shapes).toEqual([]);
    expect(l.yTicks).toEqual([]);
    expect(chartLayout({ ...d, kind: "area" }, SIZE).yTicks).toEqual([]);
  });
  it("still stacks when some values are there", () => {
    const l = chartLayout(data([[1, null], [null, 2]], { kind: "bar", stacked: true }), SIZE);
    expect(l.shapes.length).toBe(2);
  });
});

describe("keyActive", () => {
  it("moves the point with the arrows, and starts at the first point going back from none", () => {
    expect(keyActive(null, "ArrowRight", 5)).toEqual({ active: 0 });
    expect(keyActive(null, "ArrowLeft", 5)).toEqual({ active: 0 });
    expect(keyActive(2, "ArrowRight", 5)).toEqual({ active: 3 });
    expect(keyActive(4, "End", 5)).toEqual({ active: 4 });
  });
  it("Escape puts the point away, and is not handled when there is none, so it can close what the chart is in", () => {
    expect(keyActive(2, "Escape", 5)).toEqual({ active: null });
    expect(keyActive(null, "Escape", 5)).toBeNull();
  });
  it("leaves keys it does not use, and charts with no points, alone", () => {
    expect(keyActive(1, "a", 5)).toBeNull();
    expect(keyActive(null, "ArrowRight", 0)).toBeNull();
  });
});
