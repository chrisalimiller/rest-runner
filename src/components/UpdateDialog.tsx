import { useEffect, useRef, useState, type ReactNode } from "react";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import { keychainNote } from "../lib/secretsUi";
import { isBrowserFallback } from "../lib/secretStore";
import { SavedRunsSetting } from "./SavedRunsSetting";
import { AppearanceControl } from "./shell/AppearanceControl";
import { DensityControl } from "./shell/DensityControl";
import { busyText, isBusy } from "../lib/busyWork";
import { unsettled } from "../lib/runs/registry";
import { canUpdate, checkForUpdate, installedVersion, type FoundUpdate } from "../lib/updater";
import { downloadPercent, plainNotes, releaseDate, versionLabel, type UpdateInfo, type UpdateState } from "../lib/updates";
import { ShortcutsList } from "./shell/ShortcutsList";
import { APP_NAME } from "../lib/identity";
import { loadConfirmProduction, saveConfirmProduction } from "../lib/productionGuard";
import { setRainbowBrackets } from "../lib/rainbowBrackets";
import { useRainbowBrackets } from "./useRainbowBrackets";
import { setIndentRainbow } from "../lib/indentRainbow";
import { useIndentRainbow } from "./useIndentRainbow";
import {
  DEFAULT_REQUEST_TIMEOUT_SECONDS, DEFAULT_RESPONSE_LIMIT, MAX_REQUEST_TIMEOUT_SECONDS, MAX_RESPONSE_LIMIT,
  getRequestTimeoutSeconds, getResponseLimit, isRequestTimeoutSeconds, setRequestTimeoutSeconds, setResponseLimit,
} from "../lib/http";
import "./updateDialog.css";

type SettingsPage = "general" | "shortcuts" | "about";

/** Keeps an `onClose` prop on the root element returned by `UpdateDialog` (for `UpdateDialog.test.tsx`). */
function SettingsDialogShell({ onClose, children }: { onClose: () => void; children: ReactNode }) {
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        showCloseButton={false}
        aria-label="Settings"
        className="modal update-modal flex h-[min(680px,88vh)] max-h-[88vh] w-[min(880px,94vw)] flex-col gap-0 overflow-hidden p-0 sm:max-w-[880px]"
      >
        <DialogTitle className="sr-only">Settings</DialogTitle>
        {children}
      </DialogContent>
    </Dialog>
  );
}

/** Settings and About: updates are checked only when requested. */
export function UpdateDialog({ onClose }: { onClose: () => void }) {
  const [page, setPage] = useState<SettingsPage>("general");
  const [version, setVersion] = useState("");
  const [state, setState] = useState<UpdateState>({ kind: "idle" });
  const [confirmProd, setConfirmProd] = useState(loadConfirmProduction);
  const rainbow = useRainbowBrackets();
  const indentRainbow = useIndentRainbow();
  const [limit, setLimit] = useState(() => String(getResponseLimit()));
  const [limitError, setLimitError] = useState("");
  const [timeout, setTimeoutText] = useState(() => String(getRequestTimeoutSeconds()));
  const [timeoutError, setTimeoutError] = useState("");
  const [focusField, setFocusField] = useState<"limit" | "timeout" | null>(null);
  const limitInput = useRef<HTMLInputElement>(null);
  const timeoutInput = useRef<HTMLInputElement>(null);
  const found = useRef<FoundUpdate | null>(null);
  const supported = canUpdate();
  const working = state.kind === "checking" || state.kind === "downloading" || state.kind === "installing";

  useEffect(() => {
    if (!focusField) return;
    const target = focusField === "limit" ? limitInput : timeoutInput;
    const focus = () => target.current?.focus({ preventScroll: true });
    focus();
    target.current?.scrollIntoView({ block: "center" });
    requestAnimationFrame(focus);
    setFocusField(null);
  }, [focusField]);

  useEffect(() => {
    let live = true;
    void installedVersion().then((v) => live && setVersion(v));
    return () => {
      live = false;
      void found.current?.close();
    };
  }, []);

  const check = async () => {
    setState({ kind: "checking" });
    try {
      await found.current?.close();
      found.current = null;
      const update = await checkForUpdate();
      if (!update) return setState({ kind: "current" });
      found.current = update;
      setState({ kind: "available", info: update.info });
    } catch (e) {
      setState({ kind: "error", message: e instanceof Error ? e.message : String(e) });
    }
  };

  const install = async (info: UpdateInfo) => {
    const update = found.current;
    if (!update) return;
    setState({ kind: "downloading", info, received: 0 });
    try {
      await update.install(
        (received, total) => setState({ kind: "downloading", info, received, total }),
        () => setState({ kind: "installing", info }),
      );
    } catch (e) {
      setState({ kind: "error", message: e instanceof Error ? e.message : String(e) });
    }
  };

  const saveLimit = () => {
    const value = Number(limit);
    if (value === getResponseLimit()) return true;
    if (!Number.isSafeInteger(value) || value < 1 || value > MAX_RESPONSE_LIMIT) {
      setLimitError(`Enter a whole number from 1 to ${MAX_RESPONSE_LIMIT.toLocaleString("en-US")}.`);
      return false;
    }
    const saved = setResponseLimit(value);
    setLimitError(saved ? "" : "Could not save the limit.");
    return saved;
  };

  const saveTimeout = () => {
    const seconds = timeout.trim() === "" ? NaN : Number(timeout);
    if (seconds === getRequestTimeoutSeconds()) return true;
    if (!isRequestTimeoutSeconds(seconds)) {
      setTimeoutError("Enter a whole number from 0 to " + MAX_REQUEST_TIMEOUT_SECONDS.toLocaleString("en-US") + ".");
      return false;
    }
    const saved = setRequestTimeoutSeconds(seconds);
    setTimeoutError(saved ? "" : "Could not save the time limit.");
    return saved;
  };

  const close = () => {
    if (working) return;
    const limitSaved = saveLimit();
    const timeoutSaved = saveTimeout();
    if (limitSaved && timeoutSaved) onClose();
    else {
      setPage("general");
      setFocusField(!limitSaved ? "limit" : "timeout");
    }
  };

  const onInstallClick = (info: UpdateInfo) => {
    if (isBusy()) setState({ kind: "confirm-stop", info });
    else void install(info);
  };

  return (
    <SettingsDialogShell onClose={close}>
      <div className="modal-head border-b border-border/70 px-5 py-3.5">
        <h3 className="flex items-center gap-2 text-[15px] font-semibold">
          Settings
        </h3>
        <Button type="button" variant="ghost" size="icon-sm" className="icon-btn" onClick={close} aria-label="Close" disabled={working}>
          <X className="size-4" />
        </Button>
      </div>
      <div className="settings-layout">
        <nav className="settings-nav border-r border-[var(--border-hairline)] bg-[var(--bg)] p-2" aria-label="Settings sections">
          {([ ["general", "General"], ["shortcuts", "Keyboard shortcuts"], ["about", "About & updates"] ] as const).map(([id, label]) => (
            <Button
              key={id}
              type="button"
              variant={page === id ? "secondary" : "ghost"}
              size="sm"
              className={cn(
                "h-auto w-full justify-start cursor-pointer rounded-md px-2.5 py-1.5 text-left text-[13px] font-normal transition-colors",
                page === id ? "selected bg-accent font-medium text-foreground" : "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
              )}
              aria-current={page === id ? "page" : undefined}
              disabled={working}
              onClick={() => setPage(id)}
            >
              {label}
            </Button>
          ))}
        </nav>
        <div className="update-body p-5 pr-6 pb-12 scroll-pb-12">
          {page === "general" && <>
            <h4>General</h4>
            <section className="settings-block"><AppearanceControl /></section>
            <section className="settings-block"><DensityControl /></section>
            <section className="settings-block">
              <div className="settings-row items-start">
                <div className="settings-row-text">
                  <Label htmlFor="setting-confirm-prod" className="settings-row-label">Confirm production requests</Label>
                  <p id="confirm-prod-help" className="muted small">Ask before you start a send, rows, a suite, case, flow or tool action on an environment marked as production.</p>
                </div>
                <Checkbox id="setting-confirm-prod" className="mt-0.5" aria-describedby="confirm-prod-help" checked={confirmProd} onCheckedChange={(c) => { const v = c === true; setConfirmProd(v); saveConfirmProduction(v); }} />
              </div>
            </section>
            <section className="settings-block">
              <div className="settings-row items-start">
                <div className="settings-row-text">
                  <Label htmlFor="setting-rainbow-brackets" className="settings-row-label">Rainbow brackets</Label>
                  <p id="rainbow-brackets-help" className="muted small">Colour matching brackets by how deeply they are nested in request and response bodies, scripts, the cURL command and exported scripts. Unmatched brackets show red.</p>
                </div>
                <Checkbox id="setting-rainbow-brackets" className="mt-0.5" aria-describedby="rainbow-brackets-help" checked={rainbow} onCheckedChange={(c) => setRainbowBrackets(c === true)} />
              </div>
            </section>
            <section className="settings-block">
              <div className="settings-row items-start">
                <div className="settings-row-text">
                  <Label htmlFor="setting-indent-rainbow" className="settings-row-label">Indent rainbow</Label>
                  <p id="indent-rainbow-help" className="muted small">Tint each level of indentation with a faint band, so nesting is easy to follow in request and response bodies, scripts, the cURL command and exported scripts.</p>
                </div>
                <Checkbox id="setting-indent-rainbow" className="mt-0.5" aria-describedby="indent-rainbow-help" checked={indentRainbow} onCheckedChange={(c) => setIndentRainbow(c === true)} />
              </div>
            </section>
            <section className="settings-block">
              <div className="settings-row">
                <div className="settings-row-text">
                  <Label htmlFor="setting-response-limit" className="settings-row-label">Response size limit (bytes)</Label>
                  <p id="response-limit-help" className="muted small">Largest decoded response body a request may return, up to {MAX_RESPONSE_LIMIT.toLocaleString("en-US")}. Larger responses fail instead of being shown. Default: {DEFAULT_RESPONSE_LIMIT.toLocaleString("en-US")}.</p>
                  {limitError && <p id="response-limit-error" role="alert" className="update-error">{limitError}</p>}
                </div>
                <Input id="setting-response-limit" ref={limitInput} type="number" min={1} max={MAX_RESPONSE_LIMIT} step={1} value={limit} aria-invalid={limitError ? true : undefined} aria-describedby={limitError ? "response-limit-help response-limit-error" : "response-limit-help"}
                  className="w-36 text-left tabular-nums"
                  onChange={(e) => { setLimit(e.target.value); setLimitError(""); }} onBlur={saveLimit} />
              </div>
            </section>
            <section className="settings-block">
              <div className="settings-row">
                <div className="settings-row-text">
                  <Label htmlFor="setting-request-timeout" className="settings-row-label">Request time limit (seconds)</Label>
                  <p id="request-timeout-help" className="muted small">Time allowed after a request leaves the queue. Default {DEFAULT_REQUEST_TIMEOUT_SECONDS} (5 minutes). Enter 0 to turn off the limit.</p>
                  {timeoutError && <p id="request-timeout-error" role="alert" className="update-error">{timeoutError}</p>}
                </div>
                <Input id="setting-request-timeout" ref={timeoutInput} type="number" min={0} max={MAX_REQUEST_TIMEOUT_SECONDS} step={1} value={timeout} aria-invalid={timeoutError ? true : undefined} aria-describedby={timeoutError ? "request-timeout-help request-timeout-error" : "request-timeout-help"}
                  className="w-36 text-left tabular-nums"
                  onChange={(e) => { setTimeoutText(e.target.value); setTimeoutError(""); }} onBlur={saveTimeout} />
              </div>
            </section>
            <SavedRunsSetting />
            <section className="settings-block"><strong>Secret storage</strong><p className="muted small">{keychainNote(typeof navigator === "undefined" ? "" : navigator.platform, isBrowserFallback())}</p></section>
          </>}
          {page === "shortcuts" && <><h4>Keyboard shortcuts</h4><ShortcutsList /></>}
          {page === "about" && <>
            <h4>About {APP_NAME}</h4>
            <div className="settings-version"><p>Installed version <strong>{versionLabel(version) || "unknown"}</strong></p><UpdateStatus state={state} supported={supported} /></div>
          </>}
        </div>
      </div>
      <div className="update-foot border-t border-border/70 px-5 py-3">
        {page === "about" ? <Actions state={state} supported={supported} onClose={close} onCheck={() => void check()} onInstall={onInstallClick} onConfirm={(info) => void install(info)} onBack={(info) => setState({ kind: "available", info })} /> : <Button type="button" variant="secondary" size="sm" onClick={close}>Close</Button>}
      </div>
    </SettingsDialogShell>
  );
}

function UpdateStatus({ state, supported }: { state: UpdateState; supported: boolean }) {
  if (!supported) return <p className="muted">Beta builds are installed by hand. This app never checks for updates, and keeps its own data and keychain entries, apart from REST Runner.</p>;
  switch (state.kind) {
    case "idle":
      return <p className="muted">REST Runner only looks for a new version when you click Check for updates.</p>;
    case "checking":
      return <p role="status">Checking for updates…</p>;
    case "current":
      return <p role="status">You have the latest version.</p>;
    case "error":
      return (
        <p role="alert" className="update-error">
          {state.message}
        </p>
      );
    case "available":
    case "confirm-stop":
    case "downloading":
    case "installing": {
      const { info } = state;
      const date = releaseDate(info.date);
      const notes = plainNotes(info.notes);
      const percent = state.kind === "downloading" ? downloadPercent(state.received, state.total) : null;
      return (
        <div role="status">
          <p>
            <strong>{versionLabel(info.version)}</strong> is available{date ? `, released ${date}` : ""}.
          </p>
          {notes && <pre className="update-notes">{notes}</pre>}
          {state.kind === "confirm-stop" && <p className="update-warn">{busyText()} Updating restarts the app and stops {unsettled().length > 1 ? "them" : "it"}.</p>}
          {state.kind === "downloading" && (
            <>
              <p>Downloading…{percent !== null ? ` ${percent}%` : ""}</p>
              <div className="progress-bar" aria-hidden>
                <div className="progress-fill" style={{ transform: `scaleX(${Math.min(1, Math.max(0, (percent ?? 100) / 100))})`, opacity: percent === null ? 0.4 : 1 }} />
              </div>
            </>
          )}
          {state.kind === "installing" && <p>Installing. REST Runner will restart in a moment.</p>}
        </div>
      );
    }
  }
}

interface ActionProps {
  state: UpdateState;
  supported: boolean;
  onClose: () => void;
  onCheck: () => void;
  onInstall: (info: UpdateInfo) => void;
  onConfirm: (info: UpdateInfo) => void;
  onBack: (info: UpdateInfo) => void;
}

function Actions({ state, supported, onClose, onCheck, onInstall, onConfirm, onBack }: ActionProps) {
  if (state.kind === "downloading" || state.kind === "installing") return null;
  if (state.kind === "confirm-stop") {
    return (
      <>
        <Button type="button" variant="secondary" size="sm" onClick={() => onBack(state.info)}>
          Cancel
        </Button>
        <Button type="button" size="sm" onClick={() => onConfirm(state.info)} autoFocus>
          Stop the run and update
        </Button>
      </>
    );
  }
  if (state.kind === "available") {
    return (
      <>
        <Button type="button" variant="secondary" size="sm" onClick={onClose}>
          Not now
        </Button>
        <Button type="button" size="sm" onClick={() => onInstall(state.info)} autoFocus>
          Download and install
        </Button>
      </>
    );
  }
  return (
    <>
      <Button type="button" variant="secondary" size="sm" onClick={onClose}>
        Close
      </Button>
      {supported && (
        <Button type="button" size="sm" onClick={onCheck} disabled={state.kind === "checking"}>
          {state.kind === "error" ? "Try again" : "Check for updates"}
        </Button>
      )}
    </>
  );
}
