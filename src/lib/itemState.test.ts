import { describe, expect, it, vi } from "vitest";
import { createItemState } from "./itemState";

describe("createItemState", () => {
  it("keeps each item's own values and starts from the empty ones", () => {
    const s = createItemState<{ n: number; t: string }>({ n: 0, t: "" });
    s.set("a", { n: 1 });
    s.set("a", (now) => ({ n: now.n + 1 }));
    expect(s.get("a")).toEqual({ n: 2, t: "" });
    expect(s.get("b")).toEqual({ n: 0, t: "" });
    s.drop("a");
    expect(s.get("a")).toEqual({ n: 0, t: "" });
  });

  it("tells its listeners about real changes only", () => {
    const s = createItemState<{ n: number }>({ n: 0 });
    const heard = vi.fn();
    const stop = s.subscribe(heard);
    s.set("a", { n: 0 });
    expect(heard).not.toHaveBeenCalled();
    s.set("a", { n: 1 });
    expect(heard).toHaveBeenCalledTimes(1);
    stop();
    s.set("a", { n: 2 });
    expect(heard).toHaveBeenCalledTimes(1);
  });
});
