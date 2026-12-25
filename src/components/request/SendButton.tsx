import type { CSSProperties } from "react";
import { RunnerMark } from "../shell/RunnerMark";

interface Props {
  sending: boolean;
  /** What the button says when idle: "Send", "Send to Prod", "⚠ Send". */
  label: string;
  guarded?: boolean;
  style?: CSSProperties;
  disabled?: boolean;
  title?: string;
  onSend: () => void;
  onCancel: () => void;
}

/** One button keeps its size and focus as Send becomes Cancel. */
export function SendButton({ sending, label, guarded = false, style, disabled = false, title, onSend, onCancel }: Props) {
  return (
    <button
      className={`send ${sending ? "cancel" : guarded ? "guarded" : ""}`}
      style={sending ? undefined : style}
      onClick={sending ? onCancel : onSend}
      disabled={!sending && disabled}
      title={sending ? "Cancel the request" : title}
      aria-label={sending ? "Cancel" : label.replace("⚠ ", "")}
    >
      {sending && <RunnerMark live className="cancel-runner" />}
      <span>{sending ? "Cancel" : label}</span>
    </button>
  );
}
