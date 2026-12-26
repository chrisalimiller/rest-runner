import { formatClock, formatDate } from "../format";
import { describe, expect, it, vi } from "vitest";
import {
  alertMessage,
  blockSamples,
  changeText,
  collectSamples,
  evictedSeries,
  expiredPoints,
  inputScope,
  MAX_METRIC_AGE_MS,
  MAX_POINTS_PER_METRIC,
  MAX_TRACKED_ROWS,
  metricKey,
  metricsRecorder,
  MIN_SERIES_KEPT,
  newAlerts,
  numericValue,
  recordRun,
  samplesToPoints,
  selectSeries,
  sinceLabel,
  sparklinePath,
  sparklinePoints,
  SPARKLINE_POINTS,
  trendOf,
  type MetricsSink,
} from "./metrics";
import { memoryMetricsSink } from "./metricsTestHelper";
import { newBlock, newCall, newTool } from "./tools";
import type { BlockField, CallResult, FormatRule, MetricPoint, Tool, ToolBlock } from "./types";

function done(callId: string, body: unknown, status = 200, extra: Partial<CallResult> = {}): CallResult {
  const text = JSON.stringify(body);
  return { callId, name: callId, state: "done", status, durationMs: 120, response: { status, statusText: "", headers: [], body: text, sizeBytes: text.length, durationMs: 120 }, ...extra };
}

const field = (path: string, extra: Partial<BlockField> = {}): BlockField => ({ path, label: "", format: "number", track: true, ...extra });
const critical = (above: string): FormatRule => ({ when: { op: "gt", value: above }, tone: "critical" });
const warning = (above: string): FormatRule => ({ when: { op: "gt", value: above }, tone: "warning" });

function toolWith(blocks: ToolBlock[], calls = [{ ...newCall("r", "Stats"), id: "c1" }]): Tool {
  return { ...newTool("Dash"), id: "tool", calls, blocks };
}
const numberBlock = (extra: Partial<ToolBlock> = {}, f: BlockField = field("$.cpu")) => newBlock("number", 0, { id: "b1", callId: "c1", title: "CPU", fields: [f], ...extra });

describe("numericValue", () => {
  it("reads numbers and numbers written as text, and nothing else", () => {
    expect(numericValue(12.5)).toBe(12.5);
    expect(numericValue("12.5")).toBe(12.5);
    expect(numericValue(" 7 ")).toBe(7);
    expect(numericValue(0)).toBe(0);
    for (const bad of [NaN, Infinity, -Infinity, "", "  ", "n/a", "Infinity", null, undefined, true, [], {}, "12 GB"]) expect(numericValue(bad)).toBeNull();
  });
});

describe("metricKey", () => {
  it("names the block and path, then the list and item when there are some", () => {
    expect(metricKey("b1", { path: "$.cpu" })).toBe('["b1","$.cpu"]');
    expect(metricKey("b1", { path: " $.cpu " })).toBe('["b1","$.cpu"]');
    expect(metricKey("b1", { path: "$.cpu" }, "web-1")).toBe('["b1","$.cpu",null,"web-1"]');
    expect(metricKey("b1", { path: "$.cpu", list: { listId: "l1" } })).toBe('["b1","$.cpu","l1"]');
    expect(metricKey("b1", { path: "$.cpu", list: { listId: "l1" } }, "web-1")).toBe('["b1","$.cpu","l1","web-1"]');
  });

  it("two different values never share a key", () => {
    const keys = [metricKey("b1", { path: "a" }), metricKey("b2", { path: "a" }), metricKey("b1", { path: "b" }), metricKey("b1", { path: "a" }, "x"), metricKey("b1", { path: "a", list: { listId: "x" } }), metricKey("b1", { path: "a|b" }), metricKey("b1", { path: "a" }, "b")];
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("an item told apart by its place, by its label or as the second of a shared label are three different items", () => {
    const keys = [metricKey("b1", { path: "a" }, 2), metricKey("b1", { path: "a" }, "#2"), metricKey("b1", { path: "a" }, ["web", 2]), metricKey("b1", { path: "a" }, "web#2"), metricKey("b1", { path: "a" }, "web")];
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("the input values of the tool are part of the key", () => {
    const path = { path: "$.balance" };
    expect(metricKey("b1", path, undefined, "abc")).toBe('["b1","$.balance",null,null,null,"abc"]');
    expect(metricKey("b1", path, "x", "abc")).not.toBe(metricKey("b1", path, "x", "abd"));
    expect(metricKey("b1", path, undefined, null)).toBe(metricKey("b1", path));
  });

  it("two counts of one list are told apart by what they count", () => {
    const count = (where?: { field: string; op: "eq"; value: { fixed: string } }) => ({ path: "$", list: { listId: "l1", item: { kind: "count" as const, ...(where ? { where } : {}) } } });
    const failed = count({ field: "status", op: "eq", value: { fixed: "failed" } });
    const open = count({ field: "status", op: "eq", value: { fixed: "open" } });
    expect(new Set([metricKey("b1", count()), metricKey("b1", failed), metricKey("b1", open)]).size).toBe(3);
    expect(metricKey("b1", failed)).toBe(metricKey("b1", { ...failed }));
  });
});

describe("inputScope", () => {
  const withInputs = (...names: string[]): Tool => ({ ...toolWith([]), inputs: names.map((name) => ({ name, label: name, kind: "text" as const, ...(name === "region" ? { default: "eu" } : {}) })) });

  it("is null for a tool with no inputs, so its keys stay as they were", () => {
    expect(inputScope(toolWith([]), { anything: "x" })).toBeNull();
  });

  it("is the same for the same values, whatever else was typed, and different for different values", () => {
    const tool = withInputs("subscriberId");
    expect(inputScope(tool, { subscriberId: "100" })).toBe(inputScope(tool, { subscriberId: "100", unrelated: "x" }));
    expect(inputScope(tool, { subscriberId: "100" })).not.toBe(inputScope(tool, { subscriberId: "200" }));
  });

  it("reads an empty input as its default, and an empty one as another value than a typed one", () => {
    const tool = withInputs("region");
    expect(inputScope(tool, {})).toBe(inputScope(tool, { region: "eu" }));
    expect(inputScope(tool, { region: "us" })).not.toBe(inputScope(tool, {}));
  });

  it("does not hold the typed text", () => {
    expect(inputScope(withInputs("token"), { token: "s3cret-token-value" })).not.toContain("s3cret");
  });

  it("tells a value moved between two inputs from the first one", () => {
    expect(inputScope(withInputs("a", "b"), { a: "x", b: "" })).not.toBe(inputScope(withInputs("a", "b"), { a: "", b: "x" }));
  });
});

describe("what a lookup holds: Number and Fields blocks", () => {
  it("a Number block with Keep history gives one reading", () => {
    const tool = toolWith([numberBlock()]);
    expect(collectSamples(tool, { c1: done("c1", { cpu: 42.5 }) })).toMatchObject([{ metricKey: metricKey("b1", { path: "$.cpu" }), value: 42.5, name: "CPU" }]);
  });

  it("a field that does not keep history gives nothing, and the number is read as the block reads it", () => {
    expect(collectSamples(toolWith([numberBlock({}, { path: "$.cpu", label: "", format: "number" })]), { c1: done("c1", { cpu: 1 }) })).toEqual([]);
    expect(collectSamples(toolWith([numberBlock()]), { c1: done("c1", { cpu: "7.25" }) })[0].value).toBe(7.25);
  });

  it("only finite numbers are stored: text, null, a missing path, a flag", () => {
    const tool = toolWith([numberBlock()]);
    for (const cpu of ["high", null, true, "", {}, [1]]) expect(collectSamples(tool, { c1: done("c1", { cpu }) })).toEqual([]);
    expect(collectSamples(tool, { c1: done("c1", {}) })).toEqual([]);
  });

  it("a failed value is never stored: an error status, no response, skipped, stopped, GraphQL errors", () => {
    const tool = toolWith([numberBlock()]);
    expect(collectSamples(tool, { c1: done("c1", { cpu: 5 }, 500) })).toEqual([]);
    expect(collectSamples(tool, { c1: { callId: "c1", name: "c1", state: "network-error", error: "refused" } })).toEqual([]);
    expect(collectSamples(tool, { c1: { callId: "c1", name: "c1", state: "skipped", reason: "needs-value" } })).toEqual([]);
    expect(collectSamples(tool, { c1: { callId: "c1", name: "c1", state: "stopped" } })).toEqual([]);
    expect(collectSamples(tool, { c1: done("c1", { cpu: 5 }, 200, { graphqlErrors: ["boom"] }) })).toEqual([]);
    expect(collectSamples(tool, {})).toEqual([]);
  });

  it("a Number block reads its first field only", () => {
    const block = numberBlock({ fields: [field("$.cpu"), field("$.mem")] });
    expect(collectSamples(toolWith([block]), { c1: done("c1", { cpu: 1, mem: 2 }) }).map((s) => s.value)).toEqual([1]);
  });

  it("a Fields block gives a reading for each field that keeps history, named by its label", () => {
    const block = newBlock("fields", 0, { id: "b1", callId: "c1", fields: [field("$.cpu", { label: "CPU" }), field("$.mem", { track: undefined }), field("$.disk")] });
    const samples = collectSamples(toolWith([block]), { c1: done("c1", { cpu: 1, mem: 2, disk: 3 }) });
    expect(samples.map((s) => [s.name, s.value])).toEqual([["CPU", 1], ["$.disk", 3]]);
  });

  it("a field that is not a quantity (a date, a flag) is not read even when the stored tool says track", () => {
    const block = newBlock("fields", 0, { id: "b1", callId: "c1", fields: [field("$.at", { format: "date" }), field("$.up", { format: "yes-no" })] });
    expect(collectSamples(toolWith([block]), { c1: done("c1", { at: 1700000000, up: 1 }) })).toEqual([]);
  });

  it("blocks that do not keep history (status, json) give nothing", () => {
    const block = newBlock("status", 0, { id: "b1", callId: "c1", fields: [field("$.cpu")] });
    expect(blockSamples(block, newCall("r", "Stats"), done("c1", { cpu: 1 }))).toEqual([]);
  });

  it("a block of a call that is gone gives nothing", () => {
    expect(collectSamples(toolWith([numberBlock({ callId: "missing" })]), { c1: done("c1", { cpu: 1 }) })).toEqual([]);
  });

  it("the response time is a reading too", () => {
    const tool = toolWith([numberBlock({}, field("@duration"))]);
    expect(collectSamples(tool, { c1: done("c1", {}) })[0].value).toBe(120);
  });
});

describe("what a lookup holds: a list item or picked row", () => {
  const withLists = (extra: Partial<ReturnType<typeof newCall>> = {}) => ({ ...newCall("r", "Stats"), id: "c1", lists: [{ id: "l1", name: "Hosts", path: "$.hosts", labelPath: "name", choose: { kind: "index" as const, index: 0 } }], ...extra });
  const body = { hosts: [{ name: "web-1", cpu: 10 }, { name: "web-2", cpu: 20 }], total: 2 };

  it("a field of a list item is named by the item's label", () => {
    const block = newBlock("fields", 0, { id: "b1", callId: "c1", fields: [field("cpu", { list: { listId: "l1" } })] });
    const [s] = collectSamples(toolWith([block], [withLists()]), { c1: done("c1", body) });
    expect(s.metricKey).toBe(metricKey("b1", { path: "cpu", list: { listId: "l1" } }, "web-1"));
    expect(s.value).toBe(10);
    expect(s.name).toBe("cpu · web-1");
  });

  it("another item of the list is another value", () => {
    const block = newBlock("fields", 0, { id: "b1", callId: "c1", fields: [field("cpu", { list: { listId: "l1", item: { kind: "index", index: 1 } } })] });
    const [s] = collectSamples(toolWith([block], [withLists()]), { c1: done("c1", body) });
    expect(s.metricKey).toContain("web-2");
    expect(s.value).toBe(20);
  });

  it("an item of a list with no label path is named by its place", () => {
    const call = withLists({ lists: [{ id: "l1", name: "Hosts", path: "$.hosts", labelPath: "", choose: { kind: "index", index: 1 } }] });
    const block = newBlock("fields", 0, { id: "b1", callId: "c1", fields: [field("cpu", { list: { listId: "l1" } })] });
    expect(collectSamples(toolWith([block], [call]), { c1: done("c1", body) })[0].metricKey).toBe(metricKey("b1", { path: "cpu", list: { listId: "l1" } }, 1));
  });

  it("the number of items in a list is one value with no item in its key", () => {
    const block = newBlock("fields", 0, { id: "b1", callId: "c1", fields: [field("$", { list: { listId: "l1", item: { kind: "count" } } })] });
    const [s] = collectSamples(toolWith([block], [withLists()]), { c1: done("c1", body) });
    expect(s.value).toBe(2);
    expect(s.metricKey).toBe(metricKey("b1", { path: "$", list: { listId: "l1" } }));
  });

  it("a list that cannot give an item gives nothing", () => {
    const block = newBlock("fields", 0, { id: "b1", callId: "c1", fields: [field("cpu", { list: { listId: "l1", item: { kind: "index", index: 9 } } })] });
    expect(collectSamples(toolWith([block], [withLists()]), { c1: done("c1", body) })).toEqual([]);
  });

  it("a pick-a-row call names the value by the row that was picked", () => {
    const call = { ...newCall("r", "Hosts"), id: "c1", pickRow: { listPath: "$.hosts", labelPath: "name" } };
    const block = newBlock("number", 0, { id: "b1", callId: "c1", fields: [field("cpu")] });
    const [a] = collectSamples(toolWith([block], [call]), { c1: done("c1", body, 200, { picked: { index: 0 } }) });
    const [b] = collectSamples(toolWith([block], [call]), { c1: done("c1", body, 200, { picked: { index: 1 } }) });
    expect(a.metricKey).toContain("web-1");
    expect(b.metricKey).toContain("web-2");
    expect(a.metricKey).not.toBe(b.metricKey);
  });

  it("a pick-a-row call with no row picked gives nothing", () => {
    const call = { ...newCall("r", "Hosts"), id: "c1", pickRow: { listPath: "$.hosts", labelPath: "name" } };
    const block = newBlock("number", 0, { id: "b1", callId: "c1", fields: [field("cpu")] });
    expect(collectSamples(toolWith([block], [call]), { c1: done("c1", body) })).toEqual([]);
  });
});

describe("what a lookup holds: Table columns", () => {
  const call = { ...newCall("r", "Stats"), id: "c1", lists: [{ id: "l1", name: "Hosts", path: "$.hosts", labelPath: "name", choose: { kind: "none" as const } }] };
  const table = (fields: BlockField[], extra: Partial<ToolBlock> = {}) => newBlock("table", 0, { id: "b1", callId: "c1", title: "Hosts", listId: "l1", fields, ...extra });
  const body = { hosts: [{ name: "web-1", cpu: 10, state: "up" }, { name: "web-2", cpu: "20" }, { name: "web-3", cpu: null }, { name: "web-4", cpu: "high" }] };

  it("every row of a tracked column is one value, named by the row's label", () => {
    const samples = collectSamples(toolWith([table([field("cpu", { label: "CPU" }), field("state", { track: undefined, format: "text" })])], [call]), { c1: done("c1", body) });
    expect(samples.map((s) => [s.metricKey, s.value, s.name])).toEqual([
      [metricKey("b1", { path: "cpu" }, "web-1"), 10, "CPU · web-1"],
      [metricKey("b1", { path: "cpu" }, "web-2"), 20, "CPU · web-2"],
    ]);
  });

  it("a hidden column still keeps its history", () => {
    expect(collectSamples(toolWith([table([field("name", { track: undefined, format: "text" }), field("cpu", { hidden: true })])], [call]), { c1: done("c1", body) })).toHaveLength(2);
  });

  it("rows of a table with no label path are named by their place, and rows with the same label are told apart", () => {
    const plain = { ...call, lists: [{ ...call.lists[0], labelPath: "" }] };
    expect(collectSamples(toolWith([table([field("cpu")])], [plain]), { c1: done("c1", body) }).map((s) => s.metricKey)).toEqual([metricKey("b1", { path: "cpu" }, 0), metricKey("b1", { path: "cpu" }, 1)]);
    const twins = { hosts: [{ name: "web", cpu: 1 }, { name: "web", cpu: 2 }] };
    const keys = collectSamples(toolWith([table([field("cpu")])], [call]), { c1: done("c1", twins) }).map((s) => s.metricKey);
    expect(new Set(keys).size).toBe(2);
  });

  it("rows that share a label keep a key of their own that does not move when the row before has no number this time", () => {
    const keysOf = (hosts: unknown[]) => collectSamples(toolWith([table([field("cpu")])], [call]), { c1: done("c1", { hosts }) }).map((s) => [s.metricKey, s.value] as const);
    const web = (cpu: number | null) => ({ name: "web", cpu });
    const key = (n: number) => metricKey("b1", { path: "cpu" }, n === 1 ? "web" : ["web", n]);
    expect(keysOf([web(1), web(2), web(3)])).toEqual([[key(1), 1], [key(2), 2], [key(3), 3]]);
    // The second web is the second web whether or not the first has a reading.
    expect(keysOf([web(null), web(95)])).toEqual([[key(2), 95]]);
    expect(keysOf([web(10), web(95)])).toEqual([[key(1), 10], [key(2), 95]]);
  });

  it("a row labelled like the disambiguated one of another row is a row of its own", () => {
    const keys = collectSamples(toolWith([table([field("cpu")])], [call]), { c1: done("c1", { hosts: [{ name: "web#2", cpu: 95 }, { name: "web", cpu: 50 }, { name: "web", cpu: 10 }] }) }).map((s) => s.metricKey);
    expect(new Set(keys).size).toBe(3);
  });

  it("names the second of a shared label as it reads, and a row with no label by its place", () => {
    const names = collectSamples(toolWith([table([field("cpu", { label: "CPU" })])], [call]), { c1: done("c1", { hosts: [{ name: "web", cpu: 1 }, { name: "web", cpu: 2 }] }) }).map((s) => s.name);
    expect(names).toEqual(["CPU · web", "CPU · web (2)"]);
    const plain = { ...call, lists: [{ ...call.lists[0], labelPath: "" }] };
    expect(collectSamples(toolWith([table([field("cpu", { label: "CPU" })])], [plain]), { c1: done("c1", body) }).map((s) => s.name)).toEqual(["CPU · #0", "CPU · #1"]);
  });

  it("the readings of a run are under the inputs it was looked up with", () => {
    const keys = (scope: string | null) => collectSamples(toolWith([table([field("cpu")])], [call]), { c1: done("c1", body) }, scope).map((s) => s.metricKey);
    expect(keys("abc")).toEqual([metricKey("b1", { path: "cpu" }, "web-1", "abc"), metricKey("b1", { path: "cpu" }, "web-2", "abc")]);
    expect(keys("abc").some((k) => keys("abd").includes(k))).toBe(false);
  });

  it("a long table keeps history for its first rows only", () => {
    const many = { hosts: Array.from({ length: MAX_TRACKED_ROWS + 30 }, (_, i) => ({ name: `h${i}`, cpu: i })) };
    expect(collectSamples(toolWith([table([field("cpu")])], [call]), { c1: done("c1", many) })).toHaveLength(MAX_TRACKED_ROWS);
  });

  it("a table on a response that is a list names rows by place, and a failed call gives nothing", () => {
    const direct = newBlock("table", 0, { id: "b1", callId: "c1", fields: [field("cpu")] });
    const t = toolWith([direct], [{ ...newCall("r", "Stats"), id: "c1" }]);
    expect(collectSamples(t, { c1: done("c1", [{ cpu: 1 }, { cpu: 2 }]) }).map((s) => [s.metricKey, s.value])).toEqual([[metricKey("b1", { path: "cpu" }, 0), 1], [metricKey("b1", { path: "cpu" }, 1), 2]]);
    expect(collectSamples(t, { c1: done("c1", [{ cpu: 1 }], 503) })).toEqual([]);
  });

  it("a column that reads another call once per item is not tracked", () => {
    expect(collectSamples(toolWith([table([field("cpu", { callId: "c2" })])], [call]), { c1: done("c1", body) })).toEqual([]);
  });
});

describe("samplesToPoints", () => {
  it("is one point per sample, all at the time the lookup started", () => {
    const samples = collectSamples(toolWith([numberBlock()]), { c1: done("c1", { cpu: 3 }) });
    expect(samplesToPoints("tool", samples, 1000)).toEqual([{ toolId: "tool", metricKey: metricKey("b1", { path: "$.cpu" }), at: 1000, value: 3 }]);
  });
});

describe("how long readings are kept", () => {
  const NOW = Date.UTC(2026, 11, 14, 12, 0, 0);
  const point = (at: number, value = 1): MetricPoint => ({ toolId: "t", metricKey: "k", at, value });

  it("removes what is older than 90 days, and keeps the day it turns 90", () => {
    const old = point(NOW - MAX_METRIC_AGE_MS - 1);
    const edge = point(NOW - MAX_METRIC_AGE_MS);
    const fresh = point(NOW - 1000);
    expect(expiredPoints([old, edge, fresh], NOW)).toEqual([old]);
  });

  it("keeps the newest 1,000 and removes the rest, oldest first", () => {
    const points = Array.from({ length: MAX_POINTS_PER_METRIC + 5 }, (_, i) => point(NOW - 60_000 * (MAX_POINTS_PER_METRIC + 5 - i), i));
    const gone = expiredPoints(points, NOW);
    expect(gone.map((p) => p.value).sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4]);
  });

  it("removes nothing from a small, recent set", () => {
    expect(expiredPoints([point(NOW), point(NOW - 5000)], NOW)).toEqual([]);
    expect(expiredPoints([], NOW)).toEqual([]);
  });

  it("is idempotent: once removed, asking again removes nothing more", () => {
    const points = [point(NOW - MAX_METRIC_AGE_MS - 5), ...Array.from({ length: MAX_POINTS_PER_METRIC + 20 }, (_, i) => point(NOW - 1000 * (i + 1), i))];
    const gone = new Set(expiredPoints(points, NOW));
    const left = points.filter((p) => !gone.has(p));
    expect(left).toHaveLength(MAX_POINTS_PER_METRIC);
    expect(expiredPoints(left, NOW)).toEqual([]);
  });

  it("takes both limits together", () => {
    const points = [point(NOW - MAX_METRIC_AGE_MS - 1), ...Array.from({ length: MAX_POINTS_PER_METRIC }, (_, i) => point(NOW - 1000 * (i + 1)))];
    expect(expiredPoints(points, NOW)).toHaveLength(1);
  });
});

describe("selectSeries", () => {
  const p = (at: number, value = at): MetricPoint => ({ toolId: "t", metricKey: "k", at, value });
  const points = [p(30), p(10), p(20), p(40)];

  it("returns the readings oldest first", () => {
    expect(selectSeries(points).map((x) => x.at)).toEqual([10, 20, 30, 40]);
  });

  it("cuts to a time range, both ends included", () => {
    expect(selectSeries(points, { since: 20, until: 30 }).map((x) => x.at)).toEqual([20, 30]);
    expect(selectSeries(points, { since: 35 }).map((x) => x.at)).toEqual([40]);
    expect(selectSeries(points, { until: 10 }).map((x) => x.at)).toEqual([10]);
  });

  it("keeps the newest `last` readings of the range, still oldest first", () => {
    expect(selectSeries(points, { last: 2 }).map((x) => x.at)).toEqual([30, 40]);
    expect(selectSeries(points, { until: 30, last: 2 }).map((x) => x.at)).toEqual([20, 30]);
    expect(selectSeries(points, { last: 0 })).toEqual([]);
    expect(selectSeries(points, { last: 99 })).toHaveLength(4);
  });

  it("does not change what it was given", () => {
    const copy = [...points];
    selectSeries(points, { last: 1 });
    expect(points).toEqual(copy);
  });
});

describe("the change a Number block shows", () => {
  const NOW = new Date(2026, 11, 14, 11, 30).getTime();
  const at = (h: number, m: number, day = 14) => new Date(2026, 11, day, h, m).getTime();
  const p = (when: number, value: number): MetricPoint => ({ toolId: "t", metricKey: "k", at: when, value });

  it("sinceLabel is the time for today and the date and time for another day", () => {
    expect(sinceLabel(at(10, 42), NOW)).toBe(formatClock("10:42"));
    expect(sinceLabel(at(9, 5), NOW)).toBe(formatClock("09:05"));
    expect(sinceLabel(at(23, 59, 13), NOW)).toBe(`${formatDate(at(0, 0, 13), { year: false })}, ${formatClock("23:59")}`);
    expect(sinceLabel(new Date(2026, 10, 2, 0, 0).getTime(), NOW)).toBe(`${formatDate(new Date(2026, 10, 2), { year: false })}, ${formatClock("00:00")}`);
  });

  it("trendOf has nothing to say without an earlier reading", () => {
    expect(trendOf([], 5)).toBeNull();
  });

  it("trendOf draws the earlier readings and the value on screen, the last 30", () => {
    const earlier = Array.from({ length: 40 }, (_, i) => p(1000 + i, i));
    const t = trendOf(earlier, 99)!;
    expect(t.values).toHaveLength(SPARKLINE_POINTS);
    expect(t.values[t.values.length - 1]).toBe(99);
    expect(t.values[t.values.length - 2]).toBe(39);
    expect(t.previous.value).toBe(39);
  });

  it("trendOf puts unordered readings in time order", () => {
    expect(trendOf([p(30, 3), p(10, 1), p(20, 2)], 4)!.values).toEqual([1, 2, 3, 4]);
  });

  it('says "+12 (+8%) since 10:42" for 150 to 162', () => {
    expect(changeText(trendOf([p(at(10, 42), 150)], 162)!, "number", NOW)).toBe(`+12 (+8%) since ${formatClock("10:42")}`);
  });

  it("says the same for a fall, with the sign on both", () => {
    expect(changeText(trendOf([p(at(10, 42), 200)], 150)!, "number", NOW)).toBe(`-50 (-25%) since ${formatClock("10:42")}`);
  });

  it("says nothing changed when nothing did, and floating point noise is nothing", () => {
    expect(changeText(trendOf([p(at(10, 42), 5)], 5)!, "number", NOW)).toBe(`No change since ${formatClock("10:42")}`);
    expect(changeText(trendOf([p(at(10, 42), 0.1 + 0.2)], 0.3)!, "number", NOW)).toBe(`No change since ${formatClock("10:42")}`);
  });

  it("says no change for a change the format shows as zero, instead of '-0.00 (-0%)'", () => {
    expect(changeText(trendOf([p(at(10, 42), 40)], 39.9996)!, "money", NOW)).toBe(`No change since ${formatClock("10:42")}`);
    expect(changeText(trendOf([p(at(10, 42), 1000)], 1000.2)!, "duration", NOW)).toBe(`No change since ${formatClock("10:42")}`);
    expect(changeText(trendOf([p(at(10, 42), 0.5)], 0.50004)!, "percent", NOW)).toBe(`No change since ${formatClock("10:42")}`);
    expect(changeText(trendOf([p(at(10, 42), 1024)], 1024.4)!, "bytes", NOW)).toBe(`No change since ${formatClock("10:42")}`);
  });

  it("leaves the percent out when a change that shows is under a tenth of a percent", () => {
    expect(changeText(trendOf([p(at(10, 42), 40)], 40.0004)!, "number", NOW)).toBe(`+0.0004 since ${formatClock("10:42")}`);
    expect(changeText(trendOf([p(at(10, 42), 40)], 40.5)!, "number", NOW)).toBe(`+0.5 (+1.3%) since ${formatClock("10:42")}`);
  });

  it("leaves the percent out when the old value was 0", () => {
    expect(changeText(trendOf([p(at(10, 42), 0)], 4)!, "number", NOW)).toBe(`+4 since ${formatClock("10:42")}`);
  });

  it("measures a negative old value from its size", () => {
    expect(changeText(trendOf([p(at(10, 42), -10)], -5)!, "number", NOW)).toBe(`+5 (+50%) since ${formatClock("10:42")}`);
  });

  it("writes the change in the field's own format", () => {
    expect(changeText(trendOf([p(at(10, 42), 40)], 52.5)!, "money", NOW)).toBe(`+12.50 (+31.3%) since ${formatClock("10:42")}`);
    expect(changeText(trendOf([p(at(10, 42), 1024)], 2560)!, "bytes", NOW)).toBe(`+1.5 KB (+150%) since ${formatClock("10:42")}`);
    expect(changeText(trendOf([p(at(10, 42), 1000)], 3500)!, "duration", NOW)).toBe(`+2.5 s (+250%) since ${formatClock("10:42")}`);
  });

  it("a text field with a number in it reads as a number", () => {
    expect(changeText(trendOf([p(at(10, 42), 1000)], 1500)!, "text", NOW)).toBe(`+500 (+50%) since ${formatClock("10:42")}`);
  });

  it("a percent changes in points, not in percent of a percent", () => {
    expect(changeText(trendOf([p(at(10, 42), 0.95)], 0.97)!, "percent", NOW)).toBe(`+2 pts since ${formatClock("10:42")}`);
    expect(changeText(trendOf([p(at(10, 42), 94)], 95)!, "percent", NOW)).toBe(`+1 pts since ${formatClock("10:42")}`);
    expect(changeText(trendOf([p(at(10, 42), 0.5)], 0.25)!, "percent", NOW)).toBe(`-25 pts since ${formatClock("10:42")}`);
  });

  it("names the day of a reading from another day", () => {
    expect(changeText(trendOf([p(at(10, 42, 13), 100)], 110)!, "number", NOW)).toBe(`+10 (+10%) since ${formatDate(at(0, 0, 13), { year: false })}, ${formatClock("10:42")}`);
  });
});

describe("sparklinePath", () => {
  it("draws nothing for fewer than two values", () => {
    expect(sparklinePath([], 60, 16)).toBe("");
    expect(sparklinePath([3], 60, 16)).toBe("");
  });

  it("puts the lowest at the bottom and the highest at the top, spread across the width", () => {
    expect(sparklinePath([0, 10], 12, 10, 1)).toBe("M1 9 L11 1");
    expect(sparklinePath([0, 5, 10], 12, 10, 1)).toBe("M1 9 L6 5 L11 1");
    expect(sparklinePath([10, 0], 12, 10, 1)).toBe("M1 1 L11 9");
  });

  it("is a flat line through the middle when nothing changes", () => {
    expect(sparklinePath([4, 4, 4], 12, 10, 1)).toBe("M1 5 L6 5 L11 5");
  });

  it("sparklinePoints gives the same places as the path, the last one being where the line ends", () => {
    expect(sparklinePoints([0, 5, 10], 12, 10, 1)).toEqual([[1, 9], [6, 5], [11, 1]]);
    expect(sparklinePoints([7], 12, 10)).toEqual([]);
  });

  it("stays inside its box", () => {
    const d = sparklinePath([3, 9, 1, 7, 7, 2], 60, 16, 1);
    const coords = [...d.matchAll(/[ML]([\d.]+) ([\d.]+)/g)].map((m) => [Number(m[1]), Number(m[2])]);
    expect(coords).toHaveLength(6);
    for (const [x, y] of coords) {
      expect(x).toBeGreaterThanOrEqual(1);
      expect(x).toBeLessThanOrEqual(59);
      expect(y).toBeGreaterThanOrEqual(1);
      expect(y).toBeLessThanOrEqual(15);
    }
  });
});

describe("alerts", () => {
  const sample = (value: number, f: Partial<BlockField> = {}, key = "k") => ({ metricKey: key, value, name: "CPU", field: { path: "$.cpu", label: "", format: "number" as const, track: true as const, alert: true as const, rules: [critical("90"), warning("70")], ...f } });
  const prev = (value: number, at = 100, key = "k"): Map<string, MetricPoint> => new Map([[key, { toolId: "t", metricKey: key, at, value }]]);
  const AT = 200;

  it("raises one alert when a critical rule starts to match", () => {
    expect(newAlerts([sample(95)], prev(50), AT)).toMatchObject([{ metricKey: "k", tone: "critical", name: "CPU", text: "95" }]);
  });

  it("raises a warning when a warning rule starts to match", () => {
    expect(newAlerts([sample(75)], prev(50), AT)).toMatchObject([{ tone: "warning" }]);
  });

  it("does not raise it again while the value stays critical", () => {
    expect(newAlerts([sample(96)], prev(95), AT)).toEqual([]);
  });

  it("raises it again after the value went back to normal and crossed again", () => {
    expect(newAlerts([sample(30)], prev(95), AT)).toEqual([]);
    expect(newAlerts([sample(95)], prev(30), AT)).toHaveLength(1);
  });

  it("a rise from warning to critical is raised, a fall from critical to warning is not", () => {
    expect(newAlerts([sample(95)], prev(75), AT)).toMatchObject([{ tone: "critical" }]);
    expect(newAlerts([sample(75)], prev(95), AT)).toEqual([]);
    expect(newAlerts([sample(76)], prev(75), AT)).toEqual([]);
  });

  it("a first reading has nothing to compare with", () => {
    expect(newAlerts([sample(99)], new Map(), AT)).toEqual([]);
  });

  it("only a field marked Alert raises one", () => {
    expect(newAlerts([sample(99, { alert: undefined })], prev(1), AT)).toEqual([]);
  });

  it("only critical and warning rules raise one, not good, info or muted", () => {
    for (const tone of ["good", "info", "muted"] as const) expect(newAlerts([sample(99, { rules: [{ when: { op: "gt", value: "90" }, tone }] })], prev(1), AT)).toEqual([]);
    expect(newAlerts([sample(99, { rules: undefined })], prev(1), AT)).toEqual([]);
  });

  it("raises nothing for a reading stored at or after this run's time: a run recorded twice", () => {
    expect(newAlerts([sample(95)], prev(50, AT), AT)).toEqual([]);
    expect(newAlerts([sample(95)], prev(50, AT + 1), AT)).toEqual([]);
  });

  it("each value of a table is its own, so one row can alert while another stays critical", () => {
    const both = [sample(95, {}, "a"), sample(95, {}, "b")];
    const before = new Map([...prev(50, 100, "a"), ...prev(95, 100, "b")]);
    expect(newAlerts(both, before, AT).map((a) => a.metricKey)).toEqual(["a"]);
  });

  it("the alert shows the value in the field's format", () => {
    expect(newAlerts([sample(0.97, { format: "percent", rules: [critical("0.9")] })], prev(0.5), AT)[0].text).toBe("97%");
  });
});

describe("alertMessage", () => {
  const alert = (name: string, tone: "warning" | "critical" = "critical", text = "12") => ({ metricKey: name, tone, name, text });

  it("says one alert in a sentence", () => {
    expect(alertMessage("Sales", [alert("Error rate")])).toBe("Sales: Error rate is now critical (12)");
    expect(alertMessage("Sales", [alert("Latency", "warning", "1.2 s")])).toBe("Sales: Latency is now warning (1.2 s)");
  });

  it("is one notice for several, naming the first three", () => {
    expect(alertMessage("Sales", [alert("A"), alert("B", "warning")])).toBe("Sales: 2 values need attention: A (critical), B (warning)");
    expect(alertMessage("Sales", ["A", "B", "C", "D", "E"].map((n) => alert(n)))).toBe("Sales: 5 values need attention: A (critical), B (critical), C (critical) and 2 more");
  });

  it("is empty for none, and falls back to a name for a tool with none", () => {
    expect(alertMessage("Sales", [])).toBe("");
    expect(alertMessage("  ", [alert("A")])).toBe("Tool: A is now critical (12)");
  });
});

describe("recording a run", () => {
  const alerting = () => toolWith([numberBlock({}, field("$.cpu", { alert: true, rules: [critical("90")] }))]);

  it("stores a reading for each tracked value", async () => {
    const store = memoryMetricsSink();
    await recordRun(store.sink, alerting(), { c1: done("c1", { cpu: 40 }) }, 1000);
    expect(store.points).toEqual([{ toolId: "tool", metricKey: metricKey("b1", { path: "$.cpu" }), at: 1000, value: 40 }]);
  });

  it("touches nothing when no field keeps a history", async () => {
    const store = memoryMetricsSink();
    const tool = toolWith([numberBlock({}, { path: "$.cpu", label: "", format: "number" })]);
    expect(await recordRun(store.sink, tool, { c1: done("c1", { cpu: 40 }) }, 1000)).toEqual([]);
    expect(store.appends).toBe(0);
    expect(store.points).toEqual([]);
  });

  it("stores nothing for a call that failed", async () => {
    const store = memoryMetricsSink();
    await recordRun(store.sink, alerting(), { c1: done("c1", { cpu: 40 }, 500) }, 1000);
    expect(store.points).toEqual([]);
  });

  it("raises an alert on the run where the value crosses, not on the ones before or after", async () => {
    const store = memoryMetricsSink();
    const tool = alerting();
    const run = (cpu: number, at: number) => recordRun(store.sink, tool, { c1: done("c1", { cpu }) }, at);
    expect(await run(40, 1000)).toEqual([]);
    expect(await run(95, 2000)).toHaveLength(1);
    expect(await run(96, 3000)).toEqual([]);
    expect(await run(20, 4000)).toEqual([]);
    expect(await run(91, 5000)).toHaveLength(1);
    expect(store.points).toHaveLength(5);
  });

  it("recording the same run twice leaves the same readings and raises nothing the second time", async () => {
    const store = memoryMetricsSink();
    const tool = alerting();
    await recordRun(store.sink, tool, { c1: done("c1", { cpu: 40 }) }, 1000);
    const first = await recordRun(store.sink, tool, { c1: done("c1", { cpu: 95 }) }, 2000);
    const again = await recordRun(store.sink, tool, { c1: done("c1", { cpu: 95 }) }, 2000);
    expect(first).toHaveLength(1);
    expect(again).toEqual([]);
    expect(store.points.map((p) => p.at)).toEqual([1000, 2000]);
  });

  it("two runs written at once raise one alert between them: each is decided on what the other stored", async () => {
    const store = memoryMetricsSink(5);
    const tool = alerting();
    await recordRun(store.sink, tool, { c1: done("c1", { cpu: 40 }) }, 1000);
    const [a, b] = await Promise.all([recordRun(store.sink, tool, { c1: done("c1", { cpu: 95 }) }, 2000), recordRun(store.sink, tool, { c1: done("c1", { cpu: 96 }) }, 3000)]);
    expect([a.length, b.length]).toEqual([1, 0]);
  });

  it("stores the run under the inputs it was looked up with", async () => {
    const store = memoryMetricsSink();
    const tool = alerting();
    await recordRun(store.sink, tool, { c1: done("c1", { cpu: 40 }) }, 1000, 1000, "abc");
    expect(store.points.map((p) => p.metricKey)).toEqual([metricKey("b1", { path: "$.cpu" }, undefined, "abc")]);
  });

  it("fails when the readings cannot be stored", async () => {
    const store = memoryMetricsSink();
    store.sink.append = () => Promise.reject(new Error("quota"));
    await expect(recordRun(store.sink, alerting(), { c1: done("c1", { cpu: 1 }) }, 1000)).rejects.toThrow("quota");
  });

  it("applies retention as it writes", async () => {
    const store = memoryMetricsSink();
    const tool = alerting();
    const NOW = Date.UTC(2026, 11, 14);
    await recordRun(store.sink, tool, { c1: done("c1", { cpu: 1 }) }, NOW - MAX_METRIC_AGE_MS - 5000, NOW - MAX_METRIC_AGE_MS - 5000);
    await recordRun(store.sink, tool, { c1: done("c1", { cpu: 2 }) }, NOW, NOW);
    expect(store.points.map((p) => p.value)).toEqual([2]);
  });

  it("removes the readings of a value the tool stopped writing once they are 90 days old", async () => {
    const store = memoryMetricsSink();
    const NOW = Date.UTC(2026, 11, 14);
    const old = NOW - MAX_METRIC_AGE_MS - 5000;
    await recordRun(store.sink, toolWith([numberBlock({}, field("$.old", { alert: true }))]), { c1: done("c1", { old: 1 }) }, old, old);
    await recordRun(store.sink, alerting(), { c1: done("c1", { cpu: 2 }) }, NOW, NOW);
    expect(store.points.map((p) => p.value)).toEqual([2]);
  });
});

describe("evictedSeries", () => {
  const seriesAt = (n: number, at: (i: number) => number) => new Map(Array.from({ length: n }, (_, i) => [`k${i}`, at(i)] as const));

  it("keeps everything while a tool holds no more than MIN_SERIES_KEPT values", () => {
    expect(evictedSeries(seriesAt(MIN_SERIES_KEPT, (i) => i), new Set(["k0"]))).toEqual([]);
  });

  it("past that, drops the values written longest ago and keeps the ones this write touched", () => {
    const newest = seriesAt(MIN_SERIES_KEPT + 3, (i) => 100 + i);
    // k0 is the oldest of all but this write touched it.
    expect(evictedSeries(newest, new Set(["k0"])).sort()).toEqual(["k1", "k2", "k3"].sort());
  });

  it("lets a write that touched many values keep twice as many", () => {
    const newest = seriesAt(MIN_SERIES_KEPT * 2 + 1, (i) => i);
    const written = new Set(Array.from({ length: MIN_SERIES_KEPT }, (_, i) => `k${i + MIN_SERIES_KEPT + 1}`));
    expect(evictedSeries(newest, written)).toHaveLength(1);
  });

  it("never drops a value of the write, even when none else would be kept", () => {
    const newest = seriesAt(MIN_SERIES_KEPT + 20, () => 5);
    const written = new Set(["k0", "k1"]);
    const gone = evictedSeries(newest, written);
    expect(gone).toHaveLength(20);
    expect(gone.some((k) => written.has(k))).toBe(false);
  });
});

describe("metricsRecorder", () => {
  const tool = toolWith([numberBlock({}, field("$.cpu", { alert: true, rules: [critical("90")] }))]);
  const liveSet = new Set(["tool"]);
  const live = () => liveSet;

  it("suppresses a queued alert when the stored series has a newer reading", async () => {
    const sink = {
      ...sinkOf([], 10),
      newest: async () => ({ toolId: "tool", metricKey: "cpu", at: 3000, value: 20 }),
    };
    const onAlerts = vi.fn();
    await metricsRecorder(sink, onAlerts, () => {}, live)(tool, { c1: done("c1", { cpu: 99 }) }, 2000, null, null);
    expect(onAlerts).not.toHaveBeenCalled();
  });
  const sinkOf = (log: string[], prevValue?: number): MetricsSink => ({
    append: async () => {
      log.push("stored");
      const key = metricKey("b1", { path: "$.cpu" });
      return new Map(prevValue === undefined ? [] : [[key, { toolId: "tool", metricKey: key, at: 1, value: prevValue }]]);
    },
    removeOrphans: async () => void log.push("swept"),
  });

  it("tells the alerts after the run is stored, and which tool has new readings", async () => {
    const log: string[] = [];
    const record = metricsRecorder(sinkOf(log, 10), (_t, alerts) => log.push(`alerts:${alerts.length}`), (id) => log.push(`written:${id}`), live);
    await record(tool, { c1: done("c1", { cpu: 99 }) }, 2000, null, null);
    expect(log).toEqual(["stored", "swept", "written:tool", "alerts:1"]);
  });

  it("raises no notice when nothing newly matches", async () => {
    const onAlerts = vi.fn();
    await metricsRecorder(sinkOf([], 99), onAlerts, () => {}, live)(tool, { c1: done("c1", { cpu: 99 }) }, 2000, null, null);
    expect(onAlerts).not.toHaveBeenCalled();
  });

  it("raises no notice for a run that could not be stored", async () => {
    const onAlerts = vi.fn();
    const sink = { ...sinkOf([], 10), append: () => Promise.reject(new Error("quota")) };
    await expect(metricsRecorder(sink, onAlerts, () => {}, live)(tool, { c1: done("c1", { cpu: 99 }) }, 2000, null, null)).rejects.toThrow("quota");
    expect(onAlerts).not.toHaveBeenCalled();
  });

  it("stores nothing for a tool that is not there any more", async () => {
    const log: string[] = [];
    await metricsRecorder(sinkOf(log, 10), () => log.push("alert"), () => log.push("written"), () => new Set(["other"]))(tool, { c1: done("c1", { cpu: 99 }) }, 2000, null, null);
    expect(log).toEqual([]);
  });

  it("removes what it stored and says nothing when the tool was deleted while it was being stored", async () => {
    const log: string[] = [];
    const exists = new Set(["tool"]);
    const sink: MetricsSink = { ...sinkOf(log, 10), append: async () => (exists.delete("tool"), new Map()) };
    await metricsRecorder(sink, () => log.push("alert"), () => log.push("written"), () => exists)(tool, { c1: done("c1", { cpu: 99 }) }, 2000, null, null);
    expect(log).toEqual(["swept"]);
  });
});
