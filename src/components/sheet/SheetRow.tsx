import { memo } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cellDisplay } from "../../lib/capture";
import { statusClass } from "../../lib/format";
import { isEdited, verdictOf, type RowResult } from "../../lib/sheet/results";
import { cellOf, type RowId, type Sheet, type SheetRow as Row } from "../../lib/sheet/sheet";
import { ChevronDownIcon, ChevronRightIcon } from "../shell/Icons";
import { CellEditor, type Editing, type Leave } from "./CellEditor";
import { sticky, type GridColumn } from "./columns";

/** The place of the row's cells in the grid: the names of the columns are row 1, and your own row is row 2. */
export const FIRST_ROW = 3;

interface Props {
  gridId: string;
  sheet: Sheet;
  row: Row;
  /** From 1, in the order of the sheet. */
  number: number;
  place: number;
  top: number;
  columns: readonly GridColumn[];
  cells: number;
  result: RowResult | undefined;
  /** The active cell, or -1. */
  active: number;
  /** The selected cells, from and to, or -1. */
  from: number;
  to: number;
  picked: boolean;
  open: boolean;
  editing: Editing | null;
  onEdited: (text: string | null, leave: Leave) => void;
  mask: (text: string) => string;
}

export function statusOf(result: Pick<RowResult, "status">): string {
  const code = Number(result.status);
  return Number.isNaN(code) ? "bad" : statusClass(code);
}

function content(column: GridColumn, at: number, { row, sheet, result, mask }: Pick<Props, "row" | "sheet" | "result" | "mask">) {
  switch (column.kind) {
    case "cell": {
      const cell = cellOf(row, at);
      return typeof cell === "string" ? mask(cell.length > 400 ? cell.slice(0, 400) : cell) : <span className="rs-lacking">Type it again</span>;
    }
    case "status":
      return result && (
        <Badge
          variant={statusOf(result) === "ok" ? "success" : statusOf(result) === "warn" ? "warning" : "destructive"}
          className={`status ${statusOf(result)} px-1.5 py-0 font-mono text-[10px]`}
        >
          {result.status}
        </Badge>
      );
    case "ms":
      return result && `${result.ms.toLocaleString("en-US")} ms`;
    case "pick": {
      const cell = result?.cells[column.column.ruleId];
      if (!cell) return null;
      const { text, tone } = cellDisplay(cell);
      return <span className={`cap-${tone}`}>{mask(text)}</span>;
    }
    case "check":
      return (
        result && (
          <>
            <span className={result.failed ? "rs-failed" : "rs-passed"}>{mask(verdictOf(result))}</span>
            {isEdited(result, sheet, row) && <span className="rs-edited"> · changed since it was sent</span>}
          </>
        )
      );
  }
}

/** One row. It draws again only when something in it changed. */
export const SheetRow = memo(
  function SheetRow(props: Props) {
    const { gridId, row, number, place, top, columns, cells, result, active, from, to, picked, open, editing, onEdited } = props;
    return (
      <div
        role="row"
        aria-rowindex={place + FIRST_ROW}
        aria-selected={picked || from >= 0}
        className={`rs-row${result?.failed ? " failed" : ""}${picked ? " picked" : ""}${open ? " open" : ""}${editing ? " editing" : ""}`}
        style={{ top }}
        data-row={row.id}
      >
        <div role="rowheader" aria-colindex={1} className="rs-num" aria-label={`Row ${number}${result?.failed ? ", failed" : ""}${open ? ", open" : ""}${picked ? ", selected" : ""}`}>
          <Button type="button" variant="ghost" size="icon-xs" tabIndex={-1} className="rs-toggle size-5 p-0" data-toggle="" aria-expanded={open} aria-label={`${open ? "Close" : "Open"} row ${number}`} title={open ? "Close (Space on a result)" : "Show what was sent and the answer"}>
            {open ? <ChevronDownIcon size={11} /> : <ChevronRightIcon size={11} />}
          </Button>
          <span>{number}</span>
        </div>
        {columns.map((column, i) => (
          <div
            key={column.key}
            id={active === i ? `${gridId}-active` : undefined}
            role="gridcell"
            aria-colindex={i + 2}
            aria-selected={i >= from && i <= to}
            data-col={i}
            className={`rs-cell rs-${column.kind}${sticky(i, cells)}${column.kind === "cell" && column.used ? " used" : ""}${active === i ? " active" : ""}${i >= from && i <= to ? " in" : ""}`}
          >
            {editing && active === i ? <CellEditor editing={editing} label={`${column.label}, row ${number}`} onDone={onEdited} /> : content(column, i, props)}
          </div>
        ))}
      </div>
    );
  },
  (a, b) => {
    for (const key of Object.keys(a) as (keyof Props)[]) {
      // Another row or a setting changed. What this row shows of the sheet are its own cells and the columns.
      if (key === "sheet" ? a.sheet.columns !== b.sheet.columns : !Object.is(a[key], b[key])) return false;
    }
    return true;
  },
);

/** For the answer of a row, by the id of the row. */
export const panelId = (gridId: string, row: RowId | "own") => `${gridId}-panel-${row}`;
