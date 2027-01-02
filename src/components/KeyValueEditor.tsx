import { useId, useState } from "react";
import { Lock, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { LiteralSecretBadge } from "./shell/LiteralSecretBadge";
import { useSecretInputsDisabled } from "./shell/SecretStatusBanner";
import { emptyRow } from "../lib/defaults";
import type { Vars } from "../lib/template";
import type { KeyValue } from "../lib/types";
import { PlaceholderInput } from "./PlaceholderInput";
import { RevealButton } from "./shell/RevealButton";

interface Props {
  rows: KeyValue[];
  onChange: (rows: KeyValue[]) => void;
  keyPlaceholder?: string;
  valuePlaceholder?: string;
  /** Adds a lock toggle per row; locked values show as dots with a reveal button (environment variables). */
  secrets?: boolean;
  /** Highlights {{placeholders}} in the value column: filled when this has a value for them, missing when not. */
  placeholderVars?: Vars;
  /** Row positions whose value holds a credential typed in plain text. They get a small warning badge. */
  literalRows?: ReadonlySet<number>;
}

/** Postman-style table of key/value rows. A blank row is always kept at the end. */
export function KeyValueEditor({ rows, onChange, keyPlaceholder = "Key", valuePlaceholder = "Value", secrets = false, placeholderVars, literalRows }: Props) {
  const waiting = useSecretInputsDisabled();
  const uid = useId();
  // Which secret rows are showing their value. Not saved.
  const [revealed, setRevealed] = useState<Set<string>>(new Set());
  const reveal = (id: string) =>
    setRevealed((r) => {
      const next = new Set(r);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  const update = (id: string, patch: Partial<KeyValue>) => {
    const next = rows.map((r) => (r.id === id ? { ...r, ...patch } : r));
    const last = next[next.length - 1];
    if (!last || last.key !== "" || last.value !== "") next.push(emptyRow());
    onChange(next);
  };

  const remove = (id: string) => {
    const next = rows.filter((r) => r.id !== id);
    onChange(next.length ? next : [emptyRow()]);
  };

  return (
    <Table className="kv">
      <TableHeader>
        <TableRow className="h-[calc(36px*var(--ui-scale,1))] hover:bg-transparent">
          <TableHead className="kv-check h-[calc(36px*var(--ui-scale,1))] w-8 border-b border-[var(--border-hairline)] px-2 py-0" />
          <TableHead className="h-[calc(36px*var(--ui-scale,1))] border-b border-[var(--border-hairline)] px-2 py-0">{keyPlaceholder}</TableHead>
          <TableHead className="h-[calc(36px*var(--ui-scale,1))] border-b border-[var(--border-hairline)] px-2 py-0">{valuePlaceholder}</TableHead>
          {secrets && <TableHead className="kv-secret h-[calc(36px*var(--ui-scale,1))] w-16 border-b border-[var(--border-hairline)] px-2 py-0" />}
          <TableHead className="kv-del h-[calc(36px*var(--ui-scale,1))] w-8 border-b border-[var(--border-hairline)] px-2 py-0" />
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((row, i) => {
          const isTrailing = i === rows.length - 1 && row.key === "" && row.value === "";
          const literal = literalRows?.has(i) === true;
          const hintId = `${uid}-literal-${row.id}`;
          return (
            <TableRow key={row.id} className={cn(!row.enabled && "disabled opacity-60")}>
              <TableCell className="kv-check w-8 px-2 py-1">
                {!isTrailing && (
                  <Checkbox
                    checked={row.enabled}
                    onCheckedChange={(checked) => update(row.id, { enabled: checked === true })}
                    aria-label="Enabled"
                  />
                )}
              </TableCell>
              <TableCell className="px-1.5 py-1">
                <Input
                  value={row.key}
                  placeholder={keyPlaceholder}
                  onChange={(e) => update(row.id, { key: e.target.value })}
                  spellCheck={false}
                  className="h-7 border-transparent bg-transparent font-mono text-xs shadow-none hover:border-border focus-visible:border-ring focus-visible:bg-background"
                />
              </TableCell>
              <TableCell className={cn("px-1.5 py-1", literal && "kv-literal")}>
                {placeholderVars && !row.secret ? (
                  <PlaceholderInput
                    aria-describedby={literal ? hintId : undefined}
                    value={row.value}
                    vars={placeholderVars}
                    placeholder={valuePlaceholder}
                    data-row-value={row.id}
                    onChange={(value) => update(row.id, { value })}
                    spellCheck={false}
                    className="h-7 border-transparent bg-transparent font-mono text-xs shadow-none hover:border-border focus-visible:border-ring focus-visible:bg-background"
                  />
                ) : (
                  <Input
                    value={row.value}
                    placeholder={valuePlaceholder}
                    data-row-value={row.id}
                    onChange={(e) => update(row.id, { value: e.target.value })}
                    spellCheck={false}
                    type={row.secret && !revealed.has(row.id) ? "password" : "text"}
                    disabled={row.secret && waiting}
                    title={row.secret && waiting ? "Loading secret values from the keychain" : undefined}
                    autoComplete={row.secret ? "new-password" : undefined}
                    aria-label={row.secret ? `${row.key || "Variable"} value (secret)` : undefined}
                    aria-describedby={literal ? hintId : undefined}
                    className="h-7 border-transparent bg-transparent font-mono text-xs shadow-none hover:border-border focus-visible:border-ring focus-visible:bg-background"
                  />
                )}
                {literal && <LiteralSecretBadge id={hintId} />}
              </TableCell>
              {secrets && (
                <TableCell className="kv-secret w-16 px-1.5 py-1">
                  {!isTrailing && (
                    <div className="flex items-center gap-0.5">
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-xs"
                        className={cn("icon-btn", row.secret && "on text-primary")}
                        onClick={() => update(row.id, { secret: row.secret ? undefined : true })}
                        aria-pressed={!!row.secret}
                        aria-label={row.secret ? "Secret: on" : "Mark as secret"}
                        title={row.secret ? "Secret: masked on screen and left out of exports. Click to turn off." : "Mark as secret (mask it on screen, leave it out of exports)"}
                      >
                        <Lock className="size-3.5" />
                      </Button>
                      {row.secret && (
                        <RevealButton shown={revealed.has(row.id)} onToggle={() => reveal(row.id)} subject={row.key || undefined} />
                      )}
                    </div>
                  )}
                </TableCell>
              )}
              <TableCell className="kv-del w-8 px-1.5 py-1">
                {!isTrailing && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    className="icon-btn"
                    onClick={() => remove(row.id)}
                    title="Remove row"
                    aria-label="Remove row"
                  >
                    <X className="size-3.5" />
                  </Button>
                )}
              </TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}

export function countActive(rows: KeyValue[]): number {
  return rows.filter((r) => r.enabled && r.key.trim() !== "").length;
}
