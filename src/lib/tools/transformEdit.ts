import { rowColumnOptions } from "./listBuilder";
import type { Aggregate, AggregateFn, Transform, TransformOp } from "./types";

export const TRANSFORM_KINDS = ["where", "sort", "limit", "group", "compute"] as const satisfies readonly Transform["kind"][];

export const TRANSFORM_LABELS: Record<Transform["kind"], string> = { where: "Filter", sort: "Sort", limit: "Limit", group: "Group", compute: "Add a field" };

export const OP_LABELS: Record<TransformOp, string> = { eq: "is", ne: "is not", gt: "is more than", gte: "is at least", lt: "is less than", lte: "is at most", contains: "contains", exists: "has a value" };

export const AGGREGATE_LABELS: Record<AggregateFn, string> = { count: "Count", sum: "Sum", avg: "Average", min: "Smallest", max: "Largest" };

export function newTransform(kind: Transform["kind"], items: readonly unknown[]): Transform {
  const first = rowColumnOptions(items)[0] ?? "$";
  switch (kind) {
    case "where":
      return { kind, path: first, op: "eq", value: "" };
    case "sort":
      return { kind, path: first, dir: "asc" };
    case "limit":
      return { kind, count: 10 };
    case "group":
      return { kind, by: "", aggregates: [{ name: "count", fn: "count" }] };
    case "compute":
      return { kind, name: "computed", expr: first };
  }
}

export function changeKind(step: Transform, kind: Transform["kind"], items: readonly unknown[]): Transform {
  return step.kind === kind ? step : newTransform(kind, items);
}

export function moveStep(steps: readonly Transform[], from: number, to: number): Transform[] {
  if (from === to || from < 0 || to < 0 || from >= steps.length || to >= steps.length) return [...steps];
  const next = [...steps];
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved);
  return next;
}

export function replaceStep(steps: readonly Transform[], at: number, step: Transform): Transform[] {
  return steps.map((s, i) => (i === at ? step : s));
}

export function removeStep(steps: readonly Transform[], at: number): Transform[] {
  return steps.filter((_, i) => i !== at);
}

export function newAggregate(existing: readonly Aggregate[], items: readonly unknown[]): Aggregate {
  const taken = new Set(existing.map((a) => a.name));
  let name = "total";
  for (let n = 2; taken.has(name); n += 1) name = `total ${n}`;
  return { name, fn: "sum", path: rowColumnOptions(items)[0] ?? "$" };
}

export function changeAggregateFn(a: Aggregate, fn: AggregateFn, items: readonly unknown[]): Aggregate {
  if (fn === "count") return a.path !== undefined && a.path !== "" ? { name: a.name, fn, path: a.path } : { name: a.name, fn };
  return { name: a.name, fn, path: a.path ?? (rowColumnOptions(items)[0] ?? "$") };
}
