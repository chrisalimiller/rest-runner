import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { takePick } from "../../lib/rowSelection";
import { readRows } from "../../lib/sheet/readRows";
import { shownText } from "../../lib/sheet/sheetSecrets";
import { appendTable, replaceRows, type RowTable } from "../../lib/sheet/sheet";
import { editSheet, openSheet, sheetState } from "../../lib/sheet/sheetStore";
import { Modal } from "../shell/Modal";

interface Options {
  requestId: string;
  /** Takes a file that is dropped inside this element. */
  drop: React.RefObject<HTMLElement | null>;
  /** False while something else is on screen. */
  active: boolean;
  /** Why this item cannot have rows, or null. */
  refused: string | null;
  onRows: () => void;
}

/** What reading a file said, to show with the rows. */
export interface FileNote {
  text: string;
  /** Nothing was changed. */
  failed: boolean;
}

const rowsText = (count: number) => `${count.toLocaleString("en-US")} ${count === 1 ? "row" : "rows"}`;
const holdsFile = (e: DragEvent) => !!e.dataTransfer?.types.includes("Files");
const inDialog = () => document.querySelector('[aria-modal="true"]') !== null;

/** Rows from a CSV that is dropped or chosen. The file itself is only read. A request that has rows asks what to do with them. */
export function useRowFile({ requestId, drop, active, refused, onRows }: Options) {
  const [asking, setAsking] = useState<{ requestId: string; table: RowTable; warnings: string[]; here: number } | null>(null);
  const [notes, setNotes] = useState<{ requestId: string; list: FileNote[] }>({ requestId, list: [] });
  const [reading, setReading] = useState<string | null>(null);
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const say = (list: FileNote[]) => setNotes({ requestId, list: list.map((n) => ({ ...n, text: shownText(n.text) })) });

  const put = (table: RowTable, warnings: string[], how: "replace" | "add") => {
    setAsking(null);
    const problem = editSheet(requestId, (now) => (how === "add" ? appendTable(now, table) : replaceRows(now, table)));
    say(problem ? [{ text: problem, failed: true }] : warnings.map((text) => ({ text, failed: false })));
    if (!problem) onRows();
  };

  const take = async (file: File) => {
    if (refused) return say([{ text: refused, failed: true }]);
    const isLatest = takePick(`rows:${requestId}`);
    setReading(shownText(file.name));
    say([]);
    const read = await readRows(file);
    // The rows here may still have to be read, and a file must never take their place without a question.
    const here = read.ok && isLatest() ? await openSheet(requestId).catch((e) => `The saved rows could not be read: ${e instanceof Error ? e.message : String(e)}`) : null;
    if (!isLatest()) return;
    setReading(null);
    if (!read.ok) return say([{ text: read.reason, failed: true }]);
    if (typeof here === "string") return say([{ text: here, failed: true }]);
    const { table, warnings } = read;
    if (!table.rows.length) return say([{ text: `${file.name} has no rows. Its first line must be the names of the columns.`, failed: true }]);
    const state = sheetState(requestId);
    const count = state.at === "open" ? state.sheet.order.length : 0;
    if (count) setAsking({ requestId, table, warnings, here: count });
    else put(table, warnings, "replace");
  };
  const takeRef = useRef(take);
  takeRef.current = take;

  useEffect(() => {
    if (!active) return;
    const inside = (e: DragEvent) => !!drop.current && e.target instanceof Node && drop.current.contains(e.target);
    const onOver = (e: DragEvent) => {
      if (!holdsFile(e) || inDialog()) return;
      const here = inside(e);
      setOver(here);
      if (!here) return;
      e.preventDefault();
      e.dataTransfer!.dropEffect = "copy";
    };
    const onLeave = (e: DragEvent) => !e.relatedTarget && setOver(false);
    const onDrop = (e: DragEvent) => {
      setOver(false);
      const file = e.dataTransfer?.files[0];
      if (!file || inDialog() || !inside(e)) return;
      e.preventDefault();
      void takeRef.current(file);
    };
    window.addEventListener("dragover", onOver);
    window.addEventListener("dragleave", onLeave);
    window.addEventListener("drop", onDrop);
    return () => {
      setOver(false);
      window.removeEventListener("dragover", onOver);
      window.removeEventListener("dragleave", onLeave);
      window.removeEventListener("drop", onDrop);
    };
  }, [active, drop]);

  const name = shownText(asking?.table.source?.fileName ?? "The file");
  const view = (
    <>
      <input
        ref={input}
        type="file"
        className="rs-file"
        accept=".csv,.tsv,.txt,text/csv"
        aria-label="CSV file with rows"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) void take(file);
        }}
      />
      {over && (
        <div className="rs-drop" aria-hidden>
          <span>Drop a CSV to add its rows</span>
        </div>
      )}
      {asking && asking.requestId === requestId && (
        <Modal label={`Rows from ${name}`} onClose={() => setAsking(null)} className="small-modal">
          <div className="dialog-body">
            <h3>Rows from {name}</h3>
            <p>
              The file has {rowsText(asking.table.rows.length)}. This request has {rowsText(asking.here)} already. Undo takes back either choice.
            </p>
            <div className="dialog-actions">
              <Button variant="secondary" size="sm" onClick={() => setAsking(null)}>
                Cancel
              </Button>
              <Button variant="secondary" size="sm" onClick={() => put(asking.table, asking.warnings, "replace")}>
                Replace the {rowsText(asking.here)}
              </Button>
              <Button variant="secondary" size="sm" autoFocus onClick={() => put(asking.table, asking.warnings, "add")}>
                Add below
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </>
  );
  return { view, take: (file: File) => void take(file), choose: () => input.current?.click(), reading, notes: notes.requestId === requestId ? notes.list : [], clearNotes: () => say([]) };
}

export type RowFile = ReturnType<typeof useRowFile>;
