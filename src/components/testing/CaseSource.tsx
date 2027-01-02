import { RotateCcw, X } from "lucide-react";
import { useLayoutEffect, useRef } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { overriddenParts, PART_NAMES } from "../../lib/testing/caseRequest";
import type { RequestPart } from "../../lib/testing/requestSame";
import type { PickableRequest } from "../../lib/testing/requestSources";
import type { SavedCase } from "../../lib/testing/types";

interface Props {
  saved: SavedCase;
  /** Missing when the saved request is. */
  source?: PickableRequest;
  onOpen: () => void;
  onReset: (parts: RequestPart[]) => void;
  onChoose: () => void;
}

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
          <X className="inline size-3 align-text-bottom text-destructive" aria-label="Problem:" /> The saved request of this case is missing, so the case fails without sending anything. Choose another request, or edit the request to give the case its own.
          {parts.length > 0 && ` The case keeps its own ${parts.map((p) => PART_NAMES[p]).join(", ")}.`}
        </span>
        <Button variant="link" size="xs" className="link-btn text-xs" onClick={onChoose}>
          Choose request…
        </Button>
      </div>
    );
  const name = source.path.slice(source.isExample ? -2 : -1).join(" › ");
  return (
    <div className="case-source small" ref={root}>
      <span className="case-source-from">
        <span className="muted">From</span>
        <Button variant="link" size="xs" className="link-btn case-source-name text-xs" onClick={onOpen} title={`Open the request: ${source.path.join(" › ")}`}>
          {name}
        </Button>
      </span>
      {parts.length === 0 ? (
        <span className="muted">Same as the saved request</span>
      ) : (
        <>
          <span className="case-overrides">
            <span className="muted">Overrides:</span>
            {parts.map((p, i) => (
              <Badge key={p} variant="secondary" className="case-override gap-1 rounded-sm px-1.5 py-0 text-[11px] font-normal">
                {PART_NAMES[p]}
                <Button variant="ghost" size="icon-xs" className="size-4 p-0 hover:bg-accent" data-reset={p} onClick={() => reset([p], i)} aria-label={`Reset ${PART_NAMES[p]}`} title={`Reset ${PART_NAMES[p]} to the saved request`}>
                  <RotateCcw className="size-2.5" />
                </Button>
              </Badge>
            ))}
          </span>
          {parts.length > 1 && (
            <Button variant="link" size="xs" className="link-btn text-xs" onClick={() => reset(parts, 0)} title="Reset every part to the saved request">
              Reset all
            </Button>
          )}
        </>
      )}
    </div>
  );
}
