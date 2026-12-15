import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { chartView } from "../../lib/tools/chartData";
import { chartLayout } from "../../lib/tools/chartLayout";
import { newBlock, newCall, newTool } from "../../lib/tools/tools";
import type { CallResult, ChartSpec } from "../../lib/tools/types";
import { ChartBody } from "./ToolChart";

/**
 * 10,000 points: a row a minute for a week, flat but for a +950 spike at row 4321 and a -200 dip at row 4322.
 * The spikes must survive the thinning on every kind; the time budget is checked when CHART_BENCH=1 is set:
 *   CHART_BENCH=1 npx vitest run src/components/tools/ToolChart.perf.test.tsx
 */

const N = 10_000;
const START = Date.UTC(2026, 11, 1);
const rows = Array.from({ length: N }, (_, i) => ({ ts: new Date(START + i * 60_000).toISOString(), p95: i === 4321 ? 950 : i === 4322 ? -200 : 100 + (i % 7), err: i % 5 }));
const body = JSON.stringify({ data: rows });
const makeResult = (): CallResult => ({ callId: "c1", name: "Series", state: "done", status: 200, durationMs: 5, response: { status: 200, statusText: "OK", headers: [], body, sizeBytes: body.length, durationMs: 5 } });
const result = makeResult();
const call = { ...newCall("r1", "Series", "GET"), id: "c1" };
const spec = (kind: ChartSpec["kind"]): ChartSpec => ({
  kind,
  source: { kind: "list", x: { path: "$.ts", label: "Time", format: "date" }, y: [{ path: "$.p95", label: "p95", format: "number" }, { path: "$.err", label: "Errors", format: "number" }] },
});
const block = (kind: ChartSpec["kind"]) => newBlock("chart", 0, { callId: "c1", title: "p95", chart: spec(kind) });

const SIZE = { width: 560, height: 240 };
const yOf = (l: { plot: { top: number; bottom: number }; domain: { min: number; max: number } }, v: number) => l.plot.top + ((l.domain.max - v) / (l.domain.max - l.domain.min)) * (l.plot.bottom - l.plot.top);

function readData(kind: ChartSpec["kind"]) {
  const v = chartView(block(kind), call, result);
  if (!v.ok) throw new Error("no chart");
  return v.data;
}

describe("a chart of 10,000 points", () => {
  it("keeps both the spike and the dip in a line", () => {
    const l = chartLayout(readData("line"), SIZE);
    const ys = l.shapes.filter((s) => s.kind === "line" && s.series === 0).flatMap((s) => (s.kind === "line" ? [...s.d.matchAll(/ ([\d.-]+)(?=L|$)/g)].map((m) => Number(m[1])) : []));
    expect(Math.min(...ys)).toBeCloseTo(yOf(l, 950), 1);
    expect(Math.max(...ys)).toBeCloseTo(yOf(l, -200), 1);
    expect(l.drawn.shown).toBeLessThan(l.drawn.total);
  });
  it("keeps both the spike and the dip in a bar chart, even when they fall in the same band", () => {
    const l = chartLayout(readData("bar"), SIZE);
    const bars = l.shapes.filter((s) => s.kind === "bar" && s.series === 0);
    expect(Math.min(...bars.map((b) => (b.kind === "bar" ? b.y : 0)))).toBeCloseTo(yOf(l, 950), 1);
    expect(Math.max(...bars.map((b) => (b.kind === "bar" ? b.y + b.height : 0)))).toBeCloseTo(yOf(l, -200), 1);
  });
  it("draws a sparkline and an area without error", () => {
    for (const kind of ["sparkline", "area"] as const) expect(chartLayout(readData(kind), kind === "sparkline" ? { width: 220, height: 36 } : SIZE).shapes.length).toBeGreaterThan(0);
  });

  const bench = process.env.CHART_BENCH === "1" ? it : it.skip;
  bench("reads, lays out and renders under 20 ms end to end", () => {
    const median = (f: () => unknown, runs = 11) => {
      for (let i = 0; i < 3; i++) f();
      const t: number[] = [];
      for (let i = 0; i < runs; i++) {
        const a = performance.now();
        f();
        t.push(performance.now() - a);
      }
      return t.sort((a, b) => a - b)[Math.floor(runs / 2)];
    };
    // Each run gets a response nobody has read yet, so the time includes parsing the 10,000 rows, as it does after a refresh.
    const read = median(() => chartView(block("line"), call, makeResult()));
    const data = readData("line");
    const layout = median(() => chartLayout(data, SIZE));
    const end = median(() => renderToStaticMarkup(<ChartBody block={block("line")} tool={newTool("T")} call={call} result={makeResult()} results={{}} inputs={{}} title="p95" />));
    console.log(`10k points, median ms: read ${read.toFixed(2)}, line layout ${layout.toFixed(2)}, read + layout + render ${end.toFixed(2)}`);
    expect(end).toBeLessThan(20);
  });
});
