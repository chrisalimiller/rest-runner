import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ConfirmProductionDialog } from "./ConfirmProductionDialog";

const css = readFileSync("src/components/shell/confirmProduction.css", "utf8");
const noop = () => {};

describe("ConfirmProductionDialog", () => {
  const html = renderToStaticMarkup(<ConfirmProductionDialog envName="Prod" what="Send" onConfirm={noop} onCancel={noop} />);

  it("gives Send the shared button class, so it has the same shape as other buttons", () => {
    expect(html).toMatch(/<button[^>]*data-slot="button"[^>]*class="[^"]*\bsecondary production-confirm-send"/);
  });

  it("draws the focus ring on Cancel whenever it has focus, not only for keyboard focus", () => {
    expect(css).toMatch(/\.production-confirm-actions \.secondary:focus \{[^}]*box-shadow: var\(--focus-ring\)/);
  });
});
