import { metricSourceOf } from "./chartMetric";
import type { SessionState } from "./session";
import type { Tool, ToolBlock } from "./types";

/**
 * The part of the session one block's card reads, as a list of references and flags. Two lists that are `depsEqual` render the same
 * card, so the board can skip a block when an unrelated call's answer lands. A block type this does not know reads the whole state,
 * so it is never skipped.
 */
export function blockDeps(block: ToolBlock, tool: Tool, state: SessionState): readonly unknown[] {
  switch (block.type) {
    case "note":
      return [];
    case "input":
      // A choice list can read another call's answer.
      return [state.inputs, state.results];
    case "action": {
      const id = block.callId;
      return id === undefined ? [state.running] : [state.writes[id], state.writing.includes(id), state.running];
    }
    case "chart": {
      if (block.chart?.source.kind === "metric") {
        const sourceBlockId = metricSourceOf(block)?.source.blockId;
        const sourceCall = tool.blocks.find((b) => b.id === sourceBlockId)?.callId;
        return [sourceCall === undefined ? undefined : state.stamps[sourceCall], state.inputs];
      }
      // A chart's values can read any call's answer and the inputs.
      return [...callDeps(block, state), state.results, state.inputs];
    }
    case "fields":
    case "table":
    case "number":
    case "status":
    case "json":
    case "text":
    case "image":
      return callDeps(block, state);
    default:
      return [state];
  }
}

/** What a block shown from one call reads: its answer, whether it is being sent, the lookup's phase, open picks and the run its answer is from. */
function callDeps(block: ToolBlock, state: SessionState): unknown[] {
  const id = block.callId;
  // Columns of a table can come from calls that run once per item.
  const itemCalls = block.fields.flatMap((f) => (f.callId === undefined ? [] : [state.results[f.callId]]));
  return [
    id === undefined ? undefined : state.results[id],
    id !== undefined && state.sending.includes(id),
    id === undefined ? undefined : state.stamps[id],
    state.running,
    state.refreshing,
    state.viewing !== null,
    // Any open pick can hold this block up through the calls it reads, so the list as a whole is read.
    state.pending,
    ...itemCalls,
  ];
}

/** Same length, and each entry the same reference or value. */
export function depsEqual(a: readonly unknown[], b: readonly unknown[]): boolean {
  return a.length === b.length && a.every((x, i) => Object.is(x, b[i]));
}
