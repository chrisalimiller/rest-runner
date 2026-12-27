import { expect, it, vi } from "vitest";
import { itemTarget, navigate, setNavigator } from "./navigate";

it("does what was asked for before the window was there, once and in order", () => {
  navigate(itemTarget("flow", "a"), false);
  navigate({ run: "r" });
  const go = vi.fn();
  const off = setNavigator(go);
  expect(go.mock.calls).toEqual([[{ kind: "flow", id: "a" }, false], [{ run: "r" }, true]]);
  navigate({ kind: "suite", id: "s", caseId: "c" });
  expect(go).toHaveBeenCalledTimes(3);

  // A window that comes up before the old one is gone keeps the links.
  const next = vi.fn();
  setNavigator(next);
  off();
  navigate({ kind: "request", id: "q" });
  expect(next).toHaveBeenCalledTimes(1);
  expect(go).toHaveBeenCalledTimes(3);
});
