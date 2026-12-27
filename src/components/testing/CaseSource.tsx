import { useLayoutEffect, useRef } from "react";
import { overriddenParts, PART_NAMES } from "../../lib/testing/caseRequest";
import type { RequestPart } from "../../lib/testing/requestSame";
import type { PickableRequest } from "../../lib/testing/requestSources";
import type { SavedCase } from "../../lib/testing/types";
import { CrossIcon, UndoIcon } from "../shell/Icons";

interface Props {
  saved: SavedCase;
  /** The saved request or example that the case follows, when it exists. */
  source?: PickableRequest;
  onOpen: () => void;
  onReset: (parts: RequestPart[]) => void;
  /** Lets the user choose another request for a case whose request is missing. */
  onChoose: () => void;
}

/** Says where the request of a case comes from and what the case changes, and gives changes back. */
export function CaseSource({ saved, source, onOpen, onReset, onChoose }: Props) {
  const root = useRef<HTMLDivElement>(null);
  const parts = overriddenParts(saved);
  // The button that was used goes away with its part. Focus moves to the one that takes its place.
  const focusAt = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (focusAt.current === null) return;
    const resets = root.current?.querySelectorAll<HTMLElement>("[data-reset]") ?? [];
    (resets[Math.min(focusAt.current, resets.length - 1)] ?? root.current?.querySelector<HTMLElement>(".case-source-name"))?.focus({ preventScroll: true });
    focusAt.current = null;
  }, [saved]);
  const reset = (which: RequestPart[], at: number) => {
    focusAt.current = at;
    onReset(which);
  };

  if (saved.request.kind === "own") return <div className="case-source small muted">This case has its own request. It does not follow a saved request.</div>;
  if (!source)
    return (
      <div className="case-source missing small" ref={root}>
        <span>
          <CrossIcon size={10} label="Problem:" /> The saved request of this case is missing, so the case fails without sending anything. Choose another request, or edit the request to give the case its own.
          {parts.length > 0 && ` The case keeps its own ${parts.map((p) => PART_NAMES[p]).join(", ")}.`}
        </span>
        <button className="link-btn small" onClick={onChoose}>
          Choose request…
        </button>
      </div>
    );
  const name = source.path.slice(source.isExample ? -2 : -1).join(" › ");
  return (
    <div className="case-source small" ref={root}>
      <span className="case-source-from">
        <span className="muted">From</span>
        <button className="link-btn small case-source-name" onClick={onOpen} title={`Open in Requests: ${source.path.join(" › ")}`}>
          {name}
        </button>
      </span>
      {parts.length === 0 ? (
        <span className="muted">Same as the saved request</span>
      ) : (
        <>
          <span className="case-overrides">
            <span className="muted">Overrides:</span>
            {parts.map((p, i) => (
              <span key={p} className="case-override">
                {PART_NAMES[p]}
                <button className="square-btn" data-reset={p} onClick={() => reset([p], i)} aria-label={`Reset ${PART_NAMES[p]}`} title={`Reset ${PART_NAMES[p]} to the saved request`}>
                  <UndoIcon size={12} />
                </button>
              </span>
            ))}
          </span>
          {parts.length > 1 && (
            <button className="link-btn small" onClick={() => reset(parts, 0)} title="Reset every part to the saved request">
              Reset all
            </button>
          )}
        </>
      )}
    </div>
  );
}
