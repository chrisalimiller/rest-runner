import { X } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import type { RunEntry } from "../../lib/run";
import { prepareRequest } from "../../lib/request";
import { rowAnswer, verdictOf, type RowResult } from "../../lib/sheet/results";
import type { Vars } from "../../lib/template";
import type { PreparedRequest, RequestDef, SendOutcome } from "../../lib/types";
import type { PickedValue } from "../picker/jsonText";
import { ValuePicker } from "../picker/ValuePicker";
import { maskWith } from "./useSheet";

/** How a value of an answer becomes a column. */
export interface Picks {
  add: (value: PickedValue) => void;
  blocked: (path: string) => string | null;
  named: (path: string) => string | undefined;
}

/** Answers read from saved runs lately, so a row that scrolls out and in again shows at once. */
const lately = new Map<string, RunEntry>();
const KEEP = 20;

type Read = { entry: RunEntry } | { gone: string } | null;

function useAnswer(result: RowResult | undefined): Read {
  const key = result ? `${result.runId} ${result.index}` : "";
  const [read, setRead] = useState<{ key: string; is: Read }>({ key: "", is: null });
  const known = lately.get(key);
  useEffect(() => {
    if (!result || lately.has(key)) return;
    let live = true;
    rowAnswer(result).then(
      (entry) => {
        if (entry) {
          lately.set(key, entry);
          if (lately.size > KEEP) lately.delete(lately.keys().next().value!);
        }
        if (live) setRead({ key, is: entry ? { entry } : { gone: "This answer was deleted with its run. Send the row again to get a new one." } });
      },
      (e) => live && setRead({ key, is: { gone: `The answer could not be read: ${e instanceof Error ? e.message : String(e)}` } }),
    );
    return () => void (live = false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return known ? { entry: known } : read.key === key ? read.is : null;
}

function Sent({ request, mask }: { request: PreparedRequest; mask: (text: string) => string }) {
  return (
    <pre className="rs-sent" tabIndex={0} aria-label="Sent">
      <strong>{request.method}</strong> {mask(request.url)}
      {request.headers.map(([name, value]) => `\n${name}: ${mask(value)}`)}
      {request.body ? `\n\n${mask(request.body)}` : ""}
    </pre>
  );
}

interface FrameProps {
  title: string;
  sendLabel: string;
  /** Why it cannot be sent now, or null. */
  waits: string | null;
  onSend: () => void;
  onClose: () => void;
  onDetails?: () => void;
  detailsLabel?: string;
  sent: ReactNode;
  sentLabel?: string;
  answer: ReactNode;
}

function Frame({ title, sendLabel, waits, onSend, onClose, onDetails, detailsLabel = "Details", sent, sentLabel = "Sent", answer }: FrameProps) {
  return (
    <div className="rs-panel-in" role="group" aria-label={`${title}, sent and answer`}>
      <div className="rs-panel-part">
        <h4>{sentLabel}</h4>
        {sent}
      </div>
      <div className="rs-panel-part rs-answer">
        <h4>Answer</h4>
        {answer}
      </div>
      <div className="rs-panel-actions flex items-center gap-1.5">
        <Button type="button" variant="secondary" size="sm" className="rs-send-row" aria-disabled={waits !== null} title={waits ?? undefined} onClick={(e) => e.detail < 2 && waits === null && onSend()}>
          {sendLabel}
        </Button>
        {onDetails && (
          <Button type="button" variant="link" size="xs" className="link-btn h-auto p-0" onClick={onDetails}>
            {detailsLabel}
          </Button>
        )}
        <Button type="button" variant="ghost" size="icon-xs" className="rs-close" aria-label={`Close ${title.toLowerCase()}`} title="Close" onClick={onClose}>
          <X className="size-3.5" />
        </Button>
      </div>
    </div>
  );
}

function AnswerOf({ outcome, picks, mask }: { outcome: SendOutcome; picks: Picks; mask: (text: string) => string }) {
  if (!outcome.ok) return <p className="rs-no-answer">{mask(outcome.error)}</p>;
  if (outcome.response.body === "") return <p className="rs-no-answer muted">The answer has no body.</p>;
  return <ValuePicker answer={outcome.response} use={{ use: "column", add: picks.add }} mask={mask} blocked={picks.blocked} named={picks.named} />;
}

interface Shared extends Pick<FrameProps, "waits" | "onSend" | "onClose"> {
  def: RequestDef;
  /** Everything this row would fill in now. */
  vars: () => Vars;
  picks: Picks;
  mask: (text: string) => string;
}

function WouldSend({ def, vars, mask }: Pick<Shared, "def" | "vars" | "mask">) {
  const request = prepareRequest(def, vars());
  if (request.error) return <p className="rs-no-answer">It cannot be sent: {mask(request.error)}</p>;
  mask = maskWith(mask, [def, request]);
  return (
    <>
      <Sent request={request} mask={mask} />
      {(def.preScript ?? "").trim() !== "" && <p className="muted small rs-script-note">The pre-request script runs first and can change this.</p>}
    </>
  );
}

export function RowPanel({ number, result, onDetails, ...shared }: Shared & { number: number; result: RowResult | undefined; onDetails: (entry: RunEntry) => void }) {
  const read = useAnswer(result);
  const { def, vars, picks, mask, ...frame } = shared;
  const title = `Row ${number}`;
  if (!result) return <Frame {...frame} title={title} sendLabel={`Send row ${number}`} sentLabel="Will be sent" sent={<WouldSend def={def} vars={vars} mask={mask} />} answer={<p className="muted rs-no-answer">Not sent yet.</p>} />;
  const entry = read && "entry" in read ? read.entry : null;
  return (
    <Frame
      {...frame}
      title={title}
      sendLabel={`Send row ${number} again`}
      onDetails={entry ? () => onDetails(entry) : undefined}
      sent={entry ? <Sent request={entry.outcome.request} mask={mask} /> : <p className="muted rs-no-answer">{read ? "" : "Reading…"}</p>}
      answer={entry ? <AnswerOf outcome={entry.outcome} picks={picks} mask={mask} /> : <p className="muted rs-no-answer">{read && "gone" in read ? read.gone : result.failed ? mask(verdictOf(result)) : ""}</p>}
    />
  );
}

export function OwnPanel({ outcome, onDetails, ...shared }: Shared & { outcome: SendOutcome | null; onDetails: () => void }) {
  const { def, vars, picks, mask: known, ...frame } = shared;
  const mask = outcome ? maskWith(known, [def, outcome.request]) : known;
  return (
    <Frame
      {...frame}
      title="Your own row"
      sendLabel={outcome ? "Send your own row again" : "Send your own row"}
      onDetails={outcome ? onDetails : undefined}
      detailsLabel="Show as a response"
      sentLabel={outcome ? "Sent" : "Will be sent"}
      sent={outcome ? <Sent request={outcome.request} mask={mask} /> : <WouldSend def={def} vars={vars} mask={mask} />}
      answer={outcome ? <AnswerOf outcome={outcome} picks={picks} mask={mask} /> : <p className="muted rs-no-answer">Not sent yet.</p>}
    />
  );
}
