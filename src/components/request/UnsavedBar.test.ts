import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { HOLD_TO_DISCARD_MS, KEYBOARD_CONFIRM_MS } from "./UnsavedBar";

const read = (path: string) => readFileSync(path, "utf8").replace(/\r\n/g, "\n");

describe("UnsavedBar timing", () => {
  it("holds for one second, matching the CSS fill", () => {
    expect(HOLD_TO_DISCARD_MS).toBe(1000);
  });
  it("keeps the keyboard confirmation armed for four seconds", () => {
    expect(KEYBOARD_CONFIRM_MS).toBe(4000);
  });
});

describe("UnsavedBar docked layout CSS", () => {
  const layout = read("src/layout.css");
  const motion = read("src/components/request/unsavedBarMotion.css");

  it("docks the bar in flex flow without floating padding hacks", () => {
    const barRule = /\.unsaved-bar \{([^}]*)\}/.exec(layout)![1];
    expect(barRule).toContain("flex: none;");
    expect(barRule).not.toContain("position: absolute");
    expect(barRule).not.toContain("translateX(-50%)");
    expect(layout).not.toContain(".request-col:has(.unsaved-bar) .req-body-area");
  });

  it("takes the closing ghost out of flow and has no dead float transforms", () => {
    const closingRule = /\.unsaved-bar\.unsaved-bar-motion\[data-state="closing"\] \{([^}]*)\}/.exec(motion)![1];
    expect(closingRule).toContain("position: absolute;");
    expect(closingRule).toContain("pointer-events: none;");
    expect(motion).not.toContain("translateX(-50%)");
  });
});
