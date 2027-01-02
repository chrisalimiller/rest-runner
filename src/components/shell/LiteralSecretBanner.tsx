import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { AlertIcon } from "./Icons";
import "./shell.css";

interface Props {
  /** Point the credential field's aria-describedby at this id. */
  id: string;
  /** What is stored, as the headline names it: Password, Token, API key value. */
  label?: string;
  /** Moves the credential into a secret variable. Leave out where there is nothing to convert into (no button is shown). */
  onConvert?: () => void;
  /** Name of the active environment. Without one the button is disabled and the banner says why. */
  envName?: string;
}

/** Warn-only callout under a field that holds a credential typed in plain text. It wraps, so it never clips. */
export function LiteralSecretBanner({ id, label = "Password", onConvert, envName }: Props) {
  const noEnv = !envName;
  return (
    <Alert id={id} variant="warning" className="literal-banner flex flex-wrap items-start gap-2.5 px-3 py-2.5" role="note">
      <AlertIcon size={16} className="literal-banner-icon mt-0.5 shrink-0" />
      <div className="literal-banner-text min-w-0 flex-1">
        <AlertTitle className="text-xs font-semibold leading-snug">{label} is stored as plain text</AlertTitle>
        <AlertDescription className="text-xs leading-relaxed">
          <span>Use a {"{{variable}}"} or a secret environment variable instead.</span>
          {onConvert && noEnv && <span className="literal-banner-note text-muted-foreground">Select an environment to convert it to a variable.</span>}
        </AlertDescription>
      </div>
      {onConvert && (
        <Button
          type="button"
          variant="outline"
          size="xs"
          className="literal-banner-action ml-auto shrink-0 border-warning/40 bg-transparent text-warning hover:bg-warning/15 hover:text-warning"
          onClick={onConvert}
          disabled={noEnv}
          title={noEnv ? "Select an environment first" : `Save it as a secret variable in ${envName}`}
        >
          Convert to variable
        </Button>
      )}
    </Alert>
  );
}
