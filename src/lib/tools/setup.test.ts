import { describe, expect, it } from "vitest";
import { answerSetup, callsSetup, sameSetup } from "./setup";
import { cleanTools, newTool } from "./tools";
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

  it("keeps the answers when only an Action, or nothing yet, reads the input or derived value", () => {
    const more = { ...tool, inputs: [...tool.inputs, { name: "why", label: "Why", kind: "text" as const }] };
    expect(same(more, { why: "typed" })).toBe(true);
    expect(same({ ...more, inputs: [...more.inputs].reverse() })).toBe(true);
    const derived = { ...more, derived: [{ name: "loud", expr: "why" }], calls: [read, { ...write, mappings: { note: { input: "loud" } } }] };
    expect(same(derived, { why: "typed" })).toBe(true);
  });

  it("follows an input through derived values, the parts of a range and the rule of a list", () => {
    const setup = (call: object, more: object = {}, typed: Record<string, string> = {}) => answerSetup({ ...tool, ...more, calls: [{ ...read, ...call }] }, typed, null);
    const derived = { derived: [{ name: "a", expr: "b" }, { name: "b", expr: "note" }] };
    expect(setup({ mappings: { id: { input: "a" } } }, derived, { note: "x" }).values).not.toBe(setup({ mappings: { id: { input: "a" } } }, derived).values);
    const range = { inputs: [{ name: "days", label: "Days", kind: "date-range" as const }] };
    expect(setup({ mappings: { id: { input: "days.from" } } }, range, { days: "2026-12-01..2026-12-02" }).values).not.toBe(setup({ mappings: { id: { input: "days.from" } } }, range).values);
    const lists = [{ id: "l", name: "Items", path: "$.items", labelPath: "", choose: { kind: "where" as const, field: "$.a", op: "eq" as const, value: { input: "note" } } }];
    expect(setup({ lists }, {}, { note: "x" }).values).not.toBe(setup({ lists }).values);
  });

  it("is the same after a restart, also with paging that is not filled in", () => {
    const list = { id: "l", name: "Items", path: "$.items", labelPath: "", choose: { kind: "ask" as const } };
    const paging = { kind: "cursor" as const, cursorPath: "", param: "", itemsPath: "$.items" };
    for (const extra of [{}, { lists: [] }, { lists: [list] }, { pickRow: { listPath: "$.items", labelPath: "" } }, { paginate: paging }, { paginate: { ...paging, cursorPath: "$.next", param: "after" } }]) {
      const made = { ...newTool(), ...tool, calls: [{ ...read, ...extra }] };
      expect(callsSetup(cleanTools(JSON.parse(JSON.stringify([made])))[0])).toBe(callsSetup(made));
    }
  });

  it("holds no fixed or typed text", () => {
    const fixed = { ...tool, calls: [{ ...read, mappings: { id: { fixed: "synthetic-fixed-value" } } }] };
    expect(JSON.stringify(answerSetup(fixed, { id: "synthetic-typed-value" }, null))).not.toContain("synthetic");
  });
});
