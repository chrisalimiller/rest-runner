import { useRef, useState } from "react";
import { cellDisplay, checkCaptureLabel, checkCapturePath, compileCaptureRules, evaluateCaptures, MAX_CAPTURE_LABEL, MAX_CAPTURE_RULES, newCaptureRule, type CaptureRule } from "../lib/capture";
import { JsonTree } from "./tools/JsonTree";
import "./captureEditor.css";

/** A response to pick a path from. It is read from memory or from a saved run, never fetched. */
export type CaptureSample = { ok: true; value: unknown; from: string } | { ok: false; reason: string };

interface Props {
  rules: CaptureRule[];
  onChange: (rules: CaptureRule[]) => void;
  disabled?: boolean;
  /** Flows: the Run request steps inside the loop that can supply a value. */
  sources?: { id: string; label: string }[];
  /** Offers "Pick from sample". Called when a picker is opened. */
  loadSample?: (rule: CaptureRule) => Promise<CaptureSample>;
  /** Shown when there are no rules yet. */
  hint?: string;
}

function Preview({ rule, sample }: { rule: CaptureRule; sample: unknown }) {
  const [cell] = evaluateCaptures(compileCaptureRules([{ ...rule, label: rule.label || "x" }]), { body: JSON.stringify(sample) });
  if (!cell) return null;
  const d = cellDisplay(cell);
  return (
    <p className="capture-preview small muted">
      In this sample: <span className={`cap-${d.tone}`}>{d.text}</span>
    </p>
  );
}

export function CaptureEditor({ rules, onChange, disabled, sources, loadSample, hint }: Props) {
  const [picking, setPicking] = useState<string | null>(null);
  const [sample, setSample] = useState<CaptureSample | "loading" | null>(null);
  const sampleRequest = useRef(0);
  const set = (id: string, patch: Partial<CaptureRule>) => onChange(rules.map((r) => (r.id === id ? { ...r, ...patch } : r)));

  const togglePick = async (rule: CaptureRule) => {
    const request = ++sampleRequest.current;
    if (picking === rule.id) {
      setPicking(null);
      return;
    }
    setPicking(rule.id);
    setSample("loading");
    try {
      const next = await loadSample!(rule);
      if (request === sampleRequest.current) setSample(next);
    } catch {
      if (request === sampleRequest.current) {
        setSample({ ok: false, reason: "The sample could not be read." });
      }
    }
  };

  return (
    <div className="capture-editor">
      {rules.length === 0 && hint && <p className="muted small">{hint}</p>}
      {rules.map((r, i) => {
        const labelProblem = r.label !== "" || r.path !== "" ? checkCaptureLabel(r.label) : null;
        const pathProblem = r.path !== "" ? checkCapturePath(r.path) : null;
        const sourceMissing = sources !== undefined && !sources.some((s) => s.id === r.sourceNodeId);
        return (
          <div key={r.id} className="capture-rule">
            <div className="capture-fields">
              <label className="capture-field">
                <span className="muted small">Column name</span>
                <input value={r.label} maxLength={MAX_CAPTURE_LABEL} placeholder="Account status" disabled={disabled} aria-invalid={!!labelProblem} onChange={(e) => set(r.id, { label: e.target.value })} />
              </label>
              {sources && (
                <label className="capture-field">
                  <span className="muted small">From step</span>
                  <select value={sourceMissing ? "" : r.sourceNodeId} disabled={disabled} aria-invalid={sourceMissing} onChange={(e) => {
                    if (picking === r.id) {
                      sampleRequest.current++;
                      setPicking(null);
                    }
                    set(r.id, { sourceNodeId: e.target.value });
                  }}>
                    <option value="" disabled>
                      Pick a Run request step
                    </option>
                    {sources.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.label}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <label className="capture-field capture-path">
                <span className="muted small">Response path</span>
                <input value={r.path} placeholder="$.data.account.status" spellCheck={false} disabled={disabled} aria-invalid={!!pathProblem} onChange={(e) => set(r.id, { path: e.target.value })} />
              </label>
              <div className="capture-actions">
                {loadSample && (
                  <button type="button" className="secondary" disabled={disabled || sourceMissing} aria-expanded={picking === r.id} onClick={() => void togglePick(r)}>
                    Pick from sample
                  </button>
                )}
                <button type="button" className="secondary" disabled={disabled} onClick={() => onChange(rules.filter((x) => x.id !== r.id))} aria-label={`Remove column ${r.label || i + 1}`}>
                  Remove
                </button>
              </div>
            </div>
            {(labelProblem || pathProblem || sourceMissing) && (
              <p className="warning small">{labelProblem ?? pathProblem ?? "Pick the Run request step inside this loop that supplies the value."} This column is left out until it is fixed.</p>
            )}
            {picking === r.id && (
              <div className="capture-sample">
                {sample === "loading" || sample === null ? (
                  <p className="muted small">Reading a sample…</p>
                ) : sample.ok ? (
                  <>
                    <p className="muted small">{sample.from} Click a value to use its path.</p>
                    <JsonTree sample={sample.value} label="Sample response" rootLabel="Response" isPicked={(p) => p === r.path.trim()} onPick={(p) => set(r.id, { path: p })} />
                  </>
                ) : (
                  <p className="warning small">{sample.reason}</p>
                )}
              </div>
            )}
            {picking === r.id && sample !== null && sample !== "loading" && sample.ok && r.path !== "" && !pathProblem && <Preview rule={r} sample={sample.value} />}
          </div>
        );
      })}
      <button type="button" className="secondary rule-add" disabled={disabled || rules.length >= MAX_CAPTURE_RULES} onClick={() => onChange([...rules, newCaptureRule(sources?.[0]?.id)])}>
        {rules.length >= MAX_CAPTURE_RULES ? `At most ${MAX_CAPTURE_RULES} columns` : "Add column"}
      </button>
    </div>
  );
}
