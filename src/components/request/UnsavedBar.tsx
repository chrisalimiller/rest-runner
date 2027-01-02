import { useLayoutEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import "./unsavedBarMotion.css";

interface Props {
  /** "changed": a saved request that has been edited (can be discarded). "new": never saved, so only Save. */
  kind: "changed" | "new" | null;
  onSave: () => void;
  onDiscard: () => void;
  /** Shortcut shown on the Save button, e.g. "Ctrl S". */
  shortcut: string;
  /** Shown instead of "Unsaved changes" when a saved request is used elsewhere. */
  usedBy?: React.ReactNode;
}

export function UnsavedBar({ kind, onSave, onDiscard, shortcut, usedBy }: Props) {
  const [lastKind, setLastKind] = useState(kind);
  const [settled, setSettled] = useState(kind !== null);
  const closing = kind === null;
  const visibleKind = kind ?? lastKind;
  useLayoutEffect(() => {
    if (kind !== null) {
      setLastKind(kind);
    } else if (lastKind !== null) {
      setSettled(false);
      const timer = setTimeout(() => setLastKind(null), 130);
      return () => clearTimeout(timer);
    }
  }, [kind, lastKind]);

  if (visibleKind === null) return null;

  return (
    <div
      className="unsaved-bar unsaved-bar-motion"
      data-state={closing ? "closing" : "open"}
      style={settled && !closing ? { animation: "none" } : undefined}
      role={closing ? undefined : "status"}
      aria-hidden={closing || undefined}
    >
      <span className="unsaved-bar-label">
        <span className="unsaved-bar-dot" aria-hidden />
        {visibleKind === "changed" && usedBy ? usedBy : visibleKind === "new" ? "Not saved" : "Unsaved changes"}
      </span>
      {visibleKind === "changed" && (
        <Button variant="secondary" size="sm" disabled={closing} aria-label="Discard changes" onClick={onDiscard}>
          Discard
        </Button>
      )}
      <Button variant="secondary" size="xs" className="secondary" inert={closing} disabled={closing} onClick={onSave} title={`Save (${shortcut})`}>
        Save
        <Kbd className="kbd-hint">{shortcut}</Kbd>
      </Button>
    </div>
  );
}
