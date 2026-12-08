/**
 * Indent rainbow: tints each level of leading indentation in a code view with a faint band, cycling through four colours
 * (like the VS Code extension of the same name). This file works out the bands; the editor and the read-only views paint them.
 */
import { isBoolean, load, save } from "./storage";

/** How many band colours there are (--ir-0 ... --ir-3) before they repeat. */
export const INDENT_COLORS = 4;
/** Texts longer than this are left uncoloured, so a huge response never stalls the page. */
export const MAX_INDENT_CHARS = 2_000_000;

export interface IndentBand {
  /** The whitespace this band covers. */
  text: string;
  /** Colour index, 0 to INDENT_COLORS - 1. A leftover that is not a whole level has none. */
  color: number | null;
}

function gcd(a: number, b: number): number {
  return b === 0 ? a : gcd(b, a % b);
}

/** The width of one indent level in spaces: the greatest common divisor of the space indents, or 2 when there are none. */
export function guessIndentUnit(text: string): number {
  let g = 0;
  for (const m of text.matchAll(/^( +)(?=[^ \t\r\n])/gm)) {
    g = gcd(g, m[1].length);
    if (g === 1) break;
  }
  return g === 0 ? 2 : Math.min(g, 8);
}

/** Splits one line's leading whitespace into bands. A tab is one level; `unit` spaces are one level. */
export function indentBands(leading: string, unit: number): IndentBand[] {
  const out: IndentBand[] = [];
  let level = 0;
  let i = 0;
  while (i < leading.length) {
    if (leading[i] === "\t") {
      out.push({ text: "\t", color: level++ % INDENT_COLORS });
      i++;
    } else if (leading[i] === " ") {
      let j = i;
      while (j < leading.length && leading[j] === " " && j - i < unit) j++;
      out.push({ text: leading.slice(i, j), color: j - i === unit ? level++ % INDENT_COLORS : null });
      i = j;
    } else {
      out.push({ text: leading[i], color: null });
      i++;
    }
  }
  return out;
}

export function indentClass(color: number): string {
  return `ir ir-${color}`;
}

/**
 * Builds a CSS `linear-gradient(...)` painting one vertical colour band per indent level along a line,
 * measured in `ch` from the start of the line's text. Returns null when the leading whitespace has no full levels.
 */
export function indentGradient(leading: string, unit: number, tabSize = 4): string | null {
  const step = tabSize > 0 ? tabSize : 4;
  const bands = indentBands(leading, unit);
  const stops: string[] = [];
  let col = 0;
  let coloredEnd = 0;
  for (const b of bands) {
    const start = col;
    for (let i = 0; i < b.text.length; i++) {
      col += b.text[i] === "\t" ? step - (col % step) : 1;
    }
    if (b.color !== null) {
      if (start > coloredEnd) {
        stops.push(`transparent ${coloredEnd}ch`, `transparent ${start}ch`);
      }
      stops.push(`var(--ir-${b.color}) ${start}ch`, `var(--ir-${b.color}) ${col}ch`);
      coloredEnd = col;
    }
  }
  if (stops.length === 0) return null;
  stops.push(`transparent ${coloredEnd}ch`);
  return `linear-gradient(to right, ${stops.join(", ")})`;
}

interface Piece {
  text: string;
  className?: string;
}

/** Wraps the leading whitespace of every line in banded pieces. Pieces may be split anywhere (e.g. at brackets); line starts are tracked across them. */
export function indentSegments(pieces: Piece[], unit: number): Piece[] {
  const out: Piece[] = [];
  let atLineStart = true;
  for (let pi = 0; pi < pieces.length; pi++) {
    const p = pieces[pi];
    if (p.className || p.text === "") {
      out.push(p);
      if (p.text) atLineStart = p.text.endsWith("\n");
      continue;
    }
    let rest = p.text;
    let plain = "";
    const flush = () => {
      if (plain) out.push({ text: plain });
      plain = "";
    };
    while (rest) {
      if (atLineStart) {
        const m = /^[ \t]+/.exec(rest);
        const ws = m ? m[0] : "";
        // The first character after the whitespace, looking into the next piece when this one ends there.
        const after = rest[ws.length] ?? pieces[pi + 1]?.text[0];
        // Whitespace-only lines get no bands: they are blank, not indentation.
        if (ws && after !== undefined && after !== "\n" && after !== "\r") {
          flush();
          for (const b of indentBands(ws, unit)) out.push(b.color === null ? { text: b.text } : { text: b.text, className: indentClass(b.color) });
          rest = rest.slice(ws.length);
        } else if (ws && rest.length === ws.length) {
          plain += ws;
          rest = "";
          break;
        }
        atLineStart = false;
      }
      const nl = rest.indexOf("\n");
      if (nl === -1) {
        plain += rest;
        rest = "";
      } else {
        plain += rest.slice(0, nl + 1);
        rest = rest.slice(nl + 1);
        atLineStart = true;
      }
    }
    flush();
  }
  return out;
}

// ---- the setting ----

export const INDENT_RAINBOW_KEY = "rest-runner.indent-rainbow";

const listeners = new Set<() => void>();
let cached: boolean | null = null;

/** On unless switched off in Settings. */
export function getIndentRainbow(): boolean {
  if (cached === null) cached = load<boolean>(INDENT_RAINBOW_KEY, true, isBoolean);
  return cached;
}

export function setIndentRainbow(on: boolean): void {
  cached = on;
  save(INDENT_RAINBOW_KEY, on);
  for (const fn of [...listeners]) fn();
}

/** Calls `fn` whenever the setting changes. Returns the function that stops it. */
export function subscribeIndentRainbow(fn: () => void): () => void {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}

/** For tests: forget the remembered value so the next read goes to storage. */
export function resetIndentRainbowCache(): void {
  cached = null;
}
