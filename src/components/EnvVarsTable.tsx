import { useState } from "react";
import { Lock, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { emptyRow } from "../lib/defaults";
import { revealKey, type DuplicateReport } from "../lib/envVars";
import { newId } from "../lib/ids";
import type { KeyValue } from "../lib/types";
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
      <Table className="dlg-table envdlg-vars">
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead className="w-7 px-0" style={{ width: 28, paddingLeft: 0, paddingRight: 0 }} aria-label="Enabled" />
            <TableHead style={{ width: "34%", paddingLeft: 15 }}>Variable</TableHead>
            <TableHead style={{ paddingLeft: 15 }}>Value</TableHead>
            <TableHead className="col-secret">Secret</TableHead>
            {hasSecrets && <TableHead className="col-show">Show</TableHead>}
            <TableHead className="col-remove" aria-label="Delete" />
          </TableRow>
        </TableHeader>
        <TableBody>
          {displayRows.map((row, i) => {
            const isTrailing = i === displayRows.length - 1 && row.key === "" && row.value === "";
            const firstRow = duplicates.firstRowOf.get(row.id);
            const msgId = `envdlg-dup-${row.id}`;
            const shown = revealed.has(revealKey(envId, row.id));
            return [
              <TableRow key={row.id} id={`envdlg-row-${row.id}`} className={cn(!row.enabled && "disabled opacity-60")}>
                <TableCell className="w-7 px-0 py-1 text-center" style={{ width: 28, paddingLeft: 0, paddingRight: 0 }}>
                  {!isTrailing ? (
                    <Checkbox
                      checked={row.enabled}
                      onCheckedChange={(checked) => update(row.id, { enabled: checked === true })}
                      aria-label={`Use ${row.key || "variable"}`}
                    />
                  ) : (
                    <span className="inline-block size-4 shrink-0" aria-hidden="true" />
                  )}
                </TableCell>
                <TableCell className="py-1">
                  <div className="envdlg-name-cell flex items-center">
                    <Input
                      value={row.key}
                      placeholder={isTrailing ? "Add variable" : "Variable"}
                      data-row-name={row.id}
                      className={cn("h-7 font-mono text-xs", firstRow && "envdlg-dup border-destructive")}
                      aria-invalid={firstRow ? true : undefined}
                      aria-describedby={firstRow ? msgId : undefined}
                      aria-label={`Row ${i + 1} variable name`}
                      onChange={(e) => update(row.id, { key: e.target.value })}
                      spellCheck={false}
                    />
                  </div>
                </TableCell>
                <TableCell className="py-1">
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
                    className="h-7 font-mono text-xs"
                  />
                </TableCell>
                <TableCell className="col-secret py-1">
                  {!isTrailing && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      className={cn("icon-btn", row.secret && "on text-primary")}
                      onClick={() => update(row.id, { secret: row.secret ? undefined : true })}
                      aria-pressed={!!row.secret}
                      aria-label={row.secret ? `${row.key || "Variable"}: secret on` : `Mark ${row.key || "variable"} as secret`}
                      title={row.secret ? "Secret: masked on screen and left out of exports. Click to turn off." : "Mark as secret (mask it on screen, leave it out of exports)"}
                    >
                      <Lock className="size-3.5" />
                    </Button>
                  )}
                </TableCell>
                {hasSecrets && (
                  <TableCell className="col-show py-1">
                    {!isTrailing && row.secret && <RevealButton shown={shown} onToggle={() => onToggleReveal(envId, row.id)} subject={row.key || undefined} />}
                  </TableCell>
                )}
                <TableCell className="col-remove py-1">
                  {!isTrailing && (
                    <Button type="button" variant="ghost" size="icon-xs" className="icon-btn" onClick={() => onRemove(row.id)} title="Remove row" aria-label={`Remove row ${i + 1}`}>
                      <X className="size-3.5" />
                    </Button>
                  )}
                </TableCell>
              </TableRow>,
              firstRow ? (
                <TableRow key={`${row.id}-dup`} className="envdlg-dup-row">
                  <TableCell colSpan={hasSecrets ? 6 : 5} id={msgId} role="status" className="py-1 text-xs text-destructive">
                    Same name as row {firstRow}.{" "}
                    <Button type="button" variant="link" size="xs" className="link-btn" onClick={() => focusName(row.id)}>
                      Rename
                    </Button>
                    {" · "}
                    <Button type="button" variant="link" size="xs" className="link-btn" onClick={() => onRemove(row.id)}>
                      Remove this row
                    </Button>
                  </TableCell>
                </TableRow>
              ) : null,
            ];
          })}
        </TableBody>
      </Table>
    </div>
  );
}
