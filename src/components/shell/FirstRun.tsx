import { useRef, useState, type CSSProperties } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import sample from "../../assets/sample-workspace.json";
import { APP_NAME } from "../../lib/identity";
import { DialogTitleBar } from "./WindowControls";
import "../revealsMotion.css";
import { setActiveEnvironmentId } from "../../lib/activeEnvironment";
import { importWorkspace } from "../../lib/workspace";
import { requireStoredWrites } from "../../lib/pendingWrites";
import { readKeychain } from "../../lib/secretStore";
import type { LandedSheets } from "../../lib/sheet/sheetStore";
import { landFileSheets, markOnboarded, readWorkspace, writeWorkspace } from "../../lib/workspaceStore";
import { AlertIcon } from "./Icons";

interface Props {
  /** Called after something was imported (so every mode reads environments again) or the screen was dismissed. */
  onDone: (changed: boolean) => void;
}

const delay = (ms: number) => ({ "--delay": `${ms}ms` }) as CSSProperties;

/** Shown once on a fresh install: bring in a teammate's workspace file, try the sample, or start empty. */
export function FirstRun({ onDone }: Props) {
  const [error, setError] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  // Waiting for the keychain: a second click does nothing.
  const busy = useRef(false);

  const bringIn = async (text: string, name: string, selectEnv?: string) => {
    if (busy.current) return;
    busy.current = true;
    try {
      await readKeychain();
      requireStoredWrites();
      const before = readWorkspace();
      const { sheets, ...result } = importWorkspace(text, before);
      if (!writeWorkspace(result)) throw new Error("local storage is full");
      if (sheets?.size) {
        let rows: LandedSheets | undefined;
        try {
          rows = await landFileSheets(sheets);
          if (!(await rows.stored)) throw new Error("there is no room for its rows on this computer");
        } catch (e) {
          // All of the file or nothing, as with an import later on.
          writeWorkspace(before);
          rows?.undo(() => false);
          throw e;
        }
      }
      markOnboarded();
      if (selectEnv) setActiveEnvironmentId(selectEnv);
      onDone(true);
    } catch (e) {
      setError(`Could not import ${name}: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      busy.current = false;
    }
  };

  return (
    <Dialog open>
      <DialogContent
        showCloseButton={false}
        onEscapeKeyDown={(e) => e.preventDefault()}
        onPointerDownOutside={(e) => e.preventDefault()}
        onInteractOutside={(e) => e.preventDefault()}
        className="first-run rr-first-run inset-0 top-0 left-0 grid h-screen max-w-none translate-x-0 translate-y-0 place-items-center rounded-none border-0 bg-background p-6 text-foreground shadow-none sm:max-w-none"
      >
        <div className="first-run-card">
          <DialogTitle className="rr-stagger-item rr-lead text-[26px] font-semibold tracking-tight text-foreground" style={delay(0)}>
            Welcome to {APP_NAME}
          </DialogTitle>
          <DialogDescription className="muted rr-stagger-item rr-support text-sm text-muted-foreground" style={delay(50)}>
            Send requests, run them against a CSV, check the responses, and chain it all into flows. How do you want to start?
          </DialogDescription>
          <div className="first-run-choices">
            <Button
              variant="outline"
              className="first-run-choice rr-stagger-item h-auto w-full flex-col items-start gap-1 whitespace-normal rounded-lg border border-border bg-card p-4 text-left transition-colors duration-100 hover:border-primary/70 hover:bg-accent/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/70"
              style={delay(90)}
              onClick={() => fileInput.current?.click()}
            >
              <strong className="text-[13px] font-semibold text-foreground">Import a shared workspace</strong>
              <span className="text-xs leading-relaxed font-normal text-muted-foreground">
                Pick a file a teammate exported: collections, environments, test suites and flows. Secret values are never in the file.
              </span>
            </Button>
            <Button
              variant="outline"
              className="first-run-choice rr-stagger-item h-auto w-full flex-col items-start gap-1 whitespace-normal rounded-lg border border-border bg-card p-4 text-left transition-colors duration-100 hover:border-primary/70 hover:bg-accent/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/70"
              style={delay(130)}
              onClick={() => void bringIn(JSON.stringify(sample), "the sample workspace", sample.environments[0].id)}
            >
              <strong className="text-[13px] font-semibold text-foreground">Open the sample workspace</strong>
              <span className="text-xs leading-relaxed font-normal text-muted-foreground">
                A few requests, a test suite and a flow against a public echo API. Nothing to set up.
              </span>
            </Button>
            <Button
              variant="outline"
              className="first-run-choice rr-stagger-item h-auto w-full flex-col items-start gap-1 whitespace-normal rounded-lg border border-border bg-card p-4 text-left transition-colors duration-100 hover:border-primary/70 hover:bg-accent/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/70"
              style={delay(160)}
              onClick={() => {
                if (busy.current) return;
                markOnboarded();
                onDone(false);
              }}
            >
              <strong className="text-[13px] font-semibold text-foreground">Start empty</strong>
              <span className="text-xs leading-relaxed font-normal text-muted-foreground">Begin with a blank request.</span>
            </Button>
          </div>
          {error && (
            <Alert variant="destructive" className="first-run-error mt-2">
              <AlertIcon size={15} />
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
          <input
            ref={fileInput}
            type="file"
            accept=".json,application/json"
            hidden
            onChange={async (e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (f) void bringIn(await f.text(), f.name);
            }}
          />
        </div>
        <DialogTitleBar />
      </DialogContent>
    </Dialog>
  );
}
