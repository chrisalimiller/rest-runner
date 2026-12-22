import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { BuildBody } from "./BuildBody";

const render = (tabbed: boolean, tab: "calls" | "page" = "calls") =>
  renderToStaticMarkup(<BuildBody tabbed={tabbed} tab={tab} onTab={() => {}} calls={<i>the calls</i>} page={<i>the page</i>} />);

describe("Build mode body", () => {
  it("shows both columns and no tabs in a tall window", () => {
    const html = render(false);
    expect(html).not.toContain("role=");
    expect(html).not.toContain("inactive");
    expect(html).toContain("the calls");
    expect(html).toContain("the page");
  });

  it("shows Calls and Page as tabs in a short window, keeping both mounted", () => {
    const html = render(true, "page");
    expect(html).toContain('role="tablist"');
    expect(html).toMatch(/role="tab"[^>]*aria-selected="false"[^>]*tabindex="-1"[^>]*>Calls</);
    expect(html).toMatch(/role="tab"[^>]*aria-selected="true"[^>]*tabindex="0"[^>]*>Page</);
    expect(html.match(/role="tabpanel"/g)).toHaveLength(2);
    expect(html).toContain('class="build-panel inactive"');
    expect(html).toContain("the calls");
    expect(html).toContain("the page");
  });
});
