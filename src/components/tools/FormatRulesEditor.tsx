import { useRef } from "react";
import { changeRule, newRule, OP_LABELS, opNeedsValue, removeRule, TONE_LABELS } from "../../lib/tools/formatRules";
import { RULE_OPS, RULE_TONES, type FormatRule, type RuleOp, type RuleTone } from "../../lib/tools/types";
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
    <fieldset className={rules.length === 0 ? "rule-editor rule-editor-empty" : "rule-editor"}>
      <legend>Colour rules</legend>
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
            <CloseIcon />
          </button>
        </div>
      ))}
      {rules.length > 1 && <p className="small muted rule-hint">The first rule that matches wins.</p>}
      <button ref={add} type="button" className="link-btn small rule-add" aria-label={rules.length === 0 ? `Add a colour rule for ${name}` : undefined} title={`Colour ${name} when its value matches`} onClick={() => onChange([...rules, newRule()])}>
        {rules.length === 0 ? "Add a colour rule" : "Add a rule"}
      </button>
    </fieldset>
  );
}
