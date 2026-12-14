import { afterEach, describe, expect, it, vi } from "vitest";
import { matchRegex, runRegex } from "./regex";
import { ThreadWorker } from "./regexTestHelper";
import { evaluateCondition } from "../flows/conditions";
import { evaluateAssertionAsync } from "./assertions";
import { newAssertion } from "./suites";
import { assertionResults } from "./caseStatus";
import type { CaseResult } from "./types";

afterEach(() => vi.unstubAllGlobals());

describe("isolated regex", () => {
  it("evaluates normal and invalid patterns and recovers after a timeout", async () => {
    vi.stubGlobal("Worker", ThreadWorker);
    expect(await matchRegex("^abc-\\d+$", "abc-123")).toBe(true);
    expect(await matchRegex("[", "x")).toMatch(/not a valid/);
    let heartbeat = false;
    setTimeout(() => { heartbeat = true; }, 10);
    expect(await matchRegex("^(a+)+$", "a".repeat(30000) + "!")).toMatch(/timed out/);
    expect(heartbeat).toBe(true);
    expect(await matchRegex("^ok$", "ok")).toBe(true);
  });
  it("handles cancellation and worker startup failure", async () => {
    vi.stubGlobal("Worker", ThreadWorker);
    const controller = new AbortController();
    const pending = matchRegex("^(a+)+$", "a".repeat(30000) + "!", controller.signal);
    controller.abort();
    expect(await pending).toMatch(/cancelled/);
    vi.stubGlobal("Worker", class { constructor() { throw Error(); } });
    expect(await matchRegex("a", "a")).toMatch(/could not start/);
  });
  it("protects assertion and flow conditions", async () => {
    vi.stubGlobal("Worker", ThreadWorker);
    const response = { status: 200, statusText: "OK", headers: [], body: "abc-123", sizeBytes: 7, durationMs: 1 };
    expect((await evaluateAssertionAsync(newAssertion({ source: "body", op: "matches", expected: "^abc-\\d+$" }), response)).passed).toBe(true);
    expect((await evaluateCondition({ source: "variable", property: "x", op: "matches", expected: "^ok$" }, { vars: { x: "ok" }, lastResult: null, lastResponse: null })).passed).toBe(true);
    const assertion = newAssertion({ source: "body", op: "matches", expected: "^abc" });
    const result = { vars: {}, outcome: { ok: true, response } } as unknown as CaseResult;
    expect((await assertionResults([assertion], result)).get(assertion.id)?.passed).toBe(true);
    const failed = await evaluateCondition({ source: "variable", property: "x", op: "matches", expected: "[" }, { vars: { x: "ok" }, lastResult: null, lastResponse: null });
    expect(failed.passed).toBe(false);
    expect(failed.message).toMatch(/not a valid/);
  });
});

describe("runRegex", () => {
  it("gives the first match, its first capture group when it has one, and an empty text for a group that did not take part", async () => {
    vi.stubGlobal("Worker", ThreadWorker);
    expect(await runRegex("Order (\\d+) shipped", "Order 4417 shipped")).toEqual({ kind: "matched", text: "4417" });
    expect(await runRegex("\\d{4}", "Order 4417 shipped")).toEqual({ kind: "matched", text: "4417" });
    expect(await runRegex("Order (x)?\\d+", "Order 4417")).toEqual({ kind: "matched", text: "" });
    expect(await runRegex("^Refund", "Order 4417")).toEqual({ kind: "none" });
  });

  it("takes flags, and says what is wrong with a pattern that is not one", async () => {
    vi.stubGlobal("Worker", ThreadWorker);
    expect(await runRegex("^Total: (\\d+)$", "Name: Ada\nTotal: 42\n")).toEqual({ kind: "none" });
    expect(await runRegex("^Total: (\\d+)$", "Name: Ada\nTotal: 42\n", { flags: "m" })).toEqual({ kind: "matched", text: "42" });
    expect(await runRegex("Order (\\d+", "x")).toMatchObject({ kind: "invalid", message: expect.stringMatching(/Unterminated group/) });
  });

  it("stops a pattern that backtracks past the time limit, without blocking the caller", async () => {
    vi.stubGlobal("Worker", ThreadWorker);
    let beats = 0;
    const beat = setInterval(() => { beats += 1; }, 20);
    const started = performance.now();
    const line = "Order 12345 shipped to the customer today for sure!";
    expect(await runRegex("^(\\w+\\s?)+$", line, { flags: "m", timeoutMs: 200 })).toEqual({ kind: "stopped", why: "timeout" });
    clearInterval(beat);
    expect(performance.now() - started).toBeLessThan(1500);
    expect(beats).toBeGreaterThanOrEqual(5);
  });

  it("refuses a pattern or input over the cap without starting a worker", async () => {
    vi.stubGlobal("Worker", class { constructor() { throw Error("started"); } });
    expect(await runRegex("a", "x".repeat(4 * 1024 * 1024 + 1))).toEqual({ kind: "stopped", why: "too-large" });
    expect(await runRegex("a".repeat(4097), "a")).toEqual({ kind: "stopped", why: "too-large" });
    expect(await runRegex("a", "a")).toEqual({ kind: "stopped", why: "no-worker" });
  });
});
