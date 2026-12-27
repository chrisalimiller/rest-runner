import { idsRemovedBy, requestIdsIn } from "../library/usedBy";
import type { Tool } from "./types";

/** Which tools use a saved request (or example): thin helpers over `library/usedBy`. */

export { idsRemovedBy, requestIdsIn };

/** The tools that have at least one call to any of these request or example ids, in the order the tools are listed. */
export function toolsUsingRequests(tools: readonly Tool[], requestIds: Iterable<string>): Tool[] {
  const ids = new Set(requestIds);
  if (ids.size === 0) return [];
  return tools.filter((t) => t.calls.some((c) => ids.has(c.requestId)));
}

/** "Used by 1 tool" / "Used by 3 tools". Empty when none. */
export function usedByLabel(count: number): string {
  return count === 0 ? "" : `Used by ${count} tool${count === 1 ? "" : "s"}`;
}

/** The warning before deleting something tools use: names the tools. */
export function deleteWarning(what: string, used: readonly Pick<Tool, "name">[]): string {
  const names = used.map((t) => `"${t.name || "(unnamed)"}"`);
  const list = names.length <= 3 ? names.join(", ") : `${names.slice(0, 3).join(", ")} and ${names.length - 3} more`;
  return `${what} is used by ${used.length === 1 ? "the tool" : "the tools"} ${list}. After deleting it, ${used.length === 1 ? "that tool's" : "those tools'"} calls show "Request missing" until you pick another request.`;
}
