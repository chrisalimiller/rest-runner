import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CopyMenu } from "./CopyMenu";

describe("CopyMenu in a narrow editor strip", () => {
  const html = renderToStaticMarkup(<CopyMenu payload={{ kind: "json", text: "{}" } as never} />);

  it("marks the text label apart from the icon", () => {
    expect(html).toContain('<span class="copy-split-label">Copy</span>');
  });
});
