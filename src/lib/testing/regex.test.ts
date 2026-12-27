import { afterEach, describe, expect, it, vi } from "vitest";
import { matchRegex, runRegex } from "./regex";
import { ThreadWorker } from "./regexTestHelper";
import { evaluateCondition } from "../flows/conditions";
import { evaluateAssertionAsync } from "./assertions";
import { newAssertion } from "./suites";
import { assertionResults } from "./caseStatus";
import type { CaseResult } from "./types";

afterEach(() => vi.unstubAllGlobals());

const realTimeout = setTimeout;
/** A thread can need longer to start than the app's limit of 250 ms on a busy computer. For answers, not for limits: the limit is far away. */
const patient = () => vi.stubGlobal("setTimeout", (run: () => void) => realTimeout(run, 20_000));
const withLimits = () => vi.stubGlobal("setTimeout", realTimeout);

describe("isolated regex", { timeout: 30_000 }, () => {
  it("evaluates normal and invalid patterns and recovers after a timeout", async () => {
    vi.stubGlobal("Worker", ThreadWorker);
    patient();
    expect(await matchRegex("^abc-\\d+$", "abc-123")).toBe(true);
    expect(await matchRegex("[", "x")).toMatch(/not a valid/);
    withLimits();
    let heartbeat = false;
    setTimeout(() => { heartbeat = true; }, 10);
    expect(await matchRegex("^(a+)+$", "a".repeat(30000) + "!")).toMatch(/timed out/);
    expect(heartbeat).toBe(true);
    patient();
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
    patient();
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

describe("runRegex", { timeout: 30_000 }, () => {
  it("gives the first match, its first capture group when it has one, and an empty text for a group that did not take part", async () => {
    vi.stubGlobal("Worker", ThreadWorker);
    patient();
    expect(await runRegex("Order (\\d+) shipped", "Order 4417 shipped")).toEqual({ kind: "matched", text: "4417" });
    expect(await runRegex("\\d{4}", "Order 4417 shipped")).toEqual({ kind: "matched", text: "4417" });
    expect(await runRegex("Order (x)?\\d+", "Order 4417")).toEqual({ kind: "matched", text: "" });
    expect(await runRegex("^Refund", "Order 4417")).toEqual({ kind: "none" });
  });

  it("takes flags, and says what is wrong with a pattern that is not one", async () => {
    vi.stubGlobal("Worker", ThreadWorker);
    patient();
    expect(await runRegex("^Total: (\\d+)$", "Name: Ada\nTotal: 42\n")).toEqual({ kind: "none" });
    expect(await runRegex("^Total: (\\d+)$", "Name: Ada\nTotal: 42\n", { flags: "m" })).toEqual({ kind: "matched", text: "42" });
    expect(await runRegex("Order (\\d+", "x")).toMatchObject({ kind: "invalid", message: expect.stringMatching(/Unterminated group/) });
  });

  it("stops a pattern that backtracks past the time limit, without blocking the caller", async () => {
    vi.stubGlobal("Worker", ThreadWorker);
    const limits = vi.fn(realTimeout);
    vi.stubGlobal("setTimeout", limits);
    // Turns of the caller's own loop. None would come while the pattern ran on it, and a busy computer still gives them.
    let turns = 0;
    let going = true;
    const turn = () => { turns += 1; if (going) setImmediate(turn); };
    setImmediate(turn);
    const line = "Order 12345 shipped to the customer today for sure!";
    expect(await runRegex("^(\\w+\\s?)+$", line, { flags: "m", timeoutMs: 200 })).toEqual({ kind: "stopped", why: "timeout" });
    going = false;
    // Without the limit this pattern does not end within the time of the test.
    expect(limits.mock.calls.map(([, ms]) => ms)).toEqual([200]);
    expect(turns).toBeGreaterThanOrEqual(5);
  });

  it("refuses a pattern or input over the cap without starting a worker", async () => {
    vi.stubGlobal("Worker", class { constructor() { throw Error("started"); } });
    expect(await runRegex("a", "x".repeat(4 * 1024 * 1024 + 1))).toEqual({ kind: "stopped", why: "too-large" });
    expect(await runRegex("a".repeat(4097), "a")).toEqual({ kind: "stopped", why: "too-large" });
    expect(await runRegex("a", "a")).toEqual({ kind: "stopped", why: "no-worker" });
  });
});
