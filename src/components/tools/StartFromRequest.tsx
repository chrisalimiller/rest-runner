import { useRef, useState } from "react";
import type { PickableRequest } from "../../lib/testing/requestSources";
import { Button } from "@/components/ui/button";
import { AddRequestFlyout } from "./AddRequestFlyout";
import "./starterViews.css";

const NONE = new Map<string, number>();

export function StartFromRequest({ onPick }: { onPick: (r: PickableRequest) => void }) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  return (
    <>
      <Button
        ref={button}
        type="button"
        variant="secondary"
        size="sm"
        className="secondary start-from-request"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-controls={open ? "add-request-flyout" : undefined}
        title="Pick a saved request: its tool gets an input for each value the environment lacks"
      >
        Start from a request
      </Button>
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
