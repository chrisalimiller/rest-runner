import { currentMasker } from "../lib/secrets";
import { useEffect, useRef, useState } from "react";
import { formatMs, statusTone } from "../lib/earlierSends";
import { prettyBody, splitBytes, formatTime } from "../lib/format";
import { detectCopyLanguage } from "../lib/copyFormats";
import { CANCELLED, isResponseLimitError, RESPONSE_LIMIT_HINT } from "../lib/http";
import { BodyView } from "./BodyView";
import { CopyMenu } from "./CopyMenu";
import { GraphqlErrorStrip } from "./GraphqlErrorStrip";
import { graphqlOperationLabel } from "../lib/graphqlErrors";
import { RainbowText } from "./RainbowText";
import { useSlidingUnderline } from "./useTabMotion";
import { ScriptResults, ScriptsBadge, scriptsTabLabel, scriptTestCounts, type ScriptRun } from "./ScriptResults";
import { AlertIcon, LockIcon } from "./shell/Icons";
import { RunnerMark } from "./shell/RunnerMark";
import { MOD_KEY } from "./shell/TopBar";
import type { SendOutcome } from "../lib/types";
import type { Environment } from "../lib/environments";
import type { RunEnvironment } from "../lib/runEnvironment";
import { RunEnvironmentLabel } from "./RunEnvironmentLabel";

interface Props {
  runEnvironment?: RunEnvironment;
  currentEnvironment?: Environment | null;
  outcome: SendOutcome | null;
  sending: boolean;
  /** Cancels the send from the sending state. Shown only where the Send button is off screen. */
  onCancel?: () => void;
  /** The outcome is a saved sample (an example's response or an earlier send), not a live call. */
  isSample?: boolean;
  /** Chip text for a sample; defaults to "Sample response". */
  sampleLabel?: string;
  /** One line of advice under an error, e.g. which environment was used. */
  errorHint?: string;
  /** What the request's pre/post scripts did on this send, if it has any. */
  scripts?: ScriptRun | null;
  /** Script variables after the send, shown with the script results (batch rows). */
  scriptVars?: Record<string, string>;
  /** Shown in place of the body when the sample kept no body, e.g. an older history entry. */
  bodyNote?: string;
  /** The earlier-sends picker, shown at the end of the status field. */
  earlier?: React.ReactNode;
}

type Tab = "body" | "headers" | "request" | "scripts";

function timeOfDay(iso: string): string {
  if (!iso) return "";
  return Number.isNaN(Date.parse(iso)) ? "" : formatTime(iso, { seconds: true });
}

/** The 60px band at the top of the response: one 40px field, built like the URL bar beside it. */
function Band({ children, viewing = false }: { children: React.ReactNode; viewing?: boolean }) {
  return (
    <div className="resp-band">
      <div className={`status-field ${viewing ? "viewing" : ""}`}>{children}</div>
    </div>
  );
}

/** The tab row used while there is no response to look at: Body only, the rest dimmed. */
function IdleTabs() {
  return (
    <div className="req-tabs resp-tabs">
      <div className="tabs" role="tablist" aria-label="Response parts">
        <button role="tab" aria-selected className="active" tabIndex={0}>
          Body
        </button>
        <button role="tab" aria-selected={false} disabled>
          Headers
        </button>
        <button role="tab" aria-selected={false} disabled>
          Sent request
        </button>
      </div>
    </div>
  );
}

/** Status band, Body / Headers / Sent request / Scripts tabs, and the body. Also draws the empty and sending states. */
export function ResponsePane({ outcome, sending, onCancel, runEnvironment, currentEnvironment, isSample = false, sampleLabel, errorHint, scripts, scriptVars, bodyNote, earlier }: Props) {
  const [chosenTab, setTab] = useState<Tab>("body");
  const tabStrip = useRef<HTMLDivElement>(null);
  const underlineKey = sending ? "sending" : !outcome ? "idle" : chosenTab;
  useSlidingUnderline(tabStrip, underlineKey);
  const onTabKeys = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const tabs = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]:not(:disabled)')];
    const i = tabs.indexOf(document.activeElement as HTMLButtonElement);
    if (i < 0) return;
    let to = -1;
    if (e.key === "ArrowRight") to = (i + 1) % tabs.length;
    else if (e.key === "ArrowLeft") to = (i - 1 + tabs.length) % tabs.length;
    else if (e.key === "Home") to = 0;
    else if (e.key === "End") to = tabs.length - 1;
    if (to < 0) return;
    e.preventDefault();
    tabs[to].focus();
    tabs[to].click();
  };
  const [pretty, setPretty] = useState(true);
  const [beautify, setBeautify] = useState(false);
  const [now, setNow] = useState(Date.now());
  const startRef = useRef(0);
  // Counts distinct responses (by outcome identity), so the arrival cue replays per send but not on tab switches or other re-renders.
  const arrivalRef = useRef<{ outcome: SendOutcome | null; n: number }>({ outcome: null, n: 0 });
  if (outcome && arrivalRef.current.outcome !== outcome) arrivalRef.current = { outcome, n: arrivalRef.current.n + 1 };
  const arrival = arrivalRef.current.n % 2 ? "a" : "b";

  useEffect(() => {
    if (!sending) return;
    startRef.current = Date.now();
    setNow(startRef.current);
    const t = setInterval(() => setNow(Date.now()), 100);
    return () => clearInterval(t);
  }, [sending]);

  // Read out by screen readers when a send finishes. The region is always mounted, so a change in its text is announced.
  const counts = scriptTestCounts(scripts);
  const failedCount = counts.total - counts.passed;
  const failedChecks = !!outcome && !isSample && !!scripts && counts.failed && failedCount > 0;
  const announce =
    sending || !outcome || isSample
      ? ""
      : outcome.ok
        ? `${[outcome.response.status, outcome.response.statusText].filter(Boolean).join(" ")}, ${outcome.response.durationMs} ms${failedChecks ? `, ${failedCount} ${failedCount === 1 ? "check" : "checks"} failed` : ""}`
        : outcome.error === CANCELLED
          ? "Request cancelled"
          : `Request failed: ${isResponseLimitError(outcome.error) ? "the response was over the size limit" : outcome.error}`;
  const live = (
    <span className="visually-hidden" role="status" aria-live="polite">
      {announce}
    </span>
  );

  if (sending) {
    return (
      <section className="response">
        <>
        <Band>
          <span className="field-main">
            <span className="field-note">
              <span className="pulse-dot" aria-hidden /> Sending request… <span className="mono muted">{formatMs(now - startRef.current)}</span>
            </span>
            <RunEnvironmentLabel run={runEnvironment} current={currentEnvironment} />
          </span>
          {earlier}
        </Band>
        <IdleTabs />
        <div className="response-body state">
          <div className="indeterminate" aria-hidden>
            <span />
          </div>
          {onCancel && (
            <button className="secondary sending-cancel" onClick={onCancel} title="Cancel the request">
              Cancel
            </button>
          )}
        </div>
        </>
        {live}
      </section>
    );
  }

  if (!outcome) {
    return (
      <section className="response">
        <>
        {earlier && (
          <>
            <Band>
              <span className="field-main">
                <span className="field-note muted" aria-hidden="true" />
              </span>
              {earlier}
            </Band>
            <IdleTabs />
          </>
        )}
        <div className="response-body state">
          <RunnerMark className="state-icon" />
          <p className="state-title">No response yet</p>
          <p className="muted small">
            Press Send or <kbd>{MOD_KEY}+Enter</kbd> to see the response here.{earlier ? " Earlier sends of this request are in the list above." : ""}
          </p>
        </div>
        </>
        {live}
      </section>
    );
  }

  const res = outcome.ok ? outcome.response : null;
  const unfilled = outcome.ok ? outcome.unfilledPlaceholders : undefined;
  const unfilledLabel = unfilled?.length ? `Sent with ${unfilled.length} unfilled ${unfilled.length === 1 ? "placeholder" : "placeholders"}` : "";
  const unfilledNames = unfilled?.map((name) => `{{${name}}}`).join(", ");
  const hasScripts = !!(scripts && (scripts.pre || scripts.post));
  const notSent = !!scripts?.pre?.error && !res;
  const failure = outcome.ok ? null : outcome;
  const cancelled = failure?.kind === "cancelled" || failure?.error === CANCELLED;
  const plainFailure = failure?.kind && !notSent && !cancelled ? failure.error : undefined;
  const tab: Tab =
    (isSample && chosenTab === "request") || ((!res || bodyNote) && chosenTab === "headers") || (!hasScripts && chosenTab === "scripts") ? "body" : chosenTab;
  const tone = statusTone(res ? res.status : null);
  const mask = currentMasker();
  const detail = failure?.detail ? mask(failure.detail) : undefined;
  // Only the raw view needs it (Pretty parses the body itself); skipped otherwise so big bodies are not parsed twice.
  const body = res && !pretty ? prettyBody(res.body) : { isJson: false, text: "" };
  const contentType = res?.headers.find(([k]) => k.toLowerCase() === "content-type")?.[1].split(";")[0].trim() || "No content type";
  const showBodyTools = tab === "body" && !!res && !bodyNote;

  return (
    <section className="response">
      <>
      <Band viewing={isSample && !cancelled}>
        <span className="field-main">
          <span className={`status-tile tint-${tone}`} data-arrive={arrival}>
            <span className={`hero-code tone-${tone}`}>{res ? res.status : "ERR"}</span>
            <span className="hero-text">{res ? res.statusText || "" : cancelled ? "Cancelled" : "No response"}</span>
          </span>
          {!cancelled && failure?.sent !== false && (
            <span className="hero-meta">
              {outcome.ok ? outcome.response.durationMs : outcome.durationMs} <span className="unit">ms</span>
            </span>
          )}
          {res && !bodyNote && (
            <span className="hero-meta response-size">
              {splitBytes(res.sizeBytes).value} <span className="unit">{splitBytes(res.sizeBytes).unit}</span>
            </span>
          )}
          <RunEnvironmentLabel run={runEnvironment} current={currentEnvironment} />
          {!isSample && graphqlOperationLabel(outcome.request) && (
            <span className="hero-meta mono" title="The GraphQL operation that was sent">
              {graphqlOperationLabel(outcome.request)}
            </span>
          )}
          {!isSample && outcome.certificate && (
            <span className="hero-meta" title={`Sent with the certificate "${outcome.certificate.name}"`}>
              <LockIcon size={11} /> {outcome.certificate.name}
            </span>
          )}
          {!isSample && failure?.sent !== false && outcome.sentAt && <span className="hero-meta response-time">{timeOfDay(outcome.sentAt)}</span>}
          {failedChecks && hasScripts && (
            <button className="checks-chip" onClick={() => setTab("scripts")} title="Open the Scripts tab">
              {failedCount === 1 ? "1 check failed" : `${failedCount} checks failed`}
            </button>
          )}
          {isSample && !cancelled && <span className="viewing-tag">{sampleLabel ?? "Sample response"}</span>}
          {unfilledLabel && <span className="viewing-tag unfilled-tag" role="img" aria-label={`${unfilledLabel}. ${unfilledNames}`} title={unfilledNames}>{unfilledLabel}</span>}
        </span>
        {earlier}
      </Band>

      <div className="req-tabs resp-tabs">
        <div className="tabs slide" role="tablist" aria-label="Response parts" ref={tabStrip} onKeyDown={onTabKeys}>
          <button role="tab" aria-selected={tab === "body"} tabIndex={tab === "body" ? 0 : -1} className={tab === "body" ? "active" : ""} onClick={() => setTab("body")}>
            Body
          </button>
          <button role="tab" aria-selected={tab === "headers"} tabIndex={tab === "headers" ? 0 : -1} className={tab === "headers" ? "active" : ""} onClick={() => setTab("headers")} disabled={!res || !!bodyNote}>
            Headers
            {res && <span className="req-details-mark">{res.headers.length}</span>}
          </button>
          {!isSample && (
            <button role="tab" aria-selected={tab === "request"} tabIndex={tab === "request" ? 0 : -1} className={tab === "request" ? "active" : ""} onClick={() => setTab("request")}>
              {notSent ? "Request" : "Sent request"}
            </button>
          )}
          {hasScripts && (
            <button
              role="tab"
              aria-selected={tab === "scripts"}
              tabIndex={tab === "scripts" ? 0 : -1}
              className={`${tab === "scripts" ? "active" : ""} ${scriptTestCounts(scripts).failed ? "has-failures" : ""}`}
              onClick={() => setTab("scripts")}
              title="Pre-request and post-response script output"
            >
              {scriptsTabLabel(scripts)}
              <ScriptsBadge run={scripts} />
            </button>
          )}
        </div>
      </div>

      {showBodyTools && res && (
        <div className="editor-strip" role="toolbar" aria-label="Response tools">
          <div className="editor-strip-start">
            <span className="block-head-type" title="Content-Type">
              {contentType}
            </span>
          </div>
          <div className="editor-strip-end">
            <div className="segmented small" role="group" aria-label="Body view">
              <button className={pretty ? "on" : ""} aria-pressed={pretty} onClick={() => setPretty(true)} title="Pretty-print JSON">
                Pretty
              </button>
              <button className={!pretty ? "on" : ""} aria-pressed={!pretty} onClick={() => setPretty(false)} title="Show the body as received">
                Raw
              </button>
            </div>
            {!pretty && body.isJson && (
              <button className={`link-btn small ${beautify ? "on" : ""}`} aria-pressed={beautify} onClick={() => setBeautify((b) => !b)} title="Indent the JSON; the raw text is still plain and selectable">
                {beautify ? "Beautified" : "Beautify"}
              </button>
            )}
            <CopyMenu
              payload={{ raw: res.body, language: detectCopyLanguage(contentType, res.body), contentType }}
              disabled={res.body === ""}
              label="Copy response body"
            />
          </div>
        </div>
      )}

      <div className="response-body" data-arrive={tab === "body" && (res?.body.length ?? 0) <= 200_000 ? arrival : undefined}>
        {tab === "body" &&
          (res && bodyNote ? (
            <p className="muted small body-note">{bodyNote}</p>
          ) : res ? (
            <>
              <GraphqlErrorStrip request={outcome.request} body={res.body} />
              <BodyView body={res.body} pretty={pretty} beautify={beautify} lineNumbers />
            </>
          ) : (
            <div className="error-box">
              <div className="error-title">
                <AlertIcon />
                <strong>{notSent ? "The request was not sent." : cancelled ? "You cancelled this request." : plainFailure ?? "Could not get a response."}</strong>
              </div>
              {!cancelled && !plainFailure && <pre>{failure?.error}</pre>}
              {detail && (
                <details className="response-error-details" key={outcome.sentAt}>
                  <summary>Details</summary>
                  <pre>{detail}</pre>
                  <CopyMenu payload={{ raw: detail, language: "text" }} label="Copy error details" />
                </details>
              )}
              {cancelled ? (
                <p className="small">It was stopped before a response came back. Send it again when you are ready.</p>
              ) : notSent ? (
                <p className="small">
                  Fix the pre-request script and send again.{" "}
                  <button className="link-btn small" onClick={() => setTab("scripts")}>
                    See script output
                  </button>
                </p>
              ) : failure?.kind === "too-large" || isResponseLimitError(failure?.error ?? "") ? (
                <p className="small">{RESPONSE_LIMIT_HINT}</p>
              ) : failure?.sent !== false && failure?.kind !== "invalid" && (errorHint || !plainFailure) ? (
                <p className="small">{errorHint ?? "Check that the server is reachable from this computer, or switch environments."}</p>
              ) : null}
            </div>
          ))}

        {tab === "headers" && res && (
          <table className="kv readonly">
            <tbody>
              {res.headers.map(([k, v], i) => (
                <tr key={`${k}-${i}`}>
                  <td>{k}</td>
                  <td>{v}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        {tab === "scripts" && scripts && <ScriptResults run={scripts} vars={scriptVars} />}

        {tab === "request" && (
          <pre className="code-view">
            {mask(`${outcome.request.method} ${outcome.request.url}\n`)}
            {mask(outcome.request.headers.map(([k, v]) => `${k}: ${v}\n`).join(""))}
            {outcome.request.body ? (
              <>
                {"\n"}
                <RainbowText text={mask(outcome.request.body)} />
              </>
            ) : (
              ""
            )}
          </pre>
        )}
      </div>
      </>
      {live}
    </section>
  );
}
