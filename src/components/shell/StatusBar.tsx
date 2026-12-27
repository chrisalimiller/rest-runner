import { useMemo, useSyncExternalStore } from "react";
import { useCertificates } from "../CertificatesDialog";
import { navigate, type Target } from "../../lib/library/navigate";
import { useLibrarySidebar } from "../../lib/librarySidebar";
import { CERT_WARNING_DAYS, certDot, useRequestStatus } from "../../lib/requestStatus";
import { runs, subscribe, type LiveRun } from "../../lib/runs/registry";
import { toggleSidePanel, useSidePanels } from "../../lib/sidePanels";
import { LockIcon, SidebarIcon } from "./Icons";
import { RunnerMark } from "./RunnerMark";
import { nameFromVisible } from "./accessibleName";
import { MOD_KEY } from "./TopBar";

interface Props {
  /** The sidebar belongs to the Library. */
  onLibrary: boolean;
  /** A request is on screen, so its unfilled variables and its certificate can be told. */
  showsRequest: boolean;
  /** Shows all that is running, in Runs. */
  onShowRuns: () => void;
}

/** Whole days until the soonest expiry among `notAfter` (Unix seconds), rounded up; null when there are none. */
function soonestExpiryDays(notAfter: readonly number[], now: number): number | null {
  if (notAfter.length === 0) return null;
  return Math.ceil((Math.min(...notAfter) * 1000 - now) / 86_400_000);
}

/** Where the one thing that runs can be watched, also when its tab was closed. */
function placeOf({ id, view }: LiveRun): Target {
  if ("def" in view) return { kind: "csv", requestId: view.def.id };
  if ("suiteId" in view) return { kind: "suite", id: view.suiteId };
  if ("flowId" in view) return { kind: "flow", id: view.flowId };
  if ("toolId" in view) return { kind: "tool", id: view.toolId };
  return { run: id };
}

/** The runs that are going on, but for single sends: those show in their own tab. */
function useRunning(): LiveRun[] {
  const all = useSyncExternalStore(subscribe, runs);
  return useMemo(() => all.filter((r) => r.running && r.kind !== "send"), [all]);
}

/** The bar along the bottom of the window: the sidebar's button, what is running, and the Variables and Certificates side panels. */
export function StatusBar({ onLibrary, showsRequest, onShowRuns }: Props) {
  const status = useRequestStatus();
  const request = showsRequest ? status : null;
  const panels = useSidePanels();
  const certs = useCertificates();
  const sidebar = useLibrarySidebar();
  const running = useRunning();
  const now = Date.now();
  const certNotAfter = certs.flatMap((c) => [c.client?.details.notAfter, c.ca?.details.notAfter]).filter((n): n is number => typeof n === "number");

  const unfilled = request?.unfilled ?? 0;
  const unfilledCount = unfilled > 99 ? "99+" : String(unfilled);
  const variablesVisible = unfilled > 0 ? `${unfilledCount} unfilled` : "Variables";
  const days = soonestExpiryDays(certNotAfter, now);
  const certInUse = request?.certInUse ?? "";
  const certVisible = certInUse || "Certificates";
  const certWarning = days !== null && days <= CERT_WARNING_DAYS ? (days < 0 ? "a certificate has expired" : `a certificate expires in ${days} d`) : "";
  const certNote = [certInUse ? `${certInUse} in use` : "", certWarning].filter(Boolean).join(", ");
  const certName = certInUse ? nameFromVisible(certVisible, "Certificates in use", certWarning) : nameFromVisible(certVisible, "Certificates", certNote);
  const dot = certDot(certNotAfter, !!certInUse, now);

  return (
    <footer className="status-bar" aria-label="Status and tools">
      {onLibrary && sidebar && (
        <>
          <button
            type="button"
            className={`sb-item sb-sidebar ${sidebar.open ? "on" : ""} ${sidebar.docked ? "docked" : ""}`}
            aria-pressed={sidebar.open}
            aria-label="Library sidebar"
            aria-keyshortcuts="Control+B Meta+B"
            title={`${sidebar.open ? "Hide" : "Show"} the library sidebar (${MOD_KEY} B)`}
            onClick={sidebar.toggle}
          >
            <SidebarIcon size={17} />
            <span className="sb-long">Sidebar</span>
          </button>
          <span className="sb-sep" aria-hidden />
        </>
      )}
      <div className="sb-activity" role="status">
        {running.length > 0 ? (
          <button
            type="button"
            className="sb-act"
            onClick={() => (running.length === 1 ? navigate(placeOf(running[0])) : onShowRuns())}
            title={running.length === 1 ? "Show what is running" : "Show what is running, in Runs"}
          >
            <RunnerMark live className="sb-runner" />
            <span className="sb-act-text">{running.length === 1 ? `${running[0].name || "(unnamed)"} running` : `${running.length} running`}</span>
          </button>
        ) : (
          <span className="sb-idle">Nothing running</span>
        )}
      </div>
      <div className="sb-right" role="group" aria-label="Side panels">
        <button
          type="button"
          className={`sb-item ${panels.variables ? "on" : ""}`}
          data-variables-trigger
          aria-expanded={panels.variables}
          aria-controls="variables-panel"
          aria-label={nameFromVisible(variablesVisible, "Variables")}
          title={`Variables${unfilled > 0 ? ` · ${unfilled} unfilled` : ""}`}
          onClick={() => toggleSidePanel("variables")}
        >
          <span className="sb-glyph" aria-hidden>
            {"{x}"}
          </span>
          {unfilled > 0 && <span className="sb-warn">{unfilledCount}</span>}
          <span className="sb-long">{unfilled > 0 ? "unfilled" : "Variables"}</span>
        </button>
        <button
          type="button"
          className={`sb-item ${panels.certificates ? "on" : ""}`}
          data-certificates-trigger
          aria-expanded={panels.certificates}
          aria-controls="certificates-panel"
          aria-label={certName}
          title={`Certificates${certNote ? ` · ${certNote}` : ""}`}
          onClick={() => toggleSidePanel("certificates")}
        >
          <LockIcon size={16} />
          {dot && <span className={`sb-dot tone-${dot}`} aria-hidden />}
          <span className="sb-long">{certVisible}</span>
        </button>
      </div>
    </footer>
  );
}
