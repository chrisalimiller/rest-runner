import { memo, useDeferredValue, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Slider } from "@/components/ui/slider";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import type { CsvData } from "../lib/csv";
import { dropdownOptions, filterRows, hasFilters, isContiguous, NO_FILTERS, rangeIndices, selectionSpan, type LastRunFilter, type RowFilters, type RowStatus } from "../lib/rowSelection";

interface Props {
  csv: CsvData;
  /** 0-based indices of the rows that will run. */
  selected: ReadonlySet<number>;
  onChange: (next: Set<number>) => void;
  /** What the last saved run did with each row. Rows missing from it have not been run. */
  statuses: ReadonlyMap<number, RowStatus>;
  /** Whether there is a saved run to compare with, so the last-run column and shortcuts make sense. */
  hasHistory: boolean;
  disabled?: boolean;
}

/** Height of one body row in px (kept in step with `.row-picker-table` in styles.css) and the height of the scroll box. */
const ROW_H = 30;
const VIEWPORT_H = 320;
/** Extra rows drawn above and below the visible ones so scrolling does not show gaps. */
const OVERSCAN = 12;

const STATUS_TEXT: Record<RowStatus | "none", string> = { passed: "Passed", failed: "Failed", none: "Not run" };

/** The CSV as a table with a checkbox per row, column filters and shortcuts, to choose which rows a bulk run sends. */
export const RowPicker = memo(function RowPicker({ csv, selected, onChange, statuses, hasHistory, disabled }: Props) {
  const [filters, setFilters] = useState<RowFilters>(NO_FILTERS);
  /** Text being typed in a range box, so it can be empty or half-typed without the box snapping back. */
  const [draft, setDraft] = useState<{ field: "lo" | "hi"; text: string } | null>(null);
  /** Where the slider sits while nothing is selected. */
  const [lastSpan, setLastSpan] = useState({ lo: 1, hi: csv.rows.length });

  const dropdowns = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const h of csv.headers) {
      const opts = dropdownOptions(csv.rows, h);
      if (opts) map.set(h, opts);
    }
    return map;
  }, [csv]);
  const exact = useMemo(() => new Set(dropdowns.keys()), [dropdowns]);

  // Filtering 15,000 rows on every keystroke would make typing lag, so the table catches up a moment after the box.
  const deferredFilters = useDeferredValue(filters);
  const [scrollTop, setScrollTop] = useState(0);
  const visible = useMemo(() => filterRows(csv.rows, deferredFilters, exact, statuses), [csv.rows, deferredFilters, exact, statuses]);
  const visibleSelected = useMemo(() => visible.reduce((n, i) => (selected.has(i) ? n + 1 : n), 0), [visible, selected]);
  const allVisible = visible.length > 0 && visibleSelected === visible.length;
  const hiddenSelected = selected.size - visibleSelected;
  const total = csv.rows.length;

  // Only the rows in (or near) the scroll box are drawn; spacer rows stand in for the rest so the scrollbar is the full length.
  const first = Math.max(0, Math.floor(scrollTop / ROW_H) - OVERSCAN);
  const last = Math.min(visible.length, Math.ceil((scrollTop + VIEWPORT_H) / ROW_H) + OVERSCAN);
  const columnCount = csv.headers.length + 2 + (hasHistory ? 1 : 0);

  const setColumn = (h: string, v: string) => setFilters((f) => ({ ...f, columns: { ...f.columns, [h]: v } }));
  const toggle = (i: number) => {
    const next = new Set(selected);
    if (next.has(i)) next.delete(i);
    else next.add(i);
    onChange(next);
  };
  const toggleAll = () => {
    const next = new Set(selected);
    for (const i of visible) {
      if (allVisible) next.delete(i);
      else next.add(i);
    }
    onChange(next);
  };
  const pick = (indices: number[]) => onChange(new Set(indices));
  // The slider is a view of the selection: its ends are the first and last selected rows, so checking boxes moves it.
  const span = selectionSpan(selected);
  const lo = span?.lo ?? Math.min(lastSpan.lo, total);
  const hi = span?.hi ?? Math.min(lastSpan.hi, total);
  const contiguous = isContiguous(selected);
  const setSpan = (nextLo: number, nextHi: number) => {
    const a = Math.min(Math.max(1, nextLo), total);
    const b = Math.max(Math.min(total, nextHi), a);
    setLastSpan({ lo: a, hi: b });
    pick(rangeIndices(String(a), String(b), total));
  };
  const frac = (n: number) => (total > 1 ? (n - 1) / (total - 1) : 0);
  void frac;
  const typed = (field: "lo" | "hi", text: string) => {
    setDraft({ field, text });
    const n = Math.round(Number(text));
    if (text.trim() === "" || !Number.isFinite(n)) return;
    if (field === "lo") setSpan(n, Math.max(n, hi));
    else setSpan(Math.min(n, lo), n);
  };
  const boxValue = (field: "lo" | "hi") => (draft?.field === field ? draft.text : String(field === "lo" ? lo : hi));
  const notRun = csv.rows.map((_, i) => i).filter((i) => !statuses.has(i));
  const failedRows = csv.rows.map((_, i) => i).filter((i) => statuses.get(i) === "failed");
  const passedCount = [...statuses.values()].filter((s) => s === "passed").length;

  return (
    <div className="row-picker">
      {hasHistory && (
        <div className="row-picker-tools">
          <span className="muted">
            Last run: {passedCount} passed, {failedRows.length} failed, {notRun.length} not run
          </span>
          <Button type="button" variant="secondary" size="sm" disabled={disabled || notRun.length === 0} onClick={() => pick(notRun)}>
            Select rows not yet run
          </Button>
          <Button type="button" variant="secondary" size="sm" disabled={disabled || failedRows.length === 0} onClick={() => pick(failedRows)}>
            Select failed rows
          </Button>
        </div>
      )}

      <div className="row-picker-tools">
        <span className="muted">Select by row number</span>
        <div className="rp-range flex items-center gap-2">
          <Input
            type="number"
            className="rp-box h-7 w-16 text-center text-xs tabular-nums"
            min={1}
            max={total}
            aria-label="From row"
            value={boxValue("lo")}
            disabled={disabled}
            onChange={(e) => typed("lo", e.target.value)}
            onBlur={() => setDraft(null)}
          />
          <div className={cn("rp-dual flex w-36 items-center px-1", !span && "off opacity-50")}>
            <Slider
              min={1}
              max={Math.max(1, total)}
              step={1}
              value={[lo, hi]}
              disabled={disabled || total <= 1}
              aria-label="Row range"
              onValueChange={([nextLo, nextHi]) => {
                if (nextLo !== undefined && nextHi !== undefined) setSpan(nextLo, nextHi);
              }}
            />
          </div>
          <Input
            type="number"
            className="rp-box h-7 w-16 text-center text-xs tabular-nums"
            min={1}
            max={total}
            aria-label="To row"
            value={boxValue("hi")}
            disabled={disabled}
            onChange={(e) => typed("hi", e.target.value)}
            onBlur={() => setDraft(null)}
          />
        </div>
        <span className="row-picker-spacer" />
        {!contiguous && <span className="muted">Rows {lo} to {hi} contain gaps; moving the slider replaces the selection</span>}
        <Button type="button" variant="secondary" size="sm" disabled={disabled || selected.size === 0} onClick={() => onChange(new Set())}>
          Clear selection
        </Button>
      </div>

      <div className="row-picker-scroll overflow-auto rounded-md border border-border" style={{ maxHeight: VIEWPORT_H }} onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}>
        <Table className="results row-picker-table [&_td]:py-0" style={{ minWidth: 84 + csv.headers.length * 150 + (hasHistory ? 110 : 0) }}>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead className="rp-check w-9">
                <Checkbox
                  aria-label="Select all visible rows"
                  checked={allVisible ? true : visibleSelected > 0 ? "indeterminate" : false}
                  disabled={disabled || visible.length === 0}
                  onCheckedChange={toggleAll}
                />
              </TableHead>
              <TableHead className="rp-num">#</TableHead>
              {csv.headers.map((h) => (
                <TableHead key={h}>{h}</TableHead>
              ))}
              {hasHistory && <TableHead className="rp-last">last run</TableHead>}
            </TableRow>
            <TableRow className="rp-filters hover:bg-transparent">
              <TableHead className="rp-check" />
              <TableHead className="rp-num" />
              {csv.headers.map((h) => {
                const opts = dropdowns.get(h);
                return (
                  <TableHead key={h}>
                    {opts ? (
                      <Select
                        value={filters.columns[h] ? filters.columns[h] : "__all__"}
                        onValueChange={(v) => setColumn(h, v === "__all__" || v === "__empty__" ? "" : v)}
                      >
                        <SelectTrigger aria-label={`Filter ${h}`} size="sm" className="h-6 w-full px-1.5 text-xs">
                          <SelectValue placeholder="All" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="__all__">All</SelectItem>
                          {opts.map((o) => (
                            <SelectItem key={o === "" ? "__empty__" : o} value={o === "" ? "__empty__" : o}>
                              {o === "" ? "(empty)" : o}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    ) : (
                      <Input
                        type="text"
                        aria-label={`Filter ${h}`}
                        placeholder="Contains…"
                        value={filters.columns[h] ?? ""}
                        onChange={(e) => setColumn(h, e.target.value)}
                        className="h-6 text-xs"
                      />
                    )}
                  </TableHead>
                );
              })}
              {hasHistory && (
                <TableHead className="rp-last">
                  <Select
                    value={filters.last === "" ? "__all__" : filters.last}
                    onValueChange={(v) => setFilters((f) => ({ ...f, last: (v === "__all__" ? "" : v) as LastRunFilter }))}
                  >
                    <SelectTrigger aria-label="Filter last run" size="sm" className="h-6 w-full px-1.5 text-xs">
                      <SelectValue placeholder="All" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="__all__">All</SelectItem>
                      <SelectItem value="passed">Passed</SelectItem>
                      <SelectItem value="failed">Failed</SelectItem>
                      <SelectItem value="none">Not run</SelectItem>
                    </SelectContent>
                  </Select>
                </TableHead>
              )}
            </TableRow>
          </TableHeader>
          <TableBody>
            {first > 0 && (
              <TableRow aria-hidden="true" className="rp-spacer hover:bg-transparent" style={{ height: first * ROW_H }}>
                <TableCell colSpan={columnCount} className="p-0" />
              </TableRow>
            )}
            {visible.slice(first, last).map((i) => {
              const status = statuses.get(i) ?? "none";
              const on = selected.has(i);
              return (
                <TableRow key={i} className={cn(on && "rp-on")} data-state={on ? "selected" : undefined} onClick={() => !disabled && toggle(i)}>
                  <TableCell className="rp-check" onClick={(e) => e.stopPropagation()}>
                    <Checkbox aria-label={`Select row ${i + 1}`} checked={on} disabled={disabled} onCheckedChange={() => toggle(i)} />
                  </TableCell>
                  <TableCell className="rp-num tabular-nums">{i + 1}</TableCell>
                  {csv.headers.map((h) => (
                    <TableCell key={h} className="font-mono text-xs">{csv.rows[i][h]}</TableCell>
                  ))}
                  {hasHistory && <TableCell className={`rp-last status-${status}`}>{STATUS_TEXT[status]}</TableCell>}
                </TableRow>
              );
            })}
            {last < visible.length && (
              <TableRow aria-hidden="true" className="rp-spacer hover:bg-transparent" style={{ height: (visible.length - last) * ROW_H }}>
                <TableCell colSpan={columnCount} className="p-0" />
              </TableRow>
            )}
          </TableBody>
        </Table>
        {visible.length === 0 && (
          <p className="muted small rp-empty">
            No rows match these filters.{" "}
            <Button type="button" variant="link" size="xs" className="link-btn" onClick={() => setFilters(NO_FILTERS)}>
              Clear filters
            </Button>
          </p>
        )}
      </div>

      <div className="row-picker-tools">
        <span>
          <strong>{selected.size}</strong> of {total} rows selected
        </span>
        <span className="muted">
          Showing {visible.length} of {total}
        </span>
        {hiddenSelected > 0 && <span className="warning">{hiddenSelected} selected {hiddenSelected === 1 ? "row is" : "rows are"} hidden by filters and will still run</span>}
        {hasFilters(filters) && (
          <Button type="button" variant="link" size="xs" className="link-btn" onClick={() => setFilters(NO_FILTERS)}>
            Clear filters
          </Button>
        )}
      </div>
    </div>
  );
});
