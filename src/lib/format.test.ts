import { describe, expect, it } from "vitest";
import { formatClock, splitBytes } from "./format";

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
