import { AlertTriangle } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { buildMatrix, revealKey } from "../lib/envVars";
import { ENV_COLOR_VARS, type Environment } from "../lib/environments";
import { SecretValueInput } from "./SecretValueInput";
import { RevealButton } from "./shell/RevealButton";
import { useSecretInputsDisabled } from "./shell/SecretStatusBanner";

interface Props {
  environments: Environment[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onEdit: (envId: string, rowId: string, value: string) => void;
  onAdd: (envId: string, name: string) => void;
  revealed: ReadonlySet<string>;
  onToggleReveal: (envId: string, rowId: string) => void;
}

/** Variables (rows) by environment (columns). Scrolls inside its own box, header and first column stay put. */
export function EnvCompare({ environments, selectedId, onSelect, onEdit, onAdd, revealed, onToggleReveal }: Props) {
  const waiting = useSecretInputsDisabled();
  const matrix = buildMatrix(environments);

  if (matrix.rows.length === 0) return <p className="muted">No variables yet. Add some in “This environment”.</p>;

  return (
    <div className="dlg-scroll envdlg-matrix-scroll">
      <Table className="dlg-table envdlg-matrix" style={{ minWidth: `${150 + environments.length * 170}px` }}>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead className="envdlg-matrix-name">Variable</TableHead>
            {environments.map((env) => {
              const color = env.color && env.color !== "none" ? ENV_COLOR_VARS[env.color] : undefined;
              return (
                <TableHead key={env.id} className={cn(env.id === selectedId && "sel")}>
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    className="dlg-th-btn h-auto justify-start gap-1.5 px-1 py-0.5 font-medium"
                    onClick={() => onSelect(env.id)}
                    aria-pressed={env.id === selectedId}
                    title={`Select ${env.name || "(unnamed)"}`}
                  >
                    <span className={`dlg-dot${color ? "" : " none"}`} style={color ? { background: color } : undefined} aria-hidden />
                    <span className="dlg-item-name">{env.name || "(unnamed)"}</span>
                    {env.isProduction === true && (
                      <Badge variant="destructive" className="env-prod-badge px-1.5 py-0 text-[10px]">
                        PROD
                      </Badge>
                    )}
                  </Button>
                </TableHead>
              );
            })}
          </TableRow>
        </TableHeader>
        <TableBody>
          {matrix.rows.map((row) => (
            <TableRow key={row.name}>
              <TableCell className="envdlg-matrix-name" title={row.name}>
                <span className="dlg-static mono">{row.name}</span>
              </TableCell>
              {row.cells.map((cell, i) => {
                const env = environments[i];
                const sel = env.id === selectedId ? "sel" : "";
                if (!cell.row) {
                  return (
                    <TableCell key={env.id} className={sel}>
                      <div className="envdlg-missing flex items-center justify-between gap-2">
                        <span className="envdlg-missing-label inline-flex items-center gap-1 text-xs text-warning">
                          <AlertTriangle className="size-3" />
                          Missing
                        </span>
                        <Button
                          type="button"
                          variant="ghost"
                          size="xs"
                          className="envdlg-add"
                          onClick={() => onAdd(env.id, row.name)}
                          aria-label={`Add ${row.name} to ${env.name || "(unnamed)"}`}
                        >
                          + Add
                        </Button>
                      </div>
                    </TableCell>
                  );
                }
                const shown = revealed.has(revealKey(env.id, cell.row.id));
                const secret = cell.row.secret === true;
                return (
                  <TableCell key={env.id} className={sel}>
                    <div className="envdlg-cell flex items-center gap-1">
                      <SecretValueInput
                        value={cell.row.value}
                        secret={secret}
                        shown={shown}
                        disabled={secret && waiting}
                        autoComplete={secret ? "new-password" : undefined}
                        spellCheck={false}
                        aria-label={`${row.name} in ${env.name || "(unnamed)"}${secret ? " (secret)" : ""}`}
                        onChange={(e) => onEdit(env.id, cell.row!.id, e.target.value)}
                        className="h-7 font-mono text-xs"
                      />
                      {secret && <RevealButton shown={shown} onToggle={() => onToggleReveal(env.id, cell.row!.id)} subject={`${row.name} in ${env.name || "(unnamed)"}`} />}
                    </div>
                  </TableCell>
                );
              })}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
