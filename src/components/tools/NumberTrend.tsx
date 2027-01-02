import { changeText, sparklinePath, sparklinePoints, type Trend } from "../../lib/tools/metrics";
import type { FieldFormat } from "../../lib/tools/types";

const WIDTH = 72;
const HEIGHT = 20;
const PAD = 2;

/**
 * How a Number block with history has moved: a tiny line of its last readings, and what changed since the one before. The line is
 * drawn from the values only (no axis): it shows the shape, and the sentence beside it gives the numbers.
 */
export function NumberTrend({ trend, format, now }: { trend: Trend; format: FieldFormat; now: number }) {
  const text = changeText(trend, format, now);
  const end = sparklinePoints(trend.values, WIDTH, HEIGHT, PAD).at(-1);
  return (
    <p className="tool-number-trend small text-muted-foreground" data-trend>
      <svg className="tool-spark" viewBox={`0 0 ${WIDTH} ${HEIGHT}`} width={WIDTH} height={HEIGHT} role="img" aria-label={`Last ${trend.values.length} readings`}>
        <path d={sparklinePath(trend.values, WIDTH, HEIGHT, PAD)} />
        {end && <circle cx={end[0]} cy={end[1]} r={2} />}
      </svg>
      <span className="tool-number-change text-foreground/80">{text}</span>
    </p>
  );
}
