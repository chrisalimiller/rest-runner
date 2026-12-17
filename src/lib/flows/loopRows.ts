import { fromRanges, toRanges } from "../rowSelection";
import type { Flow, LoopData } from "./types";

/** The 0-based CSV rows a loop goes through, in file order: the saved selection, or every row when none is saved. */
export function loopRowIndices(data: Pick<LoopData, "rows">, rowCount: number): number[] {
  if (!data.rows) return Array.from({ length: rowCount }, (_, i) => i);
  return [...fromRanges(data.rows, rowCount)].sort((a, b) => a - b);
}

/** The settings a Loop node saves with a new selection: all rows selected means no selection is saved at all. */
export function withLoopRows(data: LoopData, selected: ReadonlySet<number>, rowCount: number): LoopData {
  const { rows: _drop, ...rest } = data;
  if (selected.size >= rowCount && Array.from({ length: rowCount }, (_, i) => i).every((i) => selected.has(i))) return rest;
  return { ...rest, rows: toRanges(selected) };
}

/** True when a Loop uses anything added after the first flows file format, so only such files need a newer app. */
export function usesLoopSettings(data: LoopData | null): boolean {
  return !!data && (data.rows !== undefined || (data.delayMs ?? 0) > 0 || data.stopOnFail === true);
}

/** True when a flow has a Loop with captured values, which only a flows file from this app version can hold. */
export function flowUsesCaptures(flow: Flow): boolean {
  return flow.nodes.some((n) => n.type === "loop" && (n.captures?.length ?? 0) > 0);
}

/** True when a flow uses anything a flows file from before Loop settings and End row cannot hold. */
export function flowUsesLoopFeatures(flow: Flow): boolean {
  return flow.nodes.some((n) => n.type === "end-row" || (n.type === "loop" && usesLoopSettings(n.data)));
}
