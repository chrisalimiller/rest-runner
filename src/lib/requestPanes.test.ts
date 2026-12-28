import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/** The declarations of the first rule with exactly this selector. */
function rule(css: string, selector: string): string {
  const start = css.indexOf(`\n${selector} {`);
  return start < 0 ? "" : css.slice(start, css.indexOf("}", start));
}

// A narrow Requests area stacks its two columns in two equal rows. With one column hidden, the other has to take
// the whole height: a batch run once kept only the top half, which left no room for its rows.
describe("Requests panes with one column hidden", () => {
  const css = readFileSync("src/layout.css", "utf8");

  it.each([".inspector.request-folded", ".inspector.response-hidden"])("%s uses a single row, also when stacked", (selector) => {
    expect(rule(css, selector)).toContain("grid-template-rows: minmax(0, 1fr);");
  });
});
