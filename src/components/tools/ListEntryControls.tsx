import { useId, useState } from "react";
import { addTableBesideEntry, columnFor, itemFieldOptions, listEntryOf, openItemFields, rowColumnOptions, setEntryChoice, setListShow, takesListEntries, type ListShow } from "../../lib/tools/listBuilder";
import { sampleValue } from "../../lib/tools/builder";
import type { SessionState } from "../../lib/tools/session";
import { DEFAULT_ROWS_MAX, type ListItemChoice, type RowsChoice, type Tool, type ToolBlock, type ToolCall } from "../../lib/tools/types";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { WhereEditor } from "./ListControls";
import { RefSample } from "./ListValue";

/**
 * Under a field of the Fields step that shows a whole list: how to show it. Joined values and How many are saved on the field,
 * "Its own Table block" adds a block, "One item's fields" opens the first item in the sample tree, and JSON is the plain field.
 */

interface Props {
  work: Tool;
  setWork: (t: Tool) => void;
  block: ToolBlock;
  index: number;
  call: ToolCall;
  /** For the value the entry shows in the sample. */
  state: SessionState;
  /** The sample response the fields are read from. */
  sample: unknown;
  /** Opens a path in the sample tree. */
  onReveal: (path: string) => void;
  /** Tells the dialog a Table block was added, so it can offer Undo. */
  onTableAdded: (blockId: string, title: string) => void;
}

const SHOW_LABELS: Record<ListShow, string> = { joined: "Joined values", count: "How many", table: "Table in this block", json: "JSON" };

/** Whether this field of this block gets the Show as control. */
export function hasShowAs(call: ToolCall | undefined, block: ToolBlock, index: number, sample: unknown): boolean {
  const f = block.fields[index];
  return !!f && takesListEntries(block.type) && !!listEntryOf(call, f, sample);
}

export function ListEntryControls({ work, setWork, block, index, call, state, sample, onReveal, onTableAdded }: Props) {
  const f = block.fields[index];
  const entry = listEntryOf(call, f, sample);
  const id = useId();
  if (!entry) return null;
  const listPath = entry.list ? entry.list.path : f.path;
  const value = sampleValue(sample, listPath === "" ? "$" : listPath);
  const items = Array.isArray(value) ? value : [];
  const single = block.type !== "fields";
  const label = f.label || f.path;
  const item = f.list?.item;
  const filtered = item?.kind === "all" || item?.kind === "count" || item?.kind === "rows" ? item : null;
  const rows: RowsChoice | null = item?.kind === "rows" ? item : null;
  const [typed, setTyped] = useState("");
  const setItem = (next: Extract<ListItemChoice, { kind: "all" | "count" | "rows" }>) => setWork(setEntryChoice(work, block.id, index, { item: next }));

  const choose = (v: string) => {
    if (v === "joined" || v === "count" || v === "table" || v === "json") return setWork(setListShow(work, block.id, index, sample, v));
    if (v === "__table") {
      const added = addTableBesideEntry(work, block.id, index, sample);
      if (!added) return;
      setWork(added.tool);
      const title = added.tool.blocks.find((b) => b.id === added.tableId)?.title ?? "";
      onTableAdded(added.tableId, title);
      return;
    }
    if (v === "__item") {
      const opened = openItemFields(work, block.id, index, sample);
      if (!opened) return;
      setWork(opened.tool);
      onReveal(opened.reveal);
    }
  };

  return (
    <div className="cd-list-entry rounded-md border border-border/80 bg-card/50 p-2.5">
      <p className="small muted cd-entry-size text-muted-foreground">
        List · {items.length} {items.length === 1 ? "item" : "items"}
      </p>
      <div className="cd-entry-row">
        <Label className="small cd-entry-show flex-col items-stretch gap-1">
          Show as
          <Select value={entry.show} onValueChange={choose}>
            <SelectTrigger size="sm" aria-label={`Show ${label} as`}>
              <SelectValue>{SHOW_LABELS[entry.show]}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              {!single && <SelectItem value="table">{SHOW_LABELS.table}</SelectItem>}
              <SelectItem value="joined">{SHOW_LABELS.joined}</SelectItem>
              <SelectItem value="count">{SHOW_LABELS.count}</SelectItem>
              {!single && <SelectItem value="__table">Its own Table block</SelectItem>}
              <SelectItem value="__item">One item's fields</SelectItem>
              <SelectItem value="json">{SHOW_LABELS.json}</SelectItem>
            </SelectContent>
          </Select>
        </Label>
        {entry.show === "joined" && item?.kind === "all" && (
          <>
            <Label className="small cd-entry-key flex-col items-stretch gap-1">
              Key
              <Input type="text" className="mono h-7 text-xs" list={`${id}-keys`} value={f.path} placeholder="$ or $.name" aria-label={`Key of ${label} to join`} spellCheck={false} onChange={(e) => setWork(setEntryChoice(work, block.id, index, { path: e.target.value }))} />
              <datalist id={`${id}-keys`}>
                {itemFieldOptions(items[0]).map((o) => (
                  <option key={o} value={o} />
                ))}
              </datalist>
            </Label>
            <Label className="small cd-entry-join flex-col items-stretch gap-1">
              Separator
              <Input type="text" className="lc-join h-7 text-xs" value={item.join} aria-label={`Separator for ${label}`} spellCheck={false} onChange={(e) => setItem({ ...item, join: e.target.value })} />
            </Label>
          </>
        )}
      </div>
      {rows && (
        <RowsControls
          label={label}
          rows={rows}
          items={items}
          typed={typed}
          setTyped={setTyped}
          onChange={(next) => setItem(next)}
        />
      )}
      {rows && (
        <p className="small muted cd-sample text-muted-foreground">
          Shows the first {Math.min(items.length, rows.max ?? DEFAULT_ROWS_MAX)} of {items.length} {items.length === 1 ? "item" : "items"}; Save as HTML keeps all of them.
        </p>
      )}
      {f.list && !rows && (
        <p className="cd-sample">
          <RefSample tool={work} call={call} state={state} path={f.path} list={f.list} format={f.format} />
        </p>
      )}
      {filtered && (
        <div className="cd-entry-filter">
          <Label className="check small lc-filter flex items-center gap-2 text-muted-foreground">
            <Checkbox
              checked={!!filtered.where}
              onCheckedChange={(checked) => {
                const field = itemFieldOptions(items[0])[0] ?? "";
                const withWhere = { ...filtered, where: { field, op: "eq" as const, value: { fixed: "" } } };
                const { where: _dropped, ...without } = filtered;
                void _dropped;
                setItem(checked === true ? withWhere : without);
              }}
            />
            <span>Only where…</span>
          </Label>
          {filtered.where && <WhereEditor ctx={{ tool: work, callId: call.id, items: items.slice(0, 1) }} where={filtered.where} label={`${label} filter`} onChange={(w) => setItem({ ...filtered, where: w })} />}
        </div>
      )}
    </div>
  );
}

/** Columns of the Table choice: one checkbox per key found in the sample items, a way to type another path, and the row cap. */
function RowsControls({ label, rows, items, typed, setTyped, onChange }: { label: string; rows: RowsChoice; items: unknown[]; typed: string; setTyped: (v: string) => void; onChange: (r: RowsChoice) => void }) {
  const options = rowColumnOptions(items);
  const chosen = new Set(rows.columns.map((c) => c.path));
  const extra = rows.columns.filter((c) => !options.includes(c.path)).map((c) => c.path);
  const make = (path: string) => columnFor(items, path);
  const toggle = (path: string, on: boolean) => {
    if (on) return onChange({ ...rows, columns: [...rows.columns, make(path)] });
    if (rows.columns.length <= 1) return;
    onChange({ ...rows, columns: rows.columns.filter((c) => c.path !== path) });
  };
  const addTyped = () => {
    const path = typed.trim();
    if (!path || chosen.has(path)) return setTyped("");
    onChange({ ...rows, columns: [...rows.columns, make(path.startsWith("$") ? path : `$.${path}`)] });
    setTyped("");
  };
  return (
    <fieldset className="cd-entry-columns">
      <legend className="small text-muted-foreground">Columns</legend>
      <div className="cd-entry-chips">
        {[...options, ...extra].map((o) => (
          <Label key={o} className="check small cd-entry-chip flex items-center gap-1.5">
            <Checkbox checked={chosen.has(o)} disabled={chosen.has(o) && rows.columns.length <= 1} onCheckedChange={(checked) => toggle(o, checked === true)} aria-label={`Column ${o} of ${label}`} />
            <span className="mono">{o === "$" ? "Value" : o.replace(/^\$\./, "")}</span>
          </Label>
        ))}
      </div>
      <div className="cd-entry-row">
        <Label className="small cd-entry-key flex-col items-stretch gap-1">
          Another column
          <Input type="text" className="mono h-7 text-xs" value={typed} placeholder="$.name" aria-label={`Type a column path for ${label}`} spellCheck={false} onChange={(e) => setTyped(e.target.value)} onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), addTyped())} />
        </Label>
        <Button type="button" variant="secondary" size="xs" className="secondary" disabled={!typed.trim()} onClick={addTyped}>
          Add
        </Button>
        <Label className="small cd-entry-max flex-col items-stretch gap-1">
          Rows shown
          <Input type="number" className="h-7 text-xs" min={1} max={100} value={rows.max ?? DEFAULT_ROWS_MAX} aria-label={`Rows shown for ${label}`} onChange={(e) => onChange({ ...rows, max: Math.min(100, Math.max(1, Math.floor(Number(e.target.value)) || DEFAULT_ROWS_MAX)) })} />
        </Label>
      </div>
    </fieldset>
  );
}
