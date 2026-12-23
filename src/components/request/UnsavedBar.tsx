import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import "./unsavedBarMotion.css";

/** How long the pointer must be held on Discard before the edits are thrown away. Matches the CSS fill. */
export const HOLD_TO_DISCARD_MS = 1000;
/** How long the keyboard "press again" confirmation stays armed. */
export const KEYBOARD_CONFIRM_MS = 4000;
const FOLLOW_UP_CLICK_MS = 500;

interface Props {
  /** "changed": a saved request that has been edited (can be discarded). "new": never saved, so only Save. */
  kind: "changed" | "new" | null;
  onSave: () => void;
  onDiscard: () => void;
  /** Shortcut shown on the Save button, e.g. "Ctrl S". */
  shortcut: string;
}

/**
 * A bar docked as the footer of the request column while the request has unsaved changes.
 * Discard is hold-to-confirm for pointers (a danger fill sweeps across the button without resizing it)
 * and press-twice for the keyboard, since it throws the edits away.
 */
export function UnsavedBar({ kind, onSave, onDiscard, shortcut }: Props) {
  const [lastKind, setLastKind] = useState(kind);
  const [discardPointer, setDiscardPointer] = useState<number | null>(null);
  const closing = kind === null;
  // A tab that opens already edited shows its bar at once; only a first edit fades it in.
  const [settled, setSettled] = useState(kind !== null);
  const visibleKind = kind ?? lastKind;
  const [holding, setHolding] = useState(false);
  const [kbdConfirm, setKbdConfirm] = useState(false);
  const [tapHint, setTapHint] = useState(false);
  const [hint, setHint] = useState("");
  const holdTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const holdStart = useRef(0);
  const onDiscardRef = useRef(onDiscard);
  onDiscardRef.current = onDiscard;

  const clearHold = useCallback(() => {
    if (holdTimer.current !== null) clearTimeout(holdTimer.current);
    holdTimer.current = null;
    setHolding(false);
  }, []);

  useLayoutEffect(() => {
    if (kind !== null) {
      setLastKind(kind);
    } else if (lastKind !== null && discardPointer === null) {
      setSettled(false);
      const timer = setTimeout(() => setLastKind(null), FOLLOW_UP_CLICK_MS);
      return () => clearTimeout(timer);
    }
  }, [kind, lastKind, discardPointer]);

  useLayoutEffect(() => {
    if (!closing) return;
    clearHold();
    setKbdConfirm(false);
    setTapHint(false);
    setHint("");
  }, [closing, clearHold]);

  useLayoutEffect(() => {
    if (discardPointer === null) return;
    const listeners = new AbortController();
    const finish = () => {
      listeners.abort();
      setDiscardPointer(null);
    };
    const release = (event: PointerEvent) => {
      if (event.pointerId === discardPointer) finish();
    };
    const options = { capture: true, signal: listeners.signal };
    window.addEventListener("pointerup", release, options);
    window.addEventListener("pointercancel", release, options);
    window.addEventListener("blur", finish, { signal: listeners.signal });
    return () => listeners.abort();
  }, [discardPointer]);

  useEffect(() => {
    if (!kbdConfirm) return;
    const t = setTimeout(() => setKbdConfirm(false), KEYBOARD_CONFIRM_MS);
    return () => clearTimeout(t);
  }, [kbdConfirm]);

  useEffect(() => {
    if (!tapHint) return;
    const t = setTimeout(() => setTapHint(false), 1500);
    return () => clearTimeout(t);
  }, [tapHint]);

  useEffect(
    () => () => {
      if (holdTimer.current !== null) clearTimeout(holdTimer.current);
    },
    [],
  );

  function onPointerDown(e: ReactPointerEvent<HTMLButtonElement>) {
    if (e.button !== 0 || !e.isPrimary || holdTimer.current !== null) return;
    setKbdConfirm(false);
    setTapHint(false);
    setHint("");
    setHolding(true);
    holdStart.current = performance.now();
    const pointerId = e.pointerId;
    holdTimer.current = setTimeout(() => {
      holdTimer.current = null;
      setHolding(false);
      setDiscardPointer(pointerId);
      onDiscardRef.current();
    }, HOLD_TO_DISCARD_MS);
  }

  function onPointerEnd() {
    const wasHolding = holdTimer.current !== null;
    clearHold();
    if (wasHolding && performance.now() - holdStart.current < HOLD_TO_DISCARD_MS) {
      setTapHint(true);
      setHint("Hold to discard");
    }
  }

  function onKeyDown(e: KeyboardEvent<HTMLButtonElement>) {
    if (e.key !== "Enter" && e.key !== " ") return;
    e.preventDefault(); // no synthetic click; the keyboard path is handled here
    if (e.repeat) return;
    if (!kbdConfirm) {
      setKbdConfirm(true);
      setHint("Press Enter again to discard changes");
      return;
    }
    setKbdConfirm(false);
    setHint("");
    onDiscard();
  }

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
        {visibleKind === "new" ? "Not saved" : "Unsaved changes"}
      </span>
      {visibleKind === "changed" && (
        <button
          className={`secondary unsaved-discard${holding ? " holding" : ""}${kbdConfirm ? " kbd-confirm" : ""}`}
          inert={closing}
          disabled={closing}
          title="Hold to discard changes"
          aria-label={kbdConfirm ? "Press Enter again to discard changes" : "Discard changes (hold, or press Enter twice)"}
          onPointerDown={onPointerDown}
          onPointerUp={onPointerEnd}
          onPointerLeave={onPointerEnd}
          onPointerCancel={onPointerEnd}
          onKeyDown={onKeyDown}
          onKeyUp={(e) => {
            if (e.key === " ") e.preventDefault();
          }}
          onClick={(e) => e.preventDefault()}
          onBlur={() => {
            clearHold();
            setKbdConfirm(false);
            setTapHint(false);
            setHint("");
          }}
        >
          <span aria-hidden>{kbdConfirm ? "Discard?" : tapHint ? "Hold to discard" : "Discard"}</span>
          <span className="hold-fill" aria-hidden>
            Discard
          </span>
          <span className="sr-only" aria-live="polite">
            {hint}
          </span>
        </button>
      )}
      <button className="secondary" inert={closing} disabled={closing} onClick={onSave} title={`Save (${shortcut})`}>
        Save
        <span className="kbd-hint">{shortcut}</span>
      </button>
    </div>
  );
}
