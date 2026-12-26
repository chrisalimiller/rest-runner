export interface Run {
  ms: number;
  frames: number[];
  longTasks: number[];
  elements: number | null;
}
export interface Numbers {
  name: string;
  times: number;
  /** The median. */
  ms: number;
  spread: number;
  all: number[];
  frameMs: number | null;
  longTaskMs: number;
  elements: number | null;
}
/** The largest each number may be. */
export type Limits = Partial<Record<"ms" | "frameMs" | "longTaskMs" | "elements", number>>;

/** Waits until nothing else runs and returns the function that gives the turns back. */
export function takeMeasureTurn(): Promise<() => void>;
export function summarize(name: string, runs: Run[]): Numbers;
export function overLimits(numbers: Numbers, limits: Limits): string[];
export function describeMeasure(numbers: Numbers): string;
