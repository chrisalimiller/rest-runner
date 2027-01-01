import { useState } from "react";
import { emptyRow } from "../lib/defaults";
import { revealKey, type DuplicateReport } from "../lib/envVars";
import { newId } from "../lib/ids";
import type { KeyValue } from "../lib/types";
import { LockIcon, CloseIcon } from "./shell/Icons";
import { SecretValueInput } from "./SecretValueInput";
import { RevealButton } from "./shell/RevealButton";
import { useSecretInputsDisabled } from "./shell/SecretStatusBanner";

interface Props {
  envId: string;
  rows: KeyValue[];
  onChange: (rows: KeyValue[]) => void;
  onRemove: (rowId: string) => void;
  duplicates: DuplicateReport;
  /** `envId:rowId` keys of secret values that are showing. Not saved. */
  revealed: ReadonlySet<string>;
  onToggleReveal: (envId: string, rowId: string) => void;
}

export function EnvVarsTable({ envId, rows, onChange, onRemove, duplicates, revealed, onToggleReveal }: Props) {
  const waiting = useSecretInputsDisabled();
  const [draftId, setDraftId] = useState(() => newId());

  const last = rows[rows.length - 1];
  const hasTrailing = !!last && last.key === "" && last.value === "";
  const displayRows: KeyValue[] = hasTrailing ? rows : [...rows, { id: draftId, key: "", value: "", enabled: true }];
  const hasSecrets = rows.some((r) => r.secret);

  const update = (id: string, patch: Partial<KeyValue>) => {
    const isDraft = !hasTrailing && id === draftId;
    const next = isDraft
      ? [...rows, { id: draftId, key: "", value: "", enabled: true, ...patch }]
      : rows.map((r) => (r.id === id ? { ...r, ...patch } : r));
    if (isDraft) setDraftId(newId());
    const nextLast = next[next.length - 1];
    if (!nextLast || nextLast.key !== "" || nextLast.value !== "") next.push(emptyRow());
    onChange(next);
  };
  const focusName = (id: string) => document.querySelector<HTMLInputElement>(`[data-row-name="${id}"]`)?.focus();

  return (
    <div className="dlg-scroll">
      <table className="dlg-table envdlg-vars">
        <thead>
          <tr>
            <th style={{ width: "34%" }}>Variable</th>
            <th>Value</th>
            <th className="col-secret">Secret</th>
            {hasSecrets && <th className="col-show">Show</th>}
            <th className="col-remove" aria-label="Delete" />
          </tr>
        </thead>
        <tbody>
          {displayRows.map((row, i) => {
            const isTrailing = i === displayRows.length - 1 && row.key === "" && row.value === "";
            const firstRow = duplicates.firstRowOf.get(row.id);
            const msgId = `envdlg-dup-${row.id}`;
            const shown = revealed.has(revealKey(envId, row.id));
            return [
              <tr key={row.id} id={`envdlg-row-${row.id}`} className={row.enabled ? "" : "disabled"}>
                <td>
                  <div className="envdlg-name-cell">
                    {!isTrailing && <input type="checkbox" checked={row.enabled} onChange={(e) => update(row.id, { enabled: e.target.checked })} aria-label={`Use ${row.key || "variable"}`} />}
                    <input
                      value={row.key}
                      placeholder={isTrailing ? "Add variable" : "Variable"}
                      data-row-name={row.id}
                      className={firstRow ? "envdlg-dup" : undefined}
                      aria-invalid={firstRow ? true : undefined}
                      aria-describedby={firstRow ? msgId : undefined}
                      aria-label={`Row ${i + 1} variable name`}
                      onChange={(e) => update(row.id, { key: e.target.value })}
                      spellCheck={false}
                    />
                  </div>
                </td>
                <td>
                  <SecretValueInput
                    value={row.value}
                    secret={!!row.secret}
                    shown={shown}
                    placeholder="Value"
                    data-row-value={row.id}
                    onChange={(e) => update(row.id, { value: e.target.value })}
                    spellCheck={false}
                    disabled={row.secret && waiting}
                    title={row.secret && waiting ? "Loading secret values from the keychain" : undefined}
                    autoComplete={row.secret ? "new-password" : undefined}
                    aria-label={row.secret ? `${row.key || "Variable"} value (secret)` : `${row.key || "Variable"} value`}
                  />
                </td>
                <td className="col-secret">
                  {!isTrailing && (
                    <button
                      className={`icon-btn ${row.secret ? "on" : ""}`}
                      onClick={() => update(row.id, { secret: row.secret ? undefined : true })}
                      aria-pressed={!!row.secret}
                      aria-label={row.secret ? `${row.key || "Variable"}: secret on` : `Mark ${row.key || "variable"} as secret`}
                      title={row.secret ? "Secret: masked on screen and left out of exports. Click to turn off." : "Mark as secret (mask it on screen, leave it out of exports)"}
                    >
                      <LockIcon />
                    </button>
                  )}
                </td>
                {hasSecrets && (
                  <td className="col-show">
                    {!isTrailing && row.secret && <RevealButton shown={shown} onToggle={() => onToggleReveal(envId, row.id)} subject={row.key || undefined} />}
                  </td>
                )}
                <td className="col-remove">
                  {!isTrailing && (
                    <button className="icon-btn" onClick={() => onRemove(row.id)} title="Remove row" aria-label={`Remove row ${i + 1}`}>
                      <CloseIcon />
                    </button>
                  )}
                </td>
              </tr>,
              firstRow ? (
                <tr key={`${row.id}-dup`} className="envdlg-dup-row">
                  <td colSpan={hasSecrets ? 5 : 4} id={msgId} role="status">
                    Same name as row {firstRow}.{" "}
                    <button type="button" className="link-btn" onClick={() => focusName(row.id)}>
                      Rename
                    </button>
                    {" · "}
                    <button type="button" className="link-btn" onClick={() => onRemove(row.id)}>
                      Remove this row
                    </button>
                  </td>
                </tr>
              ) : null,
            ];
          })}
        </tbody>
      </table>
    </div>
  );
}
