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
import { missingFieldRefs, setTurnRedRule, TURN_RED_OPS, turnRedRule, type TurnRedOp, type TurnRedState } from "../../lib/tools/liveEdit";
import type { SessionState } from "../../lib/tools/session";
import { FIELD_FORMATS, type CallResult, type FieldFormat, type Tool, type ToolBlock } from "../../lib/tools/types";
import { BADGE_COLOURS, FORMAT_LABELS } from "../../lib/tools/view";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { Separator } from "@/components/ui/separator";
import { CloseIcon, TrashIcon } from "../shell/Icons";
import { ChartEdit } from "./ChartEdit";

const NONE_VALUE = "__none__";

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

/** The two cells of the panel's grid for "Turn red": the rule as it is, or where to find one this list has no words for. */
function TurnRed({ id, red, disabled, onChange }: { id: string; red: TurnRedState; disabled?: boolean; onChange: (patch: Partial<TurnRedState>) => void }) {
  if (red.op === "other") {
    return (
      <>
        <span className="bi-label">Turn red</span>
        <p className="small muted bi-red-other">This rule has no short form. More has the full rule.</p>
      </>
    );
  }
  return (
    <>
      <Label className="bi-label" htmlFor={id}>Turn red</Label>
      <div className="bi-red-row">
        <Select value={red.op || NONE_VALUE} disabled={disabled} onValueChange={(v) => onChange({ op: (v === NONE_VALUE ? "" : v) as TurnRedOp })}>
          <SelectTrigger id={id} size="sm" aria-label="Turn red when">
            <SelectValue>{TURN_RED_OPS.find((o) => o.op === red.op)?.label}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            {TURN_RED_OPS.map((o) => (
              <SelectItem key={o.op || NONE_VALUE} value={o.op || NONE_VALUE}>{o.label}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        {TURN_RED_OPS.find((o) => o.op === red.op)?.needsValue && (
          <Input
            type="text"
            className="mono bi-red-val h-7 text-xs"
            aria-label="Turn red value"
            value={red.value}
            placeholder="0"
            spellCheck={false}
            onChange={(e) => onChange({ value: e.target.value })}
          />
        )}
      </div>
    </>
  );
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

  // Anchor next to the selected block, inside the page area: the header above it (inputs, Look up, Save) stays uncovered.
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
      const pageRect = el.closest<HTMLElement>(".build-page-scroll")?.getBoundingClientRect();
      const rightLimit = Math.min(mainRect?.right ?? window.innerWidth, window.innerWidth) - EDGE;
      const topLimit = pageRect ? pageRect.top : 60;
      const availMaxH = Math.max(180, bottomLimit - topLimit);
      const clampedH = Math.min(h, availMaxH);
      let left: number;
      let top: number;
      if (r.right + GAP + PANEL_WIDTH <= rightLimit) {
        left = r.right + GAP;
        top = Math.max(topLimit, Math.min(r.top, bottomLimit - clampedH));
      } else if (r.left - GAP - PANEL_WIDTH >= minLeft) {
        left = r.left - GAP - PANEL_WIDTH;
        top = Math.max(topLimit, Math.min(r.top, bottomLimit - clampedH));
      } else {
        left = Math.max(minLeft, Math.min(r.right - PANEL_WIDTH, rightLimit - PANEL_WIDTH));
        const below = bottomLimit - r.bottom - GAP;
        const above = r.top - GAP - topLimit;
        top = Math.max(topLimit, below >= clampedH || below >= above ? Math.min(r.bottom + GAP, bottomLimit - clampedH) : r.top - GAP - clampedH);
      }
      setPos({ left, top, maxHeight: availMaxH });
    };
    measure();
    const page = document.querySelector<HTMLElement>(`[data-block-id="${CSS.escape(block.id)}"]`)?.closest(".build-page-scroll");
    const resize = new ResizeObserver(measure);
    if (page) resize.observe(page);
    window.addEventListener("resize", measure);
    window.addEventListener("scroll", measure, true);
    return () => {
      resize.disconnect();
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

  const setRed = (patch: Partial<TurnRedState>) => {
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
        <Input
          type="text"
          className="bi-title-input h-7 text-xs font-medium"
          value={block.title}
          placeholder={call?.name || blockLabel(block.type)}
          aria-label="Block title"
          spellCheck={false}
          onChange={(e) => onBlock(renameBlock(block, e.target.value))}
        />
        <Button type="button" variant="ghost" size="icon-xs" className="icon-btn bi-close" aria-label="Close block settings" onClick={() => onClose(true)}>
          <CloseIcon size={13} />
        </Button>
      </div>

      <div className="bi-body">
        {block.type === "number" && (
          <div className="bi-grid">
            <Label className="bi-label" htmlFor={`bi-shows-${block.id}`}>Shows</Label>
            <Input
              id={`bi-shows-${block.id}`}
              type="text"
              className="mono h-7 text-xs"
              value={displayPath(field?.path)}
              placeholder="amount"
              spellCheck={false}
              onChange={(e) => setFieldPath(0, e.target.value)}
            />
            <Label className="bi-label" htmlFor={`bi-as-${block.id}`}>As</Label>
            <Select
              value={field?.format ?? "number"}
              disabled={!field}
              onValueChange={(v) => field && onBlock(setFieldFormat(block, 0, v as FieldFormat))}
            >
              <SelectTrigger id={`bi-as-${block.id}`} size="sm">
                <SelectValue>{FORMAT_LABELS[field?.format ?? "number"]}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                {FIELD_FORMATS.map((fm) => (
                  <SelectItem key={fm} value={fm}>{FORMAT_LABELS[fm]}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <TurnRed id={`bi-red-${block.id}`} red={red} disabled={!field} onChange={setRed} />
            <Label className="bi-label" htmlFor={`bi-unit-${block.id}`}>Unit</Label>
            <Input
              id={`bi-unit-${block.id}`}
              type="text"
              className="h-7 text-xs"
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
                  <Tabs variant="underline" value={String(safeIdx)} onValueChange={(v) => setFieldIdx(Number(v))}>
                    <TabsList className="bi-field-tabs" aria-label="Block fields">
                      {block.fields.map((f, i) => (
                        <TabsTrigger
                          key={`${i}:${f.path}`}
                          value={String(i)}
                          className={i === safeIdx ? "on" : undefined}
                        >
                          {f.label || displayPath(f.path)}
                        </TabsTrigger>
                      ))}
                    </TabsList>
                  </Tabs>
                )}
                {field && (
                  <div className="bi-grid">
                    <Label className="bi-label" htmlFor={`bi-shows-${block.id}`}>Shows</Label>
                    <Input
                      id={`bi-shows-${block.id}`}
                      type="text"
                      className="mono h-7 text-xs"
                      value={displayPath(field.path)}
                      spellCheck={false}
                      onChange={(e) => setFieldPath(safeIdx, e.target.value)}
                    />
                    <Label className="bi-label" htmlFor={`bi-as-${block.id}`}>As</Label>
                    <Select
                      value={field.format}
                      onValueChange={(v) => onBlock(setFieldFormat(block, safeIdx, v as FieldFormat))}
                    >
                      <SelectTrigger id={`bi-as-${block.id}`} size="sm">
                        <SelectValue>{FORMAT_LABELS[field.format]}</SelectValue>
                      </SelectTrigger>
                      <SelectContent>
                        {FIELD_FORMATS.map((fm) => (
                          <SelectItem key={fm} value={fm}>{FORMAT_LABELS[fm]}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    {blockTakesRules(block.type) && <TurnRed id={`bi-red-${block.id}`} red={red} onChange={setRed} />}
                    <span className="bi-label" />
                    <Button
                      type="button"
                      variant="link"
                      size="xs"
                      className="link-btn small bi-remove-field justify-start px-0"
                      onClick={() => {
                        onBlock(removeField(block, safeIdx));
                        setFieldIdx(Math.max(0, safeIdx - 1));
                      }}
                    >
                      Remove field
                    </Button>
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
                <Label className="bi-label" htmlFor={`bi-list-${block.id}`}>List</Label>
                <Select
                  value={block.listId || NONE_VALUE}
                  onValueChange={(v) => {
                    const id = v === NONE_VALUE ? undefined : v;
                    const next = { ...block };
                    if (id) next.listId = id;
                    else delete next.listId;
                    onBlock(next);
                  }}
                >
                  <SelectTrigger id={`bi-list-${block.id}`} size="sm">
                    <SelectValue>{call.lists.find((l) => l.id === block.listId)?.name ?? "Default list"}</SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NONE_VALUE}>Default list</SelectItem>
                    {call.lists.map((l) => (
                      <SelectItem key={l.id} value={l.id}>{l.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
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
                    <Select
                      value={f.format}
                      onValueChange={(v) => onBlock(setFieldFormat(block, i, v as FieldFormat))}
                    >
                      <SelectTrigger size="sm" className="w-auto min-w-[5.5rem]" aria-label={`Format for ${f.label || f.path}`}>
                        <SelectValue>{FORMAT_LABELS[f.format]}</SelectValue>
                      </SelectTrigger>
                      <SelectContent>
                        {FIELD_FORMATS.map((fm) => (
                          <SelectItem key={fm} value={fm}>{FORMAT_LABELS[fm]}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <Button type="button" variant="ghost" size="icon-xs" className="icon-btn" aria-label={`Remove column ${f.label || f.path}`} onClick={() => onBlock(removeField(block, i))}>
                      <TrashIcon size={12} />
                    </Button>
                  </li>
                ))}
              </ul>
            )}
            <Label className="check small flex items-center gap-2 font-normal">
              <Checkbox
                checked={block.expandable === true}
                onCheckedChange={(checked) => {
                  const next = { ...block };
                  if (checked === true) next.expandable = true;
                  else delete next.expandable;
                  onBlock(next);
                }}
              />
              <span>Expand rows for details</span>
            </Label>
          </div>
        )}

        {block.type === "status" && (
          <div className="bi-grid">
            <Label className="bi-label" htmlFor={`bi-shows-${block.id}`}>Shows</Label>
            <Input
              id={`bi-shows-${block.id}`}
              type="text"
              className="mono h-7 text-xs"
              value={displayPath(field?.path)}
              placeholder="status"
              spellCheck={false}
              onChange={(e) => setFieldPath(0, e.target.value)}
            />
            <span className="bi-label">Colours</span>
            <div className="bi-colours">
              {colourEntries(block.text).map((entry, i) => (
                <div key={i} className="bi-colour-row">
                  <Input
                    type="text"
                    className="h-7 text-xs"
                    aria-label={`Status value ${i + 1}`}
                    value={entry.value}
                    onChange={(e) => {
                      const list = colourEntries(block.text);
                      list[i] = { ...entry, value: e.target.value };
                      onBlock({ ...block, text: colourMapText(list) });
                    }}
                  />
                  <Select
                    value={entry.colour}
                    onValueChange={(v) => {
                      const list = colourEntries(block.text);
                      list[i] = { ...entry, colour: v as typeof entry.colour };
                      onBlock({ ...block, text: colourMapText(list) });
                    }}
                  >
                    <SelectTrigger size="sm" className="w-auto min-w-[5rem]" aria-label={`Colour for ${entry.value || `status ${i + 1}`}`}>
                      <SelectValue>{entry.colour}</SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      {BADGE_COLOURS.map((c) => (
                        <SelectItem key={c} value={c}>{c}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              ))}
              {colourEntries(block.text).length === 0 && (
                <Button type="button" variant="link" size="xs" className="link-btn small justify-start px-0" onClick={onMore}>
                  Set status colours…
                </Button>
              )}
            </div>
          </div>
        )}

        {block.type === "json" && (
          <div className="bi-grid">
            <Label className="bi-label" htmlFor={`bi-shows-${block.id}`}>Shows</Label>
            <Input
              id={`bi-shows-${block.id}`}
              type="text"
              className="mono h-7 text-xs"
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
            <Label className="bi-label" htmlFor={`bi-req-${block.id}`}>Request</Label>
            <Select
              value={block.callId || NONE_VALUE}
              onValueChange={(v) => onBlock({ ...block, callId: v === NONE_VALUE ? undefined : v })}
            >
              <SelectTrigger id={`bi-req-${block.id}`} size="sm">
                <SelectValue>{readCalls.find((c) => c.id === block.callId)?.name ?? "Choose a request"}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE_VALUE}>Choose a request</SelectItem>
                {readCalls.map((c) => (
                  <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Label className="bi-label" htmlFor={`bi-pat-${block.id}`}>Pattern</Label>
            <Input
              id={`bi-pat-${block.id}`}
              type="text"
              className="mono h-7 text-xs"
              value={block.pattern ?? ""}
              placeholder="Whole response"
              spellCheck={false}
              onChange={(e) => onBlock({ ...block, pattern: e.target.value })}
            />
          </div>
        )}

        {block.type === "image" && (
          <div className="bi-grid">
            <Label className="bi-label" htmlFor={`bi-req-${block.id}`}>Request</Label>
            <Select
              value={block.callId || NONE_VALUE}
              onValueChange={(v) => onBlock({ ...block, callId: v === NONE_VALUE ? undefined : v })}
            >
              <SelectTrigger id={`bi-req-${block.id}`} size="sm">
                <SelectValue>{readCalls.find((c) => c.id === block.callId)?.name ?? "Choose a request"}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE_VALUE}>Choose a request</SelectItem>
                {readCalls.map((c) => (
                  <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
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
            <Label className="field small flex-col items-stretch gap-1">
              Note text
              <Textarea
                rows={3}
                value={block.text ?? ""}
                placeholder="Write a short note or tip"
                onChange={(e) => onBlock({ ...block, text: e.target.value })}
              />
            </Label>
          </div>
        )}

        {block.type === "input" && (
          <div className="bi-grid">
            <Label className="bi-label" htmlFor={`bi-inp-${block.id}`}>Input</Label>
            <Select
              value={block.inputName || NONE_VALUE}
              onValueChange={(v) => onBlock({ ...block, inputName: v === NONE_VALUE ? undefined : v })}
            >
              <SelectTrigger id={`bi-inp-${block.id}`} size="sm">
                <SelectValue>
                  {(() => {
                    const inp = tool.inputs.find((i) => i.name === block.inputName);
                    return inp ? inp.label || inp.name : "Choose an input";
                  })()}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE_VALUE}>Choose an input</SelectItem>
                {tool.inputs.map((i) => (
                  <SelectItem key={i.name} value={i.name}>{i.label || i.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}

        {block.type === "action" && (
          <div className="bi-grid">
            <Label className="bi-label" htmlFor={`bi-act-${block.id}`}>Request</Label>
            <Select
              value={block.callId || NONE_VALUE}
              onValueChange={(v) => onBlock({ ...block, callId: v === NONE_VALUE ? undefined : v })}
            >
              <SelectTrigger id={`bi-act-${block.id}`} size="sm">
                <SelectValue>{writeCalls.find((c) => c.id === block.callId)?.name ?? "Choose a write call"}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE_VALUE}>Choose a write call</SelectItem>
                {writeCalls.map((c) => (
                  <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Label className="bi-label" htmlFor={`bi-confirm-${block.id}`}>Ask first</Label>
            <Input
              id={`bi-confirm-${block.id}`}
              type="text"
              className="h-7 text-xs"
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

      <Separator className="my-1" />
      <div className="bi-foot">
        <Button type="button" variant="link" size="xs" className="link-btn small" onClick={onAddButton}>
          Add a button
        </Button>
        <Button type="button" variant="link" size="xs" className="link-btn small" onClick={onMore}>
          More
        </Button>
        <Button type="button" variant="link" size="xs" className="link-btn small bi-remove" onClick={onRemove}>
          Remove
        </Button>
      </div>
    </div>,
    document.body,
  );
}
