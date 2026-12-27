import { storedHome } from "../library/projects";
import type { RequestLookup } from "../flows/flows";
import { newId } from "../ids";
import { requestPlaceholders } from "../request";
import { isArray, load, save } from "../storage";
import type { HttpMethod } from "../types";
import { chartListId, cleanChart } from "./chartSpec";
import { blockTakesRules, cleanRules } from "./formatRules";
import { cleanBlockSection, cleanBlockSpan, cleanLayout, rowFits } from "./layout";
import { eachPlaceholders, eachPlan, findList, itemNoun, mappingsIn } from "./lists";
import { orderCalls } from "./order";
import { cleanDerived, cleanInput, derivedError, inputRefs, newToolInput } from "./inputs";
import { cleanPaginate } from "./paginate";
import { fieldCanTrack } from "./trackable";
import { cleanTransforms } from "./transforms";
import {
  BLOCK_TYPES,
  FIELD_FORMATS,
  REFRESH_SECONDS,
  type BlockField,
  type BlockType,
  type FieldFormat,
  type ItemRule,
  type ListItemChoice,
  type ListRef,
  type PickRowSetting,
  type PlaceholderMapping,
  type RefreshSeconds,
  type RowsColumn,
  type Tool,
  type ToolBlock,
  type ToolEnvironment,
  type ToolCall,
  type ToolInput,
  type ToolList,
  type ToolProblem,
  type Where,
  MAX_CACHE_SECONDS,
} from "./types";

export const TOOLS_KEY = "rest-runner.tools";

const WRITE_METHODS: HttpMethod[] = ["POST", "PUT", "PATCH", "DELETE"];

/** Whether a call to a request with this method starts out as a write call. */
export function defaultIsWrite(method: HttpMethod): boolean {
  return WRITE_METHODS.includes(method);
}

export function newTool(name = "New tool"): Tool {
  return {
    id: newId(),
    name,
    description: "",
    inputs: [],
    calls: [],
    blocks: [],
    settings: { environment: { kind: "follow" }, runOnOpen: false, keepHistory: true },
  };
}

export function newInput<K extends ToolInput["kind"] = "text">(name: string, kind?: K): Extract<ToolInput, { kind: K }> {
  return newToolInput(name, kind);
}

export function newCall(requestId: string, name: string, method?: HttpMethod): ToolCall {
  return { id: newId(), name, requestId, mappings: {}, write: method ? defaultIsWrite(method) : false };
}

export function newBlock(type: BlockType, row: number, extra: Partial<ToolBlock> = {}): ToolBlock {
  return { id: newId(), type, title: "", fields: [], row, ...extra };
}

function str(v: unknown, fallback = ""): string {
  return typeof v === "string" ? v : fallback;
}

function isObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

/** `allowEach`: the mapping is a call's own value, the only place that may read "each item" (a "where" value or a block field may not). */
function cleanMapping(v: unknown, allowEach = false): PlaceholderMapping | null {
  if (!isObject(v)) return null;
  const m: PlaceholderMapping = {};
  if (typeof v.input === "string" && v.input !== "") m.input = v.input;
  if (isObject(v.call) && typeof v.call.callId === "string" && v.call.callId !== "") {
    const list = cleanListRef(v.call.list, allowEach);
    m.call = { callId: v.call.callId, path: str(v.call.path), ...(list ? { list } : {}) };
  }
  if (typeof v.fixed === "string") m.fixed = v.fixed;
  return Object.keys(m).length > 0 ? m : null;
}

// ---- lists ----

function cleanWhere(v: unknown): Where | null {
  if (!isObject(v) || typeof v.field !== "string") return null;
  return { field: v.field, op: v.op === "ne" ? "ne" : "eq", value: cleanMapping(v.value) ?? {} };
}

/** A rule for choosing an item. Null for anything that is not one. */
function cleanRule(v: unknown): ItemRule | null {
  if (!isObject(v)) return null;
  switch (v.kind) {
    case "none":
      return { kind: "none" };
    case "ask":
      return { kind: "ask" };
    case "index":
      return typeof v.index === "number" && Number.isInteger(v.index) ? { kind: "index", index: v.index } : null;
    case "where": {
      const w = cleanWhere(v);
      return w ? { kind: "where", ...w } : null;
    }
    default:
      return null;
  }
}

function cleanRowsChoice(v: Record<string, unknown>): ListItemChoice | null {
  const columns: RowsColumn[] = [];
  for (const c of Array.isArray(v.columns) ? v.columns : []) {
    if (!isObject(c) || typeof c.path !== "string") continue;
    columns.push({ path: c.path, label: str(c.label), format: FIELD_FORMATS.includes(c.format as never) ? (c.format as FieldFormat) : "text" });
  }
  if (columns.length === 0) return null;
  const where = cleanWhere(v.where);
  const max = typeof v.max === "number" && Number.isFinite(v.max) ? Math.min(100, Math.max(1, Math.floor(v.max))) : undefined;
  return { kind: "rows", columns, ...(max !== undefined ? { max } : {}), ...(where ? { where } : {}) };
}

function cleanItemChoice(v: unknown, allowEach = false, allowRows = false): ListItemChoice | null {
  if (!isObject(v)) return null;
  if (v.kind === "rows") return allowRows ? cleanRowsChoice(v) : null;
  if (v.kind === "each") return allowEach ? { kind: "each" } : null;
  if (v.kind === "all") {
    const where = cleanWhere(v.where);
    return { kind: "all", join: typeof v.join === "string" ? v.join : ", ", ...(where ? { where } : {}) };
  }
  if (v.kind === "count") {
    const where = cleanWhere(v.where);
    return { kind: "count", ...(where ? { where } : {}) };
  }
  return cleanRule(v);
}

function cleanListRef(v: unknown, allowEach = false, allowRows = false): ListRef | null {
  if (!isObject(v) || typeof v.listId !== "string" || v.listId === "") return null;
  const item = cleanItemChoice(v.item, allowEach, allowRows);
  return { listId: v.listId, ...(item ? { item } : {}) };
}

/**
 * The lists of a call. A list needs an id and a name; one that sits inside a list that is not there (or inside
 * itself) is dropped, since reading it from the whole response would give other values than were meant.
 */
function cleanLists(v: unknown): ToolList[] {
  const first: ToolList[] = [];
  const ids = new Set<string>();
  for (const l of Array.isArray(v) ? v : []) {
    if (!isObject(l) || typeof l.id !== "string" || l.id === "" || ids.has(l.id)) continue;
    ids.add(l.id);
    const transforms = cleanTransforms(l.transforms);
    first.push({
      id: l.id,
      name: str(l.name, "List"),
      path: str(l.path),
      ...(typeof l.parentListId === "string" && l.parentListId !== "" ? { parentListId: l.parentListId } : {}),
      labelPath: str(l.labelPath),
      choose: cleanRule(l.choose) ?? { kind: "none" },
      ...(typeof l.autoPickSingle === "boolean" ? { autoPickSingle: l.autoPickSingle } : {}),
      ...(transforms.length > 0 ? { transforms } : {}),
    });
  }
  const byId = new Map(first.map((l) => [l.id, l]));
  const sound = (l: ToolList): boolean => {
    const seen = new Set<string>([l.id]);
    for (let p = l.parentListId; p !== undefined; ) {
      const parent = byId.get(p);
      if (!parent || seen.has(p)) return false;
      seen.add(p);
      p = parent.parentListId;
    }
    return true;
  };
  return first.filter(sound);
}

function cleanPickRow(v: unknown): PickRowSetting | undefined {
  if (!isObject(v)) return undefined;
  return { listPath: str(v.listPath), labelPath: str(v.labelPath) };
}

function cleanCall(v: unknown): ToolCall | null {
  if (!isObject(v) || typeof v.id !== "string") return null;
  const mappings: Record<string, PlaceholderMapping> = {};
  if (isObject(v.mappings)) {
    for (const [k, m] of Object.entries(v.mappings)) {
      const c = cleanMapping(m, true);
      if (c) mappings[k] = c;
    }
  }
  const pickRow = cleanPickRow(v.pickRow);
  // A call has either pickRow or lists, never both: pickRow keeps its meaning.
  const lists = pickRow ? [] : cleanLists(v.lists);
  const write = v.write === true;
  const paginate = write ? undefined : cleanPaginate(v.paginate);
  const cacheSeconds = write ? undefined : cleanCacheSeconds(v.cacheSeconds);
  return {
    id: v.id,
    name: str(v.name, "Call"),
    requestId: str(v.requestId),
    mappings,
    write,
    ...(pickRow ? { pickRow } : {}),
    ...(lists.length > 0 ? { lists } : {}),
    ...(paginate ? { paginate } : {}),
    ...(cacheSeconds ? { cacheSeconds } : {}),
  };
}

export function cleanCacheSeconds(v: unknown): number | undefined {
  return typeof v === "number" && Number.isInteger(v) && v > 0 && v <= MAX_CACHE_SECONDS ? v : undefined;
}

function cleanField(v: unknown, type: BlockType): BlockField | null {
  if (!isObject(v)) return null;
  const inFieldsBlock = type === "fields";
  const inTableBlock = type === "table";
  const format = FIELD_FORMATS.includes(v.format as never) ? (v.format as BlockField["format"]) : "text";
  const list = cleanListRef(v.list, false, inFieldsBlock);
  const rules = blockTakesRules(type) ? cleanRules(v.rules) : [];
  const callId = typeof v.callId === "string" && v.callId !== "" ? v.callId : undefined;
  // An alert needs the history to compare with, so it is kept only on a field that keeps one.
  const track = v.track === true && fieldCanTrack(type, { format, list: list ?? undefined, callId });
  return {
    path: str(v.path),
    label: str(v.label),
    format,
    ...(rules.length > 0 ? { rules } : {}),
    ...(list ? { list } : {}),
    ...(callId ? { callId } : {}),
    ...(inTableBlock && v.hidden === true ? { hidden: true as const } : {}),
    ...(track ? { track: true as const } : {}),
    ...(track && v.alert === true ? { alert: true as const } : {}),
  };
}

function cleanBlock(v: unknown, index: number, validSectionIds: ReadonlySet<string>): ToolBlock | null {
  if (!isObject(v) || typeof v.id !== "string" || !BLOCK_TYPES.includes(v.type as never)) return null;
  const row = typeof v.row === "number" && Number.isFinite(v.row) ? Math.max(0, Math.floor(v.row)) : index;
  const span = cleanBlockSpan(v.span);
  const sectionId = cleanBlockSection(v.sectionId, validSectionIds);
  const fields = (Array.isArray(v.fields) ? v.fields : []).map((f) => cleanField(f, v.type as BlockType)).filter((f): f is BlockField => f !== null);
  const chart = v.type === "chart" ? cleanChart(v.chart) : undefined;
  return {
    id: v.id,
    type: v.type as BlockType,
    title: str(v.title),
    ...(typeof v.callId === "string" && v.callId !== "" ? { callId: v.callId } : {}),
    ...(typeof v.inputName === "string" && v.inputName !== "" ? { inputName: v.inputName } : {}),
    fields,
    ...(typeof v.text === "string" ? { text: v.text } : {}),
    ...(v.type === "text" && typeof v.pattern === "string" && v.pattern !== "" ? { pattern: v.pattern } : {}),
    ...(typeof v.listId === "string" && v.listId !== "" ? { listId: v.listId } : {}),
    ...(v.expandable === true && v.type === "table" ? { expandable: true } : {}),
    ...(chart ? { chart } : {}),
    row,
    ...(span !== undefined ? { span } : {}),
    ...(sectionId !== undefined ? { sectionId } : {}),
  };
}

function cleanRefresh(v: unknown): Tool["refresh"] {
  const seconds = isObject(v) ? v.everySeconds : undefined;
  return REFRESH_SECONDS.find((n) => n === seconds) !== undefined ? { everySeconds: seconds as RefreshSeconds } : undefined;
}

const lockedTo = (environmentId: string | null): ToolEnvironment => ({ kind: "locked", environmentId });

/** `saved`: what a tool without the field held. It predates the lock, so it becomes whatever `legacy` makes of that. */
function cleanEnvironment(saved: Record<string, unknown>, legacy: (environmentId: string | null) => ToolEnvironment): ToolEnvironment {
  const v = isObject(saved.environment) ? saved.environment : null;
  if (v?.kind === "follow") return { kind: "follow" };
  if (v?.kind === "locked") return lockedTo(typeof v.environmentId === "string" ? v.environmentId : null);
  return legacy(typeof saved.environmentId === "string" ? saved.environmentId : null);
}

/** Cleans tools that arrive in a file. An older file's "no environment" is not a lock anyone chose, so that tool follows the app. */
export function cleanImportedTools(input: unknown): Tool[] {
  return cleanTools(input, (id) => (id === null ? { kind: "follow" } : lockedTo(id)));
}

/**
 * Fills in anything missing from tools loaded from storage or an import, and drops what cannot be used. A stored tool saved
 * before the lock is locked to the environment it ran with.
 */
export function cleanTools(input: unknown, legacy: (environmentId: string | null) => ToolEnvironment = lockedTo): Tool[] {
  if (!Array.isArray(input)) return [];
  const seen = new Set<string>();
  const out: Tool[] = [];
  for (const t of input) {
    if (!isObject(t) || typeof t.id !== "string" || seen.has(t.id)) continue;
    seen.add(t.id);
    const s = isObject(t.settings) ? t.settings : {};
    const refresh = cleanRefresh(t.refresh);
    const derived = cleanDerived(t.derived);
    const layout = cleanLayout(t.layout);
    const validSectionIds = new Set(layout?.sections.map((sec) => sec.id) ?? []);
    const callIds = new Set<string>();
    const calls = (Array.isArray(t.calls) ? t.calls : []).map(cleanCall).filter((c): c is ToolCall => {
      if (!c || callIds.has(c.id)) return false;
      callIds.add(c.id);
      return true;
    });
    out.push({
      id: t.id,
      name: str(t.name, "Tool"),
      ...storedHome(t),
      description: str(t.description),
      inputs: (Array.isArray(t.inputs) ? t.inputs : []).map(cleanInput).filter((i): i is ToolInput => i !== null),
      ...(derived.length > 0 ? { derived } : {}),
      calls,
      blocks: (Array.isArray(t.blocks) ? t.blocks : []).map((b, i) => cleanBlock(b, i, validSectionIds)).filter((b): b is ToolBlock => b !== null),
      settings: {
        environment: cleanEnvironment(s, legacy),
        runOnOpen: s.runOnOpen === true,
        keepHistory: s.keepHistory !== false,
      },
      ...(refresh ? { refresh } : {}),
      ...(layout ? { layout } : {}),
    });
  }
  return out;
}

export function loadTools(): Tool[] {
  return cleanTools(load<unknown>(TOOLS_KEY, [], isArray));
}

/** Returns false when storage refused the value. */
export function saveTools(tools: Tool[]): boolean {
  return save(TOOLS_KEY, tools);
}

/** The placeholders of the call's request that the call maps, in the form orderCalls wants. Null when the request is missing. */
export function placeholdersForCall(call: ToolCall, findRequest: RequestLookup): string[] | null {
  const def = findRequest(call.requestId);
  return def ? requestPlaceholders(def) : null;
}

/** Everything wrong with a tool. Errors stop Look up; warnings only describe what will be skipped or ignored. */
/** Mappings, blocks and rules that read a list their call no longer has (it was removed in Build). */
function unknownListProblems(tool: Tool): ToolProblem[] {
  const out: ToolProblem[] = [];
  const calls = new Map(tool.calls.map((c) => [c.id, c]));
  const has = (callId: string | undefined, listId: string) => !!callId && !!calls.get(callId)?.lists?.some((l) => l.id === listId);
  const mappingOk = (m: PlaceholderMapping, depth = 0): boolean => {
    if (!m.call?.list) return true;
    const ref = m.call.list;
    if (!calls.has(m.call.callId)) return true; // reported as a removed call
    if (!has(m.call.callId, ref.listId)) return false;
    const c = ref.item;
    const w = c?.kind === "where" ? c : (c?.kind === "all" || c?.kind === "count") && c.where ? c.where : null;
    return depth > 8 || !w || mappingOk(w.value, depth + 1);
  };
  for (const c of tool.calls) {
    for (const [placeholder, m] of Object.entries(c.mappings)) {
      if (!mappingOk(m)) out.push({ level: "warning", code: "unknown-list", message: `${c.name}: {{${placeholder}}} reads a list that was removed.`, callId: c.id });
    }
    for (const l of c.lists ?? []) {
      if (l.choose.kind === "where" && !mappingOk(l.choose.value)) out.push({ level: "warning", code: "unknown-list", message: `${c.name}: the rule of ${l.name} reads a list that was removed.`, callId: c.id });
    }
  }
  for (const b of tool.blocks) {
    if (!b.callId || !calls.has(b.callId)) continue;
    const listId = b.type === "chart" ? chartListId(b.chart) : b.listId;
    const bad = (listId !== undefined && !has(b.callId, listId)) || b.fields.some((f) => f.list && !has(b.callId, f.list.listId));
    if (bad) out.push({ level: "warning", code: "unknown-list", message: `${b.title || "A block"} shows a list that was removed.`, blockId: b.id });
  }
  return out;
}

/** "device" for a call that runs once per item of a Devices list. */
function perItemNoun(tool: Tool, call: ToolCall): string {
  const plan = eachPlan(call);
  const list = plan ? findList(tool.calls.find((c) => c.id === plan.sourceId) ?? call, plan.listId) : undefined;
  return list ? itemNoun(list) : "item";
}

/** Calls that run once per item: only one value may do that, not a write call, nothing else reads them, and their answers belong in table columns. */
function perItemProblems(tool: Tool): ToolProblem[] {
  const out: ToolProblem[] = [];
  const perItem = new Map(tool.calls.filter((c) => eachPlan(c)).map((c) => [c.id, c]));
  for (const c of tool.calls) {
    if (eachPlaceholders(c).length > 1) out.push({ level: "error", code: "per-item-twice", message: `${c.name}: only one value can run it once per item, but ${eachPlaceholders(c).map((p) => `{{${p}}}`).join(" and ")} both do.`, callId: c.id });
    if (c.write && eachPlan(c)) out.push({ level: "error", code: "per-item-write", message: `${c.name} is a write call, so it cannot run once per ${perItemNoun(tool, c)}. Action buttons send one request.`, callId: c.id });
    const reads = new Set<string>();
    const consider = (m: PlaceholderMapping) => {
      for (const x of mappingsIn(m)) if (x.call && perItem.has(x.call.callId) && x.call.callId !== c.id) reads.add(x.call.callId);
    };
    Object.values(c.mappings).forEach(consider);
    for (const l of c.lists ?? []) if (l.choose.kind === "where") consider(l.choose.value);
    for (const id of reads) {
      const src = perItem.get(id)!;
      out.push({ level: "error", code: "reads-per-item", message: `${src.name} runs once per ${perItemNoun(tool, src)}; other calls can't read from it yet`, callId: c.id });
    }
  }
  for (const b of tool.blocks) {
    const call = b.callId ? tool.calls.find((c) => c.id === b.callId) : undefined;
    for (const f of b.fields) {
      if (f.callId === undefined) continue;
      const col = tool.calls.find((c) => c.id === f.callId);
      const plan = col ? eachPlan(col) : null;
      if (col && !(b.type === "table" && plan && plan.sourceId === b.callId && plan.listId === b.listId)) {
        out.push({ level: "warning", code: "per-item-column", message: `${b.title || "A table"} shows a column from ${col.name}, which does not run once per item of this table's list.`, blockId: b.id });
      }
    }
    if (call && eachPlan(call) && ["fields", "number", "status", "json", "text", "image", "chart"].includes(b.type)) {
      out.push({ level: "warning", code: "per-item-block", message: `${call.name} runs once per ${perItemNoun(tool, call)}, so this block has no single answer to show. Add its answers as columns to a table of that list instead.`, blockId: b.id });
    }
  }
  return out;
}

export function validateTool(tool: Tool, findRequest: RequestLookup): ToolProblem[] {
  const problems: ToolProblem[] = [];
  const order = orderCalls(tool.calls, (c) => placeholdersForCall(c, findRequest), tool.inputs);
  if (!order.ok) problems.push({ level: "error", code: "cycle", message: order.message, callId: order.cycle[0] });

  const inputNames = new Set<string>();
  for (const i of tool.inputs) {
    if (inputNames.has(i.name)) problems.push({ level: "error", code: "duplicate-input", message: `Two inputs are named ${i.name}.` });
    inputNames.add(i.name);
  }
  const callIds = new Set(tool.calls.map((c) => c.id));
  for (const i of tool.inputs) {
    if (i.kind !== "select-from-call") continue;
    const label = i.label || i.name;
    if (i.source.callId === "") problems.push({ level: "error", code: "invalid-input", message: `${label}: choose the request that gives its choices.` });
    else if (!callIds.has(i.source.callId)) problems.push({ level: "error", code: "invalid-input", message: `${label} reads its choices from a request that was removed.` });
  }
  (tool.derived ?? []).forEach((_, index) => {
    const message = derivedError(tool, index);
    if (message) problems.push({ level: "error", code: "bad-derived", message });
  });
  const refs = new Set(inputRefs(tool).map((r) => r.ref));
  for (const c of tool.calls) {
    if (!findRequest(c.requestId)) problems.push({ level: "warning", code: "missing-request", message: `${c.name}: Request missing.`, callId: c.id });
    for (const [placeholder, m] of Object.entries(c.mappings)) {
      if (m.input !== undefined && !refs.has(m.input)) {
        const range = tool.inputs.find((i) => i.kind === "date-range" && i.name === m.input);
        const message = range
          ? `${c.name}: {{${placeholder}}} uses ${range.name}, which holds two dates. Use ${range.name}.from or ${range.name}.to.`
          : `${c.name}: {{${placeholder}}} uses input ${m.input}, which does not exist.`;
        problems.push({ level: "warning", code: "unknown-input", message, callId: c.id });
      }
      if (m.call && !callIds.has(m.call.callId)) problems.push({ level: "warning", code: "unknown-call", message: `${c.name}: {{${placeholder}}} uses a call that was removed.`, callId: c.id });
    }
  }
  problems.push(...unknownListProblems(tool));
  problems.push(...perItemProblems(tool));
  const perRow = new Map<string, ToolBlock[]>();
  for (const b of tool.blocks) {
    const key = `${b.sectionId ?? ""}\u0000${b.row}`;
    perRow.set(key, [...(perRow.get(key) ?? []), b]);
    if (b.callId !== undefined && !callIds.has(b.callId)) problems.push({ level: "warning", code: "unknown-block-call", message: `${b.title || "A block"} uses a call that was removed.`, blockId: b.id });
  }
  for (const [, list] of perRow) {
    if (!rowFits(list)) {
      const row = list[0].row;
      problems.push({ level: "warning", code: "too-many-in-row", message: `Row ${row + 1} has ${list.length} blocks that do not fit side by side.` });
    }
  }
  return problems;
}

export function hasToolErrors(problems: ToolProblem[]): boolean {
  return problems.some((p) => p.level === "error");
}
