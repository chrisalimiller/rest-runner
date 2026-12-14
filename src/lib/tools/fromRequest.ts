import { environmentVars, type Environment } from "../environments";
import { unresolvedPlaceholders } from "../request";
import type { RequestDef } from "../types";
import { addCall, blankBlock, connectSuggestion, humanize, setMappingSource } from "./builder";
import { suggestionsForCall, type Suggestion } from "./suggest";
import { newInput, newTool } from "./tools";
import type { CallResult, Tool, ToolBlock } from "./types";

/**
 * Make a tool from one saved request in a single step: the tool is named after the request, the request is its one
 * call, and every `{{placeholder}}` that no environment variable answers becomes a text input of the same name.
 * Placeholders the environment answers stay environment values (no mapping). After the sample runs, the best view
 * that fits the answer is put on the page (see `applyTopSuggestion`).
 */

export interface ToolFromRequest {
  tool: Tool;
  callId: string;
  /** The names of the inputs made, in the order the request uses them. */
  inputs: string[];
  /** Nothing needs typing and the call is a lookup (a write call is never sent from Build), so the sample can run at once. */
  runsAtOnce: boolean;
}

/** `requestId` is the id the call keeps: the saved request's, or an example's when the request comes from one. */
export function toolFromRequest(request: RequestDef, environment: Environment | null, requestId: string = request.id): ToolFromRequest {
  const names = unresolvedPlaceholders(request, environmentVars(environment));
  const base = newTool(request.name.trim() || "New tool");
  const withCall = addCall({ ...base, settings: { ...base.settings, environmentId: environment?.id ?? null } }, { id: requestId, name: request.name, method: request.method });
  const call = names.reduce((c, name) => setMappingSource(c, name, "input", name), withCall.call);
  let tool: Tool = {
    ...withCall.tool,
    inputs: names.map((name) => ({ ...newInput(name), label: humanize(name) })),
    calls: [call],
  };
  // A write request has nothing to show; its page is the button that sends it.
  if (call.write) tool = { ...tool, blocks: [blankBlock(tool, "action")] };
  return { tool, callId: call.id, inputs: names, runsAtOnce: names.length === 0 && !call.write };
}

/** A tool that is still the blank page "New tool" gives. */
export function isBlankTool(tool: Tool): boolean {
  return tool.calls.length === 0 && tool.blocks.length === 0;
}

/**
 * Puts what `toolFromRequest` made into a blank tool that is already open, instead of beside it: the tool keeps its id,
 * description, settings (an environment it has not chosen yet is the one used) and inputs, and takes the request's name unless it was named already.
 */
export function fillBlankTool(blank: Tool, made: ToolFromRequest, defaultName = "New tool"): ToolFromRequest {
  const kept = blank.inputs.filter((i) => !made.inputs.includes(i.name));
  const tool: Tool = {
    ...made.tool,
    id: blank.id,
    name: blank.name.trim() === "" || blank.name === defaultName ? made.tool.name : blank.name,
    description: blank.description,
    inputs: [...made.tool.inputs, ...kept],
    // A tool with no environment of its own takes the one the request was read against.
    settings: { ...blank.settings, environmentId: blank.settings.environmentId ?? made.tool.settings.environmentId },
  };
  return { ...made, tool };
}

export interface AppliedViews {
  tool: Tool;
  /** The block the top view became. */
  blockId: string;
  /** What fits the answer, best first. The first is the one on the page. */
  views: Suggestion[];
}

/**
 * The top view for what the call answered, as a block of the tool; null when there is nothing to do: the call is gone, a
 * block already shows it, or its answer has no suggestion (not run, failed, a write call, a pick-a-row call).
 */
export function applyTopSuggestion(tool: Tool, callId: string, result: CallResult | undefined): AppliedViews | null {
  const call = tool.calls.find((c) => c.id === callId);
  if (!call || tool.blocks.some((b) => b.callId === callId)) return null;
  const views = suggestionsForCall(call, result);
  if (views.length === 0) return null;
  const { tool: next, block } = connectSuggestion(tool, callId, views[0]);
  return { tool: next, blockId: block.id, views };
}

/** Whether the block still is the view as it was suggested. Once the person edits it, the offer to swap it for another stops. */
export function viewStillShown(block: ToolBlock | undefined, view: Suggestion): boolean {
  return !!block && block.type === view.type && block.title === view.title && JSON.stringify(block.fields) === JSON.stringify(view.fields);
}
