import type { CSSProperties, MouseEvent } from "react";
import { RunnerMark } from "../shell/RunnerMark";
import { AlertIcon } from "../shell/Icons";

interface Props {
  sending: boolean;
  /** What the button says when idle: "Send", "Send to Prod". */
  label: string;
  /** Draws a warning sign before the label: some values are not filled in. */
  warn?: boolean;
  guarded?: boolean;
  style?: CSSProperties;
  disabled?: boolean;
  title?: string;
  onSend: (e: MouseEvent) => void;
  onCancel: () => void;
  cancelLabel?: string;
  cancelTitle?: string;
}

/** One button keeps its size and focus as Send becomes Cancel. */
export function SendButton({ sending, label, warn = false, guarded = false, style, disabled = false, title, onSend, onCancel, cancelLabel = "Cancel", cancelTitle = "Cancel the request" }: Props) {
  const face = <>{warn && <><AlertIcon size={13} /> </>}{label}</>;
  return (
    <button
      className={`send ${sending ? (guarded ? "cancel was-guarded" : "cancel") : guarded ? "guarded" : ""}`}
      style={sending ? undefined : style}
      // The second click of a double click on Send does not stop what the first one started.
      onClick={sending ? (e) => e.detail !== 2 && onCancel() : onSend}
      disabled={!sending && disabled}
      title={sending ? cancelTitle : title}
      aria-label={sending ? cancelLabel : label}
    >
      {sending ? (
        <>
          <span className="send-face">
            <RunnerMark live className="cancel-runner" />
            <span>{cancelLabel}</span>
          </span>
          {/* Never seen: it holds the width the button had before the send. */}
          <span className="send-size" aria-hidden>
            {face}
          </span>
        </>
      ) : (
        <span>{face}</span>
      )}
    </button>
  );
}
