import { describe, expect, it } from "vitest";
import { blankChart, chartIsReady, listSourceOf, chartStarted, cleanChart, pickChartPath, removeChartSeries, resetChartSource, seriesSlot, setChartKind, setChartList, setChartStacked, setChartX, setSeriesSlot, toggleChartSeries, updateChartSeries } from "./chartSpec";
import { importToolsFile, toToolsFile, toolsVersionNeeded } from "./toolsFile";
import { cleanTools, newBlock, newCall, newTool } from "./tools";
import type { ChartSpec } from "./types";

const spec: ChartSpec = {
  kind: "bar",
  stacked: true,
  source: { kind: "list", listId: "l1", x: { path: "$.day", label: "Day", format: "date" }, y: [{ path: "$.ok", label: "OK", format: "number", slot: 3 }, { path: "$.bad", label: "Bad", format: "percent" }] },
};

describe("cleanChart", () => {
  it("keeps a good chart exactly", () => {
    expect(cleanChart(spec)).toEqual(spec);
  });
  it("reads a source it does not know as no chart, so a newer file cannot put a half chart on screen", () => {
    expect(cleanChart({ ...spec, source: { kind: "metric", metricKey: "latency" } })).toBeUndefined();
    expect(cleanChart(null)).toBeUndefined();
    expect(cleanChart({ kind: "line" })).toBeUndefined();
  });
  it("falls back to a line for an unknown kind, and drops a slot out of range and a series with no path", () => {
    const c = cleanChart({ kind: "pie", source: { kind: "list", x: { path: "$.t", format: "bogus" }, y: [{ path: "$.v", label: "V", format: "number", slot: 9 }, { label: "no path" }, "junk"] } });
    expect(c).toEqual({ kind: "line", source: { kind: "list", x: { path: "$.t", label: "", format: "text" }, y: [{ path: "$.v", label: "V", format: "number" }] } });
  });
  it("only a bar or an area stacks", () => {
    expect(cleanChart({ ...spec, kind: "line" })?.stacked).toBeUndefined();
    expect(cleanChart({ ...spec, kind: "sparkline" })?.stacked).toBeUndefined();
    expect(cleanChart({ ...spec, kind: "area" })?.stacked).toBe(true);
  });
});

describe("chart edits", () => {
  const block = newBlock("chart", 0, { chart: spec });
  it("changing to a line drops stacking, and back does not bring it back", () => {
    const line = setChartKind(block, "line");
    expect(line.chart).toMatchObject({ kind: "line" });
    expect(line.chart?.stacked).toBeUndefined();
    expect(setChartKind(line, "bar").chart?.stacked).toBeUndefined();
  });
  it("makes no visible change when the kind or stacking is already set", () => {
    expect(setChartKind(block, "bar")).toEqual(block);
    expect(setChartStacked(block, true)).toEqual(block);
  });
  it("stacking does not turn on for a line", () => {
    const line = setChartKind(block, "line");
    expect(setChartStacked(line, true)).toBe(line);
    expect(setChartStacked(block, false).chart?.stacked).toBeUndefined();
  });
  it("starts from a blank chart, adds the x and a series, and a second toggle removes it", () => {
    let b = newBlock("chart", 0);
    b = setChartX(b, { path: "$.t", label: "T", format: "date" });
    b = toggleChartSeries(b, { path: "$.v", label: "V", format: "number" });
    expect(chartIsReady(b.chart)).toBe(true);
    expect(listSourceOf(toggleChartSeries(b, { path: "$.v", label: "V", format: "number" }).chart).y).toEqual([]);
    expect(chartIsReady(blankChart())).toBe(false);
  });
  it("edits and removes a series by place, and sets or clears the list", () => {
    expect(listSourceOf(updateChartSeries(block, 1, { label: "Errors" }).chart).y[1].label).toBe("Errors");
    expect(updateChartSeries(block, 7, { label: "x" })).toBe(block);
    expect(listSourceOf(removeChartSeries(block, 0).chart).y.map((s) => s.path)).toEqual(["$.bad"]);
    expect(setChartList(block, undefined).chart?.source).not.toHaveProperty("listId");
    expect(setChartList(block, "l2").chart?.source).toMatchObject({ listId: "l2" });
  });
  it("a series takes the slot it chose, else its place, and the colours start over after the last", () => {
    expect(seriesSlot({ path: "a", label: "", format: "number", slot: 4 }, 0)).toBe(4);
    expect(seriesSlot({ path: "a", label: "", format: "number" }, 1)).toBe(2);
    expect(seriesSlot({ path: "a", label: "", format: "number" }, 6)).toBe(1);
  });
});

describe("picking values in the sample", () => {
  const f = (path: string) => ({ path, label: path, format: "number" as const });
  it("the first click is the x axis, later clicks are series, and clicking a chosen value takes it off", () => {
    let b = newBlock("chart", 0);
    expect(chartStarted(b)).toBe(false);
    b = pickChartPath(b, f("$.day"));
    expect(listSourceOf(b.chart).x.path).toBe("$.day");
    expect(chartStarted(b)).toBe(true);
    b = pickChartPath(pickChartPath(b, f("$.a")), f("$.b"));
    expect(listSourceOf(b.chart).y.map((s) => s.path)).toEqual(["$.a", "$.b"]);
    b = pickChartPath(b, f("$.a"));
    expect(listSourceOf(b.chart).y.map((s) => s.path)).toEqual(["$.b"]);
    b = pickChartPath(b, f("$.day"));
    expect(listSourceOf(b.chart).x.path).toBe("");
    expect(chartIsReady(b.chart)).toBe(false);
    // With the x gone, the next click is the x again.
    expect(listSourceOf(pickChartPath(b, f("$.other")).chart).x.path).toBe("$.other");
  });
  it("sets and clears a series' colour slot", () => {
    const b = pickChartPath(pickChartPath(newBlock("chart", 0), f("$.day")), f("$.a"));
    const coloured = setSeriesSlot(b, 0, 4);
    expect(listSourceOf(coloured.chart).y[0].slot).toBe(4);
    expect(listSourceOf(setSeriesSlot(coloured, 0, undefined).chart).y[0]).not.toHaveProperty("slot");
    expect(setSeriesSlot(b, 5, 2)).toBe(b);
  });
});

describe("a Chart block in a tool", () => {
  function chartTool() {
    const tool = newTool("Trend");
    const call = newCall("r1", "Daily", "GET");
    tool.calls = [call];
    tool.blocks = [newBlock("chart", 0, { title: "Daily", callId: call.id, chart: spec })];
    return tool;
  }
  it("survives cleaning and is dropped from a block of another type", () => {
    const tool = chartTool();
    expect(cleanTools([tool])[0].blocks[0].chart).toEqual(spec);
    expect(cleanTools([{ ...tool, blocks: [{ ...tool.blocks[0], type: "table" }] }])[0].blocks[0].chart).toBeUndefined();
  });
  it("needs tools file version 6, even with plain formats", () => {
    const plain = chartTool();
    plain.blocks[0] = { ...plain.blocks[0], chart: { kind: "line", source: { kind: "list", x: { path: "$.t", label: "", format: "text" }, y: [{ path: "$.v", label: "", format: "number" }] } } };
    expect(toolsVersionNeeded([newTool("plain")])).toBe(1);
    expect(toolsVersionNeeded([plain])).toBe(6);
    expect(JSON.parse(toToolsFile([plain], [])).version).toBe(6);
  });
  it("round-trips through a tools file", () => {
    const tool = chartTool();
    const back = importToolsFile(toToolsFile([tool], []), { tools: [], collections: [], environments: [] }).tools[0];
    expect(back.blocks[0].chart).toEqual(spec);
  });
});

describe("resetChartSource", () => {
  it("empties the paths for another call but keeps the kind and the stacking, and leaves other blocks alone", () => {
    const block = newBlock("chart", 0, { chart: spec });
    const reset = resetChartSource(block);
    expect(reset.chart).toEqual({ kind: "bar", stacked: true, source: { kind: "list", x: { path: "", label: "", format: "text" }, y: [] } });
    expect(chartStarted(reset)).toBe(false);
    const table = newBlock("table", 0, {});
    expect(resetChartSource(table)).toBe(table);
  });
});
