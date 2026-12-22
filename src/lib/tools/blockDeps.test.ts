import { describe, expect, it } from "vitest";
import { blockDeps, depsEqual } from "./blockDeps";
import { sampleTool } from "./sample";
import type { SessionState } from "./session";
import type { CallResult, ToolBlock } from "./types";

const tool = sampleTool();
const block = (id: string) => tool.blocks.find((b) => b.id === id)!;

function done(callId: string, body: unknown): CallResult {
  const text = JSON.stringify(body);
  return { callId, name: callId, state: "done", status: 200, durationMs: 5, response: { status: 200, statusText: "OK", headers: [], body: text, sizeBytes: text.length, durationMs: 5 } };
}

function stateOf(extra: Partial<SessionState> = {}): SessionState {
  return { inputs: {}, results: {}, sending: [], writes: {}, writing: [], running: false, startedAt: null, viewing: null, recordId: null, answersFrom: null, lateAction: null, pending: [], error: null, stopped: false, loaded: true, refreshing: false, ranAt: null, refreshFailed: [], stamps: {}, recording: false, releasedFrom: null, answersLost: false, ...extra };
}

/** What the session does when one call's answer lands: a new results object, the other answers kept by reference. */
function land(s: SessionState, r: CallResult): SessionState {
  return { ...s, results: { ...s.results, [r.callId]: r }, stamps: { ...s.stamps, [r.callId]: { at: 1, inputs: {} } }, sending: s.sending.filter((id) => id !== r.callId) };
}

const same = (b: ToolBlock, a: SessionState, c: SessionState) => depsEqual(blockDeps(b, tool, a), blockDeps(b, tool, c));

describe("blockDeps", () => {
  const before = land(stateOf({ running: true, sending: ["c-devices"] }), done("c-invoices", [{ number: "I-1" }]));

  it("leaves a table alone when another call's answer lands", () => {
    const after = land(before, done("c-devices", [{ model: "X" }]));
    expect(same(block("b-invoices"), before, after)).toBe(true);
    expect(same(block("b-subscriber"), before, after)).toBe(true);
    expect(same(block("b-note"), before, after)).toBe(true);
  });

  it("changes for the block's own call: its answer, its sending flag and its stamp", () => {
    const after = land(before, done("c-devices", [{ model: "X" }]));
    expect(same(block("b-devices"), before, after)).toBe(false);
    expect(same(block("b-invoices"), before, { ...before, sending: ["c-invoices"] })).toBe(false);
    expect(same(block("b-invoices"), before, { ...before, stamps: { ...before.stamps, "c-invoices": { at: 2, inputs: {} } } })).toBe(false);
  });

  it("changes every data block when the lookup's phase changes, or a pick opens", () => {
    for (const id of ["b-invoices", "b-subscriber", "b-balance", "b-json"]) {
      expect(same(block(id), before, { ...before, running: false })).toBe(false);
      expect(same(block(id), before, { ...before, refreshing: true })).toBe(false);
      expect(same(block(id), before, { ...before, viewing: {} as never })).toBe(false);
      expect(same(block(id), before, { ...before, pending: [{ callId: "c-devices", rows: [] }] })).toBe(false);
    }
  });

  it("changes a table when a call that fills one of its columns per item answers", () => {
    const perItem: ToolBlock = { ...block("b-devices"), fields: [...block("b-devices").fields, { path: "$.state", label: "State", format: "text", callId: "c-plan" }] };
    expect(same(perItem, before, land(before, done("c-plan", { state: "ok" })))).toBe(false);
    expect(same(perItem, before, land(before, done("c-usage", {})))).toBe(true);
  });

  it("an input block reads the inputs and every answer; an action its own write", () => {
    expect(same(block("b-input"), before, { ...before, inputs: { subscriberId: "1" } })).toBe(false);
    expect(same(block("b-input"), before, land(before, done("c-plan", {})))).toBe(false);
    expect(same(block("b-suspend"), before, land(before, done("c-plan", {})))).toBe(true);
    expect(same(block("b-suspend"), before, { ...before, writing: ["c-suspend"] })).toBe(false);
    expect(same(block("b-suspend"), before, { ...before, writes: { "c-suspend": done("c-suspend", {}) } })).toBe(false);
  });

  it("a chart of a call reads every answer; a block of an unknown type is never skipped", () => {
    const chart: ToolBlock = { ...block("b-invoices"), id: "b-chart", type: "chart" };
    expect(same(chart, before, land(before, done("c-plan", {})))).toBe(false);
    const unknown = { ...block("b-note"), type: "future" } as unknown as ToolBlock;
    expect(same(unknown, before, { ...before })).toBe(false);
    expect(same(unknown, before, before)).toBe(true);
  });
});
