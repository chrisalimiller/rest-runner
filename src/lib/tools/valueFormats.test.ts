import { describe, expect, it } from "vitest";
import { bytesText, durationText, linkHref, percentText, relativeText } from "./valueFormats";

describe("percentText", () => {
  it("reads a value from -1 to 1 as a fraction and anything larger as a percent already", () => {
    expect(percentText(0.42)).toBe("42%");
    expect(percentText(42)).toBe("42%");
    expect(percentText(0)).toBe("0%");
    expect(percentText(-0.5)).toBe("-50%");
    expect(percentText(150)).toBe("150%");
  });

  it("the boundary is 1: it reads as 100%, not 1%", () => {
    expect(percentText(1)).toBe("100%");
    expect(percentText(1.01)).toBe("1%");
  });

  it("keeps one decimal and hides floating point noise", () => {
    expect(percentText(0.4256)).toBe("42.6%");
    expect(percentText(0.07)).toBe("7%");
  });
});

describe("bytesText", () => {
  it("uses 1024-based units and one decimal", () => {
    expect(bytesText(0)).toBe("0 B");
    expect(bytesText(12)).toBe("12 B");
    expect(bytesText(999)).toBe("999 B");
    expect(bytesText(1024)).toBe("1 KB");
    expect(bytesText(1536)).toBe("1.5 KB");
    expect(bytesText(5 * 1024 * 1024)).toBe("5 MB");
    expect(bytesText(1024 ** 3 * 2.25)).toBe("2.3 GB");
    expect(bytesText(1024 ** 4)).toBe("1 TB");
  });

  it("moves up a unit instead of showing 1024 of the one below", () => {
    expect(bytesText(1024 * 1024 - 1)).toBe("1 MB");
  });

  it("stays in terabytes for huge sizes and keeps the sign of a negative one", () => {
    expect(bytesText(1024 ** 5)).toMatch(/^1.?024 TB$/);
    expect(bytesText(-1536)).toBe("-1.5 KB");
  });
});

describe("durationText", () => {
  it("reads milliseconds", () => {
    expect(durationText(0)).toBe("0 ms");
    expect(durationText(850)).toBe("850 ms");
    expect(durationText(999.4)).toBe("999 ms");
  });

  it("reads seconds with one decimal", () => {
    expect(durationText(1000)).toBe("1 s");
    expect(durationText(1234)).toBe("1.2 s");
    expect(durationText(12_000)).toBe("12 s");
    expect(durationText(59_949)).toBe("59.9 s");
  });

  it("reads minutes, hours and days with the two largest units", () => {
    expect(durationText(60_000)).toBe("1 min");
    expect(durationText(180_000)).toBe("3 min");
    expect(durationText(200_000)).toBe("3 min 20 s");
    expect(durationText(3_600_000)).toBe("1 h");
    expect(durationText(3_900_000)).toBe("1 h 5 min");
    expect(durationText(2 * 86_400_000 + 3 * 3_600_000 + 59 * 60_000)).toBe("2 d 3 h");
  });

  it("rounds up into the next unit instead of showing 60 of the one below", () => {
    expect(durationText(59_960)).toBe("1 min");
    expect(durationText(3_599_700)).toBe("1 h");
  });

  it("keeps the sign of a negative duration", () => {
    expect(durationText(-1234)).toBe("-1.2 s");
  });
});

describe("relativeText", () => {
  const now = Date.UTC(2026, 11, 14, 12, 0, 0);
  const at = (ms: number) => relativeText(now + ms, now);
  const MIN = 60_000;
  const H = 60 * MIN;
  const D = 24 * H;

  it("says just now within a minute, either way", () => {
    expect(at(0)).toBe("just now");
    expect(at(-59_000)).toBe("just now");
    expect(at(59_000)).toBe("just now");
  });

  it("counts the past with ago and the future with in", () => {
    expect(at(-3 * H)).toBe("3 h ago");
    expect(at(3 * H)).toBe("in 3 h");
    expect(at(-5 * MIN)).toBe("5 min ago");
    expect(at(2 * D)).toBe("in 2 days");
    expect(at(-D)).toBe("1 day ago");
  });

  it("rounds down, so 59 minutes never reads as 1 h", () => {
    expect(at(-(H - 1))).toBe("59 min ago");
    expect(at(-(D - 1))).toBe("23 h ago");
    expect(at(-(2 * D - 1))).toBe("1 day ago");
  });

  it("moves on to months and years", () => {
    expect(at(-29 * D)).toBe("29 days ago");
    expect(at(-30 * D)).toBe("1 mo ago");
    expect(at(90 * D)).toBe("in 3 mo");
    expect(at(-365 * D)).toBe("1 y ago");
    expect(at(800 * D)).toBe("in 2 y");
  });
});

describe("linkHref", () => {
  it("accepts http and https addresses", () => {
    expect(linkHref("https://example.com/a?b=1")).toBe("https://example.com/a?b=1");
    expect(linkHref("http://localhost:8080")).toBe("http://localhost:8080");
    expect(linkHref("  https://example.com  ")).toBe("https://example.com");
  });

  it("refuses every other scheme and anything that is not an address", () => {
    for (const v of ["javascript:alert(1)", "JavaScript:alert(1)", "data:text/html,x", "file:///etc/passwd", "ftp://example.com", "mailto:a@b.c", "example.com", "/relative", "", 5, null, undefined, { a: 1 }]) {
      expect(linkHref(v)).toBeNull();
    }
  });
});
