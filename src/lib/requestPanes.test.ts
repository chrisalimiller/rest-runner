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

// In a short window the options and totals above the results use up the pane, so the pane scrolls instead of squeezing the list.
it("keeps a readable height for batch results in a short window", () => {
  const css = readFileSync("src/styles.css", "utf8");
  const start = css.indexOf("@media (height < 760px)");
  const block = start < 0 ? "" : css.slice(start, css.indexOf("\n}", start));
  expect(block).toMatch(/\.batch\.wide \{\s*overflow-y: auto;/);
  expect(block).toMatch(/\.batch\.wide \.batch-setup \{\s*flex: none;/);
  expect(block).toMatch(/\.batch\.wide \.batch-results \{\s*min-height: 240px;/);
});
