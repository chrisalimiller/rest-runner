import { describe, expect, it } from "vitest";
import { newFlow } from "./flows";
import { switcherItems, switcherTarget } from "./switcher";
import type { FlowRunSummary } from "./types";

const flow = { ...newFlow(), id: "a", name: "" };
const run = { id: "r:1", flowId: "a", flowName: "Nightly", startedAt: new Date().toISOString(), end: "failed" } as FlowRunSummary;

describe("switcherItems", () => {
  it("lists flows, then runs, each with an id that says which it is", () => {
    const items = switcherItems([flow], [run]);
    expect(items.map((i) => i.name)).toEqual(["(unnamed)", "Run: Nightly"]);
    expect(items.map((i) => switcherTarget(i.id))).toEqual([
      { kind: "flow", id: "a" },
      { kind: "run", id: "r:1" },
    ]);
    expect(items[1].detail).toMatch(/^✕ /);
  });
});
