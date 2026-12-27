import { describe, expect, it } from "vitest";
import { answerSetup, callsSetup, sameSetup } from "./setup";
import type { Tool } from "./types";

const tool: Pick<Tool, "calls" | "inputs" | "derived"> = {
  inputs: [
    { name: "id", label: "Item ID", kind: "text", default: "7" },
    { name: "note", label: "Note", kind: "text" },
  ],
  calls: [
    { id: "read", name: "Read item", requestId: "r1", mappings: { id: { input: "id" } }, write: false },
    { id: "write", name: "Add note", requestId: "r2", mappings: { note: { input: "note" } }, write: true },
  ],
};
const [read, write] = tool.calls;
const base = answerSetup(tool, {}, null);
const same = (next: typeof tool, typed: Record<string, string> = {}, env: string | null = null) => sameSetup(base, answerSetup(next, typed, env));

describe("answer setup", () => {
  it("ignores names, labels and an Action's call and input", () => {
    const renamed = { ...tool, inputs: tool.inputs.map((i) => ({ ...i, label: "Other" })), calls: [{ ...read, name: "Other" }, { ...write, requestId: "r3" }] };
    expect(same(renamed)).toBe(true);
    expect(same(tool, { note: "typed for the Action", id: "7" })).toBe(true);
  });

  it("changes with what is sent: the request, mapping, write switch, pick, list rule, value and environment", () => {
    const reading = (patch: object) => ({ ...tool, calls: [{ ...read, ...patch }, write] });
    expect(same(reading({ requestId: "r9" }))).toBe(false);
    expect(same(reading({ mappings: { id: { fixed: "8" } } }))).toBe(false);
    expect(same(reading({ write: true }))).toBe(false);
    expect(same(reading({ pickRow: { listPath: "$.items", labelPath: "name" } }))).toBe(false);
    expect(same(reading({ lists: [{ id: "l", name: "Items", path: "$.items", labelPath: "", choose: { kind: "ask" } }] }))).toBe(false);
    expect(same(tool, { id: "8" })).toBe(false);
    expect(same(tool, {}, "test")).toBe(false);
  });

  it("keeps the answers when a list only draws a table", () => {
    const listed = { ...tool, calls: [{ ...read, lists: [{ id: "l", name: "Items", path: "$.items", labelPath: "name", choose: { kind: "none" as const } }] }, write] };
    expect(callsSetup(listed)).toBe(callsSetup(tool));
  });

  it("holds no fixed or typed text", () => {
    const fixed = { ...tool, calls: [{ ...read, mappings: { id: { fixed: "synthetic-fixed-value" } } }] };
    expect(JSON.stringify(answerSetup(fixed, { id: "synthetic-typed-value" }, null))).not.toContain("synthetic");
  });
});
