import { useState } from "react";
import { CheckIcon } from "./shell/Icons";
import { RevealButton } from "./shell/RevealButton";
import type { Environment } from "../lib/environments";
import { setupEnvironment, type ToolSetup } from "../lib/importFlow";
import { describeNeeds, isDefinedIn, type ToolNeed } from "../lib/tools/toolsShare";
import type { Tool } from "../lib/tools/types";
import { looksSecret } from "../lib/importFormats";

interface Props {
  toolName: string;
  environment: Tool["settings"]["environment"];
  needs: ToolNeed[];
  environments: readonly Environment[];
  importedEnvironments?: ReadonlyMap<string, Environment>;
  setup: ToolSetup;
  disabled: boolean;
  onChange: (setup: ToolSetup) => void;
}

const NEW = "new";
const NONE = "none";
const FILE_LOCK = "file-lock";

export function ToolNeedsSetup({ toolName, environment, needs, environments, importedEnvironments, setup, disabled, onChange }: Props) {
  const [shown, setShown] = useState<ReadonlySet<string>>(new Set());
  const { target } = setup;
  const incoming = environment.kind === "locked" && environment.environmentId !== null
    ? importedEnvironments?.get(environment.environmentId)
    : undefined;
  const usingImportedLock = incoming !== undefined && setup.useImportedLock === true;
  const env = usingImportedLock ? incoming : setupEnvironment(setup, environments);
  const choice = usingImportedLock ? FILE_LOCK : target.kind === "existing" ? target.envId : target.kind === "new" ? NEW : NONE;
  const pick = (value: string) => {
    if (value === FILE_LOCK) onChange({ ...setup, useImportedLock: true });
    else if (value === NONE) onChange({ ...setup, useImportedLock: false, target: { kind: "none" } });
    else if (value === NEW) onChange({ ...setup, useImportedLock: false, target: { kind: "new", name: target.kind === "new" ? target.name : toolName } });
    else onChange({ ...setup, useImportedLock: false, target: { kind: "existing", envId: value } });
  };
  const setValue = (name: string, value: string) => onChange({ ...setup, values: { ...setup.values, [name]: value } });
  const toggle = (name: string) =>
    setShown((s) => {
      const next = new Set(s);
      if (!next.delete(name)) next.add(name);
      return next;
    });
  const setting = usingImportedLock || target.kind !== "none";
  const lock = environment.kind === "locked"
    ? environment.environmentId === null ? "No environment" : (incoming ?? environments.find((e) => e.id === environment.environmentId))?.name
    : undefined;
  const changesLock = !usingImportedLock && (target.kind === "new" || (target.kind === "existing" && (target.envId !== setup.defaultEnvironmentId || incoming !== undefined)));
  const missing = needs.filter((n) => !isDefinedIn(env, n.name));

  return (
    <div className="dlg-section">
      <div className="dlg-section-head">
        <span className="dlg-label">This tool needs</span>
      </div>
      <p className="imp-needs-line">This tool needs: {describeNeeds(needs)}</p>
      <p className="small muted">{changesLock ? "The tool will lock to the selected environment." : lock ? `The file locks this tool to ${lock}.` : "The tool will follow the app environment unless you choose another environment."}</p>
      <div className="dlg-field">
        <label className="dlg-field-label" htmlFor="imp-needs-env">
          Environment
        </label>
        <select id="imp-needs-env" value={choice} disabled={disabled} onChange={(e) => pick(e.target.value)}>
          {incoming && <option value={FILE_LOCK}>{incoming.name || "(unnamed)"} (imported)</option>}
          {environments.map((e) => (
            <option key={e.id} value={e.id}>
              {e.name || "(unnamed)"}
            </option>
          ))}
          <option value={NEW}>New environment…</option>
          <option value={NONE}>None: import the tool as it is</option>
        </select>
      </div>
      {!usingImportedLock && target.kind === "new" && (
        <div className="dlg-field">
          <label className="dlg-field-label" htmlFor="imp-needs-name">
            Name
          </label>
          <input id="imp-needs-name" type="text" value={target.name} disabled={disabled} onChange={(e) => onChange({ ...setup, target: { kind: "new", name: e.target.value } })} />
        </div>
      )}
      <table className="dlg-table" aria-label="Variables this tool needs">
        <thead>
          <tr>
            <th style={{ width: "34%" }}>Variable</th>
            <th>{setting ? "Value" : "Status"}</th>
          </tr>
        </thead>
        <tbody>
          {needs.map((n) => {
            const secret = n.secret || looksSecret(n.name);
            const defined = isDefinedIn(env, n.name);
            const label = `${n.name}${secret ? " (secret)" : ""}`;
            return (
              <tr key={n.name}>
                <td>
                  <span className="dlg-static mono" title={n.usedBy.length ? `Used by ${n.usedBy.join(", ")}` : undefined}>
                    {label}
                  </span>
                </td>
                <td>
                  {defined ? (
                    <span className="imp-needs-state">
                      <CheckIcon size={12} />
                      Already in {env?.name || "this environment"}
                    </span>
                  ) : setting ? (
                    <span className="imp-needs-value">
                      <input
                        type={secret && !shown.has(n.name) ? "password" : "text"}
                        value={setup.values[n.name] ?? ""}
                        disabled={disabled}
                        placeholder={secret ? "Secret value" : "Value"}
                        autoComplete="off"
                        spellCheck={false}
                        aria-label={`Value of ${n.name}`}
                        onChange={(e) => setValue(n.name, e.target.value)}
                      />
                      {secret && <RevealButton shown={shown.has(n.name)} onToggle={() => toggle(n.name)} subject={n.name} />}
                    </span>
                  ) : (
                    <span className="imp-needs-state missing">Not set up</span>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {setting && missing.length > 0 && (
        <p className="dlg-hint">
          {missing.length === 1 ? "A value left empty is not added." : "Values left empty are not added."} Secrets go to the system keychain, not into the file or plain storage.
        </p>
      )}
    </div>
  );
}
