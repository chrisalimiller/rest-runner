import { useEffect, useState } from "react";
import { SPARKLINE_POINTS } from "../../lib/tools/metrics";
import { seriesFor, subscribeMetrics } from "../../lib/tools/metricsStore";
import type { MetricPoint } from "../../lib/tools/types";

/**
 * The stored readings of one value from before `before` (epoch ms, exclusive), newest few, oldest first. Reads again whenever a run stores
 * readings for the tool. Empty while it reads, with no key, or when the database cannot be read.
 */
export function useMetricSeries(toolId: string, metricKey: string | null, before: number | null): MetricPoint[] {
  const [points, setPoints] = useState<MetricPoint[]>([]);
  const [version, setVersion] = useState(0);
  useEffect(() => subscribeMetrics((id) => id === toolId && setVersion((v) => v + 1)), [toolId]);
  useEffect(() => {
    if (metricKey === null || before === null) {
      setPoints([]);
      return;
    }
    let current = true;
    void seriesFor(toolId, metricKey, { until: before - 1, last: SPARKLINE_POINTS - 1 }).then((read) => current && setPoints(read));
    return () => {
      current = false;
    };
  }, [toolId, metricKey, before, version]);
  return points;
}
