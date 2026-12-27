import { Modal } from "../shell/Modal";

interface Props {
  toolName: string;
  /** Why Save is not possible, when it is not (for example a loop of calls). */
  blocked?: string;
  /** What the question is about, when it is not leaving the tool. */
  why?: string;
  cancelLabel?: string;
  onSave: () => void;
  onDiscard: () => void;
  onCancel: () => void;
}

/** Asked before leaving Build mode, closing the tab of a tool with edits that are not saved, or an import that replaces it. */
export function UnsavedDialog({ toolName, blocked, why = "You changed this tool and have not saved it.", cancelLabel = "Keep editing", onSave, onDiscard, onCancel }: Props) {
  return (
    <Modal label="Unsaved changes" onClose={onCancel} className="small-modal">
      <div className="modal-head">
        <h3>Save changes to “{toolName || "(unnamed)"}”?</h3>
      </div>
      <div className="dialog-body">
        <p>{why}</p>
        {blocked && (
          <p className="tone-bad" role="alert">
            It cannot be saved yet: {blocked}
          </p>
        )}
      </div>
      <div className="modal-foot">
        <button className="secondary" onClick={onCancel} autoFocus>
          {cancelLabel}
        </button>
        <span className="flex-gap" />
        <button className="secondary" onClick={onDiscard}>
          Discard
        </button>
        <button className="secondary" onClick={onSave} disabled={!!blocked}>
          Save
        </button>
      </div>
    </Modal>
  );
}
