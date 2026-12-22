import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const source = readFileSync("src/components/flows/FlowsApp.tsx", "utf8");
/** The effect that runs on the timer, from its start to the end of its interval. */
const scheduler = source.slice(source.indexOf("const tick = () =>"), source.indexOf("clearInterval(t)"));

describe("scheduled runs", () => {
  it("start the run directly: the timer never asks and never waits for an answer", () => {
    expect(scheduler).toContain("runRef.current(f, flowRunEnvironment(");
    expect(scheduler).not.toMatch(/confirm|startOrAsk|askBeforeProduction/i);
  });
});
