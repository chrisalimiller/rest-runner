import { resolveInputs } from "./inputs";
import { mappingsIn } from "./lists";
import { hash53 } from "./metrics";
import { cleanPaginate } from "./paginate";
import { expressionNames } from "./transforms";
import type { PlaceholderMapping, Tool, ToolCall, ToolList } from "./types";

/**
 * What a set of answers was looked up with: the calls and inputs as they send and read, the input values, and the
 * environment. Names, labels, layout and colour rules are not part of it, so those edits keep the answers. Only hashes
 * are kept, so a fixed value or a typed secret is never stored a second time.
 */
export interface AnswerSetup {
  calls: string;
  values: string;
  env: string | null;
}

/** JSON with sorted keys, so the same setup always gives the same text. */
function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  const entries = Object.entries(value).filter(([, v]) => v !== undefined);
  entries.sort(([a], [b]) => (a < b ? -1 : 1));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stable(v)}`).join(",")}}`;
}

/** The mappings a call sends by, and the ones its own lists compare with. */
function mappingsOf(call: ToolCall): PlaceholderMapping[] {
  const own = [...Object.values(call.mappings), ...(call.lists ?? []).flatMap((l) => (l.choose.kind === "where" ? [l.choose.value] : []))];
  return own.flatMap((m) => [...mappingsIn(m)]);
}

/** The lists that change what is picked or sent: they choose an item, or a value reads them. A list that only draws a table does not. */
function usedLists(tool: Pick<Tool, "calls">, call: ToolCall): ToolList[] {
  const lists = call.lists ?? [];
  const read = new Set(tool.calls.filter((c) => !c.write).flatMap(mappingsOf).flatMap((m) => (m.call?.callId === call.id && m.call.list ? [m.call.list.listId] : [])));
  const used = new Set<string>();
  for (const list of lists) {
    if (list.choose.kind === "none" && !read.has(list.id)) continue;
    for (let l: ToolList | undefined = list; l && !used.has(l.id); l = lists.find((p) => p.id === l!.parentListId)) used.add(l.id);
  }
  return lists.filter((l) => used.has(l.id));
}

/** The inputs and derived values the lookup's calls read, directly or through a derived value. What only an Action reads, or nothing yet, changes no answer. */
function readNames(tool: Pick<Tool, "calls" | "inputs" | "derived">): Set<string> {
  const names = new Set<string>();
  const queue = tool.calls.filter((c) => !c.write).flatMap(mappingsOf).flatMap((m) => m.input ?? []);
  for (const ref of queue) {
    // A date range is read as `dates.from` and `dates.to`.
    const name = tool.inputs.some((i) => i.name === ref) ? ref : ref.replace(/\.(from|to)$/, "");
    if (names.has(name)) continue;
    names.add(name);
    queue.push(...(tool.derived ?? []).filter((d) => d.name === name).flatMap((d) => expressionNames(d.expr) ?? []));
  }
  return names;
}

/** The calls Look up sends and the inputs they read, as they are defined. An Action's call is left out: it gives no answer on the page. */
export function callsSetup(tool: Pick<Tool, "calls" | "inputs" | "derived">): string {
  const calls = tool.calls
    .filter((c) => !c.write)
    .sort((a, b) => (a.id < b.id ? -1 : 1))
    .map((c) => ({
      id: c.id,
      requestId: c.requestId,
      mappings: c.mappings,
      pickRow: c.pickRow?.listPath,
      lists: usedLists(tool, c).map(({ name: _name, labelPath: _label, ...rest }) => rest),
      paginate: cleanPaginate(c.paginate),
    }));
  const read = readNames(tool);
  const byName = (a: { name: string }, b: { name: string }) => (a.name < b.name ? -1 : 1);
  const inputs = tool.inputs.filter((i) => read.has(i.name)).sort(byName).map((i) => ({
    name: i.name,
    kind: i.kind,
    ...(i.kind === "toggle" ? { onText: i.onText, offText: i.offText } : {}),
    ...(i.kind === "select-from-call" ? { callId: i.source.callId, listPath: i.source.listPath, valuePath: i.source.valuePath } : {}),
  }));
  return hash53(stable({ calls, inputs, derived: (tool.derived ?? []).filter((d) => read.has(d.name)).sort(byName).map(({ name, expr }) => ({ name, expr })) }));
}

/** The values the lookup runs with. An input it does not read is left out: typing it changes no answer. */
export function valuesSetup(tool: Pick<Tool, "calls" | "inputs" | "derived">, typed: Record<string, string>): string {
  const read = readNames(tool);
  return hash53(stable(Object.fromEntries(Object.entries(resolveInputs(tool, typed)).filter(([name, value]) => value !== "" && read.has(name)))));
}

export function answerSetup(tool: Pick<Tool, "calls" | "inputs" | "derived">, typed: Record<string, string>, env: string | null): AnswerSetup {
  return { calls: callsSetup(tool), values: valuesSetup(tool, typed), env };
}

export function sameSetup(a: AnswerSetup | null, b: AnswerSetup): boolean {
  return !!a && a.calls === b.calls && a.values === b.values && a.env === b.env;
}
