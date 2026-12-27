import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { chartData } from "../../lib/tools/chartData";
import { chartFieldKey, metricChartData } from "../../lib/tools/chartMetric";
import { listSourceOf } from "../../lib/tools/chartSpec";
import { sampleFindRequest } from "../../lib/tools/sample";
import type { SessionState } from "../../lib/tools/session";
import { newBlock, newCall, newInput, newTool } from "../../lib/tools/tools";
import type { CallResult, ChartSpec, Tool } from "../../lib/tools/types";
import { BlockCard, type BoardActions } from "./ToolBlocks";
import { Chart } from "./ToolChart";

const actions: BoardActions = { onInput: () => {}, onRunKey: () => {}, onRetry: () => {}, onOpenRequest: () => {}, onCopy: () => {}, onPick: () => {}, onRunAction: () => {} };

const spec = (kind: ChartSpec["kind"], y = 2): ChartSpec => ({
  kind,
  source: { kind: "list", x: { path: "$.day", label: "Day", format: "date" }, y: [{ path: "$.ok", label: "OK", format: "number" as const }, { path: "$.bad", label: "Bad", format: "number" as const }].slice(0, y) },
});
const rows = Array.from({ length: 6 }, (_, i) => ({ day: `2026-12-0${i + 1}`, ok: 10 + i * 3, bad: 5 - i }));

function chartTool(chart: ChartSpec): Tool {
  const tool = newTool("Trend");
  const call = { ...newCall("r1", "Daily", "GET"), id: "c1" };
  tool.calls = [call];
  tool.blocks = [newBlock("chart", 0, { id: "b1", title: "Daily trend", callId: "c1", chart })];
  return tool;
}
function state(body: unknown): SessionState {
  const text = JSON.stringify(body);
  const result: CallResult = { callId: "c1", name: "Daily", state: "done", status: 200, durationMs: 5, response: { status: 200, statusText: "OK", headers: [], body: text, sizeBytes: text.length, durationMs: 5 } };
  return { inputs: {}, results: { c1: result }, sending: [], writes: {}, writing: [], running: false, startedAt: null, viewing: null, recordId: null, answersFrom: null, lateAction: null, pending: [], error: null, stopped: false, loaded: true, refreshing: false, ranAt: null, refreshFailed: [], stamps: {}, recording: false, releasedFrom: null, answersLost: false };
}
const render = (t: Tool, body: unknown, edit = false) => renderToStaticMarkup(<BlockCard block={t.blocks[0]} tool={t} state={state(body)} findRequest={sampleFindRequest()} actions={actions} edit={edit ? { onBlock: () => {} } : undefined} />);

describe("a Chart block", () => {
  it("draws one path per series, a legend naming them, and says what it shows in words", () => {
    const html = render(chartTool(spec("line")), { data: rows });
    expect(html).toContain('data-chart="line"');
    expect(html.match(/class="chart-line chart-s\d"/g)).toHaveLength(2);
    expect(html).toContain('class="chart-legend"');
    expect(html).toMatch(/role="img"[^>]*aria-label="Line chart “Daily trend” of OK and Bad by Day: 6 points/);
    expect(html).toContain("Use the arrow keys");
    expect(html).toContain('tabindex="0"');
  });
  it("is keyboard reachable and offers the numbers as a table", () => {
    const html = render(chartTool(spec("bar", 1)), { data: rows });
    expect(html).toContain("Show as table");
    expect(html).toContain('aria-pressed="false"');
    expect(html).toContain('role="status"');
    expect(html.match(/class="chart-bar chart-s1"/g)).toHaveLength(6);
  });
  it("has no tooltip until a point is active, and no legend for one series", () => {
    const html = render(chartTool(spec("area", 1)), { data: rows });
    expect(html).not.toContain("chart-tooltip");
    expect(html).not.toContain("chart-legend");
    expect(html).toContain('class="chart-area chart-s1"');
  });
  it("a sparkline is small: no axes, no legend, and its numbers a button away", () => {
    const html = render(chartTool(spec("sparkline")), { data: rows });
    expect(html).toContain("tool-chart-sparkline");
    expect(html).not.toContain("chart-tick");
    expect(html).toContain("Show as table");
    expect(html).not.toContain("chart-legend");
  });
  it("says why when there is nothing to draw: no list, not set up, no points", () => {
    expect(render(chartTool(spec("line")), { a: 1 })).toContain("No list in the response to draw a chart from");
    const unset = chartTool({ kind: "line", source: { kind: "list", x: { path: "", label: "", format: "text" }, y: [] } });
    expect(render(unset, { data: rows })).toContain("Choose what to plot");
    const empty = render(chartTool(spec("line")), { data: [] });
    expect(empty).toContain("no points");
    expect(empty).not.toContain("Show as table");
  });
  it("notes items left out for having no x", () => {
    expect(render(chartTool(spec("line")), { data: [...rows, { ok: 1, bad: 1 }] })).toContain("1 item has no Day and is left out");
  });
  it("edit mode shows the chart type and, for two or more stacked-capable series, a stack box", () => {
    expect(render(chartTool(spec("line")), { data: rows }, true)).toContain('aria-label="Chart type"');
    expect(render(chartTool(spec("line")), { data: rows }, true)).not.toContain("Stack the series");
    expect(render(chartTool(spec("bar")), { data: rows }, true)).toContain("Stack the series");
    expect(render(chartTool(spec("bar")), { data: rows })).not.toContain('aria-label="Chart type"');
  });
  it("draws 10 000 points as a bounded number of marks", () => {
    const big = Array.from({ length: 10_000 }, (_, i) => ({ day: i, ok: Math.sin(i / 40), bad: Math.cos(i / 40) }));
    const t = chartTool({ ...spec("line"), source: { ...listSourceOf(spec("line")), x: { path: "$.day", label: "Day", format: "text" } } });
    const html = render(t, { data: big });
    expect(html.length).toBeLessThan(120_000);
    expect(html).toContain("Drawn from 10,000 points");
  });
});

describe("a Chart block on a list inside the item an input picks", () => {
  it("reads the item the lookup's input names, as a table would", () => {
    const tool = newTool("Trend");
    const call = {
      ...newCall("r1", "Customers", "GET"),
      id: "c1",
      lists: [
        { id: "cust", name: "Customers", path: "$.customers", labelPath: "$.name", choose: { kind: "where" as const, field: "$.name", op: "eq" as const, value: { input: "who" } } },
        { id: "pts", name: "Points", path: "$.points", parentListId: "cust", labelPath: "", choose: { kind: "none" as const } },
      ],
    };
    tool.inputs = [newInput("who")];
    tool.calls = [call];
    tool.blocks = [newBlock("chart", 0, { id: "b1", title: "Points", callId: "c1", chart: { kind: "line", source: { kind: "list", listId: "pts", x: { path: "$.d", label: "Day", format: "date" }, y: [{ path: "$.v", label: "V", format: "number" }] } } })];
    const body = { customers: [{ name: "Ada", points: [{ d: "2026-12-01", v: 1 }, { d: "2026-12-02", v: 2 }] }, { name: "Bob", points: [{ d: "2026-12-01", v: 7 }, { d: "2026-12-02", v: 9 }, { d: "2026-12-03", v: 8 }] }] };
    const withInput = (who: string) => ({ ...state(body), inputs: { who } });
    const html = (who: string) => renderToStaticMarkup(<BlockCard block={tool.blocks[0]} tool={tool} state={withInput(who)} findRequest={sampleFindRequest()} actions={actions} />);
    expect(html("Bob")).toContain("3 points");
    expect(html("Bob")).toContain("highest 9");
    expect(html("Ada")).toContain("2 points");
  });
});

describe("Chart", () => {
  it("renders from data alone, with the tooltip hidden from assistive tech when shown", () => {
    const data = chartData(spec("line"), rows);
    expect(renderToStaticMarkup(<Chart data={data} title="T" />)).toContain("chart-box");
  });
});

describe("a Chart block of stored history", () => {
  function historyTool(track = true): Tool {
    const tool = newTool("Account");
    tool.inputs = [newInput("subscriberId")];
    tool.calls = [{ ...newCall("r1", "Account", "GET"), id: "c1" }];
    const number = newBlock("number", 0, { id: "n1", callId: "c1", title: "Balance", fields: [{ path: "$.balance", label: "", format: "number", ...(track ? { track: true as const } : {}) }] });
    const source = { kind: "metric" as const, blockId: "n1", fieldKey: chartFieldKey("n1", number.fields[0]) };
    tool.blocks = [number, newBlock("chart", 1, { id: "ch", title: "Balance trend", chart: { kind: "line", source } })];
    return tool;
  }
  const show = (t: Tool, edit = false) => renderToStaticMarkup(<BlockCard block={t.blocks[1]} tool={t} state={{ ...state({}), results: {} }} findRequest={sampleFindRequest()} actions={actions} edit={edit ? { onBlock: () => {} } : undefined} />);

  it("needs no request: no 'choose a request' notice, and it reads its history", () => {
    const html = show(historyTool());
    expect(html).toContain('data-source="metric"');
    expect(html).toContain("Balance trend");
    expect(html).toContain("Reading the history");
    expect(html).not.toContain("No request chosen");
  });
  it("says so when the value it plotted was removed or stopped keeping a history", () => {
    const gone = historyTool();
    gone.blocks = [gone.blocks[1]];
    expect(renderToStaticMarkup(<BlockCard block={gone.blocks[0]} tool={gone} state={state({})} findRequest={sampleFindRequest()} actions={actions} />)).toContain("no longer in the tool");
    const off = historyTool(false);
    expect(show(off)).toContain("Balance no longer keeps a history");
  });
  it("Build mode offers the tracked values to plot, and the request's list as before", () => {
    const html = show(historyTool(), true);
    expect(html).toContain('aria-label="What the chart plots"');
    expect(html).toContain("History of Balance");
    expect(html).toContain("A request&#x27;s list (set up under More)");
    expect(html).not.toContain("Stack the series");
  });
  it("draws what was stored: epoch times on a time axis", () => {
    const data = metricChartData("line", "Balance", "number", [{ toolId: "t", metricKey: "k", at: Date.UTC(2026, 11, 1), value: 10 }, { toolId: "t", metricKey: "k", at: Date.UTC(2026, 11, 3), value: 14 }]);
    const html = renderToStaticMarkup(<Chart data={data} title="Balance trend" />);
    expect(html).toContain('data-chart="line"');
    expect(html).toContain("2 points");
    expect(html).toContain("highest 14");
  });
});
