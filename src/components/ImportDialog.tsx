import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { Modal } from "./shell/Modal";
import { AlertIcon, CheckIcon, CloseIcon } from "./shell/Icons";
import { RevealButton } from "./shell/RevealButton";
import { Segmented } from "./shell/Segmented";
import { getActiveEnvironmentId } from "../lib/activeEnvironment";
import { commitImport, draftsReplacedBy, type CommittedImport, type DraftAnswer } from "../lib/importCommit";
import { hasActiveRecovery, isImportRecoveryError, recoverImportJournal } from "../lib/importJournal";
import { revealKey } from "../lib/envVars";
import { ENV_COLOR_VARS, type Environment } from "../lib/environments";
import { markSecretLooking } from "../lib/importFormats";
import {
  applyToAllClashes,
  canImport,
  computeImport,
  defaultChoice,
  defaultToolSetup,
  resolutionsFor,
  scanText,
  uniqueName,
  type ImportChoice,
  type ImportItem,
  type Resolution,
  type ScannedFile,
} from "../lib/importFlow";
import { libraryStore, openProjectOf } from "../lib/library/libraryStore";
import { takePendingImportFiles } from "../lib/importDialog";
import { storePendingWrites, UNSAVED_FIRST } from "../lib/pendingWrites";
import { readWorkspace } from "../lib/workspaceStore";
import { ToolDraftQuestion } from "./library/ToolLeaving";
import { useToast } from "./shell/Toast";
import { ToolNeedsSetup } from "./ToolNeedsSetup";
import { lostLockNote } from "../lib/tools/environment";
import "./dlg.css";
import "./importDialog.css";

interface Props {
  onClose: () => void;
  onChanged: () => void;
}

const RESOLUTION_LABELS: Record<Resolution, string> = { merge: "Merge", replace: "Replace", "keep-both": "Keep both" };
const RESOLUTION_HINTS: Record<Resolution, string> = {
  merge: "Add what is new and update what matches",
  replace: "Swap the existing one for the imported one",
  "keep-both": "Add the imported one under a new name",
};
const KIND_LABELS: Record<ImportItem["kind"], string> = { collection: "Collection", environment: "Environment", suite: "Test suite", flow: "Flow", tool: "Tool", project: "Project", certificates: "Certificates" };
const KIND_ARTICLE: Record<ImportItem["kind"], string> = { collection: "A collection", environment: "An environment", suite: "A test suite", flow: "A flow", tool: "A tool", project: "A project", certificates: "Certificates" };
const KIND_NOUN: Record<ImportItem["kind"], string> = { collection: "collection", environment: "environment", suite: "test suite", flow: "flow", tool: "tool", project: "project", certificates: "certificates" };

const STEPS = ["Add files", "Review", "Resolve clashes", "Done"] as const;

function originNote(item: ImportItem): string | null {
  if (item.origin === "embedded") return "Variables found inside the collection. Not imported unless you check it.";
  if (item.origin === "globals") return "Postman globals apply to every request there. Not imported unless you check it.";
  return null;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

type Done = { kind: "done"; result: CommittedImport } | { kind: "undone" };
type Stage = "add" | "review";

/** An error can be below a long list. Outside the component, so it runs once for each error and not on every render. */
const bringIntoView = (el: HTMLElement | null) => el?.scrollIntoView({ block: "nearest" });

/** The one Import dialog: drop files or paste text, review what was found, then import. Nothing is created unless checked. */
export function ImportDialog({ onClose: onDismiss, onChanged }: Props) {
  const [scans, setScans] = useState<ScannedFile[]>([]);
  const [choices, setChoices] = useState<ImportChoice[]>([]);
  const [stage, setStage] = useState<Stage>("add");
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [applyAll, setApplyAll] = useState(false);
  // Secret values that are showing in the preview, as `itemKey:rowId`. Not saved.
  const [revealed, setRevealed] = useState<Set<string>>(new Set());
  const [paste, setPaste] = useState(false);
  const [pasted, setPasted] = useState("");
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<Done | null>(null);
  /** An import that is under way cannot be left or started again: it ends in its result, with Undo, or in an error. */
  const importing = useRef(false);
  const onClose = () => {
    if (!importing.current) onDismiss();
  };
  /** A tool with unsaved edits that the import would replace, and the answers given for others. */
  const [asking, setAsking] = useState<{ toolId: string; answers: ReadonlyMap<string, DraftAnswer> } | null>(null);
  const toast = useToast();
  const counter = useRef(0);
  const input = useRef<HTMLInputElement>(null);
  // Review against what is saved now, read when the dialog opens. The import itself re-reads it.
  const current = useMemo(() => readWorkspace(), []);
  const outcome = useMemo(() => computeImport(current, choices, openProjectOf(libraryStore.get())), [current, choices]);
  const ready = canImport(choices, outcome);
  const checkedCount = choices.filter((c) => c.checked).length;
  const clashCount = outcome.clashes.filter((c, i) => c && choices[i].checked).length;
  const unresolved = clashCount > 0 ? outcome.unresolved : 0;

  const addText = useCallback((name: string, text: string) => {
    counter.current += 1;
    const scan = scanText(name, text, `${counter.current}:${name}`);
    setScans((s) => [...s, scan]);
    setChoices((c) => [...c, ...scan.items.map((item) => ({ ...defaultChoice(item), setup: defaultToolSetup(item, current.environments, getActiveEnvironmentId()) }))]);
  }, [current.environments]);

  const addFiles = useCallback(async (files: FileList | File[]) => {
    for (const f of Array.from(files)) {
      try {
        addText(f.name, await f.text());
      } catch (e) {
        setScans((s) => [...s, { file: f.name, format: "", items: [], error: e instanceof Error ? e.message : String(e) }]);
      }
    }
  }, [addText]);

  useEffect(() => {
    const files = takePendingImportFiles();
    if (files.length === 0) return;
    void addFiles(files).then(() => setStage("review"));
  }, [addFiles]);

  const patch = (key: string, change: Partial<ImportChoice>) => setChoices((list) => list.map((c) => (c.item.key === key ? { ...c, ...change } : c)));

  const removeFile = (index: number) => {
    const scan = scans[index];
    const keys = new Set(scan.items.map((i) => i.key));
    setScans((s) => s.filter((_, i) => i !== index));
    setChoices((list) => list.filter((c) => !keys.has(c.item.key)));
  };

  const doImport = async (answers: ReadonlyMap<string, DraftAnswer> = new Map()) => {
    if (importing.current) return;
    // Every answer is in before anything changes, so Cancel leaves it all as it was.
    const next = draftsReplacedBy(choices).find((id) => !answers.has(id));
    setAsking(next ? { toolId: next, answers } : null);
    if (next) return;
    importing.current = true;
    setBusy(true);
    setError(null);
    try {
      const result = await commitImport(choices, answers, toast.show);
      onChanged();
      setDone({ kind: "done", result });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (isImportRecoveryError(e) && (e.rollbackFailed || e.partialState)) {
        setError(`Could not import: ${msg}`);
      } else {
        setError(`Could not import: ${msg}. Nothing was changed.`);
      }
    } finally {
      importing.current = false;
      setBusy(false);
    }
  };

  const retryRecovery = async () => {
    setBusy(true);
    try {
      const res = await recoverImportJournal();
      if (res.status === "clean" || res.status === "recovered") {
        onChanged();
        setError(null);
        toast.show({ message: "Previous changes were restored." });
      } else if (res.status === "blocked") {
        setError(res.error);
      } else {
        setError(`Could not open the recovery journal: ${res.error}`);
      }
    } finally {
      setBusy(false);
    }
  };

  const undo = (result: CommittedImport) => {
    if (!storePendingWrites()) {
      setError(`Could not undo: ${UNSAVED_FIRST}.`);
      return;
    }
    const ok = result.undo();
    onChanged();
    if (ok) setDone({ kind: "undone" });
    else if (hasActiveRecovery()) setError("Could not undo, and local storage refused to restore everything. Free storage space and retry recovery.");
    else setError("Could not restore everything: local storage refused the write.");
  };

  const toggleReveal = (itemKey: string, rowId: string) =>
    setRevealed((r) => {
      const next = new Set(r);
      const key = revealKey(itemKey, rowId);
      if (!next.delete(key)) next.add(key);
      return next;
    });

  const stepper = (active: number, finished: boolean) => (
    <ol className="imp-stepper" aria-label="Import steps">
      {STEPS.map((label, i) => {
        // "Resolve clashes" is part of Review: it is current while answers are missing and finished once they are in.
        const complete = finished || i < active || (i === 2 && active === 1 && unresolved === 0);
        const on = !finished && (i === active || (i === 2 && active === 1 && unresolved > 0));
        return (
          <li key={label} className={`imp-step${on ? " on" : ""}${complete ? " done" : ""}`} aria-current={on ? "step" : undefined}>
            <span className="imp-step-mark" aria-hidden>
              {complete ? <CheckIcon size={10} /> : i + 1}
            </span>
            <span>{label}</span>
            {complete && <span className="sr-only"> (done)</span>}
          </li>
        );
      })}
    </ol>
  );

  const closeButton = (
    <button className="icon-btn" onClick={onClose} disabled={busy} aria-label="Close">
      <CloseIcon />
    </button>
  );

  const fileErrors = scans.filter((s) => s.error).length;
  const selectedIndex = Math.max(0, choices.findIndex((c) => c.item.key === selectedKey));
  const selectedChoice = choices[selectedIndex] ?? null;

  const stageIndex = done ? 3 : stage === "add" ? 0 : 1;
  const [track, setTrack] = useState({ index: stageIndex, direction: 1 });
  if (track.index !== stageIndex) setTrack({ index: stageIndex, direction: stageIndex > track.index ? 1 : -1 });
  const direction = track.direction;
  const reduced = useReducedMotion();
  const stageKey = done ? "done" : stage;
  const stageTransition = { duration: reduced ? 0.12 : 0.18, ease: [0.23, 1, 0.32, 1] as const };
  const stageVariants = {
    enter: (dir: number) => ({ opacity: 0, x: reduced ? 0 : dir * 12 }),
    center: { opacity: 1, x: 0 },
    exit: (dir: number) => ({ opacity: 0, x: reduced ? 0 : dir * -12, pointerEvents: "none" as const }),
  };

  const header = (
    <div className="modal-head dlg-head">
      <h3>{done ? (done.kind === "undone" ? "Import undone" : "Import finished") : "Import"}</h3>
      {!done && stage === "review" && unresolved > 0 && (
        <span className="dlg-pill danger">
          <AlertIcon size={11} />
          {plural(unresolved, "clash", "clashes")} to resolve
        </span>
      )}
      {closeButton}
    </div>
  );

  let side: ReactNode;
  let main: ReactNode;
  let mainLabel: string | undefined;
  let foot: ReactNode;
  if (done) {
    side = (
      <aside className="dlg-side" aria-label="Progress">
        {stepper(3, true)}
      </aside>
    );
    main = (
      <>
        {done.kind === "undone" ? (
          <p>Everything is back as it was before the import.</p>
        ) : (
          <>
            <div className="dlg-section">
              <div className="dlg-section-head">
                <span className="dlg-label">
                  {done.result.outcome.counts.added} added, {done.result.outcome.counts.merged} merged, {done.result.outcome.counts.replaced} replaced
                </span>
              </div>
              <ul className="imp-result" aria-label="What was imported">
                {done.result.outcome.lines.map((l, i) => (
                  <li key={i}>
                    <span className="imp-tick" aria-hidden>
                      <CheckIcon size={14} />
                    </span>
                    {l}
                  </li>
                ))}
                {done.result.certificates && (
                  <li>
                    <span className="imp-tick" aria-hidden>
                      <CheckIcon size={14} />
                    </span>
                    {done.result.certificates}
                  </li>
                )}
              </ul>
            </div>
            {done.result.outcome.warnings.length > 0 && (
              <div className="dlg-banner" role="status">
                <AlertIcon size={14} />
                <div className="dlg-banner-text">
                  <strong>{plural(done.result.outcome.warnings.length, "warning")}</strong>
                  <ul className="imp-warn-list">
                    {done.result.outcome.warnings.map((w, i) => (
                      <li key={i}>{w}</li>
                    ))}
                  </ul>
                </div>
              </div>
            )}
          </>
        )}
        {error && (
          <div className="import-error" role="alert" ref={bringIntoView}>
            <p>{error}</p>
            {hasActiveRecovery() && (
              <button className="secondary" disabled={busy} onClick={() => void retryRecovery()}>
                Retry recovery
              </button>
            )}
          </div>
        )}
      </>
    );
    foot = (
      <div className="dlg-foot">
        {done.kind === "done" && (
          <button className="secondary" onClick={() => undo(done.result)}>
            Undo import
          </button>
        )}
        <span className="spacer" />
        <button className="secondary" onClick={onClose}>Done</button>
      </div>
    );
  } else if (stage === "add") {
    side = (
      <aside className="dlg-side" aria-label="Progress">
        {stepper(0, false)}
      </aside>
    );
    main = (
      <>
        <div
          className={`import-drop ${dragging ? "over" : ""}`}
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
                void addFiles(e.dataTransfer.files);
              }}
            >
              <p className="import-drop-title">Drop files here</p>
              <p className="dlg-hint">Postman collections, environments and globals; Insomnia (v4 JSON) and Bruno exports; .env files; REST Runner files. The format is detected for you.</p>
              <div className="import-drop-actions">
                <button className="secondary" data-autofocus onClick={() => input.current?.click()}>
                  Choose files…
                </button>
                <button className="secondary" onClick={() => setPaste((p) => !p)} aria-expanded={paste}>
                  Paste text…
                </button>
              </div>
              <input
                ref={input}
                type="file"
                multiple
                hidden
                onChange={(e) => {
                  if (e.target.files) void addFiles(e.target.files);
                  e.target.value = "";
                }}
              />
            </div>
            {paste && (
              <div className="import-paste">
                <textarea value={pasted} onChange={(e) => setPasted(e.target.value)} placeholder="Paste exported JSON or the contents of a .env file" aria-label="Pasted text" rows={5} spellCheck={false} />
                <button
                  className="secondary"
                  disabled={pasted.trim() === ""}
                  onClick={() => {
                    addText("Pasted text", pasted);
                    setPasted("");
                    setPaste(false);
                  }}
                >
                  Add pasted text
                </button>
              </div>
            )}
            {scans.length > 0 && (
              <div className="dlg-section">
                <div className="dlg-section-head">
                  <span className="dlg-label">Added ({scans.length})</span>
                </div>
                <ul className="imp-files">
                  {scans.map((scan, i) => (
                    <li key={`${i}-${scan.file}`} className={scan.error ? "bad" : ""} role={scan.error ? "alert" : undefined}>
                      <span className="imp-file-name" title={scan.file}>
                        {scan.file}
                      </span>
                      {scan.error ? (
                        <span className="imp-file-err">{scan.error}</span>
                      ) : (
                        <span className={`dlg-pill${scan.format ? "" : " warn"}`}>{scan.format || "Not recognised"}</span>
                      )}
                      {!scan.error && <span className="imp-file-count">{plural(scan.items.length, "item")}</span>}
                      <button className="link-btn" onClick={() => removeFile(i)} aria-label={`Remove ${scan.file}`}>
                        Remove
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
      </>
    );
    foot = (
      <div className="dlg-foot">
          <span className="muted small">{choices.length === 0 ? (fileErrors > 0 ? "Nothing importable yet." : "Add a file to begin.") : `${plural(choices.length, "item")} found`}</span>
          <span className="spacer" />
          <button className="secondary" onClick={onClose}>
            Cancel
          </button>
          <button
            disabled={choices.length === 0}
            onClick={() => {
              setSelectedKey((k) => k ?? choices[0]?.item.key ?? null);
              setStage("review");
            }}
          >
            Review
          </button>
        </div>
    );
  } else {
    side = (
      <aside className="dlg-side" aria-label="Found in your files">
        {stepper(1, false)}
        <div className="dlg-label imp-found-label">Found ({choices.length})</div>
        <div className="dlg-side-list">
          {choices.map((c, i) => {
            const env = c.item.environment;
            const color = env?.color && env.color !== "none" ? ENV_COLOR_VARS[env.color] : undefined;
            const clash = c.checked && outcome.clashes[i];
            const name = c.name.trim() || c.item.name;
            return (
              <div key={c.item.key} className={`dlg-item imp-item${i === selectedIndex ? " active" : ""}`}>
                <input type="checkbox" checked={c.checked} onChange={(e) => patch(c.item.key, { checked: e.target.checked })} aria-label={`Import ${c.item.name}`} />
                <button className="imp-item-btn" onClick={() => setSelectedKey(c.item.key)} aria-current={i === selectedIndex ? "true" : undefined} title={`${KIND_LABELS[c.item.kind]}: ${name}`}>
                  <span className={`dlg-dot${color ? "" : " none"}`} style={color ? { background: color } : undefined} aria-hidden />
                  <span className="dlg-item-name">{name}</span>
                  {clash ? <span className="dlg-pill danger">Clash</span> : <span className="dlg-item-count">{c.item.detail.split(" ")[0]}</span>}
                </button>
              </div>
            );
          })}
        </div>
      </aside>
    );
    mainLabel = selectedChoice ? `${selectedChoice.item.name} details` : "Details";
    main = (
      <>
        {selectedChoice && (
          <ItemDetail
            choice={selectedChoice}
            clash={selectedChoice.checked && outcome.clashes[selectedIndex]}
            takenName={uniqueName(selectedChoice.name.trim() || selectedChoice.item.name, new Set(namesOf(current, selectedChoice.item.kind).map((n) => n.trim().toLowerCase())))}
            environments={current.environments}
            importedEnvironments={outcome.importedEnvironments}
            unlocked={outcome.unlocked.has(selectedChoice.item.key)}
            onChange={(change) => patch(selectedChoice.item.key, change)}
            revealed={revealed}
            onToggleReveal={toggleReveal}
          />
        )}
        {error && (
          <div className="import-error" role="alert" ref={bringIntoView}>
            <p>{error}</p>
            {hasActiveRecovery() && (
              <button className="secondary" disabled={busy} onClick={() => void retryRecovery()}>
                Retry recovery
              </button>
            )}
          </div>
        )}
      </>
    );
    foot = (
      <div className="dlg-foot">
        {unresolved > 0 ? (
          <span className="dlg-pill danger">
            <AlertIcon size={11} />
            {plural(unresolved, "clash", "clashes")} to resolve
          </span>
        ) : (
          <span className="muted small">{`${checkedCount} of ${choices.length} selected`}</span>
        )}
        {clashCount > 0 && (
          <span className="imp-apply-all">
            <button className="secondary" onClick={() => setApplyAll((a) => !a)} aria-expanded={applyAll}>
              Apply one answer to all
            </button>
            {applyAll && (
              <Segmented<Resolution>
                label="Answer for every clash"
                value={null}
                options={(["merge", "replace", "keep-both"] as Resolution[]).map((r) => ({ value: r, label: RESOLUTION_LABELS[r], title: RESOLUTION_HINTS[r] }))}
                onChange={(r) => {
                  setChoices((list) => applyToAllClashes(list, outcome.clashes, r));
                  setApplyAll(false);
                }}
              />
            )}
          </span>
        )}
        <span className="spacer" />
        <button className="secondary" onClick={() => setStage("add")} disabled={busy}>
          Back
        </button>
        <button
          disabled={!ready || busy}
          onClick={() => void doImport()}
          title={ready ? undefined : checkedCount === 0 ? "Check something to import" : "Answer every name clash first"}
        >
          {busy ? "Importing…" : `Import${checkedCount > 0 ? ` ${checkedCount}` : ""}`}
        </button>
      </div>
    );
  }

  return (
    <>
      <Modal label="Import" onClose={onClose} className="dlg-modal import-modal">
        {header}
        <div className="dlg-body">
          {side}
          <div className="imp-stage-wrap">
            <AnimatePresence mode="popLayout" initial={false} custom={direction}>
              <motion.section
                className="dlg-main"
                key={stageKey}
                aria-label={mainLabel}
                custom={direction}
                variants={stageVariants}
                initial="enter"
                animate="center"
                exit="exit"
                transition={stageTransition}
              >
                {main}
              </motion.section>
            </AnimatePresence>
          </div>
        </div>
        {foot}
      </Modal>
      {asking && (
        <ToolDraftQuestion
          key={asking.toolId}
          toolId={asking.toolId}
          why="You changed this tool and have not saved it. The import replaces it. Undo of the import brings back what you save here."
          cancelLabel="Cancel"
          onAnswer={(answer) => (answer ? void doImport(new Map(asking.answers).set(asking.toolId, answer)) : setAsking(null))}
        />
      )}
    </>
  );
}

function namesOf(ws: ReturnType<typeof readWorkspace>, kind: ImportItem["kind"]): string[] {
  switch (kind) {
    case "collection":
      return ws.collections.map((c) => c.name);
    case "environment":
      return ws.environments.map((c) => c.name);
    case "suite":
      return ws.suites.map((c) => c.name);
    case "flow":
      return ws.flows.map((c) => c.name);
    case "tool":
      return ws.tools.map((c) => c.name);
    case "project":
      return (ws.projects ?? []).map((c) => c.name);
    default:
      return [];
  }
}

interface DetailProps {
  choice: ImportChoice;
  clash: boolean;
  takenName: string;
  environments: readonly Environment[];
  importedEnvironments: ReadonlyMap<string, Environment>;
  unlocked: boolean;
  onChange: (c: Partial<ImportChoice>) => void;
  revealed: ReadonlySet<string>;
  onToggleReveal: (itemKey: string, rowId: string) => void;
}

function ItemDetail({ choice, clash, takenName, environments, importedEnvironments, unlocked, onChange, revealed, onToggleReveal }: DetailProps) {
  const { item } = choice;
  const note = originNote(item);
  const canRename = item.kind !== "certificates";
  const wanted = choice.name.trim() || item.name;
  // What the variables will look like after import, so the Secret column matches the "Mark secret-looking values" box.
  const vars = useMemo(() => {
    if (!item.environment) return [];
    const env = choice.markSecrets ? markSecretLooking(item.environment) : item.environment;
    return env.vars.filter((v) => v.key.trim() !== "");
  }, [item.environment, choice.markSecrets]);

  return (
    <>
      {clash && (
        <div className="dlg-banner danger" role="alert">
          <AlertIcon size={14} />
          <span className="dlg-banner-text">
            <strong>
              {KIND_ARTICLE[item.kind]} named {wanted} already exists.
            </strong>{" "}
            Choose what to do.
          </span>
        </div>
      )}
      <div className="dlg-section">
        <div className="dlg-section-head">
          <span className="dlg-label">Details</span>
          <span className="dlg-pill">{KIND_LABELS[item.kind]}</span>
        </div>
        <div className="dlg-field">
          <label className="dlg-field-label" htmlFor="imp-name">
            Name
          </label>
          {canRename ? (
            <input id="imp-name" type="text" value={choice.name} onChange={(e) => onChange({ name: e.target.value })} disabled={!choice.checked} />
          ) : (
            <span className="dlg-static">{item.name}</span>
          )}
        </div>
        {clash && (
          <div className="dlg-field">
            <span className="dlg-field-label" id="imp-exists-label">
              If it exists
            </span>
            <Segmented<Resolution>
              label={`If a ${KIND_NOUN[item.kind]} with this name exists`}
              value={choice.resolution}
              onChange={(resolution) => onChange({ resolution })}
              options={resolutionsFor(item.kind).map((r) => ({ value: r, label: RESOLUTION_LABELS[r], title: RESOLUTION_HINTS[r] }))}
            />
            <span className={choice.resolution === null ? "imp-needed" : "dlg-hint"}>
              {choice.resolution === null ? "Nothing is chosen yet." : choice.resolution === "keep-both" ? `Added as “${takenName}”.` : RESOLUTION_HINTS[choice.resolution]}
            </span>
          </div>
        )}
        {item.kind === "environment" && (
          <div className="imp-checks">
            <label className="dlg-check">
              <input type="checkbox" checked={choice.isProduction} disabled={!choice.checked} onChange={(e) => onChange({ isProduction: e.target.checked })} />
              <span>
                Production environment <span className="dlg-hint">Asks before a send or run goes here.</span>
              </span>
            </label>
            <label className="dlg-check">
              <input type="checkbox" checked={choice.markSecrets} disabled={!choice.checked} onChange={(e) => onChange({ markSecrets: e.target.checked })} />
              <span>
                Mark secret-looking values <span className="dlg-hint">Names like token, key, secret, password. Postman secret variables are always secret.</span>
              </span>
            </label>
          </div>
        )}
        <p className="dlg-hint imp-source">
          {item.detail} · {item.format} · {item.file}
          {!choice.checked && " · Not imported unless you check it in the list."}
        </p>
        {note && <p className="dlg-hint">{note}</p>}
      </div>
      {item.kind === "tool" && item.needs && item.needs.length > 0 && (
        <ToolNeedsSetup environment={item.tool!.settings.environment} toolName={choice.name.trim() || item.name} needs={item.needs} environments={environments} importedEnvironments={importedEnvironments} setup={choice.setup} disabled={!choice.checked} onChange={(setup) => onChange({ setup })} />
      )}
      {unlocked && (
        <div className="dlg-banner" role="status">
          <AlertIcon size={14} />
          <span className="dlg-banner-text">{lostLockNote(choice.name.trim() || item.name)}</span>
        </div>
      )}
      {choice.checked && item.warnings.length > 0 && (
        <div className="dlg-banner" role="status">
          <AlertIcon size={14} />
          <ul className="imp-warn-list dlg-banner-text">
            {item.warnings.map((w, i) => (
              <li key={i}>{w}</li>
            ))}
          </ul>
        </div>
      )}
      {item.kind === "environment" && (
        <div className="dlg-section grow">
          <div className="dlg-section-head">
            <span className="dlg-label">Variables ({vars.length})</span>
          </div>
          <div className="dlg-scroll">
            <table className="dlg-table">
              <thead>
                <tr>
                  <th style={{ width: "34%" }}>Variable</th>
                  <th>Value</th>
                  <th className="col-secret">Secret</th>
                  <th className="col-show">Show</th>
                </tr>
              </thead>
              <tbody>
                {vars.map((v) => {
                  const shown = revealed.has(revealKey(item.key, v.id));
                  return (
                    <tr key={v.id}>
                      <td>
                        <span className="dlg-static mono" title={v.key}>
                          {v.key}
                        </span>
                      </td>
                      <td>
                        <span className="dlg-static mono" title={v.secret && !shown ? undefined : v.value}>
                          {v.secret && !shown ? "••••••••" : v.value}
                        </span>
                      </td>
                      <td className="col-secret">{v.secret ? "Yes" : "–"}</td>
                      <td className="col-show">{v.secret && <RevealButton shown={shown} onToggle={() => onToggleReveal(item.key, v.id)} subject={v.key} />}</td>
                    </tr>
                  );
                })}
                {vars.length === 0 && (
                  <tr>
                    <td colSpan={4} className="muted">
                      No variables.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </>
  );
}
