import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  getIndentRainbow,
  guessIndentUnit,
  indentBands,
  indentGradient,
  indentSegments,
  resetIndentRainbowCache,
  setIndentRainbow,
  subscribeIndentRainbow,
} from "./indentRainbow";
import { bracketSegments } from "./rainbowBrackets";

const join = (p: { text: string }[]) => p.map((s) => s.text).join("");

describe("guessIndentUnit", () => {
  it("uses the common step between indents", () => {
    expect(guessIndentUnit('{\n    "a": {\n        "b": 1\n    }\n}')).toBe(4);
    expect(guessIndentUnit('{\n  "a": 1\n}')).toBe(2);
  });
  it("falls back to 2 with no space indents", () => {
    expect(guessIndentUnit("a\nb")).toBe(2);
    expect(guessIndentUnit("a\n\tb")).toBe(2);
  });
});

describe("indentBands", () => {
  it("colours each level and cycles after four", () => {
    expect(indentBands("          ", 2).map((b) => b.color)).toEqual([0, 1, 2, 3, 0]);
  });
  it("treats a tab as one level and leaves a partial level uncoloured", () => {
    expect(indentBands("\t\t", 4).map((b) => b.color)).toEqual([0, 1]);
    expect(indentBands("   ", 2)).toEqual([{ text: "  ", color: 0 }, { text: " ", color: null }]);
  });
});

describe("indentGradient", () => {
  it("builds ch-based bands for space indents and cycles past four colours", () => {
    expect(indentGradient("  ", 2)).toBe("linear-gradient(to right, var(--ir-0) 0ch, var(--ir-0) 2ch, transparent 2ch)");
    expect(indentGradient("      ", 2)).toBe(
      "linear-gradient(to right, var(--ir-0) 0ch, var(--ir-0) 2ch, var(--ir-1) 2ch, var(--ir-1) 4ch, var(--ir-2) 4ch, var(--ir-2) 6ch, transparent 6ch)",
    );
    expect(indentGradient("    ", 4)).toBe("linear-gradient(to right, var(--ir-0) 0ch, var(--ir-0) 4ch, transparent 4ch)");
    expect(indentGradient("          ", 2)).toBe(
      "linear-gradient(to right, var(--ir-0) 0ch, var(--ir-0) 2ch, var(--ir-1) 2ch, var(--ir-1) 4ch, var(--ir-2) 4ch, var(--ir-2) 6ch, var(--ir-3) 6ch, var(--ir-3) 8ch, var(--ir-0) 8ch, var(--ir-0) 10ch, transparent 10ch)",
    );
  });
  it("leaves trailing partial spaces uncoloured and returns null when there are no full levels", () => {
    expect(indentGradient("   ", 2)).toBe("linear-gradient(to right, var(--ir-0) 0ch, var(--ir-0) 2ch, transparent 2ch)");
    expect(indentGradient(" ", 2)).toBeNull();
    expect(indentGradient("", 2)).toBeNull();
  });
  it("expands tabs according to tabSize", () => {
    expect(indentGradient("\t\t", 2)).toBe(
      "linear-gradient(to right, var(--ir-0) 0ch, var(--ir-0) 4ch, var(--ir-1) 4ch, var(--ir-1) 8ch, transparent 8ch)",
    );
    expect(indentGradient("\t\t", 2, 2)).toBe(
      "linear-gradient(to right, var(--ir-0) 0ch, var(--ir-0) 2ch, var(--ir-1) 2ch, var(--ir-1) 4ch, transparent 4ch)",
    );
  });
  it("handles mixed spaces and tabs respecting tab stops", () => {
    expect(indentGradient(" \t", 2, 4)).toBe(
      "linear-gradient(to right, transparent 0ch, transparent 1ch, var(--ir-0) 1ch, var(--ir-0) 4ch, transparent 4ch)",
    );
    expect(indentGradient("   \t", 2, 4)).toBe(
      "linear-gradient(to right, var(--ir-0) 0ch, var(--ir-0) 2ch, transparent 2ch, transparent 3ch, var(--ir-1) 3ch, var(--ir-1) 4ch, transparent 4ch)",
    );
  });
});

describe("indentSegments", () => {
  it("wraps indentation on every line and keeps the text intact", () => {
    const text = '{\n  "a": {\n    "b": 1\n  }\n}';
    const out = indentSegments([{ text }], 2);
    expect(join(out)).toBe(text);
    expect(out.filter((s) => s.className).map((s) => s.className)).toEqual(["ir ir-0", "ir ir-0", "ir ir-1", "ir ir-0"]);
  });
  it("finds indentation that sits before a bracket piece", () => {
    const text = "{\n  [1]\n}";
    const out = indentSegments(bracketSegments(text, "json"), 2);
    expect(join(out)).toBe(text);
    expect(out.some((s) => s.className === "ir ir-0" && s.text === "  ")).toBe(true);
  });
  it("skips blank whitespace-only lines", () => {
    const out = indentSegments([{ text: "a\n   \nb" }], 2);
    expect(out.every((s) => !s.className)).toBe(true);
  });
});

describe("the setting", () => {
  beforeEach(() => {
    const m = new Map<string, string>();
    globalThis.localStorage = {
      get length() {
        return m.size;
      },
      clear: () => m.clear(),
      getItem: (k) => (m.has(k) ? m.get(k)! : null),
      key: (i) => [...m.keys()][i] ?? null,
      removeItem: (k) => void m.delete(k),
      setItem: (k, v) => void m.set(k, String(v)),
    };
    resetIndentRainbowCache();
  });
  it("is on by default, saves the choice and tells subscribers", () => {
    expect(getIndentRainbow()).toBe(true);
    const fn = vi.fn();
    const stop = subscribeIndentRainbow(fn);
    setIndentRainbow(false);
    expect(fn).toHaveBeenCalledTimes(1);
    resetIndentRainbowCache();
    expect(getIndentRainbow()).toBe(false);
    stop();
  });
});
