export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

/** Splits a formatted size into its number and unit, e.g. 1536 -> { value: "1.5", unit: "KB" }. */
export function splitBytes(bytes: number): { value: string; unit: string } {
  const [value, unit] = formatBytes(bytes).split(" ");
  return { value, unit };
}

/** Pretty-prints JSON when the body parses as JSON; otherwise returns it unchanged. */
export function prettyBody(body: string): { text: string; isJson: boolean } {
  const trimmed = body.trim();
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    try {
      return { text: JSON.stringify(JSON.parse(trimmed), null, 2), isJson: true };
    } catch {
      // not JSON
    }
  }
  return { text: body, isJson: false };
}

export function statusClass(status: number): string {
  if (status >= 200 && status < 300) return "ok";
  if (status >= 300 && status < 400) return "redirect";
  return "bad";
}

/** "142 ms" under a second, "2.0 s" under a minute, then "1 m 5 s". */
export function formatMs(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)} ms`;
  const s = ms / 1000;
  return s < 60 ? `${s.toFixed(1)} s` : `${Math.floor(s / 60)} m ${Math.round(s % 60)} s`;
}

// ---- times and dates ----
// One clock style and one date style for the whole interface, in the system locale. Stored values and exports keep their own.

type When = Date | number | string;

const CLOCK = { hour: "2-digit", minute: "2-digit" } as const;
const DAY = { day: "numeric", month: "short", year: "numeric" } as const;

const formatters = new Map<string, Intl.DateTimeFormat>();

/** Keeps each formatter: making one takes far longer than using it, and a list of 500 runs shows thousands of times. */
function format(at: When, options: Intl.DateTimeFormatOptions): string {
  const date = new Date(at);
  if (Number.isNaN(date.getTime())) return String(date);
  // A formatter stays in the time zone it was made in, so a computer that moves to another one gets new ones.
  const key = `${new Date().getTimezoneOffset()} ${JSON.stringify(options)}`;
  let formatter = formatters.get(key);
  if (!formatter) formatters.set(key, (formatter = new Intl.DateTimeFormat(undefined, options)));
  return formatter.format(date);
}

/** "09:30 PM" or "21:30". Seconds are for logs and send times. */
export function formatTime(at: When, { seconds = false } = {}): string {
  return format(at, seconds ? { ...CLOCK, second: "2-digit" } : CLOCK);
}

/** "Dec 25, 2026". Without the year only where a scale or a short name has no room for it. */
export function formatDate(at: When, { year = true, timeZone }: { year?: boolean; timeZone?: string } = {}): string {
  return format(at, { ...DAY, year: year ? "numeric" : undefined, timeZone });
}

export function formatDateTime(at: When, { seconds = false, year = true } = {}): string {
  return `${formatDate(at, { year })}, ${formatTime(at, { seconds })}`;
}

export function formatWeekday(at: When): string {
  return format(at, { weekday: "short" });
}

/** A stored "HH:MM" time of day, such as a schedule's, in the clock of the locale. Anything else is returned as it is. */
export function formatClock(time: string): string {
  const m = /^(\d{1,2}):(\d{2})$/.exec(time);
  return m && Number(m[1]) < 24 && Number(m[2]) < 60 ? formatTime(new Date(2000, 0, 1, Number(m[1]), Number(m[2]))) : time;
}
