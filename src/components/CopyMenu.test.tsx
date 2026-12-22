import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CopyMenu } from "./CopyMenu";

const layout = readFileSync("src/layout.css", "utf8");
/** The `.editor-strip` rules for panes under 440px. */
const narrow = layout.slice(layout.indexOf("@container (max-width: 440px)"), layout.indexOf(".graphql-label .json-status"));

describe("CopyMenu in a narrow editor strip", () => {
  const html = renderToStaticMarkup(<CopyMenu payload={{ kind: "json", text: "{}" } as never} />);

  it("marks the text label apart from the icon", () => {
    expect(html).toContain('<span class="copy-split-label">Copy</span>');
  });

  it("hides only the text label, so the icon stays visible", () => {
    expect(narrow).toContain(".editor-strip .copy-split-label");
    expect(narrow).not.toContain(".copy-split-main span");
  });
});
