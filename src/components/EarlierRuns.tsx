import { useEffect, useState } from "react";
import { whenLabel } from "../lib/earlierSends";
import { flowEndLabel } from "../lib/flows/flowReport";
import type { FlowRunSummary } from "../lib/flows/types";
import { formatDateTime } from "../lib/format";
import { listListings, onRunsRemoved } from "../lib/runs/runStore";
import { onRunSaved } from "../lib/runs/registry";
import { sourceLabel, type TestRunSummary } from "../lib/testing/testRun";
import { CheckIcon, ClockIcon, CrossIcon } from "./shell/Icons";
import { usePopover } from "./usePopover";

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
  const { open, close, box, place, button } = usePopover();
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
    <div className="popover-host" ref={box}>
      <button type="button" className="link-btn small" {...button}>
        Earlier runs
      </button>
      {open && rows !== null && (
        <div className="popover-panel" role="dialog" aria-label="Earlier runs" style={place}>
          {shown.length === 0 && <p className="muted small nav-empty">No saved runs yet.</p>}
          <div className="popover-rows">
            {shown.map((r) => (
              <button
                key={r.id}
                className="nav-row run-row"
                onClick={() => {
                  close();
                  onOpen(r.id);
                }}
                title={[formatDateTime(r.startedAt), r.from].filter(Boolean).join("\n")}
              >
                <span className="nav-row-name">
                  {whenLabel(r.startedAt)}
                  {r.from && (
                    <>
                      {" "}
                      <ClockIcon size={11} label={r.from} />
                    </>
                  )}
                </span>
                {r.counts.map((c) => (
                  <span key={c.tone} className={`run-count tone-${c.tone}`}>
                    {c.tone === "bad" ? <CrossIcon size={10} /> : c.tone === "ok" ? <CheckIcon size={11} /> : null}
                    {c.text}
                  </span>
                ))}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
