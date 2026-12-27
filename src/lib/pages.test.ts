import { describe, expect, it } from "vitest";
import { pageForShortcut } from "./pages";

describe("pageForShortcut", () => {
  const press = (code: string, mods: Partial<Record<"ctrlKey" | "metaKey" | "shiftKey" | "altKey", boolean>> = {}) =>
    pageForShortcut({ code, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...mods });

  it("maps Ctrl/Cmd + 1 and 2 to the pages", () => {
    expect(press("Digit1", { ctrlKey: true })).toBe("library");
    expect(press("Digit2", { metaKey: true })).toBe("runs");
  });

  it("ignores Shift or Alt, a missing modifier, and other keys", () => {
    expect(press("Digit1", { ctrlKey: true, shiftKey: true })).toBeNull();
    expect(press("Digit1", { ctrlKey: true, altKey: true })).toBeNull();
    expect(press("Digit2")).toBeNull();
    for (const code of ["Digit3", "Digit4", "Digit5"]) expect(press(code, { ctrlKey: true })).toBeNull();
  });
});
