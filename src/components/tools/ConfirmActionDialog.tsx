import type { CSSProperties } from "react";
import type { WriteGuard } from "../../lib/tools/engine";
import { Modal } from "../shell/Modal";

interface Props {
  /** The button's text. */
  action: string;
  environmentName: string;
  /** The write request, "POST /subscribers/42/suspend". */
  request: string;
  /** Why the environment asks, or null when only the block does. */
  guard: WriteGuard | null;
  /** The block's own confirm text, if it has one. */
  text?: string;
  onConfirm: () => void;
  onCancel: () => void;
}

/** Asked before an Action button sends to a guarded environment (or when the block has confirm text). Cancel is the focused button. */
export function ConfirmActionDialog({ action, environmentName, request, guard, text, onConfirm, onCancel }: Props) {
  const [method, ...rest] = request.split(" ");
  const url = rest.join(" ");
  return (
    <Modal label="Confirm action" onClose={onCancel} className="small-modal">
      <div className="modal-head">
        <h3>{`${action} on ${environmentName}?`}</h3>
      </div>
      <div className="dialog-body">
        {text && <p>{text}</p>}
        {guard && (
          <p>
            This sends to <strong>{guard.name}</strong>{guard.production ? ", which is marked as production." : "."}
          </p>
        )}
        <p className="confirm-request mono">
          <span className={`method m-${method.toLowerCase()}`}>{method}</span>
          <span className="confirm-url">{url}</span>
        </p>
      </div>
      <div className="modal-foot">
        <button className="secondary" onClick={onCancel} autoFocus>
          Cancel
        </button>
        <span className="flex-gap" />
        <button className={guard ? "secondary guarded" : "send"} style={guard ? ({ "--guard": guard.cssColor } as CSSProperties) : undefined} onClick={(e) => e.detail < 2 && onConfirm()}>
          {`${action} on ${environmentName}`}
        </button>
      </div>
    </Modal>
  );
}
