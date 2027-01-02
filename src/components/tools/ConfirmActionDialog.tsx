import type { CSSProperties } from "react";
import type { WriteGuard } from "../../lib/tools/engine";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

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
    <Dialog open onOpenChange={(open) => { if (!open) onCancel(); }}>
      <DialogContent className="small-modal sm:max-w-md" showCloseButton={false} aria-label="Confirm action">
        <DialogHeader>
          <DialogTitle>{`${action} on ${environmentName}?`}</DialogTitle>
        </DialogHeader>
        <div className="dialog-body flex flex-col gap-3 text-[13px] text-muted-foreground">
          {text && <p className="text-foreground">{text}</p>}
          {guard && (
            <Alert variant={guard.production ? "destructive" : "warning"} className="py-2 text-xs">
              <p className="col-span-2">
                This sends to <strong>{guard.name}</strong>{guard.production ? ", which is marked as production." : "."}
              </p>
            </Alert>
          )}
          <p className="confirm-request mono flex items-center gap-2 rounded-md border border-border bg-background px-2.5 py-2 text-xs">
            <Badge variant="outline" className={cn("method shrink-0 rounded-[4px] px-1.5 py-0 text-[10px] font-semibold uppercase", `m-${method.toLowerCase()}`)}>
              {method}
            </Badge>
            <span className="confirm-url truncate text-foreground">{url}</span>
          </p>
        </div>
        <DialogFooter className="modal-foot flex items-center gap-2 sm:justify-between">
          <Button type="button" variant="secondary" onClick={onCancel} autoFocus>
            Cancel
          </Button>
          <span className="flex-gap" />
          <Button
            type="button"
            variant={guard ? "outline" : "default"}
            className={cn(guard && "secondary guarded border-[var(--guard)]/60 text-foreground hover:bg-[var(--guard)]/15")}
            style={guard ? ({ "--guard": guard.cssColor } as CSSProperties) : undefined}
            onClick={(e) => e.detail < 2 && onConfirm()}
          >
            {`${action} on ${environmentName}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
