import { describe, expect, it } from "vitest";
import { blankChart, chartIsReady, cleanChart, removeChartSeries, seriesSlot, setChartKind, setChartList, setChartStacked, setChartX, toggleChartSeries, updateChartSeries } from "./chartSpec";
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
  it("returns the same block when nothing changes", () => {
    expect(setChartKind(block, "bar")).toBe(block);
    expect(setChartStacked(block, true)).toBe(block);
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
    expect(toggleChartSeries(b, { path: "$.v", label: "V", format: "number" }).chart?.source.y).toEqual([]);
    expect(chartIsReady(blankChart())).toBe(false);
  });
  it("edits and removes a series by place, and sets or clears the list", () => {
    expect(updateChartSeries(block, 1, { label: "Errors" }).chart?.source.y[1].label).toBe("Errors");
    expect(updateChartSeries(block, 7, { label: "x" })).toBe(block);
    expect(removeChartSeries(block, 0).chart?.source.y.map((s) => s.path)).toEqual(["$.bad"]);
    expect(setChartList(block, undefined).chart?.source).not.toHaveProperty("listId");
    expect(setChartList(block, "l2").chart?.source).toMatchObject({ listId: "l2" });
  });
  it("a series takes the slot it chose, else its place, and the colours start over after the last", () => {
    expect(seriesSlot({ path: "a", label: "", format: "number", slot: 4 }, 0)).toBe(4);
    expect(seriesSlot({ path: "a", label: "", format: "number" }, 1)).toBe(2);
    expect(seriesSlot({ path: "a", label: "", format: "number" }, 6)).toBe(1);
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
    const back = importToolsFile(toToolsFile([tool], []), { tools: [], collections: [] }).tools[0];
    expect(back.blocks[0].chart).toEqual(spec);
  });
});
