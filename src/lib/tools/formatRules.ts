import { RULE_OPS, RULE_TONES, type BlockType, type FormatRule, type RuleOp, type RuleTone } from "./types";
import { valueText } from "./valueText";

/**
 * Conditional formatting: the tone a value gets from a field's rules. Rules read the value as it came from the
 * response, not as it is shown, so a percent field holding 0.95 is compared as 0.95.
 */

/** The block types whose values can be coloured by rules. */
export function blockTakesRules(type: BlockType): boolean {
  return type === "fields" || type === "table" || type === "number";
}

/** Ops that compare with a typed value. `empty` and `not-empty` compare with nothing. */
export const VALUE_OPS: readonly RuleOp[] = ["gt", "gte", "lt", "lte", "eq", "ne", "contains"];

export function opNeedsValue(op: RuleOp): boolean {
  return VALUE_OPS.includes(op);
}

function isNumeric(s: string): boolean {
  return s.trim() !== "" && Number.isFinite(Number(s));
}

/** Nothing there: missing, null, empty or blank text, an empty list. */
function isEmptyValue(v: unknown): boolean {
  if (v === undefined || v === null) return true;
  if (typeof v === "string") return v.trim() === "";
  return Array.isArray(v) && v.length === 0;
}

function matches(value: unknown, rule: FormatRule): boolean {
  const { op, value: wanted } = rule.when;
  if (op === "empty") return isEmptyValue(value);
  if (op === "not-empty") return !isEmptyValue(value);
  // A missing value matches no comparison: "not equal to active" does not flag data that is not there.
  const text = isEmptyValue(value) ? null : valueText(value);
  if (text === null || wanted === undefined || wanted.trim() === "") return false;
  switch (op) {
    case "eq":
    case "ne": {
      const same = text.toLowerCase() === wanted.toLowerCase() || (isNumeric(text) && isNumeric(wanted) && Number(text) === Number(wanted));
      return op === "eq" ? same : !same;
    }
    case "contains":
      return text.toLowerCase().includes(wanted.toLowerCase());
    default: {
      // Numbers when both read as numbers, otherwise text order (so ISO dates compare right too).
      const diff = isNumeric(text) && isNumeric(wanted) ? Number(text) - Number(wanted) : text < wanted ? -1 : text > wanted ? 1 : 0;
      return op === "gt" ? diff > 0 : op === "gte" ? diff >= 0 : op === "lt" ? diff < 0 : diff <= 0;
    }
  }
}

/** The tone of the first rule the value matches, or undefined when none does (the value keeps its plain look). */
export function toneFor(value: unknown, rules: readonly FormatRule[] | undefined): RuleTone | undefined {
  return rules?.find((r) => matches(value, r))?.tone;
}

/** A rule as it is stored: no `value` on an op that takes none. Null when it cannot be used (unknown op or tone, or a missing value). */
export function cleanRule(v: unknown): FormatRule | null {
  if (!v || typeof v !== "object") return null;
  const r = v as Record<string, unknown>;
  const when = r.when;
  if (!when || typeof when !== "object") return null;
  const { op, value } = when as Record<string, unknown>;
  if (!RULE_OPS.includes(op as RuleOp) || !RULE_TONES.includes(r.tone as RuleTone)) return null;
  const tone = r.tone as RuleTone;
  if (!opNeedsValue(op as RuleOp)) return { when: { op: op as RuleOp }, tone };
  return typeof value === "string" && value.trim() !== "" ? { when: { op: op as RuleOp, value }, tone } : null;
}

/** The usable rules of stored data, in order. */
export function cleanRules(v: unknown): FormatRule[] {
  return (Array.isArray(v) ? v : []).map(cleanRule).filter((r): r is FormatRule => r !== null);
}

/** What a new rule starts as in the editor: "greater than" nothing yet, critical. */
export function newRule(): FormatRule {
  return { when: { op: "gt", value: "" }, tone: "critical" };
}

/** Changes one rule of a list. Switching to an op that takes no value drops the value. A bad index leaves the list as it is. */
export function changeRule(rules: readonly FormatRule[], index: number, patch: { op?: RuleOp; value?: string; tone?: RuleTone }): FormatRule[] {
  return rules.map((r, i) => {
    if (i !== index) return r;
    const op = patch.op ?? r.when.op;
    const tone = patch.tone ?? r.tone;
    return opNeedsValue(op) ? { when: { op, value: patch.value ?? r.when.value ?? "" }, tone } : { when: { op }, tone };
  });
}

export function removeRule(rules: readonly FormatRule[], index: number): FormatRule[] {
  return rules.filter((_, i) => i !== index);
}

/** How each op reads in the editor, after the field name: "is greater than", "is empty". */
export const OP_LABELS: Record<RuleOp, string> = {
  gt: "is greater than",
  gte: "is at least",
  lt: "is less than",
  lte: "is at most",
  eq: "is",
  ne: "is not",
  contains: "contains",
  empty: "is empty",
  "not-empty": "is not empty",
};

export const TONE_LABELS: Record<RuleTone, string> = { good: "Good", warning: "Warning", critical: "Critical", info: "Info", muted: "Muted" };
