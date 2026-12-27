import { useRef, useState, type CSSProperties } from "react";
import sample from "../../assets/sample-workspace.json";
import { APP_NAME } from "../../lib/identity";
import { useFocusTrap } from "../useFocusTrap";
import { DialogTitleBar } from "./WindowControls";
import { useExitTransition } from "../useExitTransition";
import "../revealsMotion.css";
import { setActiveEnvironmentId } from "../../lib/activeEnvironment";
import { importWorkspace } from "../../lib/workspace";
import { requireStoredWrites } from "../../lib/pendingWrites";
import { readKeychain } from "../../lib/secretStore";
import type { LandedSheets } from "../../lib/sheet/sheetStore";
import { landFileSheets, markOnboarded, readWorkspace, writeWorkspace } from "../../lib/workspaceStore";

interface Props {
  /** Called after something was imported (so every mode reads environments again) or the screen was dismissed. */
  onDone: (changed: boolean) => void;
}

const delay = (ms: number) => ({ "--delay": `${ms}ms` }) as CSSProperties;

/** Shown once on a fresh install: bring in a teammate's workspace file, try the sample, or start empty. */
export function FirstRun({ onDone }: Props) {
  const [error, setError] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLDivElement>(null);
  useFocusTrap(card);
  useExitTransition(root);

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
    <div className="first-run rr-first-run" data-state="open" ref={root} role="dialog" aria-modal="true" aria-labelledby="first-run-title">
      <div className="first-run-card" ref={card}>
        <h1 id="first-run-title" className="rr-stagger-item rr-lead" style={delay(0)}>Welcome to {APP_NAME}</h1>
        <p className="muted rr-stagger-item rr-support" style={delay(50)}>Send requests, run them against a CSV, check the responses, and chain it all into flows. How do you want to start?</p>
        <div className="first-run-choices">
          <button className="first-run-choice rr-stagger-item" style={delay(90)} onClick={() => fileInput.current?.click()}>
            <strong>Import a shared workspace</strong>
            <span>Pick a file a teammate exported: collections, environments, test suites and flows. Secret values are never in the file.</span>
          </button>
          <button className="first-run-choice rr-stagger-item" style={delay(130)} onClick={() => void bringIn(JSON.stringify(sample), "the sample workspace", sample.environments[0].id)}>
            <strong>Open the sample workspace</strong>
            <span>A few requests, a test suite and a flow against a public echo API. Nothing to set up.</span>
          </button>
          <button
            className="first-run-choice rr-stagger-item"
            style={delay(160)}
            onClick={() => {
              if (busy.current) return;
              markOnboarded();
              onDone(false);
            }}
          >
            <strong>Start empty</strong>
            <span>Begin with a blank request.</span>
          </button>
        </div>
        {error && (
          <p className="first-run-error" role="alert">
            {error}
          </p>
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
    </div>
  );
}
