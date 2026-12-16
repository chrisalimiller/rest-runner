import { describe, expect, it } from "vitest";
import { changeRule, cleanRule, cleanRules, newRule, removeRule, toneFor } from "./formatRules";
import type { FormatRule } from "./types";

const rule = (op: FormatRule["when"]["op"], tone: FormatRule["tone"], value?: string): FormatRule => ({ when: { op, ...(value !== undefined ? { value } : {}) }, tone });

describe("toneFor", () => {
  it("returns the tone of the first matching rule", () => {
    const rules = [rule("gt", "critical", "90"), rule("gt", "warning", "70"), rule("lte", "good", "70")];
    expect(toneFor(95, rules)).toBe("critical");
    expect(toneFor(80, rules)).toBe("warning");
    expect(toneFor(70, rules)).toBe("good");
  });

  it("returns undefined when nothing matches or there are no rules", () => {
    expect(toneFor(5, [rule("gt", "critical", "90")])).toBeUndefined();
    expect(toneFor(5, [])).toBeUndefined();
    expect(toneFor(5, undefined)).toBeUndefined();
  });

  it("compares as numbers when both sides read as numbers, so 9 is less than 10", () => {
    expect(toneFor("9", [rule("lt", "good", "10")])).toBe("good");
    expect(toneFor(9, [rule("gte", "good", "10")])).toBeUndefined();
    expect(toneFor("10.0", [rule("eq", "info", "10")])).toBe("info");
  });

  it("compares other values as text, so ISO dates order correctly", () => {
    expect(toneFor("2026-12-01", [rule("lt", "warning", "2026-12-14")])).toBe("warning");
    expect(toneFor("2027-01-01", [rule("lt", "warning", "2026-12-14")])).toBeUndefined();
  });

  it("matches is / is not without regard to case", () => {
    expect(toneFor("Active", [rule("eq", "good", "active")])).toBe("good");
    expect(toneFor("Suspended", [rule("ne", "critical", "active")])).toBe("critical");
    expect(toneFor("ACTIVE", [rule("ne", "critical", "active")])).toBeUndefined();
  });

  it("reads booleans as text", () => {
    expect(toneFor(false, [rule("eq", "critical", "false")])).toBe("critical");
    expect(toneFor(true, [rule("eq", "critical", "false")])).toBeUndefined();
  });

  it("contains is a case-insensitive substring match", () => {
    expect(toneFor("Payment FAILED twice", [rule("contains", "critical", "failed")])).toBe("critical");
    expect(toneFor("ok", [rule("contains", "critical", "failed")])).toBeUndefined();
  });

  it("empty and not-empty see missing, null, blank text and empty lists as empty", () => {
    for (const v of [undefined, null, "", "   ", []]) {
      expect(toneFor(v, [rule("empty", "muted")])).toBe("muted");
      expect(toneFor(v, [rule("not-empty", "good")])).toBeUndefined();
    }
    for (const v of [0, false, "x", [1], {}]) {
      expect(toneFor(v, [rule("empty", "muted")])).toBeUndefined();
      expect(toneFor(v, [rule("not-empty", "good")])).toBe("good");
    }
  });

  it("a missing value matches no comparison, not even is not", () => {
    for (const op of ["gt", "gte", "lt", "lte", "eq", "ne", "contains"] as const) {
      expect(toneFor(undefined, [rule(op, "critical", "5")])).toBeUndefined();
      expect(toneFor(null, [rule(op, "critical", "5")])).toBeUndefined();
    }
  });

  it("a comparison with no value to compare against never matches", () => {
    expect(toneFor(5, [rule("gt", "critical")])).toBeUndefined();
    expect(toneFor(5, [rule("gt", "critical", "")])).toBeUndefined();
  });

  it("skips an earlier rule that does not match and takes a later one", () => {
    expect(toneFor("x", [rule("eq", "good", "y"), rule("not-empty", "info")])).toBe("info");
  });
});

describe("cleanRule and cleanRules", () => {
  it("keeps a valid rule and drops the value of an op that takes none", () => {
    expect(cleanRule({ when: { op: "gt", value: "5" }, tone: "good" })).toEqual(rule("gt", "good", "5"));
    expect(cleanRule({ when: { op: "empty", value: "stray" }, tone: "muted" })).toEqual(rule("empty", "muted"));
  });

  it("drops a rule with an unknown op or tone, a missing or blank value, or the wrong shape", () => {
    expect(cleanRule({ when: { op: "between", value: "5" }, tone: "good" })).toBeNull();
    expect(cleanRule({ when: { op: "gt", value: "5" }, tone: "purple" })).toBeNull();
    expect(cleanRule({ when: { op: "gt" }, tone: "good" })).toBeNull();
    expect(cleanRule({ when: { op: "gt", value: "  " }, tone: "good" })).toBeNull();
    expect(cleanRule({ when: { op: "gt", value: 5 }, tone: "good" })).toBeNull();
    expect(cleanRule({ tone: "good" })).toBeNull();
    expect(cleanRule("gt")).toBeNull();
    expect(cleanRule(null)).toBeNull();
  });

  it("keeps the valid rules of a list in order and returns [] for anything else", () => {
    const list = [{ when: { op: "lt", value: "1" }, tone: "critical" }, "junk", { when: { op: "nope" }, tone: "good" }, { when: { op: "not-empty" }, tone: "info" }];
    expect(cleanRules(list)).toEqual([rule("lt", "critical", "1"), rule("not-empty", "info")]);
    expect(cleanRules("nope")).toEqual([]);
    expect(cleanRules(undefined)).toEqual([]);
  });
});

describe("editing rules", () => {
  it("a new rule is a comparison waiting for its value", () => {
    expect(newRule()).toEqual(rule("gt", "critical", ""));
  });

  it("changing one rule leaves the others alone", () => {
    const rules = [rule("gt", "critical", "9"), rule("eq", "good", "ok")];
    expect(changeRule(rules, 1, { tone: "info" })).toEqual([rules[0], rule("eq", "info", "ok")]);
    expect(changeRule(rules, 0, { value: "10" })[0]).toEqual(rule("gt", "critical", "10"));
  });

  it("switching to an op with no value drops the value, and back gives an empty one", () => {
    const [empty] = changeRule([rule("gt", "critical", "9")], 0, { op: "empty" });
    expect(empty).toEqual(rule("empty", "critical"));
    expect(changeRule([empty], 0, { op: "contains" })[0]).toEqual(rule("contains", "critical", ""));
  });

  it("removes a rule by position", () => {
    expect(removeRule([rule("empty", "muted"), rule("not-empty", "good")], 0)).toEqual([rule("not-empty", "good")]);
  });
});
