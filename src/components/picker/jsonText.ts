// Lay out the source text to preserve numbers, escapes and repeated names.
import { checkCapturePath, MAX_CAPTURE_PARSE_CHARS, readJson, type CaptureSource } from "../../lib/capture";
import { childPath, keyIsPathSafe, labelForPath } from "../../lib/tools/builder";
import { MAX_CAPTURE_LABEL } from "../../lib/capture";
import { parsePath, readSteps } from "../../lib/testing/jsonPath";

export interface PickedValue {
  path: string;
  suggestedName: string;
  /** Raw sample. Mask before displaying. */
  sample: string | number | boolean | null;
}

export type PickUse =
  | { use: "column"; add: (v: PickedValue) => void }
  | { use: "variable"; add: (v: PickedValue, name: string) => void }
  | { use: "page"; add: (v: PickedValue) => void };

/** Cap indentation to avoid quadratic growth with nesting depth. */
const MAX_INDENT = 40;

interface Node {
  parent: Node | null;
  key: string | number;
  /** A later value with the same name replaced this one, so no path leads here. */
  replaced?: boolean;
}

export interface Line {
  /** Indent and name, such as `    "city": `. */
  pre: string;
  /** A value exactly as written, or a bracket. */
  val: string;
  post: string;
  kind: "string" | "number" | "boolean" | "null" | "open" | "close" | "empty";
  node: Node;
}

export type Layout = { ok: true; value: unknown; lines: Line[] } | { ok: false; reason: string };

const TOKEN = /\s*(?:([{}[\],:])|("[^"\\]*(?:\\[\s\S][^"\\]*)*")|([^\s{}[\],:"]+))/y;

export function layoutJson(answer: CaptureSource): Layout {
  const { body } = answer;
  // Match the input limits in evaluateCaptures.
  if (Math.max(body.length, answer.sizeBytes ?? 0) > MAX_CAPTURE_PARSE_CHARS) return { ok: false, reason: "This answer is too large to read values from." };
  if (answer.bodyBase64 !== undefined) return { ok: false, reason: "This answer is not text, so no value can be picked." };
  if (body.trim() === "") return { ok: false, reason: "This answer is empty." };
  const read = readJson(body);
  if (!read) {
    const cut = answer.sizeBytes !== undefined && answer.sizeBytes > new TextEncoder().encode(body).length;
    return { ok: false, reason: cut ? "This answer was cut short, so no value can be picked." : "This answer is not JSON, so no value can be picked." };
  }
  return { ok: true, value: read.value, lines: layoutLines(read.text) };
}

interface Frame {
  node: Node;
  list: boolean;
  count: number;
  seen: Map<string, Node>;
}

/** `source` must be valid JSON. */
function layoutLines(source: string): Line[] {
  const lines: Line[] = [];
  const stack: Frame[] = [];
  const root: Node = { parent: null, key: "" };
  let pos = 0;
  let name: { raw: string; key: string } | null = null;
  const next = () => {
    TOKEN.lastIndex = pos;
    const m = TOKEN.exec(source);
    if (m) pos = TOKEN.lastIndex;
    return m;
  };
  const indent = () => "  ".repeat(Math.min(stack.length, MAX_INDENT));
  for (let m = next(); m; m = next()) {
    const [, punct, string, word] = m;
    const top = stack[stack.length - 1];
    if (punct === ":") continue;
    if (punct === ",") {
      lines[lines.length - 1].post = ",";
      continue;
    }
    if (punct === "}" || punct === "]") {
      stack.pop();
      lines.push({ pre: indent(), val: punct, post: "", kind: "close", node: top.node });
      continue;
    }
    if (string !== undefined && top && !top.list && name === null) {
      name = { raw: string, key: string.includes("\\") ? (JSON.parse(string) as string) : string.slice(1, -1) };
      continue;
    }
    let node = root;
    if (top) {
      node = { parent: top.node, key: top.list ? top.count++ : name!.key };
      if (!top.list) {
        const earlier = top.seen.get(name!.key);
        if (earlier) earlier.replaced = true;
        top.seen.set(name!.key, node);
      }
    }
    const pre = name ? `${indent()}${name.raw}: ` : indent();
    name = null;
    if (punct === "{" || punct === "[") {
      const close = punct === "{" ? "}" : "]";
      const before = pos;
      if (next()?.[1] === close) {
        lines.push({ pre, val: punct + close, post: "", kind: "empty", node });
        continue;
      }
      pos = before;
      lines.push({ pre, val: punct, post: "", kind: "open", node });
      stack.push({ node, list: punct === "[", count: 0, seen: new Map() });
      continue;
    }
    const val = string ?? word;
    const kind = string !== undefined ? "string" : val === "null" ? "null" : val === "true" || val === "false" ? "boolean" : "number";
    lines.push({ pre, val, post: "", kind, node });
  }
  return lines;
}

export const isValue = (line: Line): boolean => line.kind === "string" || line.kind === "number" || line.kind === "boolean" || line.kind === "null";

function chain(node: Node): Node[] {
  const out: Node[] = [];
  for (let n: Node = node; n.parent; n = n.parent) out.push(n);
  return out.reverse();
}

export function pathOf(line: Line): string | null {
  let path = "$";
  for (const n of chain(line.node)) {
    if (typeof n.key === "string" && !keyIsPathSafe(n.key)) return null;
    path = childPath(path, n.key);
  }
  return path;
}

/** Significant digits of a number as written, without sign, point, exponent or padding zeros. */
const digits = (text: string) => text.replace(/[eE].*$/, "").replace(/[-.]/g, "").replace(/^0+|0+$/g, "");

function nameFor(line: Line, path: string): string {
  const nodes = chain(line.node);
  const items = nodes.flatMap(({ key }) => (typeof key === "number" ? [key === 0 ? "first item" : `item ${key + 1}`] : []));
  const named = nodes.some((n) => typeof n.key === "string");
  // A blank name would give an untitled column, which never shows.
  const base = named ? labelForPath(path).trim() || path.slice(1) : "";
  const full = [base, ...items].filter(Boolean).join(", ");
  return (full.charAt(0).toUpperCase() + full.slice(1)).slice(0, MAX_CAPTURE_LABEL);
}

type Pick = { ok: true; value: PickedValue } | { ok: false; reason: string };

export function pickLine(layout: Extract<Layout, { ok: true }>, line: Line): Pick {
  const no = (reason: string): Pick => ({ ok: false, reason });
  if (!isValue(line)) return no(`This is ${line.val.startsWith("[") || line.val === "]" ? "a whole list" : "an object"}. Pick one value inside it.`);
  for (let n: Node | null = line.node; n; n = n.parent) {
    if (n.replaced) return no("A later value with the same name replaces this one, so it cannot be picked.");
  }
  if (!line.node.parent) return no("The whole answer is this one value, so there is no path to it.");
  const path = pathOf(line);
  if (path === null) return no("A name on the way to this value cannot be written as a path.");
  const sample = JSON.parse(line.val) as string | number | boolean | null;
  if (line.kind === "number" && (!Number.isFinite(sample) || digits(line.val) !== digits(String(sample)))) {
    return no(`This number has more digits than the app can keep. It would be read as ${String(sample)}.`);
  }
  if (checkCapturePath(path) !== null || readSteps(layout.value, parsePath(path)) !== sample) return no("The path to this value cannot be read.");
  return { ok: true, value: { path, suggestedName: nameFor(line, path), sample } };
}
