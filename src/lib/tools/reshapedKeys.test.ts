import { describe, expect, it } from "vitest";
import { listSource, readCallValue } from "./engine";
import { addTypedField, reshapedKeyIsPicked, reshapedLists, reshapedSample, toggleReshapedKey } from "./listBuilder";
import { fieldRows } from "./view";
import { newBlock, newCall, newTool } from "./tools";
import type { CallResult, ItemRule, Tool, ToolCall, ToolList, Transform } from "./types";

// F1: a Number block on a group's count. The picker has to offer what the steps made (`count`), not the response's own item keys.

const orders = [
  { id: "o1", region: "EU", status: "failed", amount: 10 },
  { id: "o2", region: "US", status: "paid", amount: 25 },
  { id: "o3", region: "EU", status: "failed", amount: 40 },
  { id: "o4", region: "US", status: "failed", amount: 5 },
];
const body = { orders, total: 80 };

const failed: Transform = { kind: "where", path: "$.status", op: "eq", value: "failed" };
const countAll: Transform = { kind: "group", by: "", aggregates: [{ name: "count", fn: "count" }] };
const byRegion: Transform = { kind: "group", by: "$.region", aggregates: [{ name: "count", fn: "count" }] };

const done = (json: unknown): CallResult => {
  const text = JSON.stringify(json);
  return { callId: "c", name: "Orders", state: "done", status: 200, response: { status: 200, statusText: "", headers: [["content-type", "application/json"]], body: text, sizeBytes: text.length, durationMs: 1 } };
};

function setup(transforms: Transform[] | undefined, choose: ItemRule = { kind: "index", index: 0 }) {
  const list: ToolList = { id: "orders", name: "Orders", path: "$.orders", labelPath: "$.id", choose, ...(transforms ? { transforms } : {}) };
  const call: ToolCall = { ...newCall("orders", "Orders"), id: "c", lists: [list] };
  const block = newBlock("number", 0, { id: "n", callId: "c" });
  const tool: Tool = { ...newTool("T"), calls: [call], blocks: [block] };
  const result = done(body);
  return { tool, call, result, src: listSource(call, result), json: body };
}
const numberBlock = (t: Tool) => t.blocks.find((b) => b.id === "n")!;

describe("the keys the Fields step offers for a list that has steps", () => {
  it("are the keys of the items after the steps, not the raw item keys", () => {
    const raw = setup(undefined);
    expect(Object.keys(raw.json.orders[0])).toEqual(["id", "region", "status", "amount"]);
    expect(reshapedSample(raw.src, "orders")).toBeUndefined();

    expect(reshapedSample(setup([failed, countAll]).src, "orders")).toEqual({ count: 3 });
    expect(Object.keys(reshapedSample(setup([failed, byRegion]).src, "orders") as object)).toEqual(["key", "count"]);
  });

  it("are listed only for lists with steps and an item left to show", () => {
    const withSteps = setup([failed, countAll]);
    expect(reshapedLists(withSteps.call, withSteps.src)).toEqual([{ list: withSteps.call.lists![0], item: { count: 3 } }]);
    const plain = setup(undefined);
    expect(reshapedLists(plain.call, plain.src)).toEqual([]);
    const nothingLeft = setup([{ kind: "where", path: "$.status", op: "eq", value: "refunded" }]);
    expect(reshapedLists(nothingLeft.call, nothingLeft.src)).toEqual([]);
  });
});

describe("picking such a key", () => {
  it("saves the list link, so the Number block reads the group's count", () => {
    const { tool, call, result, src } = setup([failed, countAll]);
    const item = reshapedSample(src, "orders");
    const next = toggleReshapedKey(tool, "n", "orders", "$.count", item);
    const field = numberBlock(next).fields[0];
    expect(field).toEqual({ path: "$.count", label: "Count", format: "number", list: { listId: "orders" } });
    expect(readCallValue(call, result, field.path, field.list)).toEqual({ ok: true, value: 3 });
    expect(fieldRows(numberBlock(next), call, result)).toEqual([{ label: "Count", value: "3" }]);
    expect(reshapedKeyIsPicked(numberBlock(next), "orders", "$.count")).toBe(true);
    expect(reshapedKeyIsPicked(numberBlock(tool), "orders", "$.count")).toBe(false);
  });

  it("without the link the same path reads nothing: the response has no count", () => {
    const { call, result } = setup([failed, countAll]);
    expect(readCallValue(call, result, "$.count")).toMatchObject({ ok: false });
  });

  it("reads a key of a list that only shows by asking for its row, as a click on a raw item does", () => {
    const { tool, src } = setup([failed, countAll], { kind: "none" });
    const next = toggleReshapedKey(tool, "n", "orders", "$.count", reshapedSample(src, "orders"));
    expect(numberBlock(next).fields[0].list).toEqual({ listId: "orders", item: { kind: "ask" } });
  });

  it("a second click takes it away, and a Number block keeps one field", () => {
    const { tool, src } = setup([failed, byRegion]);
    const item = reshapedSample(src, "orders");
    const once = toggleReshapedKey(tool, "n", "orders", "$.count", item);
    expect(numberBlock(toggleReshapedKey(once, "n", "orders", "$.count", item)).fields).toEqual([]);
    expect(numberBlock(toggleReshapedKey(once, "n", "orders", "$.key", item)).fields.map((f) => f.path)).toEqual(["$.key"]);
  });
});

describe("a path typed in the Fields step", () => {
  it("is read from the list when only the items after its steps have it", () => {
    const { tool, call, result, src, json } = setup([failed, countAll]);
    const next = addTypedField(tool, "n", src, json, "$.count");
    const field = numberBlock(next).fields[0];
    expect(field.list).toEqual({ listId: "orders" });
    expect(readCallValue(call, result, field.path, field.list)).toEqual({ ok: true, value: 3 });
  });

  it("stays a plain field when the response has it, or no list's items do", () => {
    const { tool, src, json } = setup([failed, countAll]);
    const total = numberBlock(addTypedField(tool, "n", src, json, "$.total")).fields;
    expect(total).toHaveLength(1);
    expect(total[0]).toMatchObject({ path: "$.total", label: "Total" });
    expect(total[0].list).toBeUndefined();
    expect(numberBlock(addTypedField(tool, "n", src, json, "$.nothing")).fields[0].list).toBeUndefined();
    expect(numberBlock(addTypedField(tool, "n", null, json, "$.count")).fields[0].list).toBeUndefined();
  });

  it("stays a plain field when two lists have the key, as it cannot tell which was meant", () => {
    const { tool, call, result } = setup([failed, countAll]);
    const second: ToolList = { id: "again", name: "Again", path: "$.orders", labelPath: "", choose: { kind: "index", index: 0 }, transforms: [countAll] };
    const both: ToolCall = { ...call, lists: [...call.lists!, second] };
    const two: Tool = { ...tool, calls: [both] };
    expect(numberBlock(addTypedField(two, "n", listSource(both, result), body, "$.count")).fields[0].list).toBeUndefined();
  });

  it("does nothing for a path already in the block, or an empty one", () => {
    const { tool, src, json } = setup([failed, countAll]);
    const once = addTypedField(tool, "n", src, json, "$.count");
    expect(addTypedField(once, "n", src, json, "$.count")).toEqual(once);
    expect(addTypedField(tool, "n", src, json, "  ")).toEqual(tool);
  });
});
