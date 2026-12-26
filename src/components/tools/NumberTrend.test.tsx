import { formatClock } from "../../lib/format";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { sparklinePath, trendOf } from "../../lib/tools/metrics";
import { sampleFindRequest, sampleTool } from "../../lib/tools/sample";
import type { SessionState } from "../../lib/tools/session";
import type { CallResult, MetricPoint, Tool } from "../../lib/tools/types";
import { NumberTrend } from "./NumberTrend";
import { BlockCard, type BoardActions } from "./ToolBlocks";

const NOW = new Date(2026, 11, 14, 11, 30).getTime();
const p = (h: number, m: number, value: number): MetricPoint => ({ toolId: "t", metricKey: "k", at: new Date(2026, 11, 14, h, m).getTime(), value });

describe("NumberTrend", () => {
  const trend = trendOf([p(10, 0, 140), p(10, 42, 150)], 162)!;
  const html = renderToStaticMarkup(<NumberTrend trend={trend} format="number" now={NOW} />);

  it("says the change since the reading before", () => {
    expect(html).toContain(`+12 (+8%) since ${formatClock("10:42")}`);
  });

  it("draws the readings as one line with a dot at the end, from theme classes only", () => {
    expect(html).toContain(`<path d="${sparklinePath([140, 150, 162], 72, 20, 2)}"`);
    expect(html).toContain('<circle cx="70"');
    expect(html).toContain('class="tool-spark"');
    expect(html).not.toMatch(/style=|stroke="|fill="|#[0-9a-f]{3,6}/i);
  });

  it("is named for a screen reader, with the number of readings it draws", () => {
    expect(html).toContain('role="img"');
    expect(html).toContain('aria-label="Last 3 readings"');
  });
});

describe("a Number block", () => {
  const actions: BoardActions = { onInput: () => {}, onRunKey: () => {}, onRetry: () => {}, onOpenRequest: () => {}, onCopy: () => {}, onPick: () => {}, onRunAction: () => {} };
  const state = (results: Record<string, CallResult>): SessionState => ({ inputs: {}, results, sending: [], running: false, startedAt: new Date(NOW).toISOString(), viewing: null, recordId: null, answersFrom: null, lateAction: null, writes: {}, writing: [], pending: [], error: null, stopped: false, loaded: true, refreshing: false, ranAt: NOW, refreshFailed: [], stamps: {}, recording: false, releasedFrom: null, answersLost: false });
  const account: CallResult = { callId: "c-account", name: "Account", state: "done", status: 200, response: { status: 200, statusText: "", headers: [], body: JSON.stringify({ balance: 40 }), sizeBytes: 15, durationMs: 1 } };
  const tool = (track: boolean): Tool => {
    const t = sampleTool();
    return { ...t, blocks: t.blocks.map((b) => (b.id === "b-balance" ? { ...b, fields: b.fields.map((f) => ({ ...f, ...(track ? { track: true as const } : {}) })) } : b)) };
  };
  const render = (t: Tool) => renderToStaticMarkup(<BlockCard block={t.blocks.find((b) => b.id === "b-balance")!} tool={t} state={state({ "c-account": account })} findRequest={sampleFindRequest()} actions={actions} />);

  it("shows its value, and no trend until there are readings from before it to compare with", () => {
    for (const track of [false, true]) {
      const html = render(tool(track));
      expect(html).toContain("40.00");
      expect(html).not.toContain("tool-number-trend");
    }
  });
});
