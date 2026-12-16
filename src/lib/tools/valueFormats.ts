/** The text of the newer field formats. Plain functions of their input: the clock is passed in, never read. */

function shortNumber(n: number): string {
  return n.toLocaleString(undefined, { maximumFractionDigits: 1 });
}

/**
 * A share as a percent. A value from -1 to 1 is a fraction (0.42 reads 42%, 1 reads 100%); anything larger is
 * already a percent (42 reads 42%). So a field that holds 1 meaning "1%" shows 100%.
 */
export function percentText(n: number): string {
  return `${shortNumber(Math.abs(n) <= 1 ? n * 100 : n)}%`;
}

const BYTE_UNITS = ["B", "KB", "MB", "GB", "TB"] as const;

/** A size in bytes with 1024-based units: 1536 reads "1.5 KB", 1024 "1 KB", 12 "12 B". */
export function bytesText(n: number): string {
  const sign = n < 0 ? "-" : "";
  let size = Math.abs(n);
  let unit = 0;
  // Compared as rounded for display: 1023.97 KB would print as 1,024 KB, so it moves up to 1 MB.
  while (Math.round(size * 10) / 10 >= 1024 && unit < BYTE_UNITS.length - 1) {
    size /= 1024;
    unit += 1;
  }
  return `${sign}${unit === 0 ? Math.round(size).toLocaleString() : shortNumber(size)} ${BYTE_UNITS[unit]}`;
}

/** The two largest units of a whole number of seconds, zero ones left out: "3 min", "3 min 20 s", "1 h 5 min", "2 d 3 h". */
function unitsText(totalSeconds: number): string {
  const d = Math.floor(totalSeconds / 86400);
  const h = Math.floor((totalSeconds % 86400) / 3600);
  const m = Math.floor((totalSeconds % 3600) / 60);
  const s = totalSeconds % 60;
  const parts: [number, string][] = totalSeconds < 3600 ? [[m, "min"], [s, "s"]] : totalSeconds < 86400 ? [[h, "h"], [m, "min"]] : [[d, "d"], [h, "h"]];
  return parts.filter(([n]) => n > 0).map(([n, u]) => `${n} ${u}`).join(" ");
}

/** A length of time given in milliseconds: "850 ms", "1.2 s", "3 min", "3 min 20 s", "1 h 5 min", "2 d 3 h". */
export function durationText(ms: number): string {
  const sign = ms < 0 ? "-" : "";
  const abs = Math.abs(ms);
  if (abs < 1000) return `${sign}${Math.round(abs)} ms`;
  // 59.96 s rounds to 60.0 s: that is 1 min.
  if (Math.round(abs / 100) < 600) return `${sign}${shortNumber(abs / 1000)} s`;
  return `${sign}${unitsText(Math.round(abs / 1000))}`;
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** How far a moment is from `now`: "3 h ago", "in 2 days", "just now" within a minute. The number is rounded down. */
export function relativeText(then: number, now: number): string {
  const diff = then - now;
  const abs = Math.abs(diff);
  if (abs < MINUTE) return "just now";
  const [n, unit] =
    abs < HOUR ? [Math.floor(abs / MINUTE), "min"] : abs < DAY ? [Math.floor(abs / HOUR), "h"] : abs < 30 * DAY ? [Math.floor(abs / DAY), ""] : abs < 365 * DAY ? [Math.floor(abs / (30 * DAY)), "mo"] : [Math.floor(abs / (365 * DAY)), "y"];
  const what = unit === "" ? `${n} ${n === 1 ? "day" : "days"}` : `${n} ${unit}`;
  return diff < 0 ? `${what} ago` : `in ${what}`;
}

/** The address a link value opens, or null when it is not an http or https address (it then shows as plain text). */
export function linkHref(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  try {
    const url = new URL(text);
    return url.protocol === "http:" || url.protocol === "https:" ? text : null;
  } catch {
    return null;
  }
}
