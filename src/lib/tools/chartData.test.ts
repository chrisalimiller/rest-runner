import { describe, expect, it } from "vitest";
import { chartData, chartSummary, chartView } from "./chartData";
import { newBlock, newCall } from "./tools";
import type { CallResult, ChartSpec, ListChartSource, ToolCall } from "./types";

const spec = (over: Partial<ListChartSource> = {}, kind: ChartSpec["kind"] = "line"): ChartSpec => ({
  kind,
  source: { kind: "list", x: { path: "$.t", label: "Time", format: "text" }, y: [{ path: "$.v", label: "Value", format: "number" }], ...over },
});

describe("chartData", () => {
  it("reads one point per item, numbers from numeric strings, and null where there is no number", () => {
    const d = chartData(spec(), [{ t: 1, v: 10 }, { t: 2, v: "20.5" }, { t: 3, v: "n/a" }, { t: 4 }, { t: 5, v: true }]);
    expect(d.xKind).toBe("linear");
    expect(d.points.map((p) => p.y[0])).toEqual([10, 20.5, null, null, null]);
  });
  it("sorts a number or date axis by x, keeping ties in list order, and leaves categories in list order", () => {
    const d = chartData(spec(), [{ t: 3, v: 3 }, { t: 1, v: 1 }, { t: 3, v: 33 }, { t: 2, v: 2 }]);
    expect(d.points.map((p) => [p.x, p.y[0]])).toEqual([[1, 1], [2, 2], [3, 3], [3, 33]]);
    const c = chartData(spec(), [{ t: "b", v: 1 }, { t: "a", v: 2 }]);
    expect(c.xKind).toBe("category");
    expect(c.points.map((p, i) => [p.x, c.xText(i)])).toEqual([[0, "b"], [1, "a"]]);
  });
  it("reads ISO dates as a time axis, and epoch seconds when the format says date", () => {
    const iso = chartData(spec(), [{ t: "2026-12-02", v: 1 }, { t: "2026-12-01", v: 2 }]);
    expect(iso.xKind).toBe("time");
    expect(iso.points.map((p) => p.x)).toEqual([new Date(2026, 11, 1).getTime(), new Date(2026, 11, 2).getTime()]);
    const secs = chartData(spec({ x: { path: "$.t", label: "", format: "date" } }), [{ t: 1_700_000_000, v: 1 }, { t: 1_700_086_400, v: 2 }]);
    expect(secs.xKind).toBe("time");
    expect(secs.points[1].x - secs.points[0].x).toBe(86_400_000);
  });
  it("a mix of numbers and words is a category axis, not a broken number axis", () => {
    expect(chartData(spec(), [{ t: 1, v: 1 }, { t: "two", v: 2 }]).xKind).toBe("category");
  });
  it("leaves out items with no x and says how many", () => {
    const d = chartData(spec(), [{ t: 1, v: 1 }, { v: 2 }, { t: null, v: 3 }, { t: "", v: 4 }]);
    expect(d.points).toHaveLength(1);
    expect(d.skipped).toBe(3);
  });
  it("labels series, takes slots by place or choice, and ignores a series with no path", () => {
    const d = chartData(spec({ y: [{ path: "$.a", label: "", format: "number" }, { path: "", label: "none", format: "number" }, { path: "$.b", label: "B", format: "money", slot: 5 }] }), [{ t: 1, a: 1, b: 2 }]);
    expect(d.series).toEqual([{ label: "a", slot: 1, format: "number" }, { label: "B", slot: 5, format: "money" }]);
    expect(d.points[0].y).toEqual([1, 2]);
  });
  it("keeps a zero-padded code a category, unless the format says number", () => {
    const codes = chartData(spec(), [{ t: "02134", v: 1 }, { t: "10001", v: 2 }]);
    expect(codes.xKind).toBe("category");
    expect([0, 1].map((i) => codes.xText(i))).toEqual(["02134", "10001"]);
    const forced = chartData(spec({ x: { path: "$.t", label: "", format: "number" } }), [{ t: "02134", v: 1 }, { t: "10001", v: 2 }]);
    expect(forced.xKind).toBe("linear");
    expect(forced.points.map((p) => p.x)).toEqual([2134, 10001]);
  });
  it("does not read a day that is not on the calendar as a date", () => {
    expect(chartData(spec(), [{ t: "2026-02-31", v: 1 }, { t: "2026-03-01", v: 2 }]).xKind).toBe("category");
    expect(chartData(spec(), [{ t: "2026-02-31T10:00:00Z", v: 1 }, { t: "2026-03-01T10:00:00Z", v: 2 }]).xKind).toBe("category");
    expect(chartData(spec(), [{ t: "2028-02-29", v: 1 }, { t: "2028-03-01", v: 2 }]).xKind).toBe("time");
  });
  it("treats a path that cannot be read as no value instead of failing", () => {
    const d = chartData(spec({ y: [{ path: "$.v[", label: "Bad", format: "number" }, { path: "$.v", label: "Value", format: "number" }] }), [{ t: 1, v: 3 }]);
    expect(d.points[0].y).toEqual([null, 3]);
    expect(chartData(spec({ x: { path: "$.t[", label: "", format: "text" } }), [{ t: 1, v: 3 }]).points).toEqual([]);
  });
  it("words a point's x only when asked, in the format of the axis and in the order drawn", () => {
    const d = chartData(spec({ x: { path: "$.t", label: "", format: "date" } }), [{ t: "2026-12-02", v: 2 }, { t: "2026-12-01", v: 1 }]);
    expect(d.xText(0)).toBe(new Date(2026, 11, 1).toLocaleDateString(undefined, { dateStyle: "medium" }));
    expect(d.points.map((p) => p.y[0])).toEqual([1, 2]);
  });
  it("copes with no items and with items that are not objects", () => {
    expect(chartData(spec(), []).points).toEqual([]);
    expect(chartData(spec(), [1, "x", null]).points).toEqual([]);
  });
});

function done(body: unknown): CallResult {
  return { callId: "c1", name: "Call", state: "done", status: 200, response: { status: 200, statusText: "OK", headers: [], body: JSON.stringify(body), durationMs: 5, sizeBytes: 10, finalUrl: "https://x" } as never };
}
const call = (extra: Partial<ToolCall> = {}): ToolCall => ({ ...newCall("r1", "Series", "GET"), id: "c1", ...extra });

describe("chartView", () => {
  const block = (chart?: ChartSpec) => newBlock("chart", 0, { callId: "c1", ...(chart ? { chart } : {}) });
  it("reads the response's first list when no list is chosen, like a table", () => {
    const v = chartView(block(spec()), call(), done({ data: [{ t: 1, v: 5 }, { t: 2, v: 6 }] }));
    expect(v.ok && v.data.points.map((p) => p.y[0])).toEqual([5, 6]);
  });
  it("reads a chosen list through readList, so a list's own steps (sort, limit, group) apply", () => {
    const c = call({ lists: [{ id: "l1", name: "Points", path: "$.data", labelPath: "", choose: { kind: "none" }, transforms: [{ kind: "sort", path: "v", dir: "desc" }, { kind: "limit", count: 2 }] }] });
    const v = chartView(block(spec({ listId: "l1" })), c, done({ data: [{ t: 1, v: 5 }, { t: 2, v: 9 }, { t: 3, v: 7 }] }));
    expect(v.ok && v.data.points.map((p) => p.y[0]).sort()).toEqual([7, 9]);
  });
  it("says why when there is nothing to draw: not set up, no list, a removed list, a bad response, not run", () => {
    expect(chartView(block(), call(), done({}))).toMatchObject({ ok: false, reason: { kind: "chart-unready" } });
    expect(chartView(block(spec({ y: [] })), call(), done({ data: [] }))).toMatchObject({ ok: false, reason: { kind: "chart-unready" } });
    expect(chartView(block(spec()), call(), done({ a: 1 }))).toMatchObject({ ok: false, reason: { kind: "no-list" } });
    expect(chartView(block(spec({ listId: "gone" })), call(), done({ data: [] }))).toMatchObject({ ok: false, reason: { kind: "list" } });
    expect(chartView(block(spec()), call(), undefined)).toMatchObject({ ok: false });
  });
  it("an empty list is a chart with no points, not an error", () => {
    const c = call({ lists: [{ id: "l1", name: "Points", path: "$.data", labelPath: "", choose: { kind: "none" } }] });
    const v = chartView(block(spec({ listId: "l1" })), c, done({ data: [] }));
    expect(v.ok && v.data.points).toEqual([]);
  });
});

describe("chartSummary", () => {
  const d = chartData(spec({ y: [{ path: "$.a", label: "Latency", format: "duration" }, { path: "$.b", label: "Errors", format: "number" }] }), [{ t: "2026-12-01", a: 120, b: 2 }, { t: "2026-12-05", a: 80, b: 9 }, { t: "2026-12-12", a: 90, b: null }]);
  it("names the kind, series and x, the range of points, and each series' first, last, lowest and highest", () => {
    const text = chartSummary(d, "Daily");
    expect(text).toContain(`Line chart “Daily” of Latency and Errors by Time: 3 points from ${d.xText(0)} to ${d.xText(2)}.`);
    expect(text).toContain("Latency: first 120 ms, last 90 ms, lowest 80 ms, highest 120 ms.");
    expect(text).toContain("Errors: first 2, last 9, lowest 2, highest 9.");
  });
  it("says so when there are no points, for one point, and for a series with no numbers", () => {
    expect(chartSummary(chartData(spec(), []), "")).toBe("Line chart of Value by Time: no points.");
    expect(chartSummary(chartData(spec(), [{ t: 1, v: 1 }]), "")).toBe("Line chart of Value by Time: 1 point at 1. Value: first 1, last 1, lowest 1, highest 1.");
    expect(chartSummary(chartData(spec(), [{ t: 1 }]), "")).toContain("Value: no numbers.");
  });
});
