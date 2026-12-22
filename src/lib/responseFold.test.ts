import { describe, expect, it } from "vitest";
import { nextResponseHidden, unfoldedRequestWidth } from "./responseFold";

describe("nextResponseHidden", () => {
  it("stays unfolded when a scrollbar narrows the tab row in a 427px column", () => {
    const shown = unfoldedRequestWidth(1366, 427 / 1366, 380);
    const needed = 422;
    expect(shown - 10).toBeLessThan(needed);
    expect(nextResponseHidden(needed, shown)).toBe(false);
  });

  it("hides the response until the unfolded request column fits the tabs", () => {
    expect(nextResponseHidden(700, 560)).toBe(true);
    expect(nextResponseHidden(700, 700)).toBe(false);
  });
});

describe("unfoldedRequestWidth", () => {
  it("uses the entire inspector width when the columns stack", () => {
    const shown = unfoldedRequestWidth(580, 0.55, 380, true);
    expect(shown).toBe(580);
    expect(nextResponseHidden(422, shown)).toBe(false);
  });

  it("follows the split within the column minimums", () => {
    expect(unfoldedRequestWidth(1200, 0.55, 380)).toBeCloseTo(659.45);
    expect(unfoldedRequestWidth(1200, 0.2, 380)).toBe(380);
    expect(unfoldedRequestWidth(1200, 0.9, 380)).toBe(819);
  });
});
