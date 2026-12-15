import { describe, expect, it } from "vitest";
import { addDays, formatDate, isIsoDate, joinRange, localIsoDate, parseIsoDate, splitRange, startOfMonth } from "./dates";

describe("ISO dates", () => {
  it("accepts a real calendar day and nothing else", () => {
    expect(isIsoDate("2026-12-15")).toBe(true);
    expect(isIsoDate("2024-02-29")).toBe(true);
    expect(isIsoDate("2026-02-29")).toBe(false);
    expect(isIsoDate("2026-13-01")).toBe(false);
    expect(isIsoDate("2026-1-5")).toBe(false);
    expect(isIsoDate("2026-12-15T10:00")).toBe(false);
    expect(isIsoDate("")).toBe(false);
    expect(parseIsoDate("2026-12-05")).toEqual({ y: 2026, m: 12, d: 5 });
  });

  it("takes the day from the computer's clock, not from UTC", () => {
    expect(localIsoDate(new Date(2026, 11, 15, 23, 59))).toBe("2026-12-15");
    expect(localIsoDate(new Date(2026, 0, 1, 0, 0))).toBe("2026-01-01");
  });

  it("adds days across months, years and leap days, backwards too", () => {
    expect(addDays("2026-12-15", -7)).toBe("2026-12-08");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
    expect(addDays("2024-03-01", -1)).toBe("2024-02-29");
    expect(addDays("2026-12-15", 0)).toBe("2026-12-15");
    expect(addDays("nope", 1)).toBeNull();
    expect(addDays("2026-12-15", 1.5)).toBeNull();
  });

  it("finds the first of the month", () => {
    expect(startOfMonth("2026-12-15")).toBe("2026-12-01");
    expect(startOfMonth("2026-12-01")).toBe("2026-12-01");
    expect(startOfMonth("x")).toBeNull();
  });

  it("writes a date with a pattern", () => {
    expect(formatDate("2026-12-05", "yyyy-MM-dd")).toBe("2026-12-05");
    expect(formatDate("2026-12-05", "d MMM yyyy")).toBe("5 Dec 2026");
    expect(formatDate("2026-03-05", "MMMM d, yy")).toBe("March 5, 26");
    expect(formatDate("2026-03-05", "M/d")).toBe("3/5");
    expect(formatDate("2026-03-05", "dd.MM.yyyy")).toBe("05.03.2026");
    expect(formatDate("2026-03-05", "")).toBe("");
    expect(formatDate("2026-02-30", "yyyy")).toBeNull();
  });

  it("keeps the two ends of a range in one text", () => {
    expect(joinRange("2026-12-01", "2026-12-15")).toBe("2026-12-01/2026-12-15");
    expect(joinRange("", "")).toBe("");
    expect(joinRange("2026-12-01", "")).toBe("2026-12-01/");
    expect(splitRange("2026-12-01/2026-12-15")).toEqual({ from: "2026-12-01", to: "2026-12-15" });
    expect(splitRange("")).toEqual({ from: "", to: "" });
    expect(splitRange("2026-12-01")).toEqual({ from: "2026-12-01", to: "" });
    expect(splitRange(joinRange("", "2026-12-15"))).toEqual({ from: "", to: "2026-12-15" });
  });
});
