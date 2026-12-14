import { describe, expect, it } from "vitest";
import { niceStep, niceTicks, stepDecimals, timeTicks } from "./chartScale";

describe("niceTicks", () => {
  it("steps by 1, 2 or 5 times a power of ten and covers the data", () => {
    expect(niceTicks(0, 100, 6).values).toEqual([0, 20, 40, 60, 80, 100]);
    expect(niceTicks(3, 97, 6).values).toEqual([0, 20, 40, 60, 80, 100]);
    expect(niceTicks(0, 1, 6).values).toEqual([0, 0.2, 0.4, 0.6, 0.8, 1]);
    expect(niceTicks(0, 7, 5).values).toEqual([0, 2, 4, 6, 8]);
    expect(niceTicks(-3, 12, 5).values).toEqual([-5, 0, 5, 10, 15]);
  });
  it("never has float noise, however small the step", () => {
    expect(niceTicks(0, 0.3, 4).values).toEqual([0, 0.1, 0.2, 0.3]);
    expect(niceTicks(0, 0.0000003, 4).values.map(String)).toEqual(["0", "1e-7", "2e-7", "3e-7"]);
  });
  it("handles huge values and one value", () => {
    expect(niceTicks(0, 5e12, 6).values).toEqual([0, 1e12, 2e12, 3e12, 4e12, 5e12]);
    expect(niceTicks(4, 4, 6).values).toEqual([4]);
  });
  it("gives no ticks for a value that is not a number, and swaps a reversed pair", () => {
    expect(niceTicks(NaN, 1, 5).values).toEqual([]);
    expect(niceTicks(10, 0, 3).values).toEqual([0, 5, 10]);
  });
  it("never has more ticks than asked, over a range of spans", () => {
    for (const max of [1, 3, 7, 13, 99, 101, 1234, 56789, 0.37]) for (const count of [2, 3, 5, 8]) expect(niceTicks(0, max, count).values.length).toBeLessThanOrEqual(count + 1);
  });
  it("niceStep falls back to 1 for no span", () => {
    expect(niceStep(0, 5)).toBe(1);
  });
  it("stepDecimals is what the step needs", () => {
    expect([stepDecimals(5), stepDecimals(0.5), stepDecimals(0.25), stepDecimals(0.01), stepDecimals(200)]).toEqual([0, 1, 2, 2, 0]);
  });
});

const at = (y: number, m: number, d: number, h = 0, min = 0) => new Date(y, m - 1, d, h, min).getTime();

describe("timeTicks", () => {
  it("puts a tick on each day for a span of days, labelled with the month and day", () => {
    const t = timeTicks(at(2026, 12, 1), at(2026, 12, 5), 8);
    expect(t.map((x) => x.label)).toEqual(["Dec 1", "Dec 2", "Dec 3", "Dec 4", "Dec 5"]);
    expect(t.map((x) => x.value)).toEqual([1, 2, 3, 4, 5].map((d) => at(2026, 12, d)));
  });
  it("uses hours and minutes inside one day, and shows the date where a new day starts", () => {
    const t = timeTicks(at(2026, 12, 1, 9, 5), at(2026, 12, 1, 12, 55), 5);
    expect(t.map((x) => x.label)).toEqual(["10:00", "11:00", "12:00"]);
    const across = timeTicks(at(2026, 12, 1, 18), at(2026, 12, 2, 6), 5);
    expect(across.map((x) => x.label)).toContain("Dec 2");
  });
  it("steps weekly from a Monday, monthly, then yearly as the span grows", () => {
    const weeks = timeTicks(at(2026, 11, 1), at(2026, 12, 31), 8);
    expect(weeks.every((x) => new Date(x.value).getDay() === 1)).toBe(true);
    const months = timeTicks(at(2026, 1, 15), at(2026, 12, 15), 8);
    expect(months.map((x) => x.label)).toEqual(["Apr 2026", "Jul 2026", "Oct 2026"]);
    expect(timeTicks(at(2026, 1, 1), at(2026, 4, 1), 5).map((x) => x.label)).toEqual(["Jan 2026", "Feb", "Mar", "Apr"]);
    const years = timeTicks(at(2010, 3, 1), at(2026, 3, 1), 6);
    expect(years.map((x) => x.label)).toEqual(["2015", "2020", "2025"]);
  });
  it("stays inside the span and keeps to the number asked", () => {
    for (const days of [1, 3, 10, 40, 200, 900, 5000]) {
      const lo = at(2026, 1, 1);
      const hi = lo + days * 86_400_000;
      const t = timeTicks(lo, hi, 6);
      expect(t.length).toBeLessThanOrEqual(7);
      expect(t.every((x) => x.value >= lo && x.value <= hi)).toBe(true);
      expect(t.map((x) => x.value)).toEqual([...t.map((x) => x.value)].sort((a, b) => a - b));
    }
  });
  it("one moment is one tick, and nothing for a bad value", () => {
    expect(timeTicks(at(2026, 12, 3), at(2026, 12, 3), 5)).toEqual([{ value: at(2026, 12, 3), label: "Dec 3" }]);
    expect(timeTicks(NaN, 5, 5)).toEqual([]);
  });
});
