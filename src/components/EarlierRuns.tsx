import { useEffect, useState } from "react";
import { Check, Clock, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { whenLabel } from "../lib/earlierSends";
import { flowEndLabel } from "../lib/flows/flowReport";
import type { FlowRunSummary } from "../lib/flows/types";
import { formatDateTime } from "../lib/format";
import { listListings, onRunsRemoved } from "../lib/runs/runStore";
import { onRunSaved } from "../lib/runs/registry";
import { sourceLabel, type TestRunSummary } from "../lib/testing/testRun";

interface Count {
  text: string;
  tone: "ok" | "bad" | "muted";
}

/** One run in the list of the item it ran. */
interface Row {
  id: string;
  startedAt: string;
  /** "4 passed" and "2 failed", or how a flow ended. */
  counts: Count[];
  /** Started by a schedule or a flow. */
  from?: string;
}

const suiteRow = (r: TestRunSummary): Row => ({
  id: r.id,
  startedAt: r.startedAt,
  counts: [
    ...(r.passed > 0 || (r.end === "completed" && r.failed === 0) ? [{ text: `${r.passed} passed`, tone: "ok" } as const] : []),
    ...(r.failed > 0 ? [{ text: `${r.failed} failed`, tone: "bad" } as const] : []),
    ...(r.end === "completed" ? [] : [{ text: "stopped", tone: "muted" } as const]),
  ],
  from: r.source ? sourceLabel(r.source) ?? undefined : undefined,
});
const flowRow = (r: FlowRunSummary): Row => ({
  id: r.id,
  startedAt: r.startedAt,
  counts: [{ text: flowEndLabel(r), tone: r.end === "failed" ? "bad" : r.end === "cancelled" ? "muted" : "ok" }],
  from: r.trigger === "manual" ? undefined : "Scheduled",
});

interface Props {
  kind: "suite" | "flow";
  itemId: string;
  /** Runs whose delete can still be undone. */
  hidden: ReadonlySet<string>;
  onOpen: (runId: string) => void;
}

/** The saved runs of one suite or flow. Each opens its report in the item's tab. */
export function EarlierRuns({ kind, itemId, hidden, onOpen }: Props) {
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<Row[] | null>(null);
  useEffect(() => {
    if (!open) return;
    let live = true;
    const read = () =>
      void listListings(`${kind}:${itemId}`)
        .then((list) => {
          const summaries = list.map((l) => l.row as (TestRunSummary | FlowRunSummary) & { running?: boolean }).filter((r) => r && !r.running);
          if (live) setRows(kind === "suite" ? (summaries as TestRunSummary[]).map(suiteRow) : (summaries as FlowRunSummary[]).map(flowRow));
        })
        .catch(() => live && setRows([]));
    read();
    const offs = [onRunSaved(read), onRunsRemoved(read)];
    return () => {
      live = false;
      offs.forEach((off) => off());
    };
  }, [open, kind, itemId]);
  const shown = rows?.filter((r) => !hidden.has(r.id)) ?? [];
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button type="button" variant="link" size="xs" className="link-btn small">
          Earlier runs
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="popover-panel w-72 p-1.5" aria-label="Earlier runs">
        {rows === null ? (
          <p className="muted small nav-empty px-2 py-2">Loading…</p>
        ) : shown.length === 0 ? (
          <p className="muted small nav-empty px-2 py-2">No saved runs yet.</p>
        ) : (
          <div className="popover-rows flex flex-col gap-0.5">
            {shown.map((r) => (
              <Button
                key={r.id}
                type="button"
                variant="ghost"
                size="sm"
                className="nav-row run-row flex h-auto w-full cursor-pointer items-center justify-between gap-2 rounded-[4px] px-2 py-1.5 text-left text-xs font-normal transition-colors hover:bg-accent"
                onClick={() => {
                  setOpen(false);
                  onOpen(r.id);
                }}
                title={[formatDateTime(r.startedAt), r.from].filter(Boolean).join("\n")}
              >
                <span className="nav-row-name flex items-center gap-1 truncate text-foreground">
                  {whenLabel(r.startedAt)}
                  {r.from && <Clock className="size-3 text-muted-foreground" aria-label={r.from} />}
                </span>
                <span className="flex shrink-0 items-center gap-1">
                  {r.counts.map((c) => (
                    <Badge
                      key={c.tone}
                      variant={c.tone === "bad" ? "destructive" : c.tone === "ok" ? "success" : "secondary"}
                      className={`run-count tone-${c.tone} px-1.5 py-0 text-[10px]`}
                    >
                      {c.tone === "bad" ? <X className="size-2.5" /> : c.tone === "ok" ? <Check className="size-2.5" /> : null}
                      {c.text}
                    </Badge>
                  ))}
                </span>
              </Button>
            ))}
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}
