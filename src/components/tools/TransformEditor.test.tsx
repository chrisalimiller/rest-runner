import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { traceTransforms } from "../../lib/tools/transforms";
import type { Transform } from "../../lib/tools/types";
import { TransformEditor, transformSummary } from "./ListControls";

// Clicks cannot be driven here (no DOM), so what a click does is tested as pure functions in transformEdit.test.ts.
// These tests cover what the section shows for a list's steps and its sample.

const items = [
  { id: "a", status: "failed", amount: 10 },
  { id: "b", status: "paid", amount: 20 },
  { id: "c", status: "failed", amount: 30 },
];
const failed: Transform = { kind: "where", path: "$.status", op: "eq", value: "failed" };
const render = (steps: Transform[], sample: unknown[] = items) => renderToStaticMarkup(<TransformEditor steps={steps} items={sample} label="Orders" onChange={() => {}} />);

describe("the Transform section", () => {
  it("is collapsed with no steps, offers every kind of step to add, and shows no count", () => {
    const html = render([]);
    expect(html).not.toContain(" open");
    for (const k of ["Filter", "Sort", "Limit", "Group", "Add a field"]) expect(html).toContain(`+ ${k}`);
    expect(html).not.toContain("→");
  });

  it("shows the live count in the heading and under it, and each step's own count", () => {
    const html = render([failed, { kind: "limit", count: 1 }]);
    expect(html).toContain("2 steps");
    expect(html).toContain("3 → 1 item");
    expect(html).toContain("3 → 2");
    expect(html).toContain("2 → 1");
    expect(html).toContain("<details");
    expect(html).toMatch(/<details[^>]* open/);
  });

  it("numbers the steps and lets each move up or down, except at the ends, and be removed", () => {
    const html = render([failed, { kind: "sort", path: "$.amount", dir: "desc" }]);
    expect(html).toMatch(/aria-label="Move Step 1 up"[^>]*disabled/);
    expect(html).not.toMatch(/aria-label="Move Step 2 up"[^>]*disabled/);
    expect(html).toMatch(/aria-label="Move Step 2 down"[^>]*disabled/);
    expect(html).toContain('aria-label="Remove Step 1"');
    expect(html).toContain('aria-label="Remove Step 2"');
  });

  it("offers the sample's fields as paths, and later steps the fields of what earlier steps leave", () => {
    const html = render([failed, { kind: "group", by: "$.status", aggregates: [{ name: "total", fn: "sum", path: "$.amount" }] }, { kind: "sort", path: "$.total", dir: "asc" }]);
    // Step 1 reads the response's items, step 3 the group's items (key, total).
    const lists = html.match(/<datalist[^>]*>.*?<\/datalist>/g) ?? [];
    expect(lists[0]).toContain('value="$.amount"');
    expect(lists[lists.length - 1]).toContain('value="$.key"');
    expect(lists[lists.length - 1]).toContain('value="$.total"');
    expect(lists[lists.length - 1]).not.toContain('value="$.amount"');
  });

  it("shows each kind's fields filled in", () => {
    const html = render([
      { kind: "where", path: "$.amount", op: "gt", value: "15" },
      { kind: "sort", path: "$.amount", dir: "desc" },
      { kind: "limit", count: 7 },
      { kind: "group", by: "", aggregates: [{ name: "n", fn: "count" }] },
      { kind: "compute", name: "double", expr: "$.n * 2" },
    ]);
    expect(html).toContain('value="15"');
    expect(html).toContain("is more than");
    expect(html).toContain('value="7"');
    expect(html).toContain('value="$.n * 2"');
    expect(html).toContain('value="double"');
    expect(html).toContain("One item for the whole list");
  });

  it("a comparison that needs no value has no value box", () => {
    expect(render([{ kind: "where", path: "$.id", op: "exists", value: "" }])).not.toContain("Step 1: value");
    expect(render([failed])).toContain("Step 1: value");
  });

  it("says why a step cannot run, next to the step, and that the list reads as empty meanwhile", () => {
    const html = render([failed, { kind: "compute", name: "x", expr: "(1" }]);
    expect(html).toMatch(/role="alert"[^>]*>Missing \)/);
    expect(html).toContain("cannot run");
    expect(html).not.toContain("2 items");
    expect(html).toContain("3 → 2");
  });

  it("says to run with sample when there are no sample items", () => {
    expect(render([failed], [])).toContain("Run with sample");
  });
});

describe("transformSummary", () => {
  it("is 'before → after items', singular for one, and null with no steps or a broken step", () => {
    expect(transformSummary(3, traceTransforms(items, [failed]))).toBe("3 → 2 items");
    expect(transformSummary(3, traceTransforms(items, [failed, { kind: "limit", count: 1 }]))).toBe("3 → 1 item");
    expect(transformSummary(3, [])).toBeNull();
    expect(transformSummary(3, traceTransforms(items, [{ kind: "limit", count: -1 }]))).toBeNull();
  });
});
