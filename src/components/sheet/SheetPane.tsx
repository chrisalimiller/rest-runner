import { AlertCircle, ChevronDown, Redo2, Undo2, X } from "lucide-react";
import { useDeferredValue, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { BatchOptions } from "../../lib/batch";
import { classifyPlaceholders } from "../../lib/batchContext";
import { captureColumns, checkCaptureLabel, compileCaptureRules, displayLabels, evaluateCaptures, MAX_CAPTURE_RULES, newCaptureRule, parseSample, type CaptureRule } from "../../lib/capture";
import { put } from "../../lib/csv";
import { guardFor, guardStyle, type Environment } from "../../lib/environments";
import { formatDateTime, formatMs } from "../../lib/format";
import { usableSecrets } from "../../lib/redactStorage";
import { requestPlaceholders } from "../../lib/request";
import { durationOf, statusLabel, type RunEntry } from "../../lib/run";
import { listRuns, getRun } from "../../lib/runStore";
import { csvItem } from "../../lib/runs/jobs/csv";
import { stop } from "../../lib/runs/registry";
import { startRun } from "../../lib/runs/startRun";
import { saveTextFile } from "../../lib/saveFile";
import type { ScriptExportInput } from "../../lib/scriptExport";
import { maskSecrets, SECRET_MASK, storedSecrets } from "../../lib/secrets";
import { hasFilters, NO_FILTERS, type LastRunFilter } from "../../lib/rowSelection";
import { pickFromResults, resultsOf, rowAnswer, type RowResult } from "../../lib/sheet/results";
import { addColumn, addRows, cellOf, columnNameProblem, deleteColumn, deleteRows, emptySheet, renameColumn, rowOf, setColumnSaved, sizeNote, textOf, withColumns, withheldRows, type RowId, type Sheet } from "../../lib/sheet/sheet";
import { toCsv } from "../../lib/sheet/sheetFile";
import { blockedText, sheetRun, type Which } from "../../lib/sheet/sheetRun";
import { editSheet, openSheet, redoSheet, saveAgain, setSheetSettings, undoSheet, type SheetState } from "../../lib/sheet/sheetStore";
import { failedToOpen, firstColumns, loadLastResults, optionsText, ownOverrides, sheetViews, type SheetView } from "../../lib/sheet/sheetView";
import { fewValues, filterIds, nextShown, sortIds, type RowSort, type Shown } from "../../lib/sheet/view";
import { shownNames, shownText } from "../../lib/sheet/sheetSecrets";
import type { Vars } from "../../lib/template";
import type { RequestDef, SendOutcome } from "../../lib/types";
import { CallDetail } from "../CallDetail";
import type { CaptureSample } from "../CaptureEditor";
import { useCertificates } from "../CertificatesDialog";
import { ValuePicker } from "../picker/ValuePicker";
import type { PickedValue } from "../picker/jsonText";
import { WithPlaceholders } from "../request/RequestEditor";
import { SendButton } from "../request/SendButton";
import { ScriptExportPanel } from "../ScriptExportPanel";
import { ConfirmProductionDialog, preventRepeatedButtonActivation } from "../shell/ConfirmProductionDialog";
import { OverflowMenu, type MenuItem } from "../shell/OverflowMenu";
import { useItemState } from "../useItemState";
import { useRun } from "../useRuns";
import { CHECK_WIDTH, PICK_WIDTH, STATUS_WIDTH, TIME_WIDTH, widthFor, type GridColumn } from "./columns";
import { OptionsDialog } from "./OptionsDialog";
import { OwnPanel, RowPanel, type Picks } from "./RowPanel";
import { SheetGrid, type GridHandle } from "./SheetGrid";
import type { RowFile } from "./useRowFile";
import { maskWith, useMask, useResults, useRowHeight, useSheetState } from "./useSheet";
import "./sheet.css";

interface Props {
  def: RequestDef;
  environment: Environment | null;
  envVars: Vars;
  /** Variables set by request scripts on earlier sends. */
  scriptVars: Vars;
  /** False while another page is open. */
  onScreen: boolean;
  /** Why this item cannot have rows, with a way to where they can be. */
  refused: { reason: string; label: string; go: () => void } | null;
  crumb: ReactNode;
  file: RowFile;
  /** The answer to your own row. */
  own: { outcome: SendOutcome | null; sending: boolean; send: () => void };
  onEditRequest: () => void;
  onShowResponse: () => void;
  onOpenRun: (id: string) => void;
  /** Rows, columns or your own values were changed, or rows are being sent: the tab holds work. */
  onWork: () => void;
  notify: (text: string) => void;
}

const OPEN_LATER = new Set<RowId>();
const many = (count: number, one = "row") => `${count.toLocaleString("en-US")} ${one}${count === 1 ? "" : "s"}`;
const count = (n: number) => n.toLocaleString("en-US");
/** The second click of a double click sends nothing. */
const once = (go: () => void) => (e: React.MouseEvent) => void (e.detail < 2 && go());

/** A request with rows: each row sends the request once with its own values. */
export function SheetPane(props: Props) {
  const { def, crumb, refused, file } = props;
  const state = useSheetState(def.id);
  useEffect(() => {
    if (state.at === "stored") void openSheet(def.id).catch(() => {});
  }, [state.at, def.id]);

  if (state.at === "open" || (state.at === "none" && !refused)) return <Rows key={def.id} {...props} state={state} />;
  return (
    <main className="rs" aria-label="Rows">
      {crumb}
      <div className="rs-state" role={state.at === "failed" ? "alert" : "status"}>
        {state.at === "failed" ? (
          <>
            <Alert variant="destructive" className="rs-problem max-w-md py-2 text-xs">
              <AlertCircle className="size-3.5" />
              <AlertDescription>{state.reason}</AlertDescription>
            </Alert>
            <p className="muted">Nothing was changed or deleted.</p>
            <Button variant="secondary" size="sm" onClick={() => void openSheet(def.id).catch(() => {})}>
              Try again
            </Button>
          </>
        ) : state.at === "none" ? (
          <>
            <p>{refused!.reason}</p>
            <Button variant="secondary" size="sm" onClick={refused!.go}>
              {refused!.label}
            </Button>
          </>
        ) : (
          <p className="muted">Reading {state.rows ? many(state.rows) : "the rows"}…</p>
        )}
        <Button variant="link" size="xs" className="link-btn h-auto p-0" onClick={props.onEditRequest}>
          Edit request
        </Button>
      </div>
      {file.view}
    </main>
  );
}

function Rows({ def, environment, envVars, scriptVars, onScreen, crumb, file, own, onEditRequest, onShowResponse, onOpenRun, onWork, notify, state }: Props & { state: Extract<SheetState, { at: "open" | "none" }> }) {
  const id = def.id;
  const view = useItemState(sheetViews, id);
  const show = (change: Partial<SheetView> | ((now: SheetView) => Partial<SheetView>)) => sheetViews.set(id, change);
  const results = useResults(id);
  const run = useRun("csv", csvItem(id));
  const running = !!run?.running;
  const known = useMask();
  const mask = useMemo(() => maskWith(known, def), [known, def]);
  const rowHeight = useRowHeight();
  const certificates = useCertificates();
  const grid = useRef<GridHandle>(null);
  const [picked, setPicked] = useState<ReadonlySet<RowId>>(() => new Set());
  const [said, setSaid] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [restoreError, setRestoreError] = useState(false);
  const [restoreAttempt, setRestoreAttempt] = useState(0);
  const [dialog, setDialog] = useState<"options" | "script" | { row: RunEntry } | null>(null);
  const [typing, setTyping] = useState(false);

  const shownFirst = useRef({ stored: state.at === "open" ? state.sheet : null, own: view.own });
  useEffect(() => {
    const first = shownFirst.current;
    if (running || view.own !== first.own || (state.at === "open" ? state.sheet : null) !== first.stored) onWork();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [running, view.own, state]);

  // ---- The rows ---------------------------------------------------------------------
  const given = useMemo<Vars>(() => ({ ...envVars, ...scriptVars }), [envVars, scriptVars]);
  const asked = useMemo(() => firstColumns(def, given), [def, given]);
  const stored = state.at === "open" ? state.sheet : null;
  const nothing = useMemo(() => emptySheet(id, { concurrency: 5, delayMs: 0, httpErrorsFail: true, stopOnFailure: false }), [id]);
  const sheet: Sheet = stored ?? nothing;
  useEffect(() => { setSaid(""); }, [id, stored?.sheetId, !!stored]);
  const real = sheet.columns.length > 0;
  const total = sheet.order.length;
  const edit = (change: (now: Sheet) => Sheet): boolean => {
    const reason = editSheet(id, change);
    setProblem(reason);
    return reason === null;
  };

  const placeholders = useMemo(() => new Set(requestPlaceholders(def)), [def]);
  const { missing } = useMemo(() => classifyPlaceholders(def, sheet.columns.map((c) => c.name), envVars, scriptVars), [def, sheet.columns, envVars, scriptVars]);
  /** Every name on screen that is not typed into goes through this. */
  const labelOf = useMemo(() => {
    const names = real ? sheet.columns.map((c) => c.name) : asked;
    // `known` changes with the secrets.
    const shown = new Map(shownNames(names).map((label, i) => [names[i], label]));
    return (name: string) => shown.get(name) ?? shownNames([name])[0];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [real, sheet.columns, asked, known]);
  const picks = useMemo(() => captureColumns(compileCaptureRules(sheet.captures)), [sheet.captures]);
  /** They only grow, so that no column moves while a person types in one. */
  const widest = useRef(new Map<string, number>());
  const enough = Math.min(total, 100);
  const columns = useMemo<GridColumn[]>(() => {
    const wide = (name: string, at: number) => {
      let chars = widest.current.get(name) ?? 0;
      for (const row of sheet.order.slice(0, 100)) chars = Math.max(chars, textOf(cellOf(rowOf(sheet, row)!, at)).length);
      widest.current.set(name, chars);
      return widthFor(labelOf(name), chars);
    };
    const named = real ? sheet.columns : asked.map((name) => ({ name, saved: true }));
    const labels = shownNames(displayLabels(picks));
    return [
      ...named.map(({ name, saved }, i): GridColumn => ({ kind: "cell", key: `cell:${name}`, name, label: labelOf(name), saved, used: placeholders.has(name), width: wide(name, i) })),
      { kind: "status", key: "status", name: "Status", label: "Status", width: STATUS_WIDTH },
      { kind: "ms", key: "ms", name: "Time", label: "Time", width: TIME_WIDTH },
      ...picks.map((column, i): GridColumn => ({ kind: "pick", key: `pick:${column.ruleId}`, name: labels[i], label: labels[i], width: PICK_WIDTH, column })),
      { kind: "check", key: "check", name: "check", label: sheet.options.httpErrorsFail ? "Check: status below 400" : "Check: any answer", width: CHECK_WIDTH },
    ];
    // The widths look at the first rows only when there are more of them.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [real, sheet.columns, asked, labelOf, picks, placeholders, sheet.options.httpErrorsFail, enough]);
  const cells = real ? sheet.columns.length : asked.length;

  // ---- What is shown of them ----------------------------------------------------------
  const { filters, filtered, sort } = view;
  const few = useMemo(() => new Map(filtered.map((name) => [name, fewValues(sheet, sheet.columns.findIndex((c) => c.name === name))])), [filtered, sheet]);
  const exact = new Set(filtered.filter((name) => few.get(name)));
  const byResults = filters.last !== "" || (sort !== null && typeof sort.column !== "number");
  const by = !hasFilters(filters) && !sort ? "" : JSON.stringify([filters, sort, byResults ? view.seenRun : "", view.again]);
  const wanted = useDeferredValue(by);
  const choose = () => sortIds(sheet, filterIds(sheet, filters, exact, resultsOf(id)), sort, resultsOf(id));
  const lastShown = useRef<Shown | null>(null);
  const shown = nextShown(lastShown.current, sheet, by === "" ? "" : wanted, choose);
  lastShown.current = shown;
  const { ids } = shown;

  const counts = useMemo(() => {
    let passed = 0;
    const failed: RowId[] = [];
    for (const row of sheet.order) {
      const result = results.get(row);
      if (result?.failed) failed.push(row);
      else if (result) passed++;
    }
    return { passed, failed, sent: passed + failed.length };
  }, [sheet.order, results]);
  const open = useMemo(() => (view.opened.size || view.failedOpen.size ? new Set([...view.opened, ...view.failedOpen]) : OPEN_LATER), [view.opened, view.failedOpen]);
  const failedClosed = counts.failed.filter((row) => !open.has(row)).length;
  const setOpen = (row: RowId | "own", isOpen: boolean) => {
    if (row === "own") return show({ ownOpen: isOpen });
    show(({ opened, failedOpen }) => {
      const others = (set: ReadonlySet<RowId>) => new Set([...set].filter((other) => other !== row));
      return { opened: isOpen ? new Set([...opened, row]) : others(opened), failedOpen: others(failedOpen) };
    });
  };

  // ---- Sending ------------------------------------------------------------------------
  const withheld = useMemo(() => withheldRows(sheet), [sheet]);
  const held = new Set(withheld);
  const lacking = withheld.length
    ? blockedText([
        { id: withheld[0], number: sheet.order.indexOf(withheld[0]) + 1, columns: sheet.columns.filter((_, i) => typeof cellOf(rowOf(sheet, withheld[0])!, i) !== "string").map((c) => labelOf(c.name)) },
        ...withheld.slice(1).map((row) => ({ id: row, number: 0, columns: [] })),
      ])
    : null;
  const sendable = total - withheld.length;
  const failedReady = counts.failed.filter((row) => !held.has(row)).length;
  const [ask, setAsk] = useState<{ env: Environment | null; def: RequestDef; envName: string; what: string; run: () => void } | null>(null);
  const sameTarget = ask && onScreen && ask.env === environment && ask.def === def;
  useEffect(() => {
    if (ask && !sameTarget) setAsk(null);
  }, [ask, sameTarget]);

  const send = (which: Which) => {
    if (running || !stored || def.url.trim() === "") return;
    const { job, rows } = sheetRun(stored, which, resultsOf(id), { def, env: environment, scriptVars });
    if (!job) return setProblem(blockedText(rows.blocked.map((row) => ({ ...row, columns: row.columns.map(labelOf) }))) ?? "There is no row to send.");
    setProblem(null);
    const what = `Send ${which === "failed" ? `${count(rows.ids.length)} failed ${rows.ids.length === 1 ? "row" : "rows"}` : many(rows.ids.length)}`;
    startRun(job, {
      ask: { env: environment, what, show: (q) => setAsk(q && { env: environment, def, envName: q.envName, what, run: q.confirm }) },
      onStarted: () => setSaid(`Sending ${many(rows.ids.length)}.`),
      onBusy: () => setProblem("Rows of this request are being sent already."),
    });
  };
  /** A row that is sent from its answer stays open, also when it passes now. */
  const sendRow = (row: RowId) => {
    show(({ opened, failedOpen }) => (failedOpen.has(row) ? { opened: new Set([...opened, row]), failedOpen: new Set([...failedOpen].filter((other) => other !== row)) } : {}));
    send([row]);
  };

  // The end of a run opens the first failed rows. While a person types in a cell that waits.
  const endedRows = useMemo(() => new Set<number>(stored?.order), [stored?.order]);
  const ended = run && !run.running && !run.removed && stored && run.view.sheetId === stored.sheetId && run.view.rowIds?.some((row) => endedRows.has(row)) ? run : null;
  const afterRun = (runId: string, tookMs: number | null) => {
    const now = resultsOf(id);
    show(({ failedOpen }) => ({ seenRun: runId, tookMs, failedOpen: failedToOpen(ids.length === total ? ids : sheet.order, now, failedOpen, runId) }));
  };
  useEffect(() => {
    if (!ended || typing || view.seenRun === ended.id) return;
    const { startedAt, finishedAt, end } = ended.view;
    afterRun(ended.id, finishedAt ? finishedAt - startedAt : null);
    const failed = ended.view.results.filter((r) => r.failed).length;
    const done = ended.view.results.length;
    setSaid(`${end === "cancelled" ? "Stopped. " : end === "stopped-on-failure" ? "Stopped at a failure. " : ""}${count(done - failed)} of ${many(done)} passed.`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ended, typing, view.seenRun]);
  useEffect(() => {
    setRestoreError(false);
    if (!stored || !total || run) return;
    let live = true;
    void loadLastResults(id, total, sheet.sheetId, () => { if (live) setRestoreError(true); }).then((newest) => live && newest && sheetViews.get(id).seenRun === null && afterRun(newest.runId, newest.tookMs));
    return () => void (live = false);
    // Once for a sheet instance, when its rows are there.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, !stored, sheet.sheetId, total === 0, restoreAttempt]);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => setNow(Date.now()), 150);
    return () => clearInterval(timer);
  }, [running]);

  // ---- Columns from the answers ---------------------------------------------------------
  const secrets = usableSecrets([...(run?.view.secrets ?? []), ...storedSecrets()]);
  const ruleFor = (path: string) => sheet.captures.find((r) => r.path.trim() === path);
  const addRule = (rule: CaptureRule) => {
    // A run of this session adds it itself, once it is saved. Older ones are saved already.
    const mine = run && !run.removed ? run : undefined;
    if (mine && !mine.view.rules.some((r) => r.id === rule.id)) mine.view.addColumn(rule);
    void pickFromResults(id, rule, mine?.id).catch((e) => setProblem(`The column could not be filled from the saved answers: ${e instanceof Error ? e.message : String(e)}`));
  };
  const pickValue = ({ path, suggestedName }: PickedValue) => {
    const known = ruleFor(path);
    const rule: CaptureRule = { ...(known ?? view.removed.find((r) => r.path === path) ?? { ...newCaptureRule(), path }), label: suggestedName };
    setProblem(setSheetSettings(id, { captures: known ? sheet.captures.map((r) => (r === known ? rule : r)) : [...sheet.captures, rule] }));
    if (!known) addRule(rule);
  };
  const forPicks: Picks = {
    add: pickValue,
    blocked: (path) => {
      if (path.includes(SECRET_MASK) || maskSecrets(path, secrets) !== path) return "A name on the way to this value is a secret, so it cannot be a column.";
      if (picks.some((c) => c.path === path)) return "This is already a column.";
      return !ruleFor(path) && sheet.captures.length >= MAX_CAPTURE_RULES ? `There are ${MAX_CAPTURE_RULES} columns, which is the most.` : null;
    },
    named: (path) => {
      const label = ruleFor(path)?.label;
      return label !== undefined && checkCaptureLabel(label) === null ? label.trim() : undefined;
    },
  };
  const removePick = (ruleId: string) => {
    show(({ removed }) => ({ removed: [...removed, ...sheet.captures.filter((r) => r.id === ruleId)], ...(sort?.column === `pick:${ruleId}` ? { sort: null } : {}) }));
    setSheetSettings(id, { captures: sheet.captures.filter((r) => r.id !== ruleId) });
  };
  const changeSettings = (options: BatchOptions, captures: CaptureRule[]) => {
    const old = new Map(sheet.captures.map((r) => [r.id, r]));
    // A rule with another path reads another value, so it may not keep the values of the old one.
    const next = captures.map((r) => (old.has(r.id) && old.get(r.id)!.path !== r.path ? { ...r, id: newCaptureRule().id } : r));
    setProblem(setSheetSettings(id, { options, captures: next }));
    for (const rule of next) if (!old.has(rule.id) && compileCaptureRules([rule]).length) addRule(rule);
    setDialog(null);
  };
  const loadSample = async (): Promise<CaptureSample> => {
    for (const row of ids) {
      const result = resultsOf(id).get(row);
      if (!result || Number.isNaN(Number(result.status))) continue;
      const answer = await rowAnswer(result);
      const sample = answer?.outcome.ok ? parseSample(answer.outcome.response) : null;
      if (sample?.ok) return { ...sample, from: `The answer to row ${sheet.order.indexOf(row) + 1}.` };
      if (result.index > 200) break;
    }
    if (own.outcome?.ok) {
      const sample = parseSample(own.outcome.response);
      if (sample.ok) return { ...sample, from: "The answer to your own row." };
    }
    for (const { id: runId } of (await listRuns()).filter((r) => r.requestId === id).slice(0, 3)) {
      const saved = await getRun(runId);
      for (const entry of saved?.entries ?? []) {
        const sample = entry.outcome.ok ? parseSample(entry.outcome.response) : null;
        if (sample?.ok) return { ...sample, from: `Row ${entry.index + 1} of the run saved ${formatDateTime(saved!.startedAt)}.` };
      }
    }
    return { ok: false, reason: "There is no JSON answer for this request yet. Type the path, or send a row first." };
  };

  // ---- Your own row ----------------------------------------------------------------------
  const ownShown = useMemo<Vars>(() => ({ ...given, ...ownOverrides(view.own, real ? sheet.columns.map((c) => c.name) : asked) }), [given, view.own, real, sheet.columns, asked]);
  const ownResult = useMemo<RowResult | null>(() => {
    const { outcome } = own;
    if (!outcome) return null;
    const failed = !outcome.ok || (sheet.options.httpErrorsFail && outcome.response.status >= 400);
    const found = evaluateCaptures(compileCaptureRules(sheet.captures), outcome.ok ? outcome.response : null, secrets);
    return {
      rowId: 0 as RowId,
      runId: "",
      index: 0,
      failed,
      status: statusLabel(outcome, !outcome.ok ? outcome.sent : undefined),
      ms: durationOf(outcome),
      sentAt: outcome.sentAt,
      ...(failed ? { why: outcome.ok ? "Expected a status below 400" : outcome.error } : {}),
      vars: {},
      cells: Object.fromEntries(picks.map((c, i) => [c.ruleId, found[i]])),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [own.outcome, sheet.captures, sheet.options.httpErrorsFail, picks]);

  // ---- Columns ------------------------------------------------------------------------------
  /** A sort by the place of a column is wrong once the places change. */
  const placesChange = () => typeof sort?.column === "number" && show({ sort: null });
  const rename = (at: number, name: string) => {
    const old = sheet.columns[at]?.name;
    const next = name.trim();
    if (old === undefined || next === old) return;
    const why = columnNameProblem(sheet, at, name, labelOf(next));
    if (why) return setProblem(why);
    if (!edit((s) => renameColumn(s, at, name))) return;
    show(({ filters: f, filtered: list, own: values }) => {
      const move = <T,>(from: Record<string, T>) => Object.fromEntries(Object.entries(from).map(([k, v]) => [k === old ? next : k, v]));
      return { filters: { ...f, columns: move(f.columns) }, filtered: list.map((n) => (n === old ? next : n)), own: move({ ...values }) };
    });
  };
  const menuOf = (column: GridColumn, at: number, startRename: () => void): MenuItem[] => {
    if (column.kind === "check") return [];
    const by: RowSort["column"] = column.kind === "cell" ? at : column.kind === "pick" ? column.key : column.kind;
    const sorts: MenuItem[] = [
      { label: "Sort up", title: "Smallest first, or A to Z", disabled: total === 0, onSelect: () => show({ sort: { column: by, down: false } }) },
      { label: "Sort down", title: "Largest first, or Z to A", disabled: total === 0, onSelect: () => show({ sort: { column: by, down: true } }) },
      ...(sort?.column === by ? [{ label: "Clear the sort", onSelect: () => show({ sort: null }) }] : []),
    ];
    if (column.kind === "pick")
      return [...sorts, { label: "Change columns…", separated: true, onSelect: () => setDialog("options") }, { label: "Remove column", danger: true, onSelect: () => removePick(column.column.ruleId) }];
    if (column.kind !== "cell") return sorts;
    const insert = (to: number) => {
      const added = edit((s) => addColumn(s.columns.length ? s : withColumns(s, asked), "", to));
      if (added) placesChange();
    };
    const add: MenuItem[] = [
      { label: "Insert column before", separated: true, onSelect: () => insert(at) },
      { label: "Insert column after", onSelect: () => insert(at + 1) },
    ];
    if (!real) return add;
    return [
      ...sorts,
      { label: "Filter…", onSelect: () => (show({ filtered: filtered.includes(column.name) ? filtered : [...filtered, column.name] }), setFocusFilter(column.name)) },
      { label: "Rename…", hint: "F2", separated: true, onSelect: startRename },
      ...add.map((item) => ({ ...item, separated: false })),
      column.saved
        ? { label: "Do not save its values", title: "They stay in memory until the app closes, and are left out of exports", onSelect: () => void edit((s) => setColumnSaved(s, at, false)) }
        : { label: "Save its values", onSelect: () => void edit((s) => setColumnSaved(s, at, true)) },
      {
        label: "Delete column",
        danger: true,
        separated: true,
        onSelect: () => {
          if (!edit((s) => deleteColumn(s, at))) return;
          placesChange();
          show(({ filters: f, filtered: list }) => ({ filtered: list.filter((n) => n !== column.name), filters: { ...f, columns: Object.fromEntries(Object.entries(f.columns).filter(([n]) => n !== column.name)) } }));
          setSaid(`Deleted the column ${column.label}. Undo brings it back.`);
        },
      },
    ];
  };
  const [focusFilter, setFocusFilter] = useState<string | null>(null);

  // ---- Files ---------------------------------------------------------------------------------
  const base = shownText(sheet.source?.fileName ?? (def.name || "rows")).replace(/\.\w+$/, "").replace(/[^\p{L}\p{N}_-]+/gu, "-") || "rows";
  const exportCsv = async (name: string, rows: readonly RowId[] | undefined, withResults: boolean) => {
    try {
      const { text, leftOut } = toCsv(sheet, rows, withResults ? { results: resultsOf(id), columns: picks } : undefined);
      const saved = await saveTextFile(`${base}-${name}.csv`, text, "CSV", "csv");
      if (saved.saved) notify(`${saved.path ? `Saved to ${saved.path}` : "The CSV was downloaded"}.${leftOut.length ? ` ${leftOut.join(", ")} ${leftOut.length === 1 ? "is" : "are"} left out: secret and unsaved values stay in the app.` : ""}`);
    } catch (e) {
      setProblem(`The CSV could not be saved: ${e instanceof Error ? e.message : String(e)}`);
    }
  };
  const newestRun = run?.view.savedRunId ?? (running ? null : [...results.values()].reduce<RowResult | null>((a, b) => (!a || b.sentAt > a.sentAt ? b : a), null)?.runId ?? null);
  const exports: MenuItem[] = [
    { label: "Rows…", title: "The rows as they are now, as a CSV", disabled: total === 0, onSelect: () => void exportCsv("rows", undefined, false) },
    ...(by ? [{ label: `The ${many(ids.length)} shown…`, onSelect: () => void exportCsv("shown", ids, false) }] : []),
    { label: "Results…", title: "The rows with what came back, as a CSV", disabled: counts.sent === 0, onSelect: () => void exportCsv("results", undefined, true) },
    { label: "Failed rows…", title: "Only the failed rows, to fix and drop here again", disabled: counts.failed.length === 0, onSelect: () => void exportCsv("failed", counts.failed, false) },
    { label: "Script…", title: "A Python or Bash script that sends the rows without this app", separated: true, onSelect: () => setDialog("script") },
    { label: "Run report…", title: "The last run in full, with its HTML and CSV reports", disabled: !newestRun, onSelect: () => newestRun && onOpenRun(newestRun) },
  ];
  const script = useMemo<ScriptExportInput>(
    () => ({ def, options: sheet.options, defaults: given, envName: environment?.name, csvName: `${base}-rows.csv`, certificates }),
    [def, sheet.options, given, environment?.name, base, certificates],
  );

  // ---- The words above and below ----------------------------------------------------------------
  const guard = guardFor(environment);
  const last = filters.last;
  const showing = last === "failed" ? "failed rows" : last === "passed" ? "passed rows" : last === "none" ? "rows not sent" : by ? `${count(ids.length)} of ${count(total)} rows` : "all rows";
  const setLast = (value: LastRunFilter) => show({ filters: { ...filters, last: value } });
  const shows: MenuItem[] = [
    { label: "All rows", checked: !by, onSelect: () => show({ filters: NO_FILTERS, filtered: [], sort: null }) },
    { label: `Failed rows (${count(counts.failed.length)})`, checked: last === "failed", onSelect: () => setLast("failed") },
    { label: `Passed rows (${count(counts.passed)})`, checked: last === "passed", onSelect: () => setLast("passed") },
    { label: `Rows not sent (${count(total - counts.sent)})`, checked: last === "none", onSelect: () => setLast("none") },
    { label: "Open all failed rows", separated: true, disabled: failedClosed === 0, onSelect: () => show(({ opened }) => ({ opened: new Set([...opened, ...counts.failed]) })) },
    { label: "Close all rows", disabled: open.size === 0, onSelect: () => show({ opened: new Set(), failedOpen: new Set() }) },
  ];
  const live = running ? run!.view : null;
  const liveFailed = live ? live.results.reduce((n, r) => n + (r.failed ? 1 : 0), 0) : 0;
  const bar = live ? { ok: live.results.length - liveFailed, bad: liveFailed, of: live.total } : { ok: counts.passed, bad: counts.failed.length, of: total };
  const took = live ? Math.max(0, now - live.startedAt) : view.tookMs;
  const pickedRows = picked.size ? ids.filter((row) => picked.has(row)) : [];
  const pickedReady = pickedRows.filter((row) => !held.has(row)).length;
  const shownReady = ids.length < total ? ids.reduce((n, row) => n + Number(!held.has(row)), 0) : sendable;
  const runEnv = ended?.view.environment;
  const otherEnv = runEnv && counts.sent > 0 && runEnv.environmentDetails && runEnv.environmentDetails.id !== (environment?.id ?? null) ? runEnv.environmentName || "no environment" : null;
  const waits = running ? "Wait until the rows that are being sent are done." : def.url.trim() === "" ? "Enter a URL first." : null;
  const selectionWaits = waits ?? (pickedReady === 0 ? lacking : null);
  const shownWaits = waits ?? (shownReady === 0 ? lacking : null);
  const rowVars = (row: RowId) => (): Vars => {
    const vars: Vars = { ...given };
    sheet.columns.forEach((c, i) => put(vars, c.name, textOf(cellOf(rowOf(sheet, row)!, i))));
    return vars;
  };
  const sendRowWaits = (row: RowId) => waits ?? (held.has(row) ? "A value of this row was not saved. Type it again first." : null);
  const note = sizeNote(total);

  return (
    <main className="rs" aria-label="Rows" onKeyDown={preventRepeatedButtonActivation}>
      <div className="rs-top">
        {crumb}
        <span className="rs-edit-request">
          <span className="muted">Params, auth, headers and scripts</span>{" "}
          <Button type="button" variant="link" size="xs" className="link-btn h-auto p-0" onClick={onEditRequest}>
            Edit request
          </Button>
        </span>
      </div>
      <div className="rs-line">
        <div className="rs-url" title="Choose Edit request to change this">
          <span className={`method m-${def.method.toLowerCase()}`}>{def.method}</span>
          <span className="rs-url-text mono">{def.url ? <WithPlaceholders text={mask(def.url)} vars={{ ...given, ...Object.fromEntries(sheet.columns.map((c) => [c.name, ""])) }} /> : <span className="muted">No URL yet</span>}</span>
        </div>
        <SendButton
          sending={running}
          cancelLabel="Stop"
          cancelTitle="Stop sending rows"
          label={`Send ${total === 0 ? "rows" : many(sendable)}${guard ? ` to ${environment?.name ?? ""}` : ""}`}
          warn={missing.length > 0 && total > 0}
          guarded={!!guard}
          style={guardStyle(guard) as React.CSSProperties | undefined}
          disabled={sendable === 0 || def.url.trim() === ""}
          title={total === 0 ? "Add a row first" : lacking ? lacking : `Sends the request once for each row`}
          onSend={once(() => send("all"))}
          onCancel={() => run && stop(run.id)}
        />
      </div>

      <div className="rs-tools" role="group" aria-label="Rows">
        {pickedRows.length > 0 ? (
          <>
            <strong>{many(pickedRows.length)} selected</strong>
            <Button type="button" variant="link" size="xs" className="link-btn h-auto p-0" aria-disabled={selectionWaits !== null} title={selectionWaits ?? undefined} onClick={once(() => selectionWaits === null && send(pickedRows))}>
              Send {many(pickedReady)}
            </Button>
            <Button type="button" variant="link" size="xs" className="link-btn h-auto p-0" onClick={() => (edit((s) => addRows(s, pickedRows.map(() => []), pickedRows[0])), grid.current?.focus())}>
              Insert {many(pickedRows.length)} above
            </Button>
            <Button
              type="button"
              variant="link"
              size="xs"
              className="link-btn danger h-auto p-0 text-destructive"
              onClick={() => {
                if (!edit((s) => deleteRows(s, pickedRows))) return;
                setPicked(new Set());
                setSaid(`Deleted ${many(pickedRows.length)}. Undo brings them back.`);
                grid.current?.focus();
              }}
            >
              Delete {many(pickedRows.length)}
            </Button>
            <Button type="button" variant="link" size="xs" className="link-btn h-auto p-0" onClick={() => (setPicked(new Set()), grid.current?.focus())}>
              Clear
            </Button>
          </>
        ) : (
          <>
            <strong className="rs-count">
              {live ? `${count(live.results.length)} of ${many(live.total)} sent` : counts.sent ? `${count(counts.passed)} of ${count(total)} passed` : total ? many(total) : "No rows yet"}
            </strong>
            {!live && counts.sent > 0 && counts.sent < total && <span className="muted">{count(total - counts.sent)} not sent</span>}
            {(live || counts.sent > 0) && (
              <>
                <div className="rs-bar" role="progressbar" aria-label="Rows sent" aria-valuemin={0} aria-valuemax={bar.of} aria-valuenow={bar.ok + bar.bad} aria-valuetext={`${count(bar.ok)} passed, ${count(bar.bad)} failed, of ${count(bar.of)}`}>
                  <span className="rs-bar-ok" style={{ width: `${(bar.ok / Math.max(1, bar.of)) * 100}%` }} />
                  <span className="rs-bar-bad" style={{ width: `${(bar.bad / Math.max(1, bar.of)) * 100}%` }} />
                </div>
                {took !== null && <span className="rs-took mono">{formatMs(took)}</span>}
              </>
            )}
            {live && liveFailed > 0 && <span className="rs-failed">{count(liveFailed)} failed</span>}
            {otherEnv && !live && <span className="muted rs-env">sent to {otherEnv}</span>}
            {!live && failedReady > 0 && (
              <Button type="button" variant="link" size="xs" className="link-btn rs-again h-auto p-0" aria-disabled={waits !== null} title={waits ?? "Sends the failed rows with the request and the values as they are now"} onClick={once(() => waits === null && send("failed"))}>
                Send {count(failedReady)} failed {failedReady === 1 ? "row" : "rows"} again
              </Button>
            )}
            {!live && counts.failed.length > view.failedOpen.size && failedClosed > 0 && (
              <Button type="button" variant="link" size="xs" className="link-btn h-auto p-0" onClick={() => show(({ opened }) => ({ opened: new Set([...opened, ...counts.failed]) }))}>
                Open all {count(counts.failed.length)}
              </Button>
            )}
            {!live && by && ids.length > 0 && ids.length < total && (
              <Button type="button" variant="link" size="xs" className="link-btn h-auto p-0" aria-disabled={shownWaits !== null} title={shownWaits ?? undefined} onClick={once(() => shownWaits === null && send(ids))}>
                {shownReady === ids.length ? `Send the ${many(shownReady)} shown` : `Send ${many(shownReady)}`}
              </Button>
            )}
          </>
        )}
        <div className="rs-toolbar-actions">
          <div className="rs-undo-group" role="group" aria-label="Edit history">
            <Button type="button" variant="ghost" size="icon-xs" className="rs-tools-icon shrink-0" aria-label="Undo" title="Undo (Ctrl Z)" disabled={state.at !== "open" || !state.canUndo} onClick={() => undoSheet(id)}>
              <Undo2 className="size-3.5" />
            </Button>
            <Button type="button" variant="ghost" size="icon-xs" className="rs-tools-icon shrink-0" aria-label="Redo" title="Redo (Ctrl Y)" disabled={state.at !== "open" || !state.canRedo} onClick={() => redoSheet(id)}>
              <Redo2 className="size-3.5" />
            </Button>
          </div>
          <span className="rs-toolbar-sep" aria-hidden="true" />
          <OverflowMenu items={shows} label={`Show: ${showing}`} disabled={total === 0} triggerClass="rs-menu-button w-auto shrink-0" trigger={<>Show: {showing} <ChevronDown className="size-3 opacity-70" /></>} />
          <OverflowMenu items={exports} label="Export" triggerClass="rs-menu-button w-auto shrink-0" trigger={<>Export <ChevronDown className="size-3 opacity-70" /></>} />
        </div>
      </div>

      {(filtered.length > 0 || sort) && (
        <div className="rs-filters" role="group" aria-label="Filters">
          {filtered.map((name) => {
            const values = few.get(name);
            const set = (value: string) => show(({ filters: f }) => ({ filters: { ...f, columns: { ...f.columns, [name]: value } } }));
            return (
              <span key={name} className="rs-filter flex items-center gap-1.5">
                <span className="mono">{labelOf(name)}</span>
                {values ? (
                  <Select value={(filters.columns[name] ?? "") || "__any__"} onValueChange={(v) => set(v === "__any__" ? "" : v)}>
                    <SelectTrigger size="sm" className="h-6 min-w-[100px] text-xs" aria-label={`Filter ${labelOf(name)}`}>
                      <SelectValue placeholder="any value" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="__any__">any value</SelectItem>
                      {values.filter((v) => v !== "").map((v) => (
                        <SelectItem key={v} value={v}>
                          {mask(v)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                ) : (
                  <Input
                    aria-label={`Filter ${labelOf(name)}`}
                    value={filters.columns[name] ?? ""}
                    autoFocus={focusFilter === name}
                    className="h-6 w-36 text-xs"
                    type="text"
                    placeholder="contains…"
                    onChange={(e) => set(e.target.value)}
                  />
                )}
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  className="size-5"
                  aria-label={`Remove the filter on ${labelOf(name)}`}
                  onClick={() => {
                    show(({ filters: f, filtered: list }) => ({ filtered: list.filter((n) => n !== name), filters: { ...f, columns: Object.fromEntries(Object.entries(f.columns).filter(([n]) => n !== name)) } }));
                    grid.current?.focus();
                  }}
                >
                  <X className="size-3" />
                </Button>
              </span>
            );
          })}
          <Button type="button" variant="link" size="xs" className="link-btn h-auto p-0" title="Looks at every row again. Rows do not leave or move while you type in them." onClick={() => show(({ again }) => ({ again: again + 1 }))}>
            Apply again
          </Button>
        </div>
      )}

      <Notices>
        {restoreError && <Notice alert action={{ label: "Try again", go: () => setRestoreAttempt((n) => n + 1) }}>Saved results could not be read.</Notice>}
        {state.at === "open" && state.saveError && (
          <Notice alert action={{ label: "Try again", go: () => saveAgain(id) }}>
            {state.saveError}
          </Notice>
        )}
        {problem && (
          <Notice alert onClose={() => setProblem(null)}>
            {problem}
          </Notice>
        )}
        {file.reading && <Notice>Reading {file.reading}…</Notice>}
        {file.notes.map((n) => (
          <Notice key={n.text} alert={n.failed} onClose={file.clearNotes}>
            {n.text}
          </Notice>
        ))}
        {lacking && <Notice>{lacking} {withheld.length === 1 ? "It is" : "They are"} not sent until then. Secret and unsaved values are not kept after a restart.</Notice>}
        {total > 0 && missing.length > 0 && (
          <Notice action={{ label: missing.length === 1 ? "Add the column" : "Add the columns", go: () => void edit((s) => withColumns(s, missing)) }}>
            No column or variable gives a value for {missing.map((name) => `{{${labelOf(name)}}}`).join(", ")}. {missing.length === 1 ? "It is" : "They are"} sent as written.
          </Notice>
        )}
        {total > 0 && placeholders.size === 0 && <Notice>The request has no {"{{placeholders}}"}, so every row sends the same request.</Notice>}
        {note && <Notice>{note}</Notice>}
        {ended?.view.runError && <Notice alert>The run ended early because of an unexpected error: {ended.view.runError}. Results up to then were kept.</Notice>}
        {run?.view.saveError && <Notice alert>{run.view.saveError}</Notice>}
      </Notices>

      <SheetGrid
        ref={grid}
        requestId={id}
        label={`Rows of ${def.name || "Untitled request"}`}
        sheet={sheet}
        columns={columns}
        cells={cells}
        asked={asked}
        ids={ids}
        inOrder={by === ""}
        results={results}
        open={open}
        picked={picked}
        onPicked={setPicked}
        sort={sort}
        own={{
          shown: ownShown,
          emptied: (name) => ownShown[name] === "" && !!given[name],
          result: ownResult,
          sending: own.sending,
          open: view.ownOpen,
          panel: () => (
            <OwnPanel def={def} vars={() => ownShown} outcome={own.outcome} picks={forPicks} mask={mask} waits={own.sending ? "It is being sent." : def.url.trim() === "" ? "Enter a URL first." : null} onSend={own.send} onClose={() => (show({ ownOpen: false }), grid.current?.focus())} onDetails={onShowResponse} />
          ),
        }}
        rowHeight={rowHeight}
        mask={mask}
        panelOf={(row, number) => (
          <RowPanel
            def={def}
            vars={rowVars(row)}
            number={number}
            result={results.get(row)}
            picks={forPicks}
            mask={mask}
            waits={sendRowWaits(row)}
            onSend={() => sendRow(row)}
            onClose={() => (setOpen(row, false), grid.current?.focus())}
            onDetails={(entry) => setDialog({ row: entry })}
          />
        )}
        menuOf={menuOf}
        edit={edit}
        onRename={rename}
        onToggle={setOpen}
        onEditing={setTyping}
        onUndo={(again) => setSaid((again ? redoSheet(id) : undoSheet(id)) ? (again ? "Done again." : "Undone.") : again ? "There is nothing to do again." : "There is nothing to undo.")}
        onFile={file.take}
        onChooseFile={file.choose}
        say={setSaid}
      />

      <footer className="rs-foot">
        <span>{optionsText(sheet.options)}</span>
        <Button type="button" variant="link" size="xs" className="link-btn h-auto p-0" onClick={() => setDialog("options")} aria-label="Change how rows are sent">
          Change
        </Button>
        <span className="rs-gap" />
        <span className="rs-keys muted">Enter edits a cell · Esc, then Tab leaves the rows</span>
      </footer>
      <div className="visually-hidden" role="status">
        {said}
      </div>

      {file.view}
      {dialog === "options" && <OptionsDialog options={sheet.options} captures={sheet.captures} loadSample={loadSample} onDone={changeSettings} onClose={() => setDialog(null)} />}
      {dialog === "script" && (
        <Dialog open onOpenChange={(open) => !open && setDialog(null)}>
          <DialogContent className="rs-script max-w-2xl sm:max-w-2xl border-border bg-popover p-5">
            <DialogHeader>
              <DialogTitle>Send the rows with a script</DialogTitle>
            </DialogHeader>
            <ScriptExportPanel input={script} />
            <DialogFooter>
              <Button variant="secondary" size="sm" onClick={() => setDialog(null)}>
                Close
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
      {dialog && typeof dialog === "object" && (
        <Dialog open onOpenChange={(open) => !open && setDialog(null)}>
          <DialogContent className="rs-detail max-w-3xl sm:max-w-3xl border-border bg-popover p-5">
            <DialogHeader>
              <DialogTitle>{`Row ${dialog.row.index + 1}`}</DialogTitle>
            </DialogHeader>
            <CallDetail entry={dialog.row} answer={(response) => <ValuePicker answer={response} use={{ use: "column", add: forPicks.add }} mask={mask} blocked={forPicks.blocked} named={forPicks.named} />} />
            <DialogFooter>
              <Button variant="secondary" size="sm" onClick={() => setDialog(null)}>
                Close
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
      {sameTarget && ask && (
        <ConfirmProductionDialog
          envName={ask.envName}
          what={ask.what}
          targetName={def.name.trim() || "Untitled request"}
          onCancel={() => setAsk(null)}
          onConfirm={() => {
            setAsk(null);
            ask.run();
          }}
        />
      )}
    </main>
  );
}

const Notices = ({ children }: { children: ReactNode }) => <div className="rs-notices">{children}</div>;

export function Notice({ children, alert, action, onClose }: { children: ReactNode; alert?: boolean; action?: { label: string; go: () => void }; onClose?: () => void }) {
  return (
    <Alert variant={alert ? "destructive" : "default"} className={`rs-notice flex items-center gap-2 py-1.5 text-xs${alert ? " bad" : ""}`} role={alert ? "alert" : undefined}>
      <AlertCircle className="size-3.5 shrink-0" />
      <AlertDescription className="flex-1 text-xs">{children}</AlertDescription>
      {action && (
        <Button type="button" variant="link" size="xs" className="link-btn h-auto shrink-0 p-0" onClick={action.go}>
          {action.label}
        </Button>
      )}
      {onClose && (
        <Button type="button" variant="ghost" size="icon-xs" className="size-5 shrink-0" aria-label="Dismiss" title="Dismiss" onClick={onClose}>
          <X className="size-3" />
        </Button>
      )}
    </Alert>
  );
}
