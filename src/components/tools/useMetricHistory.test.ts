import { describe, expect, it } from "vitest";
import { historyFor } from "./useMetricHistory";

const read = { toolId: "t1", metricKey: "k1", points: [{ toolId: "t1", metricKey: "k1", at: 1, value: 2 }] };

describe("historyFor", () => {
  it("gives the readings only for the tool and key they were read for, so a changed key or tool shows nothing of the old series", () => {
    expect(historyFor(read, "t1", "k1")).toBe(read.points);
    expect(historyFor(read, "t1", "k2")).toBeNull();
    expect(historyFor(read, "t2", "k1")).toBeNull();
    expect(historyFor(read, "t1", null)).toBeNull();
    expect(historyFor(null, "t1", "k1")).toBeNull();
  });
});
