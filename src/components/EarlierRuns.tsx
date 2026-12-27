import { useEffect, useState } from "react";
import { whenLabel } from "../lib/earlierSends";
import { flowEndLabel } from "../lib/flows/flowReport";
import type { FlowRunSummary } from "../lib/flows/types";
import { formatDateTime } from "../lib/format";
import { listListings } from "../lib/runs/runStore";
import { onRunSaved } from "../lib/runs/registry";
import { sourceLabel, type TestRunSummary } from "../lib/testing/testRun";
import { CheckIcon, ClockIcon, CrossIcon } from "./shell/Icons";
import { usePopover } from "./usePopover";

/** One run in the list of the item it ran. */
interface Row {
  id: string;
  startedAt: string;
  /** "passed", "2 failed", "stopped". */
  text: string;
  tone: "ok" | "bad" | "muted";
  /** Started by a schedule or a flow. */
  from?: string;
}

const LISTED = 50;

const suiteRow = (r: TestRunSummary): Row => ({
  id: r.id,
  startedAt: r.startedAt,
  text: r.failed > 0 ? `${r.failed} failed` : r.end === "completed" ? `${r.passed} passed` : "stopped",
  tone: r.failed > 0 ? "bad" : r.end === "completed" ? "ok" : "muted",
  from: r.source ? sourceLabel(r.source) ?? undefined : undefined,
});
const flowRow = (r: FlowRunSummary): Row => ({
  id: r.id,
  startedAt: r.startedAt,
  text: flowEndLabel(r),
  tone: r.end === "failed" ? "bad" : r.end === "cancelled" ? "muted" : "ok",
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
  const { open, close, box, button } = usePopover();
  const [rows, setRows] = useState<Row[] | null>(null);
  useEffect(() => {
    if (!open) return;
    let live = true;
    const read = () =>
      void listListings(`${kind}:${itemId}`, LISTED)
        .then((list) => {
          const summaries = list.map((l) => l.row as (TestRunSummary | FlowRunSummary) & { running?: boolean }).filter((r) => r && !r.running);
          if (live) setRows(kind === "suite" ? (summaries as TestRunSummary[]).map(suiteRow) : (summaries as FlowRunSummary[]).map(flowRow));
        })
        .catch(() => live && setRows([]));
    read();
    const off = onRunSaved(read);
    return () => {
      live = false;
      off();
    };
  }, [open, kind, itemId]);
  const shown = rows?.filter((r) => !hidden.has(r.id)) ?? [];
  return (
    <div className="popover-host" ref={box}>
      <button type="button" className="link-btn small" {...button}>
        Earlier runs
      </button>
      {open && (
        <div className="popover-panel" role="dialog" aria-label="Earlier runs">
          {rows !== null && shown.length === 0 && <p className="muted small nav-empty">No saved runs yet.</p>}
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
                <span className={`run-count tone-${r.tone}`}>
                  {r.tone === "bad" ? <CrossIcon size={10} /> : r.tone === "ok" ? <CheckIcon size={11} /> : null}
                  {r.text}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
