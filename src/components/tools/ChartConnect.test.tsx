import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { blankBlock, blockSample, connectSuggestion } from "../../lib/tools/builder";
import { listSourceOf, pickChartPath, setChartList } from "../../lib/tools/chartSpec";
import { suggestViews } from "../../lib/tools/suggest";
import { newBlock, newCall, newTool, validateTool } from "../../lib/tools/tools";
import type { CallResult } from "../../lib/tools/types";
import { stepsFor } from "./ConnectDialog";
import { StepChartFields, StepChartLabels } from "./ChartConnect";

const days = Array.from({ length: 5 }, (_, i) => ({ day: `2026-12-0${i + 1}`, ok: 10 + i, bad: i }));
const noop = () => {};

describe("Connect for a Chart block", () => {
  it("has the four steps of a data block, and a blank chart block starts with an empty chart", () => {
    const t = newTool();
    t.calls = [newCall("r", "Daily")];
    const b = blankBlock(t, "chart");
    expect(b.callId).toBe(t.calls[0].id);
    expect(b.chart?.source).toMatchObject({ kind: "list", y: [] });
    expect(stepsFor(b)).toEqual(["request", "fill", "fields", "format"]);
  });

  it("reads the first item of its list as the sample, like a table does", () => {
    const call = newCall("r", "Daily");
    const body = JSON.stringify({ days });
    const result: CallResult = { callId: call.id, name: "Daily", state: "done", status: 200, response: { status: 200, statusText: "OK", headers: [], body, sizeBytes: body.length, durationMs: 1 } };
    expect(blockSample(newBlock("chart", 0, { chart: undefined }), call, result)).toEqual(days[0]);
  });

  it("the fields step shows the sample, marks the x and the series that are picked, and the chart type", () => {
    let b = newBlock("chart", 0, { chart: undefined });
    b = pickChartPath(pickChartPath(b, { path: "$.day", label: "Day", format: "date" }), { path: "$.ok", label: "OK", format: "number" });
    const html = renderToStaticMarkup(<StepChartFields block={b} setBlock={noop} sample={days[0]} lists={<p>LISTS</p>} sampleHelp={null} />);
    expect(html).toContain("Click the value for the x axis");
    expect(html).toContain('aria-label="Chart type"');
    expect(html).toContain("X axis");
    expect(html).toContain("Series: 1 number");
    expect(html).toContain("LISTS");
    expect(html).not.toContain("Stack the series");
    expect(renderToStaticMarkup(<StepChartFields block={{ ...b, chart: { ...b.chart!, kind: "bar", source: { ...listSourceOf(b.chart), y: [...listSourceOf(b.chart).y, { path: "$.bad", label: "Bad", format: "number" }] } } }} setBlock={noop} sample={days[0]} lists={null} sampleHelp={null} />)).toContain("Stack the series");
  });

  it("without a sample it shows the help it was given instead of the tree", () => {
    const html = renderToStaticMarkup(<StepChartFields block={newBlock("chart", 0, { chart: undefined })} setBlock={noop} sample={undefined} lists={null} sampleHelp={<p>RUN IT</p>} />);
    expect(html).toContain("RUN IT");
    expect(html).toContain("Nothing yet");
  });

  it("the labels step has a label, a format and a colour for every series, and says so when there is nothing to plot", () => {
    let b = newBlock("chart", 0, { chart: undefined });
    expect(renderToStaticMarkup(<StepChartLabels block={b} setBlock={noop} sample={undefined} />)).toContain("Nothing to plot yet");
    b = pickChartPath(pickChartPath(b, { path: "$.day", label: "Day", format: "date" }), { path: "$.ok", label: "OK", format: "number" });
    const html = renderToStaticMarkup(<StepChartLabels block={b} setBlock={noop} sample={days[0]} />);
    expect(html).toContain('aria-label="Label for the x axis $.day"');
    expect(html).toContain('aria-label="Label for $.ok"');
    expect(html).toContain('aria-label="Format of $.ok"');
    expect(html).toContain('aria-label="Colour of OK"');
    expect(html).toContain("Colour by order");
  });

  it("a suggested chart becomes a connected block, and a list the chart reads that was removed is a warning", () => {
    const t = newTool();
    const call = newCall("r", "Daily");
    t.calls = [call];
    const s = suggestViews({ days }, "json").find((x) => x.type === "chart")!;
    const { tool, block } = connectSuggestion(t, call.id, s);
    expect(listSourceOf(block.chart).x.path).toBe("$.day");
    expect(validateTool(tool, () => null).filter((p) => p.code === "unknown-list")).toEqual([]);
    const gone = { ...tool, blocks: tool.blocks.map((x) => (x.id === block.id ? setChartList(x, "removed") : x)) };
    expect(validateTool(gone, () => null).some((p) => p.code === "unknown-list" && p.blockId === block.id)).toBe(true);
  });
});
