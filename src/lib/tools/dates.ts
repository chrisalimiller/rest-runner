/** Calendar dates as ISO text, "2026-12-15", and the few things a tool does with them. No time of day, no time zone. */

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** Year, month (1 to 12) and day of an ISO date; null for anything else, including a day the month does not have ("2026-02-30"). */
export function parseIsoDate(text: string): { y: number; m: number; d: number } | null {
  const hit = ISO_DATE.exec(text);
  if (!hit) return null;
  const y = Number(hit[1]);
  const m = Number(hit[2]);
  const d = Number(hit[3]);
  const at = new Date(Date.UTC(y, m - 1, d));
  return at.getUTCFullYear() === y && at.getUTCMonth() === m - 1 && at.getUTCDate() === d ? { y, m, d } : null;
}

export function isIsoDate(text: string): boolean {
  return parseIsoDate(text) !== null;
}

function iso(y: number, m: number, d: number): string {
  return `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

function isoOf(at: Date): string {
  return iso(at.getUTCFullYear(), at.getUTCMonth() + 1, at.getUTCDate());
}

/** The calendar day of a moment on this computer's clock. */
export function localIsoDate(now: Date): string {
  return iso(now.getFullYear(), now.getMonth() + 1, now.getDate());
}

/** The date `days` after `date` (before it when negative). Null when `date` is not a date or `days` is not a whole number. */
export function addDays(date: string, days: number): string | null {
  const p = parseIsoDate(date);
  if (!p || !Number.isInteger(days)) return null;
  const at = new Date(Date.UTC(p.y, p.m - 1, p.d + days));
  return Number.isNaN(at.getTime()) ? null : isoOf(at);
}

export function startOfMonth(date: string): string | null {
  const p = parseIsoDate(date);
  return p ? iso(p.y, p.m, 1) : null;
}

/**
 * Writes a date with a pattern: yyyy, yy, MMMM (December), MMM (Dec), MM, M, dd, d. Anything else in the pattern stays as it is,
 * so "yyyy-MM-dd" is "2026-12-05" and "d MMM yyyy" is "5 Dec 2026". Null when `date` is not a date.
 */
export function formatDate(date: string, pattern: string): string | null {
  const p = parseIsoDate(date);
  if (!p) return null;
  const tokens: Record<string, string> = {
    yyyy: String(p.y).padStart(4, "0"),
    yy: String(p.y % 100).padStart(2, "0"),
    MMMM: MONTH_NAMES[p.m - 1],
    MMM: MONTH_NAMES[p.m - 1].slice(0, 3),
    MM: String(p.m).padStart(2, "0"),
    M: String(p.m),
    dd: String(p.d).padStart(2, "0"),
    d: String(p.d),
  };
  return pattern.replace(/yyyy|yy|MMMM|MMM|MM|M|dd|d/g, (t) => tokens[t]);
}

/** The two ends of a date range, kept as one text "from/to" (ISO's way of writing an interval). */
export function splitRange(value: string): { from: string; to: string } {
  const at = value.indexOf("/");
  return at === -1 ? { from: value, to: "" } : { from: value.slice(0, at), to: value.slice(at + 1) };
}

/** Both ends as one text. Empty when neither is set, so an empty range stays empty. */
export function joinRange(from: string, to: string): string {
  return from === "" && to === "" ? "" : `${from}/${to}`;
}
