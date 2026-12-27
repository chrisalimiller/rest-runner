import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  blockLabel,
  colourEntries,
  colourMapText,
  removeField,
  renameBlock,
  setFieldFormat,
  setFieldRules,
  updateBlock,
  updateField,
} from "../../lib/tools/builder";
import { blockTakesRules } from "../../lib/tools/formatRules";
import { missingFieldRefs, setTurnRedRule, TURN_RED_OPS, turnRedRule } from "../../lib/tools/liveEdit";
import type { SessionState } from "../../lib/tools/session";
import { FIELD_FORMATS, type CallResult, type FieldFormat, type Tool, type ToolBlock } from "../../lib/tools/types";
import { BADGE_COLOURS, FORMAT_LABELS } from "../../lib/tools/view";
import { CloseIcon, TrashIcon } from "../shell/Icons";
import { ChartEdit } from "./ChartEdit";

const PANEL_WIDTH = 320;
const GAP = 12;
const EDGE = 10;

interface Props {
  tool: Tool;
  block: ToolBlock;
  results: Record<string, CallResult>;
  state: SessionState;
  /** Focus the first input inside the panel when opened via keyboard. */
  focusOnOpen?: boolean;
  onChange: (tool: Tool) => void;
  onBlock: (next: ToolBlock) => void;
  onAddButton: () => void;
  onMore: () => void;
  onRemove: () => void;
  onClose: (returnFocus: boolean) => void;
}

/**
 * Compact floating panel anchored beside the selected block while editing:
 * Shows, As, Turn red, Add a button, More (opens ConnectDialog for all other Build controls), Remove.
 */
export function BlockInspector({
  tool,
  block,
  results,
  focusOnOpen = false,
  onBlock,
  onAddButton,
  onMore,
  onRemove,
  onClose,
}: Props) {
  const box = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number; maxHeight: number } | null>(null);
  const [fieldIdx, setFieldIdx] = useState(0);

  useEffect(() => {
    setFieldIdx(0);
  }, [block.id]);

  // Anchor next to the selected block in the DOM, clamped inside the tool main area and above the status bar.
  useLayoutEffect(() => {
    const measure = () => {
      const el = document.querySelector<HTMLElement>(`[data-block-id="${CSS.escape(block.id)}"]`);
      const h = box.current?.offsetHeight ?? 260;
      const bottomLimit = window.innerHeight - 48;
      const maxHeight = Math.max(180, bottomLimit - EDGE);
      if (!el) {
        setPos({ left: Math.max(EDGE, window.innerWidth - PANEL_WIDTH - EDGE), top: 120, maxHeight });
        return;
      }
      const r = el.getBoundingClientRect();
      const mainRect = el.closest<HTMLElement>(".tool-main")?.getBoundingClientRect();
      const minLeft = mainRect ? Math.max(EDGE, mainRect.left + EDGE) : EDGE;
      const topLimit = mainRect ? Math.max(EDGE, mainRect.top + EDGE) : 60;
      const availMaxH = Math.max(180, bottomLimit - topLimit);
      const clampedH = Math.min(h, availMaxH);
      let left: number;
      let top: number;
      if (r.right + GAP + PANEL_WIDTH + EDGE <= window.innerWidth) {
        left = r.right + GAP;
        top = Math.max(topLimit, Math.min(r.top, bottomLimit - clampedH));
      } else if (r.left - GAP - PANEL_WIDTH >= minLeft) {
        left = r.left - GAP - PANEL_WIDTH;
        top = Math.max(topLimit, Math.min(r.top, bottomLimit - clampedH));
      } else {
        left = Math.max(minLeft, Math.min(r.right - PANEL_WIDTH, window.innerWidth - PANEL_WIDTH - EDGE));
        const below = bottomLimit - r.bottom - GAP;
        const above = r.top - GAP - topLimit;
        top = below >= clampedH || below >= above ? Math.min(r.bottom + GAP, bottomLimit - clampedH) : Math.max(topLimit, r.top - GAP - clampedH);
      }
      setPos({ left, top, maxHeight: availMaxH });
    };
    measure();
    window.addEventListener("resize", measure);
    window.addEventListener("scroll", measure, true);
    return () => {
      window.removeEventListener("resize", measure);
      window.removeEventListener("scroll", measure, true);
    };
  }, [block.id, block.fields.length, block.type]);

  useEffect(() => {
    if (!focusOnOpen) return;
    requestAnimationFrame(() => {
      box.current?.querySelector<HTMLElement>("input, select, textarea, button")?.focus({ preventScroll: true });
    });
  }, [block.id, focusOnOpen]);

  const call = block.callId ? tool.calls.find((c) => c.id === block.callId) : undefined;
  const title = block.title || call?.name || blockLabel(block.type);
  const missing = missingFieldRefs(tool, results).filter((m) => m.blockId === block.id);
  const safeIdx = Math.min(fieldIdx, Math.max(0, block.fields.length - 1));
  const field = block.fields[safeIdx];
  const red = field ? turnRedRule(field.rules) : { op: "" as const, value: "" };
  const redOpMeta = TURN_RED_OPS.find((o) => o.op === red.op);
  const fieldMissing = field ? missing.some((m) => m.fieldIndex === safeIdx) : false;

  const setFieldPath = (idx: number, raw: string) => {
    const trimmed = raw.trim();
    const path = trimmed === "" ? "" : trimmed.startsWith("$") || trimmed.startsWith("@") ? trimmed : `$.${trimmed}`;
    if (!block.fields[idx]) {
      onBlock({ ...block, fields: [{ path, label: trimmed || "Value", format: "text" }] });
    } else {
      onBlock(updateField(block, idx, { path }));
    }
  };

  const setRed = (patch: Partial<typeof red>) => {
    if (!field) return;
    const next = { ...red, ...patch };
    onBlock(setFieldRules(block, safeIdx, setTurnRedRule(field.rules, next)));
  };

  const displayPath = (p: string | undefined) => (p ?? "").replace(/^\$\./, "");
  const readCalls = tool.calls.filter((c) => !c.write);
  const writeCalls = tool.calls.filter((c) => c.write);

  return createPortal(
    <div
      ref={box}
      className="block-inspector rr-pop"
      role="region"
      aria-label={`${title} settings`}
      style={pos ? { left: pos.left, top: pos.top, maxHeight: pos.maxHeight } : { visibility: "hidden" }}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          onClose(true);
        }
      }}
    >
      <div className="bi-head">
        <input
          type="text"
          className="bi-title-input"
          value={block.title}
          placeholder={call?.name || blockLabel(block.type)}
          aria-label="Block title"
          spellCheck={false}
          onChange={(e) => onBlock(renameBlock(block, e.target.value))}
        />
        <button type="button" className="icon-btn bi-close" aria-label="Close block settings" onClick={() => onClose(true)}>
          <CloseIcon size={13} />
        </button>
      </div>

      <div className="bi-body">
        {block.type === "number" && (
          <div className="bi-grid">
            <label className="bi-label" htmlFor={`bi-shows-${block.id}`}>Shows</label>
            <input
              id={`bi-shows-${block.id}`}
              type="text"
              className="mono"
              value={displayPath(field?.path)}
              placeholder="amount"
              spellCheck={false}
              onChange={(e) => setFieldPath(0, e.target.value)}
            />
            <label className="bi-label" htmlFor={`bi-as-${block.id}`}>As</label>
            <select
              id={`bi-as-${block.id}`}
              value={field?.format ?? "number"}
              disabled={!field}
              onChange={(e) => field && onBlock(setFieldFormat(block, 0, e.target.value as FieldFormat))}
            >
              {FIELD_FORMATS.map((fm) => (
                <option key={fm} value={fm}>{FORMAT_LABELS[fm]}</option>
              ))}
            </select>
            <label className="bi-label" htmlFor={`bi-red-${block.id}`}>Turn red</label>
            <div className="bi-red-row">
              <select
                id={`bi-red-${block.id}`}
                aria-label="Turn red when"
                value={red.op}
                disabled={!field}
                onChange={(e) => setRed({ op: e.target.value as typeof red.op })}
              >
                {TURN_RED_OPS.map((o) => (
                  <option key={o.op || "none"} value={o.op}>{o.label}</option>
                ))}
              </select>
              {redOpMeta?.needsValue && (
                <input
                  type="text"
                  className="mono bi-red-val"
                  aria-label="Turn red value"
                  value={red.value}
                  placeholder="0"
                  spellCheck={false}
                  onChange={(e) => setRed({ value: e.target.value })}
                />
              )}
            </div>
            <label className="bi-label" htmlFor={`bi-unit-${block.id}`}>Unit</label>
            <input
              id={`bi-unit-${block.id}`}
              type="text"
              value={block.text ?? ""}
              placeholder="USD, GB"
              spellCheck={false}
              onChange={(e) => onBlock(updateBlock(tool, block.id, { text: e.target.value }).blocks.find((b) => b.id === block.id)!)}
            />
          </div>
        )}

        {block.type === "fields" && (
          <>
            {block.fields.length === 0 ? (
              <p className="small muted">Click or drag a field from Answers to show it here.</p>
            ) : (
              <>
                {block.fields.length > 1 && (
                  <div className="bi-field-tabs" role="tablist" aria-label="Block fields">
                    {block.fields.map((f, i) => (
                      <button
                        key={`${i}:${f.path}`}
                        type="button"
                        role="tab"
                        aria-selected={i === safeIdx}
                        className={`bi-field-pill${i === safeIdx ? " on" : ""}`}
                        onClick={() => setFieldIdx(i)}
                      >
                        {f.label || displayPath(f.path)}
                      </button>
                    ))}
                  </div>
                )}
                {field && (
                  <div className="bi-grid">
                    <label className="bi-label" htmlFor={`bi-shows-${block.id}`}>Shows</label>
                    <input
                      id={`bi-shows-${block.id}`}
                      type="text"
                      className="mono"
                      value={displayPath(field.path)}
                      spellCheck={false}
                      onChange={(e) => setFieldPath(safeIdx, e.target.value)}
                    />
                    <label className="bi-label" htmlFor={`bi-as-${block.id}`}>As</label>
                    <select
                      id={`bi-as-${block.id}`}
                      value={field.format}
                      onChange={(e) => onBlock(setFieldFormat(block, safeIdx, e.target.value as FieldFormat))}
                    >
                      {FIELD_FORMATS.map((fm) => (
                        <option key={fm} value={fm}>{FORMAT_LABELS[fm]}</option>
                      ))}
                    </select>
                    {blockTakesRules(block.type) && (
                      <>
                        <label className="bi-label" htmlFor={`bi-red-${block.id}`}>Turn red</label>
                        <div className="bi-red-row">
                          <select
                            id={`bi-red-${block.id}`}
                            aria-label="Turn red when"
                            value={red.op}
                            onChange={(e) => setRed({ op: e.target.value as typeof red.op })}
                          >
                            {TURN_RED_OPS.map((o) => (
                              <option key={o.op || "none"} value={o.op}>{o.label}</option>
                            ))}
                          </select>
                          {redOpMeta?.needsValue && (
                            <input
                              type="text"
                              className="mono bi-red-val"
                              aria-label="Turn red value"
                              value={red.value}
                              placeholder="0"
                              spellCheck={false}
                              onChange={(e) => setRed({ value: e.target.value })}
                            />
                          )}
                        </div>
                      </>
                    )}
                    <span className="bi-label" />
                    <button
                      type="button"
                      className="link-btn small bi-remove-field"
                      onClick={() => {
                        onBlock(removeField(block, safeIdx));
                        setFieldIdx(Math.max(0, safeIdx - 1));
                      }}
                    >
                      Remove field
                    </button>
                  </div>
                )}
              </>
            )}
          </>
        )}

        {block.type === "table" && (
          <div className="bi-table">
            {call?.lists && call.lists.length > 0 && (
              <div className="bi-grid">
                <label className="bi-label" htmlFor={`bi-list-${block.id}`}>List</label>
                <select
                  id={`bi-list-${block.id}`}
                  value={block.listId ?? ""}
                  onChange={(e) => {
                    const id = e.target.value || undefined;
                    const next = { ...block };
                    if (id) next.listId = id;
                    else delete next.listId;
                    onBlock(next);
                  }}
                >
                  <option value="">Default list</option>
                  {call.lists.map((l) => (
                    <option key={l.id} value={l.id}>{l.name}</option>
                  ))}
                </select>
              </div>
            )}
            <div className="bi-cols-head small muted">Columns</div>
            {block.fields.length === 0 ? (
              <p className="small muted">No columns yet. Open More or drag a field.</p>
            ) : (
              <ul className="bi-cols">
                {block.fields.map((f, i) => (
                  <li key={`${i}:${f.path}`} className="bi-col-row">
                    <span className="bi-col-name">{f.label || displayPath(f.path)}</span>
                    <select
                      aria-label={`Format for ${f.label || f.path}`}
                      value={f.format}
                      onChange={(e) => onBlock(setFieldFormat(block, i, e.target.value as FieldFormat))}
                    >
                      {FIELD_FORMATS.map((fm) => (
                        <option key={fm} value={fm}>{FORMAT_LABELS[fm]}</option>
                      ))}
                    </select>
                    <button type="button" className="icon-btn" aria-label={`Remove column ${f.label || f.path}`} onClick={() => onBlock(removeField(block, i))}>
                      <TrashIcon size={12} />
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <label className="check small">
              <input
                type="checkbox"
                checked={block.expandable === true}
                onChange={(e) => {
                  const next = { ...block };
                  if (e.target.checked) next.expandable = true;
                  else delete next.expandable;
                  onBlock(next);
                }}
              />
              <span>Expand rows for details</span>
            </label>
          </div>
        )}

        {block.type === "status" && (
          <div className="bi-grid">
            <label className="bi-label" htmlFor={`bi-shows-${block.id}`}>Shows</label>
            <input
              id={`bi-shows-${block.id}`}
              type="text"
              className="mono"
              value={displayPath(field?.path)}
              placeholder="status"
              spellCheck={false}
              onChange={(e) => setFieldPath(0, e.target.value)}
            />
            <span className="bi-label">Colours</span>
            <div className="bi-colours">
              {colourEntries(block.text).map((entry, i) => (
                <div key={i} className="bi-colour-row">
                  <input
                    type="text"
                    aria-label={`Status value ${i + 1}`}
                    value={entry.value}
                    onChange={(e) => {
                      const list = colourEntries(block.text);
                      list[i] = { ...entry, value: e.target.value };
                      onBlock({ ...block, text: colourMapText(list) });
                    }}
                  />
                  <select
                    aria-label={`Colour for ${entry.value || `status ${i + 1}`}`}
                    value={entry.colour}
                    onChange={(e) => {
                      const list = colourEntries(block.text);
                      list[i] = { ...entry, colour: e.target.value as typeof entry.colour };
                      onBlock({ ...block, text: colourMapText(list) });
                    }}
                  >
                    {BADGE_COLOURS.map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                </div>
              ))}
              {colourEntries(block.text).length === 0 && (
                <button type="button" className="link-btn small" onClick={onMore}>
                  Set status colours…
                </button>
              )}
            </div>
          </div>
        )}

        {block.type === "json" && (
          <div className="bi-grid">
            <label className="bi-label" htmlFor={`bi-shows-${block.id}`}>Shows</label>
            <input
              id={`bi-shows-${block.id}`}
              type="text"
              className="mono"
              value={block.fields[0]?.path ?? "$"}
              placeholder="$"
              spellCheck={false}
              onChange={(e) => {
                const v = e.target.value.trim();
                onBlock({ ...block, fields: !v || v === "$" ? [] : [{ path: v.startsWith("$") ? v : `$.${v}`, label: v, format: "text" }] });
              }}
            />
          </div>
        )}

        {block.type === "text" && (
          <div className="bi-grid">
            <label className="bi-label" htmlFor={`bi-req-${block.id}`}>Request</label>
            <select
              id={`bi-req-${block.id}`}
              value={block.callId ?? ""}
              onChange={(e) => onBlock({ ...block, callId: e.target.value || undefined })}
            >
              <option value="">Choose a request</option>
              {readCalls.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
            <label className="bi-label" htmlFor={`bi-pat-${block.id}`}>Pattern</label>
            <input
              id={`bi-pat-${block.id}`}
              type="text"
              className="mono"
              value={block.pattern ?? ""}
              placeholder="Whole response"
              spellCheck={false}
              onChange={(e) => onBlock({ ...block, pattern: e.target.value })}
            />
          </div>
        )}

        {block.type === "image" && (
          <div className="bi-grid">
            <label className="bi-label" htmlFor={`bi-req-${block.id}`}>Request</label>
            <select
              id={`bi-req-${block.id}`}
              value={block.callId ?? ""}
              onChange={(e) => onBlock({ ...block, callId: e.target.value || undefined })}
            >
              <option value="">Choose a request</option>
              {readCalls.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
          </div>
        )}

        {block.type === "chart" && (
          <div className="bi-chart">
            <ChartEdit block={block} tool={tool} edit={{ onBlock }} />
            <p className="small muted">Use More to choose axes, series or history metrics.</p>
          </div>
        )}

        {block.type === "note" && (
          <div className="bi-note">
            <label className="field small">
              Note text
              <textarea
                rows={3}
                value={block.text ?? ""}
                placeholder="Write a short note or tip"
                onChange={(e) => onBlock({ ...block, text: e.target.value })}
              />
            </label>
          </div>
        )}

        {block.type === "input" && (
          <div className="bi-grid">
            <label className="bi-label" htmlFor={`bi-inp-${block.id}`}>Input</label>
            <select
              id={`bi-inp-${block.id}`}
              value={block.inputName ?? ""}
              onChange={(e) => onBlock({ ...block, inputName: e.target.value || undefined })}
            >
              <option value="">Choose an input</option>
              {tool.inputs.map((i) => (
                <option key={i.name} value={i.name}>{i.label || i.name}</option>
              ))}
            </select>
          </div>
        )}

        {block.type === "action" && (
          <div className="bi-grid">
            <label className="bi-label" htmlFor={`bi-act-${block.id}`}>Request</label>
            <select
              id={`bi-act-${block.id}`}
              value={block.callId ?? ""}
              onChange={(e) => onBlock({ ...block, callId: e.target.value || undefined })}
            >
              <option value="">Choose a write call</option>
              {writeCalls.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
            <label className="bi-label" htmlFor={`bi-confirm-${block.id}`}>Ask first</label>
            <input
              id={`bi-confirm-${block.id}`}
              type="text"
              value={block.text ?? ""}
              placeholder="Optional confirmation text"
              onChange={(e) => onBlock({ ...block, text: e.target.value })}
            />
          </div>
        )}

        {fieldMissing && (
          <p className="small tone-warn bi-missing-note" role="status">
            This field is not in the current answer. Pick another from Answers or remove it.
          </p>
        )}
      </div>

      <div className="bi-foot">
        <button type="button" className="link-btn small" onClick={onAddButton}>
          Add a button
        </button>
        <button type="button" className="link-btn small" onClick={onMore}>
          More
        </button>
        <button type="button" className="link-btn small bi-remove" onClick={onRemove}>
          Remove
        </button>
      </div>
    </div>,
    document.body,
  );
}
