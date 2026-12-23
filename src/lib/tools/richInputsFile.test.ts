import { describe, expect, it } from "vitest";
import { importToolsFile, toolsVersionNeeded, toToolsFile } from "./toolsFile";
import { addDerived, addInput, removeDerived, removeInput, renameInExpression, updateDerived, updateInput } from "./builder";
import { missingInputs } from "./refresh";
import { newCall, newTool } from "./tools";
import type { Tool, ToolInput } from "./types";

const plain = (): Tool => ({ ...newTool("Plain"), inputs: [{ name: "id", label: "ID", kind: "text", default: "1" }, { name: "r", label: "R", kind: "dropdown", options: ["a"] }] });
const withInput = (input: ToolInput): Tool => ({ ...newTool("T"), inputs: [input] });

describe("tools file version", () => {
  it("a tool with only text and dropdown inputs still needs no newer file", () => {
    expect(toolsVersionNeeded([plain()])).toBe(1);
  });

  it("every new kind needs version 6", () => {
    for (const input of [
      { name: "n", label: "N", kind: "number" },
      { name: "d", label: "D", kind: "date" },
      { name: "r", label: "R", kind: "date-range" },
      { name: "t", label: "T", kind: "toggle" },
      { name: "s", label: "S", kind: "select-from-call", source: { callId: "c", listPath: "", labelPath: "", valuePath: "" } },
    ] as ToolInput[]) {
      expect(toolsVersionNeeded([withInput(input)])).toBe(6);
    }
  });

  it("a derived value needs version 6, and so does a compute step that calls a function", () => {
    expect(toolsVersionNeeded([{ ...plain(), derived: [{ name: "a", expr: "1" }] }])).toBe(6);
    const withCompute = (expr: string): Tool => {
      const t = plain();
      t.calls = [{ ...newCall("r", "C"), lists: [{ id: "l", name: "L", path: "", labelPath: "", choose: { kind: "none" }, transforms: [{ kind: "compute", name: "x", expr }] }] }];
      return t;
    };
    expect(toolsVersionNeeded([withCompute("price * 2")])).toBe(5);
    expect(toolsVersionNeeded([withCompute("daysAgo(1)")])).toBe(6);
  });

  it("is written and read back as a file of that version, with the kinds and derived values intact", () => {
    const tool: Tool = {
      ...newTool("T"),
      inputs: [
        { name: "n", label: "N", kind: "number", min: 1, max: 9, step: 2, default: "3" },
        { name: "r", label: "R", kind: "date-range", default: "2026-01-01/2026-01-31" },
        { name: "t", label: "T", kind: "toggle", default: "true", onText: "on", offText: "off" },
      ],
      derived: [{ name: "since", expr: "daysAgo(n)" }],
      layout: { sections: [{ id: "details", title: "Details" }], tabs: true },
      blocks: [{ id: "note", type: "note", title: "Details", fields: [], row: 0, span: 6, sectionId: "details" }],
    };
    const text = toToolsFile([tool], []);
    expect(JSON.parse(text).version).toBe(6);
    const back = importToolsFile(text, { tools: [], collections: [], environments: [] });
    expect(back.tools[0].inputs).toEqual(tool.inputs);
    expect(back.tools[0].derived).toEqual(tool.derived);
    expect(back.tools[0].layout).toEqual(tool.layout);
    expect(back.tools[0].blocks[0]).toMatchObject({ span: 6, sectionId: "details" });
    // A file of old kinds is still written as version 1.
    expect(JSON.parse(toToolsFile([plain()], [])).version).toBe(1);
  });

  it("an older file's text and dropdown inputs load unchanged", () => {
    const old = JSON.stringify({ app: "rest-runner", kind: "tools", version: 1, exportedAt: "", requests: [], tools: [{ ...plain(), id: "t1" }] });
    const { tools } = importToolsFile(old, { tools: [], collections: [], environments: [] });
    expect(tools[0].inputs).toEqual(plain().inputs);
    expect(tools[0].derived).toBeUndefined();
  });
});

describe("editing inputs", () => {
  const tool = (): Tool => {
    const t: Tool = { ...newTool("T"), inputs: [{ name: "dates", label: "Dates", kind: "date-range", default: "2026-01-01/2026-01-31" }, { name: "days", label: "Days", kind: "number", default: "7" }] };
    t.calls = [{ ...newCall("r", "C"), id: "c", mappings: { a: { input: "dates.from" }, b: { input: "dates.to", fixed: "x" }, d: { input: "days" } } }];
    t.derived = [{ name: "since", expr: 'format(dates.from, "yyyy") + days' }, { name: "later", expr: "since" }];
    t.blocks = [{ id: "b", type: "input", title: "", fields: [], row: 0, inputName: "dates" }];
    return t;
  };

  it("adds an input of a kind with a fresh name", () => {
    const { tool: t, input } = addInput(tool(), "toggle");
    expect(input).toMatchObject({ kind: "toggle", name: "input" });
    expect(addInput(t, "select-from-call").input).toMatchObject({ name: "input 2", kind: "select-from-call", source: { callId: "" } });
    const clash = addInput({ ...tool(), derived: [{ name: "input", expr: "1" }] });
    expect(clash.input.name).toBe("input 2");
  });

  it("renaming a range moves its two parts, the block, and the expressions that read it", () => {
    const t = updateInput(tool(), "dates", { name: "period" });
    expect(t.calls[0].mappings.a).toEqual({ input: "period.from" });
    expect(t.calls[0].mappings.b).toEqual({ input: "period.to", fixed: "x" });
    expect(t.blocks[0].inputName).toBe("period");
    expect(t.derived![0].expr).toBe('format(period.from, "yyyy") + days');
  });

  it("renaming does not touch text in quotes or names that only start the same", () => {
    expect(renameInExpression('format(a, "a b") + ab + a.from + a1', "a", "z")).toBe('format(z, "a b") + ab + z.from + a1');
    expect(renameInExpression("'a' + a", "a", "z")).toBe("'a' + z");
  });

  it("changing a range into another kind drops the mappings to its parts and an invalid default", () => {
    const t = updateInput(tool(), "dates", { kind: "text" });
    expect(t.inputs[0]).toEqual({ name: "dates", label: "Dates", kind: "text", default: "2026-01-01/2026-01-31" });
    expect(t.calls[0].mappings.a).toBeUndefined();
    expect(t.calls[0].mappings.b).toEqual({ fixed: "x" });
    const toDate = updateInput(tool(), "dates", { kind: "date" });
    expect(toDate.inputs[0]).toEqual({ name: "dates", label: "Dates", kind: "date" });
  });

  it("changing to a range drops a mapping that used the whole input and keeps a default that fits", () => {
    const t = tool();
    t.inputs = [{ name: "d", label: "D", kind: "text", default: "2026-01-01/2026-02-01" }];
    t.calls[0].mappings = { a: { input: "d" } };
    const r = updateInput(t, "d", { kind: "date-range" });
    expect(r.inputs[0]).toMatchObject({ kind: "date-range", default: "2026-01-01/2026-02-01" });
    expect(r.calls[0].mappings.a).toBeUndefined();
  });

  it("patches the parts of a source and the fields of a number, and clears a bound", () => {
    let t = updateInput({ ...newTool("T"), inputs: [{ name: "s", label: "S", kind: "text" }] }, "s", { kind: "select-from-call" });
    t = updateInput(t, "s", { source: { callId: "c" } });
    t = updateInput(t, "s", { source: { listPath: "$.a" } });
    expect(t.inputs[0]).toMatchObject({ source: { callId: "c", listPath: "$.a", labelPath: "", valuePath: "" } });
    let n = updateInput({ ...newTool("T"), inputs: [{ name: "n", label: "N", kind: "number", min: 1, max: 5 }] }, "n", { max: undefined });
    expect(n.inputs[0]).toEqual({ name: "n", label: "N", kind: "number", min: 1 });
    n = updateInput(n, "n", { step: 0 });
    expect(n.inputs[0]).toEqual({ name: "n", label: "N", kind: "number", min: 1 });
    expect(updateInput(n, "ghost", { label: "x" })).toBe(n);
  });

  it("removing a range removes the mappings to both parts", () => {
    const t = removeInput(tool(), "dates");
    expect(t.calls[0].mappings.a).toBeUndefined();
    expect(t.calls[0].mappings.b).toEqual({ fixed: "x" });
    expect(t.calls[0].mappings.d).toEqual({ input: "days" });
    expect(t.blocks[0].inputName).toBeUndefined();
  });

  it("adds, renames, edits and removes derived values", () => {
    let t = addDerived(tool());
    expect(t.derived).toHaveLength(3);
    expect(t.derived![2]).toEqual({ name: "value", expr: "" });
    t = updateDerived(t, 0, { name: "start" });
    expect(t.derived![0].name).toBe("start");
    expect(t.derived![1].expr).toBe("start");
    t.calls[0].mappings.z = { input: "since" };
    t = updateDerived({ ...t, calls: [{ ...t.calls[0], mappings: { z: { input: "start" } } }] }, 0, { name: "begin" });
    expect(t.calls[0].mappings.z).toEqual({ input: "begin" });
    t = updateDerived(t, 2, { expr: "today()" });
    expect(t.derived![2].expr).toBe("today()");
    const removed = removeDerived({ ...t, calls: [{ ...t.calls[0], mappings: { z: { input: "begin" }, y: { input: "begin", fixed: "f" } } }] }, 0);
    expect(removed.derived!.map((d) => d.name)).toEqual(["later", "value"]);
    expect(removed.calls[0].mappings).toEqual({ y: { fixed: "f" } });
    const none = removeDerived(removeDerived(removeDerived(t, 2), 1), 0);
    expect(none.derived).toBeUndefined();
    const same = tool();
    expect(updateDerived(same, 9, { name: "x" })).toBe(same);
  });
});

describe("refresh: inputs a lookup cannot do without", () => {
  it("names a range or switch by its input, and never an input filled from a request", () => {
    const t: Tool = {
      ...newTool("T"),
      inputs: [
        { name: "dates", label: "Dates", kind: "date-range" },
        { name: "n", label: "Count", kind: "number" },
        { name: "s", label: "Account", kind: "select-from-call", source: { callId: "c", listPath: "", labelPath: "", valuePath: "" } },
        { name: "dry", label: "Dry", kind: "toggle" },
      ],
      calls: [{ ...newCall("r", "C"), id: "c", mappings: { a: { input: "dates.from" }, b: { input: "n" }, c: { input: "s" }, d: { input: "dry" } } }],
    };
    expect(missingInputs(t, {})).toEqual(["Dates", "Count"]);
    expect(missingInputs(t, { dates: "2026-01-01/2026-01-02", n: "3" })).toEqual([]);
  });
});
