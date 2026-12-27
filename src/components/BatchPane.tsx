import { useCallback, useEffect, useLayoutEffect, useId, useMemo, useRef, useState } from "react";
import { buildRerunInput, DEFAULT_BATCH_OPTIONS, batchProgress, rerunDisabledReason, rerunLabel, type BatchEnd, type BatchItemResult, type BatchOptions } from "../lib/batch";
import { RunnerMark } from "./shell/RunnerMark";
import { cellDisplay, checkCaptureLabel, cleanCaptureRules, compileCaptureRules, displayLabels, evaluateCaptures, loadRequestCaptures, MAX_CAPTURE_RULES, newCaptureRule, parseSample, saveRequestCaptures, type CaptureCell, type CaptureRule } from "../lib/capture";
import { usableSecrets } from "../lib/redactStorage";
import { currentMasker, maskSecrets, storedSecrets } from "../lib/secrets";
import { CaptureEditor, type CaptureSample } from "./CaptureEditor";
import { checkCsvFile, parseCsv } from "../lib/csv";
import { csvIdentity } from "../lib/csvIdentity";
import { statusClass, formatDateTime } from "../lib/format";
import { entryNotes, statusLabel, type RunEntry } from "../lib/run";
import { getRun, listRuns } from "../lib/runStore";
import { csvItem, csvJob, type CsvFile, type CsvPlan, type CsvView } from "../lib/runs/jobs/csv";
import { stop as stopRun } from "../lib/runs/registry";
import { startRun } from "../lib/runs/startRun";
import { urlLabel, urlValueColumns } from "../lib/runUrl";
import { latestOnly, loadSelection, marksFor, marksKey, matchingRuns, rowStatuses, saveSelection, selectionChangeNotice, type Marks } from "../lib/rowSelection";
import { prepareRequest } from "../lib/request";
import { classifyPlaceholders, retryContext } from "../lib/batchContext";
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
import { useRun, useRuns } from "./useRuns";
import { RunEnvironmentLabel } from "./RunEnvironmentLabel";
import { ArrowRightIcon } from "./shell/Icons";
import "./batchCaptures.css";

interface Props {
  def: RequestDef;
  envVars: Vars;
  /** Variables set by request scripts on earlier sends. Each row's scripts start with a copy. */
  scriptVars?: Vars;
  environment: Environment | null;
  onColumnsChange?: (columns: readonly string[]) => void;
  /** True while a run is going or its results are on screen: the request column gives way to them. */
  onWideChange?: (wide: boolean) => void;
  onOpenRun: (id: string) => void;
}

type Filter = "all" | "failed";

const OPTIONS_KEY = "rest-runner.batch-options";
const TICK_MS = 150;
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
const NO_RESULTS: BatchItemResult[] = [];

export function BatchPane({ def, envVars, scriptVars = NO_VARS, environment, onColumnsChange, onWideChange, onOpenRun }: Props) {
  const latest = useRun("csv", csvItem(def.id));
  /** The run on screen. Closing the tab only stops watching: the run goes on, and a tab opened again finds it by its request. */
  const [shownRunId, setShownRunId] = useState(latest?.id ?? null);
  const kept = useRef<CsvView | null>(null);
  const watched = useRuns("csv").find((r) => r.id === shownRunId);
  if (watched) kept.current = watched.view;
  const run = shownRunId ? kept.current : null;
  const results = run?.results ?? NO_RESULTS;
  const running = run?.running ?? false;
  const { end = null, total = 0, startedAt = 0, runError = null, saveError = null, environment: runEnvironment } = run ?? {};
  const savedRunId = run?.savedRunId ?? null;
  const [file, setFile] = useState<CsvFile | null>(run?.file ?? null);
  const [selected, setSelectedRows] = useState<Set<number>>(() => (run ? loadSelection(run.file.id, run.file.name, run.file.data.rows.length).selected : new Set()));
  const [fileChanged, setFileChanged] = useState(false);
  const [marks, setMarks] = useState<Marks | null>(null);
  const [takePick] = useState(latestOnly);
  const [fileError, setFileError] = useState<string | null>(null);
  const [options, setOptions] = useState<BatchOptions>(() => ({ ...DEFAULT_BATCH_OPTIONS, ...load(OPTIONS_KEY, {}, isPlainObject) }));
  const envName = environment?.name;
  const [now, setNow] = useState(Date.now);
  const elapsed = Math.max(0, (run?.finishedAt ?? now) - startedAt);
  const [setupCollapsed, setSetupCollapsed] = useState(!!end);
  const [wasRunning, setWasRunning] = useState(running);
  if (running !== wasRunning) {
    setWasRunning(running);
    // The results take over from the setup in the same render. In an effect, a frame with the open setup would move the page under the mouse.
    if (!running) setSetupCollapsed(true);
  }
  const [showPreview, setShowPreview] = useState(false);
  const [showExport, setShowExport] = useState(false);
  const [filter, setFilter] = useState<Filter>("all");
  const [selectedCall, setSelected] = useState<number | null>(null);
  const [limit, setLimit] = useState(PAGE_SIZE);
  /** Values to read from each response of the next run. Remembered per request. */
  const [captureRules, setCaptureRules] = useState<CaptureRule[]>(() => loadRequestCaptures(def.id));
  const inputRef = useRef<HTMLInputElement>(null);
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

  useEffect(() => {
    if (!running) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => {
      clearInterval(timer);
    };
  }, [running, shownRunId]);
  useLayoutEffect(() => {
    if (!running) return;
    return () => {
      if (scrollRef.current) scrollRef.current.scrollTop = 0;
    };
  }, [running]);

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
      setShownRunId(null);
      setSelected(null);
      setSetupCollapsed(false);
    } catch (e) {
      if (!isLatest()) return;
      setFileError(`Could not read the file: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      if (inputRef.current) inputRef.current.value = "";
    }
  };

  const [busyNotice, setBusyNotice] = useState(false);
  const [prodAsk, setProdAsk] = useState<{ envId: string | null; envName: string; what: string; note?: string; run: () => void } | null>(null);
  const currentEnvId = environment?.id ?? null;
  useEffect(() => {
    setProdAsk((ask) => (ask && ask.envId !== currentEnvId ? null : ask));
  }, [currentEnvId]);
  /** Runs now, or after the production confirmation when the active environment is flagged. */
  const startCsv = (plan: CsvPlan, what: string, note?: string) => {
    setBusyNotice(false);
    startRun(csvJob(plan, environment, scriptVars), {
      ask: { env: environment, what, show: (q) => setProdAsk(q && { envId: currentEnvId, envName: q.envName, what, note, run: q.confirm }) },
      onStarted: (id) => {
        setShownRunId(id);
        setSelected(null);
        setLimit(PAGE_SIZE);
        setShowPreview(false);
        setShowExport(false);
      },
      onBusy: () => setBusyNotice(true),
    });
  };

  const start = () => {
    if (!file || chosen.length === 0 || running) return;
    const plan: CsvPlan = {
      def,
      options,
      rules: cleanCaptureRules(captureRules),
      file,
      rows: chosen.map((i) => rows[i]),
      indices: chosen,
      missing,
    };
    startCsv(plan, `Run ${chosen.length} ${chosen.length === 1 ? "request" : "requests"}`);
  };

  const retry = () => {
    if (!run) return null;
    return { snap: run, ...retryContext({ def: run.def, columns: run.file.data.headers, envVars, scriptVars, environment, runEnvironment: run.environment }) };
  };

  /** Sends only the failed rows again with the request and options of the run on screen. */
  const rerunFailed = () => {
    const again = retry();
    if (!again || running) return;
    const input = buildRerunInput(results);
    if (input.rows.length === 0) return;
    const { def: runDef, options: runOptions, rules, file: runFile } = again.snap;
    const plan: CsvPlan = { def: runDef, options: runOptions, rules, file: runFile, ...input, rerunOf: savedRunId ?? undefined, missing: again.missing };
    startCsv(plan, `Run ${input.rows.length} failed ${input.rows.length === 1 ? "request" : "requests"} again`, again.note);
  };

  const stop = () => shownRunId && stopRun(shownRunId);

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
    return run && results.length
      ? urlValueColumns({ request: run.def, columns: run.file.data.headers, entries: results })
      : null;
  }, [results]);
  const mask = currentMasker();
  const filtered = filter === "failed" ? sorted.filter((r) => r.failed) : sorted;
  const visible = filtered.slice(0, limit);
  const selectedResult = selectedCall === null ? null : results.find((r) => r.index === selectedCall) ?? null;
  const selectedEntry: RunEntry | null = selectedResult
    ? { ...selectedResult, notes: entryNotes(selectedResult, run?.options ?? options, run?.def ?? def) }
    : null;

  const rerunReason = rerunDisabledReason(failed, running);
  const retryShown = rerunReason === null ? retry() : null;

  /** For what is read out of the run on screen: the run's secrets and the current ones. */
  const secrets = usableSecrets([...(run?.secrets ?? []), ...storedSecrets()]);
  const secretsKey = JSON.stringify(storedSecrets());
  // Keep the masker stable to avoid redrawing long answers.
  const maskAnswer = useMemo(() => currentMasker(), [secretsKey]);

  /** The saved run's columns. The editor's rules are for the next run. */
  const compiled = compileCaptureRules(run?.rules ?? []);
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
  }, [run?.rules]);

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
    if (!run || results.length === 0) return;
    // Removed from the editor and picked again: the run still has it.
    if (compiled.some((c) => c.column.path === picked.path)) return;
    newColumnRef.current = true;
    // The editor's rule may have had another path when the run took it, so it needs an id of its own.
    run.addColumn(run.rules.some((r) => r.id === rule.id) ? { ...rule, id: newCaptureRule().id } : rule);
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

        {busyNotice && <p className="warning small" role="status">This request is already running with a CSV.</p>}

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
                  disabled={rerunReason !== null || !run}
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
