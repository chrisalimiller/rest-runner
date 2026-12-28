import { useState, type ReactNode } from "react";
import { currentMasker } from "../lib/secrets";
import { formatBytes, statusClass, formatDateTime } from "../lib/format";
import { BodyView } from "./BodyView";
import { GraphqlErrorStrip } from "./GraphqlErrorStrip";
import { ScriptResults, ScriptsBadge, scriptsTabLabel } from "./ScriptResults";
import { certificateLabel } from "../lib/certificates";
import type { RunEntry } from "../lib/run";
import type { ResponseResult } from "../lib/types";
import { LockIcon } from "./shell/Icons";

type Tab = "overview" | "request" | "response" | "headers" | "scripts";

function HeaderTable({ headers }: { headers: [string, string][] }) {
  if (!headers.length) return <p className="muted small">None</p>;
  return (
    <table className="kv readonly">
      <tbody>
        {headers.map(([k, v], i) => (
          <tr key={`${k}-${i}`}>
            <td>{k}</td>
            <td>{v}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Everything about one call in a saved run: notes, CSV values, the request, and the response. */
export function CallDetail({ entry, answer }: { entry: RunEntry; answer?: (response: ResponseResult) => ReactNode }) {
  const [tab, setTab] = useState<Tab>("overview");
  const o = entry.outcome;
  const mask = currentMasker();
  const res = o.ok ? o.response : null;
  const scripts = entry.preScript || entry.postScript ? { pre: entry.preScript, post: entry.postScript } : null;

  return (
    <div className="call-detail">
      <div className="call-detail-head">
        <strong>Row {entry.index + 1}</strong>
        {res ? (
          <span className={`status ${statusClass(res.status)}`}>
            {res.status} {res.statusText}
          </span>
        ) : (
          <span className="status bad">{entry.sent === false ? "Not sent" : "No response"}</span>
        )}
        <span className="muted">{res ? res.durationMs : o.ok ? 0 : o.durationMs} ms</span>
        {res && <span className="muted">{formatBytes(res.sizeBytes)}</span>}
        {o.certificate && <span className="muted" title={`Sent with the certificate "${o.certificate.name}"`}><LockIcon size={11} /> {certificateLabel(o.certificate)}</span>}
        <span className={`pill ${entry.failed ? "bad" : "ok"}`}>{entry.failed ? "Fail" : "Pass"}</span>
      </div>
      <div className="tabs">
        <button className={tab === "overview" ? "active" : ""} onClick={() => setTab("overview")}>
          Notes
        </button>
        <button className={tab === "request" ? "active" : ""} onClick={() => setTab("request")}>
          Request
        </button>
        <button className={tab === "response" ? "active" : ""} onClick={() => setTab("response")}>
          Response
        </button>
        <button className={tab === "headers" ? "active" : ""} onClick={() => setTab("headers")}>
          Headers{res ? ` ${res.headers.length}` : ""}
        </button>
        {scripts && (
          <button className={tab === "scripts" ? "active" : ""} onClick={() => setTab("scripts")}>
            {scriptsTabLabel(scripts)}
            <ScriptsBadge run={scripts} />
          </button>
        )}
      </div>
      <div className="call-detail-body">
        {tab === "overview" && (
          <>
            <h4>Notes</h4>
            {entry.notes.length ? (
              <ul className="notes">
                {entry.notes.map((n) => (
                  <li key={n}>{n}</li>
                ))}
              </ul>
            ) : (
              <p className="muted small">Nothing unusual.</p>
            )}
            <h4>CSV values</h4>
            <HeaderTable headers={[...Object.entries(entry.vars).filter(([k]) => !entry.withheld?.includes(k)).map(([k, v]): [string, string] => [k, mask(String(v))]), ...(entry.withheld ?? []).map((k): [string, string] => [k, "Not kept in saved runs"])]} />
            <h4>Timing</h4>
            <p className="small">
              {entry.sent === false ? "Preparation failed" : "Sent"} {formatDateTime(o.sentAt, { seconds: true })} · took {res ? res.durationMs : o.ok ? 0 : o.durationMs} ms
            </p>
          </>
        )}
        {tab === "request" && (
          <>
            <p className="mono">
              <strong>{o.request.method}</strong> {mask(o.request.url)}
            </p>
            <h4>Headers</h4>
            <HeaderTable headers={o.request.headers.map(([k, v]) => [k, mask(v)])} />
            <h4>Body</h4>
            {o.request.body ? <BodyView body={mask(o.request.body)} /> : <p className="muted small">No body</p>}
          </>
        )}
        {tab === "response" &&
          (res ? (
            <>
              <GraphqlErrorStrip request={o.request} body={res.body} />
              {answer ? answer(res) : <BodyView body={mask(res.body)} />}
            </>
          ) : (
            <div className="error-box">
              <strong>No response.</strong>
              <pre>{o.ok ? "" : o.error}</pre>
            </div>
          ))}
        {tab === "headers" && (res ? <HeaderTable headers={res.headers} /> : <p className="muted small">No response.</p>)}
        {tab === "scripts" && scripts && <ScriptResults run={scripts} vars={entry.scriptVars} />}
      </div>
    </div>
  );
}
