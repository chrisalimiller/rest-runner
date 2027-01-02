import { useRef } from "react";
import { changeRule, newRule, OP_LABELS, opNeedsValue, removeRule, TONE_LABELS } from "../../lib/tools/formatRules";
import { RULE_OPS, RULE_TONES, type FormatRule, type RuleOp, type RuleTone } from "../../lib/tools/types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { CloseIcon } from "../shell/Icons";

/**
 * The colour rules of one field: when the value matches, it is drawn in a tone. The first matching rule wins.
 * Used in the popover of a field and in the Labels step of the Connect dialog. Rows still being typed stay in the list;
 * Save drops the unfinished ones (tidyRules).
 */
export function FormatRulesEditor({ rules, onChange, name }: { rules: readonly FormatRule[]; onChange: (next: FormatRule[]) => void; name: string }) {
  const add = useRef<HTMLButtonElement>(null);
  return (
    // With no rules the box and its legend are gone and only the Add button shows; the button stays the same element, so focus stays on it.
    <fieldset className={rules.length === 0 ? "rule-editor rule-editor-empty" : "rule-editor rounded-md border border-border/80 bg-card/40 p-2.5"}>
      <legend className="px-1 text-[11px] font-medium text-muted-foreground">Colour rules</legend>
      {rules.map((r, i) => (
        <div key={i} className="rule-row">
          <Select value={r.when.op} onValueChange={(v) => onChange(changeRule(rules, i, { op: v as RuleOp }))}>
            <SelectTrigger size="sm" className="rule-op w-auto min-w-[7rem]" aria-label={`Rule ${i + 1}: when ${name}`}>
              <SelectValue>{OP_LABELS[r.when.op]}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              {RULE_OPS.map((op) => (
                <SelectItem key={op} value={op}>
                  {OP_LABELS[op]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {opNeedsValue(r.when.op) && (
            <Input
              type="text"
              className="rule-value h-7 px-2 text-xs"
              value={r.when.value ?? ""}
              aria-label={`Rule ${i + 1}: value`}
              placeholder="Value"
              spellCheck={false}
              onChange={(e) => onChange(changeRule(rules, i, { value: e.target.value }))}
            />
          )}
          <Select value={r.tone} onValueChange={(v) => onChange(changeRule(rules, i, { tone: v as RuleTone }))}>
            <SelectTrigger size="sm" className="rule-tone w-auto min-w-[6rem]" aria-label={`Rule ${i + 1}: colour`}>
              <SelectValue>{TONE_LABELS[r.tone]}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              {RULE_TONES.map((t) => (
                <SelectItem key={t} value={t}>
                  {TONE_LABELS[t]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            className="icon-btn"
            aria-label={`Remove rule ${i + 1}`}
            // The focused row is about to disappear: take focus to the Add button first, so an editor that closes when focus leaves it stays open.
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              add.current?.focus();
              onChange(removeRule(rules, i));
            }}
          >
            <CloseIcon />
          </Button>
        </div>
      ))}
      {rules.length > 1 && <p className="small muted rule-hint text-muted-foreground">The first rule that matches wins.</p>}
      <Button
        ref={add}
        type="button"
        variant="link"
        size="xs"
        className="link-btn small rule-add"
        aria-label={rules.length === 0 ? `Add a colour rule for ${name}` : undefined}
        title={`Colour ${name} when its value matches`}
        onClick={() => onChange([...rules, newRule()])}
      >
        {rules.length === 0 ? "Add a colour rule" : "Add a rule"}
      </Button>
    </fieldset>
  );
}
