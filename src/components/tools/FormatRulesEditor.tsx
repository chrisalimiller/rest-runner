import { useRef } from "react";
import { changeRule, newRule, OP_LABELS, opNeedsValue, removeRule, TONE_LABELS } from "../../lib/tools/formatRules";
import { RULE_OPS, RULE_TONES, type FormatRule, type RuleOp, type RuleTone } from "../../lib/tools/types";

/**
 * The colour rules of one field: when the value matches, it is drawn in a tone. The first matching rule wins.
 * Used in the popover of a field and in the Labels step of the Connect dialog. Rows still being typed stay in the list;
 * Save drops the unfinished ones (tidyRules).
 */
export function FormatRulesEditor({ rules, onChange, name }: { rules: readonly FormatRule[]; onChange: (next: FormatRule[]) => void; name: string }) {
  const add = useRef<HTMLButtonElement>(null);
  return (
    <fieldset className="rule-editor">
      <legend>Colour rules</legend>
      {rules.length === 0 && <p className="small muted rule-hint">Colour {name} when it matches. The first rule that matches wins.</p>}
      {rules.map((r, i) => (
        <div key={i} className="rule-row">
          <select className="rule-op" value={r.when.op} aria-label={`Rule ${i + 1}: when ${name}`} onChange={(e) => onChange(changeRule(rules, i, { op: e.target.value as RuleOp }))}>
            {RULE_OPS.map((op) => (
              <option key={op} value={op}>
                {OP_LABELS[op]}
              </option>
            ))}
          </select>
          {opNeedsValue(r.when.op) && <input type="text" className="rule-value" value={r.when.value ?? ""} aria-label={`Rule ${i + 1}: value`} placeholder="Value" spellCheck={false} onChange={(e) => onChange(changeRule(rules, i, { value: e.target.value }))} />}
          <select className="rule-tone" value={r.tone} aria-label={`Rule ${i + 1}: colour`} onChange={(e) => onChange(changeRule(rules, i, { tone: e.target.value as RuleTone }))}>
            {RULE_TONES.map((t) => (
              <option key={t} value={t}>
                {TONE_LABELS[t]}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="icon-btn"
            aria-label={`Remove rule ${i + 1}`}
            // The focused row is about to disappear: take focus to the Add button first, so an editor that closes when focus leaves it stays open.
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              add.current?.focus();
              onChange(removeRule(rules, i));
            }}
          >
            ×
          </button>
        </div>
      ))}
      <button ref={add} type="button" className="link-btn small rule-add" onClick={() => onChange([...rules, newRule()])}>
        Add a rule
      </button>
    </fieldset>
  );
}
