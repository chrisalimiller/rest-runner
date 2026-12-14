import { useRef, useState } from "react";
import type { PickableRequest } from "../../lib/testing/requestSources";
import { AddRequestFlyout } from "./AddRequestFlyout";
import "./starterViews.css";

const NONE = new Map<string, number>();

/** "Start from a request": the saved-request picker that makes a tool out of the request chosen. For an empty tool page. */
export function StartFromRequest({ onPick }: { onPick: (r: PickableRequest) => void }) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button
        ref={button}
        type="button"
        className="secondary start-from-request"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-controls={open ? "add-request-flyout" : undefined}
        title="Pick a saved request: its tool gets an input for each value the environment lacks"
      >
        Start from a request
      </button>
      {open && (
        <AddRequestFlyout
          anchor={button}
          counts={NONE}
          onAdd={(r) => {
            setOpen(false);
            onPick(r);
          }}
          onClose={(toButton) => {
            setOpen(false);
            if (toButton) button.current?.focus();
          }}
        />
      )}
    </>
  );
}
