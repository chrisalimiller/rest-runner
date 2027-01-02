import { AlertTriangle, Lock, Send } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableRow } from "@/components/ui/table";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";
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

/** The 56px band at the top of the response: calm single-row status strip aligned with the URL bar beside it. */
function Band({ children, viewing = false }: { children: React.ReactNode; viewing?: boolean }) {
  return (
    <div className="resp-band flex min-h-[calc(56px*var(--ui-scale,1))] items-center px-3.5 py-[10px]">
      <div
        className={cn(
          "status-field flex min-h-[calc(36px*var(--ui-scale,1))] w-full flex-nowrap items-center gap-1.5 rounded-md border-0 bg-transparent px-1 py-0 shadow-none",
          viewing && "viewing bg-[color-mix(in_srgb,var(--warn)_8%,transparent)] px-2 ring-1 ring-inset ring-[color-mix(in_srgb,var(--warn)_45%,transparent)]",
        )}
      >
        {children}
      </div>
    </div>
  );
}

/** The tab row used while there is no response to look at: Body only, the rest dimmed. */
function IdleTabs() {
  return (
    <div className="req-tabs resp-tabs w-full border-b border-[var(--border-hairline)]">
      <Tabs variant="underline" value="body" className="h-full w-full gap-0">
        <TabsList className="tabs h-full w-full border-b-0" aria-label="Response parts">
          <TabsTrigger value="body" className="active">
            Body
          </TabsTrigger>
          <TabsTrigger value="headers" disabled>
            Headers
          </TabsTrigger>
          <TabsTrigger value="request" disabled>
            Sent request
          </TabsTrigger>
        </TabsList>
      </Tabs>
    </div>
  );
}

/** Status band, Body / Headers / Sent request / Scripts tabs, and the body. Also draws the empty and sending states. */
export function ResponsePane({ outcome, sending, onCancel, runEnvironment, currentEnvironment, isSample = false, sampleLabel, errorHint, scripts, scriptVars, bodyNote, earlier }: Props) {
  const [chosenTab, setTab] = useState<Tab>("body");
  const tabStrip = useRef<HTMLDivElement>(null);
  const underlineKey = sending ? "sending" : !outcome ? "idle" : chosenTab;
  useSlidingUnderline(tabStrip, underlineKey);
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
            <Button type="button" variant="secondary" size="sm" className="sending-cancel" onClick={onCancel} title="Cancel the request">
              Cancel
            </Button>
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
          <div className="response-empty-icon flex size-10 items-center justify-center rounded-lg border border-border/70 bg-card text-muted-foreground" aria-hidden>
            <Send className="size-4" strokeWidth={1.75} />
          </div>
          <p className="state-title">No response yet</p>
          <p className="muted small">
            Send a request to inspect headers, body, and timing.{earlier ? " Earlier sends are in the list above." : ""}
          </p>
          <span className="response-empty-hint mt-1 inline-flex items-center gap-1 text-[11px] text-muted-foreground/80">
            <kbd>{MOD_KEY}</kbd>
            <span aria-hidden>+</span>
            <kbd>Enter</kbd>
          </span>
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
        <span className="field-main min-w-0 flex-nowrap overflow-hidden">
          <span className={`status-tile shrink-0 whitespace-nowrap tint-${tone}`} data-arrive={arrival}>
            <span className={`hero-code tone-${tone}`}>{res ? res.status : "ERR"}</span>
            <span className="hero-text">{res ? res.statusText || "" : cancelled ? "Cancelled" : "No response"}</span>
          </span>
          {!cancelled && failure?.sent !== false && (
            <span className="hero-meta inline-flex shrink-0 items-center whitespace-nowrap rounded px-1 py-0.5 text-xs tabular-nums text-[var(--muted)]">
              {outcome.ok ? outcome.response.durationMs : outcome.durationMs} <span className="unit ml-0.5 text-[var(--faint)]">ms</span>
            </span>
          )}
          {res && !bodyNote && (
            <span className="hero-meta response-size inline-flex shrink-0 items-center whitespace-nowrap rounded px-1 py-0.5 text-xs tabular-nums text-[var(--muted)]">
              {splitBytes(res.sizeBytes).value} <span className="unit ml-0.5 text-[var(--faint)]">{splitBytes(res.sizeBytes).unit}</span>
            </span>
          )}
          <RunEnvironmentLabel run={runEnvironment} current={currentEnvironment} />
          {!isSample && graphqlOperationLabel(outcome.request) && (
            <span className="hero-meta mono inline-flex items-center whitespace-nowrap rounded px-1 py-0.5 text-xs text-[var(--muted)]" title="The GraphQL operation that was sent">
              {graphqlOperationLabel(outcome.request)}
            </span>
          )}
          {!isSample && outcome.certificate && (
            <span className="hero-meta inline-flex items-center gap-1 whitespace-nowrap rounded px-1 py-0.5 text-xs text-[var(--muted)]" title={`Sent with the certificate "${outcome.certificate.name}"`}>
              <Lock className="size-3" /> {outcome.certificate.name}
            </span>
          )}
          {!isSample && !(failedChecks && hasScripts) && failure?.sent !== false && outcome.sentAt && <span className="hero-meta response-time inline-flex items-center whitespace-nowrap rounded px-1 py-0.5 text-xs tabular-nums text-[var(--muted)]">{timeOfDay(outcome.sentAt)}</span>}
          {failedChecks && hasScripts && (
            <Badge variant="destructive" asChild className="checks-chip shrink-0 cursor-pointer whitespace-nowrap">
              <Button
                type="button"
                variant="destructive"
                size="xs"
                className="h-auto shrink-0 border-0 px-1.5 py-0.5 text-[11px] whitespace-nowrap"
                onClick={() => setTab("scripts")}
                title="Open the Scripts tab"
              >
                {failedCount === 1 ? "1 check failed" : `${failedCount} checks failed`}
              </Button>
            </Badge>
          )}
          {isSample && !cancelled && <Badge variant="secondary" className="viewing-tag">{sampleLabel ?? "Sample response"}</Badge>}
          {unfilledLabel && <Badge variant="warning" className="viewing-tag unfilled-tag" role="img" aria-label={`${unfilledLabel}. ${unfilledNames}`} title={unfilledNames}>{unfilledLabel}</Badge>}
        </span>
        {earlier}
      </Band>

      <div className="req-tabs resp-tabs w-full border-b border-[var(--border-hairline)]">
        <Tabs variant="underline" value={tab} onValueChange={(v) => setTab(v as Tab)} className="h-full w-full gap-0">
          <TabsList className="tabs slide h-full w-fit border-b-0" aria-label="Response parts" ref={tabStrip}>
            <TabsTrigger value="body" className={tab === "body" ? "active" : undefined}>
              Body
            </TabsTrigger>
            <TabsTrigger
              value="headers"
              disabled={!res || !!bodyNote}
              className={tab === "headers" ? "active" : undefined}
            >
              Headers
              {res && <span className="req-details-mark">{res.headers.length}</span>}
            </TabsTrigger>
            {!isSample && (
              <TabsTrigger value="request" className={tab === "request" ? "active" : undefined}>
                {notSent ? "Request" : "Sent request"}
              </TabsTrigger>
            )}
            {hasScripts && (
              <TabsTrigger
                value="scripts"
                className={cn(
                  tab === "scripts" && "active",
                  scriptTestCounts(scripts).failed && "has-failures",
                )}
                title="Pre-request and post-response script output"
              >
                {scriptsTabLabel(scripts)}
                <ScriptsBadge run={scripts} />
              </TabsTrigger>
            )}
          </TabsList>
        </Tabs>
      </div>

      {showBodyTools && res && (
        <div className="editor-strip" role="toolbar" aria-label="Response tools">
          <div className="editor-strip-start">
            <span className="block-head-type text-muted-foreground" title="Content-Type">
              {contentType}
            </span>
          </div>
          <div className="editor-strip-end gap-2">
            <Tabs
              variant="segmented"
              size="sm"
              value={pretty ? "pretty" : "raw"}
              onValueChange={(v) => setPretty(v === "pretty")}
              className="gap-0"
            >
              <TabsList aria-label="Body view">
                <TabsTrigger value="pretty" className="px-2" title="Pretty-print JSON">
                  Pretty
                </TabsTrigger>
                <TabsTrigger value="raw" className="px-2" title="Show the body as received">
                  Raw
                </TabsTrigger>
              </TabsList>
            </Tabs>
            {!pretty && body.isJson && (
              <Button
                type="button"
                variant="link"
                size="xs"
                className={`link-btn small ${beautify ? "on" : ""}`}
                aria-pressed={beautify}
                onClick={() => setBeautify((b) => !b)}
                title="Indent the JSON; the raw text is still plain and selectable"
              >
                {beautify ? "Beautified" : "Beautify"}
              </Button>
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
                <AlertTriangle className="size-4" />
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
                  <Button type="button" variant="link" size="xs" className="link-btn small" onClick={() => setTab("scripts")}>
                    See script output
                  </Button>
                </p>
              ) : failure?.kind === "too-large" || isResponseLimitError(failure?.error ?? "") ? (
                <p className="small">{RESPONSE_LIMIT_HINT}</p>
              ) : failure?.sent !== false && failure?.kind !== "invalid" && (errorHint || !plainFailure) ? (
                <p className="small">{errorHint ?? "Check that the server is reachable from this computer, or switch environments."}</p>
              ) : null}
            </div>
          ))}

        {tab === "headers" && res && (
          <Table className="kv readonly resp-headers">
            <TableBody>
              {res.headers.map(([k, v], i) => (
                <TableRow key={`${k}-${i}`}>
                  <TableCell className="font-mono text-xs font-medium text-muted-foreground" title={k}>{k}</TableCell>
                  <TableCell className="font-mono text-xs text-foreground">{v}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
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
