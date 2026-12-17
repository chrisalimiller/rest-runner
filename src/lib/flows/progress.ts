import { parseCsv } from "../csv";
import { loopRowIndices } from "./loopRows";
import type { Flow, FlowStep } from "./types";

/** Every node a wire path leads to from a node, not counting the node itself unless a loop leads back to it. */
function reachableFrom(flow: Flow, startIds: string[], stopId: string, skipNestedRows: boolean): Set<string> {
  const seen = new Set<string>();
  const loops = new Set(flow.nodes.filter((node) => node.type === "loop").map((node) => node.id));
  const queue = [...startIds];
  while (queue.length > 0) {
    const id = queue.pop()!;
    if (id === stopId || seen.has(id)) continue;
    seen.add(id);
    for (const e of flow.edges) {
      if (e.source === id && (!skipNestedRows || !loops.has(id) || e.sourceHandle === "done")) queue.push(e.target);
    }
  }
  return seen;
}

/** The steps wired (directly or further on) to a Loop's "each row" output, not counting the Loop itself. */
export function loopBodyIds(flow: Flow, loopId: string, skipNestedRows = false): Set<string> {
  const first = flow.edges.filter((e) => e.source === loopId && e.sourceHandle === "row").map((e) => e.target);
  return reachableFrom(flow, first, loopId, skipNestedRows);
}

/** The Run request steps whose responses a Loop can capture: its own rows' steps, not those of a Loop nested in it. */
export function loopCaptureSourceIds(flow: Flow, loopId: string): string[] {
  const body = loopBodyIds(flow, loopId, true);
  return flow.nodes.filter((n) => n.type === "run-request" && body.has(n.id)).map((n) => n.id);
}

export interface LoopProgress {
  /** 1-based position of the row being run among the rows the loop goes through. */
  row: number;
  total: number;
  /** Rows that have failed so far (a step failed with nothing wired to its failed output). */
  failed: number;
}

/**
 * Where the flow is in a Loop over CSV right now, or null when no running step is inside one.
 * With loops inside loops, the innermost one is reported. The row is the latest one a finished
 * step inside the loop ran for, since steps are only recorded when they finish.
 */
export function loopProgress(flow: Flow, steps: FlowStep[], runningNodeIds: string[]): LoopProgress | null {
  if (runningNodeIds.length === 0) return null;
  let best: { loopId: string; body: Set<string>; indices: number[] } | null = null;
  for (const node of flow.nodes) {
    if (node.type !== "loop") continue;
    const body = loopBodyIds(flow, node.id);
    if (!runningNodeIds.some((id) => body.has(id))) continue;
    if (!best || body.size < best.body.size) best = { loopId: node.id, body, indices: node.data ? loopRowIndices(node.data, parseCsv(node.data.text).rows.length) : [] };
  }
  if (!best || best.indices.length === 0) return null;
  const total = best.indices.length;
  let latest = -1;
  const failedRows = new Set<number>();
  for (const s of steps) {
    if (s.row === undefined || !best.body.has(s.nodeId)) continue;
    latest = Math.max(latest, s.row);
    if (s.status === "failed" && s.nextNodeId === null) failedRows.add(s.row);
  }
  const position = latest < 0 ? 1 : best.indices.filter((i) => i <= latest).length;
  return { row: Math.min(Math.max(position, 1), total), total, failed: failedRows.size };
}

/** Edges the run just took into a step that is running now: these animate on the canvas. */
export function activeEdgeIds(flow: Flow, steps: FlowStep[], runningNodeIds: string[]): Set<string> {
  const running = new Set(runningNodeIds);
  const taken = new Set(steps.filter((s) => s.output !== undefined).map((s) => `${s.nodeId}:${s.output}`));
  return new Set(flow.edges.filter((e) => running.has(e.target) && taken.has(`${e.source}:${e.sourceHandle}`)).map((e) => e.id));
}

function clock(ms: number): string {
  const s = ms / 1000;
  return s < 60 ? `${s.toFixed(1)} s` : `${Math.floor(s / 60)} m ${Math.round(s % 60)} s`;
}

/** "Running · Loop row 2 of 3 · 8.1 s" */
export function runningLine(loop: LoopProgress | null, elapsedMs: number): string {
  return ["Running", loop ? `Loop row ${loop.row} of ${loop.total}` : null, loop && loop.failed > 0 ? `${loop.failed} failed` : null, clock(elapsedMs)].filter(Boolean).join(" · ");
}
