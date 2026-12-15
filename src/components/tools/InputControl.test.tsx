import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { ToolInput } from "../../lib/tools/types";
import { InputControl } from "./InputControl";

const show = (input: ToolInput, value = "", choices?: { value: string; label: string }[] | null) => renderToStaticMarkup(<InputControl input={input} value={value} onChange={() => {}} onEnter={() => {}} choices={choices} />);

describe("InputControl", () => {
  it("a text input and a dropdown are what they were", () => {
    const text = show({ name: "id", label: "Subscriber", kind: "text", default: "42" });
    expect(text).toContain('type="text"');
    expect(text).toContain('placeholder="42"');
    expect(text).toContain("Subscriber");
    const dropdown = show({ name: "r", label: "Region", kind: "dropdown", options: ["EU", "US"], default: "US" });
    expect(dropdown).toContain("<select");
    expect(dropdown).toContain('<option value="US" selected');
  });

  it("a number is a number field with its bounds and step, and the default as the hint", () => {
    const html = show({ name: "n", label: "Days", kind: "number", min: 1, max: 90, step: 5, default: "7" });
    expect(html).toContain('type="number"');
    expect(html).toContain('min="1"');
    expect(html).toContain('max="90"');
    expect(html).toContain('step="5"');
    expect(html).toContain('placeholder="7"');
    expect(html).toContain('aria-invalid="false"');
  });

  it("a number that is not good is marked invalid, with the reason as its title", () => {
    const html = show({ name: "n", label: "Days", kind: "number", max: 90 }, "500");
    expect(html).toContain('aria-invalid="true"');
    expect(html).toContain('title="Days must be 90 or less."');
  });

  it("a date is a date picker showing its value, or its default when empty", () => {
    const d: ToolInput = { name: "d", label: "Start", kind: "date", default: "2026-05-05" };
    expect(show(d)).toContain('type="date"');
    expect(show(d)).toContain('value="2026-05-05"');
    expect(show(d, "2026-06-06")).toContain('value="2026-06-06"');
  });

  it("a range is two labelled date pickers in one group", () => {
    const html = show({ name: "r", label: "Period", kind: "date-range" }, "2026-01-01/2026-01-31");
    expect(html).toContain("<fieldset");
    expect(html).toContain("<legend");
    expect(html).toContain('aria-label="Period, from"');
    expect(html).toContain('aria-label="Period, to"');
    expect(html).toContain('value="2026-01-01"');
    expect(html).toContain('value="2026-01-31"');
    expect(html.match(/type="date"/g)).toHaveLength(2);
    expect(show({ name: "r", label: "Period", kind: "date-range" }, "2026-02-01/2026-01-01")).toContain('aria-invalid="true"');
  });

  it("a switch is a labelled switch showing its state in words", () => {
    const toggle: ToolInput = { name: "t", label: "Dry run", kind: "toggle", onText: "yes", offText: "no" };
    const off = show(toggle);
    expect(off).toContain('role="switch"');
    expect(off).toContain("Dry run");
    expect(off).toContain(">no<");
    expect(off).not.toContain("checked");
    const on = show(toggle, "true");
    expect(on).toContain("checked");
    expect(on).toContain(">yes<");
    expect(show({ name: "t", label: "T", kind: "toggle", default: "true" })).toContain(">On<");
    expect(show({ name: "t", label: "T", kind: "toggle" })).toContain(">Off<");
  });

  it("a dropdown from a request says to look up first, then offers the choices", () => {
    const pick: ToolInput = { name: "a", label: "Account", kind: "select-from-call", source: { callId: "c", listPath: "", labelPath: "", valuePath: "" } };
    expect(show(pick)).toContain("Look up to load the choices");
    expect(show(pick)).toContain("disabled");
    expect(show(pick, "", [])).toContain("No choices came back");
    const html = show(pick, "B2", [{ value: "A1", label: "Alpha" }, { value: "B2", label: "Beta" }]);
    expect(html).toContain('<option value="B2" selected');
    expect(html).toContain(">Alpha<");
    expect(html).not.toContain("disabled");
    // A value that is no longer offered shows the first choice, which is the one a lookup uses.
    expect(show(pick, "gone", [{ value: "A1", label: "Alpha" }])).toContain('<option value="A1" selected');
  });

  it("every control has its label as its accessible name", () => {
    const inputs: ToolInput[] = [
      { name: "a", label: "Alpha", kind: "text" },
      { name: "b", label: "Beta", kind: "number" },
      { name: "c", label: "Gamma", kind: "date" },
      { name: "d", label: "Delta", kind: "toggle" },
      { name: "e", label: "Epsilon", kind: "dropdown", options: [] },
      { name: "f", label: "Zeta", kind: "select-from-call", source: { callId: "c", listPath: "", labelPath: "", valuePath: "" } },
    ];
    for (const input of inputs) {
      const html = show(input);
      expect(html.startsWith("<label")).toBe(true);
      expect(html).toContain(input.label);
    }
  });
});
