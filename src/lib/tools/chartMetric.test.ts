import { describe, expect, it } from "vitest";
import { chartFieldKey, metricChartData, metricChoices, metricEmptyMessage, resolveMetric, setChartMetric } from "./chartMetric";
import { blankChart, chartIsReady, chartStarted, cleanChart, resetChartSource, setChartX } from "./chartSpec";
import { inputScope, recordRun, selectSeries } from "./metrics";
import { memoryMetricsSink } from "./metricsTestHelper";
import { toToolSnapshot } from "./snapshot";
import { sampleFindRequest } from "./sample";
import { importToolsFile, toToolsFile, toolsVersionNeeded } from "./toolsFile";
import { cleanTools, newBlock, newCall, newInput, newTool } from "./tools";
import type { BlockField, CallResult, ChartSpec, MetricChartSource, MetricPoint, Tool, ToolBlock } from "./types";

function done(callId: string, body: unknown): CallResult {
  const text = JSON.stringify(body);
  return { callId, name: callId, state: "done", status: 200, durationMs: 5, response: { status: 200, statusText: "", headers: [], body: text, sizeBytes: text.length, durationMs: 5 } };
}
const tracked = (path: string, extra: Partial<BlockField> = {}): BlockField => ({ path, label: "", format: "number", track: true, ...extra });

function dashboard(): { tool: Tool; chart: ToolBlock; source: MetricChartSource } {
  const call = { ...newCall("r", "Account"), id: "c1" };
  const number = newBlock("number", 0, { id: "n1", callId: "c1", title: "Balance", fields: [tracked("$.balance")] });
  const source: MetricChartSource = { kind: "metric", blockId: "n1", fieldKey: chartFieldKey("n1", number.fields[0]) };
  const chart = newBlock("chart", 1, { id: "ch1", title: "Balance over time", chart: { kind: "line", source } });
  return { tool: { ...newTool("Account"), id: "tool", inputs: [newInput("subscriberId")], calls: [call], blocks: [number, chart] }, chart, source };
}

describe("cleaning a chart of stored history", () => {
  it("keeps the block and the field key, and nothing else", () => {
    const { source } = dashboard();
    expect(cleanChart({ kind: "area", stacked: true, source: { ...source, secret: "x", inputs: { token: "t" } } })).toEqual({ kind: "area", source });
  });
  it("reads a source with no block or no field as no chart, and leaves a list chart as it was", () => {
    expect(cleanChart({ kind: "line", source: { kind: "metric", blockId: "", fieldKey: "k" } })).toBeUndefined();
    expect(cleanChart({ kind: "line", source: { kind: "metric", blockId: "b", fieldKey: 3 } })).toBeUndefined();
    const list: ChartSpec = { kind: "bar", stacked: true, source: { kind: "list", listId: "l1", x: { path: "$.d", label: "D", format: "date" }, y: [{ path: "$.v", label: "V", format: "number", slot: 2 }] } };
    expect(cleanChart(list)).toEqual(list);
  });
  it("a metric chart is not a list chart that is ready or started by paths", () => {
    const { chart } = dashboard();
    expect(chartIsReady(chart.chart)).toBe(false);
    expect(chartStarted(chart)).toBe(true);
  });
});

describe("the values a chart can plot", () => {
  it("are the tracked single values of Number and Fields blocks, and not table columns, list items or values that keep no history", () => {
    const { tool } = dashboard();
    const fields = newBlock("fields", 2, { id: "f1", callId: "c1", title: "Usage", fields: [tracked("$.calls", { label: "Calls" }), { path: "$.name", label: "Name", format: "text" }, tracked("$.when", { format: "date" })] });
    const table = newBlock("table", 3, { id: "t1", callId: "c1", fields: [tracked("$.n")] });
    const picked = newBlock("number", 4, { id: "n2", callId: "c1", fields: [tracked("$.x", { list: { listId: "l1", item: { kind: "ask" } } })] });
    const t = { ...tool, blocks: [...tool.blocks, fields, table, picked] };
    expect(metricChoices(t).map((c) => [c.blockId, c.label])).toEqual([["n1", "Balance"], ["f1", "Usage · Calls"]]);
  });
  it("leave out a call that picks a row, whose values are told apart by the row", () => {
    const { tool } = dashboard();
    const t = { ...tool, calls: [{ ...tool.calls[0], pickRow: { listPath: "$.rows", labelPath: "$.id" } }] };
    expect(metricChoices(t)).toEqual([]);
  });
});

describe("a chart of stored history reads its own series", () => {
  it("plots what a run stored, with no call on the chart and no request sent", async () => {
    const { tool, chart, source } = dashboard();
    expect(chart.callId).toBeUndefined();
    const store = memoryMetricsSink();
    const inputs = { subscriberId: "100" };
    const scope = inputScope(tool, inputs);
    for (const [at, balance] of [[3000, 30], [1000, 10], [2000, 20.5]] as const) await recordRun(store.sink, tool, { c1: done("c1", { balance }) }, at, at, scope);
    const resolved = resolveMetric(tool, source, inputs);
    if (!resolved.ok) throw new Error("not resolved");
    const data = metricChartData("line", resolved.label, resolved.format, selectSeries(store.points.filter((p) => p.metricKey === resolved.key)));
    expect(data.points).toEqual([{ x: 1000, y: [10] }, { x: 2000, y: [20.5] }, { x: 3000, y: [30] }]);
    expect(data).toMatchObject({ xKind: "time", series: [{ label: "Balance", slot: 1, format: "number" }], skipped: 0 });
  });

  it("reads the series of the inputs it is shown for, so one subscriber's history is never drawn under another's", async () => {
    const { tool, source } = dashboard();
    const store = memoryMetricsSink();
    const run = (id: string, balance: number, at: number) => recordRun(store.sink, tool, { c1: done("c1", { balance }) }, at, at, inputScope(tool, { subscriberId: id }));
    await run("100", 10, 1000);
    await run("200", 99, 1000);
    await run("100", 11, 2000);
    const read = (id: string) => {
      const r = resolveMetric(tool, source, { subscriberId: id });
      if (!r.ok) throw new Error("not resolved");
      return store.points.filter((p) => p.metricKey === r.key).map((p) => p.value);
    };
    expect(read("100")).toEqual([10, 11]);
    expect(read("200")).toEqual([99]);
    expect(read("300")).toEqual([]);
    const a = resolveMetric(tool, source, { subscriberId: "100" });
    const b = resolveMetric(tool, source, { subscriberId: "200" });
    expect(a.ok && b.ok && a.key !== b.key).toBe(true);
  });

  it("holds no typed value in the stored config or in the key", () => {
    const { tool, chart, source } = dashboard();
    const r = resolveMetric(tool, source, { subscriberId: "s3cret-token" });
    expect(r.ok && r.key).not.toContain("s3cret");
    expect(JSON.stringify(chart.chart)).not.toContain("s3cret");
  });

  it("is the key the run stored under, for a Fields block too", async () => {
    const { tool } = dashboard();
    const fields = newBlock("fields", 2, { id: "f1", callId: "c1", fields: [tracked("$.calls")] });
    const t = { ...tool, blocks: [...tool.blocks, fields] };
    const store = memoryMetricsSink();
    await recordRun(store.sink, t, { c1: done("c1", { balance: 1, calls: 7 }) }, 1000, 1000, inputScope(t, { subscriberId: "1" }));
    const choices = metricChoices(t);
    expect(choices).toHaveLength(2);
    for (const c of choices) {
      const r = resolveMetric(t, { kind: "metric", blockId: c.blockId, fieldKey: c.fieldKey }, { subscriberId: "1" });
      expect(r.ok && store.points.some((p) => p.metricKey === r.key)).toBe(true);
    }
  });
});

describe("a source that is gone", () => {
  it("says the value was removed when the block or the field is gone", () => {
    const { tool, source } = dashboard();
    expect(resolveMetric({ ...tool, blocks: tool.blocks.filter((b) => b.id !== "n1") }, source, {})).toMatchObject({ ok: false, reason: "removed" });
    const renamed = { ...tool, blocks: tool.blocks.map((b) => (b.id === "n1" ? { ...b, fields: [tracked("$.other")] } : b)) };
    expect(resolveMetric(renamed, source, {})).toMatchObject({ ok: false, reason: "removed" });
  });
  it("says it no longer keeps a history when tracking was turned off", () => {
    const { tool, source } = dashboard();
    const off = { ...tool, blocks: tool.blocks.map((b) => (b.id === "n1" ? { ...b, fields: [{ ...b.fields[0], track: undefined }] } : b)) };
    const r = resolveMetric(off, source, {});
    expect(r).toMatchObject({ ok: false, reason: "untracked", label: "Balance" });
    expect(metricEmptyMessage("untracked", "Balance", true)).toContain("Keep history");
  });
  it("has useful words for no history yet", () => {
    expect(metricEmptyMessage("no-history", "Balance", true)).toBe("No history of Balance yet for these inputs. A reading is stored each time the lookup runs.");
    expect(metricEmptyMessage("no-history", "Balance", false)).not.toContain("inputs");
    expect(metricEmptyMessage("removed", "", false)).toContain("no longer in the tool");
  });
});

describe("choosing the source in Build", () => {
  it("makes a chart of stored history and lets go of the call, keeping the drawing", () => {
    const { tool } = dashboard();
    const listChart = newBlock("chart", 3, { id: "ch2", callId: "c1", chart: { kind: "bar", source: { kind: "list", x: { path: "$.d", label: "", format: "date" }, y: [{ path: "$.v", label: "", format: "number" }] } } });
    const choice = metricChoices(tool)[0];
    const next = setChartMetric(listChart, choice);
    expect(next.callId).toBeUndefined();
    expect(next.chart).toEqual({ kind: "bar", source: { kind: "metric", blockId: "n1", fieldKey: choice.fieldKey } });
    expect(listChart.callId).toBe("c1");
    expect(listChart.chart?.source.kind).toBe("list");
  });
  it("Connect's list edits and a new call start a list chart again", () => {
    const { chart } = dashboard();
    expect(setChartX(chart, { path: "$.d", label: "D", format: "date" }).chart?.source).toMatchObject({ kind: "list", x: { path: "$.d" }, y: [] });
    expect(resetChartSource({ ...chart, callId: "c1" }).chart).toEqual(blankChart("line"));
  });
});

describe("saving and loading", () => {
  it("round-trips through a tools file, needs the file version a chart needs, and leaves a list chart in the same tool as it was", () => {
    const { tool } = dashboard();
    const legacy = newBlock("chart", 5, { id: "legacy", callId: "c1", chart: { kind: "bar", stacked: true, source: { kind: "list", listId: "l1", x: { path: "$.d", label: "D", format: "date" }, y: [{ path: "$.v", label: "V", format: "number", slot: 3 }] } } });
    const t = { ...tool, blocks: [...tool.blocks, legacy] };
    expect(toolsVersionNeeded([t])).toBe(6);
    const back = importToolsFile(toToolsFile([t], []), { tools: [], collections: [], environments: [] }).tools[0];
    expect(back.blocks.find((b) => b.id === "ch1")?.chart).toEqual(t.blocks[1].chart);
    expect(back.blocks.find((b) => b.id === "ch1")?.callId).toBeUndefined();
    expect(back.blocks.find((b) => b.id === "legacy")).toEqual(legacy);
    expect(cleanTools([t])[0].blocks[1]).toEqual(t.blocks[1]);
  });
  it("Save as HTML draws the stored readings of the saved inputs, and says why when there are none", async () => {
    const { tool, source } = dashboard();
    const r = resolveMetric(tool, source, { subscriberId: "100" });
    if (!r.ok) throw new Error("not resolved");
    const points: MetricPoint[] = [{ toolId: "tool", metricKey: r.key, at: Date.UTC(2026, 11, 1), value: 10 }, { toolId: "tool", metricKey: r.key, at: Date.UTC(2026, 11, 2), value: 12 }];
    const asked: string[] = [];
    const history = async (_t: string, key: string) => (asked.push(key), points.filter((p) => p.metricKey === key));
    const page = (inputs: Record<string, string>) => toToolSnapshot({ tool, results: {}, inputs, findRequest: sampleFindRequest(), history });
    const html = await page({ subscriberId: "100" });
    expect(html).toContain('<path class="chart-line chart-s1"');
    expect(html).toContain("2 points from");
    expect(html).toContain("Balance over time");
    expect(await page({ subscriberId: "200" })).toContain("No history of Balance yet for these inputs");
    expect(new Set(asked).size).toBe(2);
    const withRecordedInputs = await toToolSnapshot({
      tool,
      results: {},
      inputs: { subscriberId: "200" },
      metricInputsByCall: { c1: { subscriberId: "100" } },
      findRequest: sampleFindRequest(),
      history,
    });
    expect(withRecordedInputs).toContain("2 points from");
    expect(asked.at(-1)).toBe(r.key);
  });
});
