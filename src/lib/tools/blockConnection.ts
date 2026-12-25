import type { RequestLookup } from "../flows/flows";
import { resolveMetric } from "./chartMetric";
import type { Tool, ToolBlock } from "./types";

/** Whether a block still needs a request, input or tracked value to show its content. */
export function blockNeedsConnection(block: ToolBlock, tool: Tool, findRequest: RequestLookup): boolean {
  if (block.type === "note") return false;
  if (block.type === "input") return !tool.inputs.some((input) => input.name === block.inputName);
  const source = block.chart?.source;
  if (block.type === "chart" && source?.kind === "metric") return !resolveMetric(tool, source, {}).ok;
  const call = tool.calls.find((candidate) => candidate.id === block.callId);
  return !call || !findRequest(call.requestId);
}
