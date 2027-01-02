import { useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { ChevronDown, ChevronRight, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import { Collapse } from "../Collapse";
import { SecretStatusBanner, useSecretInputsDisabled } from "../shell/SecretStatusBanner";
import { hasSecretVars } from "../../lib/secretsUi";
import { useSidePanelSlot } from "../shell/SidePanelSlot";
import { ENV_COLOR_VARS, type Environment } from "../../lib/environments";
import { maskSecrets, SECRET_MASK, storedSecrets } from "../../lib/secrets";
import { load, save } from "../../lib/storage";
import { variableIndex, type SidebarEnvGroup, type SidebarEnvRow } from "../../lib/variables";
import { closeSidePanel, useSidePanels } from "../../lib/sidePanels";
import { useVariables, type PanelVariablesApi } from "./VariablesContext";
import { ExitAside } from "../ExitAside";
import "./variables.css";
import "../panelsSidebarMotion.css";

const PANEL_KEY = "rest-runner.variables-panel";

export type VariablesFilter = "request" | "all";

/** How the list is shown. Whether the panel is open lives in lib/sidePanels. All three sections share this. */
export interface VariablesView {
  filter: VariablesFilter;
  othersOpen: boolean;
}

function readView(): VariablesView {
  const s = load<Partial<VariablesView>>(PANEL_KEY, {});
  return { filter: s.filter === "all" ? "all" : "request", othersOpen: s.othersOpen === true };
}

let view: VariablesView = readView();
const viewListeners = new Set<() => void>();

function patchView(patch: Partial<VariablesView>) {
  view = { ...view, ...patch };
  save(PANEL_KEY, { ...load<Record<string, unknown>>(PANEL_KEY, {}), ...view });
  viewListeners.forEach((l) => l());
}

/** Shows the list for the open request, case or flow only. Used when the Variables button is clicked from a placeholder. */
export function showOwnVariables() {
  patchView({ filter: "request" });
}

/** Shows every variable, script variables included. Used by the "N script variables" link under the script editor. */
export function showAllVariables() {
  patchView({ filter: "all" });
}

function useView(): VariablesView {
  return useSyncExternalStore(
    (l) => {
      viewListeners.add(l);
      return () => viewListeners.delete(l);
    },
    () => view,
  );
}

interface Props {
  /** Names the open request, case or flow uses, in order of appearance. */
  used: string[];
  /** Names the tool fills from its own inputs (Tools). Listed read-only: they are not environment variables. */
  inputs?: string[];
  /** What the list is scoped to, as the first toggle says it: "This request", "This case", "This flow". */
  scope: string;
  /** Script variables only exist in requests. */
  showScript?: boolean;
  /** Overrides the Requests context, for sections that have no hover card. */
  api?: PanelVariablesApi;
  onEditEnvironments: (varId?: string) => void;
  onSwitchEnvironment: (id: string) => void;
}

function EnvDot({ env }: { env: Environment }) {
  const color = env.color && env.color !== "none" ? ENV_COLOR_VARS[env.color] : "var(--muted)";
  return <span className="env-dot" style={{ background: color }} aria-hidden />;
}

/** A value that turns into an input on click. Enter or leaving saves, Esc cancels. */
function InlineValue({ value, secret, label, onSave }: { value: string; secret: boolean; label: string; onSave: (v: string) => void }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  const [reveal, setReveal] = useState(false);
  const secrets = storedSecrets();
  const waiting = useSecretInputsDisabled() && secret;
  const shown = secret ? (value ? SECRET_MASK : "") : maskSecrets(value, secrets);
  const done = (commit: boolean) => {
    setEditing(false);
    if (commit && draft !== value) onSave(draft);
  };
  if (editing) {
    return (
      <Input
        className="variables-input mono h-6 text-xs"
        autoFocus
        type={secret && !reveal ? "password" : "text"}
        aria-label={`Value of ${label}`}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => done(true)}
        onKeyDown={(e) => {
          if (e.key === "Enter") done(true);
          else if (e.key === "Escape") {
            e.preventDefault();
            done(false);
          }
        }}
      />
    );
  }
  return (
    <span className="variables-value-wrap min-w-0 flex-1 gap-2">
      <Button
        type="button"
        variant="ghost"
        size="xs"
        className="variables-value mono h-auto min-h-0 min-w-0 max-w-full flex-1 justify-start overflow-hidden px-1 py-0 text-left font-normal"
        title={waiting ? "Loading secret values from the keychain" : secret ? "Secret. Click to edit" : shown ? `${shown}\n\nClick to edit` : "Click to edit"}
        disabled={waiting}
        onClick={() => {
          setDraft(value);
          setEditing(true);
        }}
        aria-label={`Edit ${label}`}
      >
        <span className="min-w-0 flex-1 overflow-hidden text-ellipsis whitespace-nowrap">
          {reveal && secret ? value || <span className="muted">empty</span> : shown || <span className="muted">empty</span>}
        </span>
      </Button>
      {secret && (
        <Button type="button" variant="link" size="xs" className="link-btn small" onClick={() => setReveal((r) => !r)} aria-pressed={reveal} aria-label={`${reveal ? "Hide" : "Show"} ${label}`}>
          {reveal ? "Hide" : "Show"}
        </Button>
      )}
    </span>
  );
}

/** A name with no value yet: type one and add it to the active environment. */
function MissingRow({ name, envName, onAdd }: { name: string; envName: string | null; onAdd: (value: string, secret: boolean) => void }) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState("");
  const [secret, setSecret] = useState(false);
  const waiting = useSecretInputsDisabled() && secret;
  const submit = () => {
    if (waiting) return;
    onAdd(value, secret);
    setOpen(false);
  };
  return (
    <li className="variables-missing">
      <div className="variables-row">
        <code className="var-chip">{name}</code>
        <span className="warn small">no value</span>
        {!open && (
          <Button type="button" variant="link" size="xs" className="link-btn small h-auto p-0" onClick={() => setOpen(true)}>
            {envName ? `Add to ${envName}` : "Create Environment 1 and add"}
          </Button>
        )}
      </div>
      {open && (
        <div className="variables-add">
          <Input
            className="variables-input mono h-7 text-xs"
            autoFocus
            type={secret ? "password" : "text"}
            disabled={waiting}
            placeholder={envName ? `Value for ${envName}` : "Value"}
            aria-label={`Value of ${name}`}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") submit();
              else if (e.key === "Escape") {
                e.preventDefault();
                setOpen(false);
              }
            }}
          />
          <Label className="small inline-flex cursor-pointer items-center gap-1.5 font-normal text-foreground">
            <Checkbox checked={secret} onCheckedChange={(c) => setSecret(c === true)} /> Secret
          </Label>
          <Button type="button" variant="link" size="xs" className="link-btn small h-auto p-0" onClick={submit}>
            Add
          </Button>
        </div>
      )}
    </li>
  );
}

function AddVariable({ envName, onAdd }: { envName: string; onAdd: (name: string, value: string, secret: boolean) => void }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [value, setValue] = useState("");
  const [secret, setSecret] = useState(false);
  const waiting = useSecretInputsDisabled() && secret;
  const submit = () => {
    if (name.trim() === "" || waiting) return;
    onAdd(name.trim(), value, secret);
    setName("");
    setValue("");
    setSecret(false);
    setOpen(false);
  };
  const keys = (e: React.KeyboardEvent) => {
    if (e.key === "Enter") submit();
    else if (e.key === "Escape") {
      e.preventDefault();
      setOpen(false);
    }
  };
  if (!open)
    return (
      <Button type="button" variant="link" size="xs" className="link-btn small variables-add-link" onClick={() => setOpen(true)}>
        + Add variable
      </Button>
    );
  return (
    <div className="variables-add">
      <Input className="variables-input mono h-7 text-xs" autoFocus placeholder="name" aria-label="Variable name" value={name} onChange={(e) => setName(e.target.value)} onKeyDown={keys} />
      <Input className="variables-input mono h-7 text-xs" type={secret ? "password" : "text"} disabled={waiting} placeholder={`value in ${envName}`} aria-label="Variable value" value={value} onChange={(e) => setValue(e.target.value)} onKeyDown={keys} />
      <Label className="small inline-flex cursor-pointer items-center gap-1.5 font-normal text-foreground">
        <Checkbox checked={secret} onCheckedChange={(c) => setSecret(c === true)} /> Secret
      </Label>
      <Button type="button" variant="link" size="xs" className="link-btn small h-auto p-0" onClick={submit} disabled={name.trim() === ""}>
        Add
      </Button>
    </div>
  );
}

function EnvRows({ group, api }: { group: SidebarEnvGroup; api: PanelVariablesApi }) {
  const row = (r: SidebarEnvRow) => {
    return (
      <li key={r.varId} className={`variables-row ${r.overriddenBy ? "overridden" : ""}`}>
        <code className="var-chip">{r.name}</code>
        <InlineValue
          value={r.value}
          secret={r.secret}
          label={r.name}
          onSave={(v) => api.setValue(r.name, { kind: "env", envId: group.env.id, envName: group.env.name, varId: r.varId, value: r.value, secret: r.secret, active: group.env.id === api.activeEnvId }, v)}
        />
        {r.overriddenBy ? <span className="tag">{r.overriddenBy === "script" ? "by Script" : "by later row"}</span> : r.used ? <span className="tag">used</span> : <span />}
      </li>
    );
  };
  return <ul className="variables-list">{group.rows.map(row)}</ul>;
}

/** The Variables sidebar: every variable by priority, editable in place. */
export function VariablesPanel({ used, inputs, scope, showScript = true, api: given, onEditEnvironments, onSwitchEnvironment }: Props) {
  const fromContext = useVariables();
  const api = given ?? fromContext;
  const state = { ...useView(), open: useSidePanels().variables };
  const onState = patchView;
  const onClose = () => {
    if (document.getElementById("variables-panel")?.contains(document.activeElement)) document.querySelector<HTMLElement>("[data-variables-trigger]")?.focus();
    closeSidePanel("variables");
  };
  const slot = useSidePanelSlot();
  const ref = useRef<HTMLElement>(null);
  const [nameFilter, setNameFilter] = useState("");


  const groups = useMemo(
    () => (api ? variableIndex(api.environments, api.activeEnvId, api.scriptVars, state.filter === "request" ? used : null) : null),
    [api, state.filter, used],
  );
  // Missing placeholders belong to the open request, so they show in All too.
  const usedMissing = useMemo(() => (api ? variableIndex(api.environments, api.activeEnvId, api.scriptVars, used).missing : []), [api, used]);
  if (!api || !groups || !state.open || !slot) return null;

  const activeEnv = api.environments.find((e) => e.id === api.activeEnvId) ?? null;
  const needle = nameFilter.trim().toLowerCase();
  const match = (name: string) => needle === "" || name.toLowerCase().includes(needle);
  const narrow = (g: SidebarEnvGroup): SidebarEnvGroup => ({ ...g, rows: g.rows.filter((r) => match(r.name)) });
  const missing = usedMissing.filter(match);
  const script = showScript ? groups.script.filter((r) => match(r.name)) : [];
  const active = groups.active ? narrow(groups.active) : null;
  const others = groups.others.map(narrow).filter((g) => g.rows.length > 0);
  const nothing = missing.length === 0 && script.length === 0 && !active?.rows.length && others.length === 0;

  return createPortal(
    <ExitAside
      ref={ref}
      className="variables-panel docked rr-overlay-panel"
      aria-label="Variables"
      id="variables-panel"
      onKeyDown={(e) => {
        if (e.key === "Escape" && !e.defaultPrevented) {
          e.preventDefault();
          onClose();
        }
      }}
    >
      <div className="variables-panel-head">
        <strong>Variables</strong>
        {activeEnv ? (
          <span className="muted small variables-env-name">
            <EnvDot env={activeEnv} /> {activeEnv.name || "(unnamed)"}
          </span>
        ) : (
          <span className="muted small">No environment</span>
        )}
        <Button type="button" variant="ghost" size="icon-xs" className="icon-btn" onClick={onClose} aria-label="Close Variables" title="Close (Esc)">
          <X className="size-3.5" />
        </Button>
      </div>
      <div className="variables-panel-tools">
        <div className="seg-toggle inline-flex rounded-md border border-border bg-muted p-0.5" role="group" aria-label="Which variables to list">
          <Button type="button" variant={state.filter === "request" ? "secondary" : "ghost"} size="xs" className={cn("h-6 border-0 shadow-none", state.filter === "request" && "on bg-popover text-foreground shadow-xs")} aria-pressed={state.filter === "request"} onClick={() => onState({ filter: "request" })}>
            {scope}
          </Button>
          <Button type="button" variant={state.filter === "all" ? "secondary" : "ghost"} size="xs" className={cn("h-6 border-0 shadow-none", state.filter === "all" && "on bg-popover text-foreground shadow-xs")} aria-pressed={state.filter === "all"} onClick={() => onState({ filter: "all" })}>
            All
          </Button>
        </div>
        <Input className="variables-input h-7 text-xs" placeholder="Filter by name" aria-label="Filter variables by name" value={nameFilter} onChange={(e) => setNameFilter(e.target.value)} />
      </div>

      <div className="variables-panel-body">
        <SecretStatusBanner variant="panel" hasSecrets={hasSecretVars(api.environments)} />
        {missing.length > 0 && (
          <section>
            <div className="variables-head">
              <span className="section-title">Missing</span>
              <Badge variant="warning" className="tag warn px-1.5 py-0 text-[10px]">{missing.length}</Badge>
            </div>
            <ul className="variables-list">
              {missing.map((name) => (
                <MissingRow key={name} name={name} envName={activeEnv ? activeEnv.name || "(unnamed)" : null} onAdd={(value, secret) => api.add(name, value, secret)} />
              ))}
            </ul>
          </section>
        )}

        {inputs && inputs.length > 0 && (
          <section>
            <div className="variables-head">
              <span className="section-title">Tool inputs</span>
            </div>
            <ul className="variables-list">
              {inputs.map((name) => (
                <li key={name} className="variables-row">
                  <code className="var-chip">{name}</code>
                  <span className="muted small">typed on the tool's page</span>
                  <span className="tag">input</span>
                </li>
              ))}
            </ul>
          </section>
        )}

        {showScript && (script.length > 0 || state.filter === "all") && (
          <section>
            <div className="variables-head">
              <span className="section-title">Script variables</span>
              {script.length > 0 && (
                <Button type="button" variant="link" size="xs" className="link-btn small h-auto p-0" onClick={api.clearAllScript} title="Forget every variable scripts have set">
                  Clear all
                </Button>
              )}
            </div>
            {script.length === 0 ? (
              <p className="muted small">None yet. Scripts set these with rr.vars.set.</p>
            ) : (
              <ul className="variables-list">
                {script.map((r) => (
                  <li key={r.name} className="variables-row">
                    <code className="var-chip">{r.name}</code>
                    <InlineValue value={r.value} secret={false} label={r.name} onSave={(v) => api.setValue(r.name, { kind: "script", value: r.value }, v)} />
                    <span className="tag">
                      {r.hidesEnv ? "wins " : ""}
                      <Button type="button" variant="link" size="xs" className="link-btn small h-auto p-0" onClick={() => api.clearScript(r.name)} aria-label={`Clear ${r.name}`}>
                        Clear
                      </Button>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}

        <section>
          <div className="variables-head">
            <span className="section-title">{activeEnv ? <>Env · {activeEnv.name || "(unnamed)"} (active)</> : "Environment"}</span>
          </div>
          {active && active.rows.length > 0 ? (
            <EnvRows group={active} api={api} />
          ) : (
            <p className="muted small">{activeEnv ? (state.filter === "request" ? `Nothing here is used by ${scope.toLowerCase()}.` : "No variables yet.") : "Pick or create an environment to keep values."}</p>
          )}
          {activeEnv && <AddVariable envName={activeEnv.name || "(unnamed)"} onAdd={(name, value, secret) => api.add(name, value, secret)} />}
        </section>

        {others.length > 0 && (
          <section>
            <Button type="button" variant="ghost" size="xs" className="variables-fold h-auto w-full justify-start gap-1 px-0 py-1 font-medium text-muted-foreground hover:text-foreground" aria-expanded={state.othersOpen} onClick={() => onState({ othersOpen: !state.othersOpen })}>
              {state.othersOpen ? <ChevronDown className="size-3" /> : <ChevronRight className="size-3" />} Other environments ({others.length})
            </Button>
            <Collapse open={state.othersOpen}>
              {others.map((g) => (
                <div key={g.env.id} className="variables-other">
                  <div className="variables-head">
                    <span className="small">
                      <EnvDot env={g.env} /> {g.env.name || "(unnamed)"}
                    </span>
                    <Button type="button" variant="link" size="xs" className="link-btn small h-auto p-0" onClick={() => onSwitchEnvironment(g.env.id)}>
                      Switch to
                    </Button>
                  </div>
                  <EnvRows group={g} api={api} />
                </div>
              ))}
            </Collapse>
          </section>
        )}

        {nothing && activeEnv && state.filter === "request" && used.length === 0 && <p className="muted small">{scope} has no {"{{placeholders}}"}.</p>}
      </div>

      <div className="variables-panel-foot flex items-center gap-2 border-t border-[var(--border-hairline)] px-3 py-2.5">
        <Button type="button" variant="secondary" size="sm" onClick={() => onEditEnvironments()}>
          Edit environments…
        </Button>
      </div>
    </ExitAside>,
    slot,
  );
}
