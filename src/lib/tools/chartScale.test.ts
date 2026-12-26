import { formatClock, formatDate } from "../format";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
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

const day = (y: number, m: number, d: number) => formatDate(new Date(y, m - 1, d), { year: false });
const at = (y: number, m: number, d: number, h = 0, min = 0, sec = 0) => new Date(y, m - 1, d, h, min, sec).getTime();

describe("timeTicks", () => {
  it("puts a tick on each day for a span of days, labelled with the month and day", () => {
    const t = timeTicks(at(2026, 12, 1), at(2026, 12, 5), 8);
    expect(t.map((x) => x.label)).toEqual([1, 2, 3, 4, 5].map((d) => day(2026, 12, d)));
    expect(t.map((x) => x.value)).toEqual([1, 2, 3, 4, 5].map((d) => at(2026, 12, d)));
  });
  it("uses hours and minutes inside one day, and shows the date where a new day starts", () => {
    const t = timeTicks(at(2026, 12, 1, 9, 5), at(2026, 12, 1, 12, 55), 5);
    expect(t.map((x) => x.label)).toEqual([formatClock("10:00"), formatClock("11:00"), formatClock("12:00")]);
    const across = timeTicks(at(2026, 12, 1, 18), at(2026, 12, 2, 6), 5);
    expect(across.map((x) => x.label)).toContain(day(2026, 12, 2));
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
    expect(timeTicks(at(2026, 12, 3), at(2026, 12, 3), 5)).toEqual([{ value: at(2026, 12, 3), label: day(2026, 12, 3) }]);
    expect(timeTicks(NaN, 5, 5)).toEqual([]);
  });
});

describe("timeTicks across a clock change (America/New_York)", () => {
  const zone = process.env.TZ;
  beforeAll(() => {
    process.env.TZ = "America/New_York";
  });
  afterAll(() => {
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  });
  const hours = (ticks: { value: number }[]) => ticks.map((t) => new Date(t.value).getHours());

  it("runs in the zone the tests below mean (otherwise they prove nothing)", () => {
    expect(new Date(2026, 2, 8, 12).getTimezoneOffset()).toBe(240);
    expect(new Date(2026, 0, 8, 12).getTimezoneOffset()).toBe(300);
  });
  it("keeps 6 hour ticks at 0, 6, 12 and 18 o'clock on the day the clocks go forward", () => {
    const t = timeTicks(at(2026, 3, 8), at(2026, 3, 9), 6);
    expect(hours(t)).toEqual([0, 6, 12, 18, 0]);
    expect(t.map((x) => x.label)).toEqual([day(2026, 3, 8), formatClock("06:00"), formatClock("12:00"), formatClock("18:00"), day(2026, 3, 9)]);
  });
  it("keeps 6 hour ticks at 0, 6, 12 and 18 o'clock on the day the clocks go back", () => {
    const t = timeTicks(at(2026, 11, 1), at(2026, 11, 2), 6);
    expect(hours(t)).toEqual([0, 6, 12, 18, 0]);
    expect(t.map((x) => x.label)).toEqual([day(2026, 11, 1), formatClock("06:00"), formatClock("12:00"), formatClock("18:00"), day(2026, 11, 2)]);
  });
  it("hourly ticks skip the hour that does not exist, and stay in order through the hour that happens twice", () => {
    const forward = timeTicks(at(2026, 3, 8), at(2026, 3, 8, 6), 8);
    expect(hours(forward)).toEqual([0, 1, 3, 4, 5, 6]);
    expect(forward.slice(1).every((x, i) => x.value - forward[i].value === 3_600_000)).toBe(true);
    const back = timeTicks(at(2026, 11, 1), at(2026, 11, 1, 5), 8);
    expect(hours(back)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(back.every((x, i) => i === 0 || x.value > back[i - 1].value)).toBe(true);
  });
  it("half hour, quarter hour and 30 second ticks stay on the clock and in order across both changes", () => {
    for (const [from, to] of [[at(2026, 3, 8, 1), at(2026, 3, 8, 4)], [at(2026, 11, 1, 0, 30), at(2026, 11, 1, 3)]] as const) {
      for (const max of [4, 7, 13]) {
        const t = timeTicks(from, to, max);
        expect(t.length).toBeGreaterThan(0);
        expect(t.every((x, i) => i === 0 || x.value > t[i - 1].value)).toBe(true);
        expect(t.every((x) => new Date(x.value).getMinutes() % 15 === 0 && new Date(x.value).getSeconds() === 0)).toBe(true);
      }
    }
    const secs = timeTicks(at(2026, 3, 8, 1, 59, 0), at(2026, 3, 8, 3, 0, 30), 5);
    expect(secs.every((x, i) => i === 0 || x.value > secs[i - 1].value)).toBe(true);
  });
  it("day ticks are midnights on both sides of a change", () => {
    const t = timeTicks(at(2026, 3, 6), at(2026, 3, 11), 8);
    expect(hours(t)).toEqual([0, 0, 0, 0, 0, 0]);
    const back = timeTicks(at(2026, 10, 30), at(2026, 11, 3), 8);
    expect(hours(back)).toEqual([0, 0, 0, 0, 0]);
  });
});
