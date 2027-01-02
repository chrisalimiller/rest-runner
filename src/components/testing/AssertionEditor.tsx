import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { OP_LABELS, OPS_FOR_SOURCE, opNeedsValue, SOURCE_LABELS } from "../../lib/testing/assertions";
import type { AssertionResult } from "../../lib/testing/caseStatus";
import { newAssertion } from "../../lib/testing/suites";
import type { Assertion, AssertionSource } from "../../lib/testing/types";
import { Mark } from "../shell/Icons";

interface Props {
  assertions: Assertion[];
  onChange: (assertions: Assertion[]) => void;
  /** Pass/fail and the value seen, per assertion id, from the latest Try case or run. */
  results?: Map<string, AssertionResult>;
  /** What fails when a check does: a suite's case, or a flow's step. */
  unit?: "case" | "step";
}

const SOURCES = Object.keys(SOURCE_LABELS) as AssertionSource[];

const PROPERTY_HINT: Partial<Record<AssertionSource, string>> = {
  header: "Header name, e.g. Content-Type",
  json: "Path, e.g. $.data[0].id",
};

const EXPECTED_HINT: Partial<Record<AssertionSource, string>> = {
  status: "200 or 2xx",
  time: "500",
  size: "1024",
};

/** A table of no-code checks, each one row: source, property, operator, expected value. */
export function AssertionEditor({ assertions, onChange, results, unit = "case" }: Props) {
  const update = (id: string, patch: Partial<Assertion>) =>
    onChange(
      assertions.map((a) => {
        if (a.id !== id) return a;
        const next = { ...a, ...patch };
        if (patch.source && !OPS_FOR_SOURCE[patch.source].includes(next.op)) next.op = OPS_FOR_SOURCE[patch.source][0];
        return next;
      }),
    );

  const resultFor = (a: Assertion) => (a.enabled ? results?.get(a.id) : undefined);

  const lastResult = (a: Assertion) => {
    const r = resultFor(a);
    if (!r) return <span className="muted assertion-dash">—</span>;
    return (
      <span
        className={cn("inline-flex max-w-full min-w-0 items-center gap-1.5", r.passed ? "tone-ok" : "tone-bad")}
        title={r.actual}
      >
        <span className="inline-flex shrink-0 items-center">
          <Mark glyph={r.passed ? "✓" : "✕"} />
        </span>
        <span className="truncate">{r.actual}</span>
      </span>
    );
  };

  return (
    <div className="assertions space-y-2">
      <div className="table-scroll rounded-md border border-border bg-card">
        <Table className="kv assertion-table">
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead className="kv-check" />
              <TableHead className="col-source">Check</TableHead>
              <TableHead>Property</TableHead>
              <TableHead className="col-op">Condition</TableHead>
              <TableHead>Expected</TableHead>
              {results && <TableHead className="col-result">Last result</TableHead>}
              <TableHead className="kv-del" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {assertions.map((a) => (
              <TableRow key={a.id} className={cn(!a.enabled && "disabled opacity-60")}>
                <TableCell className="kv-check align-top">
                  <Checkbox checked={a.enabled} onCheckedChange={(v) => update(a.id, { enabled: v === true })} aria-label="Enabled" />
                </TableCell>
                <TableCell className="align-top" data-label="Check">
                  <Select value={a.source} onValueChange={(v) => update(a.id, { source: v as AssertionSource })}>
                    <SelectTrigger size="sm" aria-label="Check" className="min-w-[110px]">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {SOURCES.map((s) => (
                        <SelectItem key={s} value={s}>
                          {SOURCE_LABELS[s]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </TableCell>
                <TableCell className="align-top" data-label="Property">
                  {PROPERTY_HINT[a.source] ? (
                    <Input className="h-7 text-xs" value={a.property} onChange={(e) => update(a.id, { property: e.target.value })} placeholder={PROPERTY_HINT[a.source]} title={a.property || undefined} spellCheck={false} aria-label="Property" />
                  ) : (
                    <span className="muted small assertion-dash">—</span>
                  )}
                </TableCell>
                <TableCell className="align-top" data-label="Condition">
                  <Select value={a.op} onValueChange={(v) => update(a.id, { op: v as Assertion["op"] })}>
                    <SelectTrigger size="sm" aria-label="Condition" className="min-w-[120px]">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {OPS_FOR_SOURCE[a.source].map((op) => (
                        <SelectItem key={op} value={op}>
                          {OP_LABELS[op]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </TableCell>
                <TableCell className="expected-cell align-top" data-label="Expected">
                  {opNeedsValue(a.op) ? (
                    <Input
                      value={a.expected}
                      title={a.expected || undefined}
                      onChange={(e) => update(a.id, { expected: e.target.value })}
                      placeholder={a.op === "isType" ? "string, number, boolean, array, object, null" : (EXPECTED_HINT[a.source] ?? "Value")}
                      spellCheck={false}
                      aria-label="Expected"
                      className={cn("h-7 text-xs", /\{\{[^{}]+\}\}/.test(a.expected) && "has-ph")}
                    />
                  ) : (
                    <span className="muted small assertion-dash">—</span>
                  )}
                  {resultFor(a) && <div className="last-result-inline small">{lastResult(a)}</div>}
                </TableCell>
                {results && <TableCell className="last-result align-top" data-label="Last result">{lastResult(a)}</TableCell>}
                <TableCell className="kv-del align-top">
                  <Button variant="ghost" size="icon-xs" onClick={() => onChange(assertions.filter((x) => x.id !== a.id))} aria-label="Remove assertion" title="Remove">
                    <X className="size-3.5" />
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <div className="assertion-add flex flex-wrap gap-2">
        <Button variant="link" size="xs" className="link-btn text-xs" onClick={() => onChange([...assertions, newAssertion()])}>
          + Status
        </Button>
        <Button variant="link" size="xs" className="link-btn text-xs" onClick={() => onChange([...assertions, newAssertion({ source: "time", op: "lt", expected: "1000" })])}>
          + Response time
        </Button>
        <Button variant="link" size="xs" className="link-btn text-xs" onClick={() => onChange([...assertions, newAssertion({ source: "json", property: "$.", op: "exists", expected: "" })])}>
          + JSON path
        </Button>
        <Button variant="link" size="xs" className="link-btn text-xs" onClick={() => onChange([...assertions, newAssertion({ source: "header", property: "Content-Type", op: "contains", expected: "json" })])}>
          + Header
        </Button>
        <Button variant="link" size="xs" className="link-btn text-xs" onClick={() => onChange([...assertions, newAssertion({ source: "body", op: "contains", expected: "" })])}>
          + Body text
        </Button>
      </div>
      <p className="muted small">
        Each enabled row must pass for the {unit} to pass. Expected values can use {"{{variables}}"}. JSON values compare loosely, so 42 matches "42".
      </p>
    </div>
  );
}
