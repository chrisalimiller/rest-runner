import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { newCall, newTool } from "../../lib/tools/tools";
import type { Tool, ToolInput } from "../../lib/tools/types";
import { ToolSettingsDialog } from "./ToolSettingsDialog";

function dialog(tool: Tool): string {
  return renderToStaticMarkup(<ToolSettingsDialog tool={tool} environments={[]} onChange={() => {}} onClose={() => {}} focus="inputs" />);
}

const tool = (inputs: ToolInput[], derived?: Tool["derived"]): Tool => ({ ...newTool("T"), inputs, ...(derived ? { derived } : {}), calls: [{ ...newCall("r", "Accounts"), id: "c1" }] });

describe("ToolSettingsDialog inputs", () => {
  it("offers every kind in the Type menu", () => {
    const html = dialog(tool([{ name: "a", label: "A", kind: "text" }]));
    for (const label of ["Text", "Dropdown", "Number", "Date", "Date range", "Switch (on or off)", "Dropdown from a request"]) expect(html).toContain(`>${label}</option>`);
  });

  it("shows the settings of the kind", () => {
    expect(dialog(tool([{ name: "n", label: "N", kind: "number", min: 1, max: 9, step: 2 }]))).toMatch(/Smallest[\s\S]*value="1"[\s\S]*Largest[\s\S]*value="9"[\s\S]*Step of the arrows[\s\S]*value="2"/);
    const range = dialog(tool([{ name: "r", label: "R", kind: "date-range", default: "2026-01-01/2026-01-31" }]));
    expect(range).toContain("Default from");
    expect(range).toContain('value="2026-01-01"');
    expect(range).toContain("{{r.from}}");
    expect(range).toContain("{{r.to}}");
    const toggle = dialog(tool([{ name: "t", label: "T", kind: "toggle", onText: "yes" }]));
    expect(toggle).toContain("Request gets, when on");
    expect(toggle).toContain('value="yes"');
    const pick = dialog(tool([{ name: "s", label: "S", kind: "select-from-call", source: { callId: "c1", listPath: "$.items", labelPath: "name", valuePath: "id" } }]));
    expect(pick).toContain("Request that gives the choices");
    expect(pick).toMatch(/<option value="c1" selected[^>]*>Accounts</);
    expect(pick).toContain('value="$.items"');
    expect(dialog(tool([{ name: "d", label: "D", kind: "dropdown", options: ["x", "y"] }]))).toContain("Choices, one per line");
  });

  it("lists the derived values with what they come to, or why they do not", () => {
    const html = dialog(tool([{ name: "days", label: "Days", kind: "number", default: "7" }], [{ name: "since", expr: "daysAgo(days)" }, { name: "bad", expr: "nope" }]));
    expect(html).toContain("Derived values");
    expect(html).toMatch(/With the defaults: \d{4}-\d{2}-\d{2}/);
    expect(html).toContain("nope is not an input or an earlier derived value");
    expect(html).toContain('aria-label="Remove derived value since"');
    expect(html).toContain("Add derived value");
    expect(dialog(tool([]))).toContain("No derived values yet.");
  });
});
