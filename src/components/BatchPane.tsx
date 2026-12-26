import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { buildRerunInput, DEFAULT_BATCH_OPTIONS, batchProgress, rerunDisabledReason, rerunLabel, runBatch, type BatchEnd, type BatchItemResult, type BatchOptions } from "../lib/batch";
import { RunnerMark } from "./shell/RunnerMark";
import { cellDisplay, checkCaptureLabel, cleanCaptureRules, compileCaptureRules, displayLabels, evaluateCaptures, loadRequestCaptures, MAX_CAPTURE_RULES, newCaptureRule, parseSample, saveRequestCaptures, type CaptureCell, type CaptureRule } from "../lib/capture";
import { usableSecrets } from "../lib/redactStorage";
import { currentMasker, maskSecrets, storedSecrets } from "../lib/secrets";
import { CaptureEditor, type CaptureSample } from "./CaptureEditor";
import { checkCsvFile, parseCsv, type CsvData } from "../lib/csv";
import { csvIdentity } from "../lib/csvIdentity";
import { statusClass, formatDateTime } from "../lib/format";
import { sendRequest } from "../lib/http";
import { newId } from "../lib/ids";
import { buildRun, entryNotes, statusLabel, withCaptureColumn, type RunEntry } from "../lib/run";
import { getRun, listRuns, saveRun } from "../lib/runStore";
import { urlLabel, urlValueColumns } from "../lib/runUrl";
import { latestOnly, loadSelection, marksFor, marksKey, matchingRuns, rowStatuses, saveSelection, selectionChangeNotice, type Marks } from "../lib/rowSelection";
import { prepareRequest } from "../lib/request";
import { classifyPlaceholders, retryContext } from "../lib/batchContext";
import { settleBatch } from "../lib/batchRun";
import { requestScriptRunner } from "../lib/requestScripts";
import type { ScriptExportInput } from "../lib/scriptExport";
import { isPlainObject, load, save } from "../lib/storage";
import type { Vars } from "../lib/template";
import type { RequestDef } from "../lib/types";
import { useCertificates } from "./CertificatesDialog";
import { CallDetail } from "./CallDetail";
import { ValuePicker } from "./picker/ValuePicker";
import type { PickedValue } from "./picker/jsonText";
import { PresetField } from "./PresetField";
import { ConfirmProductionDialog } from "./shell/ConfirmProductionDialog";
import { RainbowText } from "./RainbowText";
import { RowPicker } from "./RowPicker";
import { UrlCell } from "./RunExplorer";
import { ScriptExportPanel } from "./ScriptExportPanel";
import type { Environment } from "../lib/environments";
import { captureRunEnvironment, type RunEnvironment } from "../lib/runEnvironment";
import { RunEnvironmentLabel } from "./RunEnvironmentLabel";
import { ArrowRightIcon } from "./shell/Icons";
import "./batchCaptures.css";

interface Props {
  def: RequestDef;
  envVars: Vars;
  /** Variables set by request scripts on earlier sends. Each row's scripts start with a copy. */
  scriptVars?: Vars;
  environment: Environment | null;
  /** Called when a run is about to start: the name of a production environment to confirm, or null to go ahead. */
  confirmProduction?: () => string | null;
  onRunningChange: (running: boolean) => void;
  onColumnsChange?: (columns: readonly string[]) => void;
  /** True while a run is going or its results are on screen: the request column gives way to them. */
  onWideChange?: (wide: boolean) => void;
  onRunSaved: (id: string) => void;
  onOpenRun: (id: string) => void;
}

interface LoadedFile {
  name: string;
  data: CsvData;
  id: string;
}

type Filter = "all" | "failed";

interface RunSnapshot {
  def: RequestDef;
  options: BatchOptions;
  rules: CaptureRule[];
  file: { name: string; id: string; columns: string[] };
  environment: RunEnvironment;
}

interface RunPlan extends Omit<RunSnapshot, "environment"> {
  rows: Vars[];
  indices?: number[];
  rerunOf?: string;
  missing: string[];
}

const OPTIONS_KEY = "rest-runner.batch-options";
const FLUSH_MS = 150;
const PAGE_SIZE = 500;
const RUNS_FOR_STATUS = 5;

function describeEnd(end: BatchEnd): string {
  if (end === "cancelled") return "Stopped";
  if (end === "stopped-on-failure") return "Stopped after a failure";
  return "Finished";
}

function formatElapsed(ms: number): string {
  const s = ms / 1000;
  return s < 60 ? `${s.toFixed(1)} s` : `${Math.floor(s / 60)} m ${Math.round(s % 60)} s`;
}

const NO_VARS: Vars = {};

export function BatchPane({ def, envVars, scriptVars = NO_VARS, environment, confirmProduction, onRunningChange, onColumnsChange, onWideChange, onRunSaved, onOpenRun }: Props) {
  const [file, setFile] = useState<LoadedFile | null>(null);
  const [selected, setSelectedRows] = useState<Set<number>>(new Set());
  const [fileChanged, setFileChanged] = useState(false);
  const [marks, setMarks] = useState<Marks | null>(null);
  const [takePick] = useState(latestOnly);
  const [fileError, setFileError] = useState<string | null>(null);
  const [options, setOptions] = useState<BatchOptions>(() => ({ ...DEFAULT_BATCH_OPTIONS, ...load(OPTIONS_KEY, {}, isPlainObject) }));
  const [results, setResults] = useState<BatchItemResult[]>([]);
  const [running, setRunning] = useState(false);
  const [runEnvironment, setRunEnvironment] = useState<RunEnvironment>();
  const envName = environment?.name;
  const [end, setEnd] = useState<BatchEnd | null>(null);
  const [startedAt, setStartedAt] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const [setupCollapsed, setSetupCollapsed] = useState(false);
  const [showPreview, setShowPreview] = useState(false);
  const [showExport, setShowExport] = useState(false);
  const [filter, setFilter] = useState<Filter>("all");
  const [selectedCall, setSelected] = useState<number | null>(null);
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [savedRunId, setSavedRunId] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [runError, setRunError] = useState<string | null>(null);
  /** Rows sent by the current run: all CSV rows, or just the failed ones in a re-run. */
  const [total, setTotal] = useState(0);
  const snapshotRef = useRef<RunSnapshot | null>(null);
  /** Values to read from each response of the next run. Remembered per request. */
  const [captureRules, setCaptureRules] = useState<CaptureRule[]>(() => loadRequestCaptures(def.id));
  const abortRef = useRef<AbortController | null>(null);
  const bufferRef = useRef<BatchItemResult[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);
  /** The saved run's id and all its answers. Column updates queue behind the initial save. */
  const savedRunRef = useRef<{ id: string; results: BatchItemResult[] } | null>(null);
  /** Secrets as they were for the run on screen. Its answers can still hold one that was changed or removed since. */
  const runSecretsRef = useRef<string[]>([]);
  const savingRef = useRef<Promise<unknown>>(Promise.resolve());
  const resultsScrollRef = useRef<HTMLDivElement>(null);
  const newColumnRef = useRef(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const previewId = useId();
  const revealPreview = useCallback((preview: HTMLDivElement | null) => {
    const scroll = scrollRef.current;
    if (!preview || !scroll) return;
    // Only the pane scrolls: scrollIntoView would also move its clipped ancestors, and the pane switch with them.
    scroll.scrollTop += preview.getBoundingClientRect().top - scroll.getBoundingClientRect().top;
    preview.focus({ preventScroll: true });
  }, []);
  const retryNoteId = useId();

  useEffect(() => {
    save(OPTIONS_KEY, options);
  }, [options]);
  useEffect(() => setCaptureRules(loadRequestCaptures(def.id)), [def.id]);
  const changeCaptures = (next: CaptureRule[]) => {
    setCaptureRules(next);
    saveRequestCaptures(def.id, next);
  };
  useEffect(() => onRunningChange(running), [running, onRunningChange]);
  const wide = running || results.length > 0;
  useEffect(() => onWideChange?.(wide), [wide, onWideChange]);

  // Stable between renders so the row picker, which is expensive for big files, can skip re-rendering.
  const setSelection = useCallback(
    (next: Set<number>) => {
      setSelectedRows(next);
      if (file) saveSelection(file.id, file.name, next);
    },
    [file],
  );

  const marksWanted = file ? marksKey(file.id, def.id) : "";
  const statuses = marksFor(marks, marksWanted);
  useEffect(() => {
    if (!file) return;
    let live = true;
    void (async () => {
      let found = rowStatuses([]);
      try {
        // Only the newest few runs: loading every saved run of a large CSV would be slow and older ones are rarely needed.
        const mine = matchingRuns(await listRuns(), file.id, def.id).slice(-RUNS_FOR_STATUS);
        const runs = (await Promise.all(mine.map((r) => getRun(r.id)))).filter((r) => r !== undefined);
        found = rowStatuses(runs);
      } catch {
      }
      if (live) setMarks({ key: marksWanted, statuses: found });
    })();
    return () => {
      live = false;
    };
  }, [file, def.id, marksWanted, savedRunId]);

  // While running, move buffered results into state a few times a second instead of on every response.
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => {
      setElapsed(Date.now() - startedAt);
      if (bufferRef.current.length) {
        const batch = bufferRef.current;
        bufferRef.current = [];
        setResults((r) => r.concat(batch));
      }
    }, FLUSH_MS);
    return () => clearInterval(timer);
  }, [running, startedAt]);

  const csvHeaders = file?.data.headers;
  useEffect(() => onColumnsChange?.(csvHeaders ?? []), [csvHeaders, onColumnsChange]);
  const columns = csvHeaders ?? [];
  const { placeholders, matched, fromEnv, fromScripts, missing, unused } = useMemo(
    () => classifyPlaceholders(def, file?.data.headers ?? [], envVars, scriptVars),
    [def, file, envVars, scriptVars],
  );
  const scriptLabel = [(def.preScript ?? "").trim() && "pre-request", (def.postScript ?? "").trim() && "post-response"].filter(Boolean).join(" and ");
  const rows = file?.data.rows ?? [];
  /** The selected rows in file order, dropping any that no longer exist. */
  const chosen = useMemo(() => [...selected].filter((i) => i < rows.length).sort((a, b) => a - b), [selected, rows.length]);

  const onPick = async (f: File | undefined) => {
    if (!f) return;
    const isLatest = takePick();
    try {
      const text = await f.text();
      if (!isLatest()) return;
      const problem = checkCsvFile(f.name, text);
      if (problem) {
        setFileError(problem);
        return;
      }
      const data = parseCsv(text);
      const id = csvIdentity(data);
      const remembered = loadSelection(id, f.name, data.rows.length);
      setFile({ name: f.name, data, id });
      setSelectedRows(remembered.selected);
      setFileChanged(remembered.changed);
      setFileError(data.rows.length === 0 ? "No data rows found. The first line must be the column names." : null);
      setResults([]);
      setEnd(null);
      setSelected(null);
      setSetupCollapsed(false);
    } catch (e) {
      if (!isLatest()) return;
      setFileError(`Could not read the file: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      if (inputRef.current) inputRef.current.value = "";
    }
  };

  const [prodAsk, setProdAsk] = useState<{ envId: string | null; envName: string; what: string; note?: string; run: () => void } | null>(null);
  const currentEnvId = environment?.id ?? null;
  useEffect(() => {
    setProdAsk((ask) => (ask && ask.envId !== currentEnvId ? null : ask));
  }, [currentEnvId]);
  /** Runs now, or after the production confirmation when the active environment is flagged. */
  const guarded = (what: string, run: () => void, note?: string) => {
    const envName = confirmProduction?.() ?? null;
    if (envName) setProdAsk({ envId: currentEnvId, envName, what, note, run });
    else run();
  };

  const start = () => {
    if (!file || chosen.length === 0 || running) return;
    const plan: RunPlan = {
      def,
      options,
      rules: cleanCaptureRules(captureRules),
      file: { name: file.name, id: file.id, columns },
      rows: chosen.map((i) => rows[i]),
      indices: chosen,
      missing,
    };
    guarded(`Run ${chosen.length} ${chosen.length === 1 ? "request" : "requests"}`, () => void execute(plan));
  };

  const retry = () => {
    const snap = snapshotRef.current;
    if (!snap) return null;
    return { snap, ...retryContext({ def: snap.def, columns: snap.file.columns, envVars, scriptVars, environment, runEnvironment: snap.environment }) };
  };

  /** Sends only the failed rows again with the request and options of the run on screen. */
  const rerunFailed = () => {
    const again = retry();
    if (!again || running) return;
    const input = buildRerunInput(results);
    if (input.rows.length === 0) return;
    const { def: runDef, options: runOptions, rules, file: runFile } = again.snap;
    const plan: RunPlan = { def: runDef, options: runOptions, rules, file: runFile, ...input, rerunOf: savedRunId ?? undefined, missing: again.missing };
    guarded(`Run ${input.rows.length} failed ${input.rows.length === 1 ? "request" : "requests"} again`, () => void execute(plan), again.note);
  };

  const execute = async ({ def: runDef, options: runOpts, rules: runRules, file: runFile, rows: runRows, indices, rerunOf, missing: runMissing }: RunPlan) => {
    const controller = new AbortController();
    abortRef.current = controller;
    bufferRef.current = [];
    setResults([]);
    setEnd(null);
    setSelected(null);
    setLimit(PAGE_SIZE);
    setShowPreview(false);
    setShowExport(false);
    setSavedRunId(null);
    savedRunRef.current = null;
    runSecretsRef.current = usableSecrets(storedSecrets());
    setSaveError(null);
    setRunError(null);
    const t0 = Date.now();
    setStartedAt(t0);
    setElapsed(0);
    const runEnvironment = captureRunEnvironment(environment);
    setRunEnvironment(runEnvironment);
    setRunning(true);
    setTotal(runRows.length);
    const snapshot = structuredClone(runDef);
    const runOptions = { ...runOpts };
    snapshotRef.current = { def: snapshot, options: runOptions, rules: runRules, file: runFile, environment: runEnvironment };
    const startVars = { ...scriptVars };
    const all: BatchItemResult[] = [];
    const { end: result, error } = await settleBatch(
      (signal, onResult) => runBatch(snapshot, runRows, runOptions, sendRequest, onResult, signal, envVars, { runner: requestScriptRunner(), vars: startVars }, indices),
      controller,
      (r) => {
        all.push(r);
        bufferRef.current.push(r);
      },
    );
    const rest = bufferRef.current;
    bufferRef.current = [];
    setResults((r) => r.concat(rest));
    // The run is over whether or not saving it works, so leave "Running" before saving.
    setElapsed(Date.now() - t0);
    setEnd(result);
    setRunError(error ?? null);
    setRunning(false);
    setSetupCollapsed(true);
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
    abortRef.current = null;
    if (all.length === 0) return;
    runSecretsRef.current = usableSecrets([...runSecretsRef.current, ...storedSecrets()]);
    try {
      const run = buildRun({
        id: newId(),
        request: snapshot,
        csvName: runFile.name,
        csvId: runFile.id,
        columns: runFile.columns,
        totalRows: runRows.length,
        options: runOptions,
        startedAt: new Date(t0).toISOString(),
        finishedAt: new Date().toISOString(),
        end: result,
        error,
        results: all,
        missingPlaceholders: runMissing,
        environmentName: runEnvironment.environmentName,
        rerunOf,
        captureRules: snapshotRef.current.rules,
        captureSecrets: runSecretsRef.current,
      });
      const saving = saveRun(run);
      savedRunRef.current = { id: run.id, results: all };
      savingRef.current = saving.catch(() => {});
      await saving;
      setSavedRunId(run.id);
      onRunSaved(run.id);
    } catch (e) {
      setSaveError(`The run finished but could not be saved: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const stop = () => abortRef.current?.abort();

  const certificates = useCertificates();
  const exportInput = useMemo<ScriptExportInput>(
    () => ({
      def,
      options,
      // Same order as a run in the app: environment, then leftover script variables. CSV columns win over both.
      defaults: { ...envVars, ...scriptVars },
      envName,
      csvName: file?.name,
      certificates,
    }),
    [def, options, envVars, scriptVars, envName, file?.name, certificates],
  );

  const passed = results.filter((r) => !r.failed).length;
  const failed = results.length - passed;
  const done = results.length;
  const progress = batchProgress({ passed, failed, total });
  const avgMs = done
    ? Math.round(results.reduce((s, r) => s + (r.outcome.ok ? r.outcome.response.durationMs : r.outcome.durationMs), 0) / done)
    : 0;

  const sorted = useMemo(() => [...results].sort((a, b) => a.index - b.index), [results]);
  const valueColumns = useMemo(() => {
    const snapshot = snapshotRef.current;
    return snapshot && results.length
      ? urlValueColumns({ request: snapshot.def, columns: snapshot.file.columns, entries: results })
      : null;
  }, [results]);
  const mask = currentMasker();
  const filtered = filter === "failed" ? sorted.filter((r) => r.failed) : sorted;
  const visible = filtered.slice(0, limit);
  const selectedResult = selectedCall === null ? null : results.find((r) => r.index === selectedCall) ?? null;
  const selectedEntry: RunEntry | null = selectedResult
    ? { ...selectedResult, notes: entryNotes(selectedResult, snapshotRef.current?.options ?? options, snapshotRef.current?.def ?? def) }
    : null;

  const rerunReason = rerunDisabledReason(failed, running);
  const retryShown = rerunReason === null ? retry() : null;

  /** For what is read out of the run on screen: the run's secrets and the current ones. */
  const secrets = usableSecrets([...runSecretsRef.current, ...storedSecrets()]);
  const secretsKey = JSON.stringify(storedSecrets());
  // Keep the masker stable to avoid redrawing long answers.
  const maskAnswer = useMemo(() => currentMasker(), [secretsKey]);

  /** The saved run's columns. The editor's rules are for the next run. */
  const compiled = compileCaptureRules(snapshotRef.current?.rules ?? []);
  const columnLabels = displayLabels(compiled.map((c) => c.column));
  const cellsKey = JSON.stringify([compiled.map((c) => c.column.path), secrets]);
  const cellsCache = useRef(new WeakMap<BatchItemResult, { key: string; cells: CaptureCell[] }>());
  const cellsOf = (r: BatchItemResult): CaptureCell[] => {
    const known = cellsCache.current.get(r);
    if (known?.key === cellsKey) return known.cells;
    const cells = evaluateCaptures(compiled, r.outcome.ok ? r.outcome.response : null, secrets);
    cellsCache.current.set(r, { key: cellsKey, cells });
    return cells;
  };
  useEffect(() => {
    const el = resultsScrollRef.current;
    if (!newColumnRef.current || !el) return;
    newColumnRef.current = false;
    el.scrollLeft = el.scrollWidth;
  }, [captureRules]);

  /** The editor's rule for a path, one with a usable name first. */
  const editorRule = (path: string) => {
    const same = captureRules.filter((r) => r.path.trim() === path);
    return same.find((r) => checkCaptureLabel(r.label) === null) ?? same[0];
  };
  /** The name typed in the editor, which a pick keeps. */
  const typedName = (path: string) => {
    const label = editorRule(path)?.label;
    return label !== undefined && checkCaptureLabel(label) === null ? label.trim() : undefined;
  };

  const columnBlocked = (path: string) => {
    if (maskSecrets(path, secrets) !== path) return "A name on the way to this value is a secret, so it cannot be a column.";
    const inRun = compiled.some((c) => c.column.path === path);
    const inEditor = editorRule(path) !== undefined;
    if (inRun && inEditor) return "This is already a column.";
    const full = (!inRun && compiled.length >= MAX_CAPTURE_RULES) || (!inEditor && captureRules.length >= MAX_CAPTURE_RULES);
    return full ? `There are ${MAX_CAPTURE_RULES} columns, which is the most.` : null;
  };

  const addColumn = (picked: PickedValue) => {
    const own = editorRule(picked.path);
    // `suggestedName` is the typed name when the editor's rule has one.
    const rule: CaptureRule = { ...(own ?? { ...newCaptureRule(), path: picked.path }), label: picked.suggestedName };
    changeCaptures(own ? captureRules.map((r) => (r.id === own.id ? rule : r)) : [...captureRules, rule]);
    newColumnRef.current = true;
    const snapshot = snapshotRef.current;
    if (!snapshot || results.length === 0) return;
    // Removed from the editor and picked again: the run still has it.
    if (compiled.some((c) => c.column.path === picked.path)) return;
    // The editor's rule may have had another path when the run took it, so it needs an id of its own.
    const column = snapshot.rules.some((r) => r.id === rule.id) ? { ...rule, id: newCaptureRule().id } : rule;
    snapshotRef.current = { ...snapshot, rules: [...snapshot.rules, column] };
    const saved = savedRunRef.current;
    if (!saved) return;
    savingRef.current = savingRef.current.then(async () => {
      try {
        // The stored copy is already masked, and is gone when the person deleted it.
        const stored = await getRun(saved.id);
        if (!stored) return;
        // `results` can still miss the last rows, so the new cells are read from the run's own answers.
        await saveRun(withCaptureColumn(stored, column, new Map(saved.results.map((r) => [r.index, r.outcome])), secrets));
      } catch (e) {
        setSaveError(`The column shows here but could not be added to the saved run: ${e instanceof Error ? e.message : String(e)}`);
      }
    });
  };

  const loadSample = async (): Promise<CaptureSample> => {
    for (const live of sorted) {
      if (!live.outcome.ok) continue;
      const s = parseSample(live.outcome.response);
      if (s.ok) return { ...s, from: `Row ${live.index + 1} of the run on screen.` };
    }
    const mine = (await listRuns()).filter((r) => r.requestId === def.id);
    for (const summary of mine.slice(0, 3)) {
      const run = await getRun(summary.id);
      if (!run) continue;
      for (const hit of run.entries) {
        if (!hit.outcome.ok) continue;
        const s = parseSample(hit.outcome.response);
        if (s.ok) return { ...s, from: `Row ${hit.index + 1} of the run saved ${formatDateTime(run.startedAt)}.` };
      }
    }
    return { ok: false, reason: "No usable JSON response for this request yet. Type the path, or run the batch once." };
  };


  return (
    <section className={`batch ${wide ? "wide" : ""}`}>
      <div className="batch-scroll" ref={scrollRef}>
        <div className={`batch-file${setupCollapsed ? " collapsed" : ""}`}>
          <input ref={inputRef} type="file" accept=".csv,.tsv,.txt,text/csv" hidden onChange={(e) => void onPick(e.target.files?.[0])} />
          <button className="secondary" onClick={() => inputRef.current?.click()} disabled={running} hidden={setupCollapsed}>
            {file ? "Change CSV…" : "Choose CSV…"}
          </button>
          {file ? (
            <span className="batch-file-name" title={file.name}>
              <strong>{file.name}</strong>{" "}
              <span className="muted">
                · {setupCollapsed ? `${chosen.length} of ${rows.length} rows selected` : `${rows.length} rows · ${columns.length} columns`}
              </span>
            </span>
          ) : (
            <span className="muted">Choose a CSV whose columns match your {"{{placeholders}}"}. Each row becomes one request.</span>
          )}
          {(end || setupCollapsed) && (
            <button className="secondary" type="button" aria-expanded={!setupCollapsed} onClick={() => setSetupCollapsed((collapsed) => !collapsed)} disabled={running}>
              {setupCollapsed ? "Edit setup" : "Hide setup"}
            </button>
          )}
        </div>

        <div className="batch-setup" hidden={setupCollapsed}>
          {fileError && <p className="warning small">{fileError}</p>}
          {file && fileChanged && (
            <p className="warning small" role="status">
              {selectionChangeNotice({ name: file.name, selectedCount: chosen.length, rowCount: rows.length })}
            </p>
          )}
          {file && !running && !setupCollapsed && <RowPicker key={file.id} csv={file.data} selected={selected} onChange={setSelection} statuses={statuses} hasHistory={statuses.size > 0} disabled={running} />}
          {file?.data.warnings.map((w) => (
            <p key={w} className="warning small">
              {w}
            </p>
          ))}

          {file && (
            <div className="placeholder-check small">
              {placeholders.length === 0 && (
                <span className="warning">
                  The request has no {"{{placeholders}}"}, so every row sends the same request.
                </span>
              )}
              {matched.length > 0 && (
                <span>
                  Filled from CSV:{" "}
                  {matched.map((p) => (
                    <code key={p} className="chip ok">
                      {p}
                    </code>
                  ))}
                </span>
              )}
              {fromEnv.length > 0 && (
                <span>
                  From {envName ?? "environment"}:{" "}
                  {fromEnv.map((p) => (
                    <code key={p} className="chip env">
                      {p}
                    </code>
                  ))}
                </span>
              )}
              {fromScripts.length > 0 && (
                <span>
                  From scripts:{" "}
                  {fromScripts.map((p) => (
                    <code key={p} className="chip env">
                      {p}
                    </code>
                  ))}
                </span>
              )}
              {scriptLabel && <span className="muted">The {scriptLabel} {scriptLabel.includes(" and ") ? "scripts run" : "script runs"} for every row.</span>}
              {missing.length > 0 && (
                <span className="warning">
                  No column or environment value (sent as written):{" "}
                  {missing.map((p) => (
                    <code key={p} className="chip bad">
                      {p}
                    </code>
                  ))}
                </span>
              )}
              {unused.length > 0 && (
                <span className="muted">
                  Unused columns:{" "}
                  {unused.map((p) => (
                    <code key={p} className="chip">
                      {p}
                    </code>
                  ))}
                </span>
              )}
            </div>
          )}

          <div className="batch-options">
            <PresetField
              label="Concurrent requests"
              value={options.concurrency}
              presets={[1, 5, 10, 25]}
              min={1}
              max={50}
              step={1}
              disabled={running}
              onChange={(v) => setOptions({ ...options, concurrency: v })}
            />
            <PresetField
              label="Delay between requests"
              value={options.delayMs}
              presets={[0, 100, 250, 500, 1000]}
              min={0}
              max={600000}
              step={100}
              unit="ms"
              format={(v) => (v === 1000 ? "1 s" : `${v} ms`)}
              disabled={running}
              onChange={(v) => setOptions({ ...options, delayMs: v })}
            />
            <label className="check">
              <input
                type="checkbox"
                checked={options.httpErrorsFail}
                disabled={running}
                onChange={(e) => setOptions({ ...options, httpErrorsFail: e.target.checked })}
              />
              Count 4xx/5xx as failures
            </label>
            <label className="check">
              <input
                type="checkbox"
                checked={options.stopOnFailure}
                disabled={running}
                onChange={(e) => setOptions({ ...options, stopOnFailure: e.target.checked })}
              />
              Stop on first failure
            </label>
          </div>
        </div>

        <details className="batch-capture" hidden={setupCollapsed} open={captureRules.length > 0}>
          <summary className="capture-summary small">Capture response values{captureRules.length > 0 ? ` (${captureRules.length})` : ""}</summary>
          <CaptureEditor
            rules={captureRules}
            onChange={changeCaptures}
            disabled={running}
            hint="Add a column to save a value from each response, such as $.data.account.status, with the run. It appears in the run report and both exports."
            loadSample={loadSample}
          />
        </details>

        {showExport && !running && <ScriptExportPanel input={exportInput} />}

        {showPreview && file && (
          <div className="batch-preview" id={previewId} ref={revealPreview} role="region" aria-label="Request preview" tabIndex={-1}>
            <p className="muted small">
              The first {Math.min(3, chosen.length)} selected requests as they will be sent
              {(def.preScript ?? "").trim() ? " (before the pre-request script runs, so values it sets are not filled in yet)" : ""}:
            </p>
            {chosen.slice(0, 3).map((i) => {
              const p = prepareRequest(def, { ...envVars, ...scriptVars, ...rows[i] });
              if (p.error) {
                return (
                  <p key={i} className="warning small">
                    Row {i + 1} will not be sent: {p.error}
                  </p>
                );
              }
              return (
                <pre key={i} className="code-view">
                  <span className="muted">Row {i + 1}</span>
                  {"\n"}
                  {`${p.method} ${p.url}\n`}
                  {p.headers.map(([k, v]) => `${k}: ${v}\n`).join("")}
                  {p.body ? (
                    <>
                      {"\n"}
                      <RainbowText text={p.body} />
                    </>
                  ) : (
                    ""
                  )}
                </pre>
              );
            })}
          </div>
        )}

        {(running || end || results.length > 0) && (
          <div className="batch-progress">
            <div className="batch-track" style={{ "--p": progress.completed / 100 } as React.CSSProperties}>
              <RunnerMark live={running} className={running ? "" : "idle"} />
              <div className="progress-bar batch-progress-bar" role="progressbar" aria-label="Batch progress" aria-valuenow={progress.completed} aria-valuemin={0} aria-valuemax={100} aria-valuetext={`${passed} passed, ${failed} failed, ${done} of ${total} complete`}>
                <div className="batch-progress-passed" style={{ width: `${progress.passed}%` }} />
                <div className="batch-progress-failed" style={{ width: `${progress.failed}%` }} />
              </div>
            </div>
            <div className="batch-tiles">
              <div className="batch-tile">
                <span className="muted small batch-tile-label"><span>{running ? "Running" : runError ? "Stopped by an error" : end ? describeEnd(end) : ""}{" ·"}</span><RunEnvironmentLabel run={runEnvironment} current={environment} /></span>
                <strong>
                  {done} / {total}
                </strong>
              </div>
              <div className="batch-tile">
                <span className="muted small">Passed</span>
                <strong className="status ok">{passed}</strong>
              </div>
              <div className="batch-tile">
                <span className="muted small">Failed</span>
                <strong className={failed ? "status bad" : "muted"}>{failed}</strong>
              </div>
              <div className="batch-tile">
                <span className="muted small">Elapsed</span>
                <strong>{formatElapsed(elapsed)}</strong>
              </div>
              <div className="batch-tile">
                <span className="muted small">Average</span>
                <strong>{avgMs} ms</strong>
              </div>
              {savedRunId && !running && (
                <button className="link-btn" onClick={() => onOpenRun(savedRunId)}>
                  Open in run explorer and export reports <ArrowRightIcon size={12} label="→" />
                </button>
              )}
            </div>
            {runError && <p className="warning small" role="alert">The run ended early because of an unexpected error: {runError}. Results up to then were kept.</p>}
            {saveError && <p className="warning small">{saveError}</p>}
          </div>
        )}

        {results.length > 0 && (
          <div className="batch-results">
            <div className="results-list">
              <div className="results-toolbar">
                <label className="radio">
                  <input type="radio" checked={filter === "all"} onChange={() => { setFilter("all"); setLimit(PAGE_SIZE); }} /> All ({sorted.length})
                </label>
                <label className="radio">
                  <input type="radio" checked={filter === "failed"} onChange={() => { setFilter("failed"); setLimit(PAGE_SIZE); }} /> Failed ({failed})
                </label>
                <button
                  className="link-btn"
                  onClick={() => void rerunFailed()}
                  disabled={rerunReason !== null || !snapshotRef.current}
                  title={rerunReason ?? "Send only the failed rows again. Saved as a new run; row numbers stay the same."}
                  aria-describedby={retryShown ? retryNoteId : undefined}
                  aria-label={rerunReason ? `${rerunLabel(failed)} (unavailable: ${rerunReason})` : `${rerunLabel(failed)} rows again as a new run`}
                >
                  {rerunLabel(failed)}
                </button>
              </div>
              {retryShown && (
                <p id={retryNoteId} className={`small retry-note ${retryShown.environmentChanged ? "warning" : "muted"}`}>
                  {retryShown.note}
                </p>
              )}
              <div className="results-scroll" ref={resultsScrollRef}>
                <table className={`results${compiled.length ? " captured" : ""}`} style={{ "--captures": compiled.length } as React.CSSProperties}>
                  <thead>
                    <tr>
                      <th>Row</th>
                      <th>Status</th>
                      <th>Time</th>
                      <th>URL</th>
                      {compiled.map((c, i) => (
                        <th key={c.column.ruleId} className="capture-col" title={c.column.path}>
                          {columnLabels[i]}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {visible.map((r) => (
                      <tr
                        key={r.index}
                        className={`${selectedCall === r.index ? "selected" : ""} ${r.failed ? "failed" : ""}`}
                        onClick={() => setSelected(r.index)}
                      >
                        <td>{r.index + 1}</td>
                        <td>
                          {r.outcome.ok ? (
                            <span className={`status ${statusClass(r.outcome.response.status)}`}>{r.outcome.response.status}</span>
                          ) : (
                            <span className="status bad" title={r.outcome.error}>
                              {statusLabel(r.outcome, r.sent)}
                            </span>
                          )}
                        </td>
                        <td>{r.outcome.ok ? r.outcome.response.durationMs : r.outcome.durationMs} ms</td>
                        <UrlCell label={urlLabel(r, valueColumns, mask)} />
                        {cellsOf(r).map((cell, i) => {
                          const d = cellDisplay(cell);
                          return (
                            <td key={compiled[i].column.ruleId} className={`capture-cell cap-${d.tone}`} title={mask(d.text)}>
                              {mask(d.text)}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
                {filtered.length > visible.length && (
                  <button className="link-btn show-more" onClick={() => setLimit((l) => l + PAGE_SIZE)}>
                    Showing {visible.length} of {filtered.length}. Show {Math.min(PAGE_SIZE, filtered.length - visible.length)} more
                  </button>
                )}
              </div>
            </div>
            <div className="result-detail">
              {selectedEntry ? (
                <CallDetail
                  entry={selectedEntry}
                  answer={(response) => <ValuePicker key={selectedEntry.index} answer={response} use={{ use: "column", add: addColumn }} mask={maskAnswer} blocked={columnBlocked} named={typedName} />}
                />
              ) : (
                <p className="muted small">Click a row to see its request and response.</p>
              )}
            </div>
          </div>
        )}
      </div>

      <div className="run-actions">
        <button
          className="secondary"
          onClick={() => setShowExport((s) => !s)}
          disabled={running || def.url.trim() === ""}
          title="Show this batch as a Python or Bash script to copy or save"
        >
          {showExport ? "Hide export" : "Export script…"}
        </button>
        <button className="secondary" aria-expanded={showPreview && !!file} aria-controls={showPreview && file ? previewId : undefined} onClick={() => setShowPreview((s) => !s)} disabled={!file || chosen.length === 0 || running}>
          {showPreview ? "Hide preview" : "Preview"}
        </button>
        <button
          type="button"
          className={`send batch-send ${running ? "cancel running" : ""}`}
          onClick={() => (running ? stop() : void start())}
          disabled={!running && (!file || chosen.length === 0 || def.url.trim() === "")}
        >
          <span className="batch-send-a" aria-hidden={running}>
            {chosen.length === 0 ? "Select rows to run" : `Run ${chosen.length} ${chosen.length === 1 ? "request" : "requests"}`}
          </span>
          <span className="batch-send-b" aria-hidden={!running}>
            Stop
          </span>
        </button>
      </div>
      {prodAsk && prodAsk.envId === currentEnvId && (
        <ConfirmProductionDialog
          envName={prodAsk.envName}
          what={prodAsk.what}
          note={prodAsk.note}
          onCancel={() => setProdAsk(null)}
          onConfirm={() => {
            if (prodAsk.envId !== currentEnvId) {
              setProdAsk(null);
              return;
            }
            const run = prodAsk.run;
            setProdAsk(null);
            run();
          }}
        />
      )}
    </section>
  );
}
