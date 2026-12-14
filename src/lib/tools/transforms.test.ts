import { describe, expect, it } from "vitest";
import { applyTransforms, cleanTransforms, expressionError, parseTransform, transformError } from "./transforms";
import type { Transform } from "./types";

const orders = [
  { id: 1, region: "EU", status: "failed", amount: 10, customer: { name: "Ada" }, tags: ["a"] },
  { id: 2, region: "US", status: "paid", amount: 25.5, customer: { name: "Bob" } },
  { id: 3, region: "EU", status: "paid", amount: "40", customer: { name: "Cy" } },
  { id: 4, region: "US", status: "failed", amount: 5, customer: {} },
  { id: 5, region: "EU", status: "failed", amount: null, customer: { name: "Eve" } },
];

function run(steps: Transform[], items: unknown[] = orders): unknown[] {
  const r = applyTransforms(items, steps);
  if (!r.ok) throw new Error(`step failed: ${JSON.stringify(r.reason)}`);
  return r.items;
}
const ids = (items: unknown[]) => items.map((i) => (i as { id: number }).id);

describe("where", () => {
  const where = (path: string, op: Extract<Transform, { kind: "where" }>["op"], value = ""): Transform => ({ kind: "where", path, op, value });

  it("eq and ne compare text, and numbers by value", () => {
    expect(ids(run([where("$.status", "eq", "failed")]))).toEqual([1, 4, 5]);
    expect(ids(run([where("$.status", "ne", "failed")]))).toEqual([2, 3]);
    expect(ids(run([where("$.amount", "eq", "40.0")]))).toEqual([3]);
  });

  it("an empty value means nothing there: eq keeps the items without one, ne the items with one", () => {
    expect(ids(run([where("$.customer.name", "eq", "")]))).toEqual([4]);
    expect(ids(run([where("$.customer.name", "ne", "")]))).toEqual([1, 2, 3, 5]);
  });

  it("compares numbers as numbers (text amounts too), and never matches an item with no value", () => {
    expect(ids(run([where("$.amount", "gt", "9")]))).toEqual([1, 2, 3]);
    expect(ids(run([where("$.amount", "gte", "10")]))).toEqual([1, 2, 3]);
    expect(ids(run([where("$.amount", "lt", "10")]))).toEqual([4]);
    expect(ids(run([where("$.amount", "lte", "10")]))).toEqual([1, 4]);
  });

  it("compares non-numbers as text, so ISO dates order", () => {
    const rows = [{ id: 1, at: "2026-01-02" }, { id: 2, at: "2026-03-01" }, { id: 3 }];
    expect(ids(run([where("$.at", "gte", "2026-02-01")], rows))).toEqual([2]);
    expect(ids(run([where("$.at", "lt", "2026-02-01")], rows))).toEqual([1]);
  });

  it("contains ignores case, and exists keeps items that have a value", () => {
    expect(ids(run([where("$.customer.name", "contains", "A")]))).toEqual([1]);
    expect(ids(run([where("$.region", "contains", "us")]))).toEqual([2, 4]);
    expect(ids(run([where("$.customer.name", "exists")]))).toEqual([1, 2, 3, 5]);
    expect(ids(run([where("$.amount", "exists")]))).toEqual([1, 2, 3, 4]);
  });

  it("reads the item itself with an empty path or $", () => {
    expect(run([where("$", "gt", "2")], [1, 2, 3, 4])).toEqual([3, 4]);
    expect(run([where("", "contains", "b")], ["ab", "cd", "bb"])).toEqual(["ab", "bb"]);
  });

  it("does not change the list it was given", () => {
    const before = JSON.stringify(orders);
    run([where("$.status", "eq", "paid")]);
    expect(JSON.stringify(orders)).toBe(before);
  });
});

describe("sort", () => {
  it("orders numbers by value, ascending and descending, stably", () => {
    expect(ids(run([{ kind: "sort", path: "$.amount", dir: "asc" }]))).toEqual([4, 1, 2, 3, 5]);
    expect(ids(run([{ kind: "sort", path: "$.amount", dir: "desc" }]))).toEqual([3, 2, 1, 4, 5]);
    expect(ids(run([{ kind: "sort", path: "$.region", dir: "asc" }]))).toEqual([1, 3, 5, 2, 4]);
  });

  it("puts items with no value last, whichever way it sorts", () => {
    expect(ids(run([{ kind: "sort", path: "$.customer.name", dir: "asc" }]))).toEqual([1, 2, 3, 5, 4]);
    expect(ids(run([{ kind: "sort", path: "$.customer.name", dir: "desc" }]))).toEqual([5, 3, 2, 1, 4]);
  });

  it("sorts text without regard to case and numbers inside text by value", () => {
    const rows = [{ n: "item10" }, { n: "Item2" }, { n: "item1" }];
    expect(run([{ kind: "sort", path: "$.n", dir: "asc" }], rows)).toEqual([{ n: "item1" }, { n: "Item2" }, { n: "item10" }]);
  });
});

describe("limit", () => {
  it("keeps the first items", () => {
    expect(ids(run([{ kind: "limit", count: 2 }]))).toEqual([1, 2]);
    expect(run([{ kind: "limit", count: 0 }])).toEqual([]);
    expect(ids(run([{ kind: "limit", count: 99 }]))).toEqual([1, 2, 3, 4, 5]);
  });
});

describe("group", () => {
  it("makes one item per value with the numbers worked out, in the order the values first appear", () => {
    const out = run([
      {
        kind: "group",
        by: "$.region",
        aggregates: [
          { name: "orders", fn: "count" },
          { name: "total", fn: "sum", path: "$.amount" },
          { name: "average", fn: "avg", path: "$.amount" },
          { name: "smallest", fn: "min", path: "$.amount" },
          { name: "largest", fn: "max", path: "$.amount" },
          { name: "withName", fn: "count", path: "$.customer.name" },
        ],
      },
    ]);
    expect(out).toEqual([
      { key: "EU", orders: 3, total: 50, average: 25, smallest: 10, largest: 40, withName: 3 },
      { key: "US", orders: 2, total: 30.5, average: 15.25, smallest: 5, largest: 25.5, withName: 1 },
    ]);
  });

  it("leaves out a number that has nothing to work from", () => {
    const out = run([{ kind: "group", by: "$.id", aggregates: [{ name: "avg", fn: "avg", path: "$.nope" }, { name: "sum", fn: "sum", path: "$.nope" }] }], [{ id: 1 }]);
    expect(out).toEqual([{ key: 1, sum: 0 }]);
  });

  it("finds the smallest and largest of more numbers than a call can spread", () => {
    const items = Array.from({ length: 200_000 }, (_, i) => ({ v: (i * 7919) % 200_003 - 5 }));
    const out = run([{ kind: "group", by: "", aggregates: [{ name: "lo", fn: "min", path: "v" }, { name: "hi", fn: "max", path: "v" }] }], items);
    expect(out).toEqual([{ lo: -5, hi: 200_002 - 5 }]);
  });

  it("groups items with no value together under a null key", () => {
    const out = run([{ kind: "group", by: "$.customer.name", aggregates: [{ name: "n", fn: "count" }] }], orders.slice(2));
    expect(out).toEqual([{ key: "Cy", n: 1 }, { key: null, n: 1 }, { key: "Eve", n: 1 }]);
  });

  it("with no `by` makes one item of every item, even of none, so a number block can read it", () => {
    const step: Transform = { kind: "group", by: "", aggregates: [{ name: "failed", fn: "count" }, { name: "sum", fn: "sum", path: "$.amount" }] };
    expect(run([{ kind: "where", path: "$.status", op: "eq", value: "failed" }, step])).toEqual([{ failed: 3, sum: 15 }]);
    expect(run([{ kind: "where", path: "$.status", op: "eq", value: "nothing" }, step])).toEqual([{ failed: 0, sum: 0 }]);
  });

  it("a name that cannot be a key does not let the key be overwritten, and __proto__ is just a name", () => {
    expect(transformError({ kind: "group", by: "$.region", aggregates: [{ name: "key", fn: "count" }] })).toMatch(/key/);
    expect(transformError({ kind: "group", by: "", aggregates: [{ name: "key", fn: "count" }] })).toBeNull();
    const out = run([{ kind: "group", by: "", aggregates: [{ name: "__proto__", fn: "count" }] }]);
    expect(Object.keys(out[0] as object)).toEqual(["__proto__"]);
  });

  it("steps after a group read the group's fields", () => {
    const out = run([
      { kind: "group", by: "$.region", aggregates: [{ name: "total", fn: "sum", path: "$.amount" }] },
      { kind: "sort", path: "$.total", dir: "desc" },
      { kind: "limit", count: 1 },
    ]);
    expect(out).toEqual([{ key: "EU", total: 50 }]);
  });
});

describe("compute", () => {
  const compute = (expr: string, name = "x"): Transform => ({ kind: "compute", name, expr });
  const first = (expr: string, item: unknown) => (run([compute(expr)], [item])[0] as Record<string, unknown>).x;

  it("does arithmetic with the usual order, brackets and a minus sign", () => {
    expect(first("1 + 2 * 3", {})).toBe(7);
    expect(first("(1 + 2) * 3", {})).toBe(9);
    expect(first("-$.a + 10", { a: 4 })).toBe(6);
    expect(first("10 - 4 - 3", {})).toBe(3);
    expect(first("$.price * $.qty", { price: 2.5, qty: 4 })).toBe(10);
    expect(first("$.a / $.b", { a: 1, b: 4 })).toBe(0.25);
  });

  it("does not show binary rounding noise", () => {
    expect(first("0.1 + 0.2", {})).toBe(0.3);
  });

  it("reads fields with or without $, nested and indexed, and brackets for odd names", () => {
    expect(first("amount + 1", { amount: 1 })).toBe(2);
    expect(first("$.a.b[1] * 2", { a: { b: [1, 5] } })).toBe(10);
    expect(first('$["first-name"] + "!"', { "first-name": "Ada" })).toBe("Ada!");
    expect(first("$.items.length * 2", { items: [1, 2, 3] })).toBe(6);
  });

  it("joins text with +, in either quote, and adds when both sides are numbers", () => {
    expect(first(`$.first + " " + '$.last'`, { first: "Ada", last: "Lovelace" })).toBe("Ada $.last");
    expect(first(`$.first + " " + $.last`, { first: "Ada", last: "Lovelace" })).toBe("Ada Lovelace");
    expect(first(`"#" + $.id`, { id: 7 })).toBe("#7");
    expect(first(`"say \\"hi\\""`, {})).toBe('say "hi"');
  });

  it("reads numbers written as text in arithmetic other than +", () => {
    expect(first("$.a * 2", { a: "21" })).toBe(42);
    expect(first("$.a - 1", { a: " 3 " })).toBe(2);
  });

  it("leaves the field out when a value is missing, not a number or divided by zero", () => {
    expect(run([compute("$.a * 2")], [{ a: "x" }, { a: null }, {}, { a: 2 }])).toEqual([{ a: "x" }, { a: null }, {}, { a: 2, x: 4 }]);
    expect(first("1 / 0", {})).toBeUndefined();
    expect(first(`"Hi " + $.name`, {})).toBeUndefined();
  });

  it("replaces a field the item already has, and removes it when the new value is missing", () => {
    expect(run([compute("$.a * 1 + 1", "a")], [{ a: 1 }, { a: "z" }])).toEqual([{ a: 2 }, {}]);
  });

  it("leaves an item that is not an object as it is", () => {
    expect(run([compute("1")], [5, "s", [1], null, { a: 1 }])).toEqual([5, "s", [1], null, { a: 1, x: 1 }]);
  });

  it("the new field can be filtered, sorted and grouped by later steps", () => {
    const out = run([
      compute("$.amount * 2", "double"),
      { kind: "where", path: "$.double", op: "gt", value: "30" },
      { kind: "sort", path: "$.double", dir: "desc" },
    ]);
    expect(ids(out)).toEqual([3, 2]);
  });
});

describe("bad steps are reasons, never throws", () => {
  it.each([
    ["an empty expression", ""],
    ["a missing bracket", "(1 + 2"],
    ["an extra bracket", "1 + 2)"],
    ["a dangling operator", "1 +"],
    ["a doubled operator", "1 * * 2"],
    ["an unknown character", "1 # 2"],
    ["text that is not closed", '"abc'],
    ["a field path with a missing ]", "$.a[0"],
    ["a wildcard", "$.a[*].b"],
    ["a function call", "sum($.a)"],
    ["a number glued to a name", "2x"],
    ["two values in a row", "1 2"],
    ["code", "constructor.constructor('return 1')()"],
  ])("%s", (_name, expr) => {
    expect(expressionError(expr)).toEqual(expect.any(String));
    const r = applyTransforms(orders, [{ kind: "compute", name: "x", expr }]);
    expect(r.ok).toBe(false);
  });

  it("names the step and what is wrong", () => {
    const r = applyTransforms(orders, [{ kind: "limit", count: 2 }, { kind: "compute", name: "x", expr: "(1" }]);
    expect(r).toEqual({ ok: false, reason: { kind: "bad-transform", message: expect.stringMatching(/^Step 2 \(compute\): Missing \)/) } });
  });

  it("deeply nested brackets are an error, not a stack overflow", () => {
    expect(expressionError("(".repeat(100) + "1" + ")".repeat(100))).toMatch(/nest/);
    expect(expressionError("-".repeat(400) + "1")).toEqual(expect.any(String));
    expect(expressionError("1+".repeat(400) + "1")).toMatch(/longer/);
  });

  it("an expression cannot reach anything but the item's fields", () => {
    const r = run([{ kind: "compute", name: "x", expr: "$.constructor + $.__proto__" }], [{ a: 1 }]);
    expect(r).toEqual([{ a: 1 }]);
  });

  it("a path that cannot be read stops the list with a reason", () => {
    for (const step of [
      { kind: "where", path: "$.a[", op: "eq", value: "1" },
      { kind: "sort", path: "$.a[*]", dir: "asc" },
      { kind: "group", by: "$.a[", aggregates: [] },
      { kind: "group", by: "", aggregates: [{ name: "n", fn: "sum", path: "$.[" }] },
    ] as Transform[]) {
      expect(applyTransforms(orders, [step]).ok).toBe(false);
    }
  });

  it("a limit that is not a whole number, a group with a repeated or empty name, an unknown op: not runnable", () => {
    expect(transformError({ kind: "limit", count: -1 })).not.toBeNull();
    expect(transformError({ kind: "limit", count: 1.5 })).not.toBeNull();
    expect(transformError({ kind: "limit", count: Number.NaN })).not.toBeNull();
    expect(transformError({ kind: "group", by: "", aggregates: [{ name: "a", fn: "count" }, { name: "a", fn: "count" }] })).not.toBeNull();
    expect(transformError({ kind: "group", by: "", aggregates: [{ name: " ", fn: "count" }] })).not.toBeNull();
    expect(transformError({ kind: "where", path: "$.a", op: "like" as never, value: "" })).not.toBeNull();
    expect(transformError({ kind: "compute", name: " ", expr: "1" })).not.toBeNull();
  });
});

describe("no steps", () => {
  it("gives the items back as they are", () => {
    expect(applyTransforms(orders, undefined)).toEqual({ ok: true, items: orders });
    expect(applyTransforms(orders, [])).toEqual({ ok: true, items: orders });
  });
});

describe("reading stored steps", () => {
  it("keeps valid steps and drops the rest, in order", () => {
    const stored = [
      { kind: "where", path: "$.a", op: "gte", value: "1" },
      { kind: "where", path: "$.a", op: "exists" },
      { kind: "where", path: "$.a", op: "eq", value: 3 },
      { kind: "sort", path: "$.a", dir: "desc" },
      { kind: "limit", count: 3 },
      { kind: "group", by: "$.a", aggregates: [{ name: "n", fn: "count" }, { name: "t", fn: "sum", path: "$.b" }] },
      { kind: "compute", name: "x", expr: "$.a * 2" },
    ];
    expect(cleanTransforms(stored)).toEqual([
      { kind: "where", path: "$.a", op: "gte", value: "1" },
      { kind: "where", path: "$.a", op: "exists", value: "" },
      { kind: "where", path: "$.a", op: "eq", value: "3" },
      { kind: "sort", path: "$.a", dir: "desc" },
      { kind: "limit", count: 3 },
      { kind: "group", by: "$.a", aggregates: [{ name: "n", fn: "count" }, { name: "t", fn: "sum", path: "$.b" }] },
      { kind: "compute", name: "x", expr: "$.a * 2" },
    ]);
  });

  it("does not turn an unknown op or direction into a default", () => {
    expect(parseTransform({ kind: "where", path: "$.a", op: "like", value: "x" })).toBeNull();
    expect(parseTransform({ kind: "where", path: "$.a", op: "", value: "x" })).toBeNull();
    expect(parseTransform({ kind: "where", path: "$.a", value: "x" })).toBeNull();
    expect(parseTransform({ kind: "sort", path: "$.a", dir: "up" })).toBeNull();
    expect(parseTransform({ kind: "sort", path: "$.a" })).toBeNull();
  });

  it("drops what is the wrong shape or cannot run", () => {
    for (const bad of [
      null,
      "where",
      [],
      { kind: "pivot" },
      { kind: "where", path: 5, op: "eq", value: "1" },
      { kind: "where", path: "$.a", op: "eq" },
      { kind: "where", path: "$.a[", op: "eq", value: "1" },
      { kind: "limit", count: "3" },
      { kind: "limit", count: -2 },
      { kind: "group", by: "$.a", aggregates: "n" },
      { kind: "group", by: "$.a", aggregates: [{ name: "t", fn: "sum" }] },
      { kind: "group", by: "$.a", aggregates: [{ name: "t", fn: "median", path: "$.b" }] },
      { kind: "group", by: 4, aggregates: [] },
      { kind: "compute", name: "x", expr: "(" },
      { kind: "compute", name: "", expr: "1" },
      { kind: "compute", name: "x" },
    ]) {
      expect(parseTransform(bad)).toBeNull();
    }
    expect(cleanTransforms("nope")).toEqual([]);
    expect(cleanTransforms(undefined)).toEqual([]);
  });

  it("allows at most 20 steps", () => {
    expect(cleanTransforms(Array.from({ length: 30 }, () => ({ kind: "limit", count: 1 })))).toHaveLength(20);
  });
});
