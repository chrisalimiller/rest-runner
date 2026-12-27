import { describe, expect, it } from "vitest";
import { certDot, certExpiresSoon } from "./requestStatus";

const NOW = Date.UTC(2026, 10, 6);
const DAY = 86_400_000;
const secs = (ms: number) => ms / 1000;

describe("certDot", () => {
  it("is green when a certificate is in use and amber when one runs out, which wins", () => {
    expect(certDot([], false, NOW)).toBeNull();
    expect(certDot([], true, NOW)).toBe("ok");
    const soon = secs(NOW + 10 * DAY);
    expect(certDot([soon], true, NOW)).toBe("warn");
    expect(certDot([soon], false, NOW)).toBe("warn");
  });
});

describe("certExpiresSoon", () => {
  it("is false at exactly 30 days and true just inside", () => {
    expect(certExpiresSoon([secs(NOW + 30 * DAY)], NOW)).toBe(false);
    expect(certExpiresSoon([secs(NOW + 30 * DAY - 1000)], NOW)).toBe(true);
  });
  it("counts expired certificates and ignores far ones", () => {
    expect(certExpiresSoon([secs(NOW - DAY)], NOW)).toBe(true);
    expect(certExpiresSoon([secs(NOW + 90 * DAY)], NOW)).toBe(false);
    expect(certExpiresSoon([], NOW)).toBe(false);
  });
});
