import { describe, expect, it, vi } from "vitest";
import { formatClock, formatDate, formatDateTime, formatTime, formatWeekday, splitBytes } from "./format";

describe("splitBytes", () => {
  it("splits bytes, kilobytes and megabytes into number and unit", () => {
    expect(splitBytes(391)).toEqual({ value: "391", unit: "B" });
    expect(splitBytes(1536)).toEqual({ value: "1.5", unit: "KB" });
    expect(splitBytes(3 * 1024 * 1024)).toEqual({ value: "3.00", unit: "MB" });
  });
});

describe("formatClock", () => {
  it("writes a stored time of day in the clock of the locale", () => {
    expect(formatClock("21:30")).toBe(new Date(2000, 0, 1, 21, 30).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" }));
    expect(formatClock("soon")).toBe("soon");
    for (const impossible of ["25:00", "24:00", "09:60"]) expect(formatClock(impossible)).toBe(impossible);
  });
});

describe("times and dates", () => {
  const clock = { hour: "2-digit", minute: "2-digit" } as const;
  const day = { day: "numeric", month: "short", year: "numeric" } as const;

  it("reads as the browser writes them", () => {
    for (const at of ["2026-12-26T21:34:05Z", "2026-07-01T00:00:00Z", 0]) {
      const d = new Date(at);
      expect(formatTime(at)).toBe(d.toLocaleTimeString(undefined, clock));
      expect(formatTime(at, { seconds: true })).toBe(d.toLocaleTimeString(undefined, { ...clock, second: "2-digit" }));
      expect(formatDate(at)).toBe(d.toLocaleDateString(undefined, day));
      expect(formatDate(at, { year: false, timeZone: "Asia/Tokyo" })).toBe(d.toLocaleDateString(undefined, { ...day, year: undefined, timeZone: "Asia/Tokyo" }));
      expect(formatWeekday(at)).toBe(d.toLocaleDateString(undefined, { weekday: "short" }));
    }
    expect(formatDateTime("not a time")).toBe("Invalid Date, Invalid Date");
  });

  it("makes a formatter once, not for every row of a list", () => {
    formatDateTime(0);
    const made = vi.spyOn(Intl, "DateTimeFormat");
    for (let i = 0; i < 500; i++) formatDateTime(i * 60_000);
    expect(made).not.toHaveBeenCalled();
    made.mockRestore();
  });
});
