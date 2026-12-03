import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  getIndentRainbow,
  guessIndentUnit,
  indentBands,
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
