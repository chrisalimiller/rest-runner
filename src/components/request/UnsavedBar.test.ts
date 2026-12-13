import { describe, expect, it } from "vitest";
import { HOLD_TO_DISCARD_MS, KEYBOARD_CONFIRM_MS } from "./UnsavedBar";

describe("UnsavedBar timing", () => {
  it("holds for one second, matching the CSS fill", () => {
    expect(HOLD_TO_DISCARD_MS).toBe(1000);
  });
  it("keeps the keyboard confirmation armed for four seconds", () => {
    expect(KEYBOARD_CONFIRM_MS).toBe(4000);
  });
});
