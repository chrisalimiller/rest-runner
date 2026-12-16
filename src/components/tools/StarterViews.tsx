import { blockLabel } from "../../lib/tools/builder";
import { chartAxes } from "../../lib/tools/chartSpec";
import type { Suggestion } from "../../lib/tools/suggest";
import "./starterViews.css";

interface Props {
  views: Suggestion[];
  shownIndex: number;
  onChoose: (index: number) => void;
  onDismiss: () => void;
}

export function StarterViews({ views, shownIndex, onChoose, onDismiss }: Props) {
  return (
    <section className="cd-suggest starter-views" aria-label="Views that fit this answer">
      <div className="starter-views-head">
        <p className="small">
          <strong>{blockLabel(views[shownIndex].type)}</strong> is on the page, picked from the answer. Other views that fit:
        </p>
        <button type="button" className="link-btn small" onClick={onDismiss}>
          Dismiss
        </button>
      </div>
      <ul className="cd-suggest-list">
        {views.map((s, i) => (
          <li key={`${s.type}-${i}`}>
            <button type="button" className="cd-suggest-card" aria-pressed={i === shownIndex} onClick={() => i !== shownIndex && onChoose(i)}>
              <span className="cd-suggest-type">
                {blockLabel(s.type)}
                {i === shownIndex ? " · on the page" : ""}
              </span>
              <span className="cd-suggest-why">{s.why}</span>
              {(s.chart ?? s.fields.length > 0) && <span className="cd-suggest-fields muted small">{(s.chart ? chartAxes(s.chart) : s.fields).map((f) => f.label).join(", ")}</span>}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
