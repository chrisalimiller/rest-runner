import { beforeEach, expect, it, vi } from "vitest";

beforeEach(() => {
  vi.resetModules();
  vi.stubGlobal("localStorage", { getItem: (key: string) => (key === "rest-runner.script-vars" ? '{"kept":"1"}' : null) });
});

it("starts with what was stored, and tells about a change once", async () => {
  const { scriptValues } = await import("./scriptValues");
  const heard = vi.fn();
  const off = scriptValues.subscribe(heard);
  expect(scriptValues.get()).toEqual({ kept: "1" });
  const undo = scriptValues.change({ op: "set", name: "a", value: "x" });
  expect(scriptValues.get()).toEqual({ kept: "1", a: "x" });
  undo();
  expect(scriptValues.get()).toEqual({ kept: "1" });
  expect(heard).toHaveBeenCalledTimes(2);
  off();
  scriptValues.change({ op: "clear" });
  expect(heard).toHaveBeenCalledTimes(2);
});

it("overlapping sends keep each other's values, and a change by hand wins over a send that was on its way", async () => {
  const { scriptValues } = await import("./scriptValues");
  const [one, two] = [scriptValues.forSend(), scriptValues.forSend()];
  expect(one.vars()).toEqual({ kept: "1" });
  two.vars();
  scriptValues.change({ op: "set", name: "b", value: "by hand" });
  one.keep([{ op: "set", name: "a", value: "one" }, { op: "set", name: "b", value: "one" }]);
  two.keep([{ op: "set", name: "c", value: "two" }]);
  two.keep(undefined);
  expect(scriptValues.get()).toEqual({ kept: "1", a: "one", b: "by hand", c: "two" });
});
