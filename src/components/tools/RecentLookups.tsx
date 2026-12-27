import { whenLabel } from "../../lib/earlierSends";
import { formatDateTime } from "../../lib/format";
import type { LookupRecord } from "../../lib/tools/types";
import { inputsSummary } from "../../lib/tools/view";
import { usePopover } from "../usePopover";

interface Props {
  /** The tool's saved lookups, newest first. */
  recents: LookupRecord[];
  /** The one on screen. */
  activeId: string | null;
  onOpen: (record: LookupRecord) => void;
  onClear: () => void;
  keeps: boolean;
  onKeep: (keep: boolean) => void;
}

/** A tool's saved lookups, and whether it keeps them. */
export function RecentLookups({ recents, activeId, onOpen, onClear, keeps, onKeep }: Props) {
  const { open, close, box, place, button } = usePopover();
  return (
    <div className="popover-host" ref={box}>
      <button type="button" className="link-btn recent-toggle" {...button}>
        Recent lookups{recents.length > 0 ? ` (${recents.length})` : ""}
      </button>
      {open && (
        <div className="popover-panel" role="dialog" aria-label="Recent lookups" style={place}>
          {recents.length === 0 && <p className="muted small nav-empty">{keeps ? "Lookups you run show up here." : "This tool keeps no history."}</p>}
          <div className="popover-rows">
            {recents.map((r) => (
              <button
                key={r.id}
                className={`nav-row run-row ${activeId === r.id ? "active" : ""}`}
                aria-current={activeId === r.id ? "true" : undefined}
                onClick={() => {
                  close();
                  onOpen(r);
                }}
                title={`${formatDateTime(r.startedAt)}${r.environmentName ? ` · ${r.environmentName}` : ""}${r.broken ? `\n${r.broken}` : ""}`}
              >
                <span className="nav-row-name">{r.sample ? "Sample from the file" : inputsSummary(r.inputs) || "(no inputs)"}</span>
                <span className="muted">{whenLabel(r.startedAt)}</span>
              </button>
            ))}
          </div>
          <div className="popover-foot">
            <label className="tool-keep small muted">
              <input type="checkbox" checked={keeps} onChange={(e) => onKeep(e.target.checked)} aria-describedby="tool-keep-hint" />
              Keep recent lookups
            </label>
            <p className="tool-keep-hint small muted" id="tool-keep-hint">
              {keeps ? "Lookups are kept for 30 days. The newest 20 are listed." : "Off: lookups aren't kept."}
            </p>
            {recents.length > 0 && (
              <button
                className="link-btn"
                onClick={() => {
                  close();
                  onClear();
                }}
              >
                Clear history
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
