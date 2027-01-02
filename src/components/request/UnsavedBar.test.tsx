import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { UnsavedBar } from "./UnsavedBar";

const noop = () => {};

describe("UnsavedBar", () => {
  it("styles Save as a secondary button: green is only for actions that send", () => {
    const html = renderToStaticMarkup(<UnsavedBar kind="new" shortcut="Ctrl S" onSave={noop} onDiscard={noop} />);
    expect(html).toMatch(/<button[^>]*data-slot="button"[^>]*class="[^"]*\bsecondary\b[^"]*"[^>]*title="Save \(Ctrl S\)"/);
    expect(html).toContain("bg-secondary");
  });
});
