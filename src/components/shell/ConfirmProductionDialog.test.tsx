import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ConfirmProductionDialog } from "./ConfirmProductionDialog";

const noop = () => {};

describe("ConfirmProductionDialog", () => {
  const html = renderToStaticMarkup(<ConfirmProductionDialog envName="Prod" what="Send" onConfirm={noop} onCancel={noop} />);

  it("gives Send the shared button class, so it has the same shape as other buttons", () => {
    expect(html).toMatch(/<button[^>]*data-slot="button"[^>]*class="[^"]*\bsecondary production-confirm-send"/);
  });
});
