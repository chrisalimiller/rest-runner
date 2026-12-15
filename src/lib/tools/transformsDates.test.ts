import { describe, expect, it } from "vitest";
import { applyTransforms, evaluateExpression, expressionCallsFunction, expressionError, expressionNames, parseExpression } from "./transforms";

const TODAY = "2026-12-15";
const val = (src: string, scope: Record<string, unknown> = {}) => evaluateExpression(src, scope, TODAY);

describe("expression functions", () => {
  it("today(), daysAgo(n), startOfMonth() and format() give ISO dates", () => {
    expect(val("today()")).toEqual({ ok: true, value: "2026-12-15" });
    expect(val("daysAgo(7)")).toEqual({ ok: true, value: "2026-12-08" });
    expect(val("daysAgo(0)")).toEqual({ ok: true, value: "2026-12-15" });
    expect(val("daysAgo(-3)")).toEqual({ ok: true, value: "2026-12-18" });
    expect(val("startOfMonth()")).toEqual({ ok: true, value: "2026-12-01" });
    expect(val('format(today(), "d MMM yyyy")')).toEqual({ ok: true, value: "15 Dec 2026" });
    expect(val('format(daysAgo(15), "yyyy-MM-dd")')).toEqual({ ok: true, value: "2026-11-30" });
  });

  it("reads inputs by name, a range by its parts, and does arithmetic on them", () => {
    expect(val("daysAgo(days)", { days: "30" })).toEqual({ ok: true, value: "2026-11-15" });
    expect(val("daysAgo(days * 2 + 1)", { days: "3" })).toEqual({ ok: true, value: "2026-12-08" });
    expect(val('format(dates.from, "MM/dd")', { dates: { from: "2026-01-09", to: "2026-02-01" } })).toEqual({ ok: true, value: "01/09" });
    expect(val("startOfMonth(dates.to)", { dates: { from: "2026-01-09", to: "2026-02-17" } })).toEqual({ ok: true, value: "2026-02-01" });
    expect(val("limit - 1", { limit: "10" })).toEqual({ ok: true, value: "9" });
    expect(val('"week of " + startOfMonth()')).toEqual({ ok: true, value: "week of 2026-12-01" });
  });

  it("calls nest and take commas inside brackets", () => {
    expect(val('format(startOfMonth(daysAgo(20)), "yyyy-MM")')).toEqual({ ok: true, value: "2026-11" });
    expect(val("(daysAgo(1))")).toEqual({ ok: true, value: "2026-12-14" });
  });

  it("refuses what it cannot read, with a sentence", () => {
    expect(expressionError("evil()")).toMatch(/not a function/);
    expect(expressionError("a.b()")).toMatch(/not a function/);
    expect(expressionError("constructor()")).toMatch(/not a function/);
    expect(expressionError("today(1)")).toMatch(/today\(\)/);
    expect(expressionError("daysAgo()")).toMatch(/daysAgo\(n\)/);
    expect(expressionError("daysAgo(1, 2)")).toMatch(/daysAgo\(n\)/);
    expect(expressionError("format(today())")).toMatch(/format\(date/);
    expect(expressionError("daysAgo(1")).toMatch(/Missing \)/);
    expect(expressionError("daysAgo(1,)")).toMatch(/Unexpected/);
    expect(expressionError(",")).toMatch(/Unexpected/);
    expect(parseExpression("1 + 2").ok).toBe(true);
  });

  it("says why a value is missing", () => {
    expect(val("daysAgo(days)", {})).toEqual({ ok: false, message: expect.stringContaining("days has no value") });
    expect(val("daysAgo(days)", { days: "soon" })).toEqual({ ok: false, message: expect.stringContaining("not valid") });
    expect(val("daysAgo(1.5)")).toEqual({ ok: false, message: expect.stringContaining("not valid") });
    expect(val('format("nope", "yyyy")')).toEqual({ ok: false, message: expect.stringContaining("not valid") });
    expect(val("1 / 0")).toEqual({ ok: false, message: expect.stringContaining("not valid") });
  });

  it("does not run anything: a name that is not a plain value has no value", () => {
    expect(val("constructor.name", {})).toEqual({ ok: false, message: expect.stringContaining("has no value") });
    expect(val("__proto__", {})).toEqual({ ok: false, message: expect.stringContaining("has no value") });
  });

  it("lists the names an expression reads, and whether it calls a function", () => {
    expect(expressionNames('format(daysAgo(days), "yyyy") + dates.from')).toEqual(["days", "dates.from"]);
    expect(expressionNames("1 +")).toBeNull();
    expect(expressionCallsFunction("today()")).toBe(true);
    expect(expressionCallsFunction("-today()")).toBe(true);
    expect(expressionCallsFunction("price * 2")).toBe(false);
    expect(expressionCallsFunction("price *")).toBe(false);
  });

  it("works in a compute step too, with the plain items it always read", () => {
    const r = applyTransforms([{ price: 4 }, { price: 6 }], [{ kind: "compute", name: "double", expr: "price * 2" }]);
    expect(r).toEqual({ ok: true, items: [{ price: 4, double: 8 }, { price: 6, double: 12 }] });
    const dated = applyTransforms([{ a: 1 }], [{ kind: "compute", name: "day", expr: 'format(today(), "yyyy")' }]);
    expect(dated.ok && /^\d{4}$/.test(String((dated.items[0] as { day: string }).day))).toBe(true);
  });
});
