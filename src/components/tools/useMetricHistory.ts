import { useEffect, useState } from "react";
import { seriesFor, subscribeMetrics } from "../../lib/tools/metricsStore";
import type { MetricPoint } from "../../lib/tools/types";

interface Read {
  toolId: string;
  metricKey: string;
  points: MetricPoint[];
}

/** What was read, if it was read for this tool and key; null otherwise, so a changed key never shows the series of the one before. */
export function historyFor(read: Read | null, toolId: string, metricKey: string | null): MetricPoint[] | null {
  return metricKey !== null && read?.toolId === toolId && read.metricKey === metricKey ? read.points : null;
}

/**
 * Every stored reading of one value, oldest first, or null while they are being read (and with no key). The readings belong to the
 * tool and key they were read for: when either changes, nothing from the old value is returned, so a chart never shows one series under another's name.
 * Reads again whenever a run stores readings for the tool.
 */
export function useMetricHistory(toolId: string, metricKey: string | null): MetricPoint[] | null {
  const [read, setRead] = useState<Read | null>(null);
  const [version, setVersion] = useState(0);
  useEffect(() => subscribeMetrics((id) => id === toolId && setVersion((v) => v + 1)), [toolId]);
  useEffect(() => {
    if (metricKey === null) return;
    let current = true;
    void seriesFor(toolId, metricKey).then((points) => current && setRead({ toolId, metricKey, points }));
    return () => {
      current = false;
    };
  }, [toolId, metricKey, version]);
  return historyFor(read, toolId, metricKey);
}
