import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { FormatRule } from "../../lib/tools/types";
import { FormatRulesEditor } from "./FormatRulesEditor";

const render = (rules: FormatRule[]) => renderToStaticMarkup(<FormatRulesEditor rules={rules} onChange={() => {}} name="CPU" />);

describe("FormatRulesEditor", () => {
  it("with no rules explains them and offers to add one", () => {
    const html = render([]);
    expect(html).toContain("Colour CPU when it matches. The first rule that matches wins.");
    expect(html).toContain("Add a rule");
    expect(html).not.toContain("rule-row");
  });

  it("a comparison has an op, a value and a colour, and can be removed", () => {
    const html = render([{ when: { op: "gt", value: "90" }, tone: "critical" }]);
    expect(html).toContain('aria-label="Rule 1: when CPU"');
    expect(html).toContain('value="90"');
    expect(html).toMatch(/<option value="critical" selected="">Critical<\/option>/);
    expect(html).toMatch(/<option value="gt" selected="">is greater than<\/option>/);
    expect(html).toContain('aria-label="Remove rule 1"');
  });

  it("an op with nothing to compare has no value box", () => {
    const html = render([{ when: { op: "empty" }, tone: "muted" }]);
    expect(html).not.toContain("rule-value");
    expect(html).toContain("is empty");
  });

  it("lists every op and every colour", () => {
    const html = render([{ when: { op: "eq", value: "x" }, tone: "good" }]);
    for (const label of ["is greater than", "is at least", "is less than", "is at most", "is not empty", "contains", "Good", "Warning", "Critical", "Info", "Muted"]) expect(html).toContain(`>${label}<`);
  });
});
