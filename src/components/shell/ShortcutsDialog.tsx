import { Button } from "@/components/ui/button";
import { CloseIcon } from "./Icons";
import { Modal } from "./Modal";
import { ShortcutsList } from "./ShortcutsList";
import "./shell.css";

/** The keyboard shortcut list, from the same map the command palette reads its keys from. */
export function ShortcutsDialog({ onClose }: { onClose: () => void }) {
  return (
    <Modal label="Keyboard shortcuts" onClose={onClose} className="shortcuts-modal">
      <div className="modal-head flex items-center justify-between border-b border-border/80 px-5 py-3.5">
        <h3 className="m-0 text-[15px] font-semibold tracking-tight text-foreground">Keyboard shortcuts</h3>
        <Button variant="ghost" size="icon-xs" className="icon-btn" onClick={onClose} aria-label="Close">
          <CloseIcon />
        </Button>
      </div>
      <div className="shortcuts-body" tabIndex={-1} data-autofocus>
        <ShortcutsList />
      </div>
    </Modal>
  );
}
