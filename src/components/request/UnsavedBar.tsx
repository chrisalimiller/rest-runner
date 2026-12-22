import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { ExitDiv } from "../ExitDiv";
import "./unsavedBarMotion.css";

/** How long the pointer must be held on Discard before the edits are thrown away. Matches the CSS fill. */
export const HOLD_TO_DISCARD_MS = 1000;
/** How long the keyboard "press again" confirmation stays armed. */
export const KEYBOARD_CONFIRM_MS = 4000;
const FOLLOW_UP_CLICK_MS = 500;

function protectActionArea(button: HTMLButtonElement, heldPointer?: number) {
  const bar = button.closest(".unsaved-bar");
  if (!bar) return;

  // The editor reclaims this space immediately. Keep both former buttons'
  // hit targets off the editor through the double-click interval.
  const shields = Array.from(bar.querySelectorAll("button"), (action) => {
    const { left, top, width, height } = action.getBoundingClientRect();
    const shield = document.createElement("div");
    shield.className = "unsaved-action-shield";
    shield.setAttribute("aria-hidden", "true");
    Object.assign(shield.style, {
      left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px`,
    });
    bar.parentElement?.append(shield);
    return shield;
  });
  const expire = () => setTimeout(() => shields.forEach((shield) => shield.remove()), FOLLOW_UP_CLICK_MS);
  if (heldPointer === undefined) {
    expire();
  } else {
    // Discard may complete before the original pointer is released.
    const listeners = new AbortController();
    const finish = () => {
      listeners.abort();
      expire();
    };
    const release = (event: PointerEvent) => {
      if (event.pointerId === heldPointer) finish();
    };
    const options = { capture: true, signal: listeners.signal };
    window.addEventListener("pointerup", release, options);
    window.addEventListener("pointercancel", release, options);
    window.addEventListener("blur", finish, options);
  }
}

interface Props {
  /** "changed": a saved request that has been edited (can be discarded). "new": never saved, so only Save. */
  kind: "changed" | "new";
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
    const button = e.currentTarget;
    const pointerId = e.pointerId;
    holdTimer.current = setTimeout(() => {
      holdTimer.current = null;
      setHolding(false);
      protectActionArea(button, pointerId);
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
    protectActionArea(e.currentTarget);
    onDiscard();
  }

  return (
    <ExitDiv className="unsaved-bar unsaved-bar-motion" role="status">
      <span className="unsaved-bar-label">
        <span className="unsaved-bar-dot" aria-hidden />
        {kind === "new" ? "Not saved" : "Unsaved changes"}
      </span>
      {kind === "changed" && (
        <button
          className={`secondary unsaved-discard${holding ? " holding" : ""}${kbdConfirm ? " kbd-confirm" : ""}`}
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
      <button className="secondary" onClick={(e) => {
        protectActionArea(e.currentTarget);
        onSave();
      }} title={`Save (${shortcut})`}>
        Save
        <span className="kbd-hint">{shortcut}</span>
      </button>
    </ExitDiv>
  );
}
