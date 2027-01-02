import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { AlertTriangle, Search, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import { ENV_COLORS, ENV_COLOR_VARS, looksUnprotected, newEnvironment, renameEnvironment, type Environment, type EnvColor } from "../lib/environments";
import { deleteEnvironment, deleteVariable, type UndoableDelete } from "../lib/envUndo";
import { addMissingVar, buildMatrix, findDuplicateNames, joinRowNumbers, revealKey, setVarValue } from "../lib/envVars";
import { filterEnvs } from "../lib/envPicker";
import { openImportDialog } from "../lib/importDialog";
import { EnvCompare } from "./EnvCompare";
import { EnvVarsTable } from "./EnvVarsTable";
import { Segmented } from "./shell/Segmented";
import { useToast } from "./shell/Toast";
import type { EnvironmentsChange } from "./useEnvironments";
import "./dlg.css";
import "./environmentEditor.css";

interface Props {
  environments: Environment[];
  activeId: string | null;
  /** A function is applied at once, to the list the app holds then, even after this dialog has closed. */
  onChange: (change: EnvironmentsChange) => void;
  onClose: () => void;
  /** Open on the environment holding this variable row and put the cursor in its value. */
  focusVarId?: string;
}

type View = "this" | "compare";

/** Below this dialog width the Compare matrix has no room, so only "This environment" is offered. */
export const COMPARE_MIN_WIDTH = 640;

const colorLabel = (c: EnvColor) => (c === "none" ? "No colour" : `${c[0].toUpperCase()}${c.slice(1)}`);
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** A dialog for adding, renaming, editing and deleting environments, and comparing their variables. */
export function EnvironmentEditor({ environments, activeId, onChange, onClose, focusVarId }: Props) {
  const toast = useToast();
  const body = useRef<HTMLDivElement>(null);
  const [selectedId, setSelectedId] = useState<string | null>(
    () => environments.find((e) => focusVarId && e.vars.some((v) => v.id === focusVarId))?.id ?? activeId ?? environments[0]?.id ?? null,
  );
  const [view, setView] = useState<View>("this");
  const [query, setQuery] = useState("");
  // Secret values that are showing, as `envId:rowId`. Lives only while the dialog is open; never saved or exported.
  const [revealed, setRevealed] = useState<Set<string>>(new Set());
  const [width, setWidth] = useState<number | null>(null);

  useEffect(() => {
    if (focusVarId) document.querySelector<HTMLInputElement>(`[data-row-value="${focusVarId}"]`)?.focus();
  }, [focusVarId]);

  useEffect(() => {
    const el = body.current;
    if (!el) return;
    setWidth(el.clientWidth);
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const selected = environments.find((e) => e.id === selectedId) ?? null;
  const canCompare = (width === null || width >= COMPARE_MIN_WIDTH) && environments.length > 0;
  const mode: View = canCompare ? view : "this";

  const duplicates = useMemo(() => findDuplicateNames(selected?.vars ?? []), [selected]);
  const missing = useMemo(() => (mode === "compare" ? buildMatrix(environments).missing : 0), [mode, environments]);
  const dupCount = duplicates.groups.length;
  const shownEnvs = useMemo(() => filterEnvs(environments, query), [environments, query]);

  const update = (env: Environment) => onChange(environments.map((e) => (e.id === env.id ? env : e)));
  const toggleReveal = (envId: string, rowId: string) =>
    setRevealed((r) => {
      const next = new Set(r);
      const key = revealKey(envId, rowId);
      if (!next.delete(key)) next.add(key);
      return next;
    });

  const add = () => {
    const env = newEnvironment(`Environment ${environments.length + 1}`);
    onChange([...environments, env]);
    setSelectedId(env.id);
    setQuery("");
  };

  const duplicate = (env: Environment) => {
    const copy = { ...structuredClone(env), id: newEnvironment("").id, name: `${env.name} copy` };
    onChange([...environments, copy]);
    setSelectedId(copy.id);
  };

  const offerUndo = (message: string, deleted: UndoableDelete, restored?: () => void) =>
    toast.show({
      message,
      onExpire: deleted.expire,
      onUndo: () => {
        let done = false;
        onChange((current) => {
          const next = deleted.undo(current);
          done = next !== null;
          return next ?? current;
        });
        if (done) restored?.();
        return done;
      },
    });

  const remove = (env: Environment) => {
    const deleted = deleteEnvironment(environments, env.id);
    if (!deleted) return;
    onChange(deleted.environments);
    setSelectedId(deleted.environments[0]?.id ?? null);
    offerUndo(`Deleted environment "${env.name || "(unnamed)"}"`, deleted, () => setSelectedId(env.id));
  };

  const removeVariable = (envId: string, rowId: string) => {
    const name = environments.find((e) => e.id === envId)?.vars.find((v) => v.id === rowId)?.key;
    const deleted = deleteVariable(environments, envId, rowId);
    if (!deleted) return;
    onChange(deleted.environments);
    setRevealed((r) => new Set([...r].filter((key) => key !== revealKey(envId, rowId))));
    offerUndo(`Deleted variable "${name || "(unnamed)"}"`, deleted);
  };

  const swatches = useRef<HTMLDivElement>(null);
  /** Roving radio group: arrows move and choose, Home and End jump to the ends. */
  const onSwatchKey = (e: KeyboardEvent, env: Environment) => {
    const keys: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };
    const at = Math.max(0, ENV_COLORS.indexOf(env.color ?? "none"));
    let next: number;
    if (e.key === "Home") next = 0;
    else if (e.key === "End") next = ENV_COLORS.length - 1;
    else if (keys[e.key]) next = (at + keys[e.key] + ENV_COLORS.length) % ENV_COLORS.length;
    else return;
    e.preventDefault();
    update({ ...env, color: ENV_COLORS[next] });
    requestAnimationFrame(() => swatches.current?.querySelector<HTMLElement>(`[data-color="${ENV_COLORS[next]}"]`)?.focus());
  };

  const goToDuplicate = () => {
    const group = duplicates.groups[0];
    const last = group && selected?.vars[group.rows[group.rows.length - 1] - 1];
    if (!last) return;
    const input = document.querySelector<HTMLInputElement>(`[data-row-name="${last.id}"]`);
    input?.scrollIntoView?.({ block: "center" });
    input?.focus();
  };

  const firstGroup = duplicates.groups[0];
  const pills = (
    <>
      {dupCount > 0 && (
        <Badge variant="destructive" className="dlg-pill danger">
          <AlertTriangle className="size-3" />
          {plural(dupCount, "duplicate name")}
        </Badge>
      )}
      {missing > 0 && (
        <Badge variant="warning" className="dlg-pill warn">
          <AlertTriangle className="size-3" />
          {plural(missing, "missing value")}
        </Badge>
      )}
    </>
  );

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent showCloseButton={false} aria-label="Environments" className="dlg-modal envdlg max-w-5xl sm:max-w-5xl gap-0 overflow-hidden p-0">
        <div className="modal-head dlg-head border-b border-border px-5 py-3">
          <DialogTitle className="text-[15px] font-semibold">Environments</DialogTitle>
          {pills}
          <div className="dlg-head-actions flex items-center gap-2">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => {
                // The Import dialog is the same one everywhere. It sits above the other dialogs, so close this one first.
                onClose();
                openImportDialog();
              }}
            >
              Import…
            </Button>
            <Button type="button" variant="ghost" size="icon-sm" className="icon-btn" onClick={onClose} aria-label="Close">
              <X className="size-4" />
            </Button>
          </div>
        </div>
        <div className="dlg-body" ref={body}>
          <aside className="dlg-side border-r border-border bg-card/40" aria-label="Environments">
            <div className="envdlg-search relative">
              <Search className="size-3.5 text-muted-foreground" />
              <Input className="dlg-search h-7 text-xs" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search environments" aria-label="Search environments" spellCheck={false} />
            </div>
            <div className="dlg-side-list">
              {shownEnvs.map((e) => {
                const color = e.color && e.color !== "none" ? ENV_COLOR_VARS[e.color] : undefined;
                return (
                  <Button
                    key={e.id}
                    type="button"
                    variant={e.id === selectedId ? "secondary" : "ghost"}
                    size="sm"
                    className={cn("dlg-item h-auto w-full justify-start gap-2 rounded-md px-2 py-1.5 text-left font-normal", e.id === selectedId && "active bg-accent font-medium text-foreground")}
                    onClick={() => setSelectedId(e.id)}
                    aria-current={e.id === selectedId ? "true" : undefined}
                    title={e.name || "(unnamed)"}
                  >
                    <span className={`dlg-dot${color ? "" : " none"}`} style={color ? { background: color } : undefined} aria-hidden />
                    <span className="dlg-item-name">{e.name || "(unnamed)"}</span>
                    {e.isProduction === true && <Badge variant="destructive" className="env-prod-badge px-1.5 py-0 text-[10px]">PROD</Badge>}
                  </Button>
                );
              })}
              {shownEnvs.length === 0 && environments.length > 0 && <p className="muted small envdlg-none">No matching environments</p>}
            </div>
            <Button type="button" variant="secondary" size="sm" className="dlg-side-foot" onClick={add}>
              + New environment
            </Button>
          </aside>
          <section className="dlg-main" aria-label={selected ? `${selected.name || "(unnamed)"} details` : "Environment details"}>
            {selected ? (
              <>
                {mode === "this" && (
                  <div className="dlg-section">
                    <div className="dlg-section-head">
                      <span className="dlg-label">Details</span>
                      <div className="envdlg-detail-actions flex items-center gap-1.5">
                        <Button type="button" variant="ghost" size="xs" className="envdlg-action text-foreground/80 hover:bg-accent hover:text-foreground" onClick={() => duplicate(selected)}>
                          Duplicate
                        </Button>
                        <Button type="button" variant="ghost" size="xs" className="envdlg-action danger text-destructive/90 hover:bg-destructive/15 hover:text-destructive" onClick={() => remove(selected)}>
                          Delete
                        </Button>
                      </div>
                    </div>
                    <div className="dlg-field">
                      <Label className="dlg-field-label" htmlFor="envdlg-name">
                        Name
                      </Label>
                      <Input id="envdlg-name" type="text" value={selected.name} onChange={(e) => update(renameEnvironment(selected, e.target.value))} />
                    </div>
                    <div className="dlg-field envdlg-colour">
                      <span className="dlg-field-label" id="envdlg-colour-label">
                        Colour
                      </span>
                      <div className="envdlg-swatches" role="radiogroup" aria-labelledby="envdlg-colour-label" ref={swatches} onKeyDown={(e) => onSwatchKey(e, selected)}>
                        {ENV_COLORS.map((c) => (
                          <Button
                            key={c}
                            type="button"
                            variant="ghost"
                            size="icon-xs"
                            role="radio"
                            aria-checked={(selected.color ?? "none") === c}
                            aria-label={colorLabel(c)}
                            data-color={c}
                            tabIndex={(selected.color ?? "none") === c ? 0 : -1}
                            title={colorLabel(c)}
                            className={`env-swatch ${(selected.color ?? "none") === c ? "on" : ""} ${c === "none" ? "none" : ""}`}
                            style={c === "none" ? undefined : { background: ENV_COLOR_VARS[c as Exclude<EnvColor, "none">] }}
                            onClick={() => update({ ...selected, color: c })}
                          />
                        ))}
                      </div>
                      <span className="dlg-hint">The whole Send button takes this colour, and so do Run suite and Run.</span>
                    </div>
                    <div className="dlg-check flex items-start gap-2">
                      <Checkbox id="envdlg-prod" checked={selected.isProduction === true} onCheckedChange={(c) => update({ ...selected, isProduction: c === true })} className="mt-0.5" />
                      <Label htmlFor="envdlg-prod" className="cursor-pointer font-normal leading-relaxed text-foreground">
                        <span>
                          Production environment <span className="dlg-hint">Asks before a send, rows, a test suite, case, flow or tool action is started by hand (Settings, General). You set this yourself; the name is not checked.</span>
                          {looksUnprotected(selected) && <span className="dlg-hint envdlg-suggest"> This one looks like production but will send without asking. Turn this on to be asked first.</span>}
                        </span>
                      </Label>
                    </div>
                  </div>
                )}
                <div className="dlg-section grow">
                  <div className="dlg-section-head">
                    <span className="dlg-label">{mode === "compare" ? `Variables across ${plural(environments.length, "environment")}` : `Variables (${selected.vars.filter((v) => v.key.trim() !== "").length})`}</span>
                    {canCompare && (
                      <Segmented<View>
                        label="Variables view"
                        value={mode}
                        onChange={setView}
                        options={[
                          { value: "this", label: "This environment" },
                          { value: "compare", label: "Compare" },
                        ]}
                      />
                    )}
                  </div>
                  {mode === "this" ? (
                    <>
                      {firstGroup && (
                        <div className="dlg-banner danger" role="alert">
                          <AlertTriangle className="size-3.5 shrink-0" />
                          <span className="dlg-banner-text">
                            <strong>Duplicate variable name.</strong> <code>{firstGroup.name}</code> appears on rows {joinRowNumbers(firstGroup.rows)}. Only the last one is used.
                          </span>
                          <Button type="button" variant="secondary" size="xs" onClick={goToDuplicate}>
                            Go to row
                          </Button>
                        </div>
                      )}
                      <EnvVarsTable envId={selected.id} rows={selected.vars} onChange={(vars) => update({ ...selected, vars })} onRemove={(rowId) => removeVariable(selected.id, rowId)} duplicates={duplicates} revealed={revealed} onToggleReveal={toggleReveal} />
                      <p className="dlg-hint">
                        Use these anywhere in a request as {"{{name}}"}. In a request with rows, a column with the same name wins. Lock a value to mask it on screen and leave it out of exports.
                        {selected.vars.some((v) => v.secret) && " The eye shows one value in this environment until you close this dialog."}
                      </p>
                    </>
                  ) : (
                    <EnvCompare
                      environments={environments}
                      selectedId={selectedId}
                      onSelect={setSelectedId}
                      onEdit={(envId, rowId, value) => onChange(setVarValue(environments, envId, rowId, value))}
                      onAdd={(envId, name) => onChange(addMissingVar(environments, envId, name))}
                      revealed={revealed}
                      onToggleReveal={toggleReveal}
                    />
                  )}
                </div>
              </>
            ) : (
              <p className="muted">No environments yet. Add one to keep values like base URLs and tokens for Dev, Test and Prod in one place.</p>
            )}
          </section>
        </div>
        <div className="dlg-foot border-t border-border px-5 py-3">
          <span className="muted small">Changes save automatically</span>
          {pills}
          <span className="spacer" />
          <Button type="button" variant="secondary" size="sm" onClick={onClose}>Done</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
