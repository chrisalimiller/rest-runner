import { readPath } from "../testing/jsonPath";
import { isIsoDate, joinRange, localIsoDate, splitRange } from "./dates";
import { evaluateExpression, expressionError, expressionNames } from "./transforms";
import {
  INPUT_KINDS,
  type DerivedVariable,
  type InputSource,
  type Tool,
  type ToolInput,
  type ToolInputKind,
  type ToolProblem,
} from "./types";
import { valueText } from "./valueText";

/** What each kind is called where the user picks one. */
export const INPUT_KIND_LABELS: Record<ToolInputKind, string> = {
  text: "Text",
  dropdown: "Dropdown",
  number: "Number",
  date: "Date",
  "date-range": "Date range",
  toggle: "Switch (on or off)",
  "select-from-call": "Dropdown from a request",
};

export const MAX_DERIVED = 20;
export const MAX_CHOICES = 500;

function isObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

function str(v: unknown, fallback = ""): string {
  return typeof v === "string" ? v : fallback;
}

function finite(v: unknown): number | undefined {
  return typeof v === "number" && Number.isFinite(v) ? v : undefined;
}

export function emptySource(): InputSource {
  return { callId: "", listPath: "", labelPath: "", valuePath: "" };
}

/** A new input of a kind, with nothing set but what the kind needs. */
export function newToolInput<K extends ToolInputKind = "text">(name: string, kind?: K): Extract<ToolInput, { kind: K }> {
  const k: ToolInputKind = kind ?? "text";
  const base = { name, label: name };
  const made: ToolInput = k === "dropdown" ? { ...base, kind: k, options: [] } : k === "select-from-call" ? { ...base, kind: k, source: emptySource() } : { ...base, kind: k };
  return made as Extract<ToolInput, { kind: K }>;
}

/**
 * One input from stored data (a tools file, a draft, an import), or null when it is not one. A kind this app does not know is a
 * text input, as it was before the other kinds existed. Fields that do not belong to the kind are left out.
 */
export function cleanInput(v: unknown): ToolInput | null {
  if (!isObject(v) || typeof v.name !== "string") return null;
  const kind = INPUT_KINDS.find((k) => k === v.kind) ?? "text";
  // The order of the fields is the order they have always been written in, so a saved tool compares equal to itself.
  const head = { name: v.name, label: str(v.label, v.name) };
  const def = typeof v.default === "string" ? { default: v.default } : {};
  switch (kind) {
    case "dropdown":
      return { ...head, kind, ...def, options: Array.isArray(v.options) ? v.options.filter((o): o is string => typeof o === "string") : [] };
    case "number": {
      const min = finite(v.min);
      const max = finite(v.max);
      const step = finite(v.step);
      return { ...head, kind, ...def, ...(min !== undefined ? { min } : {}), ...(max !== undefined ? { max } : {}), ...(step !== undefined && step > 0 ? { step } : {}) };
    }
    case "toggle":
      return {
        ...head,
        kind,
        ...(v.default === "true" || v.default === "false" ? { default: v.default } : {}),
        ...(typeof v.onText === "string" && v.onText !== "" ? { onText: v.onText } : {}),
        ...(typeof v.offText === "string" && v.offText !== "" ? { offText: v.offText } : {}),
      };
    case "select-from-call": {
      const s = isObject(v.source) ? v.source : {};
      return { ...head, kind, ...def, source: { callId: str(s.callId), listPath: str(s.listPath), labelPath: str(s.labelPath), valuePath: str(s.valuePath) } };
    }
    default:
      return { ...head, kind, ...def };
  }
}

export function cleanDerived(v: unknown): DerivedVariable[] {
  return (Array.isArray(v) ? v : [])
    .filter((d): d is Record<string, unknown> => isObject(d) && typeof d.name === "string" && typeof d.expr === "string")
    .map((d) => ({ name: d.name as string, expr: d.expr as string }))
    .slice(0, MAX_DERIVED);
}

// ---- values ----

/** What an empty input holds: its default; a switch that has none is off. */
export function defaultValue(input: ToolInput): string {
  return input.default ?? (input.kind === "toggle" ? "false" : "");
}

/** The inputs a lookup runs with: what was typed, else the input's default, else empty. */
export function resolveInputs(tool: Pick<Tool, "inputs">, given: Record<string, string> = {}): Record<string, string> {
  const out: Record<string, string> = {};
  for (const i of tool.inputs) {
    const v = given[i.name];
    out[i.name] = v !== undefined && v !== "" ? v : defaultValue(i);
  }
  return out;
}

const NUMBER_TEXT = /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i;

/** Why a value is not good for the input, as a sentence, or null when it is (an empty value is: nothing was asked for). */
export function validateInput(input: ToolInput, value: string): string | null {
  const label = input.label || input.name;
  const text = value.trim();
  switch (input.kind) {
    case "number": {
      if (text === "") return null;
      if (!NUMBER_TEXT.test(text) || !Number.isFinite(Number(text))) return `${label} needs a number.`;
      const n = Number(text);
      if (input.min !== undefined && n < input.min) return `${label} must be ${input.min} or more.`;
      if (input.max !== undefined && n > input.max) return `${label} must be ${input.max} or less.`;
      return null;
    }
    case "date":
      return text === "" || isIsoDate(text) ? null : `${label} needs a date like 2026-12-15.`;
    case "date-range": {
      if (text === "") return null;
      const { from, to } = splitRange(text);
      if (from === "" || to === "") return `${label} needs both dates, from and to.`;
      if (!isIsoDate(from) || !isIsoDate(to)) return `${label} needs dates like 2026-12-15.`;
      return from > to ? `${label}: the first date must not be after the second.` : null;
    }
    case "toggle":
      return value === "true" || value === "false" ? null : `${label} must be on or off.`;
    default:
      return null;
  }
}

/** What a request gets from an input's value. A switch gives its on or off text; a range is two values (see mappingValues). */
function inputText(input: ToolInput, value: string): string {
  if (input.kind === "toggle") return value === "true" ? (input.onText ?? "true") : (input.offText ?? "false");
  return value;
}

// ---- derived values ----

const NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** The names an expression may read: every input but one filled from a request, a range as `name.from` and `name.to`. */
function readableNames(tool: Pick<Tool, "inputs">): Set<string> {
  const out = new Set<string>();
  for (const i of tool.inputs) {
    if (i.kind === "select-from-call") continue;
    if (i.kind === "date-range") {
      out.add(`${i.name}.from`);
      out.add(`${i.name}.to`);
    } else out.add(i.name);
  }
  return out;
}

/** What is wrong with the derived value at `index` however the inputs are filled (its name, or what its expression reads), or null. */
export function derivedError(tool: Pick<Tool, "inputs" | "derived">, index: number): string | null {
  const derived = tool.derived ?? [];
  const d = derived[index];
  const label = `Derived value ${d.name || "(unnamed)"}`;
  if (!NAME.test(d.name)) return `${label} needs a name made of letters, digits and _, starting with a letter.`;
  if (tool.inputs.some((i) => i.name === d.name || (i.kind === "date-range" && (d.name === `${i.name}.from` || d.name === `${i.name}.to`))) || derived.slice(0, index).some((o) => o.name === d.name)) {
    return `${label}: another input or derived value has this name.`;
  }
  const names = expressionNames(d.expr);
  if (names === null) return `${label}: ${expressionError(d.expr) ?? "The expression cannot be read"}.`;
  const known = readableNames(tool);
  for (const e of derived.slice(0, index)) known.add(e.name);
  for (const n of names) {
    if (known.has(n)) continue;
    const fromCall = tool.inputs.find((i) => i.kind === "select-from-call" && i.name === n);
    return `${label}: ${fromCall ? `${n} is filled from a request, so a derived value cannot use it` : `${n} is not an input or an earlier derived value`}.`;
  }
  return null;
}

/** The scope an expression reads: inputs by name (a range as { from, to }), then each derived value as it is worked out. */
function scopeOf(tool: Pick<Tool, "inputs">, resolved: Readonly<Record<string, string>>): Record<string, unknown> {
  const scope: Record<string, unknown> = {};
  for (const i of tool.inputs) {
    if (i.kind === "select-from-call") continue;
    const value = resolved[i.name] ?? "";
    scope[i.name] = i.kind === "date-range" ? splitRange(value) : value;
  }
  return scope;
}

export interface DerivedValues {
  /** By name, for the values that could be worked out. */
  values: Record<string, string>;
  /** Sentences, one for each value that could not be worked out. */
  errors: { name: string; message: string }[];
}

/**
 * Works the tool's derived values out in order, each able to read the inputs and the ones before it. `today` is an ISO date,
 * for tests; by default this computer's today. A value with a problem (see derivedError) is left out and listed in `errors`.
 */
export function evaluateDerived(tool: Pick<Tool, "inputs" | "derived">, resolved: Readonly<Record<string, string>>, today?: string): DerivedValues {
  const day = today ?? localIsoDate(new Date());
  const scope = scopeOf(tool, resolved);
  const out: DerivedValues = { values: {}, errors: [] };
  (tool.derived ?? []).forEach((d, index) => {
    const bad = derivedError(tool, index);
    if (bad) return void out.errors.push({ name: d.name, message: bad });
    const r = evaluateExpression(d.expr, scope, day);
    if (!r.ok) return void out.errors.push({ name: d.name, message: `Derived value ${d.name}: ${r.message}.` });
    scope[d.name] = r.value;
    out.values[d.name] = r.value;
  });
  return out;
}

/**
 * Every value a call's placeholder can be mapped to, by the name the mapping uses: the inputs (a range as `name.from` and
 * `name.to`, a switch as its on or off text, one filled from a request left to the engine) and the derived values.
 */
export function mappingValues(tool: Pick<Tool, "inputs" | "derived">, given: Record<string, string>, today?: string): Record<string, string> {
  const resolved = resolveInputs(tool, given);
  const out: Record<string, string> = {};
  for (const i of tool.inputs) {
    const value = resolved[i.name] ?? "";
    if (i.kind === "select-from-call") continue;
    if (i.kind === "date-range") {
      const { from, to } = splitRange(value);
      out[`${i.name}.from`] = from;
      out[`${i.name}.to`] = to;
    } else out[i.name] = inputText(i, value);
  }
  return { ...out, ...evaluateDerived(tool, resolved, today).values };
}

/** A name a mapping may use for an input or a derived value, and what it is called where the user picks one. */
export interface InputRef {
  ref: string;
  label: string;
}

export function inputRefs(tool: Pick<Tool, "inputs" | "derived">): InputRef[] {
  const out: InputRef[] = [];
  for (const i of tool.inputs) {
    const label = i.label || i.name;
    if (i.kind === "date-range") out.push({ ref: `${i.name}.from`, label: `${label} (from)` }, { ref: `${i.name}.to`, label: `${label} (to)` });
    else out.push({ ref: i.name, label });
  }
  for (const d of tool.derived ?? []) out.push({ ref: d.name, label: `${d.name} (worked out)` });
  return out;
}

/** The input a mapping's name belongs to: `dates.from` is the input `dates`. Null for a derived value or a name nothing has. */
export function inputOfRef(tool: Pick<Tool, "inputs">, ref: string): ToolInput | null {
  return tool.inputs.find((i) => i.name === ref || (i.kind === "date-range" && (ref === `${i.name}.from` || ref === `${i.name}.to`))) ?? null;
}

/** Whether a mapping may name this: an input, a part of a range, or a derived value. */
export function isInputRef(tool: Pick<Tool, "inputs" | "derived">, ref: string): boolean {
  return inputRefs(tool).some((r) => r.ref === ref);
}

/**
 * The problems that depend on what is typed now: a value that is not good for its input, and (once every input is good) a derived
 * value that cannot be worked out. All are errors: Look up does not start until they are fixed.
 */
export function inputProblems(tool: Pick<Tool, "inputs" | "derived">, given: Record<string, string>, today?: string): ToolProblem[] {
  const resolved = resolveInputs(tool, given);
  const out: ToolProblem[] = [];
  for (const i of tool.inputs) {
    const message = validateInput(i, resolved[i.name] ?? "");
    if (message) out.push({ level: "error", code: "invalid-input", message });
  }
  if (out.length > 0) return out;
  for (const e of evaluateDerived(tool, resolved, today).errors) out.push({ level: "error", code: "bad-derived", message: e.message });
  return out;
}

// ---- choices from a call ----

export interface InputChoice {
  value: string;
  label: string;
}

function textAt(item: unknown, path: string): string | null {
  const p = path.trim();
  if (p === "" || p === "$") return valueText(item);
  try {
    return valueText(readPath(item, p));
  } catch {
    return null;
  }
}

/** The choices a select-from-call input offers, read from the source call's response body. Empty when the list is not there. */
export function readChoices(source: InputSource, body: unknown): InputChoice[] {
  const path = source.listPath.trim();
  let list: unknown = body;
  if (path !== "" && path !== "$") {
    try {
      list = readPath(body, path);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(list)) return [];
  const seen = new Set<string>();
  const out: InputChoice[] = [];
  for (const item of list) {
    const label = textAt(item, source.labelPath);
    const value = source.valuePath.trim() === "" ? label : textAt(item, source.valuePath);
    if (value === null || seen.has(value)) continue;
    seen.add(value);
    out.push({ value, label: label ?? value });
    if (out.length >= MAX_CHOICES) break;
  }
  return out;
}

/** The value a select-from-call input holds once the choices are known: the one picked if it is still offered, else the first. */
export function chosenValue(choices: readonly InputChoice[], given: string): string {
  return choices.some((c) => c.value === given) ? given : (choices[0]?.value ?? "");
}

export { joinRange, splitRange };
