import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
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

/** Asked before leaving editing, closing the tab of a tool with edits that are not saved, or an import that replaces it. */
export function UnsavedDialog({ toolName, blocked, why = "You changed this tool and have not saved it.", cancelLabel = "Keep editing", onSave, onDiscard, onCancel }: Props) {
  return (
    <Modal label="Unsaved changes" onClose={onCancel} className="small-modal rounded-lg border border-border bg-popover text-popover-foreground shadow-[0_16px_40px_-8px_rgba(1,4,9,0.72),0_4px_14px_-4px_rgba(1,4,9,0.48),inset_0_1px_0_0_rgba(255,255,255,0.05)]">
      <div className="modal-head border-b border-border/80">
        <h3>Save changes to “{toolName || "(unnamed)"}”?</h3>
      </div>
      <div className="dialog-body flex flex-col gap-3 text-[13px] text-muted-foreground">
        <p>{why}</p>
        {blocked && (
          <Alert variant="destructive" className="py-2 text-xs">
            <p className="tone-bad col-span-2">
              It cannot be saved yet: {blocked}
            </p>
          </Alert>
        )}
      </div>
      <div className="modal-foot border-t border-border/80">
        <Button type="button" variant="secondary" className="secondary" onClick={onCancel} autoFocus>
          {cancelLabel}
        </Button>
        <span className="flex-gap" />
        <Button type="button" variant="outline" className="secondary" onClick={onDiscard}>
          Discard
        </Button>
        <Button
          type="button"
          className="secondary"
          onClick={onSave}
          disabled={!!blocked}
        >
          Save
        </Button>
      </div>
    </Modal>
  );
}
