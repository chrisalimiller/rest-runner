import { MAX_CAPTURE_PARSE_CHARS } from "../capture";
import { SECRET_MASK } from "../secrets";
import { parsePath, readSteps } from "../testing/jsonPath";
import type { HttpMethod } from "../types";
import {
  addBlock,
  blankBlock,
  childPath,
  fieldFor,
  guessFormat,
  isSingleField,
  keyIsPathSafe,
  labelForPath,
  moveBlock,
  rowHasRoom,
  updateBlock,
} from "./builder";
import { callBody } from "./engine";
import { addFoundList } from "./listBuilder";
import { responseImage } from "./responseValue";
import { newBlock } from "./tools";
import { tableRows } from "./view";
import type {
  BlockField,
  CallResult,
  FormatRule,
  Tool,
  ToolBlock,
  ToolCall,
} from "./types";
import type { DropTarget } from "./layout";

/**
 * Pure domain logic for editing a tool directly on its live page:
 * - Call ordering and replacing deleted requests
 * - Lazy, foldable, filterable inspection of live/saved JSON answers (fast on 1 MB+)
 * - Adding primitive fields, nested objects (as fields blocks) and lists (as tables)
 * - Detecting fields on the page that are no longer in the current answer
 * - Quick "Turn red" (critical rule) editing for the selected block panel
 */

export const DEFAULT_VISIBLE_CHILDREN = 50;
export const FILTER_MATCH_LIMIT = 100;
export const MAX_OBJECT_FIELDS = 12;
export const MAX_TABLE_COLUMNS = 6;
export const SECRET_NAME_REASON = "This name holds a secret, so it cannot be added.";

// ---- Call order & replacement -----------------------------------------------

/** Reorders a call one step up or down in `tool.calls`. Returns the same tool when already at the edge. */
export function moveCall(tool: Tool, callId: string, dir: "up" | "down"): Tool {
  const index = tool.calls.findIndex((c) => c.id === callId);
  if (index < 0) return tool;
  const to = dir === "up" ? index - 1 : index + 1;
  if (to < 0 || to >= tool.calls.length) return tool;
  const calls = [...tool.calls];
  [calls[index], calls[to]] = [calls[to], calls[index]];
  return { ...tool, calls };
}

/** Replaces the saved request a call points to (for example after the original request was deleted). */
export function replaceCallRequest(tool: Tool, callId: string, request: { id: string; name?: string; method?: HttpMethod }): Tool {
  const call = tool.calls.find((c) => c.id === callId);
  if (!call) return tool;
  const calls = tool.calls.map((c) =>
    c.id === callId
      ? {
          ...c,
          requestId: request.id,
          ...(c.name.trim() === "" && request.name ? { name: request.name } : {}),
        }
      : c,
  );
  return { ...tool, calls };
}

// ---- Answer classification & lazy tree --------------------------------------

export type AnswerNodeKind = "primitive" | "object" | "array";

export interface AnswerRow {
  /** Stable key for React and expansion tracking (same as path). */
  path: string;
  /** Display key name (e.g. `name`, `dueDate`, `[0]`). */
  key: string;
  depth: number;
  kind: AnswerNodeKind;
  /** Masked preview text for primitives, or size hint like `{3}` / `[2 items]` for containers. */
  preview: string;
  /** Whether the key/path can be written as a JSON path. */
  pickable: boolean;
  /** True when the container can be expanded to show children. */
  expandable: boolean;
  /** True when currently expanded in the list. */
  expanded: boolean;
  /** True when any block on the page already shows this path (or list) from this call. */
  used: boolean;
  /** Number of child entries (for objects/arrays). */
  childCount: number;
  /** The name, or one on the way to it, holds a known secret: shown masked, never added. */
  secret?: boolean;
}

export interface AnswerMoreRow {
  kind: "more";
  parentPath: string;
  depth: number;
  remaining: number;
}

export type AnswerListItem = AnswerRow | AnswerMoreRow;

export type ParsedAnswer =
  | { kind: "write" }
  | { kind: "missing-request" }
  | { kind: "not-run" }
  | { kind: "running" }
  | { kind: "failed"; status?: number; message: string; isGraphql?: boolean }
  | { kind: "non-json"; media: "image" | "text" | "empty" | "too-large" | "cut"; reason: string }
  | { kind: "json"; value: unknown; status: number };

/** Classifies a call's current state into one variant so the Answers panel has no scattered conditionals. */
export function classifyAnswer(call: ToolCall, result: CallResult | undefined, hasRequest: boolean, sending: boolean): ParsedAnswer {
  if (!hasRequest) return { kind: "missing-request" };
  if (call.write) return { kind: "write" };
  if (sending) return { kind: "running" };
  if (!result) return { kind: "not-run" };
  if (result.state === "network-error") {
    return { kind: "failed", message: result.error || "Could not reach the server." };
  }
  if (result.state === "skipped") {
    return { kind: "failed", message: result.message || "This call was skipped." };
  }
  if (result.state === "stopped") {
    return { kind: "not-run" };
  }
  const status = result.status ?? result.response?.status ?? 0;
  if (result.graphqlErrors?.length) {
    return { kind: "failed", status, message: result.graphqlErrors[0] || "GraphQL returned errors.", isGraphql: true };
  }
  if (status >= 400) {
    const reason = result.response?.statusText ? `${status} ${result.response.statusText}` : `HTTP ${status}`;
    return { kind: "failed", status, message: `Returned ${reason}.` };
  }
  const res = result.response;
  if (!res) return { kind: "non-json", media: "empty", reason: "This answer is empty." };
  if (Math.max(res.body.length, res.sizeBytes ?? 0) > MAX_CAPTURE_PARSE_CHARS) {
    return { kind: "non-json", media: "too-large", reason: "This answer is too large to list fields." };
  }
  const img = responseImage(result);
  if (img.ok) {
    return { kind: "non-json", media: "image", reason: "This answer is an image, not JSON." };
  }
  if (res.bodyBase64 !== undefined) {
    return { kind: "non-json", media: "text", reason: "This answer is binary data, not JSON." };
  }
  if (res.body.trim() === "") {
    return { kind: "non-json", media: "empty", reason: "This answer is empty." };
  }
  try {
    const value = JSON.parse(res.body) as unknown;
    return { kind: "json", value, status };
  } catch {
    const cut = res.sizeBytes !== undefined && res.sizeBytes > new TextEncoder().encode(res.body).length;
    if (cut) return { kind: "non-json", media: "cut", reason: "This answer was cut short, so fields cannot be listed." };
    return { kind: "non-json", media: "text", reason: "This answer is not JSON, so individual fields cannot be picked." };
  }
}

function previewPrimitive(v: unknown, mask: (s: string) => string): string {
  if (v === null) return "null";
  if (typeof v === "string") {
    const masked = mask(v);
    return JSON.stringify(masked.length > 40 ? `${masked.slice(0, 39)}…` : masked);
  }
  return mask(String(v));
}

function nodeKind(v: unknown): AnswerNodeKind {
  if (Array.isArray(v)) return "array";
  if (v !== null && typeof v === "object") return "object";
  return "primitive";
}

function containerPreview(v: unknown, kind: "object" | "array"): string {
  if (kind === "array") {
    const n = (v as unknown[]).length;
    return n === 1 ? "[1 item]" : `[${n.toLocaleString("en-US")} items]`;
  }
  const n = Object.keys(v as Record<string, unknown>).length;
  return n === 1 ? "{1 field}" : `{${n.toLocaleString("en-US")} fields}`;
}

/**
 * Produces the currently visible rows of a parsed JSON answer.
 * Only walks open containers (lazy) and windows long containers to `shownCounts` (default 50),
 * so a 1 MB response opens in a few milliseconds.
 */
export function visibleAnswerRows(
  value: unknown,
  usedPaths: ReadonlySet<string>,
  expanded: ReadonlySet<string>,
  shownCounts: ReadonlyMap<string, number>,
  filter: string,
  mask: (s: string) => string = (s) => s,
  matchLimit = FILTER_MATCH_LIMIT,
  maskName: (nameOrPath: string) => string = mask,
): { items: AnswerListItem[]; truncatedFilter: boolean } {
  const q = filter.trim().toLowerCase();
  if (q !== "") return filterAnswerRows(value, usedPaths, q, mask, matchLimit, maskName);

  const items: AnswerListItem[] = [];
  const rootKind = nodeKind(value);
  if (rootKind === "primitive") {
    items.push({
      path: "$",
      key: "value",
      depth: 0,
      kind: "primitive",
      preview: previewPrimitive(value, mask),
      pickable: true,
      expandable: false,
      expanded: false,
      used: usedPaths.has("$"),
      childCount: 0,
    });
    return { items, truncatedFilter: false };
  }

  // Root array: show a top-level "items" row so the user can add the whole root list as a table, plus its items when expanded.
  if (rootKind === "array") {
    const arr = value as unknown[];
    const open = expanded.has("$");
    items.push({
      path: "$",
      key: "items",
      depth: 0,
      kind: "array",
      preview: containerPreview(arr, "array"),
      pickable: true,
      expandable: arr.length > 0,
      expanded: open,
      used: usedPaths.has("$"),
      childCount: arr.length,
    });
    if (open) pushChildren(arr, "$", 1, items, usedPaths, expanded, shownCounts, mask, maskName);
    return { items, truncatedFilter: false };
  }

  // Root object: its top-level keys are directly shown at depth 0, matching the mockup.
  pushChildren(value as Record<string, unknown>, "$", 0, items, usedPaths, expanded, shownCounts, mask, maskName);
  return { items, truncatedFilter: false };
}

function pushChildren(
  container: unknown,
  parentPath: string,
  depth: number,
  items: AnswerListItem[],
  usedPaths: ReadonlySet<string>,
  expanded: ReadonlySet<string>,
  shownCounts: ReadonlyMap<string, number>,
  mask: (s: string) => string,
  maskName: (nameOrPath: string) => string,
): void {
  const limit = shownCounts.get(parentPath) ?? DEFAULT_VISIBLE_CHILDREN;
  if (Array.isArray(container)) {
    const shown = Math.min(container.length, limit);
    for (let i = 0; i < shown; i++) {
      const val = container[i];
      const path = childPath(parentPath, i);
      const kind = nodeKind(val);
      const count = kind === "array" ? (val as unknown[]).length : kind === "object" ? Object.keys(val as Record<string, unknown>).length : 0;
      const open = kind !== "primitive" && expanded.has(path);
      items.push({
        path,
        key: `[${i}]`,
        depth,
        kind,
        preview: kind === "primitive" ? previewPrimitive(val, mask) : containerPreview(val, kind),
        pickable: true,
        expandable: count > 0,
        expanded: open,
        used: usedPaths.has(path),
        childCount: count,
      });
      if (open) pushChildren(val, path, depth + 1, items, usedPaths, expanded, shownCounts, mask, maskName);
    }
    if (container.length > shown) {
      items.push({ kind: "more", parentPath, depth, remaining: container.length - shown });
    }
    return;
  }
  const obj = container as Record<string, unknown>;
  const keys = Object.keys(obj);
  const shown = Math.min(keys.length, limit);
  for (let i = 0; i < shown; i++) {
    const k = keys[i];
    const val = obj[k];
    // A name that holds a secret is shown masked and goes no further: not into the page, the tool or the DOM.
    const written = childPath(parentPath, k);
    const secret = maskName(k) !== k || maskName(written) !== written;
    const safe = !secret && keyIsPathSafe(k);
    const path = safe ? written : `${parentPath}.<${secret ? "secret" : "unsafe"}:${i}>`;
    const kind = nodeKind(val);
    const count = kind === "array" ? (val as unknown[]).length : kind === "object" ? Object.keys(val as Record<string, unknown>).length : 0;
    const open = safe && kind !== "primitive" && expanded.has(path);
    items.push({
      path,
      key: secret && maskName(k) === k ? SECRET_MASK : maskName(k),
      ...(secret ? { secret } : {}),
      depth,
      kind,
      preview: kind === "primitive" ? previewPrimitive(val, mask) : containerPreview(val, kind),
      pickable: safe,
      expandable: safe && count > 0,
      expanded: open,
      used: safe && usedPaths.has(path),
      childCount: count,
    });
    if (open) pushChildren(val, path, depth + 1, items, usedPaths, expanded, shownCounts, mask, maskName);
  }
  if (keys.length > shown) {
    items.push({ kind: "more", parentPath, depth, remaining: keys.length - shown });
  }
}

interface Visit {
  val: unknown;
  path: string;
  /** The path as it is shown and searched, with the names that hold a secret masked. */
  label: string;
  secret: boolean;
  pickable: boolean;
  /** A name above this one matched, so everything under it does. */
  under: boolean;
}

/**
 * Searches the whole answer, nearest first, and stops only at `matchLimit` matches. A value is searched in full, not by
 * its shortened preview, and names and values are searched as they are shown, so typing a secret finds nothing.
 */
function filterAnswerRows(
  value: unknown,
  usedPaths: ReadonlySet<string>,
  q: string,
  mask: (s: string) => string,
  matchLimit: number,
  maskName: (nameOrPath: string) => string,
): { items: AnswerListItem[]; truncatedFilter: boolean } {
  const items: AnswerListItem[] = [];
  const has = (text: string) => text.toLowerCase().includes(q);
  const queue: Visit[] = [];
  const rootKind = nodeKind(value);

  const children = (of: Visit) => {
    const { val } = of;
    if (Array.isArray(val)) {
      for (let i = 0; i < val.length; i++) {
        queue.push({ val: val[i], path: `${of.path}[${i}]`, label: `${of.label}[${i}]`, secret: false, pickable: of.pickable, under: of.under });
      }
      return;
    }
    let i = 0;
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      const safe = keyIsPathSafe(k);
      const name = maskName(k);
      queue.push({ val: v, path: safe ? childPath(of.path, k) : `${of.path}.<unsafe:${i}>`, label: of.label ? `${of.label}.${name}` : name, secret: name !== k, pickable: of.pickable && safe, under: of.under });
      i++;
    }
  };

  const root: Visit = { val: value, path: "$", label: "", secret: false, pickable: true, under: false };
  if (rootKind === "object") children(root);
  else queue.push({ ...root, label: rootKind === "array" ? "items" : "value" });

  for (let head = 0; head < queue.length; head++) {
    const cur = queue[head];
    const kind = nodeKind(cur.val);
    // A value is masked only when it matches as it is, and matched again then, so no part of a secret narrows the list.
    const inValue = kind === "primitive" && has(String(cur.val)) && has(mask(String(cur.val)));
    let match = cur.under || inValue || has(cur.label);
    // A long secret can also run over several names, as "a.b" does.
    const secret = cur.secret || ((match || kind !== "primitive") && maskName(cur.path) !== cur.path);
    const label = secret ? maskName(cur.label) : cur.label;
    match = cur.under || inValue || has(label);
    if (match) {
      if (items.length >= matchLimit) return { items, truncatedFilter: true };
      items.push({
        path: secret ? `$.<secret:${head}>` : cur.path,
        key: label,
        depth: 0,
        kind,
        preview: kind === "primitive" ? previewPrimitive(cur.val, mask) : containerPreview(cur.val, kind),
        pickable: !secret && cur.pickable,
        expandable: false,
        expanded: false,
        used: !secret && usedPaths.has(cur.path),
        childCount: kind === "array" ? (cur.val as unknown[]).length : kind === "object" ? Object.keys(cur.val as object).length : 0,
        ...(secret ? { secret } : {}),
      });
    }
    // Nothing under a secret name can be added, and its path would hold the secret.
    if (kind !== "primitive" && !secret) children(rootKind === "array" && cur.path === "$" ? { ...cur, label: "" } : { ...cur, under: cur.under || (cur.label !== "" && has(cur.label)) });
  }
  return { items, truncatedFilter: false };
}

// ---- Tracking what is already on the page & missing fields ------------------

/** Paths currently shown on the page, grouped by callId (for the "on page" label in AnswersPanel). */
export function usedPathsByCall(tool: Tool): Map<string, Set<string>> {
  const byCall = new Map<string, Set<string>>();
  const mark = (callId: string, path: string) => {
    let set = byCall.get(callId);
    if (!set) {
      set = new Set();
      byCall.set(callId, set);
    }
    set.add(path);
  };
  for (const b of tool.blocks) {
    if (!b.callId) continue;
    const call = tool.calls.find((c) => c.id === b.callId);
    if (b.type === "table") {
      const list = b.listId ? call?.lists?.find((l) => l.id === b.listId) : call?.lists?.[0];
      const listPath = list?.path?.trim() || call?.pickRow?.listPath?.trim() || "$";
      mark(b.callId, listPath);
      for (const f of b.fields) {
        if (f.callId) mark(f.callId, f.path);
        else if (f.path.trim()) {
          // Mark both the item-relative path and the first-item absolute path if inside the list.
          mark(b.callId, f.path);
          if (f.path.startsWith("$.")) mark(b.callId, `${listPath === "$" ? "$" : listPath}[0].${f.path.slice(2)}`);
        }
      }
      continue;
    }
    for (const f of b.fields) {
      if (f.callId) mark(f.callId, f.path);
      else if (f.path.trim()) mark(b.callId, f.path);
    }
    if (b.type === "json" && b.fields.length === 0) mark(b.callId, "$");
  }
  return byCall;
}

export interface MissingFieldRef {
  blockId: string;
  blockTitle: string;
  fieldIndex: number;
  callId: string;
  path: string;
  label: string;
}

function pathExists(root: unknown, path: string): boolean {
  const trimmed = path.trim();
  if (!trimmed || trimmed === "$" || trimmed.startsWith("@")) return true;
  try {
    const steps = parsePath(trimmed);
    return readSteps(root, steps) !== undefined;
  } catch {
    return false;
  }
}

/** Finds fields currently on the page whose paths do not exist in their call's current JSON answer. */
export function missingFieldRefs(tool: Tool, results: Record<string, CallResult>): MissingFieldRef[] {
  const out: MissingFieldRef[] = [];
  for (const b of tool.blocks) {
    if (!b.callId || b.type === "action" || b.type === "note" || b.type === "input" || b.type === "image" || b.type === "text" || b.type === "chart") continue;
    const call = tool.calls.find((c) => c.id === b.callId);
    const result = results[b.callId];
    if (!call || !result || result.state !== "done" || (result.status ?? 200) >= 400 || result.graphqlErrors?.length) continue;
    const json = callBody(result);
    if (json === undefined) continue;

    if (b.type === "table") {
      const rows = tableRows(call, result, b.listId);
      if (rows.length === 0) continue;
      const sample = rows[0];
      b.fields.forEach((f, idx) => {
        if (f.callId || f.path.trim() === "" || f.path.startsWith("@")) return;
        if (!pathExists(sample, f.path)) {
          out.push({ blockId: b.id, blockTitle: b.title || call.name, fieldIndex: idx, callId: b.callId!, path: f.path, label: f.label || labelForPath(f.path) });
        }
      });
      continue;
    }

    b.fields.forEach((f, idx) => {
      if (f.callId || f.list || f.path.trim() === "" || f.path.startsWith("@")) return;
      if (!pathExists(json, f.path)) {
        out.push({ blockId: b.id, blockTitle: b.title || call.name, fieldIndex: idx, callId: b.callId!, path: f.path, label: f.label || labelForPath(f.path) });
      }
    });
  }
  return out;
}

// ---- Adding answers onto the page -------------------------------------------

export interface AnswerPick {
  callId: string;
  path: string;
  kind: AnswerNodeKind;
}

export interface AddAnswerOptions {
  /** Selected block id (when clicking/pressing Enter without an explicit drop target). */
  selectedBlockId?: string | null;
  /** Explicit drop target on the page (row/position or into a specific block). */
  drop?: { kind: "block"; blockId: string } | { kind: "slot"; target: DropTarget } | null;
  /** Live/saved results so values, object children and table columns can be inspected. */
  results: Record<string, CallResult>;
  /** Masks known secrets in names and paths (nameMasker): a name it would change is never written into the tool. */
  mask?: (s: string) => string;
}

export interface AddAnswerResult {
  tool: Tool;
  blockId: string;
  description: string;
  /** Said to the person when something with a secret name was left out, or nothing could be added. */
  note?: string;
}

function readAt(root: unknown, path: string): unknown {
  if (path === "$") return root;
  try {
    return readSteps(root, parsePath(path));
  } catch {
    return undefined;
  }
}

/** The values of one object that can be fields or columns, up to `max`, and whether a name was left out for holding a secret. */
function plainFields(obj: Record<string, unknown>, basePath: string, max: number, mask: (s: string) => string): { fields: BlockField[]; secret: boolean } {
  const fields: BlockField[] = [];
  let secret = false;
  for (const [k, v] of Object.entries(obj)) {
    const p = childPath(basePath, k);
    if (mask(k) !== k || mask(p) !== p) {
      secret = true;
      continue;
    }
    if (fields.length >= max || !keyIsPathSafe(k) || (v !== null && typeof v === "object")) continue;
    fields.push({ path: p, label: labelForPath(p), format: guessFormat(v, p) });
  }
  return { fields, secret };
}

const isRecord = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);

function placeNewBlock(tool: Tool, block: ToolBlock, drop: AddAnswerOptions["drop"]): Tool {
  const sections = tool.layout?.sections;
  if (drop?.kind === "slot") {
    const withAdded = addBlock(tool.blocks, block, undefined, sections);
    const moved = moveBlock(withAdded, block.id, drop.target, sections);
    return { ...tool, blocks: moved };
  }
  // When adding without an explicit slot, place beside the last row if it has room and is not full-width, else new row.
  const blocks = addBlock(tool.blocks, block, undefined, sections);
  return { ...tool, blocks };
}

/**
 * Adds a field, nested object or list from a call's answer onto the tool page.
 * - `array`: adds a Table block (with columns from its items and list registration if needed).
 * - `object`: adds a Fields block with the object's scalar child fields.
 * - `primitive`: adds to the targeted/selected compatible block of the same call, or creates a new block.
 */
export function addAnswerField(tool: Tool, pick: AnswerPick, options: AddAnswerOptions): AddAnswerResult {
  const call = tool.calls.find((c) => c.id === pick.callId);
  const mask = options.mask ?? ((s: string) => s);
  const refused = (note: string): AddAnswerResult => ({ tool, blockId: "", description: note, note });
  if (mask(pick.path) !== pick.path) return refused(SECRET_NAME_REASON);
  const leftOut = (secret: boolean) => (secret ? { note: "Names that hold a secret were left out." } : {});
  const result = options.results[pick.callId];
  const sample = result?.state === "done" ? callBody(result) : undefined;
  const rawValue = sample !== undefined ? readAt(sample, pick.path) : undefined;
  const label = pick.path === "$" ? (call?.name || "Items") : labelForPath(pick.path);

  // 1. Array -> Table block
  if (pick.kind === "array") {
    const arr = Array.isArray(rawValue) ? rawValue : [];
    const first = arr.find(isRecord);
    const found = first ? plainFields(first, "$", MAX_TABLE_COLUMNS, mask) : { fields: [], secret: false };
    // The whole item as one column would draw the secret name with it.
    if (found.fields.length === 0 && found.secret) return refused("Not added: the names in these items hold a secret.");
    const columns: BlockField[] = found.fields.length > 0 ? found.fields : [{ path: "$", label: first ? "Item" : "Value", format: first ? "text" : guessFormat(arr[0], "$") }];
    let nextTool = tool;
    let listId: string | undefined;
    if (call && pick.path !== "$") {
      const existingList = call.lists?.find((l) => l.path === pick.path && !l.parentListId);
      if (existingList) {
        listId = existingList.id;
      } else if (!call.pickRow) {
        const added = addFoundList(nextTool, call.id, {
          path: pick.path,
          name: label,
          size: arr.length,
          first: isRecord(arr[0]) ? Object.fromEntries(Object.entries(arr[0]).filter(([k]) => mask(k) === k)) : arr[0],
          children: [],
        });
        nextTool = added.tool;
        listId = added.list?.id;
      }
    }
    const block = newBlock("table", 0, {
      title: label,
      callId: pick.callId,
      ...(listId ? { listId } : {}),
      fields: columns,
    });
    const placed = placeNewBlock(nextTool, block, options.drop);
    return { tool: placed, blockId: block.id, description: `Added table ${label}.`, ...leftOut(found.secret) };
  }

  // 2. Nested object -> Fields block with its scalar fields
  if (pick.kind === "object") {
    const { fields, secret } = isRecord(rawValue) ? plainFields(rawValue, pick.path, MAX_OBJECT_FIELDS, mask) : { fields: [], secret: false };
    if (fields.length === 0 && secret) return refused(`Not added: the names in ${label} hold a secret.`);
    const block = newBlock("fields", 0, {
      title: label,
      callId: pick.callId,
      fields: fields.length > 0 ? fields : [fieldFor(pick.path, sample)],
    });
    const placed = placeNewBlock(tool, block, options.drop);
    return { tool: placed, blockId: block.id, description: `Added ${label} block.`, ...leftOut(secret) };
  }

  // 3. Primitive field
  const targetBlockId = options.drop?.kind === "block" ? options.drop.blockId : options.drop?.kind === "slot" ? null : (options.selectedBlockId ?? null);
  const targetBlock = targetBlockId ? tool.blocks.find((b) => b.id === targetBlockId) : undefined;
  const field = fieldFor(pick.path, sample);

  if (targetBlock && (!targetBlock.callId || targetBlock.callId === pick.callId)) {
    if (targetBlock.type === "fields") {
      const exists = targetBlock.fields.some((f) => f.path === field.path && f.callId === undefined);
      const nextFields = exists ? targetBlock.fields : [...targetBlock.fields, field];
      const nextTool = updateBlock(tool, targetBlock.id, { callId: pick.callId, fields: nextFields });
      return {
        tool: nextTool,
        blockId: targetBlock.id,
        description: exists ? `${field.label} is already in ${targetBlock.title || "this block"}.` : `Added ${field.label} to ${targetBlock.title || "Fields"}.`,
      };
    }
    if (isSingleField(targetBlock.type)) {
      const nextTool = updateBlock(tool, targetBlock.id, { callId: pick.callId, fields: [field] });
      return { tool: nextTool, blockId: targetBlock.id, description: `Set ${targetBlock.title || targetBlock.type} to ${field.label}.` };
    }
    if (targetBlock.type === "table") {
      // If the path lies inside the table's list (e.g. `$.invoices[0].dueDate` -> `$.dueDate`), add it as a column.
      const list = targetBlock.listId ? call?.lists?.find((l) => l.id === targetBlock.listId) : call?.lists?.[0];
      const listPath = list?.path?.trim() || call?.pickRow?.listPath?.trim() || "$";
      const prefix = listPath === "$" ? /^\$\[\d+\]\./ : new RegExp(`^${listPath.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\[\\d+\\]\\.`);
      if (prefix.test(pick.path)) {
        const relPath = `$.${pick.path.replace(prefix, "")}`;
        const col: BlockField = { path: relPath, label: labelForPath(relPath), format: field.format };
        const exists = targetBlock.fields.some((f) => f.path === col.path && f.callId === undefined);
        const nextTool = updateBlock(tool, targetBlock.id, { callId: pick.callId, fields: exists ? targetBlock.fields : [...targetBlock.fields, col] });
        return {
          tool: nextTool,
          blockId: targetBlock.id,
          description: exists ? `${col.label} is already a column in ${targetBlock.title || "Table"}.` : `Added column ${col.label} to ${targetBlock.title || "Table"}.`,
        };
      }
    }
  }

  // Otherwise create a new block on the page (Number block for money/number? Fields block for general primitives so users can keep adding fields to it).
  const blockType = field.format === "money" || field.format === "number" ? "number" : "fields";
  const block = newBlock(blockType, 0, {
    title: field.label,
    callId: pick.callId,
    fields: [field],
  });
  const placed = placeNewBlock(tool, block, options.drop);
  return { tool: placed, blockId: block.id, description: `Added ${field.label} to the page.` };
}

/** Adds a Text, Image or JSON block for a non-JSON answer. */
export function addBlockForNonJson(tool: Tool, callId: string, type: "text" | "image" | "json"): AddAnswerResult {
  const call = tool.calls.find((c) => c.id === callId);
  const block = newBlock(type, 0, { title: call?.name || labelForPath(type), callId });
  const next = { ...tool, blocks: addBlock(tool.blocks, block, undefined, tool.layout?.sections) };
  return { tool: next, blockId: block.id, description: `Added ${type} block for ${call?.name || "call"}.` };
}

/** Adds an Action button block, wiring it to `preferCallId` or the first write call if one exists. */
export function addActionButton(tool: Tool, preferCallId?: string): AddAnswerResult {
  const writeCall = (preferCallId ? tool.calls.find((c) => c.id === preferCallId && c.write) : undefined) ?? tool.calls.find((c) => c.write);
  const base = blankBlock(tool, "action");
  const block: ToolBlock = writeCall ? { ...base, callId: writeCall.id, title: writeCall.name } : base;
  const next = { ...tool, blocks: addBlock(tool.blocks, block, undefined, tool.layout?.sections) };
  return { tool: next, blockId: block.id, description: `Added button ${block.title || "Action"}.` };
}

/** Finds a row that still has room for a dropped block/field, or returns null (new row). */
export function dropSlotAtEnd(tool: Tool, sectionId?: string): DropTarget {
  const blocks = tool.blocks.filter((b) => b.sectionId === sectionId);
  if (blocks.length === 0) return { kind: "new-row", index: 0, ...(sectionId ? { sectionId } : {}) };
  const lastRow = Math.max(...blocks.map((b) => b.row));
  if (rowHasRoom(tool.blocks, lastRow, undefined, sectionId)) {
    const count = blocks.filter((b) => b.row === lastRow).length;
    return { kind: "in-row", row: lastRow, position: count, ...(sectionId ? { sectionId } : {}) };
  }
  return { kind: "new-row", index: lastRow + 1, ...(sectionId ? { sectionId } : {}) };
}

// ---- "Turn red" quick rule helper -------------------------------------------

export type TurnRedOp = "" | "lt" | "lte" | "gt" | "gte" | "eq" | "ne" | "contains" | "empty";

export const TURN_RED_OPS: readonly { op: TurnRedOp; label: string; needsValue: boolean }[] = [
  { op: "", label: "Never", needsValue: false },
  { op: "lt", label: "below", needsValue: true },
  { op: "lte", label: "at most", needsValue: true },
  { op: "gt", label: "above", needsValue: true },
  { op: "gte", label: "at least", needsValue: true },
  { op: "eq", label: "equals", needsValue: true },
  { op: "ne", label: "not equal to", needsValue: true },
  { op: "contains", label: "contains", needsValue: true },
  { op: "empty", label: "empty", needsValue: false },
];

export interface TurnRedState {
  /** "other" is a rule this control has no words for. It is edited under More and left as it is here. */
  op: TurnRedOp | "other";
  value: string;
}

/** Reads the first critical colour rule on a field for the quick "Turn red" control. */
export function turnRedRule(rules: readonly FormatRule[] | undefined): TurnRedState {
  const hit = rules?.find((r) => r.tone === "critical");
  if (!hit) return { op: "", value: "" };
  const known = TURN_RED_OPS.find((o) => o.op === hit.when.op);
  return { op: known ? known.op : "other", value: hit.when.value ?? "" };
}

/** Updates or removes the first critical colour rule. Every other rule, a second critical one too, stays as it is. */
export function setTurnRedRule(rules: readonly FormatRule[] | undefined, next: TurnRedState): FormatRule[] {
  const list = [...(rules ?? [])];
  const idx = list.findIndex((r) => r.tone === "critical");
  if (next.op === "other") return list;
  if (next.op === "") {
    if (idx >= 0) list.splice(idx, 1);
    return list;
  }
  const meta = TURN_RED_OPS.find((o) => o.op === next.op);
  const rule: FormatRule = {
    tone: "critical",
    when: meta?.needsValue ? { op: next.op, value: next.value } : { op: next.op },
  };
  if (idx >= 0) list[idx] = rule;
  else list.unshift(rule);
  return list;
}
