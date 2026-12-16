/** Axis ticks for charts: 1-2-5 steps for numbers, calendar steps for dates. Pure; no drawing. */

export interface Tick {
  value: number;
  label: string;
}

/** The step (1, 2 or 5 times a power of ten) that gives at most `maxTicks` ticks across `span`. */
export function niceStep(span: number, maxTicks: number): number {
  if (!(span > 0) || !Number.isFinite(span)) return 1;
  const rough = span / Math.max(1, maxTicks - 1);
  const pow = 10 ** Math.floor(Math.log10(rough));
  for (const m of [1, 2, 5, 10]) if (m * pow >= rough) return m * pow;
  return 10 * pow;
}

/** Ticks at multiples of a nice step, from the one at or below `min` to the one at or above `max`. */
export function niceTicks(min: number, max: number, maxTicks: number): { values: number[]; step: number } {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return { values: [], step: 1 };
  const lo = Math.min(min, max);
  const hi = Math.max(min, max);
  if (lo === hi) return { values: [lo], step: 1 };
  const step = niceStep(hi - lo, maxTicks);
  const first = Math.floor(lo / step + 1e-9);
  const last = Math.ceil(hi / step - 1e-9);
  const values: number[] = [];
  // Multiplying an integer by the step (and trimming float noise) keeps 0.1 + 0.2 from showing as 0.30000000000000004.
  for (let i = first; i <= last; i++) values.push(Number((i * step).toPrecision(12)));
  return { values, step };
}

/** How many decimals a step needs to show every tick exactly: 0.25 needs 2, 5 and 200 need 0. */
export function stepDecimals(step: number): number {
  if (!(step > 0)) return 0;
  for (let d = 0; d < 8; d++) {
    const scaled = step * 10 ** d;
    if (Math.abs(scaled - Math.round(scaled)) < 1e-9 * Math.max(1, scaled)) return d;
  }
  return 8;
}

// ---- time ----

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const pad = (n: number) => String(n).padStart(2, "0");

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

type ClockUnit = "second" | "minute" | "hour";

/** The steps inside a day, shortest first: a unit, how many of it, and the length in ms (only to choose between them). */
const CLOCK_STEPS: readonly (readonly [ClockUnit, number, number])[] = [
  ["second", 1, SECOND],
  ["second", 5, 5 * SECOND],
  ["second", 15, 15 * SECOND],
  ["second", 30, 30 * SECOND],
  ["minute", 1, MINUTE],
  ["minute", 5, 5 * MINUTE],
  ["minute", 15, 15 * MINUTE],
  ["minute", 30, 30 * MINUTE],
  ["hour", 1, HOUR],
  ["hour", 3, 3 * HOUR],
  ["hour", 6, 6 * HOUR],
  ["hour", 12, 12 * HOUR],
];
const DAY_STEPS = [1, 2, 7, 14];
const MONTH_STEPS = [1, 3, 6];

function dayStart(ms: number): Date {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

const floorTo = (n: number, step: number) => Math.floor(n / step) * step;

/** The whole step at or before `t` in local time: the minute, the 6 hours, the 15 minutes the moment falls in. */
function startOf(t: number, unit: ClockUnit, step: number): Date {
  const d = new Date(t);
  if (unit === "second") d.setSeconds(floorTo(d.getSeconds(), step), 0);
  else if (unit === "minute") d.setMinutes(floorTo(d.getMinutes(), step), 0, 0);
  else d.setHours(floorTo(d.getHours(), step), 0, 0, 0);
  return d;
}

/**
 * One step later, through the date's own clock fields. Adding milliseconds would put 6 o'clock ticks at 7 o'clock for the rest
 * of the day after a clock change; this way a tick is always at the hour it says.
 */
function addStep(d: Date, unit: ClockUnit, step: number): Date {
  const n = new Date(d.getTime());
  if (unit === "second") n.setSeconds(n.getSeconds() + step);
  else if (unit === "minute") n.setMinutes(n.getMinutes() + step);
  else n.setHours(n.getHours() + step);
  return n;
}

/** The label of a tick: the time of day, with the date where a new day starts; or the day, month or year the step counts in. */
function timeLabel(ms: number, unit: "clock" | "day" | "month" | "year", step: number): string {
  const d = new Date(ms);
  const midnight = d.getHours() === 0 && d.getMinutes() === 0 && d.getSeconds() === 0;
  switch (unit) {
    case "clock":
      return midnight ? `${MONTHS[d.getMonth()]} ${d.getDate()}` : step < MINUTE ? `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}` : `${pad(d.getHours())}:${pad(d.getMinutes())}`;
    case "day":
      return `${MONTHS[d.getMonth()]} ${d.getDate()}`;
    case "month":
      return d.getMonth() === 0 || step > 1 ? `${MONTHS[d.getMonth()]} ${d.getFullYear()}` : MONTHS[d.getMonth()];
    case "year":
      return String(d.getFullYear());
  }
}

/**
 * Ticks on whole clock or calendar steps (every 15 minutes, 6 hours, 2 days, week, 3 months, 5 years) between two moments,
 * in local time, as many as fit in `maxTicks`. Inside the span only. One moment gives one tick.
 */
export function timeTicks(min: number, max: number, maxTicks: number): Tick[] {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return [];
  const lo = Math.min(min, max);
  const hi = Math.max(min, max);
  const fits = (count: number) => count <= Math.max(1, maxTicks);
  if (lo === hi) return [{ value: lo, label: timeLabel(lo, "clock", HOUR) }];
  const span = hi - lo;
  const clock = CLOCK_STEPS.find(([, , ms]) => fits(span / ms + 1));
  if (clock !== undefined) {
    const [unit, step, ms] = clock;
    const out: Tick[] = [];
    // At most a few hundred steps fit in a span this short, but a clock that stands still must not loop for ever.
    for (let d = startOf(lo, unit, step), guard = 0; d.getTime() <= hi && guard < 1000; guard++) {
      const t = d.getTime();
      if (t >= lo) out.push({ value: t, label: timeLabel(t, "clock", ms) });
      const next = addStep(d, unit, step);
      if (next.getTime() <= t) break;
      d = next;
    }
    return out;
  }
  const days = DAY_STEPS.find((s) => fits(span / (s * DAY) + 1));
  if (days !== undefined) {
    const out: Tick[] = [];
    const first = dayStart(lo);
    // A week starts on Monday, so weekly ticks line up with the calendar.
    const from = days >= 7 ? new Date(first.getFullYear(), first.getMonth(), first.getDate() - ((first.getDay() + 6) % 7)) : first;
    for (let d = from; d.getTime() <= hi; d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + days)) if (d.getTime() >= lo) out.push({ value: d.getTime(), label: timeLabel(d.getTime(), "day", days) });
    return out;
  }
  const a = new Date(lo);
  const months = MONTH_STEPS.find((s) => fits(span / (s * 30.44 * DAY) + 1));
  if (months !== undefined) {
    const out: Tick[] = [];
    // Steps of 3 and 6 months start at the quarter or half year.
    let m = a.getFullYear() * 12 + a.getMonth();
    m -= m % months;
    for (; ; m += months) {
      const t = new Date(Math.floor(m / 12), m % 12, 1).getTime();
      if (t > hi) break;
      if (t >= lo) out.push({ value: t, label: timeLabel(t, "month", months) });
    }
    return out;
  }
  const years = niceTicks(a.getFullYear(), new Date(hi).getFullYear(), maxTicks).values;
  return years.map((y) => new Date(y, 0, 1).getTime()).filter((t) => t >= lo && t <= hi).map((t) => ({ value: t, label: timeLabel(t, "year", 12) }));
}
