import { parsePath, readPath } from "../testing/jsonPath";
import { addDays, formatDate, localIsoDate, startOfMonth } from "./dates";
import type { EmptyReason } from "./responseValue";
import { AGGREGATE_FNS, TRANSFORM_OPS, type Aggregate, type Transform, type TransformOp } from "./types";
import { valueText } from "./valueText";

export const MAX_TRANSFORMS = 20;
export const MAX_EXPR_LENGTH = 500;
const MAX_EXPR_DEPTH = 32;

export const GROUP_KEY = "key";

export type TransformResult = { ok: true; items: unknown[] } | { ok: false; reason: EmptyReason };

function isNumeric(text: string): boolean {
  return text.trim() !== "" && Number.isFinite(Number(text));
}

function roundFloatNoise(n: number): number | undefined {
  return Number.isFinite(n) ? Number(n.toPrecision(12)) : undefined;
}

function numberAt(item: unknown, path: string): number | undefined {
  return asNumber(safeRead(item, path));
}

function asNumber(v: unknown): number | undefined {
  if (typeof v === "number") return Number.isFinite(v) ? v : undefined;
  return typeof v === "string" && isNumeric(v) ? Number(v) : undefined;
}

function safeRead(item: unknown, path: string): unknown {
  try {
    return readPath(item, path);
  } catch {
    return undefined;
  }
}

function pathError(path: string): string | null {
  try {
    parsePath(path);
    return null;
  } catch (e) {
    return e instanceof Error ? e.message : "The path cannot be read";
  }
}

type Expr =
  | { t: "num"; v: number }
  | { t: "str"; v: string }
  | { t: "path"; path: string }
  | { t: "neg"; e: Expr }
  | { t: "bin"; op: "+" | "-" | "*" | "/"; l: Expr; r: Expr }
  | { t: "call"; name: string; args: Expr[] };

type Token = { k: "num"; v: number; at: number } | { k: "str"; v: string; at: number } | { k: "path"; v: string; at: number } | { k: "op"; v: "+" | "-" | "*" | "/" | "(" | ")" | ","; at: number };

/** The functions an expression may call, with how many arguments each takes (`min` to `max`). See callFunction for what they do. */
const FUNCTIONS = new Map<string, { min: number; max: number; usage: string }>([
  ["today", { min: 0, max: 0, usage: "today()" }],
  ["daysAgo", { min: 1, max: 1, usage: "daysAgo(n)" }],
  ["startOfMonth", { min: 0, max: 1, usage: "startOfMonth() or startOfMonth(date)" }],
  ["format", { min: 2, max: 2, usage: 'format(date, "yyyy-MM-dd")' }],
]);

const PLAIN_NAME = /^[A-Za-z_$][\w$]*$/;

class ExprError extends Error {}

const PATH_CHAR = /[A-Za-z0-9_$.]/;

function tokenize(src: string): Token[] {
  const out: Token[] = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (/\s/.test(ch)) {
      i += 1;
    } else if (/\d/.test(ch)) {
      const m = /^\d+(\.\d+)?/.exec(src.slice(i))!;
      if (/[A-Za-z_$]/.test(src[i + m[0].length] ?? "")) throw new ExprError(`Unexpected "${src[i + m[0].length]}" after the number at position ${i + 1}`);
      out.push({ k: "num", v: Number(m[0]), at: i });
      i += m[0].length;
    } else if (ch === '"' || ch === "'") {
      let j = i + 1;
      let text = "";
      while (j < src.length && src[j] !== ch) {
        if (src[j] === "\\" && j + 1 < src.length) j += 1;
        text += src[j];
        j += 1;
      }
      if (j >= src.length) throw new ExprError(`The text starting at position ${i + 1} is not closed`);
      out.push({ k: "str", v: text, at: i });
      i = j + 1;
    } else if ("+-*/(),".includes(ch)) {
      out.push({ k: "op", v: ch as Extract<Token, { k: "op" }>["v"], at: i });
      i += 1;
    } else if (/[A-Za-z_$]/.test(ch)) {
      let j = i;
      while (j < src.length) {
        if (PATH_CHAR.test(src[j])) j += 1;
        else if (src[j] === "[") {
          let q: string | null = null;
          let k = j + 1;
          while (k < src.length && (q !== null || src[k] !== "]")) {
            if (q === null && (src[k] === '"' || src[k] === "'")) q = src[k];
            else if (q !== null && src[k] === q) q = null;
            k += 1;
          }
          if (k >= src.length) throw new ExprError(`Missing ] in the field starting at position ${i + 1}`);
          j = k + 1;
        } else break;
      }
      const path = src.slice(i, j);
      const bad = pathError(path);
      if (bad) throw new ExprError(bad);
      out.push({ k: "path", v: path, at: i });
      i = j;
    } else {
      throw new ExprError(`Unexpected "${ch}" at position ${i + 1}`);
    }
  }
  return out;
}

function parseTokens(tokens: Token[]): Expr {
  let pos = 0;
  const peek = () => tokens[pos];
  const isOp = (t: Token | undefined, ...ops: string[]) => t?.k === "op" && ops.includes(t.v);

  const primary = (depth: number): Expr => {
    const t = tokens[pos++];
    if (!t) throw new ExprError("The expression ends too soon");
    if (t.k === "num") return { t: "num", v: t.v };
    if (t.k === "str") return { t: "str", v: t.v };
    if (t.k === "path") {
      if (!isOp(tokens[pos], "(")) return { t: "path", path: t.v };
      const fn = FUNCTIONS.get(t.v);
      if (!PLAIN_NAME.test(t.v) || !fn) throw new ExprError(`"${t.v}" is not a function. Functions: ${[...FUNCTIONS.values()].map((f) => f.usage).join(", ")}`);
      if (depth >= MAX_EXPR_DEPTH) throw new ExprError("Brackets nest too deeply");
      pos += 1;
      const args: Expr[] = [];
      if (!isOp(tokens[pos], ")")) {
        for (;;) {
          args.push(sum(depth + 1));
          if (isOp(tokens[pos], ",")) pos += 1;
          else break;
        }
      }
      if (!isOp(tokens[pos], ")")) throw new ExprError(`Missing ) after the values of ${t.v}( at position ${t.at + 1}`);
      pos += 1;
      if (args.length < fn.min || args.length > fn.max) throw new ExprError(`${t.v} is written ${fn.usage}`);
      return { t: "call", name: t.v, args };
    }
    if (t.v === "(") {
      if (depth >= MAX_EXPR_DEPTH) throw new ExprError("Brackets nest too deeply");
      const inner = sum(depth + 1);
      if (!isOp(tokens[pos], ")")) throw new ExprError(`Missing ) for the ( at position ${t.at + 1}`);
      pos += 1;
      return inner;
    }
    throw new ExprError(`Unexpected "${t.v}" at position ${t.at + 1}`);
  };
  const unary = (depth: number): Expr => {
    if (isOp(peek(), "-")) {
      if (depth >= MAX_EXPR_DEPTH) throw new ExprError("Too many minus signs in a row");
      pos += 1;
      return { t: "neg", e: unary(depth + 1) };
    }
    return primary(depth);
  };
  const product = (depth: number): Expr => {
    let left = unary(depth);
    while (isOp(peek(), "*", "/")) {
      const op = (tokens[pos++] as Extract<Token, { k: "op" }>).v as "*" | "/";
      left = { t: "bin", op, l: left, r: unary(depth) };
    }
    return left;
  };
  const sum = (depth: number): Expr => {
    let left = product(depth);
    while (isOp(peek(), "+", "-")) {
      const op = (tokens[pos++] as Extract<Token, { k: "op" }>).v as "+" | "-";
      left = { t: "bin", op, l: left, r: product(depth) };
    }
    return left;
  };

  const expr = sum(0);
  const rest = tokens[pos];
  if (rest) throw new ExprError(`Unexpected "${rest.v}" at position ${rest.at + 1}`);
  return expr;
}

export function parseExpression(src: string): { ok: true; expr: Expr } | { ok: false; message: string } {
  if (src.trim() === "") return { ok: false, message: "The expression is empty" };
  if (src.length > MAX_EXPR_LENGTH) return { ok: false, message: `The expression is longer than ${MAX_EXPR_LENGTH} characters` };
  try {
    return { ok: true, expr: parseTokens(tokenize(src)) };
  } catch (e) {
    return { ok: false, message: e instanceof ExprError ? e.message : "The expression cannot be read" };
  }
}

export function expressionError(src: string): string | null {
  const r = parseExpression(src);
  return r.ok ? null : r.message;
}

type Val = number | string | undefined;

/** What an expression may ask about the world: today, as an ISO date. Tests pass a fixed day. */
export interface EvalContext {
  today: string;
}

function defaultContext(): EvalContext {
  return { today: localIsoDate(new Date()) };
}

function callFunction(name: string, args: Val[], ctx: EvalContext): Val {
  if (args.some((a) => a === undefined)) return undefined;
  const text = (v: Val) => (typeof v === "string" ? v : undefined);
  switch (name) {
    case "today":
      return ctx.today;
    case "daysAgo": {
      const n = asNumber(args[0]);
      return n === undefined ? undefined : (addDays(ctx.today, -n) ?? undefined);
    }
    case "startOfMonth":
      return startOfMonth(args.length === 0 ? ctx.today : (text(args[0]) ?? "")) ?? undefined;
    case "format": {
      const pattern = text(args[1]);
      return pattern === undefined ? undefined : (formatDate(text(args[0]) ?? "", pattern) ?? undefined);
    }
    default:
      return undefined;
  }
}

function evaluate(e: Expr, item: unknown, ctx: EvalContext): Val {
  switch (e.t) {
    case "num":
    case "str":
      return e.v;
    case "path": {
      const v = safeRead(item, e.path);
      if (typeof v === "number") return Number.isFinite(v) ? v : undefined;
      if (typeof v === "string") return v;
      return typeof v === "boolean" ? String(v) : undefined;
    }
    case "neg": {
      const n = asNumber(evaluate(e.e, item, ctx));
      return n === undefined ? undefined : roundFloatNoise(-n);
    }
    case "call":
      return callFunction(e.name, e.args.map((a) => evaluate(a, item, ctx)), ctx);
    case "bin": {
      const l = evaluate(e.l, item, ctx);
      const r = evaluate(e.r, item, ctx);
      if (l === undefined || r === undefined) return undefined;
      if (e.op === "+" && (typeof l === "string" || typeof r === "string")) return `${l}${r}`;
      const a = asNumber(l);
      const b = asNumber(r);
      if (a === undefined || b === undefined) return undefined;
      switch (e.op) {
        case "+":
          return roundFloatNoise(a + b);
        case "-":
          return roundFloatNoise(a - b);
        case "*":
          return roundFloatNoise(a * b);
        case "/":
          return b === 0 ? undefined : roundFloatNoise(a / b);
      }
    }
  }
}

type Step = (items: unknown[]) => unknown[];

const STEP_NAMES: Record<Transform["kind"], string> = { where: "filter", sort: "sort", limit: "limit", group: "group", compute: "compute" };

function textMatches(item: unknown, path: string, op: TransformOp, wanted: string): boolean {
  const text = valueText(safeRead(item, path));
  switch (op) {
    case "exists":
      return text !== null;
    case "eq":
    case "ne": {
      const have = text ?? "";
      const same = have === wanted || (isNumeric(have) && isNumeric(wanted) && Number(have) === Number(wanted));
      return op === "eq" ? same : !same;
    }
    case "contains":
      return text !== null && text.toLowerCase().includes(wanted.toLowerCase());
    default: {
      if (text === null) return false;
      const both = isNumeric(text) && isNumeric(wanted);
      const diff = both ? Number(text) - Number(wanted) : text < wanted ? -1 : text > wanted ? 1 : 0;
      return op === "gt" ? diff > 0 : op === "gte" ? diff >= 0 : op === "lt" ? diff < 0 : diff <= 0;
    }
  }
}

function compareText(a: string, b: string): number {
  if (isNumeric(a) && isNumeric(b)) return Number(a) - Number(b);
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
}

// Math.min(...nums) throws above about 125,000 values (the call stack), and a list can be longer than that.
const lowest = (nums: readonly number[]) => nums.reduce((lo, n) => (n < lo ? n : lo));
const highest = (nums: readonly number[]) => nums.reduce((hi, n) => (n > hi ? n : hi));

function aggregateOf(a: Aggregate, items: readonly unknown[]): number | undefined {
  if (a.fn === "count") return a.path !== undefined && a.path !== "" ? items.filter((it) => valueText(safeRead(it, a.path!)) !== null).length : items.length;
  const nums = items.map((it) => numberAt(it, a.path)).filter((n): n is number => n !== undefined);
  switch (a.fn) {
    case "sum":
      return roundFloatNoise(nums.reduce((t, n) => t + n, 0));
    case "avg":
      return nums.length > 0 ? roundFloatNoise(nums.reduce((t, n) => t + n, 0) / nums.length) : undefined;
    case "min":
      return nums.length > 0 ? lowest(nums) : undefined;
    case "max":
      return nums.length > 0 ? highest(nums) : undefined;
  }
}

function groupRow(by: string, aggregates: readonly Aggregate[], items: readonly unknown[], key: unknown): Record<string, unknown> {
  const fields: [string, unknown][] = by.trim() === "" ? [] : [[GROUP_KEY, key]];
  for (const a of aggregates) {
    const v = aggregateOf(a, items);
    if (v !== undefined) fields.push([a.name, v]);
  }
  return Object.fromEntries(fields);
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

function compile(step: Transform): Step | string {
  switch (step.kind) {
    case "where": {
      const bad = pathError(step.path);
      if (bad) return bad;
      if (!TRANSFORM_OPS.includes(step.op)) return `"${String(step.op)}" is not a comparison`;
      return (items) => items.filter((it) => textMatches(it, step.path, step.op, step.value));
    }
    case "sort": {
      const bad = pathError(step.path);
      if (bad) return bad;
      const sign = step.dir === "desc" ? -1 : 1;
      return (items) => {
        const keyed = items.map((item) => ({ item, key: valueText(safeRead(item, step.path)) }));
        // Items with nothing at the path go last, whichever way the rest is ordered. Array.sort is stable.
        keyed.sort((a, b) => (a.key === null ? (b.key === null ? 0 : 1) : b.key === null ? -1 : sign * compareText(a.key, b.key)));
        return keyed.map((k) => k.item);
      };
    }
    case "limit": {
      if (!Number.isInteger(step.count) || step.count < 0) return "The limit must be a whole number, 0 or more";
      return (items) => items.slice(0, step.count);
    }
    case "group": {
      const bad = pathError(step.by);
      if (bad) return bad;
      const names = new Set<string>();
      for (const a of step.aggregates) {
        const name = a.name.trim();
        if (name === "") return "A number has no name";
        if (name === GROUP_KEY && step.by.trim() !== "") return `"${GROUP_KEY}" is taken by the group's value; name this number something else`;
        if (names.has(name)) return `Two numbers are both called "${name}"`;
        names.add(name);
        if (!AGGREGATE_FNS.includes(a.fn)) return `"${String(a.fn)}" is not a way to add up`;
        const badPath = a.path === undefined ? null : pathError(a.path);
        if (badPath) return badPath;
      }
      return (items) => {
        if (step.by.trim() === "") return [groupRow("", step.aggregates, items, undefined)];
        const groups = new Map<string | null, { key: unknown; items: unknown[] }>();
        for (const it of items) {
          const raw = safeRead(it, step.by);
          const text = valueText(raw);
          const g = groups.get(text) ?? { key: text === null ? null : raw, items: [] };
          g.items.push(it);
          groups.set(text, g);
        }
        return [...groups.values()].map((g) => groupRow(step.by, step.aggregates, g.items, g.key));
      };
    }
    case "compute": {
      const name = step.name.trim();
      if (name === "") return "The new field has no name";
      const parsed = parseExpression(step.expr);
      if (!parsed.ok) return parsed.message;
      const ctx = defaultContext();
      return (items) =>
        items.map((it) => {
          if (!isRecord(it)) return it;
          const { [name]: _replaced, ...rest } = it;
          void _replaced;
          const value = evaluate(parsed.expr, it, ctx);
          return value === undefined ? rest : { ...rest, [name]: value };
        });
    }
  }
}

export function transformError(step: Transform): string | null {
  const c = compile(step);
  return typeof c === "string" ? c : null;
}

export function applyTransforms(items: readonly unknown[], transforms: readonly Transform[] | undefined): TransformResult {
  if (!transforms || transforms.length === 0) return { ok: true, items: [...items] };
  const steps: Step[] = [];
  for (const [i, t] of transforms.entries()) {
    const c = compile(t);
    if (typeof c === "string") return { ok: false, reason: { kind: "bad-transform", message: `Step ${i + 1} (${STEP_NAMES[t.kind]}): ${c}` } };
    steps.push(c);
  }
  return { ok: true, items: steps.reduce<unknown[]>((current, run) => run(current), [...items]) };
}

/** What one step did. `items` is what the next step reads; "after-failed" ran but has no count, because an earlier step could not run. */
export type StepTrace = { items: unknown[] } & ({ status: "ok"; after: number } | { status: "failed"; error: string } | { status: "after-failed" });

/** How many items the step left, or null when an earlier or its own failure makes that unknown. */
export function countAfter(t: StepTrace): number | null {
  return t.status === "ok" ? t.after : null;
}

export function traceTransforms(items: readonly unknown[], transforms: readonly Transform[]): StepTrace[] {
  let current: unknown[] = [...items];
  let broken = false;
  return transforms.map((t) => {
    const c = compile(t);
    if (typeof c === "string") {
      broken = true;
      return { status: "failed", error: c, items: current };
    }
    current = c(current);
    return broken ? { status: "after-failed", items: current } : { status: "ok", after: current.length, items: current };
  });
}

function isObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

function parseAggregate(v: unknown): Aggregate | null {
  if (!isObject(v) || typeof v.name !== "string" || !AGGREGATE_FNS.includes(v.fn as never)) return null;
  const path = typeof v.path === "string" ? v.path : undefined;
  if (v.fn === "count") return path !== undefined ? { name: v.name, fn: "count", path } : { name: v.name, fn: "count" };
  return path !== undefined ? { name: v.name, fn: v.fn as Exclude<Aggregate["fn"], "count">, path } : null;
}

/** One step from stored data, or null when it is not one that can run. An unknown comparison or direction is not guessed at. */
export function parseTransform(v: unknown): Transform | null {
  if (!isObject(v)) return null;
  let step: Transform | null = null;
  switch (v.kind) {
    case "where":
      if (typeof v.path === "string" && TRANSFORM_OPS.includes(v.op as never)) {
        const value = typeof v.value === "string" ? v.value : typeof v.value === "number" ? String(v.value) : v.op === "exists" ? "" : null;
        if (value !== null) step = { kind: "where", path: v.path, op: v.op as TransformOp, value };
      }
      break;
    case "sort":
      if (typeof v.path === "string" && (v.dir === "asc" || v.dir === "desc")) step = { kind: "sort", path: v.path, dir: v.dir };
      break;
    case "limit":
      if (typeof v.count === "number") step = { kind: "limit", count: v.count };
      break;
    case "group": {
      const aggregates = Array.isArray(v.aggregates) ? v.aggregates.map(parseAggregate) : null;
      if (typeof v.by === "string" && aggregates && aggregates.every((a): a is Aggregate => a !== null)) step = { kind: "group", by: v.by, aggregates };
      break;
    }
    case "compute":
      if (typeof v.name === "string" && typeof v.expr === "string") step = { kind: "compute", name: v.name, expr: v.expr };
      break;
  }
  return step && transformError(step) === null ? step : null;
}

export function cleanTransforms(v: unknown): Transform[] {
  return (Array.isArray(v) ? v : []).map(parseTransform).filter((t): t is Transform => t !== null).slice(0, MAX_TRANSFORMS);
}

// ---- one expression on its own (a derived value of a tool) ----

function namesIn(e: Expr, out: Set<string>): void {
  if (e.t === "path") out.add(e.path);
  else if (e.t === "neg") namesIn(e.e, out);
  else if (e.t === "bin") {
    namesIn(e.l, out);
    namesIn(e.r, out);
  } else if (e.t === "call") e.args.forEach((a) => namesIn(a, out));
}

/** The names (inputs and other values, with their paths: `dates.from`) an expression reads. Null when it cannot be read. */
export function expressionNames(src: string): string[] | null {
  const parsed = parseExpression(src);
  if (!parsed.ok) return null;
  const out = new Set<string>();
  namesIn(parsed.expr, out);
  return [...out];
}

function usesCall(e: Expr): boolean {
  return e.t === "call" || (e.t === "neg" && usesCall(e.e)) || (e.t === "bin" && (usesCall(e.l) || usesCall(e.r)));
}

/** Whether the expression calls a function (today(), daysAgo(n), ...), which a tools file older than version 6 cannot read. */
export function expressionCallsFunction(src: string): boolean {
  const parsed = parseExpression(src);
  return parsed.ok && usesCall(parsed.expr);
}

export type ExpressionResult = { ok: true; value: string } | { ok: false; message: string };

/**
 * Works out one expression against `scope` (names to text, or to `{ from, to }` for a range: `dates.from`), as text.
 * A name the scope does not have, or a value the expression cannot use (a number that is not one, a date that is not one), says so.
 */
export function evaluateExpression(src: string, scope: Record<string, unknown>, today: string = defaultContext().today): ExpressionResult {
  const parsed = parseExpression(src);
  if (!parsed.ok) return { ok: false, message: parsed.message };
  const names = new Set<string>();
  namesIn(parsed.expr, names);
  for (const name of names) {
    if (safeRead(scope, name) === undefined) return { ok: false, message: `${name} has no value (it is not an input or an earlier derived value, or it is empty)` };
  }
  const value = evaluate(parsed.expr, scope, { today });
  if (value === undefined) return { ok: false, message: "It has no value: a number or date it uses is not valid" };
  return { ok: true, value: typeof value === "number" ? String(value) : value };
}
