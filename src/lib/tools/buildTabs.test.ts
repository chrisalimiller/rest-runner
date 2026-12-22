import { describe, expect, it } from "vitest";
import { hasNewBlock, needsTabs } from "./buildTabs";
import type { ToolBlock } from "./types";

describe("Build mode tabs", () => {
  const at = (shortWindow: boolean, narrowWindow: boolean, paneWidth: number) => needsTabs({ shortWindow, narrowWindow, paneWidth });

  it("keeps the columns side by side in a wide short window", () => {
    expect(at(true, false, 1040)).toBe(false);
    expect(at(true, false, 720)).toBe(false);
  });

  it("uses tabs in a short window where the columns would stack", () => {
    expect(at(true, true, 900)).toBe(true);
    expect(at(true, false, 719)).toBe(true);
  });

  it("never uses tabs in a tall window", () => {
    expect(at(false, true, 500)).toBe(false);
  });

  it("goes by the window alone until the pane is measured", () => {
    expect(at(true, false, 0)).toBe(false);
    expect(at(true, true, 0)).toBe(true);
  });
});

describe("a block arriving on the Build page", () => {
  const blocks = (...ids: string[]) => ids.map((id) => ({ id }) as ToolBlock);

  it("is noticed when one is added, also in place of another", () => {
    expect(hasNewBlock([], blocks("a"))).toBe(true);
    expect(hasNewBlock(blocks("a", "b"), blocks("a", "c"))).toBe(true);
  });

  it("is not noticed when blocks are only removed, moved or edited", () => {
    expect(hasNewBlock(blocks("a", "b"), blocks("b", "a"))).toBe(false);
    expect(hasNewBlock(blocks("a", "b"), blocks("a"))).toBe(false);
  });
});
