import { describe, expect, it } from "vitest";
import { setListTransforms } from "./listBuilder";
import { listItems, listItemsBeforeTransforms, type ListSource } from "./lists";
import { newAggregate, changeAggregateFn, changeKind, moveStep, newTransform, removeStep, replaceStep } from "./transformEdit";
import { applyTransforms, countAfter, traceTransforms, type StepTrace } from "./transforms";
import { newCall, newTool } from "./tools";
import type { Tool, ToolList, Transform } from "./types";

const items = [
  { id: "a", status: "failed", amount: 10 },
  { id: "b", status: "paid", amount: 20 },
  { id: "c", status: "failed", amount: 30 },
];

const failed: Transform = { kind: "where", path: "$.status", op: "eq", value: "failed" };
const limit1: Transform = { kind: "limit", count: 1 };
const sortDesc: Transform = { kind: "sort", path: "$.amount", dir: "desc" };

const errorOf = (t: StepTrace) => (t.status === "failed" ? t.error : null);

describe("traceTransforms", () => {
  it("says how many items each step leaves, and the items the next step reads", () => {
    const t = traceTransforms(items, [failed, sortDesc, limit1]);
    expect(t.map(countAfter)).toEqual([2, 2, 1]);
    expect(t.map(errorOf)).toEqual([null, null, null]);
    expect(t[1].items).toEqual([items[2], items[0]]);
    expect(t[2].items).toEqual([items[2]]);
  });

  it("agrees with applyTransforms", () => {
    const steps = [failed, sortDesc, limit1];
    const t = traceTransforms(items, steps);
    expect(applyTransforms(items, steps)).toEqual({ ok: true, items: t[t.length - 1].items });
  });

  it("a step that cannot run says why; later steps show no count but the ones after still get checked", () => {
    const t = traceTransforms(items, [failed, { kind: "compute", name: "x", expr: "(1" }, limit1, { kind: "limit", count: -1 }]);
    expect(t.map(countAfter)).toEqual([2, null, null, null]);
    expect(errorOf(t[1])).toMatch(/Missing \)/);
    expect(errorOf(t[2])).toBeNull();
    expect(errorOf(t[3])).toMatch(/whole number/);
    expect(t[1].items).toEqual(t[0].items);
  });

  it("no steps, no trace", () => {
    expect(traceTransforms(items, [])).toEqual([]);
  });
});

describe("editing steps", () => {
  it("a new step of each kind can run on the sample, without being filled in", () => {
    for (const kind of ["where", "sort", "limit", "group", "compute"] as const) {
      const t = traceTransforms(items, [newTransform(kind, items)]);
      expect(errorOf(t[0])).toBeNull();
    }
    expect(newTransform("where", items)).toEqual({ kind: "where", path: "$.id", op: "eq", value: "" });
    expect(newTransform("sort", [1, 2])).toEqual({ kind: "sort", path: "$", dir: "asc" });
    expect(newTransform("compute", [])).toMatchObject({ kind: "compute", expr: "$" });
  });

  it("changing the kind starts a fresh step, and keeping it keeps the step", () => {
    expect(changeKind(failed, "where", items)).toBe(failed);
    expect(changeKind(failed, "limit", items)).toEqual({ kind: "limit", count: 10 });
  });

  it("moves, replaces and removes steps without touching the others", () => {
    const steps = [failed, sortDesc, limit1];
    expect(moveStep(steps, 2, 0)).toEqual([limit1, failed, sortDesc]);
    expect(moveStep(steps, 0, 1)).toEqual([sortDesc, failed, limit1]);
    expect(moveStep(steps, 0, 3)).toEqual(steps);
    expect(moveStep(steps, -1, 0)).toEqual(steps);
    expect(moveStep(steps, 1, 1)).toEqual(steps);
    expect(replaceStep(steps, 1, limit1)).toEqual([failed, limit1, limit1]);
    expect(removeStep(steps, 1)).toEqual([failed, limit1]);
    expect(steps).toEqual([failed, sortDesc, limit1]);
  });

  it("a new number of a group gets a name no other has, and changing how it adds up keeps what fits", () => {
    expect(newAggregate([], items)).toEqual({ name: "total", fn: "sum", path: "$.id" });
    expect(newAggregate([{ name: "total", fn: "count" }, { name: "total 2", fn: "count" }], items).name).toBe("total 3");
    expect(changeAggregateFn({ name: "n", fn: "sum", path: "$.amount" }, "count", items)).toEqual({ name: "n", fn: "count", path: "$.amount" });
    expect(changeAggregateFn({ name: "n", fn: "count" }, "avg", items)).toEqual({ name: "n", fn: "avg", path: "$.id" });
  });
});

describe("a list's steps in a tool", () => {
  const list: ToolList = { id: "l", name: "Orders", path: "$.orders", labelPath: "", choose: { kind: "none" } };
  const tool: Tool = { ...newTool("T"), calls: [{ ...newCall("r", "Orders"), id: "c", lists: [list] }] };

  it("sets the steps, and takes the field off when there are none", () => {
    const withSteps = setListTransforms(tool, "c", "l", [failed]);
    expect(withSteps.calls[0].lists?.[0].transforms).toEqual([failed]);
    const cleared = setListTransforms(withSteps, "c", "l", []);
    expect("transforms" in cleared.calls[0].lists![0]).toBe(false);
    expect(setListTransforms(withSteps, "c", "other", [limit1])).toEqual(withSteps);
  });

  it("the sample before the steps is the response's own list", () => {
    const withSteps = setListTransforms(tool, "c", "l", [failed]);
    const src: ListSource = { call: withSteps.calls[0], json: { orders: items }, resolve: () => null };
    expect(listItems(src, "l")).toHaveLength(2);
    expect(listItemsBeforeTransforms(src, "l")).toEqual(items);
  });
});
