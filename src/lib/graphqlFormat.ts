/**
 * GraphQL text helpers for the editor: a tokenizer, a checker for brackets and strings, a formatter that keeps
 * comments, and a list of the operations a query holds. There is no schema, so nothing here knows whether a
 * field exists. {{placeholders}} count as names, so a query with placeholders still formats.
 */

export type GraphqlTokenKind = "name" | "number" | "string" | "block" | "comment" | "punct" | "placeholder";

export interface GraphqlToken {
  kind: GraphqlTokenKind;
  text: string;
  /** Offset of the token in the text. */
  from: number;
  /** Line breaks in the white space before the token. */
  breaks: number;
  /** A comma came before it (commas are optional in GraphQL, so this only keeps the user's own). */
  comma: boolean;
}

export interface GraphqlProblem {
  from: number;
  to: number;
  message: string;
}

const NAME_START = /[A-Za-z_]/;
const NAME_PART = /[A-Za-z0-9_]/;
const PUNCT = "!$&():=@[]{|}";

/** Splits text into tokens, or reports the first thing that cannot be a token (a string with no end, a stray character). */
export function tokenizeGraphql(text: string): { tokens: GraphqlToken[]; problem: GraphqlProblem | null } {
  const tokens: GraphqlToken[] = [];
  let i = 0;
  let breaks = 0;
  let comma = false;
  const push = (kind: GraphqlTokenKind, from: number, to: number) => {
    tokens.push({ kind, text: text.slice(from, to), from, breaks, comma });
    breaks = 0;
    comma = false;
    i = to;
  };
  while (i < text.length) {
    const ch = text[i];
    if (ch === "\n") {
      breaks += 1;
      i += 1;
    } else if (ch === " " || ch === "\t" || ch === "\r" || ch === "﻿") {
      i += 1;
    } else if (ch === ",") {
      comma = true;
      i += 1;
    } else if (ch === "#") {
      let end = i;
      while (end < text.length && text[end] !== "\n" && text[end] !== "\r") end += 1;
      push("comment", i, end);
    } else if (text.startsWith('"""', i)) {
      let end = i + 3;
      while (end < text.length && !(text.startsWith('"""', end) && text[end - 1] !== "\\")) end += 1;
      if (end >= text.length) return { tokens, problem: { from: i, to: text.length, message: "A block string has no closing \"\"\"" } };
      push("block", i, end + 3);
    } else if (ch === '"') {
      let end = i + 1;
      while (end < text.length && text[end] !== '"' && text[end] !== "\n") end += text[end] === "\\" ? 2 : 1;
      if (end >= text.length || text[end] !== '"') return { tokens, problem: { from: i, to: Math.min(end, text.length), message: "A string has no closing quote" } };
      push("string", i, end + 1);
    } else if (ch === "{" && text[i + 1] === "{") {
      const end = text.indexOf("}}", i + 2);
      const close = end === -1 ? -1 : text.slice(i + 2, end).search(/[{}\n]/);
      if (end !== -1 && close === -1) push("placeholder", i, end + 2);
      else push("punct", i, i + 1);
    } else if (text.startsWith("...", i)) {
      push("punct", i, i + 3);
    } else if (PUNCT.includes(ch)) {
      push("punct", i, i + 1);
    } else if (NAME_START.test(ch)) {
      let end = i + 1;
      while (end < text.length && NAME_PART.test(text[end])) end += 1;
      push("name", i, end);
    } else if (/[0-9-]/.test(ch)) {
      let end = i + 1;
      while (end < text.length && /[0-9.eE+-]/.test(text[end])) end += 1;
      push("number", i, end);
    } else {
      return { tokens, problem: { from: i, to: i + 1, message: `Unexpected character "${ch}"` } };
    }
  }
  return { tokens, problem: null };
}

const CLOSER_OF: Record<string, string> = { "(": ")", "[": "]", "{": "}" };

/** The first problem with brackets or strings, or null. This does not check field names or arguments: that needs a schema. */
export function findGraphqlProblem(text: string): GraphqlProblem | null {
  const { tokens, problem } = tokenizeGraphql(text);
  if (problem) return problem;
  const stack: GraphqlToken[] = [];
  for (const t of tokens) {
    if (t.kind !== "punct") continue;
    if (CLOSER_OF[t.text]) stack.push(t);
    else if (t.text === ")" || t.text === "]" || t.text === "}") {
      const open = stack.pop();
      if (!open) return { from: t.from, to: t.from + 1, message: `"${t.text}" has no matching opening bracket` };
      if (CLOSER_OF[open.text] !== t.text) return { from: t.from, to: t.from + 1, message: `"${t.text}" does not match the "${open.text}" before it` };
    }
  }
  const open = stack.pop();
  if (open) return { from: open.from, to: open.from + 1, message: `"${open.text}" is never closed` };
  return null;
}

/** Names of the operations in a query, in order ("" for an anonymous one). Fragments are not operations. */
export function graphqlOperations(text: string): string[] {
  const { tokens } = tokenizeGraphql(text);
  const ops: string[] = [];
  let depth = 0;
  let afterBlock = true;
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.kind === "comment") continue;
    if (t.kind === "punct" && (t.text === "{" || t.text === "(" || t.text === "[")) {
      if (depth === 0 && t.text === "{" && afterBlock) ops.push("");
      depth += 1;
    } else if (t.kind === "punct" && (t.text === "}" || t.text === ")" || t.text === "]")) {
      depth = Math.max(0, depth - 1);
      if (depth === 0) afterBlock = t.text === "}";
    } else if (depth === 0 && t.kind === "name" && (t.text === "query" || t.text === "mutation" || t.text === "subscription")) {
      const next = tokens[i + 1];
      ops.push(next && next.kind === "name" ? next.text : "");
      afterBlock = false;
    } else if (depth === 0 && t.kind === "name" && t.text === "fragment") {
      afterBlock = false;
    }
  }
  return ops;
}

/** Whether a space goes between two tokens on the same line. */
function spaceBetween(p: GraphqlToken, t: GraphqlToken, pp: GraphqlToken | undefined): boolean {
  if (p.kind === "punct") {
    if (p.text === "(" || p.text === "[" || p.text === "$" || p.text === "@") return false;
    if (p.text === "...") return t.kind === "name" && t.text === "on";
  }
  if (t.kind === "punct") {
    if (t.text === ")" || t.text === "]" || t.text === ":" || t.text === "!" || t.text === "(") return false;
    if (t.text === "[") return !(p.kind === "name" && !(pp && pp.kind === "punct" && pp.text === ":"));
  }
  return true;
}

interface Open {
  text: string;
  /** The indent level of the line the bracket was opened on. */
  lineIndent: number;
  /** A selection set (or the top of the document): one field per line. Everything else stays on its line unless the user broke it. */
  block: boolean;
}

/**
 * Formats a query: two-space indent, one field per line, selection sets opened on the line of their field, a blank line
 * between operations. Line breaks the user put inside (...) and [...] stay, and comments stay where they were.
 * Returns null when the text has an unclosed string or bracket, since the layout would be a guess.
 */
export function formatGraphql(text: string, indent = "  "): string | null {
  if (text.trim() === "") return null;
  if (findGraphqlProblem(text)) return null;
  const { tokens } = tokenizeGraphql(text);
  const stack: Open[] = [];
  let out = "";
  let lineStart = true;
  let wantBreak = false;
  let prev: GraphqlToken | undefined;
  let prev2: GraphqlToken | undefined;
  const levelFor = (closing: boolean): number => {
    const top = stack[stack.length - 1];
    if (!top) return 0;
    return closing ? top.lineIndent : top.lineIndent + 1;
  };
  const newline = (blank: boolean) => {
    if (out === "") return;
    out = out.replace(/[ \t]+$/, "");
    out += blank ? "\n\n" : "\n";
    lineStart = true;
  };
  const write = (s: string, level: number) => {
    if (lineStart) out += indent.repeat(level);
    out += s;
    lineStart = false;
  };
  const currentLevel = () => {
    const lineBegin = out.lastIndexOf("\n") + 1;
    const spaces = out.slice(lineBegin).match(/^ */)?.[0].length ?? 0;
    return Math.floor(spaces / indent.length);
  };

  let afterComment = false;
  const isOpen = (t: GraphqlToken | undefined) => !!t && t.kind === "punct" && !!CLOSER_OF[t.text];

  for (const t of tokens) {
    const top = stack[stack.length - 1];
    const inBlock = !top || (top.block && stack.every((s) => s.block));
    const closer = t.kind === "punct" && (t.text === ")" || t.text === "]" || t.text === "}");

    if (t.kind === "comment") {
      if (prev && t.breaks === 0 && !lineStart && !afterComment) {
        out += ` ${t.text}`;
      } else {
        newline(t.breaks >= 2 && inBlock && !!prev && !isOpen(prev) && !afterComment);
        write(t.text, levelFor(false));
      }
      wantBreak = true;
      afterComment = true;
      continue;
    }

    // Decide how this token starts: a new line (blank or not), or after a space or nothing.
    let breakBefore = false;
    let blank = false;
    if (!prev && afterComment) breakBefore = true;
    if (prev) {
      if (wantBreak) {
        breakBefore = afterComment || !(closer && prev.text === "{");
        blank = t.breaks >= 2 && inBlock && !closer && !isOpen(prev);
      } else if (closer) {
        if (t.text === "}" && inBlock) breakBefore = !(prev.kind === "punct" && prev.text === "{");
        else breakBefore = t.breaks > 0 && !isOpen(prev);
      } else if (!top) {
        // Between definitions: a blank line after a closed selection set.
        if (prev.kind === "punct" && prev.text === "}") {
          breakBefore = true;
          blank = true;
        }
      } else if (inBlock) {
        const startsField = t.kind === "name" || t.kind === "placeholder" || (t.kind === "punct" && t.text === "...");
        const typeCondition = prev.kind === "name" && prev.text === "on" && prev2?.kind === "punct" && prev2.text === "...";
        const fieldEnd = prev.kind === "name" || prev.kind === "placeholder" || (prev.kind === "punct" && (prev.text === ")" || prev.text === "}"));
        if (startsField && fieldEnd && !typeCondition) {
          breakBefore = true;
          blank = t.breaks >= 2;
        }
      } else if (t.breaks > 0) {
        breakBefore = true;
      }
    }

    if (breakBefore) newline(blank);
    wantBreak = false;
    afterComment = false;

    if (closer) {
      const open = stack.pop();
      const level = open ? open.lineIndent : 0;
      if (lineStart) write(t.text, level);
      else if (t.text === "}" && !inBlock && !(prev && prev.kind === "punct" && prev.text === "{")) out += ` ${t.text}`;
      else out += t.text;
    } else {
      const level = lineStart ? levelFor(false) : 0;
      if (!lineStart && prev) {
        let lead: string;
        if (t.comma && !inBlock) lead = ", ";
        // An inline "{" is written as "{ ", so what follows it needs no space of its own.
        else if (prev.kind === "punct" && prev.text === "{") lead = "";
        else lead = spaceBetween(prev, t, prev2) ? " " : "";
        out += lead;
      }
      write(t.text, level);
      if (t.kind === "punct" && CLOSER_OF[t.text]) {
        const lineIndent = lineStart ? level : currentLevel();
        const block = t.text === "{" && stack.every((s) => s.block);
        stack.push({ text: t.text, lineIndent, block });
        if (block) wantBreak = true;
        else if (t.text === "{") out += " ";
      }
    }
    prev2 = prev;
    prev = t;
  }
  // Remove the space an inline "{ " leaves in front of a "}" and any trailing blanks.
  return out.replace(/\{ \}/g, "{}").replace(/[ \t]+$/gm, "").replace(/\n+$/, "");
}
