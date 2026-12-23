import { describe, expect, it, vi } from "vitest";
import { METRICS_DB, METRICS_DB_VERSION, notifyMetrics, seriesFor, subscribeMetrics } from "./metricsStore";
import type { MetricPoint } from "./types";

const p = (at: number, value = at): MetricPoint => ({ toolId: "t", metricKey: "k", at, value });

describe("seriesFor", () => {
  it("reads one value's readings, oldest first, cut to the range", async () => {
    const read = vi.fn(async () => [p(30), p(10), p(20), p(40)]);
    expect((await seriesFor("t", "k", { since: 15, last: 2 }, read)).map((x) => x.at)).toEqual([30, 40]);
    expect(read).toHaveBeenCalledWith("t", "k");
  });

  it("with no range gives every reading", async () => {
    expect(await seriesFor("t", "k", undefined, async () => [p(2), p(1)])).toEqual([p(1), p(2)]);
  });

  it("gives an empty series when the database cannot be read", async () => {
    expect(await seriesFor("t", "k", {}, () => Promise.reject(new Error("blocked")))).toEqual([]);
  });

  it("gives an empty series for a value with no readings", async () => {
    expect(await seriesFor("t", "nope", {}, async () => [])).toEqual([]);
  });
});

describe("telling blocks about new readings", () => {
  it("calls every subscriber with the tool, until it stops", () => {
    const a = vi.fn();
    const b = vi.fn();
    const stopA = subscribeMetrics(a);
    subscribeMetrics(b);
    notifyMetrics("t1");
    stopA();
    notifyMetrics("t2");
    expect(a.mock.calls).toEqual([["t1"]]);
    expect(b.mock.calls).toEqual([["t1"], ["t2"]]);
  });
});

describe("the database", () => {
  it("is a database of its own, at the version that keeps environments apart", () => {
    expect(METRICS_DB).toBe("rest-runner-tool-metrics");
    expect(METRICS_DB_VERSION).toBe(2);
  });
});
