import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { formatBytes } from "../lib/format";
import { clearRuns, onRunsRemoved, runUsage, type RunUsage } from "../lib/runs/runStore";
import { useToast } from "./shell/Toast";

const runs = (n: number) => `${n.toLocaleString("en-US")} ${n === 1 ? "run" : "runs"}`;

export function SavedRunsSetting() {
  const toast = useToast();
  const [usage, setUsage] = useState<RunUsage | null>(null);
  const [error, setError] = useState("");

  const refresh = useCallback(() => {
    runUsage().then(
      (u) => {
        setUsage(u);
        setError("");
      },
      () => setError("Could not read the saved runs."),
    );
  }, []);
  useEffect(() => {
    refresh();
    return onRunsRemoved(refresh);
  }, [refresh]);

  const clearable = usage ? usage.runs - usage.pinnedRuns : 0;
  const clear = async () => {
    if (!clearable) return;
    try {
      const cleared = await clearRuns();
      if (!cleared.count) return;
      const undoClear = () =>
        void cleared.undo().catch(() =>
          toast.show({
            message: "Could not undo clearing saved runs. They are still hidden.",
            action: { label: "Retry", onAction: undoClear },
          }),
        );
      toast.show({
        message: `Cleared ${runs(cleared.count)}`,
        onUndo: undoClear,
        onExpire: () => void cleared.commit().catch(() => toast.show({ message: "Could not clear all saved runs. The rest remain pending until restart." })),
      });
    } catch {
      setError("Could not clear the saved runs.");
    }
  };

  return (
    <section className="settings-block" aria-labelledby="saved-runs-title">
      <div className="update-setting">
        <span id="saved-runs-title" className="text-[13px] font-medium text-foreground">Saved runs</span>
        {/* Not `disabled`: the keyboard focus would be lost when the last run is cleared. */}
        <Button type="button" variant="secondary" size="sm" aria-disabled={!clearable} aria-describedby="saved-runs-help" onClick={() => void clear()}>
          Clear saved runs
        </Button>
      </div>
      <dl className="saved-runs">
        <dt>Size in use</dt>
        <dd>{usage ? `${formatBytes(usage.bytes)} in ${runs(usage.runs)}` : error ? "Unknown" : "Loading…"}</dd>
        <dt>Pinned</dt>
        <dd>{usage ? `${formatBytes(usage.pinnedBytes)} in ${runs(usage.pinnedRuns)}` : error ? "Unknown" : "Loading…"}</dd>
      </dl>
      <p id="saved-runs-help" className="muted small">
        Sends, runs of rows, suite runs, flow runs and lookups stay on this computer for 30 days, up to about 1 GB; above that the oldest go first. Pinned runs stay until you unpin them, and do not count toward the 1 GB. Clear leaves them too.
      </p>
      {error && <p role="alert" className="update-error text-destructive">{error}</p>}
    </section>
  );
}
