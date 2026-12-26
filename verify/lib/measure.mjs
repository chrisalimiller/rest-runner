// The turn a measured check takes, and the arithmetic on what it measured.
import { takeTurn } from "./client.mjs";

/**
 * Every turn the service gives out for work, so nothing else of it runs beside the measure. The service needs no change,
 * so worktrees with an older verify/ wait too. All measures take them in this order, and everyone else holds one turn at
 * a time, or a page and then the separate one, so nobody can wait for each other. The long ones come first, so checks
 * keep running while a measure waits. The pages are asked for together: one after another, each would wait behind every
 * check that asked in between.
 */
const TURNS = [["heavy"], ["build"], ["page", "page", "page", "page"], ["separate"]];

/** Waits until nothing else runs and returns the function that gives the turns back. A killed process gives them back. */
export async function takeMeasureTurn() {
  const held = [];
  const release = () => held.splice(0).forEach((r) => r());
  try {
    for (const pools of TURNS) await Promise.all(pools.map(async (pool) => held.push(await takeTurn(pool))));
  } catch (error) {
    release();
    throw error;
  }
  return release;
}

const round = (n) => Math.round(n * 10) / 10;
const sorted = (values) => [...values].sort((a, b) => a - b);
const median = (values) => {
  const s = sorted(values);
  return (s[Math.floor((s.length - 1) / 2)] + s[Math.ceil((s.length - 1) / 2)]) / 2;
};

/** One measure from its repetitions. `spread` is (slowest - fastest) / median, in percent. */
export function summarize(name, runs) {
  if (!runs.length) throw new Error(`${name} was not repeated at all.`);
  const ms = runs.map((r) => r.ms);
  const frames = sorted(runs.flatMap((r) => r.frames));
  const elements = runs.map((r) => r.elements).filter((n) => n !== null);
  return {
    name,
    times: runs.length,
    ms: round(median(ms)),
    spread: round((100 * (Math.max(...ms) - Math.min(...ms))) / median(ms)),
    all: ms.map(round),
    // Nearest rank: 95 of 100 frames took this long or less.
    frameMs: frames.length ? round(frames[Math.ceil(frames.length * 0.95) - 1]) : null,
    // 0 means no task over 50 ms: the browser reports no shorter ones.
    longTaskMs: round(Math.max(0, ...runs.flatMap((r) => r.longTasks))),
    elements: elements.length ? Math.max(...elements) : null,
  };
}

/** One line for each number over its limit. A limit on a number that was not measured fails too. */
export function overLimits(numbers, limits) {
  return Object.entries(limits).flatMap(([key, limit]) => {
    if (typeof numbers[key] !== "number") return [`${numbers.name}: ${key} has a limit but was not measured.`];
    return numbers[key] > limit ? [`${numbers.name}: ${key} is ${numbers[key]}, over the limit of ${limit}.`] : [];
  });
}

export const describeMeasure = (n) =>
  [
    `${n.name}: ${n.ms} ms (median of ${n.times}, spread ${n.spread}%)`,
    n.frameMs !== null && `95th percentile frame ${n.frameMs} ms`,
    `longest task ${n.longTaskMs ? `${n.longTaskMs} ms` : "under 50 ms"}`,
    n.elements !== null && `${n.elements} elements`,
  ]
    .filter(Boolean)
    .join(", ");
