import type { CSSProperties } from "react";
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
  onSend: () => void;
  onCancel: () => void;
}

/** One button keeps its size and focus as Send becomes Cancel. */
export function SendButton({ sending, label, warn = false, guarded = false, style, disabled = false, title, onSend, onCancel }: Props) {
  return (
    <button
      className={`send ${sending ? "cancel" : guarded ? "guarded" : ""}`}
      style={sending ? undefined : style}
      onClick={sending ? onCancel : onSend}
      disabled={!sending && disabled}
      title={sending ? "Cancel the request" : title}
      aria-label={sending ? "Cancel" : label}
    >
      {sending && <RunnerMark live className="cancel-runner" />}
      <span>
        {!sending && warn && <><AlertIcon size={13} /> </>}
        {sending ? "Cancel" : label}
      </span>
    </button>
  );
}
