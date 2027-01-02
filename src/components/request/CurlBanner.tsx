import { Check, X } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import type { CurlNote } from "../../lib/curlImport";
import type { VarSwap } from "../../lib/curlVariables";
import "./curlImport.css";

interface Props {
  summary: string;
  swaps: VarSwap[];
  /** Name of the environment the variables came from. */
  envName: string;
  /** True while the request shows {{variables}}; false after "Keep literal values". */
  usingVars: boolean;
  notes: CurlNote[];
  onToggleVars: () => void;
  onUndo: () => void;
  onDismiss: () => void;
  /** The body was imported as GraphQL; this turns it into a plain JSON body. */
  onKeepJson?: () => void;
}

/** Joins "a, b and c". */
function listNames(names: string[]): React.ReactNode[] {
  return names.flatMap((n, i) => [
    i === 0 ? null : i === names.length - 1 ? " and " : ", ",
    <code key={n} className="curl-var">{`{{${n}}}`}</code>,
  ]);
}

/** Under the URL row after a cURL command filled a request: what was done, what was left out, and Undo. */
export function CurlBanner({ summary, swaps, envName, usingVars, notes, onToggleVars, onUndo, onDismiss, onKeepJson }: Props) {
  const names = [...new Set(swaps.map((s) => s.name))];
  const env = envName || "the selected environment";
  return (
    <Alert variant="info" role="status" className="curl-banner block mt-2 px-3 py-2">
      <div className="curl-banner-head">
        <strong className="text-foreground font-semibold">Filled from a cURL command</strong>
        <span className="muted curl-banner-summary text-muted-foreground">{summary}</span>
        <span className="curl-banner-gap" />
        <Button variant="link" size="xs" onClick={onUndo}>
          Undo
        </Button>
        <Button variant="ghost" size="icon-xs" onClick={onDismiss} aria-label="Dismiss" title="Dismiss">
          <X className="size-3.5" aria-hidden />
        </Button>
      </div>
      <AlertDescription className="block col-start-1 mt-1">
        <ul className="curl-banner-notes">
          {names.length > 0 && (
            <li>
              {usingVars ? (
                <>
                  <span className="curl-mark ok inline-flex align-middle"><Check className="size-3.5" aria-label="✓" /></span> Used {listNames(names)} from {env} where the values matched.{" "}
                  <Button variant="link" size="xs" className="h-auto p-0" onClick={onToggleVars}>
                    Keep literal values
                  </Button>
                </>
              ) : (
                <>
                  <span className="curl-mark muted">·</span> Kept the literal values.{" "}
                  <Button variant="link" size="xs" className="h-auto p-0" onClick={onToggleVars}>
                    Use variables
                  </Button>
                </>
              )}
            </li>
          )}
          {notes.map((n, i) => (
            <li key={i}>
              <span className={`curl-mark ${n.level === "warn" ? "warn" : "muted"}`}>{n.level === "warn" ? "!" : "·"}</span> {n.text}
              {n.action === "keep-json" && onKeepJson && (
                <>
                  {" "}
                  <Button variant="link" size="xs" className="h-auto p-0" onClick={onKeepJson}>
                    Keep as JSON
                  </Button>
                </>
              )}
            </li>
          ))}
        </ul>
      </AlertDescription>
    </Alert>
  );
}
