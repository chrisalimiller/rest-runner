import { createPortal } from "react-dom";
import { AlertCircle } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import "./saveFailureNotice.css";

/** Stays on screen, over dialogs and in every section, until everything is saved again. */
export function SaveFailureNotice({ message, onRetry }: { message: string | null; onRetry: () => void }) {
  if (!message) return null;
  return createPortal(
    <Alert variant="destructive" className="save-failure flex items-center gap-3 w-max max-w-[calc(100vw-32px)] bg-popover shadow-lg shadow-black/30">
      <AlertCircle className="size-4 shrink-0 text-destructive" aria-hidden />
      <AlertDescription className="text-[13px] text-foreground">
        {message} Your changes are still here but not stored.
      </AlertDescription>
      <Button variant="outline" size="sm" onClick={onRetry}>
        Retry
      </Button>
    </Alert>,
    document.body,
  );
}
