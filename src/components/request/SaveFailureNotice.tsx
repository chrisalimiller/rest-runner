import { createPortal } from "react-dom";
import "./saveFailureNotice.css";

/** Stays on screen, over dialogs and in every section, until everything is saved again. */
export function SaveFailureNotice({ message, onRetry }: { message: string | null; onRetry: () => void }) {
  if (!message) return null;
  return createPortal(
    <div className="save-failure" role="alert">
      <span>{message} Your changes are still here but not stored.</span>
      <button className="secondary" onClick={onRetry}>
        Retry
      </button>
    </div>,
    document.body,
  );
}
